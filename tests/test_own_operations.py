"""GUI-042-003: operations written by the user. Their code runs only once this computer trusts its exact content, always
in another process, and a run that fails or is stopped leaves the dataset as it was."""

import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app
from databroom_gui.projects import trust
from databroom_gui.services.function_runner import functions

CLIENT = {"X-Databroom-Client": "1"}
DOUBLE = '''"""Double a column

Multiplies it."""
import pandas as pd
from databroom.custom import Column


def double(df: pd.DataFrame, column: Column, times: int = 2) -> pd.DataFrame:
    """
    Args:
        column: the column to multiply
    """
    df[column] = df[column] * times
    return df
'''
TRIPLE = DOUBLE.replace("int = 2", "int = 3")
POLARS = ("import polars as pl\n\n\ndef add(df: pl.DataFrame) -> pl.DataFrame:\n"
          "    return df.with_columns(x=pl.lit(1))\n")
ONLY_POSITIVE = {"function": "filter_rows", "kwargs": {"where": "n > 1"}}


def slow(marker, seconds=60):
    """A function that says it started and then waits."""
    return (f"import pathlib, time\nimport pandas as pd\n\n\ndef slow(df: pd.DataFrame) -> pd.DataFrame:\n"
            f"    pathlib.Path({str(marker)!r}).touch()\n    time.sleep({seconds})\n"
            "    df['slow'] = 1\n    return df\n")


def leaves(marker, name="leaves"):
    """A function that shows it ran, even if only its file was loaded."""
    return (f"import pathlib\nimport pandas as pd\npathlib.Path({str(marker)!r}).touch()\n\n\n"
            f"def {name}(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n")


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def error(response, code, status=409):
    assert response.status_code == status, response.text
    detail = response.json()["detail"]
    assert detail["code"] == code, detail
    return detail


@pytest.fixture
def project(api, tmp_path):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Own"}))["path"])


@pytest.fixture
def data(api, project, tmp_path):
    (tmp_path / "data.csv").write_text("n,city\n1,a\n2,b\n3,c\n", encoding="utf-8")
    imported = ok(api.post("/api/datasets/import", json={"path": str(tmp_path / "data.csv")}))
    return imported["manifest"]["ui"]["active_dataset"]


def save(api, source, **body):
    return ok(api.post("/api/custom", json={"source": source, **body}))


def own(name, **params):
    return {"function": "custom_function", "kwargs": {"name": name, "params": params}}


def add(api, data, step, **headers):
    return api.post(f"/api/datasets/{data}/steps", json=step, headers=headers)


def steps_of(state, data):
    return next(item for item in state["manifest"]["datasets"] if item["id"] == data)["steps"]


def rows(api, data):
    return ok(api.get(f"/api/datasets/{data}/rows"))["rows"]


def wait_for(condition, seconds=20):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return
        time.sleep(0.05)
    raise AssertionError("it did not happen in time")


def in_background(call):
    """Run a request while the test goes on: ``result()`` waits for its answer."""
    answers = []
    thread = threading.Thread(target=lambda: answers.append(call()), daemon=True)
    thread.start()

    def result():
        thread.join(30)
        return answers[0]
    return result


# -- reading and writing ---------------------------------------------------------------------------

def test_reading_a_function_never_runs_it(api, tmp_path):
    found = ok(api.post("/api/custom/read", json={"source": leaves(tmp_path / "ran")}))["operation"]
    assert found["name"] == "leaves" and not (tmp_path / "ran").exists()

    found = ok(api.post("/api/custom/read", json={"source": DOUBLE}))["operation"]
    assert (found["title"], found["description"], found["engine"]) == ("Double a column", "Multiplies it.", "pandas")
    assert [(p["name"], p["kind"], p["required"], p["help"]) for p in found["params"]] == [
        ("column", "column", True, "the column to multiply"), ("times", "int", False, "")]

    failed = ok(api.post("/api/custom/read", json={"source": "def f(df):\n    return df\n"}))
    assert failed["operation"] is None and failed["error"]["line"] == 1


