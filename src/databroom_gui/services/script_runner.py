"""Run project scripts as programs of their own (GUI-040-005, user decision 2026-12-18).

The server never runs user code itself (no ``exec``): a script runs in a child process, the GUI's Python for
``.py`` and ``Rscript`` for ``.R``, in the project folder, with a time limit. Cancelling kills the whole
process tree. The output (stdout and stderr, in order) goes to a log file and to a bounded in-memory tail
the GUI polls. Runs belong to the app session: closing the app kills the ones still running.
"""

import codecs
import glob
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.projects.errors import ProjectError

DEFAULT_TIMEOUT = 600          # seconds (a preference of the GUI)
MAX_TIMEOUT = 24 * 3600
TAIL_CHARS = 100_000           # output kept in memory per run (the log file has all of it)
MAX_ACTIVE = 4                 # runs at the same time
KEEP_FINISHED = 20             # finished runs listed

RUNNING = "running"
FINISHED = ("succeeded", "failed", "cancelled", "timed_out")


def rscript() -> Optional[str]:
    """``Rscript`` of this computer: ``DATABROOM_RSCRIPT``, the PATH, or (Windows) the newest R installed."""
    found = os.environ.get("DATABROOM_RSCRIPT") or shutil.which("Rscript")
    if not found and sys.platform == "win32":
        root = os.environ.get("ProgramFiles") or r"C:\Program Files"
        installed = sorted(glob.glob(os.path.join(root, "R", "R-*", "bin", "Rscript.exe")), reverse=True)
        found = installed[0] if installed else None
    return found


def runnable(extension: str) -> bool:
    """Whether scripts with this extension can run here (``.py`` always, ``.R`` with Rscript)."""
    extension = extension.lower()
    return extension == ".py" or (extension == ".r" and rscript() is not None)


def command_for(path: Path) -> List[str]:
    extension = path.suffix.lower()
    if extension == ".py":
        return [sys.executable, "-u", str(path)]  # -u: output reaches the console as it is printed
    if extension == ".r":
        found = rscript()
        if not found:
            raise ProjectError("rscript_missing", "Rscript was not found on this computer", str(path), 409)
        return [found, str(path)]
    raise ProjectError("not_runnable", f"{path.suffix} scripts cannot be run from the app", str(path))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _kill_tree(process: subprocess.Popen) -> None:
    """Kill the process and everything it started."""
    if process.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)  # the run is its own process group (start_new_session)
        except (ProcessLookupError, PermissionError):
            pass
    try:
        process.kill()
    except OSError:
        pass


class Run:
    """One execution of a script: its process, its status and the last part of its output."""

    def __init__(self, script_id: str, path: Path, log: Path, timeout: int):
        self.id = log.stem
        self.script_id = script_id
        self.path = path
        self.log = log
        self.timeout = timeout
        self.status = RUNNING
        self.exit_code: Optional[int] = None
        self.started_at = _now()
        self.ended_at: Optional[str] = None
        self._started = time.monotonic()
        self._ended: Optional[float] = None
        self._chunks: List[str] = []
        self._size = 0
        self.truncated = False
        self.cancel_requested = False
        self.process: Optional[subprocess.Popen] = None
        self.lock = threading.Lock()

    def append(self, text: str) -> None:
        with self.lock:
            self._chunks.append(text)
            self._size += len(text)
            if self._size > TAIL_CHARS:
                joined = "".join(self._chunks)
                cut = len(joined) - TAIL_CHARS
                newline = joined.find("\n", cut)  # start the tail on a whole line when possible
                cut = newline + 1 if 0 <= newline < cut + 200 else cut
                self._chunks = [joined[cut:]]
                self._size = len(self._chunks[0])
                self.truncated = True

    def finish(self, status: str, exit_code: Optional[int]) -> None:
        with self.lock:
            self.status = status
            self.exit_code = exit_code
            self.ended_at = _now()
            self._ended = time.monotonic()

    def info(self, output: bool = False) -> Dict[str, Any]:
        with self.lock:
            end = self._ended if self._ended is not None else time.monotonic()
            data = {
                "id": self.id, "script_id": self.script_id, "name": self.path.name, "path": str(self.path),
                "log": str(self.log), "status": self.status, "exit_code": self.exit_code,
                "started_at": self.started_at, "ended_at": self.ended_at, "timeout": self.timeout,
                "elapsed": round(end - self._started, 1),
            }
            if output:
                data["output"] = "".join(self._chunks)
                data["truncated"] = self.truncated
            return data


