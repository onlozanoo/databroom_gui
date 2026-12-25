"""What the interface needs to run a workflow as it is edited: which results are old, how a run goes, previews that take
the place of the one before, and limits to what runs without being asked for."""

import sys
import threading
import time

import pytest
from databroom.workflow import executor

from databroom_gui.projects import workflow_runs
from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    TASK, by_node, data_dir, datasets, edge, failed, get, node, ok, out_dir, publish, put, run, runs, totals)


def old(api, workflow, mode="full"):
    found = next(item for item in runs(api, workflow) if item["mode"] == mode)
    names = {item["node_id"] for item in found["nodes"] if item["stale"]}
    assert found["stale"] is bool(names)
    return names


@pytest.fixture
def two_branches(api, totals):  # noqa: F811
    """The totals, and the clients alone as a second result."""
    document = totals["document"]
    document["definition"]["nodes"].append(node("everyone", "output", name="everyone"))
    document["definition"]["edges"].append(edge("s_clients", "everyone"))
    return put(api, totals, document)


def test_only_what_a_change_affects_gets_old(api, two_branches, out_dir):  # noqa: F811
    result = ok(run(api, two_branches))
    assert old(api, two_branches) == set()
    document = two_branches["document"]
    by_id = {item["id"]: item for item in document["definition"]["nodes"]}
    by_id["by_segment"]["config"]["kwargs"]["group_by"] = ["client_id"]
    changed = put(api, two_branches, document)
    assert old(api, changed) == {"by_segment", "out"}
    # the other branch is still current: it can be written, the changed one cannot
    assert failed(publish(api, changed, result, out_dir)) == (409, "run_stale")
    target = {"everyone": {"folder": str(out_dir), "name": "everyone", "format": "csv"}}
    url = f"/api/workflows/{changed['id']}/runs/{result['run_id']}/publish"
    assert ok(api.post(url, json={"targets": target}))["written"] == {"everyone": str(out_dir / "everyone.csv")}
    again = by_node(ok(run(api, changed)))
    assert {name for name, item in again.items() if item["cached"]} >= {"s_loans", "s_clients", "joined"}
    assert not again["by_segment"]["cached"] and old(api, changed) == set()


def test_what_depends_on_a_dataset_a_file_or_an_engine_gets_old(
        api, two_branches, datasets, data_dir):  # noqa: F811
    after_loans = {"s_loans", "joined", "by_segment", "out"}
    ok(run(api, two_branches))
    ok(api.post(f"/api/datasets/{datasets['loans']}/undo"))
    assert old(api, two_branches) == after_loans
    ok(run(api, two_branches))
    (data_dir / "loans.csv").write_text("loan_id,client_id,balance\n1,10,5\n", encoding="utf-8")
    assert old(api, two_branches) == after_loans
    ok(run(api, two_branches))
    ok(api.patch("/api/project", json={"engine": "polars"}))
    assert old(api, two_branches) >= after_loans | {"s_clients"}


def test_a_run_says_with_what_it_was_asked(api, totals):  # noqa: F811
    result = ok(run(api, totals, mode="preview", sample_rows=1, engine="pandas"))
    assert (result["sample_rows"], result["engine"], result["mode"]) == (1, "pandas", "preview")
    assert result["seconds"] > 0 and result["started_at"]
    nodes = by_node(result)
    assert nodes["s_loans"]["sample"] and not nodes["s_loans"]["approximate"] and nodes["joined"]["approximate"]


def test_the_profile_of_a_node(api, totals):  # noqa: F811
    result = ok(run(api, totals))
    url = f"/api/workflows/{totals['id']}/runs/{result['run_id']}/profile"
    profile = ok(api.get(url, params={"node": "joined"}))
    assert (profile["rows"], profile["sample"]) == (2, False)
    assert "segment" in [column["name"] for column in profile["columns"]]
    assert failed(api.get(url, params={"node": "gone"}))[0] in (404, 409, 422)
    assert failed(api.get(url.replace(result["run_id"], "other"), params={"node": "joined"})) == (404, "run_not_found")


def held(monkeypatch):
    """Core's runs wait: ``(entered, release)``."""
    entered, release, real = threading.Event(), threading.Event(), executor.run_workflow

    def wait(*args, **kwargs):
        progress = kwargs["progress"]

        def slow(node_id, status):
            progress(node_id, status)
            if status == "running" and not release.is_set():
                entered.set()
                release.wait(20)
        return real(*args, **{**kwargs, "progress": slow})
    monkeypatch.setattr("databroom.workflow.run_workflow", wait)
    return entered, release


def test_how_a_run_goes(api, totals, monkeypatch):  # noqa: F811
    url = f"/api/workflows/{totals['id']}/progress"
    assert ok(api.get(url)) == {"full": None, "preview": None, "inside": None, "rounds": None}
    entered, release = held(monkeypatch)
    thread = threading.Thread(target=lambda: run(api, totals))
    thread.start()
    assert entered.wait(20)
    now = ok(api.get(url))
    release.set()
    thread.join(20)
    assert now["preview"] is None and sorted(now["full"].values()) == ["queued"] * 4 + ["running"]
    assert ok(api.get(url)) == {"full": None, "preview": None, "inside": None, "rounds": None}