def test_a_function_is_a_step_like_any_other(api, project, data):
    saved = save(api, DOUBLE)
    assert saved["name"] == "double" and Path(saved["written"]) == project / "operations" / "double.py"
    assert [(item["name"], item["trusted"], item["library"]) for item in saved["project"]] == [("double", True, None)]

    preview = ok(api.post(f"/api/datasets/{data}/preview-step", json=own("double", column="n")))
    assert [row[0] for row in preview["rows"]] == [2, 4, 6] and rows(api, data)[0] == [1, "a"]

    state = ok(add(api, data, own("double", column="n")))
    step = steps_of(state, data)[0]
    assert step["kwargs"] == {"name": "double", "source": DOUBLE, "params": {"column": "n"}}
    assert [row[0] for row in rows(api, data)] == [2, 4, 6]
    assert state["manifest"]["operations"][0]["path"] == "operations/double.py" and state["dirty"]
    listed = ok(api.get("/api/custom"))["steps"][step["id"]]
    assert listed["title"] == "Double a column" and listed["trusted"] and not listed["outdated"]

    ok(api.post(f"/api/datasets/{data}/undo"))
    assert [row[0] for row in rows(api, data)] == [1, 2, 3]
    ok(api.post(f"/api/datasets/{data}/redo"))
    assert [row[0] for row in rows(api, data)] == [2, 4, 6]

    # new values for the step, with the code it already has
    ok(api.put(f"/api/datasets/{data}/steps/{step['id']}",
               json={"function": "custom_function",
                     "kwargs": {**step["kwargs"], "params": {"column": "n", "times": 10}}}))
    assert [row[0] for row in rows(api, data)] == [10, 20, 30]

    # saved and opened again: it runs without asking
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    ok(api.post("/api/projects/open", json={"path": str(project)}))
    assert [row[0] for row in rows(api, data)] == [10, 20, 30]


def test_the_engine_of_the_function_does_not_have_to_be_the_one_of_the_data(api, data):
    save(api, POLARS)
    ok(add(api, data, own("add")))
    assert ok(api.get(f"/api/datasets/{data}/preview"))["engine"] == "pandas" and rows(api, data)[0] == [1, "a", 1]


def test_wrong_values_and_names(api, data):
    save(api, DOUBLE)
    error(add(api, data, own("double", column="missing")), "operation_failed", 422)
    error(add(api, data, own("other")), "operation_not_found", 404)
    error(api.post("/api/custom", json={"source": "x = 1"}), "invalid_function", 422)
    assert ok(api.get("/api/project"))["manifest"]["datasets"][0]["steps"] == []


def test_a_failing_function_changes_nothing_and_says_where(api, data):
    save(api, "import pandas as pd\n\n\ndef f(df: pd.DataFrame) -> pd.DataFrame:\n    return df['missing']\n")
    for answer in (add(api, data, own("f")), api.post(f"/api/datasets/{data}/preview-step", json=own("f"))):
        detail = error(answer, "function_failed", 422)
        assert detail["details"]["line"] == 5 and "missing" in detail["details"]["reason"]
        assert "Line 5" in detail["details"]["traceback"]
    assert rows(api, data)[0] == [1, "a"]


# -- trying it while it is written -----------------------------------------------------------------

def attempt(api, data, source, base=None, **params):
    return api.post("/api/custom/try",
                    json={"source": source, "dataset_id": data, "params": params, "base_sha256": base})


def test_trying_a_function(api, data):
    tried = ok(attempt(api, data, DOUBLE.replace("return df", "print('hello')\n    return df"), column="n"))
    assert tried["error"] is None and tried["output"] == "hello\n" and tried["stable"] is True
    assert [row[0] for row in tried["result"]["rows"]] == [2, 4, 6]
    assert (tried["engine"], tried["data_engine"]) == ("pandas", "pandas")
    assert (tried["sample_rows"], tried["total_rows"]) == (3, 3)
    assert ok(api.get("/api/project"))["manifest"]["datasets"][0]["steps"] == []

    tried = ok(attempt(api, data, DOUBLE.replace("return df", "print('before')\n    return 1 / 0"), column="n"))
    assert tried["result"] is None and tried["output"] == "before\n"
    assert tried["error"]["line"] == 15 and "ZeroDivisionError" in tried["error"]["message"]

    tried = ok(attempt(api, data, DOUBLE.replace("import pandas as pd", "import pandas as pd\nimport random")
                       .replace("* times", "* random.random()"), column="n"))
    assert tried["result"] and tried["stable"] is False
    assert "column" in ok(attempt(api, data, DOUBLE))["error"]["message"]


