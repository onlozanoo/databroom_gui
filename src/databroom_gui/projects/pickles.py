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
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.function_runner import Cancellation, time_limit


class OpenedPickle:
    """The table of the last pickle file opened, as a temporary Parquet file. The preview, the row count and the
    import of the same file share it: whoever asks first opens the pickle and the others wait, also for its error (the
    user who cancels it does not want the next one to open it again)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._current: Optional[Tuple[tuple, Path, List[str]]] = None  # (file and its version, table, text columns)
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
                table = Path(tempfile.mkdtemp(prefix="databroom-pickle-")) / f"{file.stem}.parquet"
                try:
                    with time_limit(None, cancellation):
                        as_text = core_adapter.convert_pickle(str(file), str(table))
                except CoreOperationError as exc:
                    shutil.rmtree(table.parent, ignore_errors=True)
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
            shutil.rmtree(current[1].parent, ignore_errors=True)
