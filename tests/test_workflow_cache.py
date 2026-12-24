"""Memory, disk and branches at once: general limits of this computer, what stays between sessions of a project, and
what has to be computed again."""

import json
import threading
import time
from pathlib import Path

import pytest
from databroom.workflow import cache as core_cache
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app
from databroom_gui.projects.trust import trust_functions
from databroom_gui.services import resources
from tests.conftest import CLIENT_HEADERS
from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    build, by_node, data_dir, datasets, edge, failed, node, ok, out_dir, put, rows, run, runs, totals, totals_of)

DEFAULTS = {"memory_mb": 512, "disk_mb": 2048, "parallel": 2}
TABLES = {"s_loans", "s_clients", "joined", "by_segment"}


def settings(api, **changes):
    return ok(api.put("/api/settings/resources", json={**DEFAULTS, **changes}))


def with_execution(api, workflow, **execution):
    document = workflow["document"]
    document["execution"] = {**document.get("execution", {}), **execution}
    return put(api, workflow, document)


def reopened(api):
    """Save the project, close it and open it again."""
    path = ok(api.post("/api/project/save"))["path"]
    ok(api.post("/api/project/close", json={"discard": False}))
    ok(api.post("/api/projects/open", json={"path": path}))
    return path


def cached_in(result):
    return {name: item["cached_in"] for name, item in by_node(result).items() if item["cached"]}


# -- the general limits ------------------------------------------------------------------------------------

def test_the_limits_are_of_this_computer(api, tmp_path):
    assert ok(api.get("/api/settings/resources")) == DEFAULTS
    changed = settings(api, memory_mb=1024, parallel=4)
    assert changed == {"memory_mb": 1024, "disk_mb": 2048, "parallel": 4}
    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1",
                    headers=CLIENT_HEADERS) as other:
        assert ok(other.get("/api/settings/resources")) == changed


@pytest.mark.parametrize("wrong", [{"memory_mb": -1}, {"disk_mb": "a lot"}, {"parallel": 0}, {"parallel": 17},
                                   {"parallel": 1.5}, {"memory_mb": 1e12}])
def test_a_wrong_limit_is_refused(api, wrong):
    assert api.put("/api/settings/resources", json={**DEFAULTS, **wrong}).status_code == 422
    assert ok(api.get("/api/settings/resources")) == DEFAULTS


@pytest.mark.parametrize("text", ["{", "[]", '{"parallel": "many", "memory_mb": 5}'])
def test_a_damaged_settings_file_gives_the_defaults(api, tmp_path, text):
    (tmp_path / "config").mkdir(exist_ok=True)
    (tmp_path / "config" / resources.FILE_NAME).write_text(text, encoding="utf-8")
    found = ok(api.get("/api/settings/resources"))
    assert found == ({**DEFAULTS, "memory_mb": 5} if "memory_mb" in text else DEFAULTS)


def test_a_run_works_within_the_general_limits_and_the_workflow_ones_come_first(api, totals, monkeypatch):  # noqa: F811
    from databroom.workflow import executor

    asked, real = [], executor.resolve_limits
    monkeypatch.setattr(executor, "resolve_limits", lambda *args, **kwargs: asked.append(real(*args, **kwargs))
                        or asked[-1])
    settings(api, memory_mb=100, parallel=1)
    ok(run(api, totals))
    ok(run(api, with_execution(api, totals, limits={"parallel": 3})))
    assert [(item.memory_mb, item.disk_mb, item.parallel) for item in asked] == [(100, 2048, 1), (100, 2048, 3)]


# -- between sessions --------------------------------------------------------------------------------------