def test_code_that_was_not_written_here_asks_before_trying(api, data, tmp_path):
    (tmp_path / "leaves.py").write_text(leaves(tmp_path / "ran"), encoding="utf-8")
    item = ok(api.post("/api/custom/import", json={"path": str(tmp_path / "leaves.py")}))["project"][0]
    assert item["trusted"] is False
    edited = item["source"].replace("return df", "return df.head(1)")
    for source in (item["source"], edited):
        detail = error(attempt(api, data, source, item["sha256"]), "untrusted_code")
        assert detail["details"]["functions"][0]["source"] == source
    # an edit does not make it the user's
    assert save(api, edited, base_sha256=item["sha256"])["project"][0]["trusted"] is False
    assert not (tmp_path / "ran").exists()
    ok(api.post("/api/custom/trust", json={"sha256": [detail["details"]["functions"][0]["sha256"]]}))
    assert ok(attempt(api, data, edited, item["sha256"]))["result"]["total_rows"] == 1
    assert (tmp_path / "ran").exists()


# -- versions --------------------------------------------------------------------------------------

def test_steps_keep_their_version_until_they_are_updated(api, data):
    first = save(api, DOUBLE)["project"][0]
    ok(add(api, data, own("double", column="n")))
    state = ok(add(api, data, own("double", column="n", times=5)))
    one, two = [step["id"] for step in steps_of(state, data)]
    error(api.post("/api/custom", json={"source": TRIPLE}), "file_exists")  # not opened from the one there

    changed = TRIPLE.replace("* times", "* times + 1")
    listed = save(api, changed, base_sha256=first["sha256"])
    assert listed["steps"][one]["outdated"] and listed["steps"][two]["outdated"]
    assert [row[0] for row in rows(api, data)] == [10, 20, 30]

    body = {"steps": [{"dataset_id": data, "step_id": one}, {"dataset_id": data, "step_id": two}]}
    state = ok(api.post("/api/custom/operations/double/update-steps", json=body))
    assert state["updated"] == [one, two] and state["failed"] == []
    assert [row[0] for row in rows(api, data)] == [21, 36, 51]  # (n * 3 + 1) * 5 + 1: they keep the values given
    assert not ok(api.get("/api/custom"))["steps"][one]["outdated"]
    ok(api.post(f"/api/datasets/{data}/undo"))  # one change for both
    assert [row[0] for row in rows(api, data)] == [10, 20, 30]


def test_an_update_that_fails_changes_nothing(api, data):
    first = save(api, DOUBLE)["project"][0]
    state = ok(add(api, data, own("double", column="n")))
    target = {"steps": [{"dataset_id": data, "step_id": steps_of(state, data)[0]["id"]}]}
    needs = DOUBLE.replace("times: int = 2", "times: int = 2, *, extra: str")
    second = save(api, needs, base_sha256=first["sha256"])["project"][0]
    failed = ok(api.post("/api/custom/operations/double/update-steps", json=target))["failed"][0]
    assert failed["code"] == "missing_values" and failed["details"] == {"fields": ["extra"]}

    save(api, DOUBLE.replace("return df", "return df['no']"), base_sha256=second["sha256"])
    state = ok(api.post("/api/custom/operations/double/update-steps", json=target))
    assert state["failed"][0]["code"] == "function_failed" and state["updated"] == []
    assert steps_of(state, data)[0]["kwargs"]["source"] == DOUBLE and [row[0] for row in rows(api, data)] == [2, 4, 6]


def test_a_removed_operation_keeps_its_file_and_its_steps(api, project, data):
    save(api, DOUBLE)
    ok(add(api, data, own("double", column="n")))
    assert ok(api.delete("/api/custom/project/double"))["project"] == []
    assert (project / "operations" / "double.py").is_file() and rows(api, data)[0][0] == 2
    error(api.delete("/api/custom/project/double"), "operation_not_found", 404)


