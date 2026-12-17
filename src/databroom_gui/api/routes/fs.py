from typing import Any, Dict, Optional

from fastapi import APIRouter, Query

from databroom_gui.services import filesystem

router = APIRouter()


@router.get("/fs/folders")
def folders(path: Optional[str] = None, files: bool = False,
            kind: str = Query("data", pattern="^(data|pipeline)$")) -> Dict[str, Any]:
    """Subfolders of ``path`` (default: the projects folder), flagging Databroom projects.

    With ``files=true`` the files of the folder are listed too: importable data files
    (``kind=data``) or pipeline files (``kind=pipeline``).
    """
    return filesystem.list_folder(path, include_files=files, kind=kind)
