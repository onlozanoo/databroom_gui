from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel

from databroom_gui.projects.session import ProjectSession
from databroom_gui.projects.workflows import inspect
from databroom_gui.services import core_adapter

router = APIRouter()


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class CreateBody(BaseModel):
    name: str


class UpdateBody(BaseModel):
    document: Dict[str, Any]
    revision: str  # of the document the change was made on


class CheckBody(BaseModel):
    document: Dict[str, Any]


class ImportBody(BaseModel):
    path: str


class ExportBody(BaseModel):
    folder: str
    name: Optional[str] = None
    overwrite: bool = False


@router.get("/workflow-catalog")
def catalog() -> Dict[str, Any]:
    """The port types and node kinds, with the ports of every operation (its parameters: /api/operations)."""
    return core_adapter.workflow_catalog()


@router.post("/workflows/check")
def check(body: CheckBody) -> Dict[str, Any]:
    """The problems and ports of a document that is being edited, without saving it: ``issues`` and ``ports``."""
    return inspect(body.document)


@router.get("/workflows")
def listing(request: Request) -> List[Dict[str, Any]]:
    """The project's workflows, each with the problem that stops it from opening, if any."""
    return _session(request).workflows()


@router.post("/workflows")
def create(body: CreateBody, request: Request) -> Dict[str, Any]:
    """An empty workflow. The answer is the project state with ``workflow`` (id, revision, document)."""
    return _session(request).create_workflow(body.name)


@router.post("/workflows/import")
def import_file(body: ImportBody, request: Request) -> Dict[str, Any]:
    """Copy a workflow file into the project. Nothing in it is run."""
    return _session(request).import_workflow(body.path)


@router.get("/workflows/{workflow_id}")
def one(workflow_id: str, request: Request) -> Dict[str, Any]:
    return _session(request).workflow(workflow_id)


@router.put("/workflows/{workflow_id}")
def update(workflow_id: str, body: UpdateBody, request: Request) -> Dict[str, Any]:
    """Replace the document; 409 ``revision_conflict`` when it changed since ``revision``."""
    return _session(request).update_workflow(workflow_id, body.document, body.revision)


@router.delete("/workflows/{workflow_id}")
def remove(workflow_id: str, request: Request) -> Dict[str, Any]:
    """Take the workflow out of the project. Its file is deleted when the project is saved."""
    return _session(request).remove_workflow(workflow_id)


@router.post("/workflows/{workflow_id}/export")
def export(workflow_id: str, body: ExportBody, request: Request) -> Dict[str, Any]:
    return _session(request).export_workflow(workflow_id, body.folder, body.name, body.overwrite)
