"""The only module that imports Databroom Core.

Everything the GUI needs from the engine goes through these functions, so the
rest of the backend depends on plain, JSON-serializable data.
"""

from importlib.metadata import PackageNotFoundError, version
from typing import Any, Dict, List, Optional

from databroom import i18n
from databroom.core import registry


def core_version() -> str:
    try:
        return version("databroom")
    except PackageNotFoundError:  # pragma: no cover - Core always installed with the GUI
        return "unknown"


def languages() -> Dict[str, str]:
    return dict(i18n.LANGUAGES)


def list_operations(lang: Optional[str] = None) -> List[Dict[str, Any]]:
    """Every registered operation, described by the Core registry and translated by Core i18n."""
    lang = i18n.normalize(lang)
    operations = []
    for spec in registry.all_operations():
        item = spec.describe()
        item["category_label"] = i18n.category_label(spec.category, lang)
        item["summary"] = i18n.t(spec.summary, lang) if spec.summary else ""
        operations.append(item)
    return operations


def validate_steps(steps: List[Dict[str, Any]]) -> None:
    """Check that history steps have the Core pipeline v2 step shape (raises ValueError).

    Unknown operations are not rejected here: an incompatible step is kept and reported later.
    """
    from databroom.core import pipeline_io

    document = {
        "format": pipeline_io.FORMAT_NAME,
        "version": pipeline_io.FORMAT_VERSION,
        "steps": [{key: step.get(key) for key in ("function", "args", "kwargs")} for step in steps],
    }
    pipeline_io.migrate(document)
