from typing import Any, Dict

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, StrictInt

from databroom_gui.services import resources

router = APIRouter()


class ResourcesBody(BaseModel):
    memory_mb: float = Field(ge=0, le=resources.MAX_MB)
    disk_mb: float = Field(ge=0, le=resources.MAX_MB)
    parallel: StrictInt = Field(ge=1, le=resources.MAX_PARALLEL)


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
