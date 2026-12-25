"""Frozen nodes of the project's workflows, and the files that keep data for workflows.

A node with a ``snapshot`` gives the table of a file instead of computing it (Core ``databroom.workflow.snapshots``).
The files are in ``workflows/snapshots/``, named by their content, with the datasets that subpipelines carry: taking a
snapshot again writes another file, so undoing finds the one before. They are deleted when the project is closed and no
saved workflow, nor the version before it, names them. An exported workflow takes its own along, in
``<name>_snapshots/``.

:class:`WorkflowSnapshotsMixin` is the part of ``ProjectSession`` that does it."""

import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from databroom_gui.projects import manifest as mf
from databroom_gui.projects import snapshots as sn
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.published import NOT_LINKABLE
from databroom_gui.projects.workflows import BACKUPS, FOLDER, _error, read_file
from databroom_gui.services import core_adapter, function_runner
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.paths import real_path

PINNED = "snapshots"  # inside the workflows folder
# They give the table they get, or none, and have to look at it each time
NEVER_FROZEN = ("output", "if", "switch", "assert", "show")
OWN_NAME = re.compile(r"[0-9a-f]{64}(\.[A-Za-z0-9]+)?")
# Why the last run does not serve to keep what a node gives, but another one may
RUN_AGAIN = ("workflow_not_kept", "workflow_no_data", "workflow_changed", "workflow_fallback_used", NOT_LINKABLE)


def copy_checked(name: str, origin: Path, sha256: str, target: Path) -> None:
    """Copy a file whose content is ``sha256`` to ``target``, unless it is there already. ``name``: what it is called
    in the error of one that is missing or changed."""
    problem = core_adapter.verify_snapshot(str(origin), sha256)
    if problem is not None:
        raise ProjectError("snapshot_invalid", f"Snapshot '{name}': {problem}", status_code=409,
                           details={"alias": name})
    if core_adapter.verify_snapshot(str(target), sha256) is None:
        return
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        mf.copy_file(origin, target)
    except OSError as exc:
        raise ProjectError("write_failed", f"Cannot keep the data of '{name}': {exc}", str(target)) from exc


def frozen_files(folder: Path) -> List[Path]:
    """The files the project in ``folder`` keeps for its workflows. Any other one there is not of the app."""
    return [path for path in (folder / FOLDER / PINNED).glob("*") if OWN_NAME.fullmatch(path.name) and path.is_file()]


def delete_unused(folder: Path) -> None:
    """Delete the files that no saved workflow names, nor the version before it. When one of those cannot be read
    nothing is deleted: it may need them."""
    files = frozen_files(folder)
    if not files:
        return
    used = set()
    try:
        for path in (*(folder / FOLDER).glob("*.json"), *(folder / BACKUPS).glob("*.bak")):
            used.update(real_path(folder / FOLDER / entry["path"])
                        for _, entry in core_adapter.carried_files(read_file(path)))
        for path in files:
            if real_path(path) not in used:
                path.unlink(missing_ok=True)
    except (ProjectError, OSError):
        pass


