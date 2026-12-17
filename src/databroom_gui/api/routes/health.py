from typing import Dict

from fastapi import APIRouter

from databroom_gui import __version__
from databroom_gui.services import core_adapter

router = APIRouter()


@router.get("/health")
def health() -> Dict[str, object]:
    return {
        "status": "ok",
        "gui_version": __version__,
        "core_version": core_adapter.core_version(),
        "languages": core_adapter.languages(),
    }
