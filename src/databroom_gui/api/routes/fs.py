from typing import Any, Dict, Optional

from fastapi import APIRouter

from databroom_gui.services import filesystem

router = APIRouter()


@router.get("/fs/folders")
def folders(path: Optional[str] = None, files: bool = False) -> Dict[str, Any]:
    """Subfolders of ``path`` (default: the projects folder), flagging Databroom projects.

    With ``files=true`` the importable data files of the folder are listed too.
    """
    return filesystem.list_folder(path, include_files=files)
