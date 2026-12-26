import json
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field, model_validator

from databroom_gui.api.routes.datasets import MAX_WINDOW_ROWS
from databroom_gui.api.routes.tasks import as_task
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.session import ProjectSession
from databroom_gui.projects.workflows import catalog as node_catalog

router = APIRouter()

Engine = Literal["auto", "pandas", "polars"]


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class CreateBody(BaseModel):
    name: str


class UpdateBody(BaseModel):
    document: Dict[str, Any]
    revision: str  # of the document the change was made on


class StepBody(BaseModel):
    revision: str  # of the document to undo or redo


class RunBody(BaseModel):
    revision: str
    scope: str = "all"
    targets: List[str] = []
    mode: str = "full"
    sample_rows: int = Field(1000, ge=1, le=100_000)
    automatic: bool = False  # nobody asked for it: refused when it would read too much
    engine: Optional[Engine] = None  # the general one: for a workflow and a project that set none
    parameters: Dict[str, Any] = {}  # values of its parameters only for this run
    rounds: Dict[str, Any] = {}  # loop -> the value of the round that a preview, or a look inside it, runs
    loop: Optional[str] = None  # run one round of it to see its inside: the targets are nodes in there


class OutputTarget(BaseModel):
    folder: str
    name: str
    format: str


class PublishBody(BaseModel):
    targets: Dict[str, OutputTarget]
    overwrite: bool = False
    allow_partial: bool = False  # also when other branches of the run failed


class NewDataset(BaseModel):
    node: str  # an output or any other node of the run
    name: str
    linked: bool = True  # it says when it is outdated, and is made again when asked


class DatasetsBody(BaseModel):
    datasets: List[NewDataset] = Field(min_length=1)
    allow_partial: bool = False  # as in PublishBody


class CheckBody(BaseModel):
    document: Dict[str, Any]


class OrderBody(BaseModel):
    document: Dict[str, Any]
    scope: str = "all"
    targets: List[str] = []


class CodeBody(BaseModel):
    revision: str
    language: str
    scope: str = "all"
    targets: List[str] = []
    engine: Optional[Engine] = None  # the general one, as in a run
    automatic: bool = False  # nobody asked for it: refused when it would read too much


class NotebookBody(BaseModel):
    revision: str
    language: str
    name: str
    scope: str = "all"
    targets: List[str] = []
    engine: Optional[Engine] = None
    folder: Optional[str] = None  # export to this folder; None = the project's scripts/ folder
    overwrite: bool = False


class SubpipelineBody(BaseModel):
    pipeline: Optional[str] = None  # one of the project's, or
    dataset: Optional[str] = None   # the history of one of its datasets


class OperationBody(BaseModel):
    name: str
    type: Literal["function", "macro"]
    scope: Literal["project", "library"] = "project"


class ComponentBody(BaseModel):
    document: Dict[str, Any]
    node: str
    mode: Literal["pinned", "live", "embedded"]
    digest: Optional[str] = None  # the version; without it, the latest one
    loop: Optional[str] = None  # the one the node is in


class CollapseBody(BaseModel):
    document: Dict[str, Any]
    nodes: List[str]
    label: Optional[str] = None
    loop: Optional[str] = None  # the one they are in


class NodeSnapshotBody(BaseModel):
    revision: str
    engine: Optional[Engine] = None  # the general one, as in a run


class ProjectSnapshotBody(BaseModel):
    snapshot: str  # one of the project's, taken in Data Cleaning


class FileBody(BaseModel):
    path: str


class SourceChoice(BaseModel):
    """What a source of an imported workflow reads: a dataset of the project, another file or the one it says."""

    dataset: Optional[str] = None
    file: Optional[str] = None
    own: bool = False

    @model_validator(mode="after")
    def _only_one(self) -> "SourceChoice":
        if [bool(self.dataset), bool(self.file), self.own].count(True) != 1:
            raise ValueError("choose 'dataset', 'file' or 'own'")
        return self


