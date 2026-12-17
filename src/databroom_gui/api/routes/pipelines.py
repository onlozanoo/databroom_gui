from typing import Any, Dict, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel

from databroom_gui.projects.session import ProjectSession

router = APIRouter()


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class SaveBody(BaseModel):
    dataset_id: str
    name: str
    folder: Optional[str] = None
    overwrite: bool = False


class ApplyBody(BaseModel):
    dataset_id: str
    pipeline_id: Optional[str] = None
    path: Optional[str] = None


@router.post("/pipelines")
def save(body: SaveBody, request: Request) -> Dict[str, Any]:
    """Save the dataset's steps as a Core pipeline v2 file: in the project (no ``folder``) or exported."""
    return _session(request).save_pipeline(body.dataset_id, body.name, body.folder, body.overwrite)


@router.post("/pipelines/apply")
def apply(body: ApplyBody, request: Request) -> Dict[str, Any]:
    """Append a pipeline's steps (project pipeline or file) to the dataset, all or nothing."""
    return _session(request).apply_pipeline(body.dataset_id, body.pipeline_id, body.path)
