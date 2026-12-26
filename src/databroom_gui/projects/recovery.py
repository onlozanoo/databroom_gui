"""Unsaved changes survive an unexpected close (GUI 0.4.2).

After every change the manifest with the unsaved changes is written apart from the project file, which only
changes when the user saves::

    <project>/.databroom/recovery.json
    {"format": "databroom-recovery", "version": 1, "saved_at": "…", "base": "<sha256>", "manifest": {…},
     "editor": {…}, "history": {…}, "workflows": {…}}

``manifest`` is a whole ``project.broom.json`` (references and steps, never data) and ``base`` the SHA-256 of the
project file it comes from: when that file is another one now, the project was saved somewhere else afterwards.
Since GUI 0.4.3 it may also hold ``editor``, the unsaved text of the Code module's tabs (a copy is kept for it even
when the project itself has nothing unsaved), and ``history``, the last changes of each dataset that can be undone
and redone. Since GUI 1.0.2 it may hold ``workflows``, the documents of the workflows changed since the project was
saved. All of them are optional: a copy without them is read as before.
The copy is deleted when the project is saved or its changes are discarded, so one that is still there belongs
to a session that did not close. It is never used without asking the user.

While a project is open its app holds a lock (``Hold``) that the system frees when the process ends, however it
ends: that tells a copy in use by another window from one to recover.

Quick sessions are folders in ``config.sessions_dir()``. One with unsaved changes stays there until the user
recovers or discards it.
"""

import hashlib
import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.config import config_dir, sessions_dir
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import snapshots as sn
from databroom_gui.projects.errors import ProjectError
from databroom_gui.services.paths import real_path

if os.name == "nt":
    import msvcrt
else:
    import fcntl

FORMAT_NAME = "databroom-recovery"
FORMAT_VERSION = 1
FOLDER, FILE_NAME = ".databroom", "recovery.json"
SESSION_PREFIX = "databroom-session-"
_NOT_A_CHANGE = ("updated_at", "written_by", "ui")  # keys that differ without anything to recover
EDITOR_LIMIT = 5_000_000  # characters of unsaved editor text a copy keeps
_SCOPES = (None, "project", "library")