class ImportBody(FileBody):
    sources: Dict[str, SourceChoice] = {}  # by the node that names each one in what was inspected


class ExportBody(BaseModel):
    folder: str
    name: Optional[str] = None
    overwrite: bool = False
    format: Literal["json", "bundle"] = "json"
    data: bool = False  # in a bundle: the files its sources read,
    snapshots: bool = False  # those of its frozen steps and of what it carries
    runs: bool = False  # and the record of its runs, which names files of this computer
    parameters: Optional[List[str]] = None  # those whose value, of the project or the computer, is written; null = all
    follow: bool = False  # what it follows stays so, instead of being fixed at its version


def _name(request: Request, workflow_id: str) -> str:
    manifest = _session(request).manifest or {}
    return next((item.get("name") for item in manifest.get("workflows", []) if item.get("id") == workflow_id),
                workflow_id)


@router.get("/workflow-catalog")
def catalog() -> Dict[str, Any]:
    """The port types and node kinds, with the ports of every operation (its parameters: /api/operations)."""
    return node_catalog()


@router.get("/workflow-cache")
def cache_usage(request: Request) -> Dict[str, Any]:
    """What the results kept for the next runs of the open project take: ``memory_bytes`` and ``disk`` (``results``,
    ``bytes``)."""
    return _session(request).workflow_cache_usage()


@router.delete("/workflow-cache")
def empty_cache(request: Request) -> Dict[str, Any]:
    """Delete them: they are made again when they are needed. Snapshots and the last results are not touched."""
    return _session(request).empty_workflow_cache()


@router.post("/workflows/check")
def check(body: CheckBody, request: Request) -> Dict[str, Any]:
    """The problems and ports of a document that is being edited, without saving it: ``issues``, ``ports``, the code
    to confirm (``untrusted``), what each node can take from somewhere else (``bindings``), what may not be what was
    meant (``notices``), what the ``parameters`` are worth and how the ``components`` of its nodes stand. ``inside`` has
    the same of the graph of each loop."""
    return _session(request).check_document(body.document)


@router.post("/workflows/order")
def order(body: OrderBody, request: Request) -> Dict[str, Any]:
    """The order in which a script writes the nodes of a document that is being edited, without saving it: ``nodes``,
    the ``choices`` where another one could go, what each one ``needs`` to go after and what of its
    ``export_preferences`` does not fit the graph any more (``added``, ``removed``, ``moved``)."""
    return _session(request).workflow_order(body.document, body.scope, body.targets)


@router.post("/workflows/collapse")
def collapse(body: CollapseBody, request: Request) -> Dict[str, Any]:
    """``document`` with the chain of ``nodes`` as one subpipeline node (``node_id``). Nothing is saved or run."""
    return _session(request).collapse_document(body.document, body.nodes, body.label, body.loop)


@router.post("/workflows/subpipelines")
def subpipeline(body: SubpipelineBody, request: Request) -> Dict[str, Any]:
    """What a subpipeline node made from a saved pipeline, pinned at the version it has (``component``), or from a copy
    of a dataset's history is configured with."""
    return _session(request).workflow_subpipeline(body.pipeline, body.dataset)


@router.post("/workflows/operations")
def own_operation(body: OperationBody, request: Request) -> Dict[str, Any]:
    """What a node that runs a function or a macro of the user has: ``label``, ``config`` and ``component``, pinned at
    the version it has. One of the library is copied to the project, whose ``state`` is in the answer."""
    return _session(request).workflow_operation(body.name, body.type, body.scope)


@router.get("/workflows/components/{component_id}")
def component_versions(component_id: str, request: Request) -> Dict[str, Any]:
    """The versions there are of a saved pipeline, a function or a macro: the current one first."""
    return _session(request).component_versions(component_id)


@router.post("/workflows/component")
def component(body: ComponentBody, request: Request) -> Dict[str, Any]:
    """What a node would have at another version of what it was made from, or following it another way, what changes and
    the problems it would have. Nothing is saved."""
    return _session(request).component_change(body.document, body.node, body.mode, body.digest, body.loop)


