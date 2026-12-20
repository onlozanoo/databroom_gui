"""Unsaved changes survive an unexpected close (GUI 0.4.2).

After every change the manifest with the unsaved changes is written apart from the project file, which only
changes when the user saves::

    <project>/.databroom/recovery.json
    {"format": "databroom-recovery", "version": 1, "saved_at": "…", "base": "<sha256>", "manifest": {…}}

``manifest`` is a whole ``project.broom.json`` (references and steps, never data) and ``base`` the SHA-256 of the
project file it comes from: when that file is another one now, the project was saved somewhere else afterwards.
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

if os.name == "nt":
    import msvcrt
else:
    import fcntl

FORMAT_NAME = "databroom-recovery"
FORMAT_VERSION = 1
FOLDER, FILE_NAME = ".databroom", "recovery.json"
SESSION_PREFIX = "databroom-session-"
_NOT_A_CHANGE = ("updated_at", "written_by", "ui")  # keys that differ without anything to recover


# -- whether a project is open ----------------------------------------------------------------------
class Hold:
    """The mark that a project is open in this process. ``take`` says whether nobody else has it."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        if is_session(folder):
            self.file = folder.with_name(folder.name + ".lock")
        else:
            key = os.path.normcase(str(folder.resolve()))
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


def write(folder: Path, manifest: Dict[str, Any], base: Optional[str]) -> str:
    """Write the copy (atomically) and return its time."""
    stamp = mf.now_iso()
    target = _file(folder)
    target.parent.mkdir(parents=True, exist_ok=True)
    mf.write_json(target, {"format": FORMAT_NAME, "version": FORMAT_VERSION, "saved_at": stamp, "base": base,
                           "manifest": manifest})
    return stamp


def remove(folder: Path) -> None:
    try:
        _file(folder).unlink(missing_ok=True)
    except OSError:  # after saving it repeats the project (not offered); after a discard it is offered again
        pass


def _read(folder: Path, validate_steps=None) -> Dict[str, Any]:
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
    return document


def _content(manifest: Dict[str, Any]) -> Dict[str, Any]:
    return {key: value for key, value in manifest.items() if key not in _NOT_A_CHANGE}


def pending(folder: Path, saved: Dict[str, Any], validate_steps=None) -> Optional[Dict[str, Any]]:
    """The copy of a project that is not open, compared with its ``saved`` manifest: ``manifest`` (``None``, and
    ``error``, when it cannot be read), ``saved_at`` and ``outdated`` (the project was saved afterwards somewhere
    else). ``None``: there is nothing to recover."""
    if not _file(folder).is_file():
        return None
    try:
        document = _read(folder, validate_steps)
    except ProjectError as exc:
        return {"manifest": None, "error": exc, "saved_at": None, "outdated": False}
    if _content(document["manifest"]) == _content(saved):
        return None  # it was saved, and the app ended before deleting the copy
    saved_at = document.get("saved_at")
    return {"manifest": document["manifest"], "error": None, "outdated": document.get("base") != fingerprint(folder),
            "saved_at": saved_at if isinstance(saved_at, str) else None}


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
    return folder.name.startswith(SESSION_PREFIX) and folder.resolve().parent == sessions_dir().resolve()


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
