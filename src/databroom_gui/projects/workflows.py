"""The project's workflows: Core's ``databroom-workflow`` files, in ``workflows/`` and listed in the manifest.

Like the datasets' steps, a change lives in memory, and in the recovery copy, until the project is saved, and it can be
undone and redone while the app is open (looking around, the viewport, is not a change to undo). Saving
writes each changed workflow to its file, keeping the one it replaces (or removes) in ``.databroom/workflows/``.
Core reads, checks and writes the files: one it cannot read (a newer format, a damaged or missing file) is listed
with its problem and is never rewritten or deleted.

:class:`WorkflowsMixin` is the part of ``ProjectSession`` that works with them."""

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.projects import manifest as mf
from databroom_gui.projects import run_history
from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

FOLDER = "workflows"
BACKUPS = ".databroom/workflows"
MAX_FILE_BYTES = 10_000_000
MAX_UNDO = 100  # documents kept per workflow to be undone (this app session only)


def revision(document: Dict[str, Any]) -> str:
    """Which content a change was made on: an edit of an older one is refused."""
    text = json.dumps(document, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _error(exc: CoreOperationError, path: Optional[Path] = None) -> ProjectError:
    return ProjectError(exc.code, exc.message, str(path) if path else None, 422, exc.details)


def catalog() -> Dict[str, Any]:
    try:
        return core_adapter.workflow_catalog()
    except CoreOperationError as exc:  # a Core without workflows
        raise _error(exc) from exc


def inspect(document: Dict[str, Any]) -> Dict[str, Any]:
    """The problems and ports of a document's graph (``workflow_<code>`` when it is not a workflow)."""
    try:
        return core_adapter.inspect_workflow(document)
    except CoreOperationError as exc:
        raise _error(exc) from exc


def _without_viewport(document: Dict[str, Any]) -> Dict[str, Any]:
    presentation = document.get("presentation", {})
    return {**document, "presentation": {key: value for key, value in presentation.items() if key != "viewport"}}


def _seen_from(document: Dict[str, Any], current: Dict[str, Any]) -> Dict[str, Any]:
    """``document`` looked at as ``current`` is: undoing a change leaves the view where it is."""
    result = _without_viewport(document)
    if "viewport" in current.get("presentation", {}):
        result["presentation"]["viewport"] = current["presentation"]["viewport"]
    elif "presentation" not in document:
        return document
    return result


def _computes_otherwise(one: Dict[str, Any], other: Dict[str, Any]) -> bool:
    return core_adapter.workflow_digest(one) != core_adapter.workflow_digest(other)


def read_file(path: Path) -> Dict[str, Any]:
    """A workflow file, checked by Core."""
    try:
        if path.stat().st_size > MAX_FILE_BYTES:
            raise ProjectError("read_failed", "The file is too large to be a workflow", str(path), 422)
        return core_adapter.read_workflow(str(path))
    except FileNotFoundError as exc:
        raise ProjectError("not_found", "The file was not found", str(path), 404) from exc
    except OSError as exc:
        raise ProjectError("read_failed", f"Cannot read the file: {exc}", str(path), 422) from exc
    except CoreOperationError as exc:
        raise _error(exc, path) from exc


def write_file(document: Dict[str, Any], path: Path) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        core_adapter.write_workflow(document, str(path))
    except OSError as exc:
        raise ProjectError("write_failed", f"Cannot write the workflow: {exc}", str(path)) from exc


def _keep_previous(folder: Path, path: Path) -> None:
    """Copy a file that is about to be replaced or removed. A copy that cannot be made does not stop the save."""
    if not path.is_file():
        return
    backup = folder / BACKUPS / f"{path.name}.bak"
    try:
        backup.parent.mkdir(parents=True, exist_ok=True)
        mf.copy_file(path, backup)
    except OSError:
        pass


def saved_paths(folder: Path) -> List[str]:
    """The workflow files the saved project lists."""
    try:
        return [item["path"] for item in mf.read(folder)["workflows"]]
    except ProjectError:
        return []


class WorkflowsMixin:
    # ProjectSession provides _lock, _require, folder, manifest, dirty, state, _workflows (id -> the unsaved
    # document of a workflow), _workflow_undo / _workflow_redo (id -> the documents before and after), _cycle_issues,
    # _checked, _resolved, _graph and _as_shown

    def _described(self, workflow_id: str, document: Dict[str, Any]) -> Dict[str, Any]:
        """A workflow as the interface gets it. ``history``: the changes that can be undone and redone, and whether
        the next one of each changes what is computed. ``engines``: the engine set for each node and where. The
        issues of ``graph`` are those of Core and the cycles through datasets of the project. Its ``inside`` has the
        ``engines`` of the nodes of each loop too. ``revision`` is of the document as it is kept (see
        :mod:`databroom_gui.projects.components`)."""
        history, resolved = {}, self._resolved(document)
        for way, stacks in (("undo", self._workflow_undo), ("redo", self._workflow_redo)):
            stack = stacks.get(workflow_id) or []
            history[way] = len(stack)
            history[f"{way}_changes_results"] = bool(stack) and _computes_otherwise(self._resolved(stack[-1]), resolved)
        graph = self._graph(document)
        graph["issues"].extend(self._cycle_issues(workflow_id))
        engines = self.workflow_engines(document)
        for loop, inside in graph["inside"].items():
            inside["engines"] = self.loop_engines(document, loop, engines)
        return {"id": workflow_id, "revision": revision(document), "document": self._as_shown(document), "graph": graph,
                "engines": engines, "history": history}

    def _workflow_entry(self, workflow_id: str) -> Dict[str, Any]:
        entry = next((item for item in self._require()["workflows"] if item["id"] == workflow_id), None)
        if entry is None:
            raise ProjectError("workflow_not_found", "The workflow is not in the project", status_code=404)
        return entry

    def _workflow_document(self, entry: Dict[str, Any]) -> Dict[str, Any]:
        unsaved = self._workflows.get(entry["id"])
        return unsaved if unsaved is not None else read_file(self.folder / entry["path"])

    def _workflow_state(self, workflow_id: str, document: Dict[str, Any]) -> Dict[str, Any]:
        state = self.state()
        state["workflow"] = self._described(workflow_id, document)
        return state

    def _add_workflow(self, document: Dict[str, Any]) -> Dict[str, Any]:
        """List a new workflow in the project. Its handle is the document's id when that can name a file and is
        free; the document is kept as it is."""
        manifest = self._require()
        used = {item["id"] for item in manifest["workflows"]}
        workflow_id = document["id"]
        if workflow_id in used or not mf.WORKFLOW_ID_RE.fullmatch(workflow_id):
            workflow_id = mf.new_id("wf")
        manifest["workflows"].append({"id": workflow_id, "name": document["name"],
                                      "path": f"{FOLDER}/{workflow_id}.json", "updated_at": mf.now_iso()})
        self._workflows[workflow_id] = document
        self.dirty = True
        return self._workflow_state(workflow_id, document)

    def workflows(self) -> List[Dict[str, Any]]:
        """The project's workflows, each with the ``problem`` that stops it from opening (``None``: it opens)."""
        with self._lock:
            found = []
            for entry in self._require()["workflows"]:
                problem = None
                try:
                    self._workflow_document(entry)
                except ProjectError as exc:
                    problem = {"code": exc.code, "message": exc.message}
                found.append({**entry, "problem": problem})
            return found

    def workflow(self, workflow_id: str) -> Dict[str, Any]:
        with self._lock:
            return self._described(workflow_id, self._workflow_document(self._workflow_entry(workflow_id)))

    def create_workflow(self, name: str) -> Dict[str, Any]:
        with self._lock:
            self._require()
            clean = (name or "").strip()
            if not clean or len(clean) > 100:
                raise ProjectError("invalid_name", "Give the workflow a name of up to 100 characters")
            try:
                return self._add_workflow(core_adapter.new_workflow(clean))
            except CoreOperationError as exc:
                raise _error(exc) from exc

    def update_workflow(self, workflow_id: str, document: Dict[str, Any], base: str) -> Dict[str, Any]:
        """Replace a workflow's document. ``base`` is the revision the change was made on."""
        with self._lock:
            entry, current = self._workflow_at(workflow_id, base)
            checked = self._checked(document)
            if checked["id"] != current["id"]:
                raise ProjectError("workflow_id_changed", "The id of a workflow cannot change", status_code=422)
            if revision(checked) != base:
                if _without_viewport(checked) != _without_viewport(current):
                    stack = self._workflow_undo.setdefault(workflow_id, [])
                    stack.append(current)
                    del stack[:-MAX_UNDO]
                    self._workflow_redo.pop(workflow_id, None)
                self._set_workflow(entry, checked)
            return self._workflow_state(workflow_id, checked)

    def _workflow_at(self, workflow_id: str, base: str):
        """The entry and the document of a workflow that is still at the revision ``base``."""
        entry = self._workflow_entry(workflow_id)
        current = self._workflow_document(entry)
        if base != revision(current):
            raise ProjectError("revision_conflict", "The workflow changed since it was read", status_code=409)
        return entry, current

    def _set_workflow(self, entry: Dict[str, Any], document: Dict[str, Any]) -> None:
        self._workflows[entry["id"]] = document
        entry.update({"name": document["name"], "updated_at": mf.now_iso()})
        self.dirty = True

    def undo_workflow(self, workflow_id: str, base: str) -> Dict[str, Any]:
        """Go back to the document before the last change, keeping this one to be redone."""
        return self._step_workflow(workflow_id, base, "undo")

    def redo_workflow(self, workflow_id: str, base: str) -> Dict[str, Any]:
        return self._step_workflow(workflow_id, base, "redo")

    def _step_workflow(self, workflow_id: str, base: str, way: str) -> Dict[str, Any]:
        stacks = {"undo": self._workflow_undo, "redo": self._workflow_redo}
        other = "redo" if way == "undo" else "undo"
        with self._lock:
            entry, current = self._workflow_at(workflow_id, base)
            if not stacks[way].get(workflow_id):
                raise ProjectError(f"nothing_to_{way}", f"The workflow has no change to {way}", status_code=409)
            document = _seen_from(stacks[way][workflow_id].pop(), current)
            stacks[other].setdefault(workflow_id, []).append(current)
            self._set_workflow(entry, document)
            return self._workflow_state(workflow_id, document)

    def _recover_workflow_history(self, history: Any) -> None:
        """Undo / redo as they were in the session that did not close. A document that Core does not accept, or that
        is of another workflow, is left out."""
        history = history.get("workflows") if isinstance(history, dict) else None
        if not isinstance(history, dict):
            return
        entries = {item["id"]: item for item in self.manifest["workflows"]}
        for way, stacks in (("undo", self._workflow_undo), ("redo", self._workflow_redo)):
            found = history.get(way) if isinstance(history.get(way), dict) else {}
            for workflow_id, documents in found.items():
                if workflow_id not in entries or not isinstance(documents, list):
                    continue
                try:
                    own = self._workflow_document(entries[workflow_id])["id"]
                except ProjectError:
                    continue
                kept = []
                for document in documents:
                    try:
                        checked = core_adapter.check_workflow(document)
                    except CoreOperationError:
                        continue
                    if checked["id"] == own:
                        kept.append(checked)
                if kept:
                    stacks[workflow_id] = kept

    def remove_workflow(self, workflow_id: str) -> Dict[str, Any]:
        with self._lock:
            entry = self._workflow_entry(workflow_id)
            self.manifest["workflows"].remove(entry)
            for kept in (self._workflows, self._runs, self._workflow_undo, self._workflow_redo):
                kept.pop(workflow_id, None)
            self.dirty = True
            return self.state()

    def import_workflow(self, path: str) -> Dict[str, Any]:
        """Copy a workflow file into the project, with the data it keeps beside it (see :meth:`_brought_in`)."""
        with self._lock:
            self._require()
            file = Path(path or "").expanduser()
            return self._add_workflow(self._brought_in(read_file(file), file.resolve().parent))

    def export_workflow(self, workflow_id: str, folder: str, name: Optional[str] = None,
                        overwrite: bool = False) -> Dict[str, Any]:
        """Write a workflow to a file that runs without the project. ``pinned`` in the answer: the names of what it
        followed, which stays there at the version it has now; ``inherited``: the parameters whose value, of the project
        or of this computer, is written in it."""
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            target_dir = Path(folder or "").expanduser()
            if not folder or not target_dir.is_dir():
                raise ProjectError("not_found", "The folder does not exist", str(target_dir), 404)
            stem = name or document["name"]
            stem = check_name(stem[:-5] if stem.lower().endswith(".json") else stem)
            target = target_dir / f"{stem}.json"
            if target.exists() and not overwrite:
                raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
            exported = self._portable(document)
            self._send_along(exported, target)
            write_file(exported, target)
            names = [node["component"].get("name") or node["component"]["id"] for (_, node), (_, now) in
                     zip(core_adapter.every_node(document), core_adapter.every_node(exported))
                     if node.get("component", {}).get("mode") != now.get("component", {}).get("mode")]
            own = {item["id"] for item in document["definition"].get("parameters", []) if "default" in item}
            inherited = [item["id"] for item in exported["definition"].get("parameters", [])
                         if "default" in item and item["id"] not in own]
            return {"written": str(target), "pinned": list(dict.fromkeys(names)), "inherited": inherited}

    # -- saving ----------------------------------------------------------------------------------------------
    def _write_workflows(self, folder: Path) -> None:
        """Write the changed workflows into the project in ``folder``."""
        paths = {item["id"]: item["path"] for item in self.manifest["workflows"]}
        for workflow_id, document in self._workflows.items():
            target = folder / paths[workflow_id]
            _keep_previous(folder, target)
            write_file(document, target)

    def _delete_removed_workflows(self, before: List[str]) -> None:
        """After a save: delete the files of the workflows no longer listed. A file Core cannot read stays."""
        listed = {item["path"] for item in self.manifest["workflows"]}
        for relative in set(before) - listed:
            path = self.folder / relative
            try:
                read_file(path)
            except ProjectError:
                continue
            _keep_previous(self.folder, path)
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        run_history.forget_others(self.folder, [item["id"] for item in self.manifest["workflows"]])