@router.post("/workflows/snapshots")
def project_snapshot(body: ProjectSnapshotBody, request: Request) -> Dict[str, Any]:
    """What a source node made from a snapshot of the project has: its ``source`` and its ``snapshot``, a copy that does
    not change with it."""
    return _session(request).workflow_source_of_snapshot(body.snapshot)


@router.get("/workflows")
def listing(request: Request) -> List[Dict[str, Any]]:
    """The project's workflows, each with the problem that stops it from opening, if any."""
    return _session(request).workflows()


@router.post("/workflows")
def create(body: CreateBody, request: Request) -> Dict[str, Any]:
    """An empty workflow. The answer is the project state with ``workflow`` (id, revision, document)."""
    return _session(request).create_workflow(body.name)


@router.post("/workflows/inspect")
def inspect_file(body: FileBody, request: Request) -> Dict[str, Any]:
    """What a workflow file or a bundle would bring: its ``sources`` and whether their files are there, what else is
    ``missing``, the ``functions`` it has and whether they are trusted here, and the ``packages`` it was used with.
    Nothing is written or run."""
    return _session(request).inspect_workflow_file(body.path)


@router.post("/workflows/import")
def import_file(body: ImportBody, request: Request):
    """Copy a workflow file or what a bundle has into the project, or a task. Nothing in it is run. ``sources``: what
    to read in the place of the files it names."""
    session = _session(request)
    return as_task(request, "import", Path(body.path).name, None,
                   lambda: session.import_workflow(body.path, {key: choice.model_dump()
                                                               for key, choice in body.sources.items()}))


@router.get("/workflows/{workflow_id}")
def one(workflow_id: str, request: Request) -> Dict[str, Any]:
    return _session(request).workflow(workflow_id)


@router.put("/workflows/{workflow_id}")
def update(workflow_id: str, body: UpdateBody, request: Request) -> Dict[str, Any]:
    """Replace the document; 409 ``revision_conflict`` when it changed since ``revision``."""
    return _session(request).update_workflow(workflow_id, body.document, body.revision)


@router.post("/workflows/{workflow_id}/undo")
def undo(workflow_id: str, body: StepBody, request: Request) -> Dict[str, Any]:
    """The document before the last change (the viewport stays). 409 ``nothing_to_undo`` or ``revision_conflict``."""
    return _session(request).undo_workflow(workflow_id, body.revision)


@router.post("/workflows/{workflow_id}/redo")
def redo(workflow_id: str, body: StepBody, request: Request) -> Dict[str, Any]:
    return _session(request).redo_workflow(workflow_id, body.revision)


@router.delete("/workflows/{workflow_id}")
def remove(workflow_id: str, request: Request) -> Dict[str, Any]:
    """Take the workflow out of the project. Its file is deleted when the project is saved."""
    return _session(request).remove_workflow(workflow_id)


@router.get("/workflows/{workflow_id}/export")
def export_contents(workflow_id: str, request: Request) -> Dict[str, Any]:
    """What can go with a workflow, to choose it before exporting: ``files`` and their size, how many ``runs``, the
    parameters it takes from outside (``inherited``) and what it follows (``live``)."""
    return _session(request).workflow_export(workflow_id)


@router.post("/workflows/{workflow_id}/export")
def export(workflow_id: str, body: ExportBody, request: Request):
    """Write a workflow to a file, alone or as a bundle, or a task."""
    session = _session(request)
    return as_task(request, "export", _name(request, workflow_id), None,
                   lambda: session.export_workflow(workflow_id, body.folder, body.name, body.overwrite, body.format,
                                                   body.data, body.snapshots, body.runs, body.parameters,
                                                   body.follow))


