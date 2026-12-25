from pathlib import PurePath
from typing import Any, Dict, List, Literal, Optional, Tuple

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field, NonNegativeInt

from databroom_gui.api.routes.tasks import as_task, dataset_name
from databroom_gui.api.waiting import while_wanted
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.session import ProjectSession
from databroom_gui.services.filesystem import MAX_SCAN_FILES

router = APIRouter()

PREVIEW_ROWS = 500
MAX_PREVIEW_ROWS = 5000
MAX_WINDOW_ROWS = 1000  # rows per request of the virtualized table
PREVIEW_STEP_SAMPLE = 1000  # leading rows a step preview runs on
PREVIEW_STEP_SHOWN = 100  # rows of the preview result sent to the modal
PROFILE_TOP = 5  # most frequent values listed per column
IMPORT_PREVIEW_ROWS = 50  # first rows read from a file before importing it
MAX_SEED = 2 ** 53 - 1  # the largest whole number a browser keeps exactly
MAX_COMMENT = 10_000  # characters of the description of a step
MAX_ROW_RANGES = 10_000  # separate groups of rows one request may remove


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class SampleBody(BaseModel):
    rows: int = Field(ge=0)  # 0 = every row
    take: Literal["first", "last", "random"] = "first"
    seed: Optional[int] = Field(None, ge=0, le=MAX_SEED)  # of the random rows; None = a new one


class ImportBody(BaseModel):
    path: str
    copy_file: bool = Field(False, alias="copy")
    name: Optional[str] = None
    sep: Optional[str] = None
    sheet: Optional[str] = None
    encoding: Optional[str] = None
    sample: Optional[SampleBody] = None  # rows to work on; None = the app decides from the size of the file
    engine: Optional[Literal["auto", "pandas", "polars"]] = None  # None = the one of the project's settings
    trusted: bool = False  # of a pickle file, which can run code: the user trusts it
    activate: bool = True  # make it the active dataset (of several files imported together, only the first)


class SeparatorsBody(BaseModel):
    paths: List[str] = Field(max_length=MAX_SCAN_FILES)


class ImportPreviewBody(BaseModel):
    path: Optional[str] = None  # a file to import, or
    dataset_id: Optional[str] = None  # the source of this dataset, to read it in another way
    sep: Optional[str] = None
    sheet: Optional[str] = None
    encoding: Optional[str] = None
    trusted: bool = False  # of a pickle file, which can run code: the user trusts it


class ReadBody(BaseModel):
    sep: Optional[str] = None
    sheet: Optional[str] = None
    encoding: Optional[str] = None
    sample: Optional[SampleBody] = None  # rows to work on; None or 0 rows = all
    engine: Optional[Literal["auto", "pandas", "polars"]] = None  # None = the one of the project's settings


class SourceFileBody(BaseModel):
    path: str


class StepBody(BaseModel):
    function: str
    args: List[Any] = []
    kwargs: Dict[str, Any] = {}


class NewStepBody(StepBody):
    index: Optional[int] = Field(None, ge=0)  # insert at this position; None = append
    replace: bool = False  # remove the steps from ``index`` on instead of keeping them after the new step


class BranchBody(BaseModel):
    at: int = Field(ge=0)  # the new dataset starts from the state after this many steps
    name: Optional[str] = None
    step: Optional[StepBody] = None  # a new step to add to it


class PreviewStepBody(StepBody):
    mode: Literal["append", "edit", "insert"] = "append"
    at: Optional[int] = Field(None, ge=0)  # edit: the step's index; insert: the new step's position


class StepChangeBody(BaseModel):
    enabled: Optional[bool] = None
    comment: Optional[str] = Field(None, max_length=MAX_COMMENT)  # Markdown; "" removes it
    rows_checked: bool = False  # the rows a remove_rows step removes were reviewed: they are the right ones


class MoveBody(BaseModel):
    to: int = Field(ge=0)


class ExportBody(BaseModel):
    folder: str
    name: str
    format: str = "csv"
    at: Optional[int] = Field(None, ge=0)
    overwrite: bool = False


class EditCellsBody(BaseModel):
    row: int = Field(ge=0)  # top-left cell of the selection (positions)
    column: int = Field(ge=0)
    height: int = Field(1, ge=1)
    width: int = Field(1, ge=1)
    mode: Literal["edit", "paste", "clear"]
    text: str = ""


