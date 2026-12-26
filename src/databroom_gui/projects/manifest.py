"""``project.broom.json`` format, version 2.

A project is a folder::

    <project>/
    ├── project.broom.json
    ├── datasets/  pipelines/  scripts/  snapshots/
    └── .databroom/cache/        # regenerable, never required

The manifest only holds references and metadata (never data). Each dataset keeps
its linear history as steps shaped like Databroom Core pipeline v2 steps
(``function``, ``args``, ``kwargs`` and, since 1.0.1, an optional ``comment`` in
Markdown) plus GUI fields (``id``, ``enabled``, ``source: "grid"`` on the
``edit_cells`` and ``remove_rows`` steps made in the table, and ``rows_state`` on
the latter: a fingerprint of the data their rows were chosen on).
Unknown keys are preserved when the manifest is rewritten.

Version 2 (GUI 0.3) adds snapshots: the frozen state of another dataset used by a
join / concat step, stored in ``snapshots/`` and referenced by the step through
its alias::

    "snapshots": [{"id": "sn_…", "alias": "clients", "name": "clients",
                   "path": "snapshots/clients_1a2b3c.parquet", "sha256": "…",
                   "rows": 120, "columns": 4, "schema": [{"name", "dtype"}],
                   "origin": {"dataset": "ds_…", "name": "clients", "state": "…"},
                   "created_at": "…", "updated_at": "…"}]

A project can also hold the user's own operations (GUI 0.4.2), one file each in ``operations/``::

    "operations": [{"id": "op_…", "name": "clean_phone", "kind": "function",
                    "path": "operations/clean_phone.py", "updated_at": "…"}]

``kind`` is ``function`` (Python, ``.py``) or ``macro`` (several steps as one, ``.json``). The steps that use one carry
its definition, so they do not need this list: an older GUI keeps it without using it.

``origin.state`` fingerprints the origin dataset (source file and steps) when the
snapshot was taken, to tell when it is outdated. A version 1 manifest is migrated
when it is read (nothing else changes) and written as version 2; an older GUI
refuses a version 2 project with ``unsupported_version``.
"""

import json
import os
import re
import shutil
import tempfile
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from importlib import resources
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from databroom_gui.projects.errors import ProjectError, check_name

FORMAT_NAME = "databroom-project"
FORMAT_VERSION = 2
ALIAS_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")  # Core dataset alias
WORKFLOW_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")  # ids that can name a workflow file
WORKFLOW_PATH_RE = re.compile(r"workflows/[^/\\:]+\.json")  # never outside the project's folder
MANIFEST_NAME = "project.broom.json"
BACKUP_NAME = ".databroom/project.broom.json.bak"  # the manifest as it was before the last save
PROJECT_DIRS = ("datasets", "pipelines", "scripts", "snapshots", "operations", "workflows",
                ".databroom/cache")
STORAGE_KINDS = ("linked", "copied")
SAMPLE_KINDS = ("first", "last", "random")

_LIST_SECTIONS = ("datasets", "pipelines", "scripts", "snapshots", "operations", "workflows")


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
        "settings": {},
        "sources": {},
        "datasets": [],
        "pipelines": [],
        "scripts": [],
        "snapshots": [],
        "operations": [],
        "workflows": [],
        "ui": {"active_dataset": None, "active_module": "data-cleaning"},
    }


def _invalid(message: str, path: Optional[Path]) -> ProjectError:
    return ProjectError("invalid_manifest", message, str(path) if path else None)


@lru_cache(maxsize=1)
def _schema() -> Dict[str, Any]:
    return json.loads(resources.files(__package__).joinpath("project.schema.json").read_text(encoding="utf-8"))


_KINDS: Dict[str, Any] = {"string": str, "integer": int, "boolean": bool, "object": dict, "array": list,
                          "null": type(None)}


def _is_a(value: Any, kind: str) -> bool:
    return isinstance(value, _KINDS[kind]) and not (kind == "integer" and isinstance(value, bool))


def misfit(value: Any, schema: Optional[Dict[str, Any]] = None, where: str = "") -> Optional[str]:
    """The first place where ``value`` is not as ``project.schema.json`` says (``None``: there is none; ``""``: the
    whole of it). It knows the words that this schema uses, no more."""
    schema = _schema() if schema is None else schema
    if "$ref" in schema:
        return misfit(value, _schema()["$defs"][schema["$ref"].rpartition("/")[2]], where)
    if "oneOf" in schema:
        found = [misfit(value, option, where) for option in schema["oneOf"]]
        return None if found.count(None) == 1 else max((place for place in found if place is not None), key=len,
                                                       default=where)
    kinds = schema.get("type", [])
    if kinds and not any(_is_a(value, kind) for kind in ([kinds] if isinstance(kinds, str) else kinds)):
        return where
    allowed = [schema["const"]] if "const" in schema else schema.get("enum")
    if allowed is not None and not any(value == item and type(value) is type(item) for item in allowed):
        return where
    if isinstance(value, str) and (len(value) < schema.get("minLength", 0)
                                   or not re.search(schema.get("pattern", ""), value)):
        return where
    if _is_a(value, "integer") and value < schema.get("minimum", value):
        return where
    inner: List[Any] = []
    if isinstance(value, dict):
        lacks = [key for key in schema.get("required", ()) if key not in value]
        if lacks:
            return f"{where}/{lacks[0]}"
        known, others = schema.get("properties", {}), schema.get("additionalProperties")
        inner = [(key, item, known.get(key, others)) for key, item in value.items()]
    elif isinstance(value, list):
        inner = [(index, item, schema.get("items")) for index, item in enumerate(value)]
    for key, item, one in inner:
        place = misfit(item, one, f"{where}/{key}") if one is not None else None
        if place is not None:
            return place
    if "if" in schema and misfit(value, schema["if"], where) is None:
        return misfit(value, schema["then"], where)
    return None


