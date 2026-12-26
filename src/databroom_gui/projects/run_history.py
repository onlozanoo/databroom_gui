"""The record of the runs of a project's workflows: what was run, with what, how it went and which files it wrote.

One file per workflow, apart from the project and from its undo history::

    <project>/.databroom/runs/<workflow id>.json
    {"format": "databroom-runs", "version": 1, "runs": [{…}, …]}   # the newest first

Only complete runs are here (also failed and cancelled ones), not previews. A record holds no data of the tables,
only paths, counts and messages. It is written when a run ends, without saving the project, and losing it loses
nothing else: a file that cannot be read or written never stops a run. A bundle can have the record of its workflow,
and what comes in one is kept with ``imported``: those runs were of another project.

:class:`RunHistoryMixin` is the part of ``ProjectSession`` that does it."""

import json
import math
import os
import uuid
from pathlib import Path
from typing import Any, Dict, List

from databroom_gui.projects.recovery import FOLDER

FORMAT_NAME = "databroom-runs"
FORMAT_VERSION = 1
MAX_RUNS = 100  # of each workflow; the oldest go first
MAX_ROUNDS = 20  # that failed, of each loop of a run

# What is taken from a record that comes from somewhere else, and of which kind each thing has to be, so that it can be
# shown: types, a set of values, [what a list has], {name: …} (with "?", it can be missing) or {ANY: …}
ANY = "*"
_NUMBER, _SCALAR = (int, float), (str, int, float, type(None))
_CHECK = {"check": int, "name": str, "type": str, "columns": str, "limits": {ANY: _NUMBER}, "passed": bool,
          "severity?": {"info", "warning", "critical"}, "n_rows?": int, "n_failed?": int, "pct_failed?": _NUMBER,
          "reason?": str, "values": {ANY: _SCALAR}}
_NODE = {
    "node_id": str, "status": {"success", "failed", "blocked", "not_run", "cancelled", "skipped"}, "rows?": int,
    "sample?": bool, "approximate?": bool, "cached?": bool, "engine?": str, "seconds": _NUMBER, "code?": str,
    "message?": str, "failures": [{"message": str, "type": str, "seconds": _NUMBER}],
    "fallback?": {"kind": {"input", "connection"}, "node": str},
    "component?": {"id": str, "name?": str, "mode": {"pinned", "live"}, "digest": str},
    "decision?": {"port": str, "also": [str]}, "omitted_by?": {"node": str, "port": str},
    "branches?": {"used": [str], "missing": [str]}, "checks?": [_CHECK],
    "rounds?": {"total": int, "failed": int, "done": int, "ran": [
        {"number": int, "value?": _SCALAR, "status": {"failed"}, "message?": str, "node?": str}]},
    "warnings?": [{"code": str, "message": str, "node?": str, "rounds?": {"count": int, "values": [_SCALAR]}}]}
_RUN = {
    "run_id": str, "mode": {"full"}, "scope": {"all", "until", "selection", "branch"}, "targets": [str],
    "status": {"success", "partial", "failed", "cancelled"}, "seconds": _NUMBER, "started_at": str,
    "automatic?": bool, "engine?": str, "nodes": [_NODE], "skipped_outputs?": {ANY: str},
    "sources": {ANY: {"files": [{"path": str, "bytes?": int}]}},
    "artifacts": [{"node_id?": str, "path?": str, "name?": str, "written_at?": str,
                   "dataset?": {"id": str, "linked": bool}}],
    "parameters?": [{"id": str, "type": str, "value?": _SCALAR, "level?": {"run", "workflow", "project", "global"}}]}


def _file(folder: Path, workflow_id: str) -> Path:
    return folder / FOLDER / "runs" / f"{workflow_id}.json"