class RemoveRowsBody(BaseModel):
    # [first, last] ranges of positions, both included
    rows: List[Tuple[NonNegativeInt, NonNegativeInt]] = Field(min_length=1, max_length=MAX_ROW_RANGES)


class SelectBody(BaseModel):
    dataset_id: Optional[str] = None


@router.post("/datasets/import")
def import_dataset(body: ImportBody, request: Request) -> Dict[str, Any]:
    """Add a data file to the open project (linked, or copied into datasets/; of a pickle file, its table as a Parquet
    file). A task when the interface asks for one (see api/routes/tasks.py)."""
    sample = body.sample.model_dump() if body.sample else None
    return as_task(request, "import", PurePath(body.path or "").name or body.path, None,
                   lambda: _session(request).import_dataset(body.path, body.copy_file, body.name, body.sep, body.sheet,
                                                            body.encoding, sample, body.engine, body.trusted,
                                                            body.activate))


@router.post("/datasets/separators")
def separators(body: SeparatorsBody, request: Request) -> Dict[str, Any]:
    """Per delimited text file of ``paths``: the ``separator`` it is read with when none is chosen and the one
    ``detected`` in its first lines, to see which files one configuration does not fit."""
    return {"separators": _session(request).separators(body.paths)}


@router.post("/datasets/count-rows")
async def count_rows(body: ImportPreviewBody, request: Request) -> Dict[str, Any]:
    """Rows of a file before importing it (``rows``, ``None`` when only reading it whole would tell) and the
    size of the sample it would open with (``sample_rows``, ``None``: whole)."""
    return await while_wanted(request, lambda cancellation: _session(request).count_rows(
        body.path, body.sep, body.sheet, body.encoding, body.trusted, cancellation, body.dataset_id))


@router.get("/datasets/{dataset_id}/source-rows")
def source_rows(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Rows of the dataset's source file, like ``count-rows``."""
    return _session(request).source_rows(dataset_id)


@router.put("/datasets/{dataset_id}/sample")
def set_sample(dataset_id: str, body: SampleBody, request: Request) -> Dict[str, Any]:
    """Choose the rows of its source the dataset works on (``rows`` 0: all). Random rows with the
    same ``seed`` are the same ones. Returns the project state. A task when the interface asks for one."""
    return as_task(request, "sample", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).set_sample(dataset_id, body.rows or None, body.take, body.seed))


@router.post("/datasets/{dataset_id}/parquet-copy")
def save_parquet_copy(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Keep the source polars cannot read directly as a Parquet file in the project; it is read directly from then
    on. The steps run again; it can be undone. Returns the project state. A task when the interface asks for one."""
    return as_task(request, "parquet", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).save_parquet_copy(dataset_id))


@router.put("/datasets/{dataset_id}/source")
def set_read(dataset_id: str, body: ReadBody, request: Request) -> Dict[str, Any]:
    """Read the dataset's source with other options, rows or engine. The steps are kept and run again (one that
    fails now is kept and marked); the change can be undone. Returns the project state. A task when the interface
    asks for one."""
    sample = body.sample.model_dump() if body.sample else None
    return as_task(request, "read", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).set_read(dataset_id, body.sep, body.sheet, body.encoding, sample,
                                                      body.engine))


@router.put("/datasets/{dataset_id}/source-file")
def change_source(dataset_id: str, body: SourceFileBody, request: Request) -> Dict[str, Any]:
    """Read another file in the place of the dataset's, with the same steps. If the one before is not there, every
    dataset that read it reads this one; otherwise it can be undone. Returns the project state, or a task."""
    return as_task(request, "read", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).change_source(dataset_id, body.path))


@router.post("/datasets/{dataset_id}/process-all")
def process_all(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Run the steps of a dataset that works on a sample on every row of its source; the result is in the
    ``samples`` of the project state returned. Nothing else changes. A task when the interface asks for one."""
    return as_task(request, "process", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).process_all(dataset_id))


@router.post("/datasets/import-preview")
async def import_preview(body: ImportPreviewBody, request: Request) -> Dict[str, Any]:
    """The first IMPORT_PREVIEW_ROWS rows of a file read with the given options (nothing is added)."""
    return await while_wanted(request, lambda cancellation: _session(request).preview_import(
        body.path, body.sep, body.sheet, body.encoding, IMPORT_PREVIEW_ROWS, body.trusted, cancellation,
        body.dataset_id))