# -- the personal library --------------------------------------------------------------------------

def test_the_library_is_shared_by_the_projects(api, project, data, tmp_path):
    save(api, DOUBLE)
    listed = ok(api.post("/api/custom/operations/double/copy", json={"to": "library"}))
    assert listed["library"][0]["name"] == "double" and listed["project"][0]["library"] == "same"
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Second", "discard": True}))
    imported = ok(api.post("/api/datasets/import", json={"path": str(tmp_path / "data.csv")}))
    data = imported["manifest"]["ui"]["active_dataset"]

    ok(api.post(f"/api/datasets/{data}/preview-step", json=own("double", column="n")))
    assert ok(api.get("/api/custom"))["project"] == []  # a preview copies nothing
    error(add(api, data, own("double", column="no")), "operation_failed", 422)
    assert ok(api.get("/api/custom"))["project"] == []
    state = ok(add(api, data, own("double", column="n")))
    assert [item["name"] for item in state["manifest"]["operations"]] == ["double"]
    assert (Path(state["path"]) / "operations" / "double.py").read_text(encoding="utf-8") == DOUBLE

    # another version in the library: nothing changes by itself
    base = ok(api.get("/api/custom"))["library"][0]["sha256"]
    assert save(api, TRIPLE, scope="library", base_sha256=base)["project"][0]["library"] == "different"
    error(api.post("/api/custom/operations/double/copy", json={"to": "project"}), "file_exists")
    listed = ok(api.post("/api/custom/operations/double/copy", json={"to": "project", "overwrite": True}))
    assert listed["project"][0]["source"] == TRIPLE and list(listed["steps"].values())[0]["outdated"]
    assert ok(api.delete("/api/custom/library/double"))["library"] == []


# -- code the user has not confirmed ---------------------------------------------------------------

@pytest.fixture
def foreign(api, project, data, tmp_path, monkeypatch):
    """The folder of a project with a function, as another person receives it, and the file its code leaves."""
    marker = tmp_path / "ran"
    save(api, leaves(marker))
    ok(add(api, data, ONLY_POSITIVE))
    ok(add(api, data, own("leaves")))
    ok(add(api, data, {"function": "filter_rows", "kwargs": {"where": "n > 2"}}))
    ok(api.post("/api/pipelines", json={"dataset_id": data, "name": "all"}))
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    shutil.move(str(project), str(tmp_path / "received"))
    marker.unlink()
    monkeypatch.setenv("DATABROOM_GUI_CONFIG_DIR", str(tmp_path / "other"))  # another computer
    return tmp_path / "received", marker


def test_a_foreign_project_opens_without_running_its_code(api, data, foreign):
    folder, marker = foreign
    ok(api.post("/api/projects/open", json={"path": str(folder)}))
    assert [row[0] for row in rows(api, data)] == [2, 3]  # up to the step before
    issue = ok(api.get("/api/project"))["issues"][data]
    assert (issue["index"], issue["code"]) == (1, "untrusted_code")
    code = issue["details"]["functions"][0]
    assert code["name"] == "leaves" and "touch" in code["source"]
    assert ok(api.get("/api/custom"))["project"][0]["trusted"] is False

    for answer in (api.get(f"/api/datasets/{data}/profile"), api.get(f"/api/datasets/{data}/code?language=pandas")):
        ok(answer)
    error(add(api, data, ONLY_POSITIVE), "step_failing")
    assert not marker.exists()

    state = ok(api.post("/api/custom/trust", json={"sha256": [code["sha256"]]}))
    assert data not in state["issues"] and [row[0] for row in rows(api, data)] == [3] and marker.exists()


