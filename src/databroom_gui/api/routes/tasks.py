"""Long requests as tasks (GUI-100-002, see services/tasks.py): follow them and cancel them."""

from typing import Any, Callable, Dict, List, Optional

from fastapi import APIRouter, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from databroom_gui.services import tasks as task_service
from databroom_gui.services.tasks import TaskManager

router = APIRouter()


def _tasks(request: Request) -> TaskManager:
    return request.app.state.tasks


def dataset_name(request: Request, dataset_id: str) -> str:
    """The name the status bar shows for a task on a dataset (its id when the dataset is not known)."""
    manifest = request.app.state.session.manifest or {}
    return next((item.get("name") or dataset_id for item in manifest.get("datasets", [])
                 if item.get("id") == dataset_id), dataset_id)


def as_task(request: Request, kind: str, name: str, dataset_id: Optional[str], work: Callable[[], Any],
            key: Optional[str] = None) -> Any:
    """Run ``work`` as a task when the interface asks for one (``X-Databroom-Task: 1``), otherwise as before. A task
    that ends within ``QUICK_SECONDS`` is answered like the plain request; a longer one answers 202 ``{"task"}``.
    ``key``: the running tasks with the same one are cancelled."""
    if request.headers.get(task_service.TASK_HEADER) != "1":
        return work()
    manager = _tasks(request)
    task = manager.start(kind, name, dataset_id, work, key)
    if not task.ended.wait(task_service.QUICK_SECONDS):
        return JSONResponse({"task": task.summary()}, status_code=202)
    manager.forget(task)
    if task.status == task_service.DONE:
        return JSONResponse(jsonable_encoder(task.result))
    status, detail = task.error
    return JSONResponse({"detail": detail}, status_code=status)


@router.get("/tasks")
def tasks(request: Request) -> List[Dict[str, Any]]:
    """Running tasks and the ones that ended lately ``{id, kind, name, dataset_id, status, elapsed}``; ``status``:
    running, cancelling, done, failed or cancelled."""
    return _tasks(request).list()


@router.get("/tasks/{task_id}")
def task(task_id: str, request: Request) -> Dict[str, Any]:
    """A task, with its ``result`` (what the plain request answers) once done, or its ``error`` ``{status,
    detail}`` once failed or cancelled."""
    return _tasks(request).get(task_id).outcome()


@router.post("/tasks/{task_id}/cancel")
def cancel(task_id: str, request: Request) -> Dict[str, Any]:
    """Cancel a task: it stops as soon as it can and then ends as ``cancelled``, having changed nothing."""
    return _tasks(request).cancel(task_id)
