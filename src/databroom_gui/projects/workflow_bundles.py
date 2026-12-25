"""Taking a workflow out of the project and bringing one in: as a file with the workflow alone (``.json``) or as a
bundle (``.broomflow``), with the data that is asked for, that of its snapshots and the record of its runs.

What is exported runs without the project: it says which files it reads and has the version there is now of what it
follows and the values it takes from the project or from the computer, unless it is asked otherwise. What is received
is looked at first (:meth:`WorkflowBundlesMixin.inspect_workflow_file`): it runs nothing, and says which files are not
there, to choose others or datasets of the project in their place. The code it has is still to be trusted, as always.

What comes in a bundle is kept among the files of the project's workflows, in ``workflows/snapshots/``, by its content.

:class:`WorkflowBundlesMixin` is the part of ``ProjectSession`` that does it."""

import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from databroom_gui.projects import bundles
from databroom_gui.projects import datasets as ds
from databroom_gui.projects import run_history
from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.projects.recovery import FOLDER as OWN_FOLDER
from databroom_gui.projects.workflow_snapshots import PINNED
from databroom_gui.projects.workflows import FOLDER, _error, read_file, write_file
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.paths import real_path

SUFFIXES = {"json": ".json", "bundle": core_adapter.BUNDLE_SUFFIX}
RUNS_FILE, RUNS = "runs/history.json", "runs"  # the record of the runs in a bundle, and its role
TAKEN_OUT = "import-"  # the folders where a bundle is taken out, in the cache


def taken_out_folder(folder: Path) -> Path:
    return folder / OWN_FOLDER / "cache" / f"{TAKEN_OUT}{uuid.uuid4().hex[:12]}"


def forget_taken_out(folder: Path) -> None:
    """Delete what an import that did not end left."""
    for path in (folder / OWN_FOLDER / "cache").glob(f"{TAKEN_OUT}*"):
        shutil.rmtree(path, ignore_errors=True)


def _sources(document: Dict[str, Any]) -> List[Tuple[str, Optional[str], List[Dict[str, Any]]]]:
    """``(name, path, nodes)`` of what the sources of a workflow read, each once. ``path``: ``None`` when they do not
    say which file it is."""
    core_adapter.named_files(document)  # so that every definition is an object
    found: Dict[Tuple[str, Optional[str]], List[Dict[str, Any]]] = {}
    for node in document["definition"]["nodes"]:
        if node["kind"] == "source":
            definition = node["config"].get("definition")
            path = definition.get("path") if isinstance(definition, dict) else None
            path = path if isinstance(path, str) and path else None
            found.setdefault((str(node["config"].get("source") or ""), path), []).append(node)
    return [(name, path, nodes) for (name, path), nodes in found.items()]


def _shown(document: Dict[str, Any], node_id: str) -> Dict[str, Any]:
    """What the interface needs of a node to name it."""
    node = next(item for item in document["definition"]["nodes"] if item["id"] == node_id)
    kept = {key: value for key, value in node["config"].items() if key in ("source", "name", "operation", "kwargs")}
    return {"id": node_id, "kind": node["kind"], "label": node.get("label"), "config": kept}


def _file_name(path: str) -> str:
    return path.replace("\\", "/").rpartition("/")[2]


