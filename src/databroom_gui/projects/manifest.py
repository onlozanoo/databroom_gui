"""``project.broom.json`` format, version 1.

A project is a folder::

    <project>/
    ├── project.broom.json
    ├── datasets/  pipelines/  scripts/  snapshots/
    └── .databroom/cache/        # regenerable, never required

The manifest only holds references and metadata (never data). Each dataset keeps
its linear history as steps shaped like Databroom Core pipeline v2 steps
(``function``, ``args``, ``kwargs``) plus GUI fields (``id``, ``enabled``).
Unknown keys are preserved when the manifest is rewritten.
"""

import json
import os
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from databroom_gui.projects.errors import ProjectError

FORMAT_NAME = "databroom-project"
FORMAT_VERSION = 1
MANIFEST_NAME = "project.broom.json"
PROJECT_DIRS = ("datasets", "pipelines", "scripts", "snapshots", ".databroom/cache")
STORAGE_KINDS = ("linked", "copied")

_LIST_SECTIONS = ("datasets", "pipelines", "scripts", "snapshots")


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def new_manifest(name: str, written_by: Dict[str, str]) -> Dict[str, Any]:
    stamp = now_iso()
    return {
        "format": FORMAT_NAME,
        "version": FORMAT_VERSION,
        "id": str(uuid.uuid4()),
        "name": name,
        "created_at": stamp,
        "updated_at": stamp,
        "written_by": dict(written_by),
        "settings": {"engine": "auto"},
        "sources": {},
        "datasets": [],
        "pipelines": [],
        "scripts": [],
        "snapshots": [],
        "ui": {"active_dataset": None, "active_module": "data-cleaning"},
    }


def _invalid(message: str, path: Optional[Path]) -> ProjectError:
    return ProjectError("invalid_manifest", message, str(path) if path else None)


def validate(document: Any, path: Optional[Path] = None,
             validate_steps: Optional[Callable[[List[Dict[str, Any]]], None]] = None) -> Dict[str, Any]:
    """Check a manifest and return it with defaults filled in (raises ProjectError)."""
    if not isinstance(document, dict) or document.get("format") != FORMAT_NAME:
        raise ProjectError("not_a_project", f"Not a Databroom project: missing \"format\": \"{FORMAT_NAME}\"",
                           str(path) if path else None)
    version = document.get("version")
    if not isinstance(version, int) or isinstance(version, bool):
        raise _invalid("'version' must be an integer", path)
    if version > FORMAT_VERSION:
        raise ProjectError("unsupported_version",
                           f"Project format version {version} is newer than this app supports ({FORMAT_VERSION}).",
                           str(path) if path else None)

    doc = dict(document)
    if not isinstance(doc.get("name"), str) or not doc["name"].strip():
        raise _invalid("'name' must be a non-empty string", path)
    if not isinstance(doc.get("id"), str):
        raise _invalid("'id' must be a string", path)
    for key, default in (("settings", {}), ("sources", {}), ("ui", {})):
        doc.setdefault(key, default)
        if not isinstance(doc[key], dict):
            raise _invalid(f"'{key}' must be an object", path)
    for key in _LIST_SECTIONS:
        doc.setdefault(key, [])
        if not isinstance(doc[key], list):
            raise _invalid(f"'{key}' must be a list", path)

    for alias, source in doc["sources"].items():
        if not isinstance(source, dict) or not isinstance(source.get("path"), str):
            raise _invalid(f"Source '{alias}' needs a 'path'", path)
        if source.get("storage", "linked") not in STORAGE_KINDS:
            raise _invalid(f"Source '{alias}': 'storage' must be one of {STORAGE_KINDS}", path)

    for index, dataset in enumerate(doc["datasets"]):
        if not isinstance(dataset, dict) or not isinstance(dataset.get("id"), str):
            raise _invalid(f"Dataset {index + 1} needs an 'id'", path)
        if dataset.get("source") is not None and dataset["source"] not in doc["sources"]:
            raise _invalid(f"Dataset '{dataset['id']}' references unknown source '{dataset['source']}'", path)
        steps = dataset.setdefault("steps", [])
        if not isinstance(steps, list):
            raise _invalid(f"Dataset '{dataset['id']}': 'steps' must be a list", path)
        for step in steps:
            if not isinstance(step, dict) or not isinstance(step.get("id"), str):
                raise _invalid(f"Dataset '{dataset['id']}': every step needs an 'id'", path)
            if not isinstance(step.get("enabled", True), bool):
                raise _invalid(f"Step '{step['id']}': 'enabled' must be true or false", path)
        if validate_steps is not None:
            try:
                validate_steps(steps)
            except ValueError as exc:
                raise _invalid(f"Dataset '{dataset['id']}': {exc}", path) from exc

    for key in ("pipelines", "scripts", "snapshots"):
        for item in doc[key]:
            if not isinstance(item, dict) or not isinstance(item.get("path"), str):
                raise _invalid(f"Every item of '{key}' needs a 'path'", path)
    return doc


def read(folder: Path, validate_steps=None) -> Dict[str, Any]:
    path = folder / MANIFEST_NAME
    if not path.is_file():
        raise ProjectError("not_a_project", f"No {MANIFEST_NAME} in this folder", str(folder))
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise _invalid(f"Cannot read {MANIFEST_NAME}: {exc}", path) from exc
    return validate(document, path, validate_steps)


def write(folder: Path, manifest: Dict[str, Any]) -> None:
    """Write the manifest atomically: a temporary file in the same folder replaces the old one."""
    target = folder / MANIFEST_NAME
    text = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    fd, tmp = tempfile.mkstemp(prefix=".project.", suffix=".tmp", dir=folder)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, target)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def create_layout(folder: Path) -> None:
    for name in PROJECT_DIRS:
        (folder / name).mkdir(parents=True, exist_ok=True)


def summary(manifest: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": manifest["id"],
        "name": manifest["name"],
        "datasets": len(manifest.get("datasets", [])),
        "pipelines": len(manifest.get("pipelines", [])),
        "updated_at": manifest.get("updated_at"),
    }