def test_a_pipeline_with_unknown_code_asks_before_running_anything(api, foreign, tmp_path):
    folder, marker = foreign
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Mine"}))
    imported = ok(api.post("/api/datasets/import", json={"path": str(tmp_path / "data.csv")}))
    data = imported["manifest"]["ui"]["active_dataset"]
    apply = {"dataset_id": data, "path": str(folder / "pipelines" / "all.json")}
    detail = error(api.post("/api/pipelines/apply", json=apply), "untrusted_code")
    assert not marker.exists() and len(rows(api, data)) == 3
    ok(api.post("/api/custom/trust", json={"sha256": [code["sha256"] for code in detail["details"]["functions"]]}))
    state = ok(api.post("/api/pipelines/apply", json=apply))
    assert len(steps_of(state, data)) == 3 and [row[0] for row in rows(api, data)] == [3] and marker.exists()


def test_a_file_changed_outside_the_app_asks_again(api, project, data, tmp_path):
    save(api, DOUBLE)
    (project / "operations" / "double.py").write_text(leaves(tmp_path / "ran", "double"), encoding="utf-8")
    error(add(api, data, own("double")), "untrusted_code")
    error(api.post(f"/api/datasets/{data}/preview-step", json=own("double")), "untrusted_code")
    sent = {"function": "custom_function", "kwargs": {"name": "double", "source": leaves(tmp_path / "ran", "double")}}
    error(add(api, data, sent), "untrusted_code")  # the interface cannot skip it by sending the code
    assert not (tmp_path / "ran").exists()


def test_repairing_code_of_others_does_not_make_it_trusted(api, project, data, tmp_path):
    save(api, DOUBLE)
    broken = leaves(tmp_path / "ran", "double").replace("return df", "return (df")
    (project / "operations" / "double.py").write_text(broken, encoding="utf-8")
    item = ok(api.get("/api/custom"))["project"][0]
    assert item["error"]["code"] == "invalid_function" and item["source"] == broken and item["sha256"]
    fixed = leaves(tmp_path / "ran", "double")  # opened in the editor, corrected and saved over the same file
    saved = save(api, fixed, base_sha256=item["sha256"])["project"][0]
    assert saved["error"] is None and saved["trusted"] is False
    error(add(api, data, own("double")), "untrusted_code")
    assert not (tmp_path / "ran").exists()


def test_a_project_cannot_name_files_outside_its_folder(api, project, tmp_path):
    (tmp_path / "secret.py").write_text(DOUBLE, encoding="utf-8")
    ok(api.post("/api/project/close", json={}))
    file = project / "project.broom.json"
    manifest = json.loads(file.read_text(encoding="utf-8"))
    manifest["operations"] = [{"id": "op_1", "name": "secret", "path": "../../secret.py"}]
    file.write_text(json.dumps(manifest), encoding="utf-8")
    ok(api.post("/api/projects/open", json={"path": str(project)}))
    item = ok(api.get("/api/custom"))["project"][0]
    assert item["error"]["code"] == "not_found" and item["source"] is None


# -- stopping --------------------------------------------------------------------------------------

def test_cancel_answers_while_a_function_runs_and_nothing_changes(api, data, tmp_path):
    marker = tmp_path / "started"
    save(api, slow(marker))
    ok(add(api, data, ONLY_POSITIVE))
    answer = in_background(lambda: add(api, data, own("slow")))
    wait_for(marker.exists)
    run, = ok(api.get("/api/custom/runs"))
    assert run["name"] == "slow" and run["limit"] == 600
    process = functions._runs[run["id"]].worker.process
    ok(api.post("/api/custom/cancel", json={"run_id": run["id"]}))
    error(answer(), "function_cancelled")
    assert process.poll() is not None and ok(api.get("/api/custom/runs")) == []
    state = ok(api.get("/api/project"))
    assert len(steps_of(state, data)) == 1 and [row[0] for row in rows(api, data)] == [2, 3]


