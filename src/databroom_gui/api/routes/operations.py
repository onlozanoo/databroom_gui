from typing import Any, Dict, List, Optional

from fastapi import APIRouter

from databroom_gui.services import core_adapter

router = APIRouter()


@router.get("/operations")
def operations(lang: Optional[str] = None) -> List[Dict[str, Any]]:
    """Operations available in the Core registry, with summaries in ``lang``."""
    return core_adapter.list_operations(lang)
