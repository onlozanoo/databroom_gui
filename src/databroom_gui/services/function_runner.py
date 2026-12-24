"""Run the users' Python functions, always in another process (user decision 2026-12-18). Pickle files can run code
when they are read, so they are opened here too.

Every run has a clean process. Loading pandas and polars takes about a second, so one more process is kept ready
while functions are being used. A run has a time limit and can be cancelled: the process and all it started are
killed. This is not a jail: a function can do anything the user can do, so :mod:`databroom_gui.services.core_adapter`
only sends code the user wrote or confirmed."""

import codecs
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from databroom_gui.services import table_transfer
from databroom_gui.services.function_worker import ANSWER, CONVERTED, REQUEST, RESULT
from databroom_gui.services.processes import kill_tree, spawn

WORKER = Path(__file__).with_name("function_worker.py")
DEFAULT_LIMIT = 600    # seconds, when the request does not say (a preference of the GUI)
PREVIEW_LIMIT = 30     # seconds of a preview or a try
OUTPUT_CHARS = 20_000  # last part of what a function prints that is kept
SPARE_IDLE = 600       # seconds a waiting process is kept without any use
REAP_WAIT = 10         # seconds a closed process has to end (one that waits ends at once) before it is killed


class Cancellation:
    """Lets who asked for some runs give them up together (:meth:`FunctionRunner.give_up`), also the ones that have not
    started yet. ``within``: the one these runs are part of, which gives them up too."""

    def __init__(self, within: Optional["Cancellation"] = None) -> None:
        self._given_up = False
        self._within = within

    @property
    def given_up(self) -> bool:
        return self._given_up or (self._within is not None and self._within.given_up)

    @given_up.setter
    def given_up(self, value: bool) -> None:
        self._given_up = value


_limit: ContextVar[Optional[int]] = ContextVar("databroom_function_limit", default=None)
_cancellation: ContextVar[Optional[Cancellation]] = ContextVar("databroom_function_cancellation", default=None)


@contextmanager
def time_limit(seconds: Optional[int], cancellation: Optional[Cancellation] = None):
    """Functions of this block stop after ``seconds`` (or after the limit of an outer block, when it is shorter), or
    when ``cancellation`` is given up."""
    current = _limit.get()
    chosen = [value for value in (current, seconds) if value]
    token = _limit.set(min(chosen) if chosen else None)
    owner = _cancellation.set(cancellation or _cancellation.get())
    try:
        yield
    finally:
        _cancellation.reset(owner)
        _limit.reset(token)


def cancellable() -> bool:
    """Whether who asked for the work of this block can give it up: a task, or a request the interface may abandon."""
    return _cancellation.get() is not None


def cancelled() -> bool:
    """Whether who asked for the work of this block gave it up. What runs many steps stops before the next one."""
    cancellation = _cancellation.get()
    return cancellation is not None and cancellation.given_up


def current() -> Optional[Cancellation]:
    """The cancellation of who asked for the work of this block, if it can be given up."""
    return _cancellation.get()


class FunctionFailed(Exception):
    """The function ended with an error. ``line`` is the line of its text, ``details`` the traceback."""

    def __init__(self, message: str, line: Optional[int] = None, details: str = "", output: str = ""):
        super().__init__(message)
        self.message, self.line, self.details, self.output = message, line, details, output


class FunctionStopped(Exception):
    """The run was cancelled (``function_cancelled``) or took too long (``function_timed_out``)."""

    def __init__(self, code: str, name: str, seconds: int, output: str = ""):
        super().__init__(f"'{name}' was cancelled" if code == "function_cancelled"
                         else f"'{name}' was stopped: it took longer than {seconds} s")
        self.code, self.name, self.seconds, self.output = code, name, seconds, output


@dataclass
class Result:
    table: Any
    output: str = ""  # what the function printed


