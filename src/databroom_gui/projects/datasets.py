"""Datasets of a project: manifest entries, sources and imported files.

A dataset points to a source in ``manifest["sources"]``::

    "sources": {"sales": {"path": "C:/data/sales.csv", "storage": "linked",
                          "file_type": "csv", "read_options": {"sep": ";"}}}
    "datasets": [{"id": "ds_…", "name": "sales", "source": "sales", "steps": [...],
                  "sample": {"rows": 100000, "take": "first"}, "engine": "polars"}]

``sample`` (optional) makes the dataset work on some rows of a large source: the
first, the last or random ones (``take``; ``seed`` gives the same random rows
again). Exports and code always use every row. ``engine`` (optional): pandas,
polars or auto; without it, the one of the project's settings.

``linked`` sources keep the absolute path of the user's file; ``copied`` sources
were copied into the project's ``datasets/`` folder and keep a path relative to
the project, so the project folder can be moved. ``converted_from`` (optional):
the pickle file a copied Parquet source was made from. ``published`` (optional):
the workflow and node it comes from (see :mod:`databroom_gui.projects.published`).
"""

import os
import re
import secrets
import unicodedata
from pathlib import Path
from typing import Any, Dict, Optional

from databroom_gui.projects import manifest as mf
from databroom_gui.projects.errors import ProjectError

MAX_DATASET_NAME = 100
SEPARATORS = (",", ";", "\t", "|")  # offered in the import dialog; any other single symbol can be typed
ENCODINGS = ("utf-8", "latin-1", "cp1252")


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


def slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    found = re.sub(r"[^0-9a-zA-Z]+", "_", ascii_text).strip("_").lower()
    if not found or found[0].isdigit():
        found = f"data_{found}" if found else "data"
    return found


def unique_alias(manifest: Dict[str, Any], name: str) -> str:
    base = slug(name)
    alias, counter = base, 2
    while alias in manifest["sources"]:
        alias = f"{base}_{counter}"
        counter += 1
    return alias


def check_separator(sep: str) -> str:
    """A separator is one character: tab or a visible symbol (not a letter, digit, quote or space)."""
    if sep in SEPARATORS:
        return sep
    if len(sep) != 1 or sep.isalnum() or sep in "\"'\r\n " or not sep.isprintable():
        raise ProjectError("invalid_options", "The separator must be a single symbol, for example ~ or ^")
    return sep


def read_options(file_type: str, sep: Optional[str], sheet: Optional[str],
                 encoding: Optional[str] = None) -> Dict[str, Any]:
    """Validated Core read options for the import dialog's choices (empty means Core's default)."""
    options: Dict[str, Any] = {}
    if sep:
        if file_type != "csv":
            raise ProjectError("invalid_options", "A separator can only be chosen for delimited text files")
        options["sep"] = check_separator(sep)
    if encoding:
        if file_type != "csv" or encoding not in ENCODINGS:
            raise ProjectError("invalid_options", "Unsupported encoding")
        options["encoding"] = encoding
    if sheet is not None and sheet.strip():
        if file_type != "excel":
            raise ProjectError("invalid_options", "A sheet can only be chosen for Excel files")
        options["sheet_name"] = sheet.strip()
    return options


def copy_into_project(folder: Path, source: Path, move: bool = False, name: Optional[str] = None) -> str:
    """Copy ``source`` (or ``move`` it) into ``<project>/datasets/`` without overwriting, as ``name`` (by default
    its own); return the relative path."""
    target_dir = folder / "datasets"
    target_dir.mkdir(parents=True, exist_ok=True)
    wanted = Path(name or source.name)
    target, counter = target_dir / wanted.name, 2
    while target.exists():
        target = target_dir / f"{wanted.stem} ({counter}){wanted.suffix}"
        counter += 1
    try:
        if not (move and _moved(source, target)):
            mf.copy_file(source, target, metadata=True)
    except OSError as exc:
        raise ProjectError("write_failed", f"Cannot copy the file into the project: {exc}", str(target)) from exc
    return target.relative_to(folder).as_posix()


def _moved(source: Path, target: Path) -> bool:
    try:
        os.replace(source, target)
    except OSError:  # in another drive, or still being read
        return False
    return True


def source_path(folder: Path, source: Dict[str, Any]) -> Path:
    path = Path(source["path"])
    if source.get("storage") == "copied" and not path.is_absolute():
        return folder / path
    return path


def new_sample(rows: int, take: str, seed: Optional[int] = None) -> Dict[str, Any]:
    """``seed`` only counts for random rows; without one they get a new one."""
    sample = {"rows": rows, "take": take}
    if take == "random":
        sample["seed"] = secrets.randbelow(2 ** 31) if seed is None else seed
    return sample


def new_dataset(name: str, alias: str) -> Dict[str, Any]:
    return {"id": mf.new_id("ds"), "name": name, "source": alias, "created_at": mf.now_iso(), "steps": []}


def new_step(step: Dict[str, Any]) -> Dict[str, Any]:
    """A step of a dataset from a Core pipeline step, with its comment when it has one."""
    return {"id": mf.new_id("st"), "enabled": True, "function": step["function"],
            "args": list(step.get("args") or []), "kwargs": dict(step.get("kwargs") or {}),
            **({"comment": step["comment"]} if step.get("comment") else {})}
