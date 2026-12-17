from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from databroom_gui.projects.session import ProjectSession

router = APIRouter()

PREVIEW_ROWS = 500
MAX_PREVIEW_ROWS = 5000
MAX_WINDOW_ROWS = 1000  # rows per request of the virtualized table
PREVIEW_STEP_SAMPLE = 1000  # leading rows a step preview runs on
PREVIEW_STEP_SHOWN = 100  # rows of the preview result sent to the modal
IMPORT_PREVIEW_ROWS = 50  # first rows read from a file before importing it


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class ImportBody(BaseModel):
    path: str
    copy_file: bool = Field(False, alias="copy")
    name: Optional[str] = None
    sep: Optional[str] = None
    sheet: Optional[str] = None
    encoding: Optional[str] = None


class ImportPreviewBody(BaseModel):
    path: str
    sep: Optional[str] = None
    sheet: Optional[str] = None
    encoding: Optional[str] = None


class StepBody(BaseModel):
    function: str
    args: List[Any] = []
    kwargs: Dict[str, Any] = {}


class ExportBody(BaseModel):
    folder: str
    name: str
    format: str = "csv"
    at: Optional[int] = Field(None, ge=0)
    overwrite: bool = False


class SelectBody(BaseModel):
    dataset_id: Optional[str] = None


@router.post("/datasets/import")
def import_dataset(body: ImportBody, request: Request) -> Dict[str, Any]:
    """Add a data file to the open project (linked, or copied into datasets/)."""
    return _session(request).import_dataset(body.path, body.copy_file, body.name, body.sep, body.sheet,
                                            body.encoding)


@router.post("/datasets/import-preview")
def import_preview(body: ImportPreviewBody, request: Request) -> Dict[str, Any]:
    """The first IMPORT_PREVIEW_ROWS rows of a file read with the given options (nothing is added)."""
    return _session(request).preview_import(body.path, body.sep, body.sheet, body.encoding, IMPORT_PREVIEW_ROWS)


@router.get("/datasets/{dataset_id}/preview")
def preview(dataset_id: str, request: Request,
            limit: int = Query(PREVIEW_ROWS, ge=1, le=MAX_PREVIEW_ROWS),
            at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """The first ``limit`` rows of the dataset's current state (or of the state after ``at`` steps),
    with its full shape and column info."""
    return _session(request).preview(dataset_id, limit, at)


@router.get("/datasets/{dataset_id}/rows")
def rows(dataset_id: str, request: Request, offset: int = Query(0, ge=0),
         limit: int = Query(200, ge=1, le=MAX_WINDOW_ROWS),
         at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """``limit`` rows of the dataset's current state (or of the state after ``at`` steps) starting at
    row ``offset`` (0-based)."""
    return _session(request).rows(dataset_id, offset, limit, at)


@router.post("/datasets/{dataset_id}/preview-step")
def preview_step(dataset_id: str, body: StepBody, request: Request) -> Dict[str, Any]:
    """Run a Core operation on the first PREVIEW_STEP_SAMPLE rows of the dataset without changing it."""
    return _session(request).preview_step(dataset_id, body.function, body.args, body.kwargs,
                                          PREVIEW_STEP_SAMPLE, PREVIEW_STEP_SHOWN)


@router.post("/datasets/{dataset_id}/steps")
def apply_step(dataset_id: str, body: StepBody, request: Request) -> Dict[str, Any]:
    """Run a Core operation on the dataset and record it in the project."""
    return _session(request).apply_step(dataset_id, body.function, body.args, body.kwargs)


@router.post("/datasets/{dataset_id}/undo")
def undo(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Remove the dataset's last step; it can be redone until a new step is added or the project closes."""
    return _session(request).undo(dataset_id)


@router.post("/datasets/{dataset_id}/redo")
def redo(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Run the last undone step again and record it back."""
    return _session(request).redo(dataset_id)


@router.post("/datasets/{dataset_id}/export")
def export(dataset_id: str, body: ExportBody, request: Request) -> Dict[str, Any]:
    """Write the dataset's current state (or the state after ``at`` steps) to a file with Core: csv, xlsx,
    json or parquet. The file is not added to the project."""
    return _session(request).export_dataset(dataset_id, body.folder, body.name, body.format, body.at,
                                            body.overwrite)


@router.post("/project/active-dataset")
def select(body: SelectBody, request: Request) -> Dict[str, Any]:
    return _session(request).select_dataset(body.dataset_id)


@router.delete("/datasets/{dataset_id}")
def remove(dataset_id: str, request: Request) -> Dict[str, Any]:
    """Remove the dataset from the project (its file is kept)."""
    return _session(request).remove_dataset(dataset_id)
