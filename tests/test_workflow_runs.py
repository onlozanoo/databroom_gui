"""Running a project's workflows: its datasets are the sources, with their current history, Core does the work, and only
a complete, current run is written to files."""

import threading
import time

import pandas as pd
import pytest
from databroom import workflow as core_workflow
from databroom.workflow import executor

from databroom_gui.services import tasks as task_service

TASK = {"X-Databroom-Task": "1"}
LOANS = "loan_id,client_id,balance\n1,10,100\n2,20,200\n3,10,300\n"
CLIENTS = "client_id,segment\n10,Retail\n20,Commercial\n"


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def failed(response):
    return response.status_code, response.json()["detail"]["code"]


@pytest.fixture
def data_dir(tmp_path):
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "loans.csv").write_text(LOANS, encoding="utf-8")
    (folder / "clients.csv").write_text(CLIENTS, encoding="utf-8")
    return folder


@pytest.fixture
def out_dir(tmp_path):
    folder = tmp_path / "out"
    folder.mkdir()
    return folder


@pytest.fixture
def datasets(api, tmp_path, data_dir):
    """A project with the two files, the loans without the first one: ``{name: dataset id}``."""
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))
    ids = {}
    for name in ("loans", "clients"):
        state = ok(api.post("/api/datasets/import", json={"path": str(data_dir / f"{name}.csv")}))
        ids[name] = state["manifest"]["datasets"][-1]["id"]
    ok(api.post(f"/api/datasets/{ids['loans']}/steps",
                json={"function": "filter_rows", "kwargs": {"where": "balance > 150"}}))
    return ids


def node(node_id, kind, **config):
    return {"id": node_id, "kind": kind, "config": config}


def edge(origin, target, port="input"):
    source_port = "dataset" if origin.startswith("s_") else "result"
    return {"id": f"{origin}-{target}-{port}", "from": {"node": origin, "port": source_port},
            "to": {"node": target, "port": port}}


def build(api, nodes, edges):
    """A new workflow of the project with that graph."""
    workflow = ok(api.post("/api/workflows", json={"name": "Totals"}))["workflow"]
    document = workflow["document"]
    document["definition"].update(nodes=nodes, edges=edges)
    return put(api, workflow, document)


def put(api, workflow, document):
    body = {"document": document, "revision": workflow["revision"]}
    return ok(api.put(f"/api/workflows/{workflow['id']}", json=body))["workflow"]


@pytest.fixture
def totals(api, datasets):
    """Balance by segment. The loans are named by the dataset's id and the clients by its name."""
    return build(api, [
        node("s_loans", "source", source=datasets["loans"]), node("s_clients", "source", source="clients"),
        node("joined", "combine", operation="join", kwargs={"on": ["client_id"]}),
        node("by_segment", "operation", operation="aggregate",
             kwargs={"group_by": ["segment"], "aggs": [{"column": "balance", "func": "sum", "alias": "total"}]}),
        node("out", "output", name="totals"),
    ], [edge("s_loans", "joined", "left"), edge("s_clients", "joined", "right"), edge("joined", "by_segment"),
        edge("by_segment", "out")])


def run(api, workflow, headers=None, **body):
    return api.post(f"/api/workflows/{workflow['id']}/run", headers=headers or {},
                    json={"revision": workflow["revision"], **body})


def runs(api, workflow):
    return ok(api.get(f"/api/workflows/{workflow['id']}/runs"))


def rows(api, workflow, result, node_id, **params):
    return ok(api.get(f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/rows",
                      params={"node": node_id, **params}))


def get(api, workflow_id):
    return ok(api.get(f"/api/workflows/{workflow_id}"))


def publish(api, workflow, result, folder, name="totals", fmt="csv", **extra):
    return api.post(f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/publish",
                    json={"targets": {"out": {"folder": str(folder), "name": name, "format": fmt}}, **extra})


def by_node(result):
    return {item["node_id"]: item for item in result["nodes"]}


def totals_of(api, workflow, result):
    return sorted(rows(api, workflow, result, "out")["rows"])