@router.post("/workflows/{workflow_id}/run")
def run(workflow_id: str, body: RunBody, request: Request):
    """Run a workflow as it is at ``revision``: the run (status of every node, outputs, ``parameters`` with the
    ``level`` of each value, ``stale``), or a task. 422 ``workflow_missing_parameter``: one has no value. With ``loop``,
    one round of it, whose nodes are those of the answer (``loop`` says which round). A new one cancels the one of the
    same workflow and mode that is still running."""
    session = _session(request)
    return as_task(request, "workflow", _name(request, workflow_id), None,
                   lambda: session.run_workflow(workflow_id, body.revision, body.scope, body.targets, body.mode,
                                                body.sample_rows, body.engine, body.automatic, body.parameters,
                                                body.rounds, body.loop),
                   key=f"{workflow_id} {'' if body.loop is None else 'inside '}{body.mode}")


@router.post("/workflows/{workflow_id}/code")
def code(workflow_id: str, body: CodeBody, request: Request):
    """The script that does what a workflow does, or the part of it that ``scope`` and ``targets`` need, or a task: a
    new one cancels the one that is being written. What the language cannot do is in ``problems``, and the script
    stops there. Except in Databroom's own language the data of every node is looked at: 409 ``untrusted_code`` or
    ``automatic_limit``."""
    session = _session(request)
    return as_task(request, "code", _name(request, workflow_id), None,
                   lambda: session.workflow_code(workflow_id, body.revision, body.language, body.scope, body.targets,
                                                 body.engine, body.automatic),
                   key=f"{workflow_id} code")


@router.post("/workflows/{workflow_id}/notebook")
def notebook(workflow_id: str, body: NotebookBody, request: Request):
    """Write that script as a Jupyter notebook and return the path written, or a task."""
    session = _session(request)
    return as_task(request, "notebook", _name(request, workflow_id), None,
                   lambda: session.export_workflow_notebook(workflow_id, body.revision, body.language, body.name,
                                                            body.scope, body.targets, body.engine, body.folder,
                                                            body.overwrite))


@router.get("/workflows/{workflow_id}/progress")
def progress(workflow_id: str, request: Request) -> Dict[str, Any]:
    """How the runs under way go: ``full``, ``preview`` and ``inside`` (a round of a loop), each node id -> status, or
    null when none is running, and the ``rounds`` of the complete one: loop -> ``done`` and ``total``."""
    return _session(request).workflow_progress(workflow_id)


@router.get("/workflows/{workflow_id}/snapshots")
def snapshots(workflow_id: str, request: Request) -> Dict[str, Any]:
    """How the snapshot of each frozen node stands: ``outdated`` (it would give something else now; null: that cannot
    be told) and ``missing`` (its file is not there)."""
    return _session(request).workflow_snapshot_states(workflow_id)


@router.post("/workflows/{workflow_id}/nodes/{node_id}/snapshot")
def node_snapshot(workflow_id: str, node_id: str, body: NodeSnapshotBody, request: Request):
    """Keep what a node gives now, with every row: the ``snapshot`` to write in the node, or a task. It is taken from
    the last run when that is current, and otherwise the node and what it needs are run. The workflow is not
    changed."""
    session = _session(request)
    return as_task(request, "snapshot", _name(request, workflow_id), None,
                   lambda: session.take_node_snapshot(workflow_id, node_id, body.revision, body.engine),
                   key=f"{workflow_id} snapshot")


@router.get("/workflows/{workflow_id}/nodes/{node_id}/inputs")
def node_inputs(workflow_id: str, node_id: str, request: Request, engine: Optional[Engine] = None,
                loop: Optional[str] = None, rounds: Optional[str] = None) -> Dict[str, Any]:
    """The columns and engine that reach a node (on the first rows), for its forms: ``inputs``, the ``engine`` the
    node works in and ``problem``. A branch that no decision chooses has its columns too. ``engine``: the general one,
    as in a run. ``loop``: the one the node is in. ``rounds``: as in a run, in JSON."""
    try:
        chosen = json.loads(rounds) if rounds else {}
    except ValueError:
        chosen = None
    if not isinstance(chosen, dict):
        raise ProjectError("invalid_request", "'rounds' is a JSON object", status_code=422)
    return _session(request).workflow_node_inputs(workflow_id, node_id, engine, loop, chosen)