def read(folder: Path, workflow_id: str) -> List[Dict[str, Any]]:
    try:
        document = json.loads(_file(folder, workflow_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(document, dict) or document.get("format") != FORMAT_NAME or document.get("version") != 1:
        return []
    runs = document.get("runs")
    return [run for run in runs if isinstance(run, dict) and isinstance(run.get("run_id"), str)
            and isinstance(run.get("nodes"), list)] if isinstance(runs, list) else []


def document_of(runs: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {"format": FORMAT_NAME, "version": FORMAT_VERSION, "runs": runs[:MAX_RUNS]}


def _taken(value: Any, shape: Any) -> Any:
    """``value`` with only what ``shape`` says (see ``_RUN``). ``ValueError``: something in it is of another kind."""
    if isinstance(shape, set):
        right = isinstance(value, str) and value in shape
    elif isinstance(shape, list):
        right = isinstance(value, list)
    elif isinstance(shape, dict):
        right = isinstance(value, dict)
    else:
        right = isinstance(value, shape) and not (isinstance(value, float) and not math.isfinite(value))
    if not right:
        raise ValueError(f"{value!r:.80} is not of its kind")
    if isinstance(shape, list):
        return [_taken(item, shape[0]) for item in value]
    if not isinstance(shape, dict):
        return value
    if ANY in shape:
        return {key: _taken(item, shape[ANY]) for key, item in value.items()}
    found = {}
    for key, inner in shape.items():
        name = key.rstrip("?")
        if value.get(name) is not None:
            found[name] = _taken(value[name], inner)
        elif key == name:
            raise ValueError(f"It has no '{name}'")
        elif name in value:
            found[name] = None
    return found


def from_outside(document: Any) -> List[Dict[str, Any]]:
    """The runs of a record that comes in a bundle, without what the app does not know or could not show."""
    runs = document.get("runs") if isinstance(document, dict) and document.get("format") == FORMAT_NAME else None
    found = []
    for run in runs[:MAX_RUNS] if isinstance(runs, list) else []:
        try:
            found.append({**_taken(run, _RUN), "imported": True})
        except (ValueError, RecursionError):
            continue
    return found


def keep(folder: Path, workflow_id: str, record: Dict[str, Any]) -> None:
    """Add a record, or put it in the place of the one of the same run."""
    runs = read(folder, workflow_id)
    known = next((index for index, run in enumerate(runs) if run["run_id"] == record["run_id"]), None)
    if known is None:
        runs.insert(0, record)
    else:
        runs[known] = record
    write(folder, workflow_id, runs)


def write(folder: Path, workflow_id: str, runs: List[Dict[str, Any]]) -> None:
    target = _file(folder, workflow_id)
    temporary = target.with_name(f".{target.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary.write_text(json.dumps(document_of(runs), ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, target)
    except OSError:
        pass
    finally:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass


def forget(folder: Path, workflow_id: str) -> None:
    try:
        _file(folder, workflow_id).unlink(missing_ok=True)
    except OSError:
        pass


def forget_others(folder: Path, workflow_ids: List[str]) -> None:
    """Delete the records of the workflows that are no longer in the project."""
    for path in (folder / FOLDER / "runs").glob("*.json"):
        if path.stem not in workflow_ids:
            forget(folder, path.stem)


def _noted(node: Dict[str, Any]) -> Dict[str, Any]:
    """What is kept of a node: not its columns, the rows it showed or what a loop gathered. Of the rounds of a loop, how
    many there were and went well (``done``), and the first ones that failed."""
    noted = {key: value for key, value in node.items() if key not in ("columns", "outputs")}
    if node.get("shown"):
        noted["shown"] = {**node["shown"], "table": None}
    if node.get("rounds"):
        ran = node["rounds"]["ran"]
        failed = [{key: item[key] for key in ("number", "value", "status", "message", "node")} for item in ran
                  if item["status"] == "failed"]
        noted["rounds"] = {"total": node["rounds"]["total"], "failed": len(failed), "ran": failed[:MAX_ROUNDS],
                           "done": sum(item["status"] == "success" for item in ran)}
    return noted


class RunHistoryMixin:
    # ProjectSession provides _lock, folder and _workflow_entry

    def _record_run(self, workflow_id: str, data: Dict[str, Any], **about: Any) -> None:
        """Keep a run (``core_adapter.run_data``) in the record, without what is of its tables (see :func:`_noted`)."""
        keep(self.folder, workflow_id, {**data, "nodes": [_noted(node) for node in data["nodes"]], **about})

    def workflow_history(self, workflow_id: str) -> List[Dict[str, Any]]:
        """The complete runs of a workflow, the newest first."""
        with self._lock:
            self._workflow_entry(workflow_id)
            return read(self.folder, workflow_id)

    def forget_workflow_history(self, workflow_id: str) -> List[Dict[str, Any]]:
        with self._lock:
            self._workflow_entry(workflow_id)
            forget(self.folder, workflow_id)
            return []
