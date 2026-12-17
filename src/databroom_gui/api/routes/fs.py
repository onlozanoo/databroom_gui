from typing import Any, Dict, Optional

from fastapi import APIRouter

from databroom_gui.services import filesystem

router = APIRouter()


@router.get("/fs/folders")
def folders(path: Optional[str] = None) -> Dict[str, Any]:
    """Subfolders of ``path`` (default: the projects folder), flagging Databroom projects."""
    return filesystem.list_folder(path)
