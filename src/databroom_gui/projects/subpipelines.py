"""The pipelines a workflow's subpipeline nodes are made from: a saved pipeline or the history of a dataset, copied into
the node. The datasets their steps read are copied beside the workflows (``workflows/snapshots/``, named by their
content), so nothing done later to the pipeline, the dataset or its snapshots changes the node.

:class:`SubpipelinesMixin` is the part of ``ProjectSession`` that does it."""

from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import snapshots as sn
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.workflows import FOLDER, _error
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

PINNED = "snapshots"  # inside the workflows folder
BY_POSITION = ("edit_cells", "remove_rows")  # steps that need data with the same rows


class SubpipelinesMixin:
    # ProjectSession provides _lock, _require, folder

    def workflow_subpipeline(self, pipeline_id: Optional[str] = None,
                             dataset_id: Optional[str] = None) -> Dict[str, Any]:
        """``label``, ``pipeline`` (a document for the node's config) and ``warnings`` of the node made from a saved
        pipeline or from a dataset's enabled steps. The workflow is not changed."""
        with self._lock:
            manifest = self._require()
            if bool(pipeline_id) == bool(dataset_id):
                raise ProjectError("invalid_request", "Give a pipeline of the project or a dataset", status_code=422)
            label, steps, own = (self._saved_steps(manifest, pipeline_id) if pipeline_id
                                 else self._history_steps(manifest, dataset_id))
            if not steps:
                raise ProjectError("no_steps", "There is no step to make a subpipeline from", status_code=409)
            known = sn.by_alias(manifest)
            pinned = {}
            for alias in core_adapter.referenced_aliases(steps):
                source = own.get(alias)
                if source is None and alias in known:
                    entry = known[alias]
                    source = {"path": str(self.folder / entry["path"]), "sha256": entry["sha256"],
                              "file_type": "parquet", "read_options": {}}
                if source is not None:  # any other one is connected on the canvas
                    pinned[alias] = self._pin(alias, source)
            warnings: List[Dict[str, Any]] = []
            for function in BY_POSITION:
                found = sum(1 for step in steps if step.get("function") == function)
                if found:
                    warnings.append({"code": function, "count": found})
            return {"label": label, "pipeline": core_adapter.pipeline_document(steps, pinned), "warnings": warnings}

    def _history_steps(self, manifest: Dict[str, Any], dataset_id: str):
        dataset = ds.find(manifest, dataset_id)
        return dataset["name"], [step for step in dataset["steps"] if step.get("enabled", True)], {}

    def _saved_steps(self, manifest: Dict[str, Any], pipeline_id: str):
        entry = next((item for item in manifest["pipelines"] if item.get("id") == pipeline_id), None)
        if entry is None:
            raise ProjectError("pipeline_not_found", "The pipeline is not in the project", status_code=404)
        file = self.folder / entry["path"]
        if not file.is_file():
            raise ProjectError("not_found", "The pipeline file was not found", str(file), 404)
        try:
            document = core_adapter.read_pipeline_document(str(file))
            carried = [alias for alias, source in document["datasets"].items()
                       if isinstance(source, dict) and source.get("sha256")]
            own = core_adapter.pipeline_sources(document, str(file.parent), carried)
        except CoreOperationError as exc:
            raise _error(exc, file) from exc
        return entry["name"], document["steps"], own

    def _pin(self, alias: str, source: Dict[str, Any]) -> Dict[str, Any]:
        """A copy of a dataset's file among the workflows' own, as the node's pipeline refers to it."""
        origin = Path(source["path"])
        problem = core_adapter.verify_snapshot(str(origin), source["sha256"])
        if problem is not None:
            raise ProjectError("snapshot_invalid", f"Snapshot '{alias}': {problem}", status_code=409,
                               details={"alias": alias})
        relative = f"{PINNED}/{source['sha256']}{origin.suffix}"
        target = self.folder / FOLDER / relative
        if core_adapter.verify_snapshot(str(target), source["sha256"]) is not None:
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                mf.copy_file(origin, target)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot keep the dataset '{alias}': {exc}", str(target)) from exc
        return {"path": relative, "file_type": source["file_type"], "read_options": source["read_options"],
                "sha256": source["sha256"]}
