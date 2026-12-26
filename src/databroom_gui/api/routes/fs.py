from typing import Any, Dict, Optional

from fastapi import APIRouter, Query, Request

from databroom_gui.api.waiting import while_wanted
from databroom_gui.services import filesystem

router = APIRouter()


@router.get("/fs/folders")
def folders(path: Optional[str] = None, files: bool = False,
            kind: str = Query("data", pattern="^(data|pipeline|function|workflow|bundle)$")) -> Dict[str, Any]:
    """Subfolders of ``path`` (default: the projects folder), flagging Databroom projects.

    With ``files=true`` the files of the folder are listed too: importable data files
    (``kind=data``), pipeline files (``kind=pipeline``), files of own operations (``kind=function``), workflows
    (``kind=workflow``, also the bundles) or bundles of a project (``kind=bundle``).
    """
    return filesystem.list_folder(path, include_files=files, kind=kind)


@router.get("/fs/data-files")
async def data_files(path: str, request: Request, recursive: bool = False) -> Dict[str, Any]:
    """The data files of a folder, and with ``recursive`` of its subfolders, to import them together. The search ends
    when the interface stops waiting for it."""
    return await while_wanted(request, lambda cancellation: filesystem.scan_data_files(
        path, recursive, lambda: cancellation.given_up))