def test_what_took_long_is_there_when_the_project_is_opened_again(api, totals, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(core_cache, "DISK_SECONDS", 0.0)
    monkeypatch.setattr(core_cache, "WRITE_BYTES_PER_SECOND", 1e15)
    first = ok(run(api, totals))
    assert cached_in(first) == {}
    usage = ok(api.get("/api/workflow-cache"))
    assert usage["disk"]["results"] == 4 and usage["disk"]["bytes"] > 0 and usage["memory_bytes"] > 0
    reopened(api)
    second = ok(run(api, totals))
    assert cached_in(second) == {"s_loans": None, "s_clients": None, "joined": None, "by_segment": "disk"}
    assert totals_of(api, totals, second) == [["Commercial", 200], ["Retail", 300]]
    # nothing of it is in what the project keeps
    manifest = (tmp_path / "work" / "Demo" / "project.broom.json").read_text(encoding="utf-8")
    assert "cache" not in manifest


def test_a_quick_result_is_not_written_but_is_known(api, totals):  # noqa: F811
    ok(run(api, totals))
    assert ok(api.get("/api/workflow-cache"))["disk"]["results"] == 0
    reopened(api)
    assert not by_node(ok(run(api, totals)))["by_segment"]["cached"]


def test_the_cache_of_another_computer_is_not_believed(api, totals, tmp_path, monkeypatch):  # noqa: F811
    workflow = with_execution(api, totals, cache_policy="disk")
    ok(run(api, workflow))
    monkeypatch.setenv("DATABROOM_GUI_CONFIG_DIR", str(tmp_path / "other computer"))
    reopened(api)
    assert cached_in(ok(run(api, workflow))) == {}


def test_a_session_saved_as_a_project_does_not_take_the_cache(api, data_dir, tmp_path):  # noqa: F811
    session = ok(api.post("/api/projects/quick-session", json={}))
    ok(api.post("/api/datasets/import", json={"path": str(data_dir / "loans.csv")}))
    workflow = build(api, [node("s_loans", "source", source="loans"), node("out", "output", name="out")],
                     [edge("s_loans", "out")])
    ok(run(api, with_execution(api, workflow, cache_policy="disk")))
    assert list((Path(session["path"]) / ".databroom" / "cache" / "workflows").glob("*.parquet"))
    ok(api.post("/api/project/save-as", json={"parent": str(tmp_path / "work"), "name": "Kept"}))
    assert (tmp_path / "work" / "Kept" / "project.broom.json").is_file()
    assert not (tmp_path / "work" / "Kept" / ".databroom" / "cache").exists()


def test_the_cache_can_be_emptied_and_snapshots_stay(api, totals, datasets, tmp_path):  # noqa: F811
    ok(api.post(f"/api/datasets/{datasets['loans']}/steps",
                json={"function": "join", "kwargs": {"other": datasets["clients"], "on": ["client_id"]}}))
    ok(api.post(f"/api/datasets/{datasets['loans']}/undo"))
    snapshots = sorted((tmp_path / "work" / "Demo").rglob("snapshots/*.parquet"))
    result = ok(run(api, with_execution(api, totals, cache_policy="disk")))
    assert ok(api.delete("/api/workflow-cache")) == {"memory_bytes": 0, "disk": {"results": 0, "bytes": 0}}
    assert snapshots and all(path.is_file() for path in snapshots)
    kept = {item["node_id"]: item["kept"] for item in runs(api, totals)[0]["nodes"]}
    assert kept == {"s_loans": None, "s_clients": None, "joined": None, "by_segment": "result", "out": "result"}
    assert totals_of(api, totals, result) == [["Commercial", 200], ["Retail", 300]]


def test_without_disk_nothing_is_written_and_what_was_there_goes(api, totals):  # noqa: F811
    workflow = with_execution(api, totals, cache_policy="disk")
    ok(run(api, workflow))
    assert ok(api.get("/api/workflow-cache"))["disk"]["results"] == 4
    settings(api, disk_mb=0)
    assert ok(api.get("/api/workflow-cache"))["disk"] == {"results": 0, "bytes": 0}
    ok(api.delete("/api/workflow-cache"))
    ok(run(api, workflow))
    assert ok(api.get("/api/workflow-cache"))["disk"]["results"] == 0


def test_a_lower_memory_limit_is_applied_at_once(api, totals):  # noqa: F811
    ok(run(api, totals))
    assert ok(api.get("/api/workflow-cache"))["memory_bytes"] > 0
    settings(api, memory_mb=0)
    assert ok(api.get("/api/workflow-cache"))["memory_bytes"] == 0


def test_without_a_project_there_is_no_cache(api):
    assert failed(api.get("/api/workflow-cache")) == (409, "no_project")


# -- what is not kept --------------------------------------------------------------------------------------

def test_a_result_that_is_not_kept_is_computed_again_when_it_is_asked_for(api, totals):  # noqa: F811
    settings(api, memory_mb=0, disk_mb=0)
    result = ok(run(api, totals))
    kept = {name: item["kept"] for name, item in by_node(result).items()}
    assert kept == {"s_loans": None, "s_clients": None, "joined": None, "by_segment": "result", "out": "result"}
    assert by_node(result)["joined"]["rows"] == 2  # but how it was is known
    url = f"/api/workflows/{totals['id']}/runs/{result['run_id']}"
    assert failed(api.get(f"{url}/rows", params={"node": "joined"})) == (409, "workflow_not_kept")
    assert failed(api.get(f"{url}/profile", params={"node": "joined"})) == (409, "workflow_not_kept")
    again = ok(run(api, totals, scope="until", targets=["joined"]))
    assert rows(api, totals, again, "joined")["total"] == 2


def test_the_record_of_a_run_does_not_say_where_its_rows_are_now(api, totals):  # noqa: F811
    ok(run(api, totals))
    assert "kept" not in ok(api.get(f"/api/workflows/{totals['id']}/history"))[0]["nodes"][0]


# -- branches at once --------------------------------------------------------------------------------------

SLOW = "import time\nimport pandas as pd\n\ndef wait(df: pd.DataFrame):\n    time.sleep(60)\n    return df\n"


def test_a_failure_stops_your_own_function_in_the_other_branch(api, totals):  # noqa: F811
    from databroom.core import custom

    trust_functions([custom.digest(SLOW)])
    document = totals["document"]
    document["definition"]["nodes"] += [
        node("a_wait", "custom", operation="custom_function", kwargs={"name": "wait", "source": SLOW, "params": {}}),
        node("waited", "output", name="waited"),
        node("b_bad", "operation", operation="filter_rows", kwargs={"where": "nothing > 1"}),
        node("bad", "output", name="bad")]
    document["definition"]["edges"] += [edge("s_loans", "a_wait"), edge("a_wait", "waited"),
                                        edge("s_clients", "b_bad"), edge("b_bad", "bad")]
    started = time.monotonic()
    result = ok(run(api, put(api, totals, document)))
    assert time.monotonic() - started < 40
    found = by_node(result)
    assert result["status"] == "failed" and found["b_bad"]["status"] == "failed"
    assert found["a_wait"]["status"] == "not_run" and found["waited"]["status"] == "not_run"


def test_giving_a_run_up_also_stops_what_a_failure_would_stop():
    """The runs of a workflow can be stopped alone; who asked for them can always give them up."""
    from databroom_gui.services.function_runner import Cancellation, cancelled, time_limit

    owner = Cancellation()
    with time_limit(None, owner):
        own = Cancellation(owner)
        with time_limit(None, own):
            assert not cancelled()
            own.given_up = True
            assert cancelled() and not owner.given_up
    other = Cancellation(owner)
    owner.given_up = True
    assert other.given_up


def test_two_runs_at_once_share_the_cache(api, totals):  # noqa: F811
    """The full run and the preview of a screen are asked for together."""
    answers = {}
    threads = [threading.Thread(target=lambda mode=mode: answers.update({mode: run(api, totals, mode=mode)}))
               for mode in ("full", "preview")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(60)
    assert {mode: ok(answer)["status"] for mode, answer in answers.items()} == {"full": "success", "preview": "success"}
    assert json.dumps(sorted(item["mode"] for item in runs(api, totals))) == '["full", "preview"]'
