"""The user's own operations: their files, the code this computer trusts and what is running now."""

from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.session import ProjectSession
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.function_runner import functions

router = APIRouter(prefix="/custom")

MAX_CODE_CHARS = 1_000_000
Scope = Literal["project", "library"]


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class CodeBody(BaseModel):
    source: str = Field(max_length=MAX_CODE_CHARS)


class EditedCodeBody(CodeBody):
    base_sha256: Optional[str] = Field(None, max_length=64)  # the version it was opened from; None = a new function


class SaveBody(EditedCodeBody):
    scope: Scope = "project"
    overwrite: bool = False


class TryBody(EditedCodeBody):
    dataset_id: str
    params: Dict[str, Any] = {}


class CopyBody(BaseModel):
    to: Scope
    overwrite: bool = False


class ImportBody(BaseModel):
    path: str
    scope: Scope = "project"
    overwrite: bool = False


class TrustBody(BaseModel):
    sha256: List[str] = Field(min_length=1, max_length=200)


class StepTarget(BaseModel):
    dataset_id: str
    step_id: str


class UpdateBody(BaseModel):
    steps: List[StepTarget] = Field(min_length=1)


class CancelBody(BaseModel):
    run_id: Optional[str] = None  # None = everything that is running


@router.get("")
def own_operations(request: Request) -> Dict[str, Any]:
    """The operations of the project and of the personal library (their fields are read from the code, which does
    not run), and the steps of the project that use one."""
    return _session(request).own_operations()


@router.post("/read")
def read(body: CodeBody) -> Dict[str, Any]:
    """What a function says about itself: ``{"operation", "error"}``, one of them ``null``. It does not run. A process
    to run functions is made ready meanwhile."""
    functions.warm()
    try:
        return {"operation": core_adapter.read_function(body.source), "error": None}
    except CoreOperationError as exc:
        return {"operation": None, "error": {"message": exc.message, "line": (exc.details or {}).get("line")}}


@router.post("/try")
def try_function(body: TryBody, request: Request) -> Dict[str, Any]:
    """Run the function being written on the first rows of a dataset, without changing anything."""
    return _session(request).try_function(body.source, body.params, body.dataset_id, body.base_sha256)


@router.post("")
def save(body: SaveBody, request: Request) -> Dict[str, Any]:
    """Save a function in the project or in the library."""
    return _session(request).save_operation(body.source, body.scope, body.base_sha256, body.overwrite)


@router.post("/import")
def import_operation(body: ImportBody, request: Request) -> Dict[str, Any]:
    """Copy a ``.py`` file with a function to the project or to the library."""
    return _session(request).import_operation(body.path, body.scope, body.overwrite)


@router.post("/trust")
def trust(body: TrustBody, request: Request) -> Optional[Dict[str, Any]]:
    """The user reviewed this code and lets it run on this computer. Returns the project state."""
    return _session(request).trust_functions(body.sha256)


# Not in the thread pool: they answer even when every thread waits for a function
@router.get("/runs")
async def runs() -> List[Dict[str, Any]]:
    """The functions running now."""
    return functions.active()


@router.post("/cancel")
async def cancel(body: CancelBody) -> Dict[str, Any]:
    """Stop a function. What asked for it ends with ``function_cancelled`` and changes nothing."""
    functions.cancel(body.run_id)
    return {"ok": True}


@router.post("/operations/{name}/copy")
def copy(name: str, body: CopyBody, request: Request) -> Dict[str, Any]:
    """Copy an operation of the project to the library, or the other way round."""
    return _session(request).copy_operation(name, body.to, body.overwrite)


@router.post("/operations/{name}/update-steps")
def update_steps(name: str, body: UpdateBody, request: Request) -> Dict[str, Any]:
    """Give some steps the project's version of the operation. Returns the project state, the steps ``updated`` and the
    datasets where it ``failed`` (they do not change)."""
    return _session(request).update_steps(name, [step.model_dump() for step in body.steps])


@router.delete("/{scope}/{name}")
def remove(scope: str, name: str, request: Request) -> Dict[str, Any]:
    """Take an operation out of the project (its file is kept) or delete it from the library."""
    if scope not in ("project", "library"):
        raise ProjectError("invalid_request", "Unknown place", status_code=404)
    return _session(request).remove_operation(name, scope)