class _Worker:
    """A process that waits for one function to run."""

    def __init__(self) -> None:
        self.process = spawn([sys.executable, "-u", str(WORKER)], tempfile.gettempdir(), stdin=subprocess.PIPE)
        self._text = ""
        self._reader = threading.Thread(target=self._read, daemon=True, name="function-output")
        self._reader.start()

    def _read(self) -> None:
        decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        try:
            while True:
                data = self.process.stdout.read1(8192)
                if not data:
                    break
                self._text = (self._text + decoder.decode(data))[-OUTPUT_CHARS:]
        except (OSError, ValueError):
            pass

    def send(self, folder: Path) -> None:
        try:
            self.process.stdin.write(json.dumps(str(folder)).encode("ascii") + b"\n")
            self.process.stdin.flush()
        except OSError:
            pass  # it ended: its exit code says it

    def output(self) -> str:
        self._reader.join(timeout=2)  # a process the function left behind may keep the output open
        return self._text.replace("\r\n", "\n")

    def close(self) -> None:
        """Free what it holds; a process that still waits ends by itself (a thread waits for it)."""
        try:
            self.process.stdin.close()
        except OSError:
            pass
        threading.Thread(target=self._reap, daemon=True, name="function-reap").start()

    def _reap(self) -> None:
        """Wait for the process to end, killing it when it does not, and close its output once it is read."""
        try:
            self.process.wait(timeout=REAP_WAIT)
        except subprocess.TimeoutExpired:
            kill_tree(self.process)
            self.process.wait()
        self._reader.join(timeout=REAP_WAIT)
        if not self._reader.is_alive():  # a process the function left behind may still hold the output
            self.process.stdout.close()


class _RunFolder(tempfile.TemporaryDirectory):
    """The folder of a run, deleted at its end."""

    def __enter__(self) -> Path:
        return Path(super().__enter__())


class _Run:
    def __init__(self, name: str, worker: _Worker, limit: int, kind: str):
        self.id = f"fn_{uuid.uuid4().hex[:12]}"
        self.name, self.worker, self.limit, self.kind = name, worker, limit, kind
        self.started = time.monotonic()
        self.cancelled = False
        self.cancellation = _cancellation.get()

    def info(self) -> Dict[str, Any]:
        return {"id": self.id, "name": self.name, "kind": self.kind, "limit": self.limit,
                "elapsed": round(time.monotonic() - self.started, 1)}