def test_a_run_uses_the_current_state_of_the_datasets(api, totals):
    result = ok(run(api, totals))
    assert (result["status"], result["mode"], result["stale"]) == ("success", "full", False)
    assert result["revision"] == totals["revision"] and result["outputs"] == {"out": "totals"}
    assert totals_of(api, totals, result) == [["Commercial", 200], ["Retail", 300]]  # without the loan of 100
    table = rows(api, totals, result, "joined", offset=1, limit=1)
    assert table["total"] == 2 and table["offset"] == 1 and len(table["rows"]) == 1
    assert [column["name"] for column in table["columns"]] == ["loan_id", "client_id", "balance", "segment"]


def test_a_source_can_ignore_the_history_of_its_dataset(api, totals):
    document = totals["document"]
    document["definition"]["nodes"][0]["config"]["state"] = "original"
    changed = put(api, totals, document)
    assert totals_of(api, changed, ok(run(api, changed))) == [["Commercial", 200], ["Retail", 400]]


def test_part_of_a_workflow_can_be_run(api, totals):
    result = ok(run(api, totals, scope="until", targets=["joined"]))
    assert set(by_node(result)) == {"s_loans", "s_clients", "joined"} and result["outputs"] == {}


def test_a_preview_is_kept_apart_and_never_written(api, totals, out_dir):
    full = ok(run(api, totals))
    preview = ok(run(api, totals, mode="preview", sample_rows=1))
    assert by_node(preview)["out"]["sample"] and not by_node(full)["out"]["sample"]
    assert rows(api, totals, preview, "out")["sample"]
    assert [item["mode"] for item in runs(api, totals)] == ["full", "preview"]
    assert failed(publish(api, totals, preview, out_dir)) == (422, "workflow_not_publishable")
    assert list(out_dir.iterdir()) == []
    newer = ok(run(api, totals))
    assert [item["run_id"] for item in runs(api, totals)] == [newer["run_id"], preview["run_id"]]
    response = api.get(f"/api/workflows/{totals['id']}/runs/{full['run_id']}/rows", params={"node": "out"})
    assert failed(response) == (404, "run_not_found")


def test_publishing_writes_the_outputs_and_protects_what_was_read(api, totals, out_dir, data_dir):
    result = ok(run(api, totals))
    written = ok(publish(api, totals, result, out_dir))["written"]
    assert written == {"out": str(out_dir / "totals.csv")}
    assert sorted(pd.read_csv(out_dir / "totals.csv")["total"]) == [200, 300]
    assert failed(publish(api, totals, result, out_dir)) == (422, "workflow_file_exists")
    ok(publish(api, totals, result, out_dir, overwrite=True))
    response = publish(api, totals, result, data_dir, name="loans", overwrite=True)
    assert failed(response) == (422, "workflow_protected_path")
    assert (data_dir / "loans.csv").read_text(encoding="utf-8") == LOANS
    assert failed(publish(api, totals, result, out_dir, fmt="doc")) == (422, "invalid_format")
    assert failed(publish(api, totals, result, out_dir / "gone")) == (404, "not_found")
    assert failed(publish(api, totals, result, out_dir, name="../x")) == (400, "invalid_name")


def test_a_run_gets_old_when_what_made_it_changes(api, totals, datasets, out_dir, data_dir):
    result = ok(run(api, totals))
    document = totals["document"]
    document["presentation"]["positions"] = {"joined": {"x": 1, "y": 2}}
    moved = put(api, totals, document)
    assert not runs(api, moved)[0]["stale"]  # where the nodes are changes no result
    ok(api.post(f"/api/datasets/{datasets['loans']}/steps",
                json={"function": "filter_rows", "kwargs": {"where": "balance > 250"}}))
    assert runs(api, moved)[0]["stale"]
    assert failed(publish(api, moved, result, out_dir)) == (409, "run_stale")
    result = ok(run(api, moved))
    assert not result["stale"] and totals_of(api, moved, result) == [["Retail", 300]]
    (data_dir / "clients.csv").write_text("client_id,segment\n10,Private\n", encoding="utf-8")
    assert runs(api, moved)[0]["stale"]
    result = ok(run(api, moved))
    document = moved["document"]
    document["definition"]["nodes"][2]["config"]["kwargs"]["how"] = "inner"
    changed = put(api, moved, document)
    assert runs(api, changed)[0]["stale"]