class ScriptRunner:
    """The runs of the app session."""

    def __init__(self):
        self._runs: Dict[str, Run] = {}
        self._lock = threading.Lock()

    def start(self, script_id: str, path: Path, cwd: Path, log_dir: Path,
              timeout: int = DEFAULT_TIMEOUT) -> Dict[str, Any]:
        """Start ``path`` in a child process in ``cwd``; its output goes to ``log_dir/<run id>.log``."""
        command = command_for(path)
        timeout = max(1, min(int(timeout), MAX_TIMEOUT))
        with self._lock:
            active = [run for run in self._runs.values() if run.status == RUNNING]
            if any(run.script_id == script_id for run in active):
                raise ProjectError("already_running", "The script is already running", str(path), 409)
            if len(active) >= MAX_ACTIVE:
                raise ProjectError("too_many_runs", f"{MAX_ACTIVE} scripts are already running", status_code=409)
            try:
                log_dir.mkdir(parents=True, exist_ok=True)
                log = log_dir / f"run_{uuid.uuid4().hex[:12]}.log"
                handle = open(log, "w", encoding="utf-8", newline="")
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot write the run log: {exc}", str(log_dir)) from exc
            run = Run(script_id, path, log, timeout)
            env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"}
            options: Dict[str, Any] = {}
            if sys.platform == "win32":
                options["creationflags"] = subprocess.CREATE_NO_WINDOW
            else:
                options["start_new_session"] = True
            try:
                run.process = subprocess.Popen(command, cwd=str(cwd), stdin=subprocess.DEVNULL,
                                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, **options)
            except OSError as exc:
                handle.close()
                raise ProjectError("start_failed", f"Cannot start the script: {exc}", str(path), 422) from exc
            self._runs[run.id] = run
            self._forget_old()
        reader = threading.Thread(target=self._read, args=(run, handle), daemon=True, name=f"{run.id}-output")
        reader.start()
        threading.Thread(target=self._watch, args=(run, reader), daemon=True, name=f"{run.id}-watch").start()
        return run.info(output=True)

    @staticmethod
    def _read(run: Run, handle) -> None:
        """Copy the output to the log file and the tail as it arrives (partial lines included)."""
        decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        stream = run.process.stdout
        try:
            while True:
                data = stream.read1(8192) if hasattr(stream, "read1") else stream.read(8192)
                if not data:
                    break
                text = decoder.decode(data)
                if text:
                    handle.write(text)
                    handle.flush()
                    run.append(text)
            rest = decoder.decode(b"", final=True)
            if rest:
                handle.write(rest)
                run.append(rest)
        except (OSError, ValueError):
            pass
        finally:
            handle.close()

    @staticmethod
    def _watch(run: Run, reader: threading.Thread) -> None:
        """Wait for the end (or the time limit) and record how the run ended."""
        process = run.process
        try:
            code = process.wait(timeout=run.timeout)
            timed_out = False
        except subprocess.TimeoutExpired:
            _kill_tree(process)
            code = process.wait()
            timed_out = True
        reader.join(timeout=5)  # a process the script left behind may keep the output open
        if timed_out:
            run.append(f"\n[databroom] Stopped: the run took longer than {run.timeout} s.\n")
            run.finish("timed_out", code)
        elif run.cancel_requested:
            run.append("\n[databroom] Cancelled.\n")
            run.finish("cancelled", code)
        else:
            run.finish("succeeded" if code == 0 else "failed", code)

    def _forget_old(self) -> None:
        finished = [run for run in self._runs.values() if run.status in FINISHED]
        for run in finished[:-KEEP_FINISHED] if len(finished) > KEEP_FINISHED else []:
            del self._runs[run.id]

    def _get(self, run_id: str) -> Run:
        run = self._runs.get(run_id)
        if run is None:
            raise ProjectError("run_not_found", "The run does not exist", status_code=404)
        return run

    def get(self, run_id: str) -> Dict[str, Any]:
        return self._get(run_id).info(output=True)

    def list(self) -> List[Dict[str, Any]]:
        """Runs of the app session, the newest first (without their output)."""
        with self._lock:
            runs = list(self._runs.values())
        return [run.info() for run in reversed(runs)]

    def cancel(self, run_id: str) -> Dict[str, Any]:
        """Kill a running script and everything it started (nothing happens to a finished run)."""
        run = self._get(run_id)
        if run.status == RUNNING and run.process is not None:
            run.cancel_requested = True
            _kill_tree(run.process)
        return run.info(output=True)

    def shutdown(self) -> None:
        """Kill the runs still running (the app is closing)."""
        with self._lock:
            runs = [run for run in self._runs.values() if run.status == RUNNING]
        for run in runs:
            run.cancel_requested = True
            if run.process is not None:
                _kill_tree(run.process)