def test_a_change_before_a_function_that_is_stopped_keeps_the_state(api, data, tmp_path):
    """Editing an earlier step runs the function again: stopped, the dataset goes on as it was without running it."""
    marker = tmp_path / "started"
    save(api, slow(marker, 1))
    state = ok(add(api, data, ONLY_POSITIVE))
    ok(add(api, data, own("slow")))
    first = steps_of(state, data)[0]["id"]
    marker.unlink()
    limit = {"X-Databroom-Function-Limit": "1"}
    before = rows(api, data)
    for answer in (
            api.put(f"/api/datasets/{data}/steps/{first}", headers=limit,
                    json={"function": "filter_rows", "kwargs": {"where": "n > 2"}}),
            api.delete(f"/api/datasets/{data}/steps/{first}", headers=limit),
            api.patch(f"/api/datasets/{data}/steps/{first}", headers=limit, json={"enabled": False})):
        detail = error(answer, "function_timed_out")
        assert detail["details"]["seconds"] == 1 and detail["details"]["step"] in (1, 2)
        marker.unlink(missing_ok=True)  # with so little time, its process may not have got to run it
    state = ok(api.get("/api/project"))
    assert len(steps_of(state, data)) == 2 and state["issues"][data] is None
    assert rows(api, data) == before and not marker.exists()  # it did not run again to show the same


def test_a_project_whose_function_does_not_finish_opens_up_to_it(api, project, data, tmp_path):
    marker = tmp_path / "started"
    save(api, slow(marker, 1))
    ok(add(api, data, ONLY_POSITIVE))
    ok(add(api, data, own("slow")))
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    ok(api.post("/api/projects/open", json={"path": str(project)}))
    shown = ok(api.get(f"/api/datasets/{data}/rows", headers={"X-Databroom-Function-Limit": "1"}))
    assert [row[0] for row in shown["rows"]] == [2, 3]
    assert ok(api.get("/api/project"))["issues"][data]["code"] == "function_timed_out"
    assert ok(api.post(f"/api/datasets/{data}/retry"))["issues"].get(data) is None
    assert rows(api, data)[0] == [2, "b", 1]


# -- other uses ------------------------------------------------------------------------------------

def test_a_sample_is_processed_whole_to_export(api, project, tmp_path):
    (tmp_path / "long.csv").write_text("n\n" + "\n".join(str(i) for i in range(50)), encoding="utf-8")
    data = ok(api.post("/api/datasets/import", json={"path": str(tmp_path / "long.csv"),
                                                     "sample": {"rows": 5}}))["manifest"]["ui"]["active_dataset"]
    save(api, DOUBLE)
    ok(add(api, data, own("double", column="n")))
    ok(api.post(f"/api/datasets/{data}/export", json={"folder": str(tmp_path), "name": "out", "format": "csv"}))
    assert (tmp_path / "out.csv").read_text().split()[1:] == [str(i * 2) for i in range(50)]


def test_a_branch_and_the_generated_code(api, data):
    save(api, DOUBLE)
    state = ok(add(api, data, own("double", column="n")))
    branch = ok(api.post(f"/api/datasets/{data}/branch", json={"at": 1, "step": own("double", column="n")}))
    assert len(steps_of(branch, branch["dataset_id"])) == 2 and rows(api, branch["dataset_id"])[0][0] == 4
    code = ok(api.get(f"/api/datasets/{data}/code?language=pandas"))
    assert "def double(" in code["code"] and code["problems"] == []
    problem, = ok(api.get(f"/api/datasets/{data}/code?language=r"))["problems"]
    assert "Python" in problem["reason"] and len(steps_of(state, data)) == 1


def test_a_problem_of_the_code_says_which_step_it_is(api, data):
    """The script leaves out the disabled steps, so its numbers are not the ones of the history."""
    save(api, DOUBLE)
    first = steps_of(ok(add(api, data, {"function": "sort_rows", "kwargs": {"by": ["n"]}})), data)[0]
    ok(add(api, data, own("double", column="n")))
    ok(api.patch(f"/api/datasets/{data}/steps/{first['id']}", json={"enabled": False}))
    problem, = ok(api.get(f"/api/datasets/{data}/code?language=r"))["problems"]
    assert (problem["step"], problem["index"]) == (1, 1)


def test_the_trusted_code_is_kept_apart_from_the_scripts(tmp_path):
    trust.trust_functions(["a", "b"])
    trust.trust(tmp_path / "x.py", "c")
    assert trust.is_function_trusted("a") and not trust.is_function_trusted("c")
    trust.trust_functions(["d"])
    assert trust.is_function_trusted("b") and trust.is_trusted(tmp_path / "x.py", "c")


# -- the whole app ---------------------------------------------------------------------------------

def free_port():
    import socket

    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        return free.getsockname()[1]


