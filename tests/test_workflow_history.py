"""When a step of a workflow fails: what goes on, what is written, and the record of the runs kept with the project."""

import json
import time

import pytest
from databroom.workflow import executor

from databroom_gui.projects import run_history
from tests.test_workflow_execution import held, old, two_branches  # noqa: F401 (fixtures)
from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    TASK, by_node, data_dir, datasets, edge, failed, get, node, ok, out_dir, publish, put, run, runs, totals)

BROKEN = "balance > 'x'"


def history(api, workflow):
    return ok(api.get(f"/api/workflows/{workflow['id']}/history"))


def changed(api, workflow, policy=None, **rules):
    """The workflow with an error policy, and ``node=rule`` for the rules of its nodes."""
    current = get(api, workflow["id"])
    document = current["document"]
    if policy:
        document["execution"]["error_policy"] = policy
    for item in document["definition"]["nodes"]:
        if item["id"] in rules:
            item["on_error"] = rules[item["id"]]
    return put(api, current, document)


@pytest.fixture
def broken(api, two_branches):  # noqa: F811
    """The branch of the totals fails; the one of the clients does not."""
    document = two_branches["document"]
    joined = next(item for item in document["definition"]["nodes"] if item["id"] == "joined")
    joined["config"]["kwargs"] = {"on": ["gone"]}
    return put(api, two_branches, document)


def test_the_other_branches_go_on_and_are_written_when_asked(api, broken, out_dir):  # noqa: F811
    assert ok(run(api, broken))["status"] == "failed"
    workflow = changed(api, broken, "fail_branch")
    result = ok(run(api, workflow))
    nodes = by_node(result)
    assert (result["status"], result["outputs"]) == ("partial", {"everyone": "everyone"})
    assert (nodes["joined"]["status"], nodes["out"]["status"]) == ("failed", "blocked")
    assert nodes["everyone"]["rows"] == 2 and nodes["joined"]["failures"][0]["message"]
    url = f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/publish"
    target = {"targets": {"everyone": {"folder": str(out_dir), "name": "everyone", "format": "csv"}}}
    assert failed(api.post(url, json=target)) == (409, "run_partial") and not list(out_dir.iterdir())
    assert ok(api.post(url, json={**target, "allow_partial": True}))["written"]
    assert [item["path"] for item in history(api, workflow)[0]["artifacts"]] == [str(out_dir / "everyone.csv")]


def test_a_step_passed_over_is_said(api, broken):
    workflow = changed(api, broken, joined={"fallback": "input"},
                       by_segment={"fallback": "input"})  # there is no segment without the clients
    nodes = by_node(ok(run(api, workflow)))
    assert nodes["joined"]["fallback"] == {"kind": "input", "node": "s_loans"} and nodes["joined"]["code"] is None
    assert nodes["out"]["rows"] == 2 and len(nodes["by_segment"]["failures"]) == 1
    # changing only how many times it is tried makes nothing old; another alternative does
    assert old(api, changed(api, workflow, joined={"fallback": "input", "retries": 2})) == set()
    assert old(api, changed(api, workflow, joined={})) == {"joined", "by_segment", "out"}


def test_the_alternative_of_a_node_does_not_count_for_its_forms(api, totals, monkeypatch):  # noqa: F811
    document = get(api, totals["id"])["document"]
    joined = next(item for item in document["definition"]["nodes"] if item["id"] == "joined")
    joined["on_error"] = {"fallback": "connection"}
    loans = next(item for item in document["definition"]["nodes"] if item["id"] == "s_loans")
    loans["on_error"] = {"retries": 5, "wait_seconds": 200}
    document["definition"]["edges"].append(edge("s_clients", "joined", "fallback"))
    workflow = put(api, get(api, totals["id"]), document)
    assert workflow["graph"]["issues"] == []

    def in_use(*_):
        raise PermissionError(13, "in use")
    url = f"/api/workflows/{workflow['id']}/nodes/joined/inputs"
    assert [item["port"] for item in ok(api.get(url))["inputs"]] == ["left", "right"]
    monkeypatch.setattr(executor, "source_key", in_use)
    started = time.monotonic()
    assert ok(api.get(url))["problem"]["node_id"] in ("s_loans", "s_clients") and time.monotonic() - started < 20


def test_the_record_of_the_runs(api, two_branches, datasets, out_dir):  # noqa: F811
    result = ok(run(api, two_branches))
    ok(run(api, two_branches, mode="preview"))
    ok(publish(api, two_branches, result, out_dir))
    second = ok(run(api, two_branches, scope="until", targets=["joined"], automatic=True))
    found = history(api, two_branches)
    assert [item["run_id"] for item in found] == [second["run_id"], result["run_id"]]  # no previews
    assert [item["automatic"] for item in found] == [True, False] and found[0]["targets"] == ["joined"]
    first = found[1]
    assert first["status"] == "success" and first["revision"] == two_branches["revision"]
    assert first["started_at"] and len(first["digest"]) == 64 and first["error_policy"] == "fail_fast"
    assert [item["name"] for item in first["artifacts"]] == ["totals"]
    loans = first["sources"]["s_loans"]
    assert loans["steps"] == 1 and loans["files"][0]["path"].endswith("loans.csv") and loans["digest"]
    assert all("columns" not in item for item in first["nodes"])
    assert ok(api.delete(f"/api/workflows/{two_branches['id']}/history")) == [] == history(api, two_branches)
    assert len(runs(api, two_branches)) == 2  # the results are another thing