def test_a_new_preview_cancels_the_one_before(api, totals, monkeypatch):  # noqa: F811
    monkeypatch.setattr("databroom_gui.services.tasks.QUICK_SECONDS", 0.05)
    entered, release = held(monkeypatch)
    first = run(api, totals, headers=TASK, mode="preview")
    assert first.status_code == 202 and entered.wait(20)
    full = run(api, totals, headers=TASK)
    second = run(api, totals, headers=TASK, mode="preview", sample_rows=1)
    task = first.json()["task"]["id"]
    assert ok(api.get(f"/api/tasks/{task}"))["status"] == "cancelling"
    release.set()
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline and not (
            {"full", "preview"} == {item["mode"] for item in runs(api, totals)}
            and ok(api.get(f"/api/tasks/{task}"))["status"] == "cancelled"):
        time.sleep(0.05)
    assert ok(api.get(f"/api/tasks/{task}"))["status"] == "cancelled"
    assert full.status_code in (200, 202) and second.status_code in (200, 202)
    assert next(item for item in runs(api, totals) if item["mode"] == "preview")["sample_rows"] == 1


def test_what_nobody_asked_for_has_limits(api, totals, monkeypatch):  # noqa: F811
    monkeypatch.setattr(workflow_runs, "AUTOMATIC_FULL_BYTES", 10)
    monkeypatch.setattr(workflow_runs, "AUTOMATIC_PREVIEW_BYTES", 10)
    refused = run(api, totals, automatic=True)
    assert failed(refused) == (409, "automatic_limit")
    assert refused.json()["detail"]["details"]["limit"] == 10 and runs(api, totals) == []
    ok(run(api, totals, automatic=True, mode="preview"))  # only the first rows of a CSV are read
    ok(run(api, totals))  # asked for: no limit


def test_a_failed_change_leaves_the_last_results_marked_old(api, totals):  # noqa: F811
    ok(run(api, totals))
    current = get(api, totals["id"])
    document = current["document"]
    joined = next(item for item in document["definition"]["nodes"] if item["id"] == "joined")
    joined["config"]["kwargs"] = {"on": ["gone"]}
    changed = put(api, current, document)
    result = by_node(ok(run(api, changed)))
    assert (result["joined"]["status"], result["by_segment"]["status"]) == ("failed", "blocked")


def test_cancelling_leaves_what_was_there(api, two_branches, out_dir, monkeypatch):  # noqa: F811
    """The files already written, the results of the run before and the workflow itself."""
    result = ok(run(api, two_branches))
    ok(publish(api, two_branches, result, out_dir))
    written, before = (out_dir / "totals.csv").read_bytes(), get(api, two_branches["id"])
    monkeypatch.setattr("databroom_gui.services.tasks.QUICK_SECONDS", 0.05)
    ok(api.patch("/api/project", json={"engine": "polars"}))  # so that there is something to compute
    entered, release = held(monkeypatch)
    task = run(api, two_branches, headers=TASK).json()["task"]["id"]
    assert entered.wait(20)
    ok(api.post(f"/api/tasks/{task}/cancel"))
    release.set()
    deadline = time.monotonic() + 20
    while ok(api.get(f"/api/tasks/{task}"))["status"] in ("running", "cancelling") and time.monotonic() < deadline:
        time.sleep(0.05)
    assert ok(api.get(f"/api/tasks/{task}"))["status"] == "cancelled"
    assert [item["run_id"] for item in runs(api, two_branches)] == [result["run_id"]]
    assert (out_dir / "totals.csv").read_bytes() == written
    assert get(api, two_branches["id"])["document"] == before["document"]


def test_drawing_makes_nothing_old(api, two_branches):  # noqa: F811
    ok(run(api, two_branches))
    document = two_branches["document"]
    document["presentation"] = {
        "positions": {"s_loans": {"x": 5, "y": 5}}, "groups": [{"id": "g", "label": "Join", "nodes": ["joined"]}],
        "annotations": [{"id": "a", "type": "note", "text": "Read me", "position": {"x": 0, "y": 0}}]}
    drawn = put(api, two_branches, document)
    assert old(api, drawn) == set()
    assert all(item["cached"] or item["node_id"] in ("out", "everyone") for item in ok(run(api, drawn))["nodes"])


def test_with_a_core_without_workflows_the_rest_works(api, datasets, monkeypatch):  # noqa: F811
    """pip never installs one, but it can be left behind: Pipeline Builder says what is missing."""
    import databroom
    monkeypatch.delattr(databroom, "workflow", raising=False)
    monkeypatch.setitem(sys.modules, "databroom.workflow", None)
    for answer in (api.get("/api/workflow-catalog"), api.post("/api/workflows", json={"name": "New"})):
        assert failed(answer)[1] == "workflows_unavailable"
    ok(api.post(f"/api/datasets/{datasets['clients']}/steps", json={"function": "drop_duplicates", "kwargs": {}}))
    ok(api.post("/api/project/save", json={}))
    assert ok(api.get(f"/api/datasets/{datasets['clients']}/rows", params={"limit": 5}))["total_rows"] == 2
