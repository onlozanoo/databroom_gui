"""Long requests as tasks (GUI-100-002): the request answers at once, the interface asks about the task until it ends,
and Cancel leaves everything as it was."""

import threading
import time
from pathlib import Path

import pandas as pd
import pytest
from databroom.core import execution

from databroom_gui.services import core_adapter, function_runner
from databroom_gui.services import tasks as task_service
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.tasks import TaskManager

TASK = {"X-Databroom-Task": "1"}
ROWS = 3000
SAMPLE = 1000


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    """Work that is held answers as a task at once."""
    monkeypatch.setattr(task_service, "QUICK_SECONDS", 0.2)


@pytest.fixture
def source(tmp_path):
    path = tmp_path / "big.csv"
    pd.DataFrame({"Order": range(ROWS), "Amount": [(i * 37) % 101 for i in range(ROWS)]}).to_csv(path, index=False,
                                                                                                  sep=";")
    return path


class Gate:
    """Holds the first call of ``module.name`` until released (and can make it fail then); counts the calls."""

    def __init__(self, monkeypatch, module, name, fail=None):
        self.entered, self.release, self.calls = threading.Event(), threading.Event(), 0
        original = getattr(module, name)

        def held(*args, **kwargs):
            self.calls += 1
            if self.calls == 1:
                self.entered.set()
                assert self.release.wait(30)
                if fail is not None:
                    raise fail
            return original(*args, **kwargs)

        monkeypatch.setattr(module, name, held)


@pytest.fixture
def gate(monkeypatch):
    made = []

    def make(module, name, fail=None):
        made.append(Gate(monkeypatch, module, name, fail))
        return made[-1]

    yield make
    for item in made:  # never leave a task thread waiting
        item.release.set()


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def new_project(api, tmp_path):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))["path"])


def import_file(api, path, rows=None):
    sample = {} if rows is None else {"sample": {"rows": rows, "take": "first"}}
    state = ok(api.post("/api/datasets/import", json={"path": str(path), "sep": ";", **sample}))
    return state["manifest"]["ui"]["active_dataset"]


def step(api, dataset_id, function, **kwargs):
    return ok(api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs}))


def started(response):
    task = ok(response, 202)["task"]
    assert task["status"] == "running"
    return task


def wait(api, task_id):
    for _ in range(600):
        task = ok(api.get(f"/api/tasks/{task_id}"))
        if task["status"] in ("done", "failed", "cancelled"):
            return task
        time.sleep(0.05)
    raise AssertionError("the task did not end")


def cancel(api, task, held):
    assert held.entered.wait(10)
    assert ok(api.post(f"/api/tasks/{task['id']}/cancel"))["status"] == "cancelling"
    held.release.set()
    end = wait(api, task["id"])
    assert end["status"] == "cancelled"
    assert end["error"]["status"] == 409 and end["error"]["detail"]["code"] == "task_cancelled"
    return end


def test_quick_work_answers_like_a_plain_request(api, tmp_path, source):
    new_project(api, tmp_path)
    plain = ok(api.post("/api/datasets/import", json={"path": str(source), "sep": ";"}))
    tasked = ok(api.post("/api/datasets/import", json={"path": str(source), "sep": ";", "name": "again"},
                         headers=TASK))
    assert [d["name"] for d in tasked["manifest"]["datasets"]] == ["big", "again"]
    assert set(tasked) == set(plain)
    missing = {"path": str(tmp_path / "missing.csv")}
    without, with_task = (api.post("/api/datasets/import", json=missing, headers=headers) for headers in ({}, TASK))
    assert without.status_code == with_task.status_code == 404
    assert without.json() == with_task.json()
    assert ok(api.get("/api/tasks")) == []  # a task answered as a request is not listed


