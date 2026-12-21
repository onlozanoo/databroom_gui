"""Pickle files. Reading one can run code, so the user says first that they trust the file, it is opened only once, in
another process, and the project keeps its table as a Parquet file (user decision 2026-12-20): opening the project
again never reads the pickle."""

import shutil
import tempfile
import threading
from pathlib import Path
from typing import List, Optional, Tuple

from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.operations import project_error
from databroom_gui.projects.recovery import Hold
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.function_runner import Cancellation, time_limit

PREFIX = "databroom-pickle-"  # temporary folders of pickle tables


def _hold(folder: Path) -> Hold:
    """The mark that an app is using ``folder``, held while the folder exists (a lock file in the app's settings
    folder, like that of an open project)."""
    return Hold(folder)


def clean_leftovers(before: float) -> int:
    """Delete the temporary folders of pickle tables that an app which did not close left behind: only folders of
    this app (their name starts with :data:`PREFIX`), last changed before ``before`` (the start of this one), that no
    running app holds (another window may be using its own). Returns how many were deleted."""
    removed = 0
    for item in Path(tempfile.gettempdir()).glob(PREFIX + "*"):
        try:
            if item.is_symlink() or not item.is_dir() or item.stat().st_mtime >= before:
                continue
        except OSError:
            continue
        hold = _hold(item)
        try:
            if hold.take():
                shutil.rmtree(item)
                removed += 1
        except OSError:  # in use, or not ours to delete: it stays
            continue
        finally:
            hold.release()
    return removed


class OpenedPickle:
    """The table of the last pickle file opened, as a temporary Parquet file. The preview, the row count and the
    import of the same file share it: whoever asks first opens the pickle and the others wait, also for its error (the
    user who cancels it does not want the next one to open it again)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._current: Optional[Tuple[tuple, Path, List[str]]] = None  # (file and its version, table, text columns)
        self._hold: Optional[Hold] = None  # the mark that this app uses the folder of the table
        self._failed: Optional[Tuple[tuple, CoreOperationError]] = None  # the last time it was opened
        self._openings = 0  # times a file was opened

    def table(self, file: Path, trusted: bool, cancellation: Optional[Cancellation] = None) -> Tuple[Path, List[str]]:
        """``(Parquet file, columns that are text in it because Parquet cannot hold their values together)``."""
        if not trusted:
            raise ProjectError("untrusted_pickle", "Reading a pickle file can run code: confirm that you trust it",
                               str(file), 409)
        asked = self._openings
        with self._lock:
            stat = file.stat()
            version = (str(file), stat.st_mtime_ns, stat.st_size)
            if self._openings > asked and self._failed is not None and self._failed[0] == version:
                raise project_error(self._failed[1], str(file))
            current = self._current
            if current is None or current[0] != version or not current[1].is_file():
                self.drop()
                self._failed = None
                table = Path(tempfile.mkdtemp(prefix=PREFIX)) / f"{file.stem}.parquet"
                self._hold = _hold(table.parent)
                self._hold.take()
                try:
                    with time_limit(None, cancellation):
                        as_text = core_adapter.convert_pickle(str(file), str(table))
                except CoreOperationError as exc:
                    self._remove(table.parent)
                    if cancellation is None or not cancellation.given_up:  # it failed for everyone, not only for a
                        self._failed = (version, exc)                      # request that nobody waits for
                    raise project_error(exc, str(file)) from exc
                finally:
                    self._openings += 1
                current = self._current = (version, table, as_text)
            return current[1], current[2]

    def drop(self) -> None:
        """Delete the temporary file: it was imported, or nobody needs it."""
        current, self._current = self._current, None
        if current is not None:
            self._remove(current[1].parent)

    def _remove(self, folder: Path) -> None:
        shutil.rmtree(folder, ignore_errors=True)
        hold, self._hold = self._hold, None
        if hold is not None:
            hold.release()
