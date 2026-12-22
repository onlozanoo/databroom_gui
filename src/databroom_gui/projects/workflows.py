"""The project's workflows: Core's ``databroom-workflow`` files, in ``workflows/`` and listed in the manifest.

Like the datasets' steps, a change lives in memory, and in the recovery copy, until the project is saved. Saving
writes each changed workflow to its file, keeping the one it replaces (or removes) in ``.databroom/workflows/``.
Core reads, checks and writes the files: one it cannot read (a newer format, a damaged or missing file) is listed
with its problem and is never rewritten or deleted.

:class:`WorkflowsMixin` is the part of ``ProjectSession`` that works with them."""

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.projects import manifest as mf
from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

FOLDER = "workflows"
BACKUPS = ".databroom/workflows"
MAX_FILE_BYTES = 10_000_000


def revision(document: Dict[str, Any]) -> str:
    """Which content a change was made on: an edit of an older one is refused."""
    text = json.dumps(document, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _error(exc: CoreOperationError, path: Optional[Path] = None) -> ProjectError:
    return ProjectError(exc.code, exc.message, str(path) if path else None, 422, exc.details)


def inspect(document: Dict[str, Any]) -> Dict[str, Any]:
    """The problems and ports of a document's graph (``workflow_<code>`` when it is not a workflow)."""
    try:
        return core_adapter.inspect_workflow(document)
    except CoreOperationError as exc:
        raise _error(exc) from exc


def described(workflow_id: str, document: Dict[str, Any]) -> Dict[str, Any]:
    """A workflow as the interface gets it."""
    return {"id": workflow_id, "revision": revision(document), "document": document, "graph": inspect(document)}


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
    # ProjectSession provides _lock, _require, folder, manifest, dirty, state and _workflows (id -> the unsaved
    # document of a workflow)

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
        state["workflow"] = described(workflow_id, document)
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
            return described(workflow_id, self._workflow_document(self._workflow_entry(workflow_id)))

    def create_workflow(self, name: str) -> Dict[str, Any]:
        with self._lock:
            self._require()
            clean = (name or "").strip()
            if not clean or len(clean) > 100:
                raise ProjectError("invalid_name", "Give the workflow a name of up to 100 characters")
            return self._add_workflow(core_adapter.new_workflow(clean))

    def update_workflow(self, workflow_id: str, document: Dict[str, Any], base: str) -> Dict[str, Any]:
        """Replace a workflow's document. ``base`` is the revision the change was made on."""
        with self._lock:
            entry = self._workflow_entry(workflow_id)
            current = self._workflow_document(entry)
            if base != revision(current):
                raise ProjectError("revision_conflict", "The workflow changed since it was read", status_code=409)
            try:
                checked = core_adapter.check_workflow(document)
            except CoreOperationError as exc:
                raise _error(exc) from exc
            if checked["id"] != current["id"]:
                raise ProjectError("workflow_id_changed", "The id of a workflow cannot change", status_code=422)
            if revision(checked) != base:
                self._workflows[workflow_id] = checked
                entry.update({"name": checked["name"], "updated_at": mf.now_iso()})
                self.dirty = True
            return self._workflow_state(workflow_id, checked)

    def remove_workflow(self, workflow_id: str) -> Dict[str, Any]:
        with self._lock:
            entry = self._workflow_entry(workflow_id)
            self.manifest["workflows"].remove(entry)
            self._workflows.pop(workflow_id, None)
            self._runs.pop(workflow_id, None)
            self.dirty = True
            return self.state()

    def import_workflow(self, path: str) -> Dict[str, Any]:
        """Copy a workflow file into the project."""
        with self._lock:
            self._require()
            return self._add_workflow(read_file(Path(path or "").expanduser()))

    def export_workflow(self, workflow_id: str, folder: str, name: Optional[str] = None,
                        overwrite: bool = False) -> Dict[str, Any]:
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
            write_file(self._portable(document), target)
            return {"written": str(target)}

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