@router.get("/workflows/{workflow_id}/runs")
def runs(workflow_id: str, request: Request) -> List[Dict[str, Any]]:
    """The last full run, the last preview and the last ones inside a loop."""
    return _session(request).workflow_runs(workflow_id)


@router.get("/workflows/{workflow_id}/runs/{run_id}/rows")
def run_rows(workflow_id: str, run_id: str, request: Request, node: str = Query(...),
             offset: int = Query(0, ge=0), limit: int = Query(200, ge=1, le=MAX_WINDOW_ROWS),
             port: Optional[str] = None,
             round_number: Optional[int] = Query(None, ge=1, alias="round")) -> Dict[str, Any]:
    """A window of the rows of one node of a run. Of a loop: ``port``, which of its tables (the first one without it),
    and ``round``, only the rows of that one."""
    return _session(request).workflow_run_rows(workflow_id, run_id, node, offset, limit, port, round_number)


@router.get("/workflows/{workflow_id}/runs/{run_id}/failing-rows")
def failing_rows(workflow_id: str, run_id: str, request: Request, node: str = Query(...), check: int = Query(..., ge=0),
                 columns: Optional[str] = None, offset: int = Query(0, ge=0),
                 limit: int = Query(200, ge=1, le=MAX_WINDOW_ROWS)) -> Dict[str, Any]:
    """A window of the rows that do not meet a rule of an ``assert``: the one at the position ``check``, for one of its
    ``columns`` when it looks at several. 409 ``workflow_not_kept``: the table it looked at is not there any more."""
    return _session(request).workflow_failing_rows(workflow_id, run_id, node, check, columns, offset, limit)


@router.get("/workflows/{workflow_id}/runs/{run_id}/profile")
def run_profile(workflow_id: str, run_id: str, request: Request, node: str = Query(...),
                top: int = Query(5, ge=1, le=50), port: Optional[str] = None,
                round_number: Optional[int] = Query(None, ge=1, alias="round")) -> Dict[str, Any]:
    """Schema and statistics of the rows of one node of a run. ``port`` and ``round`` as for its rows."""
    return _session(request).workflow_run_profile(workflow_id, run_id, node, top, port, round_number)


@router.post("/workflows/{workflow_id}/runs/{run_id}/publish")
def publish(workflow_id: str, run_id: str, body: PublishBody, request: Request):
    """Write outputs of a complete, current run to files. 409 ``run_partial``: some branches of it failed, and writing
    the others has to be asked for."""
    session = _session(request)
    targets = {key: target.model_dump() for key, target in body.targets.items()}
    return as_task(request, "export", _name(request, workflow_id), None,
                   lambda: session.publish_workflow_run(workflow_id, run_id, targets, body.overwrite,
                                                        body.allow_partial))


@router.post("/workflows/{workflow_id}/runs/{run_id}/datasets")
def publish_datasets(workflow_id: str, run_id: str, body: DatasetsBody, request: Request):
    """Make datasets of the project from what nodes of a complete, current run gave, all or none. The answer is the
    project state with their ids (``published``), in the order asked; the active dataset stays. 409 ``project_cycle``:
    a linked one would be made from itself; 422 ``not_linkable``: it could not be told when it is outdated."""
    session = _session(request)
    items = [item.model_dump() for item in body.datasets]
    return as_task(request, "publish", _name(request, workflow_id), None,
                   lambda: session.publish_datasets(workflow_id, run_id, items, body.allow_partial))


@router.get("/workflows/{workflow_id}/history")
def history(workflow_id: str, request: Request) -> List[Dict[str, Any]]:
    """The record of the complete runs, the newest first: what ran, with what, how it went and what it wrote. It is
    kept with the project and has nothing to do with undoing changes."""
    return _session(request).workflow_history(workflow_id)


@router.delete("/workflows/{workflow_id}/history")
def forget_history(workflow_id: str, request: Request) -> List[Dict[str, Any]]:
    return _session(request).forget_workflow_history(workflow_id)