def test_a_source_that_is_not_a_dataset_stops_before_running(api, totals):
    document = totals["document"]
    document["definition"]["nodes"][1]["config"]["source"] = "nobody"
    changed = put(api, totals, document)
    response = run(api, changed)
    assert failed(response) == (422, "workflow_unresolved_source")
    assert response.json()["detail"]["details"]["node_id"] == "s_clients"
    assert runs(api, changed) == []


def test_an_outdated_revision_is_not_run(api, totals):
    document = totals["document"]
    document["name"] = "Another"
    put(api, totals, document)
    assert failed(run(api, totals)) == (409, "revision_conflict")


def test_a_failing_node_is_reported_in_the_run(api, totals, out_dir):
    document = totals["document"]
    document["definition"]["nodes"][3]["config"]["kwargs"]["group_by"] = ["nope"]
    changed = put(api, totals, document)
    result = ok(run(api, changed))
    node_run = by_node(result)["by_segment"]
    assert result["status"] == "failed" and node_run["code"] == "workflow_execution_failed"
    assert "nope" in node_run["message"] and by_node(result)["out"]["status"] == "blocked"
    assert failed(publish(api, changed, result, out_dir)) == (422, "workflow_not_publishable")


def test_a_function_that_is_not_trusted_does_not_run(api, totals, datasets, monkeypatch):
    source = ("import pandas as pd\n\n\ndef double(df: pd.DataFrame):\n"
              "    return df.assign(balance=df['balance'] * 2)\n")
    ok(api.post("/api/custom", json={"source": source}))  # what is saved here is trusted here
    ok(api.post(f"/api/datasets/{datasets['loans']}/steps",
                json={"function": "custom_function", "kwargs": {"name": "double", "params": {}}}))
    with monkeypatch.context() as context:
        context.setattr("databroom_gui.projects.trust.is_function_trusted", lambda digest: False)
        result = ok(run(api, totals))
    node_run = by_node(result)["s_loans"]
    assert result["status"] == "failed" and node_run["code"] == "untrusted_code"
    assert node_run["details"]["functions"][0]["name"] == "double"
    assert totals_of(api, totals, ok(run(api, totals))) == [["Commercial", 400], ["Retail", 600]]


def test_a_cancelled_run_ends_as_a_cancelled_task(api, totals, monkeypatch):
    kept = ok(run(api, totals, mode="preview"))
    monkeypatch.setattr(task_service, "QUICK_SECONDS", 0.2)
    entered, release = threading.Event(), threading.Event()
    original = executor.load_source

    def held(*args, **kwargs):
        entered.set()
        assert release.wait(10)
        return original(*args, **kwargs)

    monkeypatch.setattr(executor, "load_source", held)
    response = run(api, totals, headers=TASK)
    assert response.status_code == 202 and entered.wait(10)
    task = response.json()["task"]
    assert task["kind"] == "workflow" and task["name"] == "Totals"
    ok(api.get("/api/project"))  # the app keeps working meanwhile
    ok(api.post(f"/api/tasks/{task['id']}/cancel"))
    release.set()
    deadline = time.time() + 10
    while ok(api.get(f"/api/tasks/{task['id']}"))["status"] in ("running", "cancelling"):
        assert time.time() < deadline
        time.sleep(0.05)
    assert ok(api.get(f"/api/tasks/{task['id']}"))["status"] == "cancelled"
    assert [item["run_id"] for item in runs(api, totals)] == [kept["run_id"]]  # it changed nothing


def test_closing_or_removing_forgets_the_runs(api, totals, tmp_path):
    ok(run(api, totals))
    ok(api.delete(f"/api/workflows/{totals['id']}"))
    assert failed(api.get(f"/api/workflows/{totals['id']}/runs")) == (404, "workflow_not_found")
    ok(api.post("/api/projects", params={"discard": "true"},
                json={"parent": str(tmp_path / "work"), "name": "Other", "discard": True}))
    assert api.app.state.session._runs == {}


