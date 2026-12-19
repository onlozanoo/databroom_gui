"""Generated code of a dataset and the scripts of the project."""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from databroom_gui.projects.session import ProjectSession
from databroom_gui.services import core_adapter, script_runner

router = APIRouter()

MAX_SCRIPT_CHARS = 5_000_000  # a script larger than this is not a hand-edited script


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


class ScriptBody(BaseModel):
    name: str
    language: str
    code: str = Field(max_length=MAX_SCRIPT_CHARS)
    dataset_id: Optional[str] = None  # the dataset the script was generated from (listed with it)
    folder: Optional[str] = None  # export to this folder; None = the project's scripts/ folder
    overwrite: bool = False


class NotebookBody(BaseModel):
    language: str
    name: str
    at: Optional[int] = Field(None, ge=0)  # the state after ``at`` steps; None = the current state
    folder: Optional[str] = None  # export to this folder; None = the project's scripts/ folder
    overwrite: bool = False


@router.get("/code/languages")
def languages() -> List[Dict[str, Any]]:
    """Languages code can be generated in: Core target id, label, script file extension, whether a Jupyter
    notebook can be written in it and whether its scripts can run from the app (R: when Rscript is found)."""
    return [dict(item, runnable=script_runner.runnable(item["extension"])) for item in core_adapter.code_languages()]


@router.get("/datasets/{dataset_id}/code")
def generate(dataset_id: str, request: Request, language: str = Query("broom"),
             at: Optional[int] = Query(None, ge=0)) -> Dict[str, Any]:
    """The script that rebuilds the dataset's current state (or the state after ``at`` steps) from its
    source file, with the steps the language cannot express listed in ``problems``."""
    return _session(request).generate_code(dataset_id, language, at)


@router.post("/datasets/{dataset_id}/notebook")
def notebook(dataset_id: str, body: NotebookBody, request: Request) -> Dict[str, Any]:
    """Write the dataset's code as a Jupyter notebook (one cell per step) and return the path written."""
    return _session(request).export_notebook(dataset_id, body.language, body.at, body.name, body.folder,
                                             body.overwrite)


@router.post("/scripts")
def save(body: ScriptBody, request: Request) -> Dict[str, Any]:
    """Write a script in the project (listed) or export it to a folder."""
    return _session(request).save_script(body.name, body.language, body.code, body.dataset_id, body.folder,
                                          body.overwrite)


@router.get("/scripts/{script_id}")
def read(script_id: str, request: Request) -> Dict[str, Any]:
    """A script of the project and its text."""
    return _session(request).read_script(script_id)


@router.delete("/scripts/{script_id}")
def remove(script_id: str, request: Request) -> Dict[str, Any]:
    """Take a script out of the project's list (its file is kept)."""
    return _session(request).remove_script(script_id)
