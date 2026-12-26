from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel

from databroom_gui.api.routes.tasks import as_task
from databroom_gui.projects import examples, recent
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
    recover: Optional[bool] = None  # unsaved changes left by an unexpected close; None = ask (recovery_pending)


class DiscardBody(BaseModel):
    discard: bool = False


class SaveAsBody(BaseModel):
    parent: str
    name: str


class PatchBody(BaseModel):
    name: Optional[str] = None
    engine: Optional[Literal["inherit", "auto", "pandas", "polars"]] = None
    parameters: Optional[List[Dict[str, Any]]] = None  # all of them: declarations like those of a workflow


class PathBody(BaseModel):
    path: str


class ExportBody(BaseModel):
    folder: str
    name: Optional[str] = None
    overwrite: bool = False
    include: List[Literal["data", "snapshot", "runs", "script", "version"]] = []  # besides what the project is
    parameters: Optional[List[str]] = None  # those of the project that go with their value; null = all


class ImportBody(CreateBody):
    path: str
    files: Dict[str, str] = {}  # what to read in the place of the files that are not in the bundle, by their place


class ExampleBody(DiscardBody):
    module: str
    language: str


class EditorBody(BaseModel):
    session: str  # the opening of the project the text belongs to (``session`` of the project state)
    scripts: List[Dict[str, Any]] = []
    functions: List[Dict[str, Any]] = []
    drafts: Dict[str, Any] = {}


class ModuleBody(BaseModel):
    module_id: str
    view: Optional[str] = None  # the module's view in use


@router.get("/project")
def current(request: Request) -> Optional[Dict[str, Any]]:
    """The open project, or null."""
    return _session(request).state()


@router.post("/projects")
def create(body: CreateBody, request: Request) -> Dict[str, Any]:
    return _session(request).create(body.parent, body.name, body.discard)


@router.post("/projects/open")
def open_project(body: OpenBody, request: Request) -> Dict[str, Any]:
    """Open a project, or recover a quick session. One with unsaved changes from a session that did not close
    answers 409 ``recovery_pending`` until ``recover`` says what to do: true = with them, false = delete them."""
    return _session(request).open(body.path, body.discard, body.recover)


@router.post("/projects/quick-session")
def quick_session(body: DiscardBody, request: Request) -> Dict[str, Any]:
    return _session(request).quick_session(body.discard)


@router.patch("/project")
def patch(body: PatchBody, request: Request) -> Dict[str, Any]:
    session = _session(request)
    if body.name is not None:
        session.rename(body.name)
    if body.engine is not None:
        session.set_engine(body.engine)
    if body.parameters is not None:
        session.set_parameters(body.parameters)
    return session.state()


@router.post("/project/active-module")
def select_module(body: ModuleBody, request: Request) -> Dict[str, Any]:
    """Remember the module last used with the project (the module picker preselects it) and its view."""
    return _session(request).select_module(body.module_id, body.view)


@router.put("/project/editor")
def set_editor(body: EditorBody, request: Request) -> Optional[Dict[str, Any]]:
    """The unsaved text of the Code module's tabs, kept in the recovery copy of the project."""
    return _session(request).set_editor(body.session, body.model_dump(exclude={"session"}))


@router.post("/project/save")
def save(request: Request) -> Dict[str, Any]:
    return _session(request).save()


@router.post("/project/save-as")
def save_as(body: SaveAsBody, request: Request) -> Dict[str, Any]:
    return _session(request).save_as(body.parent, body.name)


@router.post("/project/close")
def close(body: DiscardBody, request: Request) -> None:
    _session(request).close(body.discard)


@router.get("/project/bundle")
def bundle_contents(request: Request) -> Dict[str, Any]:
    """What can go in a bundle of the open project, to choose it before it is written: ``counts`` and ``bytes`` of each
    kind, the ``files`` with data, its ``parameters``, what it needs of this computer and does not go (``requires``) and
    what cannot be read (``left_out``)."""
    return _session(request).project_bundle()


@router.post("/project/bundle")
def export(body: ExportBody, request: Request):
    """Write the open project, as it is now, to one file (``.broomflow``), or a task."""
    session = _session(request)
    return as_task(request, "export", (session.manifest or {}).get("name") or "", None,
                   lambda: session.export_project(body.folder, body.name, body.overwrite, body.include,
                                                  body.parameters))


@router.post("/projects/bundle")
def inspect_bundle(body: PathBody, request: Request) -> Dict[str, Any]:
    """What the project of a bundle has, what it needs and the code it brings. Nothing is written or run."""
    return _session(request).inspect_project_bundle(body.path)


@router.post("/projects/import")
def import_bundle(body: ImportBody, request: Request):
    """Make a new project in ``parent``/``name`` of what a bundle has and open it, or a task. Nothing in it is run."""
    session = _session(request)
    return as_task(request, "import", body.name, None,
                   lambda: session.import_project(body.path, body.parent, body.name, body.discard, body.files))


@router.post("/projects/example")
def open_example(body: ExampleBody, request: Request):
    """Make a new project with the example of a module's guide, in the folder of the projects, and open it, or a task.
    Nothing in it is run."""
    session = _session(request)
    return as_task(request, "import", examples.name_of(body.module, body.language), None,
                   lambda: examples.open_example(session, body.module, body.language, body.discard))


@router.get("/projects/recovery")
def recoverable(request: Request) -> List[Dict[str, Any]]:
    """Projects and quick sessions with unsaved changes from a session that did not close."""
    return _session(request).recoverable()


@router.post("/projects/recovery/discard")
def discard_recovery(body: PathBody, request: Request) -> List[Dict[str, Any]]:
    """Delete the unsaved changes of a project, or a whole quick session, and return what is left to recover."""
    return _session(request).discard_recovery(body.path)


@router.get("/projects/recent")
def recent_projects() -> List[Dict[str, Any]]:
    return recent.listing()


@router.post("/projects/recent/remove")
def remove_recent(body: PathBody) -> List[Dict[str, Any]]:
    recent.remove(body.path)
    return recent.listing()
