"""The parameters of this computer: values that the workflows of every project can take by their name.

They are declared as those of a workflow (Core ``databroom.workflow``) and kept in the user's configuration folder, in
``parameters.json``. A workflow uses one when it declares a parameter of that name without a value of its own, and
neither does the project give it."""

import json
import threading
from typing import Any, Dict, List

from databroom_gui.config import config_dir, write_config
from databroom_gui.services import core_adapter

FILE_NAME = "parameters.json"
_lock = threading.RLock()


def read() -> List[Dict[str, Any]]:
    """The declarations. One that is wrong is left out."""
    try:
        found = json.loads((config_dir() / FILE_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return core_adapter.usable_parameters(found.get("parameters") if isinstance(found, dict) else None)


def write(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Keep the declarations and return them (CoreOperationError when one is wrong)."""
    kept = core_adapter.check_parameters(items)
    with _lock:
        text = json.dumps({"version": 1, "parameters": kept}, indent=2, ensure_ascii=False)
        write_config(FILE_NAME, text.encode("utf-8"))
    return kept
