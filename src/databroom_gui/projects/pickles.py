"""Pickle files. Reading one can run code, so the user says first that they trust the file, it is opened only once, in
another process, and the project keeps its table as a Parquet file (user decision 2026-12-20): opening the project
again never reads the pickle."""

import shutil
import tempfile
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Dict, Iterator, List, Optional, Set, Tuple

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
    user who cancels it does not want the next one to open it again). They read it through :meth:`reading`: a table
    dropped while one of them reads it is deleted when the last one ends."""

    def __init__(self) -> None:
        self._lock = threading.Lock()  # one opening at a time
        self._current: Optional[Tuple[tuple, Path, List[str]]] = None  # (file and its version, table, text columns)
        self._holds: Dict[Path, Hold] = {}  # the marks that this app uses the folders of the tables
        self._failed: Optional[Tuple[tuple, CoreOperationError]] = None  # the last time it was opened
        self._openings = 0  # times a file was opened
        self._uses = threading.Lock()  # who reads which table, and dropping them
        self._readers: Dict[Path, int] = {}  # folder of a table -> requests reading it now
        self._dropped: Set[Path] = set()  # folders dropped while read: deleted when the last reader ends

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
                hold = self._holds[table.parent] = _hold(table.parent)
                hold.take()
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

    @contextmanager
    def reading(self, file: Path, trusted: bool,
                cancellation: Optional[Cancellation] = None) -> Iterator[Tuple[Path, List[str]]]:
        """:meth:`table`, kept while the caller reads it: an import that ends first, or the project closing, does not
        delete it under a preview or a row count still reading it."""
        for _ in range(3):
            table, as_text = self.table(file, trusted, cancellation)
            with self._uses:
                if self._current is not None and self._current[1] == table:
                    folder = table.parent
                    self._readers[folder] = self._readers.get(folder, 0) + 1
                    break
            # dropped between opening it and reading it: it is opened again
        else:
            raise ProjectError("pickle_closed", "The pickle file was closed while it was read", str(file), 409)
        try:
            yield table, as_text
        finally:
            with self._uses:
                self._readers[folder] -= 1
                last = self._readers[folder] == 0
                if last:
                    del self._readers[folder]
                remove = last and folder in self._dropped
                if remove:
                    self._dropped.discard(folder)
            if remove:
                self._remove(folder)

    def drop(self) -> None:
        """Delete the temporary file: it was imported, or nobody needs it. If a request is reading it, the last
        one deletes it."""
        with self._uses:
            current, self._current = self._current, None
            if current is None:
                return
            folder = current[1].parent
            if self._readers.get(folder):
                self._dropped.add(folder)
                return
        self._remove(folder)

    def _remove(self, folder: Path) -> None:
        shutil.rmtree(folder, ignore_errors=True)
        hold = self._holds.pop(folder, None)
        if hold is not None:
            hold.release()
