"""Datasets of a project: manifest entries, sources and imported files.

A dataset points to a source in ``manifest["sources"]``::

    "sources": {"sales": {"path": "C:/data/sales.csv", "storage": "linked",
                          "file_type": "csv", "read_options": {"sep": ";"}}}
    "datasets": [{"id": "ds_…", "name": "sales", "source": "sales", "steps": [...]}]

``linked`` sources keep the absolute path of the user's file; ``copied`` sources
were copied into the project's ``datasets/`` folder and keep a path relative to
the project, so the project folder can be moved.
"""

import re
import shutil
import unicodedata
from pathlib import Path
from typing import Any, Dict, Optional

from databroom_gui.projects import manifest as mf
from databroom_gui.projects.errors import ProjectError

MAX_DATASET_NAME = 100
SEPARATORS = (",", ";", "\t", "|")


def find(manifest: Dict[str, Any], dataset_id: str) -> Dict[str, Any]:
    for dataset in manifest["datasets"]:
        if dataset["id"] == dataset_id:
            return dataset
    raise ProjectError("dataset_not_found", "The dataset does not exist", status_code=404)


def unique_name(manifest: Dict[str, Any], wanted: str) -> str:
    name = " ".join((wanted or "").split())[:MAX_DATASET_NAME] or "dataset"
    taken = {dataset.get("name") for dataset in manifest["datasets"]}
    candidate, counter = name, 2
    while candidate in taken:
        candidate = f"{name} ({counter})"
        counter += 1
    return candidate


def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^0-9a-zA-Z]+", "_", ascii_text).strip("_").lower()
    if not slug or slug[0].isdigit():
        slug = f"data_{slug}" if slug else "data"
    return slug


def unique_alias(manifest: Dict[str, Any], name: str) -> str:
    base = _slug(name)
    alias, counter = base, 2
    while alias in manifest["sources"]:
        alias = f"{base}_{counter}"
        counter += 1
    return alias


def read_options(file_type: str, sep: Optional[str], sheet: Optional[str]) -> Dict[str, Any]:
    """Validated Core read options for the import dialog's choices (empty means Core's default)."""
    options: Dict[str, Any] = {}
    if sep:
        if file_type != "csv" or sep not in SEPARATORS:
            raise ProjectError("invalid_options", "Unsupported separator")
        options["sep"] = sep
    if sheet is not None and sheet.strip():
        if file_type != "excel":
            raise ProjectError("invalid_options", "A sheet can only be chosen for Excel files")
        options["sheet_name"] = sheet.strip()
    return options


def copy_into_project(folder: Path, source: Path) -> str:
    """Copy ``source`` into ``<project>/datasets/`` without overwriting; return the relative path."""
    target_dir = folder / "datasets"
    target_dir.mkdir(parents=True, exist_ok=True)
    target, counter = target_dir / source.name, 2
    while target.exists():
        target = target_dir / f"{source.stem} ({counter}){source.suffix}"
        counter += 1
    try:
        shutil.copy2(source, target)
    except OSError as exc:
        raise ProjectError("write_failed", f"Cannot copy the file into the project: {exc}", str(target)) from exc
    return target.relative_to(folder).as_posix()


def source_path(folder: Path, source: Dict[str, Any]) -> Path:
    path = Path(source["path"])
    if source.get("storage") == "copied" and not path.is_absolute():
        return folder / path
    return path


def new_dataset(name: str, alias: str) -> Dict[str, Any]:
    return {"id": mf.new_id("ds"), "name": name, "source": alias, "created_at": mf.now_iso(), "steps": []}


def new_step(step: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": mf.new_id("st"), "enabled": True, "function": step["function"],
            "args": list(step.get("args") or []), "kwargs": dict(step.get("kwargs") or {})}