class WorkflowBundlesMixin:
    # ProjectSession provides _lock, _require, folder, manifest, _session_id, _workflow_document, _workflow_entry,
    # _add_workflow, _portable, _send_along, _brought_in, _followed, _outer_parameters, _component_entry, _dataset_of,
    # _importable and _protected_files

    # -- exporting --------------------------------------------------------------------------------------------
    def _inherited(self, document: Dict[str, Any]) -> List[Dict[str, Any]]:
        """The parameters that take their value from the project or from this computer."""
        return [{key: item[key] for key in ("id", "type", "value", "level")}
                for item in core_adapter.parameter_values(document, self._outer_parameters())
                if item["level"] in core_adapter.OUTER_LEVELS and item["code"] is None]

    @staticmethod
    def _live(document: Dict[str, Any]) -> Dict[str, str]:
        """The name of each component that a node follows, by its id."""
        followed = [node["component"] for _, node in core_adapter.every_node(document)
                    if (node.get("component") or {}).get("mode") == "live"]
        return {component["id"]: component.get("name") or component["id"] for component in followed}

    def workflow_export(self, workflow_id: str) -> Dict[str, Any]:
        """What can go with a workflow, to choose it before it is exported: its ``files`` with data (``refused`` says
        why one cannot go: ``missing`` or ``pickle``), how many ``runs`` its record has, the parameters it takes from
        outside (``inherited``) and the names of what it follows (``live``)."""
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            live, base_dir = self._live(document), str(self.folder / FOLDER)
            # what cannot be read now is said when it is exported
            exported = self._portable(document, missing=True, follow=bool(set(live) - set(self._followed(document))))
            try:
                files = core_adapter.workflow_files(exported, base_dir)
            except CoreOperationError as exc:
                raise _error(exc) from exc
            return {"files": [{**file, "file": _file_name(file["path"]),
                               "nodes": [_shown(exported, node_id) for node_id in file["nodes"]]} for file in files],
                    "runs": len(run_history.read(self.folder, workflow_id)), "inherited": self._inherited(document),
                    "live": list(live.values())}

    def export_workflow(self, workflow_id: str, folder: str, name: Optional[str] = None, overwrite: bool = False,
                        kind: str = "json", data: bool = False, snapshots: bool = False, runs: bool = False,
                        parameters: Optional[Sequence[str]] = None, follow: bool = False) -> Dict[str, Any]:
        """Write a workflow to a file that runs without the project: alone (``json``, with the data of its snapshots
        beside it) or as a ``bundle``, with what is asked for: the files of its sources (``data``), those of its
        ``snapshots`` and the record of its ``runs``. ``parameters``: which of the values it takes from outside are
        written in it (``None``: all). ``follow``: what it follows stays so, and who opens it needs it.

        The answer has what was ``written`` and its ``bytes``; ``pinned``: the names of what it followed, which stays
        there at the version it has now; ``inherited``: the parameters whose value, of the project or of this computer,
        is in it; ``requires``: what a bundle needs that is not inside (see Core ``Bundle``)."""
        suffix = SUFFIXES[kind]
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            target = self._workflow_target(folder, name or document["name"], suffix, overwrite)
            exported = self._portable(document, missing=kind == "bundle", follow=follow, inherited=parameters)
            chosen = [item["id"] for item in self._inherited(document)
                      if parameters is None or item["id"] in parameters]
            answer = {"written": str(target), "pinned": [] if follow else list(dict.fromkeys(
                self._live(document).values())), "inherited": chosen, "requires": []}
            if kind == "json":
                self._send_along(exported, target)
                write_file(exported, target)
                return {**answer, "bytes": target.stat().st_size}
            record = run_history.document_of(run_history.read(self.folder, workflow_id)) if runs else None
            base_dir = str(self.folder / FOLDER)
        extra = {} if record is None else {
            RUNS_FILE: (RUNS, json.dumps(record, ensure_ascii=False).encode("utf-8"))}
        try:  # a large file takes a while: nothing of the project is used now
            made = core_adapter.bundle_workflow(exported, str(target), base_dir, data, snapshots, extra, overwrite)
        except (CoreOperationError, OSError) as exc:
            raise bundles.error(exc, target) from exc
        return {**answer, "requires": list(made.requires), "bytes": target.stat().st_size}

    def _workflow_target(self, folder: str, name: str, suffix: str, overwrite: bool) -> Path:
        target_dir = Path(folder or "").expanduser()
        if not folder or not target_dir.is_dir():
            raise ProjectError("not_found", "The folder does not exist", str(target_dir), 404)
        target = target_dir / f"{check_name(name[:-len(suffix)] if name.lower().endswith(suffix) else name)}{suffix}"
        if real_path(target) in self._protected_files():
            raise ProjectError("protected_file", "A file of the project cannot be replaced", str(target), 409)
        if target.exists() and not overwrite:
            raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
        return target

    # -- looking at what is received --------------------------------------------------------------------------
    def inspect_workflow_file(self, path: str) -> Dict[str, Any]:
        """What a workflow file or a bundle would bring to the project. Nothing is written or run.

        ``sources``: the files its sources read, each with the ``node`` that names it in :meth:`import_workflow`, its
        ``status`` (``inside`` the bundle, ``found`` where it says, ``missing`` or ``none``: it does not say any) and
        the ``dataset`` of the project with that name. ``missing``: what it needs besides that and is not there.
        ``functions``: the code of users it has, and whether this computer trusts it. ``packages``: those it was used
        with, and the ones here."""
        file = Path(path or "").expanduser()
        if bundles.is_bundle(file):
            bundle = bundles.read(file, bundles.WORKFLOW)
            try:
                document = core_adapter.bundled_workflow(bundle)
            except CoreOperationError as exc:
                raise bundles.error(exc, file) from exc
            inside = {item.path: item.bytes for item in bundle.files}
            about = {**bundles.about(bundle), "format": "bundle", "runs": RUNS_FILE in inside}
            return self._told_of(document, about, inside.get, "inside")
        document, folder = read_file(file), file.resolve().parent

        def found(named: str) -> Optional[int]:
            try:
                return (folder / named).stat().st_size if (folder / named).is_file() else None
            except (OSError, ValueError):
                return None

        packages = core_adapter.used_packages([item["source"] for item in core_adapter.functions_in(document)])
        about = {"name": document["name"], "created_at": None, "written_by": {}, "bytes": file.stat().st_size,
                 "python": None, "format": "json", "runs": False,
                 "packages": core_adapter.installed_packages([{"name": item["name"]} for item in packages])}
        return self._told_of(document, about, found, "found")

    def _told_of(self, document: Dict[str, Any], about: Dict[str, Any], size: Callable[[str], Optional[int]],
                 there: str) -> Dict[str, Any]:
        """``size``: the bytes of a file that the document names, or ``None`` when it is not there."""
        with self._lock:
            self._require()
            sources = []
            for name, path, nodes in _sources(document):
                if all("snapshot" in node for node in nodes):
                    continue
                count = None if path is None else size(path)
                dataset = self._dataset_of(name)
                sources.append({
                    "node": nodes[0]["id"], "name": name, "file": path and _file_name(path), "path": path,
                    "status": "none" if path is None else "missing" if count is None else there, "bytes": count,
                    "dataset": dataset and dataset["id"]})
            read = {id(node["config"].get("definition")) for _, _, nodes in _sources(document) for node in nodes}
            lacks: Dict[Tuple[str, str], Dict[str, Any]] = {}

            def lack(kind: str, name: str, node_id: Optional[str], **more: Any) -> None:
                item = lacks.setdefault((kind, name), {"kind": kind, "name": name, **more, "nodes": []})
                if node_id is not None and all(node["id"] != node_id for node in item["nodes"]):
                    item["nodes"].append(_shown(document, node_id))

            for place in core_adapter.named_files(document):
                if place.needed and id(place.entry) not in read and size(place.entry["path"]) is None:
                    lack(place.role, place.name, place.node, file=_file_name(place.entry["path"]))
            for loop, node in core_adapter.every_node(document):
                component = node.get("component") or {}
                if component.get("mode") == "live" and "snapshot" not in node \
                        and self._component_entry(component["id"]) is None:
                    lack("component", component.get("name") or component["id"], loop or node["id"])
            for item in core_adapter.parameter_values(document, self._outer_parameters()):
                if item["code"] == "workflow_missing_parameter":
                    lack("parameter", item["id"], None, type=item["type"])
        return {**about, "nodes": sum(1 for _ in core_adapter.every_node(document)), "sources": sources,
                "missing": list(lacks.values()),
                "functions": [{key: item[key] for key in ("name", "sha256", "trusted")}
                              for item in core_adapter.functions_in(document)]}

    # -- importing --------------------------------------------------------------------------------------------
    def import_workflow(self, path: str, sources: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
        """Copy a workflow file, or what a bundle has, into the project, with the data it brings. Nothing is run.

        ``sources``: what its sources read, by the ``node`` of :meth:`inspect_workflow_file`: ``{"dataset": id}`` of the
        project, another ``{"file": path}`` or ``{"own": True}``, the file it says even if a dataset of the project has
        that name. Without a choice that dataset is used, if there is one. What is not there stays named, and the
        node says so."""
        file = Path(path or "").expanduser()
        if not bundles.is_bundle(file):
            with self._lock:
                self._require()
                document = read_file(file)
                self._choose_sources(document, sources or {})
                return self._add_workflow(self._brought_in(document, file.resolve().parent))
        with self._lock:
            self._require()
            session, part = self._session_id, taken_out_folder(self.folder)
        bundles.read(file, bundles.WORKFLOW)
        with bundles.taken_out(file, part) as bundle:
            document = read_file(part / bundle.main)
            runs = self._runs_in(part / RUNS_FILE)
            with self._lock:
                if self._session_id != session:
                    raise ProjectError("no_project", "The project was closed", status_code=409)
                self._check_cancelled()
                self._choose_sources(document, sources or {})
                self._take_in(document, bundle, part)
                state = self._add_workflow(document)
                if runs:
                    run_history.write(self.folder, state["workflow"]["id"], runs)
                return state

    @staticmethod
    def _runs_in(file: Path) -> List[Dict[str, Any]]:
        try:
            return run_history.from_outside(json.loads(file.read_text(encoding="utf-8")))
        except (OSError, ValueError, RecursionError):  # there is none, or it is not one: the workflow is still good
            return []

    def _take_in(self, document: Dict[str, Any], bundle: Any, part: Path) -> None:
        """Keep the data of a bundle taken out in ``part`` among that of the project's workflows, and name it from
        there. What the bundle does not have stays named as it is, where nothing is."""
        inside = {item.path: item for item in bundle.files}
        kinds = {node["id"]: node["kind"] for node in document["definition"]["nodes"]}
        for place in core_adapter.named_files(document):
            item = inside.get(place.entry["path"])
            if item is None or (place.role == core_adapter.DATA_FILE and kinds[place.node] != "source"):
                continue  # the second: a pipeline takes that one from its connections
            if (place.entry.get("sha256") or item.sha256).lower() != item.sha256:
                raise ProjectError("workflow_invalid_bundle", f"'{item.path}' is not the file that the workflow names",
                                   bundle.source, 422)
            relative = f"{PINNED}/{item.sha256}{Path(item.path).suffix}"
            kept = self.folder / FOLDER / relative
            if core_adapter.verify_snapshot(str(kept), item.sha256) is not None:  # it is not there yet
                kept.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part / item.path, kept)
            place.entry.update(path=relative, sha256=item.sha256)

    def _choose_sources(self, document: Dict[str, Any], sources: Dict[str, Dict[str, Any]]) -> None:
        """Put what was chosen in the sources of a workflow that is brought in (see :meth:`import_workflow`)."""
        left = dict(sources)
        for name, path, nodes in _sources(document):
            choice = left.pop(nodes[0]["id"], None)
            if choice is None:
                continue
            if choice.get("dataset"):
                dataset = ds.find(self.manifest, choice["dataset"])
                steps = {step["id"] for step in dataset["steps"]}
                for node in nodes:
                    node["config"].pop("definition", None)
                    node["config"]["source"] = dataset["name"]
                    state = node["config"].get("state")
                    if isinstance(state, dict) and state.get("step") not in steps:  # it is of another history
                        del node["config"]["state"]
                continue
            if choice.get("file"):
                file, file_type = self._importable(choice["file"])
                if file_type == core_adapter.PICKLE:
                    raise ProjectError("unsupported_file", "Import a pickle file as a dataset first", str(file))
                for node in nodes:
                    self._read_from(node, file, file_type)
            elif path is None:
                raise ProjectError("invalid_request", f"The source '{name}' does not say which file it reads",
                                   status_code=422)
            if self._dataset_of(name) is not None:  # which would be used in its place
                name = ds.unique_name(self.manifest, name)
                for node in nodes:
                    node["config"]["source"] = name
        if left:
            raise ProjectError("invalid_request", f"There is no source '{sorted(left)[0]}' in the workflow",
                               status_code=422)

    @staticmethod
    def _read_from(node: Dict[str, Any], file: Path, file_type: str) -> None:
        """Make a source read another file, with the history it has. How it is read stays while it is of the same
        type."""
        config = node["config"]
        definition = config.get("definition")
        if not isinstance(definition, dict):
            definition = config["definition"] = {}
            if isinstance(config.get("state"), dict):
                del config["state"]
        before = definition.get("file_type") or core_adapter.file_type_of(str(definition.get("path") or ""))
        if before != file_type:
            definition["read_options"] = {}
        definition.pop("sha256", None)
        definition.update(path=str(file), file_type=file_type)
