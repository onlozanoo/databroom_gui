"""Snapshots of a project: the frozen state of a dataset used by join / concat steps of other datasets.

A join or concat step names its other dataset(s) by alias. When the user picks another dataset of the
project, its current state is written to ``snapshots/<alias>_<id>.parquet`` (Core ``write_snapshot``) and
recorded in the manifest (format v2, see :mod:`databroom_gui.projects.manifest`); the step references the
snapshot's alias. Snapshots never follow their origin dataset (decision D4): when the origin changes the
snapshot is reported as outdated and can be updated.

Each update writes a new file, so the previous version can be put back until the project is closed. Files
no longer referenced are deleted when the project is saved or closed (see ``ProjectSession``).
"""

import hashlib
import json
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects.errors import ProjectError

FOLDER = "snapshots"


def find(manifest: Dict[str, Any], snapshot_id: str) -> Dict[str, Any]:
    for entry in manifest["snapshots"]:
        if entry.get("id") == snapshot_id:
            return entry
    raise ProjectError("snapshot_not_found", "The snapshot does not exist", status_code=404)


def by_alias(manifest: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {entry["alias"]: entry for entry in manifest["snapshots"]}


def unique_alias(manifest: Dict[str, Any], name: str) -> str:
    """A Core dataset alias from a dataset name, not used by another snapshot. It never starts with
    ``ds_``, so it cannot be mistaken for a dataset id."""
    base = ds.slug(name)
    if base.startswith("ds_"):
        base = f"s_{base}"
    taken = set(by_alias(manifest))
    alias, counter = base, 2
    while alias in taken:
        alias = f"{base}_{counter}"
        counter += 1
    return alias


def new_file(alias: str) -> str:
    """Relative path of a new snapshot file (one per version)."""
    return f"{FOLDER}/{alias}_{uuid.uuid4().hex[:8]}.parquet"


def is_snapshot_file(folder: Path, relative: str) -> bool:
    """Only files inside the project's snapshots/ folder are ever deleted."""
    try:
        target = (folder / relative).resolve()
        return target.parent == (folder / FOLDER).resolve() and target.suffix == ".parquet"
    except OSError:
        return False


def new_entry(alias: str, name: str, path: str, info: Dict[str, Any], origin: Dict[str, Any]) -> Dict[str, Any]:
    stamp = mf.now_iso()
    return {"id": mf.new_id("sn"), "alias": alias, "name": name, "path": path, **info, "origin": origin,
            "created_at": stamp, "updated_at": stamp}


def origin_state(folder: Path, manifest: Dict[str, Any], dataset: Dict[str, Any], signature: str) -> str:
    """Fingerprint of a dataset's state: its source (entry, file size and time) and what its steps run
    (``signature``). It changes when the dataset's data may have changed."""
    source = {key: value for key, value in (manifest["sources"].get(dataset.get("source")) or {}).items()
              if key != "published"}  # where it comes from is not its data
    stat: Optional[List[int]] = None
    if source.get("path"):
        try:
            info = ds.source_path(folder, source).stat()
            stat = [info.st_size, info.st_mtime_ns]
        except OSError:
            stat = None
    text = json.dumps({"source": source, "stat": stat, "steps": signature}, sort_keys=True, default=str)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def referenced_files(entries: List[Dict[str, Any]]) -> set:
    return {entry.get("path") for entry in entries if isinstance(entry.get("path"), str)}