def test_a_long_import_is_a_task_the_interface_follows(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    held = gate(core_adapter, "load")
    task = started(api.post("/api/datasets/import", json={"path": str(source), "sep": ";"}, headers=TASK))
    assert (task["kind"], task["name"], task["dataset_id"]) == ("import", "big.csv", None)
    assert [item["id"] for item in ok(api.get("/api/tasks"))] == [task["id"]]
    assert "result" not in ok(api.get(f"/api/tasks/{task['id']}"))
    held.release.set()
    end = wait(api, task["id"])
    assert end["status"] == "done" and "error" not in end
    assert [d["name"] for d in end["result"]["manifest"]["datasets"]] == ["big"]
    assert [d["name"] for d in ok(api.get("/api/project"))["manifest"]["datasets"]] == ["big"]
    assert ok(api.get("/api/tasks"))[0]["status"] == "done"  # listed a while after it ended


def test_a_cancelled_import_adds_and_copies_nothing(api, tmp_path, source, gate):
    project = new_project(api, tmp_path)
    held = gate(core_adapter, "load")
    task = started(api.post("/api/datasets/import", json={"path": str(source), "sep": ";", "copy": True},
                            headers=TASK))
    cancel(api, task, held)
    state = ok(api.get("/api/project"))
    assert state["manifest"]["datasets"] == [] and state["manifest"]["sources"] == {} and not state["dirty"]
    assert not any((project / "datasets").iterdir())


def test_a_cancelled_task_stops_between_steps_and_changes_nothing(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    dataset_id = import_file(api, source, rows=SAMPLE)
    step(api, dataset_id, "filter_rows", where="Amount > 20")
    step(api, dataset_id, "sort_rows", by=["Amount"])
    before = ok(api.get("/api/project"))
    held = gate(execution, "run_steps")
    task = started(api.post(f"/api/datasets/{dataset_id}/process-all", headers=TASK))
    assert (task["kind"], task["name"], task["dataset_id"]) == ("process", "big", dataset_id)
    cancel(api, task, held)
    assert held.calls == 1  # the second step never ran
    after = ok(api.get("/api/project"))
    assert after["samples"][dataset_id]["full"] is None  # no result on every row
    assert after["issues"][dataset_id] is None  # and no failing step left behind
    assert after["manifest"] == before["manifest"]
    # without cancelling, the same request processes every row
    done = ok(api.post(f"/api/datasets/{dataset_id}/process-all", headers=TASK))
    assert done["samples"][dataset_id]["full"]["source_rows"] == ROWS


def test_cancelling_the_load_of_every_row_keeps_the_sample(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    dataset_id = import_file(api, source, rows=SAMPLE)
    step(api, dataset_id, "filter_rows", where="Amount > 20")
    before = ok(api.get("/api/project"))
    held = gate(core_adapter, "load")
    task = started(api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 0, "take": "first"}, headers=TASK))
    assert task["kind"] == "sample"
    cancel(api, task, held)
    after = ok(api.get("/api/project"))
    assert after["manifest"] == before["manifest"] and after["samples"] == before["samples"]
    preview = ok(api.get(f"/api/datasets/{dataset_id}/preview"))
    assert preview["total_rows"] <= SAMPLE  # still the sample (filtered)


def test_cancelling_other_read_options_keeps_the_old_ones(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    dataset_id = import_file(api, source)
    before = ok(api.get("/api/project"))
    held = gate(core_adapter, "load")
    task = started(api.put(f"/api/datasets/{dataset_id}/source", json={"sep": ",", "encoding": "latin-1"},
                           headers=TASK))
    assert task["kind"] == "read"
    cancel(api, task, held)
    after = ok(api.get("/api/project"))
    assert after["manifest"] == before["manifest"] and after["undo"] == before["undo"]


def test_a_cancelled_export_writes_nothing(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    dataset_id = import_file(api, source, rows=SAMPLE)
    out = tmp_path / "out"
    out.mkdir()
    held = gate(core_adapter, "load")
    task = started(api.post(f"/api/datasets/{dataset_id}/export",
                            json={"folder": str(out), "name": "all", "format": "csv"}, headers=TASK))
    assert task["kind"] == "export"
    cancel(api, task, held)
    assert list(out.iterdir()) == []


def test_code_with_every_row_is_a_task(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    dataset_id = import_file(api, source, rows=SAMPLE)
    step(api, dataset_id, "filter_rows", where="Amount > 20")
    plain = ok(api.get(f"/api/datasets/{dataset_id}/code?language=pandas"))
    step(api, dataset_id, "sort_rows", by=["Amount"])  # a new full run is needed
    held = gate(core_adapter, "load")
    task = started(api.get(f"/api/datasets/{dataset_id}/code?language=pandas", headers=TASK))
    assert task["kind"] == "code"
    held.release.set()
    end = wait(api, task["id"])
    assert end["status"] == "done" and set(end["result"]) == set(plain) and "sort_values" in end["result"]["code"]


def test_a_long_task_that_fails_gives_the_error_of_the_request(api, tmp_path, source, gate):
    new_project(api, tmp_path)
    held = gate(core_adapter, "load", fail=CoreOperationError("read_failed", "Cannot read it"))
    task = started(api.post("/api/datasets/import", json={"path": str(source), "sep": ";"}, headers=TASK))
    held.release.set()
    end = wait(api, task["id"])
    assert end["status"] == "failed" and "result" not in end
    assert end["error"]["status"] == 422
    assert end["error"]["detail"]["code"] == "read_failed" and end["error"]["detail"]["path"] == str(source)


def test_an_unknown_task(api):
    response = api.get("/api/tasks/tk_000000000000")
    assert response.status_code == 404 and response.json()["detail"]["code"] == "task_not_found"
    assert api.post("/api/tasks/tk_000000000000/cancel").status_code == 404


def test_a_task_runs_with_the_function_limit_of_its_request():
    manager = TaskManager()
    with function_runner.time_limit(7):
        task = manager.start("process", "x", None, lambda: (function_runner._limit.get(),
                                                             function_runner.cancellable()))
    assert task.ended.wait(10)
    assert task.result == (7, True)


def test_cancel_gives_up_the_functions_of_the_task(monkeypatch):
    given_up = []
    monkeypatch.setattr(task_service.functions, "give_up", lambda cancellation: given_up.append(cancellation))
    manager, release = TaskManager(), threading.Event()
    task = manager.start("process", "x", None, lambda: release.wait(10))
    try:
        assert manager.cancel(task.id)["status"] == "cancelling"
        assert given_up == [task.cancellation]
    finally:
        release.set()
    assert task.ended.wait(10)
    assert task.status == "done"  # it ended before it could stop: it keeps its result


def test_shutdown_stops_what_is_running():
    manager, release = TaskManager(), threading.Event()
    task = manager.start("export", "x", None, lambda: release.wait(10))
    try:
        manager.shutdown()
        assert task.cancellation.given_up
    finally:
        release.set()
    assert task.ended.wait(10)


def test_ended_tasks_are_forgotten_after_a_while(monkeypatch):
    manager = TaskManager()
    task = manager.start("export", "x", None, lambda: 1)
    assert task.ended.wait(10)
    assert [item["status"] for item in manager.list()] == ["done"]
    monkeypatch.setattr(task_service, "KEEP_SECONDS", 0)
    time.sleep(0.01)
    assert manager.list() == []
