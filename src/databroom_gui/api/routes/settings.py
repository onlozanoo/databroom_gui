from typing import Any, Dict, List

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, StrictInt

from databroom_gui.projects.errors import ProjectError
from databroom_gui.services import parameters, resources
from databroom_gui.services.core_adapter import CoreOperationError

router = APIRouter()


class ResourcesBody(BaseModel):
    memory_mb: float = Field(ge=0, le=resources.MAX_MB)
    disk_mb: float = Field(ge=0, le=resources.MAX_MB)
    parallel: StrictInt = Field(ge=1, le=resources.MAX_PARALLEL)


class ParametersBody(BaseModel):
    parameters: List[Dict[str, Any]]  # all of them: declarations like those of a workflow


@router.get("/settings/parameters")
def computer_parameters() -> Dict[str, Any]:
    """The parameters of this computer: values that the workflows of any project can take by their name."""
    return {"parameters": parameters.read()}


@router.put("/settings/parameters")
def set_computer_parameters(body: ParametersBody) -> Dict[str, Any]:
    """Change them. 422 when one is not right."""
    try:
        return {"parameters": parameters.write(body.parameters)}
    except CoreOperationError as exc:
        raise ProjectError(exc.code, exc.message, status_code=422, details=exc.details) from exc


@router.get("/settings/resources")
def limits() -> Dict[str, Any]:
    """The general limits of the workflows on this computer: memory and disk for results that may be needed again
    (MB; 0: none) and how many nodes run at once."""
    return resources.read()


@router.put("/settings/resources")
def set_limits(body: ResourcesBody, request: Request) -> Dict[str, Any]:
    """Change them. What no longer fits in the open project is deleted at once."""
    kept = resources.write(body.model_dump())
    request.app.state.session.apply_limits()
    return kept