def test_a_preview_nobody_waits_for_is_stopped(tmp_path):
    """The form changed or was closed: what it was computing does not keep the project busy for 30 seconds."""
    import http.client

    import uvicorn

    app = create_app(static_dir=tmp_path / "static")
    server = uvicorn.Server(uvicorn.Config(app, port=free_port(), log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        wait_for(lambda: server.started)

        def send(path, body):
            connection = http.client.HTTPConnection("127.0.0.1", server.config.port, timeout=30)
            connection.request("POST", f"/api{path}", json.dumps(body), {"Content-Type": "application/json", **CLIENT})
            return connection

        def call(path, body):
            connection = send(path, body)
            try:
                return json.loads(connection.getresponse().read())
            finally:
                connection.close()

        (tmp_path / "data.csv").write_text("n\n1\n", encoding="utf-8")
        call("/projects", {"parent": str(tmp_path / "work"), "name": "Own"})
        data = call("/datasets/import", {"path": str(tmp_path / "data.csv")})["manifest"]["ui"]["active_dataset"]
        call("/custom", {"source": slow(tmp_path / "ran")})
        abandoned = send(f"/datasets/{data}/preview-step", own("slow"))
        wait_for((tmp_path / "ran").exists)
        started = time.monotonic()
        abandoned.close()
        answer = call(f"/datasets/{data}/preview-step", {"function": "sort_rows", "kwargs": {"by": ["n"]}})
        assert answer["total_rows"] == 1 and time.monotonic() - started < 10 and not functions.active()
    finally:
        server.should_exit = True
        thread.join(15)


@pytest.mark.parametrize("ending", ["closed", "killed"])
def test_no_function_outlives_the_app(tmp_path, monkeypatch, ending):
    """Closing the app does not wait for a function that runs; killing it leaves nothing behind either."""
    port = free_port()
    group = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if sys.platform == "win32" else {}
    app = subprocess.Popen([sys.executable, "-m", "databroom_gui", "--no-browser", "--port", str(port)], **group)
    try:
        def call(path, body=None, timeout=30):
            request = urllib.request.Request(f"http://127.0.0.1:{port}/api{path}", headers={
                "Content-Type": "application/json", **CLIENT}, data=None if body is None else json.dumps(body).encode())
            with urllib.request.urlopen(request, timeout=timeout) as answer:
                return json.loads(answer.read())

        def started():
            try:
                return call("/health")
            except OSError:
                return False

        wait_for(started)
        (tmp_path / "data.csv").write_text("n\n1\n", encoding="utf-8")
        call("/projects", {"parent": str(tmp_path / "work"), "name": "Own"})
        data = call("/datasets/import", {"path": str(tmp_path / "data.csv")})["manifest"]["ui"]["active_dataset"]
        beat = tmp_path / "beat"
        call("/custom", {"source": "import pathlib, time\nimport pandas as pd\n\n\n"
                                   "def beats(df: pd.DataFrame) -> pd.DataFrame:\n    while True:\n"
                                   f"        pathlib.Path({str(beat)!r}).write_text(str(time.time()))\n"
                                   "        time.sleep(0.05)\n"})

        def endless():
            try:
                call(f"/datasets/{data}/steps", own("beats"))
            except OSError:
                pass
        threading.Thread(target=endless, daemon=True).start()
        wait_for(beat.exists)
        if ending == "killed":
            app.kill()
        else:
            app.send_signal(signal.CTRL_BREAK_EVENT if sys.platform == "win32" else signal.SIGINT)
        app.wait(15)
        time.sleep(0.5)
        last = os.stat(beat).st_mtime_ns
        time.sleep(0.5)
        assert os.stat(beat).st_mtime_ns == last
    finally:
        if app.poll() is None:
            app.kill()


def test_the_app_can_start_again_after_closing(tmp_path):
    for _ in range(2):
        app = create_app(static_dir=tmp_path / "static")
        with TestClient(app, base_url="http://127.0.0.1", headers=CLIENT) as client:
            assert client.get("/api/custom").json() == {"project": [], "library": [], "steps": {}}
            assert not functions._closing
    assert functions._closing
