from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel

from databroom_gui.projects import recent
from databroom_gui.projects.session import ProjectSession

router = APIRouter()


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class CreateBody(BaseModel):
    parent: str
    name: str
    discard: bool = False


class OpenBody(BaseModel):
    path: str
    discard: bool = False


class DiscardBody(BaseModel):
    discard: bool = False


class SaveAsBody(BaseModel):
    parent: str
    name: str


class PatchBody(BaseModel):
    name: Optional[str] = None


class PathBody(BaseModel):
    path: str


class ModuleBody(BaseModel):
    module_id: str


@router.get("/project")
def current(request: Request) -> Optional[Dict[str, Any]]:
    """The open project, or null."""
    return _session(request).state()


@router.post("/projects")
def create(body: CreateBody, request: Request) -> Dict[str, Any]:
    return _session(request).create(body.parent, body.name, body.discard)


@router.post("/projects/open")
def open_project(body: OpenBody, request: Request) -> Dict[str, Any]:
    return _session(request).open(body.path, body.discard)


@router.post("/projects/quick-session")
def quick_session(body: DiscardBody, request: Request) -> Dict[str, Any]:
    return _session(request).quick_session(body.discard)


@router.patch("/project")
def patch(body: PatchBody, request: Request) -> Dict[str, Any]:
    session = _session(request)
    if body.name is not None:
        return session.rename(body.name)
    return session.state()


@router.post("/project/active-module")
def select_module(body: ModuleBody, request: Request) -> Dict[str, Any]:
    """Remember the module last used with the project (the module picker preselects it)."""
    return _session(request).select_module(body.module_id)


@router.post("/project/save")
def save(request: Request) -> Dict[str, Any]:
    return _session(request).save()


@router.post("/project/save-as")
def save_as(body: SaveAsBody, request: Request) -> Dict[str, Any]:
    return _session(request).save_as(body.parent, body.name)


@router.post("/project/close")
def close(body: DiscardBody, request: Request) -> None:
    _session(request).close(body.discard)


@router.get("/projects/recent")
def recent_projects() -> List[Dict[str, Any]]:
    return recent.listing()


@router.post("/projects/recent/remove")
def remove_recent(body: PathBody) -> List[Dict[str, Any]]:
    recent.remove(body.path)
    return recent.listing()