def _valid_sample(sample: Any) -> bool:
    """``{"rows", "take", "seed"}``: the dataset works on some rows of its source. ``None``: on all of them."""
    if sample is None:
        return True
    if not isinstance(sample, dict) or sample.get("take") not in SAMPLE_KINDS:
        return False
    numbers = [(sample.get("rows"), 1)] + ([(sample.get("seed"), 0)] if sample["take"] == "random" else [])
    return all(isinstance(value, int) and not isinstance(value, bool) and value >= least for value, least in numbers)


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
    doc["version"] = FORMAT_VERSION  # v1 -> v2: same layout, snapshots now have a fixed shape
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
        link = source.get("published", {"workflow": "", "node": ""})
        if not isinstance(link, dict) or not all(isinstance(link.get(key), str) for key in ("workflow", "node")):
            raise _invalid(f"Source '{alias}': 'published' needs a 'workflow' and a 'node'", path)

    for index, dataset in enumerate(doc["datasets"]):
        if not isinstance(dataset, dict) or not isinstance(dataset.get("id"), str):
            raise _invalid(f"Dataset {index + 1} needs an 'id'", path)
        if dataset.get("source") is not None and dataset["source"] not in doc["sources"]:
            raise _invalid(f"Dataset '{dataset['id']}' references unknown source '{dataset['source']}'", path)
        if not _valid_sample(dataset.get("sample")):
            raise _invalid(f"Dataset '{dataset['id']}': 'sample' needs 'rows' (a positive integer), 'take' (one of "
                           f"{SAMPLE_KINDS}) and, for random rows, 'seed' (an integer)", path)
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

    for key in ("pipelines", "scripts", "snapshots", "operations"):
        for item in doc[key]:
            if not isinstance(item, dict) or not isinstance(item.get("path"), str):
                raise _invalid(f"Every item of '{key}' needs a 'path'", path)
    workflow_ids = set()
    for item in doc["workflows"]:
        entry = item if isinstance(item, dict) else {}
        workflow_id, relative = entry.get("id"), entry.get("path")
        if not isinstance(workflow_id, str) or workflow_id in workflow_ids \
                or not isinstance(relative, str) or not WORKFLOW_PATH_RE.fullmatch(relative):
            raise _invalid("Every workflow needs its own 'id' and a 'path' of a .json file in workflows/", path)
        workflow_ids.add(workflow_id)
    aliases = set()
    for item in doc["snapshots"]:
        alias = item.get("alias")
        if not isinstance(item.get("id"), str) or not isinstance(alias, str) or not ALIAS_RE.match(alias):
            raise _invalid("Every snapshot needs an 'id' and a valid 'alias'", path)
        if alias in aliases:
            raise _invalid(f"Two snapshots use the alias '{alias}'", path)
        aliases.add(alias)
        if not isinstance(item.get("sha256"), str):
            raise _invalid(f"Snapshot '{alias}' needs a 'sha256'", path)
        if not isinstance(item.setdefault("origin", {}), dict):
            raise _invalid(f"Snapshot '{alias}': 'origin' must be an object", path)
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
    """Save the manifest. The one it replaces is kept as ``.databroom/project.broom.json.bak`` (only the last one):
    a copy to go back to by hand. A backup that cannot be written does not stop the save."""
    current = folder / MANIFEST_NAME
    if current.is_file():
        backup = folder / BACKUP_NAME
        try:
            backup.parent.mkdir(parents=True, exist_ok=True)
            copy_file(current, backup)
        except OSError:
            pass
    write_json(current, manifest)


def write_json(target: Path, document: Dict[str, Any]) -> None:
    """Write a file atomically: a temporary file in the same folder replaces the old one."""
    text = json.dumps(document, indent=2, ensure_ascii=False) + "\n"
    fd, tmp = tempfile.mkstemp(prefix=".project.", suffix=".tmp", dir=target.parent)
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


def copy_file(source: Path, target: Path, metadata: bool = False) -> None:
    """Copy a file atomically: the copy is written next to ``target`` and replaces it in one step, so ``target`` is
    never left half written. ``metadata``: keep the times and permissions of ``source`` too."""
    fd, tmp = tempfile.mkstemp(prefix=".copy.", suffix=".tmp", dir=target.parent)
    os.close(fd)
    try:
        (shutil.copy2 if metadata else shutil.copyfile)(source, tmp)
        os.replace(tmp, target)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def new_folder(parent: str, name: str) -> Path:
    """The folder of a new project, which is not there or is empty."""
    if not parent:
        raise ProjectError("invalid_path", "Choose a location for the project")
    target = Path(parent).expanduser() / check_name(name)
    if target.exists() and (not target.is_dir() or any(target.iterdir())):
        raise ProjectError("already_exists", "A non-empty folder with that name already exists", str(target), 409)
    return target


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