# -- whether a project is open ----------------------------------------------------------------------
class Hold:
    """The mark that a project (or another folder of the app, such as the temporary folder of a pickle table) is
    open in this process. ``take`` says whether nobody else has it."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        if is_session(folder):
            self.file = folder.with_name(folder.name + ".lock")
        else:
            key = os.path.normcase(str(real_path(folder)))
            self.file = config_dir() / "open" / f"{hashlib.sha256(key.encode('utf-8')).hexdigest()[:24]}.lock"
        self.owned = False
        self._handle: Any = None

    def take(self) -> bool:
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            self._handle = open(self.file, "a+b")
        except OSError:  # nowhere to write the mark: work without it
            self.owned = True
            return True
        try:
            if os.name == "nt":
                self._handle.seek(0)
                msvcrt.locking(self._handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(self._handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.owned = True
        except (PermissionError, BlockingIOError):  # another one has it
            self._close()
        except OSError:  # this disk has no locks: work without them
            self.owned = True
        return self.owned

    def _close(self) -> None:
        if self._handle is not None:
            self._handle.close()
            self._handle = None

    def release(self) -> None:
        owned, self.owned = self.owned, False
        self._close()  # frees the lock
        # outside Windows, deleting the file of a folder that can be opened again could leave two holders
        if owned and (os.name == "nt" or not self.folder.exists()):
            try:
                self.file.unlink()
            except OSError:
                pass


def in_use(folder: Path) -> bool:
    hold = Hold(folder)
    try:
        return not hold.take()
    finally:
        hold.release()


def take_over(hold: Hold) -> bool:
    """Take the mark when the window that had it closed the project. Not when it left a copy to recover."""
    if hold.take() and _file(hold.folder).exists():
        hold.release()
    return hold.owned


# -- the copy -----------------------------------------------------------------------------------------
def _file(folder: Path) -> Path:
    return folder / FOLDER / FILE_NAME


def fingerprint(folder: Path) -> Optional[str]:
    """SHA-256 of the project file."""
    try:
        return hashlib.sha256((folder / mf.MANIFEST_NAME).read_bytes()).hexdigest()
    except OSError:
        return None


def write(folder: Path, manifest: Dict[str, Any], base: Optional[str], editor: Optional[Dict[str, Any]] = None,
          history: Optional[Dict[str, Any]] = None, workflows: Optional[Dict[str, Any]] = None) -> str:
    """Write the copy (atomically) and return its time."""
    stamp = mf.now_iso()
    target = _file(folder)
    target.parent.mkdir(parents=True, exist_ok=True)
    document = {"format": FORMAT_NAME, "version": FORMAT_VERSION, "saved_at": stamp, "base": base, "manifest": manifest}
    if editor:
        document["editor"] = editor
    if history:
        document["history"] = history
    if workflows:
        document["workflows"] = workflows
    mf.write_json(target, document)
    return stamp


# -- what else a copy keeps: the editor's unsaved text and the history to undo ----------------------------
def _text(value: Any) -> bool:
    return isinstance(value, str)


def _maybe_text(value: Any) -> bool:
    return value is None or isinstance(value, str)


def clean_editor(value: Any) -> Dict[str, Any]:
    """The unsaved text of the Code module's tabs as the interface sends it, keeping only the expected shapes:
    ``scripts`` (open project scripts: ``id``, ``name``, ``path``, ``language``, ``code``, ``saved``), ``functions``
    (open functions of the user: ``scope``, ``name``, ``project``, ``code``, ``saved``, ``base``) and ``drafts``
    (generated code edited by hand, per key: ``code``, ``base``). Tabs without unsaved text are left out; ``{}``:
    nothing unsaved. More than :data:`EDITOR_LIMIT` characters raises ``editor_too_large``."""
    value = value if isinstance(value, dict) else {}
    keys = ("id", "name", "path", "language", "code", "saved")
    scripts = [{key: item[key] for key in keys} for item in value.get("scripts") or []
               if isinstance(item, dict) and all(_text(item.get(key)) for key in keys)
               and item["code"] != item["saved"]]
    keys = ("scope", "name", "project", "code", "saved", "base")
    functions = [{key: item.get(key) for key in keys} for item in value.get("functions") or []
                 if isinstance(item, dict) and item.get("scope") in _SCOPES and _text(item.get("code"))
                 and _text(item.get("saved")) and all(_maybe_text(item.get(key)) for key in ("name", "project", "base"))
                 and item["code"] != item["saved"]]
    drafts = {key: {"code": item["code"], "base": item["base"]} for key, item in (value.get("drafts") or {}).items()
              if isinstance(key, str) and isinstance(item, dict) and _text(item.get("code")) and _text(item.get("base"))
              and item["code"] != item["base"]} if isinstance(value.get("drafts"), dict) else {}
    size = sum(len(item["code"]) + len(item["saved"]) for item in scripts + functions)
    size += sum(len(item["code"]) + len(item["base"]) for item in drafts.values())
    if size > EDITOR_LIMIT:
        raise ProjectError("editor_too_large", "The unsaved text of the editor is too large to keep a copy of it",
                           status_code=413)
    found = {"scripts": scripts, "functions": functions, "drafts": drafts}
    return {key: items for key, items in found.items() if items}


def _history_entry(entry: Any) -> bool:
    """A step list, or a way of reading a source (``{"read": {"source", "entry", "sample", "engine"}}``)."""
    if isinstance(entry, list):
        return all(isinstance(step, dict) and _text(step.get("function")) for step in entry)
    read = entry.get("read") if isinstance(entry, dict) else None
    return isinstance(read, dict) and _text(read.get("source")) and isinstance(read.get("entry"), dict)


def clean_history(value: Any, dataset_ids) -> Dict[str, Dict[str, List[Any]]]:
    """``{"undo": {dataset id: entries}, "redo": {…}}`` of a copy, only for ``dataset_ids`` and well formed."""
    value = value if isinstance(value, dict) else {}
    found: Dict[str, Dict[str, List[Any]]] = {}
    for key in ("undo", "redo"):
        stacks = value.get(key) if isinstance(value.get(key), dict) else {}
        found[key] = {dataset_id: [entry for entry in entries if _history_entry(entry)]
                      for dataset_id, entries in stacks.items()
                      if dataset_id in dataset_ids and isinstance(entries, list)}
        found[key] = {dataset_id: entries for dataset_id, entries in found[key].items() if entries}
    return found


def _unsaved_workflows(folder: Path, manifest: Dict[str, Any], documents: Dict[str, Any]) -> Dict[str, Any]:
    """The ``documents`` of a copy that their files do not have."""
    found = {}
    for entry in manifest["workflows"]:
        if entry["id"] not in documents:
            continue
        try:
            on_disk = json.loads((folder / entry["path"]).read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            on_disk = None
        if on_disk != documents[entry["id"]]:
            found[entry["id"]] = documents[entry["id"]]
    return found


def changed(manifest: Dict[str, Any], saved: Dict[str, Any]) -> bool:
    """Whether ``manifest`` has something the saved project has not."""
    return _content(manifest) != _content(saved)


def remove(folder: Path) -> None:
    try:
        _file(folder).unlink(missing_ok=True)
    except OSError:  # after saving it repeats the project (not offered); after a discard it is offered again
        pass


def _read(folder: Path, validate_steps=None, check_workflow=None) -> Dict[str, Any]:
    path = _file(folder)

    def unreadable(reason: Any) -> ProjectError:
        return ProjectError("recovery_unreadable", f"The recovery copy cannot be read: {reason}", str(path))

    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise unreadable(exc) from exc
    if not isinstance(document, dict) or document.get("format") != FORMAT_NAME:
        raise unreadable("unknown content")
    if document.get("version") != FORMAT_VERSION:
        raise unreadable(f"version {document.get('version')} is not supported by this app")
    try:
        document["manifest"] = mf.validate(document.get("manifest"), path, validate_steps)
    except ProjectError as exc:
        raise unreadable(exc.message) from exc
    workflows = document.get("workflows") or {}
    if not isinstance(workflows, dict):
        raise unreadable("'workflows' must be an object")
    if check_workflow is not None:
        try:
            workflows = {key: check_workflow(value) for key, value in workflows.items()}
        except Exception as exc:  # Core reports a document it cannot read with its own error types
            raise unreadable(exc) from exc
    document["workflows"] = workflows
    return document


def _content(manifest: Dict[str, Any]) -> Dict[str, Any]:
    return {key: value for key, value in manifest.items() if key not in _NOT_A_CHANGE}


def pending(folder: Path, saved: Dict[str, Any], validate_steps=None,
            check_workflow=None) -> Optional[Dict[str, Any]]:
    """The copy of a project that is not open, compared with its ``saved`` manifest: ``manifest`` (``None``, and
    ``error``, when it cannot be read), ``saved_at``, ``outdated`` (the project was saved afterwards somewhere
    else), ``editor``, ``history`` and ``workflows`` (see :func:`write`). ``None``: there is nothing to recover."""
    if not _file(folder).is_file():
        return None
    try:
        document = _read(folder, validate_steps, check_workflow)
        editor = clean_editor(document.get("editor"))
    except ProjectError as exc:
        return {"manifest": None, "error": exc, "saved_at": None, "outdated": False, "editor": {}, "history": {},
                "workflows": {}}
    workflows = _unsaved_workflows(folder, document["manifest"], document["workflows"])
    if not changed(document["manifest"], saved) and not editor and not workflows:
        return None  # it was saved, and the app ended before deleting the copy
    saved_at = document.get("saved_at")
    return {"manifest": document["manifest"], "error": None, "outdated": document.get("base") != fingerprint(folder),
            "saved_at": saved_at if isinstance(saved_at, str) else None, "editor": editor,
            "history": document.get("history"), "workflows": workflows}


def discard(folder: Path) -> None:
    """Delete the unsaved changes of a project that is not open, with the snapshot files only they use, or a
    whole quick session."""
    if is_session(folder):
        delete_session(folder)
        return
    try:
        saved = mf.read(folder)
        copy = pending(folder, saved)
        if copy is not None and copy["manifest"] is not None:
            files = sn.referenced_files(copy["manifest"]["snapshots"]) - sn.referenced_files(saved["snapshots"])
            for relative in files:
                if sn.is_snapshot_file(folder, relative):
                    (folder / relative).unlink(missing_ok=True)
    except ProjectError:  # the project itself cannot be read: only the copy goes
        pass
    remove(folder)


# -- quick sessions -----------------------------------------------------------------------------------
def is_session(folder: Path) -> bool:
    """Only folders the app made for quick sessions are ever deleted whole."""
    return folder.name.startswith(SESSION_PREFIX) and real_path(folder).parent == real_path(sessions_dir())


def new_session_folder() -> Path:
    return sessions_dir() / f"{SESSION_PREFIX}{uuid.uuid4().hex[:12]}"


def delete_session(folder: Path) -> None:
    if is_session(folder):
        remove(folder)  # first: what cannot be deleted now is not offered again
        shutil.rmtree(folder, ignore_errors=True)


def _sessions() -> List[Path]:
    try:
        return [item for item in sessions_dir().iterdir() if item.is_dir() and is_session(item)]
    except OSError:
        return []


def clean_sessions() -> None:
    """Delete what is left of quick sessions with nothing to recover (the app ended before deleting them)."""
    for folder in _sessions():
        hold = Hold(folder)
        try:
            if hold.take() and not _file(folder).exists():
                delete_session(folder)
        finally:
            hold.release()


def _size(folder: Path) -> int:
    total = 0
    for item in folder.rglob("*"):
        try:
            total += item.stat().st_size if item.is_file() else 0
        except OSError:
            continue
    return total


def listing(projects: List[str], current: Optional[Path]) -> List[Dict[str, Any]]:
    """What can be recovered among ``projects`` (paths) and the quick sessions, the latest first. Neither the
    ``current`` project nor those open in another window."""
    found = []
    for folder in [Path(path) for path in projects] + _sessions():
        if folder == current or not _file(folder).is_file() or in_use(folder):
            continue
        try:
            saved = mf.read(folder)
        except ProjectError:
            continue  # the project file is missing or damaged: opening the project says so
        copy = pending(folder, saved)
        if copy is None:
            continue
        shown, temporary = copy["manifest"] or saved, is_session(folder)
        found.append({"path": str(folder), "name": shown["name"], "temporary": temporary,
                      "saved_at": copy["saved_at"], "outdated": copy["outdated"], "readable": copy["error"] is None,
                      "datasets": [item.get("name") or item["id"] for item in shown["datasets"]],
                      "bytes": _size(folder) if temporary else None})
    return sorted(found, key=lambda item: item["saved_at"] or "", reverse=True)