def test_an_export_never_replaces_a_workflow_file(api, totals, datasets, tmp_path):
    ok(api.post("/api/project/save"))
    folder = tmp_path / "work" / "Demo" / "workflows"
    response = api.post(f"/api/datasets/{datasets['clients']}/export",
                        json={"folder": str(folder), "name": totals["id"], "format": "json", "overwrite": True})
    assert failed(response) == (409, "protected_file")


def test_an_exported_workflow_runs_in_core_with_the_same_data(api, totals, out_dir, data_dir):
    written = ok(api.post(f"/api/workflows/{totals['id']}/export", json={"folder": str(out_dir)}))["written"]
    loaded = core_workflow.load_workflow(written)
    result = core_workflow.run_workflow(loaded, base_dir=out_dir)  # no inputs: it says where its data is
    assert sorted(result.data("out")["total"]) == [200, 300]
    (data_dir / "may.csv").write_text("loan_id,client_id,balance\n7,10,100\n8,10,900\n", encoding="utf-8")
    other = core_workflow.run_workflow(loaded, inputs={"s_loans": str(data_dir / "may.csv")}, base_dir=out_dir)
    assert list(other.data("out")["total"]) == [900]  # the history of the dataset runs on the new file
    assert "definition" not in get(api, totals["id"])["document"]["definition"]["nodes"][0]["config"]


def inputs(api, workflow, node_id, **params):
    return api.get(f"/api/workflows/{workflow['id']}/nodes/{node_id}/inputs", params=params)


def names(found):
    return [(item["port"], item["node"], item["columns"] and [column["name"] for column in item["columns"]])
            for item in found["inputs"]]


def test_the_columns_that_reach_a_node_are_told_for_its_forms(api, totals):
    joined = ok(inputs(api, totals, "joined"))
    assert names(joined) == [("left", "s_loans", ["loan_id", "client_id", "balance"]),
                             ("right", "s_clients", ["client_id", "segment"])]
    assert joined["problem"] is None
    assert names(ok(inputs(api, totals, "by_segment"))) == [
        ("input", "joined", ["loan_id", "client_id", "balance", "segment"])]
    assert ok(inputs(api, totals, "s_loans")) == {"inputs": [], "problem": None, "engine": None}
    assert runs(api, totals) == []  # asking runs nothing that is kept
    assert failed(inputs(api, totals, "gone")) == (404, "not_found")


def test_the_columns_are_unknown_while_what_is_before_cannot_run(api, totals):
    document = totals["document"]
    del document["definition"]["nodes"][2]["config"]["kwargs"]["on"]
    document["definition"]["nodes"][2]["config"]["kwargs"]["left_on"] = ["nothing"]
    broken = put(api, totals, document)
    found = ok(inputs(api, broken, "by_segment"))
    assert names(found) == [("input", "joined", None)]
    assert found["problem"]["node_id"] == "joined" and found["problem"]["message"]
    # the node itself may still be wrong: what reaches it does not depend on it
    assert names(ok(inputs(api, broken, "joined")))[0][2] == ["loan_id", "client_id", "balance"]


def test_a_column_query_does_not_run_code_this_computer_does_not_trust(api, totals, datasets, monkeypatch):
    source = ("import pandas as pd\n\n\ndef flag(df: pd.DataFrame):\n"
              "    return df.assign(flag=1)\n")
    ok(api.post("/api/custom", json={"source": source}))
    ok(api.post(f"/api/datasets/{datasets['loans']}/steps",
                json={"function": "custom_function", "kwargs": {"name": "flag", "params": {}}}))
    with monkeypatch.context() as context:
        context.setattr("databroom_gui.projects.trust.is_function_trusted", lambda digest: False)
        found = ok(inputs(api, totals, "by_segment"))
    assert names(found) == [("input", "joined", None)]
    assert found["problem"]["code"] == "untrusted_code"
    assert "flag" in names(ok(inputs(api, totals, "by_segment")))[0][2]
