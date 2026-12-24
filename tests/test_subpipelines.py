"""Subpipeline and custom nodes: a node keeps its own copy of what it runs, and nobody's code runs without the trust of
this computer."""

import json
import shutil
from pathlib import Path

import pytest
from databroom import workflow as core_workflow

from tests.test_workflow_runs import build, by_node, edge, node, ok, failed, put, rows, run

LOANS = "loan_id,client_id,balance\n1,10,100\n2,20,200\n3,10,300\n"
CLIENTS = "client_id,segment\n10,Retail\n20,Commercial\n"

DOUBLE = '''import pandas as pd

def double(df: pd.DataFrame, factor: int = 2) -> pd.DataFrame:
    """Double the balance."""
    df["balance"] = df["balance"] * factor
    return df
'''


@pytest.fixture
def project(api, tmp_path):
    """A project with the two files: ``(its folder, {name: dataset id})``."""
    data = tmp_path / "data"
    data.mkdir()
    (data / "loans.csv").write_text(LOANS, encoding="utf-8")
    (data / "clients.csv").write_text(CLIENTS, encoding="utf-8")
    folder = Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))["path"])
    ids = {}
    for name in ("loans", "clients"):
        state = ok(api.post("/api/datasets/import", json={"path": str(data / f"{name}.csv")}))
        ids[name] = state["manifest"]["datasets"][-1]["id"]
    return folder, ids


def step(api, dataset_id, function, **kwargs):
    return ok(api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs}))


def taken(api, **source):
    return ok(api.post("/api/workflows/subpipelines", json=source))


def through(api, dataset_id, config, kind="subpipeline"):
    """A workflow: the dataset without its history -> the node -> the output "out"."""
    return build(api, [
        node("s_in", "source", source=dataset_id, state="original"), {"id": "n", "kind": kind, "config": config},
        node("out", "output", name="result"),
    ], [edge("s_in", "n"), edge("n", "out")])


def result_of(api, workflow):
    result = ok(run(api, workflow))
    assert result["status"] == "success", result["nodes"]
    return sorted(rows(api, workflow, result, "out")["rows"])


def test_the_history_of_a_dataset_becomes_a_subpipeline_of_its_own(api, project):
    folder, ids = project
    step(api, ids["loans"], "filter_rows", where="balance > 150")
    made = taken(api, dataset=ids["loans"])
    assert made["label"] == "loans" and made["warnings"] == []
    assert [item["function"] for item in made["pipeline"]["steps"]] == ["filter_rows"]
    workflow = through(api, ids["loans"], {"pipeline": made["pipeline"]})
    before = result_of(api, workflow)
    assert [row[0] for row in before] == [2, 3]

    step(api, ids["loans"], "filter_rows", where="balance > 250")  # the history it came from changes
    assert result_of(api, workflow) == before


def test_the_datasets_it_reads_are_kept_with_the_workflow(api, project, tmp_path):
    folder, ids = project
    state = step(api, ids["loans"], "join", other=ids["clients"], on=["client_id"])
    snapshot = state["manifest"]["snapshots"][0]
    made = taken(api, dataset=ids["loans"])
    pinned = made["pipeline"]["datasets"][snapshot["alias"]]
    assert pinned["sha256"] == snapshot["sha256"] and pinned["path"] == f"snapshots/{snapshot['sha256']}.parquet"
    assert (folder / "workflows" / pinned["path"]).is_file()
    workflow = through(api, ids["loans"], {"pipeline": made["pipeline"]})
    before = result_of(api, workflow)
    assert len(before) == 3

    ok(api.delete(f"/api/datasets/{ids['loans']}"))  # the dataset and its snapshot go away
    ok(api.delete(f"/api/snapshots/{snapshot['id']}"))
    ok(api.post("/api/project/save"))
    assert not (folder / snapshot["path"]).exists()
    assert (folder / "workflows" / pinned["path"]).is_file()

    ok(api.post(f"/api/workflows/{workflow['id']}/export", json={"folder": str(tmp_path)}))
    exported = core_workflow.load_workflow(tmp_path / "Totals.json")
    kept = next(item for item in exported.nodes if item["id"] == "n")["config"]["pipeline"]["datasets"]
    beside = f"Totals_snapshots/{snapshot['sha256']}.parquet"  # it goes with the file, wherever that is taken
    assert kept[snapshot["alias"]]["path"] == beside and (tmp_path / beside).is_file()
    with_source = exported.document
    with_source["definition"]["nodes"][0]["config"] = {"source": "loans"}
    alone = core_workflow.run_workflow(core_workflow.parse_workflow(with_source),
                                       inputs={"loans": str(tmp_path / "data" / "loans.csv")}, base_dir=tmp_path)
    assert alone.status == "success" and len(alone.data("out")) == 3


def test_a_saved_pipeline_is_copied_into_the_node(api, project):
    folder, ids = project
    step(api, ids["loans"], "join", other=ids["clients"], on=["client_id"])
    step(api, ids["loans"], "filter_rows", where="balance > 150")
    state = ok(api.post("/api/pipelines", json={"dataset_id": ids["loans"], "name": "enrich"}))
    saved = state["manifest"]["pipelines"][0]
    made = taken(api, pipeline=saved["id"])
    assert made["label"] == "enrich"
    workflow = through(api, ids["loans"], {"pipeline": made["pipeline"]})
    before = result_of(api, workflow)
    assert [row[0] for row in before] == [2, 3]

    (folder / saved["path"]).unlink()  # the file it came from, and the snapshot copies beside it
    shutil.rmtree(folder / "pipelines" / "enrich_snapshots")
    assert result_of(api, workflow) == before