class WorkflowSnapshotsMixin:
    # ProjectSession provides _lock, _require, folder, _session_id, _hashes, _workflow_at, _workflow_entry,
    # _workflow_document, _current_run, _source_read, _ready, _run_ready, _dataset_of, _origin_state, _resolved and _pin

    def take_node_snapshot(self, workflow_id: str, node_id: str, base: str,
                           engine: Optional[str] = None) -> Dict[str, Any]:
        """``snapshot``: what a node gives now, kept with every row, as it goes in the node. The workflow is not
        changed. The last full run is used while it is current; otherwise the node and what it needs are run (its own
        snapshot, if it has one, is not used), which takes the place of no other run."""
        with self._lock:
            document = self._workflow_at(workflow_id, base)[1]
            node = next((item for item in document["definition"]["nodes"] if item["id"] == node_id), None)
            if node is None:
                raise ProjectError("not_found", f"There is no node '{node_id}'", status_code=404)
            if node["kind"] in NEVER_FROZEN:
                raise ProjectError("workflow_invalid_request", "This step gives the table it gets: freeze the one "
                                                               "before it", status_code=422)
            session = self._session_id
            run = None if "snapshot" in node else self._current_run(workflow_id, node_id)
        return self._from_result(workflow_id, node_id, core_adapter.live_document(document, node_id), run, session,
                                 engine, lambda result: self._kept(result, node_id, session))

    def _from_result(self, workflow_id: str, node_id: str, document: Dict[str, Any], run: Optional[Dict[str, Any]],
                     session: str, engine: Optional[str], keep: Callable[[Any], Dict[str, Any]],
                     given: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """What ``keep`` makes of a complete run that has what a node gives: ``run``, if it serves, or another one until
        that node, which takes the place of no other. ``given``: values of parameters for it."""
        if run is not None:
            try:
                return keep(run["result"])
            except CoreOperationError as exc:
                if exc.code not in RUN_AGAIN:
                    raise _error(exc) from exc
        with self._lock:
            if self._session_id != session:
                raise ProjectError("no_project", "The project was closed", status_code=409)
            ready = self._ready(workflow_id, document, "until", [node_id], engine, given)
        result = self._run_ready(ready, mode="full")
        if core_adapter.run_status(result) == "cancelled" or function_runner.cancelled():
            raise ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)
        for ran in core_adapter.run_data(result)["nodes"]:
            if ran["status"] == "failed":
                raise ProjectError(ran["code"], ran["message"], status_code=409,
                                   details={**(ran["details"] or {}), "node_id": ran["node_id"]})
        try:
            return keep(result)
        except CoreOperationError as exc:
            raise _error(exc) from exc

    def _kept(self, result: Any, node_id: str, session: str) -> Dict[str, Any]:
        with self._lock:
            if self.manifest is None or self._session_id != session:
                raise ProjectError("no_project", "The project was closed", status_code=409)
            base_dir = self.folder / FOLDER
        return {"snapshot": core_adapter.take_snapshot(result, node_id, str(base_dir / PINNED), str(base_dir))}

    def _hashed(self, definition: Dict[str, Any]) -> Dict[str, Any]:
        """A source as Core reads it with the hash of its file, which is not read again while it does not change."""
        path = definition["path"]
        try:
            stat = Path(path).stat()
            stamp = [stat.st_mtime_ns, stat.st_size]
            known = self._hashes.get(path)
            if known is None or known[0] != stamp:
                known = self._hashes[path] = (stamp, core_adapter.file_sha256(path))
        except OSError:  # it is not there: Core says so
            return definition
        return {**definition, "sha256": known[1]}

    def workflow_snapshot_states(self, workflow_id: str) -> Dict[str, Dict[str, Any]]:
        """Of each frozen node, whether it would give something else now (``outdated``; ``None``: that cannot be told)
        and whether its file is ``missing``. The files are read outside the lock."""
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            nodes, base_dir = document["definition"]["nodes"], str(self.folder / FOLDER)
            if not any("snapshot" in node for node in nodes):
                return {}
            document = self._resolved(document)
            read = {}
            for node in nodes:
                try:
                    read[node["id"]] = self._source_read(node, missing=True)
                except ProjectError:  # its state is gone
                    pass
        inputs = {node_id: self._hashed(found[0]) for node_id, found in read.items() if found is not None}
        try:
            return core_adapter.snapshot_states(document, inputs, base_dir)
        except CoreOperationError as exc:
            raise _error(exc) from exc

    def workflow_source_of_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """``source`` and ``snapshot`` of a source node with the data of a snapshot of the project. The source is the
        dataset the snapshot came from, to go back to it, or the name it had."""
        with self._lock:
            entry = sn.find(self._require(), snapshot_id)
            kept = self._pin(entry["alias"], {"path": str(self.folder / entry["path"]), "sha256": entry["sha256"],
                                              "file_type": "parquet", "read_options": {}})
            origin = entry.get("origin") or {}
            dataset = next((item for item in self.manifest["datasets"] if item["id"] == origin.get("dataset")), None)
            now = None
            if dataset is not None and self._origin_state(dataset) == origin.get("state"):
                now = self._source_read({"id": "s", "kind": "source", "config": {"source": dataset["id"]}}, True)
        made: Dict[str, Any] = {"path": kept["path"], "file_type": "parquet", "sha256": entry["sha256"],
                                "rows": entry["rows"], "columns": entry["columns"], "taken_at": entry["updated_at"]}
        if now is not None:
            made["origin"] = {"fingerprint": core_adapter.source_fingerprint(self._hashed(now[0]))}
        elif dataset is not None:  # taken from what the dataset was before
            made["origin"] = {"fingerprint": f"snapshot:{origin.get('state')}"}
        return {"source": dataset["name"] if dataset is not None else entry["name"], "snapshot": made}

    # -- files that go with a workflow ------------------------------------------------------------------------
    def _send_along(self, document: Dict[str, Any], target: Path) -> None:
        """Copy the data a workflow keeps beside the file it is exported to, and name it from there. A file whose
        content nobody noted is named where it is."""
        for name, entry in core_adapter.carried_files(document):
            origin = real_path(self.folder / FOLDER / entry["path"])
            if entry.get("sha256"):
                entry["path"] = f"{target.stem}_{PINNED}/{entry['sha256']}{origin.suffix}"
                copy_checked(name, origin, entry["sha256"], target.parent / entry["path"])
            else:
                entry["path"] = str(origin)

    def _brought_in(self, document: Dict[str, Any], folder: Path) -> Dict[str, Any]:
        """A workflow of ``folder`` as one of the project: the data it keeps is copied. What is not there, or is not
        what the workflow says, stays named where it was: it is never used, and the node says so."""
        core_adapter.locate_sources(document, str(folder))
        for name, entry in core_adapter.carried_files(document):
            origin = real_path(folder / entry["path"])
            entry["path"] = str(origin)
            if entry.get("sha256") and core_adapter.verify_snapshot(str(origin), entry["sha256"]) is None:
                relative = f"{PINNED}/{entry['sha256']}{origin.suffix}"
                copy_checked(name, origin, entry["sha256"], self.folder / FOLDER / relative)
                entry["path"] = relative
        return document
