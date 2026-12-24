"""Long requests as tasks (GUI-100-002): importing, loading other rows, reading a source again, saving a Parquet copy,
processing every row, exporting and writing code with every row.

A request that asks for it (``X-Databroom-Task: 1``) gets its answer as before when the work ends within
``QUICK_SECONDS``; otherwise it gets a task at once, and the interface asks about it until it ends. No request waits
longer than a browser lets it (Firefox gives up after 5 minutes), and the status bar lists what is running, with Cancel.

Cancelling is honest about what it can stop: the user's functions and an opened pickle are killed at once (they run in
other processes), and the steps stop before the next one; a file being read or written, or one step, runs to its end.
The task then ends as ``cancelled`` and has changed nothing. A task whose work ended before it could stop keeps its
result (``done``).
"""

import contextvars
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

from fastapi import HTTPException

from databroom_gui.projects.errors import ProjectError
from databroom_gui.services.core_adapter import CANCELLED
from databroom_gui.services.function_runner import Cancellation, functions, time_limit

log = logging.getLogger(__name__)

TASK_HEADER = "x-databroom-task"
QUICK_SECONDS = 2.0      # work that ends this soon is answered as a plain request
KEEP_SECONDS = 600       # a finished task is kept this long for who asks about it
MAX_FINISHED = 50        # and no more than this many
KINDS = ("import", "sample", "read", "parquet", "process", "export", "code", "notebook", "workflow", "snapshot",
         "publish", "refresh")
RUNNING, CANCELLING, DONE, FAILED, STOPPED = "running", "cancelling", "done", "failed", "cancelled"
_STOP_CODES = (CANCELLED, "function_cancelled")  # what work given up ends with


@dataclass
class Task:
    id: str
    kind: str
    name: str
    dataset_id: Optional[str]
    key: Optional[str] = None  # a new task with the same one takes the place of this one
    started: float = field(default_factory=time.time)
    status: str = RUNNING
    finished: Optional[float] = None
    result: Any = None
    error: Optional[Tuple[int, Any]] = None  # (HTTP status, ``detail`` of the error answer)
    cancellation: Cancellation = field(default_factory=Cancellation)
    ended: threading.Event = field(default_factory=threading.Event)

    def summary(self) -> Dict[str, Any]:
        end = self.finished if self.finished is not None else time.time()
        return {"id": self.id, "kind": self.kind, "name": self.name, "dataset_id": self.dataset_id,
                "status": self.status, "elapsed": round(end - self.started, 1)}

    def outcome(self) -> Dict[str, Any]:
        """The summary and, once it ended, its ``result`` or its ``error`` ``{status, detail}``."""
        data = self.summary()
        if self.status == DONE:
            data["result"] = self.result
        elif self.status in (FAILED, STOPPED) and self.error is not None:
            data["error"] = {"status": self.error[0], "detail": self.error[1]}
        return data


def _failure(exc: BaseException) -> Tuple[int, Any]:
    """The answer the plain request would have given for ``exc``."""
    if isinstance(exc, ProjectError):
        return exc.status_code, exc.to_dict()
    if isinstance(exc, HTTPException):
        return exc.status_code, exc.detail
    log.exception("Task failed")
    return 500, {"code": "task_failed", "message": f"{type(exc).__name__}: {exc}", "path": None}


class TaskManager:
    """The tasks of this app session. Each one runs in its own thread with the context of the request that started
    it (the time limit of the user's functions)."""

    def __init__(self) -> None:
        self._tasks: Dict[str, Task] = {}
        self._lock = threading.Lock()

    def start(self, kind: str, name: str, dataset_id: Optional[str], work: Callable[[], Any],
              key: Optional[str] = None) -> Task:
        """``key``: what the task gives the current value of (a preview): the running ones with it are given up."""
        task = Task(id=f"tk_{uuid.uuid4().hex[:12]}", kind=kind, name=name, dataset_id=dataset_id, key=key)
        context = contextvars.copy_context()

        def run() -> None:
            with time_limit(None, task.cancellation):  # what the work runs can see that it was given up
                try:
                    result, error = work(), None
                except Exception as exc:  # noqa: BLE001 - every error becomes the answer of the task
                    result, error = None, _failure(exc)
            with self._lock:
                task.finished = time.time()
                code = error[1].get("code") if error and isinstance(error[1], dict) else None
                if error is None:
                    task.status, task.result = DONE, result
                elif task.cancellation.given_up and code in _STOP_CODES:
                    task.status, task.error = STOPPED, (409, {"code": CANCELLED, "message": "The task was cancelled",
                                                              "path": None})
                else:
                    task.status, task.error = FAILED, error
            task.ended.set()

        with self._lock:
            self._forget_old()
            replaced = [other for other in self._tasks.values() if key is not None and other.key == key
                        and other.status == RUNNING]
            for other in replaced:
                other.status = CANCELLING
            self._tasks[task.id] = task
        for other in replaced:
            functions.give_up(other.cancellation)
        threading.Thread(target=context.run, args=(run,), name=f"databroom-{task.id}", daemon=True).start()
        return task

    def get(self, task_id: str) -> Task:
        with self._lock:
            task = self._tasks.get(task_id)
        if task is None:
            raise ProjectError("task_not_found", "This task does not exist (it may have ended long ago)",
                               status_code=404)
        return task

    def forget(self, task: Task) -> None:
        """Drop a task whose answer was already given."""
        with self._lock:
            self._tasks.pop(task.id, None)

    def list(self) -> List[Dict[str, Any]]:
        """Running tasks and the ones that ended lately, the oldest first."""
        with self._lock:
            self._forget_old()
            return [task.summary() for task in self._tasks.values()]

    def cancel(self, task_id: str) -> Dict[str, Any]:
        """Give a task up: it stops as soon as it can (see the module) and ends as ``cancelled``."""
        task = self.get(task_id)
        with self._lock:
            if task.status == RUNNING:
                task.status = CANCELLING
        functions.give_up(task.cancellation)  # its functions and pickle are killed, the steps stop
        return task.summary()

    def shutdown(self) -> None:
        """The app stops: what is running stops too (nothing waits for it)."""
        with self._lock:
            running = [task for task in self._tasks.values() if task.status in (RUNNING, CANCELLING)]
        for task in running:
            functions.give_up(task.cancellation)

    def _forget_old(self) -> None:
        now = time.time()
        ended = [task for task in self._tasks.values() if task.finished is not None]
        for task in ended:
            if now - task.finished > KEEP_SECONDS:
                self._tasks.pop(task.id, None)
        ended = [task for task in self._tasks.values() if task.finished is not None]
        for task in ended[:max(len(ended) - MAX_FINISHED, 0)]:
            self._tasks.pop(task.id, None)
