"""Running a project's workflows.

A source node names a dataset of the project (by id or name) and gets its source file with its current history, or
without it (``config.state: "original"``). Core runs the graph, outside the project's lock. The last full run and the
last preview of each workflow are kept while the project is open; a run is *stale* once what made it changed, and only
a current, complete one is written to files.

:class:`WorkflowRunsMixin` is the part of ``ProjectSession`` that does it."""

import copy
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.projects.workflows import _error, revision
from databroom_gui.services import core_adapter, function_runner
from databroom_gui.services.core_adapter import CoreOperationError


INPUT_SAMPLE_ROWS = 1000  # enough to tell the columns that reach a node


def _problem(code: str, message: str, node_id: Optional[str] = None) -> Dict[str, Optional[str]]:
    return {"code": code, "message": message, "node_id": node_id}


def _stamp(path: str) -> Optional[List[int]]:
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return [stat.st_mtime_ns, stat.st_size]


class WorkflowRunsMixin:
    # ProjectSession provides _lock, _require, folder, _session_id, _full_inputs, _full_key, _protected_files,
    # _workflow_entry, _workflow_document, _runs (workflow id -> {mode: run}) and _workflow_cache

    def forget_runs(self) -> None:
        """Drop the results of every run."""
        self._runs = {}
        self._workflow_cache = None

    def _dataset_of(self, name: str) -> Optional[Dict[str, Any]]:
        datasets = self._require()["datasets"]
        return (next((item for item in datasets if item["id"] == name), None)
                or next((item for item in datasets if item.get("name") == name), None))

    @staticmethod
    def _definition(full: Dict[str, Any]) -> Dict[str, Any]:
        """A source as Core reads it, from :meth:`_full_inputs`: the file, its history and what the history reads."""
        return {"path": full["path"], "file_type": full["file_type"], "read_options": full["read_options"],
                "steps": [{key: step[key] for key in ("function", "args", "kwargs", "enabled", "comment")
                           if key in step} for step in full["steps"]],
                "datasets": full["sources"]}

    def _portable(self, document: Dict[str, Any]) -> Dict[str, Any]:
        """``document`` as it is exported: each source that is a dataset of the project says which file it reads and
        with which history, so Core runs it without the project and gives the same data. The datasets its
        subpipelines carry are named by their full path."""
        exported = copy.deepcopy(document)
        for node in exported["definition"]["nodes"]:
            config = node["config"]
            if node["kind"] == "subpipeline":
                core_adapter.locate_pipeline_datasets(config.get("pipeline"), str(self.folder / "workflows"))
            if node["kind"] != "source" or not isinstance(config.get("source"), str):
                continue
            dataset = self._dataset_of(config["source"])
            if dataset is not None:
                steps = [] if config.get("state") == "original" else dataset["steps"]
                config["definition"] = self._definition(self._full_inputs(dataset, steps))
        return exported

    def _workflow_inputs(self, document: Dict[str, Any], planned: Sequence[str]):
        """``(inputs, states)`` of the sources in ``planned`` that are datasets of the project: what Core reads, and
        what tells later whether it changed. The others are left to the definition in their node, if any."""
        inputs: Dict[str, Any] = {}
        states: Dict[str, str] = {}
        for node in document["definition"]["nodes"]:
            config = node["config"]
            if node["kind"] != "source" or node["id"] not in planned or not isinstance(config.get("source"), str):
                continue
            dataset = self._dataset_of(config["source"])
            if dataset is None:
                continue
            steps = [] if config.get("state") == "original" else dataset["steps"]
            full = self._full_inputs(dataset, steps)
            inputs[node["id"]] = self._definition(full)
            states[node["id"]] = self._full_key(full)
        return inputs, states

    def run_workflow(self, workflow_id: str, base: str, scope: str = "all", targets: Sequence[str] = (),
                     mode: str = "full", sample_rows: int = 1000) -> Dict[str, Any]:
        """Run a workflow as it is (``base``: the revision the interface shows)."""
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            if base != revision(document):
                raise ProjectError("revision_conflict", "The workflow changed since it was read", status_code=409)
            try:
                planned = core_adapter.plan_workflow(document, scope, targets)
            except CoreOperationError as exc:
                raise _error(exc) from exc
            inputs, states = self._workflow_inputs(document, planned)
            if self._workflow_cache is None:
                self._workflow_cache = core_adapter.workflow_cache()
            cache, session, folder = self._workflow_cache, self._session_id, self.folder
        try:
            result = core_adapter.run_workflow(
                document, inputs=inputs, scope=scope, targets=list(targets), mode=mode, sample_rows=sample_rows,
                cache=cache, cancel=function_runner.cancelled, base_dir=str(folder / "workflows"))
        except CoreOperationError as exc:
            raise _error(exc) from exc
        # a cancelled run changes nothing (a function killed by the cancellation shows as a failed node)
        if core_adapter.run_status(result) == "cancelled" or function_runner.cancelled():
            raise ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)
        run = {"result": result, "revision": base, "states": states,
               "digest": core_adapter.workflow_digest(document),
               "files": {path: _stamp(path) for path in core_adapter.run_files(result)}}
        with self._lock:
            if self.manifest is None or self._session_id != session:
                raise ProjectError("no_project", "The project was closed", status_code=409)
            self._runs.setdefault(workflow_id, {})[mode] = run
            return self._described_run(workflow_id, run)

    def workflow_node_inputs(self, workflow_id: str, node_id: str) -> Dict[str, Any]:
        """The columns that reach a node, for its forms: what is before it is run on the first rows and nothing of it
        is kept as a run. A connection whose columns cannot be told has ``None``, and ``problem`` says why."""
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            if not any(node["id"] == node_id for node in document["definition"]["nodes"]):
                raise ProjectError("not_found", f"There is no node '{node_id}'", status_code=404)
            edges = sorted((edge for edge in document["definition"]["edges"] if edge["to"]["node"] == node_id),
                           key=lambda edge: (edge["to"]["port"], edge.get("order", 0), edge["id"]))
            if not edges:
                return {"inputs": [], "problem": None}
            if self._workflow_cache is None:
                self._workflow_cache = core_adapter.workflow_cache()
            cache, folder = self._workflow_cache, self.folder
        origins = list(dict.fromkeys(edge["from"]["node"] for edge in edges))
        columns: Dict[str, Any] = {}
        problem = None
        try:
            with self._lock:
                planned = core_adapter.plan_workflow(document, "until", origins)
                sources, _ = self._workflow_inputs(document, planned)
            result = core_adapter.run_workflow(
                document, inputs=sources, scope="until", targets=origins, mode="preview",
                sample_rows=INPUT_SAMPLE_ROWS, cache=cache, base_dir=str(folder / "workflows"))
        except CoreOperationError as exc:
            problem = _problem(exc.code, exc.message, (exc.details or {}).get("node_id"))
        except ProjectError as exc:
            problem = _problem(exc.code, exc.message)
        else:
            for node in core_adapter.run_data(result)["nodes"]:
                columns[node["node_id"]] = node["columns"]
                if node["code"] is not None and problem is None:
                    problem = _problem(node["code"], node["message"], node["node_id"])
        return {"inputs": [{"port": edge["to"]["port"], "node": edge["from"]["node"],
                            "columns": columns.get(edge["from"]["node"])} for edge in edges],
                "problem": problem}

    def _stale(self, workflow_id: str, run: Dict[str, Any]) -> bool:
        try:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            if core_adapter.workflow_digest(document) != run["digest"]:
                return True
            if any(_stamp(path) != stamp for path, stamp in run["files"].items()):
                return True
            _, states = self._workflow_inputs(document, list(run["states"]))
        except (ProjectError, CoreOperationError):  # a dataset or its file is gone
            return True
        return states != run["states"]

    def _described_run(self, workflow_id: str, run: Dict[str, Any]) -> Dict[str, Any]:
        data = core_adapter.run_data(run["result"])
        data.update({"revision": run["revision"], "stale": self._stale(workflow_id, run)})
        return data

    def workflow_runs(self, workflow_id: str) -> List[Dict[str, Any]]:
        """The runs kept: the full one and the preview, without their tables."""
        with self._lock:
            self._workflow_entry(workflow_id)
            kept = self._runs.get(workflow_id, {})
            return [self._described_run(workflow_id, kept[mode]) for mode in ("full", "preview") if mode in kept]

    def _run(self, workflow_id: str, run_id: str) -> Dict[str, Any]:
        self._workflow_entry(workflow_id)
        for run in self._runs.get(workflow_id, {}).values():
            if core_adapter.run_id(run["result"]) == run_id:
                return run
        raise ProjectError("run_not_found", "The results of that run are no longer kept", status_code=404)

    def workflow_run_rows(self, workflow_id: str, run_id: str, node_id: str, offset: int,
                          limit: int) -> Dict[str, Any]:
        with self._lock:
            result = self._run(workflow_id, run_id)["result"]
        try:
            return core_adapter.run_rows(result, node_id, offset, limit)
        except CoreOperationError as exc:
            raise _error(exc) from exc

    def publish_workflow_run(self, workflow_id: str, run_id: str, targets: Dict[str, Dict[str, str]],
                             overwrite: bool = False) -> Dict[str, Any]:
        """Write outputs of a run to files: ``targets`` is output -> ``{folder, name, format}``."""
        with self._lock:
            run = self._run(workflow_id, run_id)
            if self._stale(workflow_id, run):
                raise ProjectError("run_stale", "The results are old: run the workflow again", status_code=409)
            paths = {key: self._output_path(target) for key, target in targets.items()}
            protected = [str(path) for path in self._protected_files()]
        try:
            written = core_adapter.publish_run(run["result"], paths, overwrite, protected,
                                               function_runner.cancelled)
        except CoreOperationError as exc:
            raise _error(exc) from exc
        return {"written": written}

    @staticmethod
    def _output_path(target: Dict[str, str]) -> str:
        """The file of one output, with the checks an export has."""
        extension = core_adapter.EXPORT_FORMATS.get(target.get("format", ""))
        if extension is None:
            raise ProjectError("invalid_format", f"Unsupported export format: {target.get('format')}",
                               status_code=422)
        folder = target.get("folder") or ""
        directory = Path(folder).expanduser()
        if not folder or not directory.is_dir():
            raise ProjectError("not_found", "The folder does not exist", str(directory), 404)
        name = (target.get("name") or "").strip()
        if name.lower().endswith(extension):
            name = name[: -len(extension)]
        return str(directory / f"{check_name(name)}{extension}")
