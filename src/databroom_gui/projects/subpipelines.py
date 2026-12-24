"""The pipelines a workflow's subpipeline nodes are made from: a saved pipeline, at the version it has
(:mod:`databroom_gui.projects.components`), or a copy of the history of a dataset. The datasets their steps read are
copied beside the workflows (``workflows/snapshots/``, named by their content), so nothing done later to the pipeline,
the dataset or its snapshots changes the node.

:class:`SubpipelinesMixin` is the part of ``ProjectSession`` that does it."""

from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.projects import datasets as ds
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.workflow_snapshots import PINNED, copy_checked
from databroom_gui.projects.workflows import FOLDER

BY_POSITION = ("edit_cells", "remove_rows")  # steps that need data with the same rows


class SubpipelinesMixin:
    # ProjectSession provides _lock, _require, folder, _latest, _reference, _component_entry, _pipeline_content and
    # _own_content

    def workflow_subpipeline(self, pipeline_id: Optional[str] = None,
                             dataset_id: Optional[str] = None) -> Dict[str, Any]:
        """``label``, ``pipeline`` (a document for the node's config), ``component`` (which pipeline it is, and at
        which version; ``None``: a copy) and ``warnings`` of the node made from a saved pipeline or from a dataset's
        enabled steps. The workflow is not changed."""
        with self._lock:
            manifest = self._require()
            if bool(pipeline_id) == bool(dataset_id):
                raise ProjectError("invalid_request", "Give a pipeline of the project or a dataset", status_code=422)
            component = None
            if pipeline_id:
                found = self._component_entry(pipeline_id)
                if found is None or found[1] not in manifest["pipelines"]:
                    raise ProjectError("pipeline_not_found", "The pipeline is not in the project", status_code=404)
                version, label = self._latest(pipeline_id), self._component_name(found[1])
                content, component = version["content"], self._reference(pipeline_id, version["digest"], label)
            else:
                dataset = ds.find(manifest, dataset_id)
                enabled = [step for step in dataset["steps"] if step.get("enabled", True)]
                content, label = self._pipeline_content(enabled, {}), dataset["name"]
            steps = content["pipeline"]["steps"]
            if not steps:
                raise ProjectError("no_steps", "There is no step to make a subpipeline from", status_code=409)
            warnings: List[Dict[str, Any]] = []
            for function in BY_POSITION:
                found = sum(1 for step in steps if step.get("function") == function)
                if found:
                    warnings.append({"code": function, "count": found})
            return {"label": label, "component": component, "warnings": warnings, **self._own_content(content)}

    def _pin(self, alias: str, source: Dict[str, Any]) -> Dict[str, Any]:
        """A copy of a dataset's file among the workflows' own, as the node's pipeline refers to it."""
        origin = Path(source["path"])
        relative = f"{PINNED}/{source['sha256']}{origin.suffix}"
        copy_checked(alias, origin, source["sha256"], self.folder / FOLDER / relative)
        return {"path": relative, "file_type": source["file_type"], "read_options": source["read_options"],
                "sha256": source["sha256"]}