def test_the_record_is_apart_from_the_project(api, two_branches, tmp_path):  # noqa: F811
    ok(api.post("/api/project/save"))
    before = get(api, two_branches["id"])
    ok(run(api, two_branches))
    state = ok(api.get("/api/project"))
    assert not state["dirty"] and get(api, two_branches["id"])["history"] == before["history"]
    ok(api.post("/api/project/close", json={}))
    ok(api.post("/api/projects/open", json={"path": state["path"]}))
    assert len(history(api, two_branches)) == 1 and runs(api, two_branches) == []
    ok(api.delete(f"/api/workflows/{two_branches['id']}"))
    ok(api.post("/api/project/save"))
    assert not list((tmp_path / "work" / "Demo" / ".databroom" / "runs").iterdir())


def test_failed_and_cancelled_runs_are_in_the_record(api, broken, monkeypatch):
    ok(run(api, broken))
    monkeypatch.setattr("databroom_gui.services.tasks.QUICK_SECONDS", 0.05)
    ok(api.patch("/api/project", json={"engine": "polars"}))  # so that there is something to compute
    entered, release = held(monkeypatch)
    task = run(api, broken, headers=TASK).json()["task"]["id"]
    assert entered.wait(20)
    ok(api.post(f"/api/tasks/{task}/cancel"))
    release.set()
    deadline = time.monotonic() + 20
    while len(history(api, broken)) < 2 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert [item["status"] for item in history(api, broken)] == ["cancelled", "failed"]
    assert next(item for item in history(api, broken)[1]["nodes"] if item["node_id"] == "joined")["message"]


def test_the_record_has_a_limit_and_never_stops_a_run(api, two_branches, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(run_history, "MAX_RUNS", 2)
    done = [ok(run(api, two_branches))["run_id"] for _ in range(3)]
    assert [item["run_id"] for item in history(api, two_branches)] == done[:0:-1]
    (file,) = (tmp_path / "work" / "Demo" / ".databroom" / "runs").glob("*.json")
    for text in ("{", json.dumps({"format": "other"}), json.dumps({"format": "databroom-runs", "version": 1,
                                                                   "runs": [3, {"run_id": "x"}]})):
        file.write_text(text, encoding="utf-8")
        assert history(api, two_branches) == []
    file.unlink()
    file.mkdir()  # it cannot be written
    assert ok(run(api, two_branches))["status"] == "success" and history(api, two_branches) == []


def test_the_record_goes_with_a_quick_session_that_becomes_a_project(api, data_dir, tmp_path):  # noqa: F811
    ok(api.post("/api/projects/quick-session", json={}))
    ok(api.post("/api/datasets/import", json={"path": str(data_dir / "loans.csv")}))
    workflow = ok(api.post("/api/workflows", json={"name": "Copy"}))["workflow"]
    document = workflow["document"]
    document["definition"].update(nodes=[node("s_loans", "source", source="loans"), node("out", "output", name="o")],
                                  edges=[edge("s_loans", "out")])
    workflow = put(api, workflow, document)
    ok(run(api, workflow))
    ok(api.post("/api/project/save-as", json={"parent": str(tmp_path / "work"), "name": "Kept"}))
    assert len(history(api, workflow)) == 1


def test_own_code_is_not_repeated_without_saying_it_can(api, totals, datasets):  # noqa: F811
    code = "import pandas as pd\n\n\ndef same(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n"
    document = get(api, totals["id"])["document"]
    document["definition"]["nodes"].append(
        {**node("mine", "custom", operation="custom_function", kwargs={"name": "same", "source": code}),
         "on_error": {"retries": 1}})
    document["definition"]["edges"].append(edge("s_loans", "mine"))
    workflow = put(api, get(api, totals["id"]), document)
    assert [(item["code"], item["node_id"]) for item in workflow["graph"]["issues"]] == [
        ("workflow_invalid_config", "mine")]


# -- a file that is not there --------------------------------------------------------------------------------

def test_a_missing_file_stops_the_run_unless_something_was_said_for_it(api, two_branches, data_dir):  # noqa: F811
    (data_dir / "loans.csv").rename(data_dir / "away.csv")
    assert failed(run(api, two_branches)) == (409, "source_missing") and history(api, two_branches) == []
    assert failed(run(api, two_branches, automatic=True)) == (409, "source_missing")
    url = f"/api/workflows/{two_branches['id']}/nodes/joined/inputs"
    assert ok(api.get(url))["problem"]["code"] == "source_missing"
    result = ok(run(api, changed(api, two_branches, "fail_branch")))
    loans = by_node(result)["s_loans"]
    assert result["status"] == "partial" and (loans["status"], loans["code"]) == ("failed", "source_missing")
    assert not result["stale"] and list(result["outputs"]) == ["everyone"]
    (data_dir / "away.csv").rename(data_dir / "loans.csv")
    assert old(api, two_branches) == {"s_loans", "joined", "by_segment", "out"}


def test_a_file_that_comes_back_changed_gives_a_current_result(api, two_branches, data_dir, out_dir,  # noqa: F811
                                                              monkeypatch):
    path, away = data_dir / "loans.csv", data_dir / "away.csv"
    path.rename(away)
    wait = executor._Run._waited

    def back(self, node_id, seconds):
        away.write_text(away.read_text(encoding="utf-8") + "4,20,400\n", encoding="utf-8")
        away.rename(path)
        return wait(self, node_id, 0)
    monkeypatch.setattr(executor._Run, "_waited", back)
    workflow = changed(api, two_branches, s_loans={"retries": 1})
    result = ok(run(api, workflow))
    assert result["status"] == "success" and not result["stale"] and old(api, workflow) == set()
    assert len(by_node(result)["s_loans"]["failures"]) == 1 and by_node(result)["s_loans"]["rows"] == 3
    assert ok(publish(api, workflow, result, out_dir))["written"]
    path.write_text("loan_id,client_id,balance\n1,10,900\n", encoding="utf-8")
    assert "s_loans" in old(api, workflow)