@router.get("/datasets/{dataset_id}/preview")
def preview(dataset_id: str, request: Request,
            limit: int = Query(PREVIEW_ROWS, ge=1, le=MAX_PREVIEW_ROWS),
            at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """The first ``limit`` rows of the dataset's current state (or of the state after ``at`` steps),
    with its full shape and column info."""
    return _session(request).preview(dataset_id, limit, at)


@router.get("/datasets/{dataset_id}/profile")
def profile(dataset_id: str, request: Request, at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """Schema and basic statistics of every column of the dataset's current state (or of the state after
    ``at`` steps), computed on all its rows."""
    return _session(request).profile(dataset_id, PROFILE_TOP, at)


@router.get("/datasets/{dataset_id}/rows")
def rows(dataset_id: str, request: Request, offset: int = Query(0, ge=0),
         limit: int = Query(200, ge=1, le=MAX_WINDOW_ROWS),
         at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """``limit`` rows of the dataset's current state (or of the state after ``at`` steps) starting at
    row ``offset`` (0-based)."""
    return _session(request).rows(dataset_id, offset, limit, at)


@router.get("/datasets/{dataset_id}/copy")
def copy_range(dataset_id: str, request: Request, offset: int = Query(0, ge=0), limit: int = Query(..., ge=1),
               columns: str = Query(..., description="0-based column positions, comma separated"),
               header: bool = False, at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """Rows ``offset .. offset + limit`` of the columns at ``columns`` (current state, or the state after ``at``
    steps) as tab-separated text for the clipboard; ``header`` adds the column names. Read-only."""
    try:
        positions = [int(part) for part in columns.split(",") if part.strip() != ""]
    except ValueError:
        positions = []
    return _session(request).copy_range(dataset_id, offset, limit, positions, header, at)


@router.post("/datasets/{dataset_id}/edit-cells")
def edit_cells(dataset_id: str, body: EditCellsBody, request: Request) -> Dict[str, Any]:
    """Edit one cell, paste tab-separated text or clear a selection of the current state, recorded as a Core
    ``edit_cells`` step (consecutive edits in the table become one step). Returns the project state."""
    return _session(request).edit_cells(dataset_id, body.row, body.column, body.mode, body.text, body.height,
                                        body.width)


@router.post("/datasets/{dataset_id}/remove-rows")
def remove_rows(dataset_id: str, body: RemoveRowsBody, request: Request) -> Dict[str, Any]:
    """Remove rows of the current state by position, recorded as a Core ``remove_rows`` step (consecutive removals in
    the table become one step). Returns the project state."""
    return _session(request).remove_rows(dataset_id, [list(item) for item in body.rows])


@router.post("/datasets/{dataset_id}/preview-step")
async def preview_step(dataset_id: str, body: PreviewStepBody, request: Request) -> Dict[str, Any]:
    """Run a Core operation on the first PREVIEW_STEP_SAMPLE rows of a state of the dataset without changing
    it: the current state (a new step), the state before step ``at`` (editing it) or after ``at`` steps
    (inserting there). Editing and inserting also report how the following steps behave (``later``). When the
    interface stops waiting, the functions of the user it runs are stopped."""
    return await while_wanted(request, lambda cancellation: _session(request).preview_step(
        dataset_id, body.function, body.args, body.kwargs, PREVIEW_STEP_SAMPLE, PREVIEW_STEP_SHOWN, body.at, body.mode,
        cancellation))


@router.post("/datasets/{dataset_id}/steps")
def apply_step(dataset_id: str, body: NewStepBody, request: Request) -> Dict[str, Any]:
    """Run a Core operation on the dataset and record it in the project, at the end or at ``index``
    (``replace``: the steps from ``index`` on are removed)."""
    return _session(request).apply_step(dataset_id, body.function, body.args, body.kwargs, body.index,
                                        body.replace)


@router.post("/datasets/{dataset_id}/retry")
def retry(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Run the dataset's steps again after one that was stopped (a function of the user)."""
    return _session(request).retry(dataset_id)


@router.post("/datasets/{dataset_id}/branch")
def branch(dataset_id: str, body: BranchBody, request: Request) -> Dict[str, Any]:
    """A new dataset with the same source and a copy of the first ``at`` steps (plus ``step``); it becomes
    the active one and the response names it (``dataset_id``)."""
    step = body.step
    return _session(request).branch_dataset(dataset_id, body.at, body.name, step.function if step else None,
                                            step.args if step else None, step.kwargs if step else None)


@router.put("/datasets/{dataset_id}/steps/{step_id}")
def edit_step(dataset_id: str, step_id: str, body: StepBody, request: Request) -> Dict[str, Any]:
    """Give a step new parameters; the steps after it run again (one that fails is kept and reported)."""
    return _session(request).edit_step(dataset_id, step_id, body.function, body.args, body.kwargs)


@router.patch("/datasets/{dataset_id}/steps/{step_id}")
def change_step(dataset_id: str, step_id: str, body: StepChangeBody, request: Request) -> Dict[str, Any]:
    """Change what is given: ``enabled`` (a disabled step is kept but not run), ``comment`` (its description) and
    ``rows_checked`` (``state["rows_to_check"]`` no longer lists it). Only ``enabled`` runs steps."""
    session = _session(request)
    if body.enabled is None and body.comment is None and not body.rows_checked:
        raise ProjectError("invalid_request", "Say what to change in the step", status_code=422)
    state = None
    if body.comment is not None:
        state = session.comment_step(dataset_id, step_id, body.comment)
    if body.enabled is not None:
        state = session.set_step_enabled(dataset_id, step_id, body.enabled)
    if body.rows_checked:
        state = session.accept_rows(dataset_id, step_id)
    return state


@router.post("/datasets/{dataset_id}/steps/{step_id}/move")
def move_step(dataset_id: str, step_id: str, body: MoveBody, request: Request) -> Dict[str, Any]:
    """Move a step to position ``to`` (0-based)."""
    return _session(request).move_step(dataset_id, step_id, body.to)


@router.delete("/datasets/{dataset_id}/steps/{step_id}")
def remove_step(dataset_id: str, step_id: str, request: Request) -> Dict[str, Any]:
    """Remove a step (it can be undone)."""
    return _session(request).remove_step(dataset_id, step_id)


@router.post("/datasets/{dataset_id}/undo")
def undo(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Undo the dataset's last history change; it can be redone until another change or the project closes."""
    return _session(request).undo(dataset_id)


@router.post("/datasets/{dataset_id}/redo")
def redo(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Redo the last undone history change."""
    return _session(request).redo(dataset_id)


@router.post("/datasets/{dataset_id}/export")
def export(dataset_id: str, body: ExportBody, request: Request) -> Dict[str, Any]:
    """Write the dataset's current state (or the state after ``at`` steps) to a file with Core: csv, xlsx,
    json or parquet. The file is not added to the project. A task when the interface asks for one."""
    return as_task(request, "export", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).export_dataset(dataset_id, body.folder, body.name, body.format, body.at,
                                                            body.overwrite))


class RefreshBody(BaseModel):
    engine: Optional[Literal["auto", "pandas", "polars"]] = None  # the general one, as in a run of a workflow


@router.get("/dataset-links")
def dataset_links(request: Request) -> Dict[str, Any]:
    """How the datasets linked to a workflow stand, by id: ``workflow``, ``node``, ``label``, ``outdated`` (null: that
    cannot be told), ``missing`` (``workflow``, ``node`` or null), ``before`` (the outdated datasets it is made from)
    and ``cycle``."""
    return _session(request).dataset_links()


@router.post("/datasets/{dataset_id}/refresh")
def refresh(dataset_id: str, body: RefreshBody, request: Request):
    """Make a linked dataset again with what its node gives now, and run its own steps on it. The answer is the project
    state with ``refreshed`` ``{changed}``, or a task. 409 ``not_linked``, ``publication_missing`` or
    ``project_cycle``."""
    return as_task(request, "refresh", dataset_name(request, dataset_id), dataset_id,
                   lambda: _session(request).refresh_dataset(dataset_id, body.engine), key=f"{dataset_id} refresh")


@router.delete("/datasets/{dataset_id}/link")
def unlink(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Make a linked dataset independent. It keeps its data and its history, and it can be undone."""
    return _session(request).unlink_dataset(dataset_id)


@router.post("/project/active-dataset")
def select(body: SelectBody, request: Request) -> Dict[str, Any]:
    return _session(request).select_dataset(body.dataset_id)


@router.delete("/datasets/{dataset_id}")
def remove(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Remove the dataset from the project. Its file is kept, except the data of one linked to a workflow."""
    return _session(request).remove_dataset(dataset_id)