class FunctionRunner:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runs: Dict[str, _Run] = {}
        self._spare: Optional[_Worker] = None
        self._used = 0.0
        self._timer: Optional[threading.Timer] = None
        self._closing = False
        self.working_folder: Optional[Path] = None  # where relative paths of a function start: the project

    # -- the process kept ready ------------------------------------------------------------------
    def warm(self) -> None:
        """Have a process ready: a function is about to be used."""
        with self._lock:
            self._used = time.monotonic()
            if not self._closing:
                self._prepare()

    def _prepare(self) -> None:
        if self._spare is None or self._spare.process.poll() is not None:
            self._spare = _Worker()
        if self._timer is None:
            self._timer = threading.Timer(SPARE_IDLE, self._release_idle)
            self._timer.daemon = True
            self._timer.start()

    def _release_idle(self) -> None:
        with self._lock:
            self._timer = None
            if self._spare is None:
                return
            if time.monotonic() - self._used >= SPARE_IDLE - 1:
                self._spare.close()
                self._spare = None
            elif not self._closing:
                self._prepare()

    # -- running ---------------------------------------------------------------------------------
    def _begin(self, name: str, limit: int, kind: str) -> _Run:
        given_up = _cancellation.get()
        with self._lock:
            if self._closing or (given_up is not None and given_up.given_up):
                raise FunctionStopped("function_cancelled", name, limit)
            self._used = time.monotonic()
            ready, self._spare = self._spare, None
            worker = ready if ready is not None and ready.process.poll() is None else _Worker()
            run = _Run(name, worker, limit, kind)
            self._runs[run.id] = run
            self._prepare()
        return run

    def run(self, table: Any, source: str, params: Dict[str, Any], name: str) -> Result:
        """Run a function on ``table`` (never changed). The caller checked that its code can run."""
        with self._folder() as folder:
            try:
                table_transfer.write(table, folder)
            except (OSError, table_transfer.TransferError) as exc:
                raise FunctionFailed(f"the data could not be sent to the function: {exc}") from exc
            request = {"name": name, "source": source, "params": params,
                       "cwd": str(self.working_folder) if self.working_folder else None}
            _, output = self._perform(folder, request, name, "function")
            try:
                return Result(table_transfer.read(folder / RESULT, own=False), output)
            except table_transfer.TransferError as exc:
                raise FunctionFailed(str(exc), output=output) from exc
            except Exception as exc:  # a file that is not what it should be
                raise FunctionFailed(f"the result could not be read: {exc}", output=output) from exc

    def convert_pickle(self, path: Path, target: Path) -> List[str]:
        """Write the table of a pickle file as the Parquet file ``target`` and return the columns that became text
        (Parquet cannot hold their values together). The caller checked that the user trusts the file."""
        with self._folder() as folder:
            answer, output = self._perform(folder, {"pickle": str(path)}, path.name, "pickle")
            try:
                shutil.move(str(folder / RESULT / CONVERTED), str(target))
            except OSError as exc:
                raise FunctionFailed(f"the converted file could not be kept: {exc}", output=output) from exc
            return answer["as_text"]

    @staticmethod
    def _folder():
        return _RunFolder(prefix="databroom-run-", ignore_cleanup_errors=True)

    def _perform(self, folder: Path, request: Dict[str, Any], name: str, kind: str) -> Tuple[Dict[str, Any], str]:
        """``(answer, output)`` of a process that did the request."""
        limit = _limit.get() or DEFAULT_LIMIT
        (folder / REQUEST).write_text(json.dumps(request), encoding="utf-8")
        run = self._begin(name, limit, kind)
        process = run.worker.process
        try:
            run.worker.send(folder)
            try:
                code = process.wait(timeout=limit)
            except subprocess.TimeoutExpired:
                kill_tree(process)
                process.wait()
                raise FunctionStopped("function_cancelled" if run.cancelled else "function_timed_out", name, limit,
                                      run.worker.output()) from None
            output = run.worker.output()
            if run.cancelled:
                raise FunctionStopped("function_cancelled", name, limit, output)
        finally:
            run.worker.close()
            with self._lock:
                self._runs.pop(run.id, None)
                self._used = time.monotonic()
        try:
            answer = json.loads((folder / ANSWER).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            what = "reading the file" if kind == "pickle" else "the function"
            raise FunctionFailed(f"{what} closed its process (exit code {code})", output=output) from None
        if not answer.get("ok"):
            raise FunctionFailed(answer["message"], answer.get("line"), answer.get("details") or "", output)
        return answer, output

    # -- follow and stop (never wait for a run) ----------------------------------------------------
    def active(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [run.info() for run in self._runs.values()]

    def cancel(self, run_id: Optional[str] = None) -> None:
        """Stop a run, or all of them. It returns at once; who asked for the run gets ``function_cancelled``."""
        with self._lock:
            self._stop([run for run in self._runs.values() if run_id in (None, run.id)])

    def give_up(self, cancellation: Cancellation) -> None:
        """Stop the runs of ``cancellation`` and let no other one start."""
        with self._lock:
            cancellation.given_up = True
            self._stop([run for run in self._runs.values() if run.cancellation is not None
                        and run.cancellation.given_up])

    @staticmethod
    def _stop(runs: List[_Run]) -> None:
        for run in runs:
            run.cancelled = True
            threading.Thread(target=kill_tree, args=(run.worker.process,), daemon=True).start()

    def start(self) -> None:
        self._closing = False

    def shutdown(self) -> None:
        """The app is closing: nothing else runs."""
        with self._lock:
            self._closing = True
            spare, self._spare = self._spare, None
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
        if spare is not None:
            spare.close()
        self.cancel()


functions = FunctionRunner()  # one app per process