def test_what_cannot_be_a_subpipeline_is_refused(api, project):
    _, ids = project
    assert failed(api.post("/api/workflows/subpipelines", json={})) == (422, "invalid_request")
    assert failed(api.post("/api/workflows/subpipelines",
                           json={"dataset": ids["loans"], "pipeline": "x"})) == (422, "invalid_request")
    assert failed(api.post("/api/workflows/subpipelines", json={"dataset": ids["loans"]})) == (409, "no_steps")
    assert failed(api.post("/api/workflows/subpipelines", json={"pipeline": "nothing"}))[0] == 404


def test_steps_that_depend_on_row_positions_are_warned(api, project):
    _, ids = project
    step(api, ids["loans"], "remove_rows", rows=[0])
    assert [item["code"] for item in taken(api, dataset=ids["loans"])["warnings"]] == ["remove_rows"]


def test_a_chain_of_nodes_becomes_a_subpipeline(api, project):
    _, ids = project
    workflow = build(api, [
        node("s_in", "source", source=ids["loans"]),
        node("big", "operation", operation="filter_rows", kwargs={"where": "balance > 150"}),
        node("unique", "operation", operation="drop_duplicates"), node("out", "output", name="result"),
    ], [edge("s_in", "big"), edge("big", "unique"), edge("unique", "out")])
    before = result_of(api, workflow)
    made = ok(api.post("/api/workflows/collapse",
                       json={"document": workflow["document"], "nodes": ["big", "unique"], "label": "Clean"}))
    new = next(item for item in made["document"]["definition"]["nodes"] if item["id"] == made["node_id"])
    assert new["kind"] == "subpipeline" and new["label"] == "Clean"
    assert get_of(api, workflow) == workflow["document"]  # nothing is saved by asking
    assert result_of(api, put(api, workflow, made["document"])) == before
    assert failed(api.post("/api/workflows/collapse", json={"document": workflow["document"],
                                                            "nodes": ["s_in", "big"]})) == (422, "workflow_not_linear")


def get_of(api, workflow):
    return ok(api.get(f"/api/workflows/{workflow['id']}"))["document"]


def function(source=DOUBLE):
    return {"operation": "custom_function", "kwargs": {"name": "double", "source": source, "params": {}}}


def test_code_in_a_workflow_runs_only_after_it_is_trusted_here(api, project, tmp_path, monkeypatch):
    _, ids = project
    marker = tmp_path / "ran.txt"
    source = DOUBLE.replace('    df["balance"]', f'    open({str(marker)!r}, "a").write("x")\n    df["balance"]')
    workflow = through(api, ids["loans"], function(source), kind="custom")
    listed = workflow["graph"]["untrusted"]
    assert [(item["node_id"], item["name"]) for item in listed] == [("n", "double")]
    assert listed[0]["source"] == source

    refused = ok(run(api, workflow))
    assert refused["status"] == "failed" and by_node(refused)["n"]["code"] == "untrusted_code"
    assert by_node(refused)["n"]["details"]["functions"][0]["sha256"] == listed[0]["sha256"]
    ok(api.get(f"/api/workflows/{workflow['id']}/nodes/out/inputs"))
    assert not marker.exists()

    ok(api.post("/api/custom/trust", json={"sha256": [listed[0]["sha256"]]}))
    assert ok(api.get(f"/api/workflows/{workflow['id']}"))["graph"]["untrusted"] == []
    assert [row[2] for row in result_of(api, workflow)] == [200, 400, 600]

    monkeypatch.setenv("DATABROOM_GUI_CONFIG_DIR", str(tmp_path / "other"))  # trust is of this computer
    marker.unlink()
    assert ok(run(api, workflow))["status"] == "failed" and not marker.exists()  # not even from the cache


def test_importing_a_workflow_does_not_run_its_code(api, project, tmp_path):
    marker = tmp_path / "ran.txt"
    source = f"open({str(marker)!r}, 'a').write('x')\n" + DOUBLE
    step_of = {"function": "custom_function", "kwargs": {"name": "double", "source": source, "params": {}}}
    document = core_workflow.new_workflow("Theirs").document
    document["definition"]["nodes"] = [
        {"id": "s", "kind": "source", "config": {"source": "loans"}},
        {"id": "f", "kind": "custom", "config": function(source)},
        {"id": "p", "kind": "subpipeline", "config": {"pipeline": {"format": "databroom-pipeline", "version": 2,
                                                                  "steps": [step_of]}}},
    ]
    document["definition"]["edges"] = [{"id": "e1", "from": {"node": "s", "port": "dataset"},
                                        "to": {"node": "f", "port": "input"}},
                                       {"id": "e2", "from": {"node": "f", "port": "result"},
                                        "to": {"node": "p", "port": "input"}}]
    (tmp_path / "theirs.json").write_text(json.dumps(document), encoding="utf-8")
    state = ok(api.post("/api/workflows/import", json={"path": str(tmp_path / "theirs.json")}))
    assert [item["node_id"] for item in state["workflow"]["graph"]["untrusted"]] == ["f", "p"]
    assert not marker.exists()
