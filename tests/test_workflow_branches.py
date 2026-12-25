"""Workflows that choose a branch and check tables: what the interface is told of the branches that did not run, of the
rules that are not met and of the rows that fail them."""

import pandas as pd
import pytest

from tests.test_workflow_runs import (build, by_node, data_dir, datasets, failed, get, inputs,  # noqa: F401
                                      names, node, ok, out_dir, publish, put, rows, run, runs)

ROWS = {"measure": "size", "type": "integer"}
FILLED = {"type": "table", "name": "rows", "expr": "n_rows > 0", "severity": "critical"}
SMALL = {"type": "range", "column": "balance", "max": 250}


def edge(origin, target, port="input", source_port="result"):
    return {"id": f"{origin}-{source_port}-{target}-{port}".replace(":", "_"),
            "from": {"node": origin, "port": source_port}, "to": {"node": target, "port": port}}


def source(ids, node_id="s_loans", name="loans"):
    return node(node_id, "source", source=ids[name])


def deciding(condition="n_rows > 100"):
    """An ``if`` that looks at how many loans there are."""
    return {**node("d", "if", condition=condition), "bindings": {"n_rows": ROWS}}


def renamed(node_id, name):
    return node(node_id, "operation", operation="rename_columns", kwargs={"mapping": {"balance": name}})


@pytest.fixture
def branches(api, datasets):  # noqa: F811
    """The loans, renamed in one way or another; only the second branch runs. Each one has its output."""
    return build(api, [source(datasets), deciding(), renamed("many", "large"), renamed("few", "small"),
                       node("one", "select"), node("out", "output", name="totals"),
                       node("out_many", "output", name="many")],
                 [edge("s_loans", "d", source_port="dataset"), edge("d", "many", source_port="true"),
                  edge("d", "few", source_port="false"), {**edge("many", "one", "inputs"), "order": 0},
                  {**edge("few", "one", "inputs"), "order": 1}, edge("one", "out"), edge("many", "out_many")])


def test_a_run_says_what_was_decided_and_what_did_not_run(api, branches):
    result = ok(run(api, branches))
    nodes = by_node(result)
    assert result["status"] == "success" and result["skipped_outputs"] == {"out_many": "many"}
    assert nodes["d"]["decision"] == {"port": "false", "also": []}
    assert nodes["many"]["status"] == nodes["out_many"]["status"] == "skipped"
    assert nodes["many"]["omitted_by"] == {"node": "d", "port": "false"}
    assert nodes["one"]["branches"] == {"used": ["few"], "missing": ["many"]}
    assert not any(item["stale"] for item in result["nodes"])
    assert failed(api.get(f"/api/workflows/{branches['id']}/runs/{result['run_id']}/rows",
                          params={"node": "many"})) == (422, "workflow_no_data")


def test_a_preview_shows_a_step_of_the_other_branch(api, branches):
    result = ok(run(api, branches, mode="preview", scope="until", targets=["many"]))
    shown = by_node(result)["many"]
    assert shown["status"] == "success" and shown["omitted_by"] == {"node": "d", "port": "false"}
    assert [column["name"] for column in rows(api, branches, result, "many")["columns"]][-1] == "large"


def test_the_columns_of_every_branch_are_told(api, branches):
    found = ok(inputs(api, branches, "one"))
    assert found["problem"] is None
    assert names(found) == [("inputs", "many", ["loan_id", "client_id", "large"]),
                            ("inputs", "few", ["loan_id", "client_id", "small"])]
    assert names(ok(inputs(api, branches, "many"))) == [("input", "d", ["loan_id", "client_id", "balance"])]
    assert runs(api, branches) == []


def test_what_did_not_run_is_not_written(api, branches, out_dir):  # noqa: F811
    result = ok(run(api, branches))
    (out_dir / "many.csv").write_text("before", encoding="utf-8")
    targets = {key: {"folder": str(out_dir), "name": name, "format": "csv"}
               for key, name in (("out", "totals"), ("out_many", "many"))}
    written = ok(api.post(f"/api/workflows/{branches['id']}/runs/{result['run_id']}/publish",
                          json={"targets": targets, "overwrite": True}))["written"]
    assert list(written) == ["out"]
    assert (out_dir / "many.csv").read_text(encoding="utf-8") == "before"
    assert failed(api.post(f"/api/workflows/{branches['id']}/runs/{result['run_id']}/datasets",
                           json={"datasets": [{"node": "out_many", "name": "many"}]})) == (422, "branch_not_chosen")


def test_a_linked_dataset_stays_as_it_was_when_its_branch_is_not_chosen(api, branches):
    document = branches["document"]
    document["definition"]["nodes"][1]["config"]["condition"] = "n_rows > 1"
    chosen = put(api, branches, document)
    result = ok(run(api, chosen))
    state = ok(api.post(f"/api/workflows/{chosen['id']}/runs/{result['run_id']}/datasets",
                        json={"datasets": [{"node": "out_many", "name": "many"}]}))
    dataset = state["published"][0]
    before = next(item for item in state["manifest"]["datasets"] if item["id"] == dataset)
    document["definition"]["nodes"][1]["config"]["condition"] = "n_rows > 100"
    put(api, chosen, document)
    refreshed = api.post(f"/api/datasets/{dataset}/refresh", json={})
    assert failed(refreshed) == (422, "branch_not_chosen")
    assert refreshed.json()["detail"]["details"] == {"node_id": "out_many", "decision": "d"}
    after = ok(api.get("/api/project"))["manifest"]
    assert next(item for item in after["datasets"] if item["id"] == dataset) == before
    assert after["sources"][before["source"]] == state["manifest"]["sources"][before["source"]]


@pytest.mark.parametrize("node_id, code", [("d", "workflow_invalid_request"), ("out", "workflow_invalid_request"),
                                           ("many", "branch_not_chosen")])
def test_what_cannot_be_frozen(api, branches, node_id, code):
    asked = f"/api/workflows/{branches['id']}/nodes/{node_id}/snapshot"
    assert failed(api.post(asked, json={"revision": branches["revision"]})) == (422, code)
    ok(run(api, branches))  # nor from a run
    assert failed(api.post(asked, json={"revision": branches["revision"]})) == (422, code)
    ok(api.post(f"/api/workflows/{branches['id']}/nodes/one/snapshot", json={"revision": branches["revision"]}))


@pytest.fixture
def checked(api, datasets):  # noqa: F811
    """The loans with two rules: they are there, and none is larger than 250 (one of the two is)."""
    def make(limits):
        return build(api, [source(datasets), {**node("a", "assert", checks=[FILLED, {**SMALL, "limits": limits}]),
                                              "bindings": {"n_rows": ROWS}},
                           node("out", "output", name="totals"), node("report", "output", name="report")],
                     [edge("s_loans", "a", source_port="dataset"), edge("a", "out", source_port="data"),
                      edge("a", "report", source_port="report")])
    return make


def failing(api, workflow, result, **params):
    return api.get(f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/failing-rows",
                   params={"node": "a", **params})


def test_a_rule_that_warns(api, checked):
    workflow = checked({"warning": 0, "critical": 60})
    result = ok(run(api, workflow))
    found = by_node(result)["a"]
    assert result["status"] == found["status"] == "success"
    assert [(item["name"], item["passed"], item["severity"], item["n_failed"]) for item in found["checks"]] == [
        ("rows", True, None, None), (found["checks"][1]["name"], False, "warning", 1)]
    assert [item["code"] for item in found["warnings"]] == ["check_warning"]
    shown = ok(failing(api, workflow, result, check=1))
    assert shown["total"] == 1 and shown["rows"] == [[3, 10, 300]]
    assert ok(failing(api, workflow, result, check=1, offset=1))["rows"] == []
    assert failed(failing(api, workflow, result, check=0)) == (422, "workflow_invalid_request")
    assert failed(failing(api, workflow, result, check=9)) == (422, "workflow_invalid_request")
    assert rows(api, workflow, result, "report")["total"] == 2


def test_a_critical_rule_stops_the_run_and_still_says_everything(api, checked):
    workflow = checked({"critical": 0})
    result = ok(run(api, workflow))
    found = by_node(result)["a"]
    assert (found["status"], found["code"]) == ("failed", "workflow_checks_failed")
    assert [item["severity"] for item in found["checks"]] == [None, "critical"]
    assert ok(failing(api, workflow, result, check=1))["rows"] == [[3, 10, 300]]
    kept = ok(api.get(f"/api/workflows/{workflow['id']}/history"))[0]
    assert by_node(kept)["a"]["checks"] == found["checks"]
    shown = by_node(ok(run(api, workflow, mode="preview")))["a"]  # a preview marks it and goes on
    assert shown["status"] == "success" and [item["code"] for item in shown["warnings"]] == ["checks_failed"]


def test_the_columns_of_a_report(api, checked):
    workflow = checked({"critical": 0})
    assert names(ok(inputs(api, workflow, "out"))) == [("input", "a", ["loan_id", "client_id", "balance"])]
    report = ok(inputs(api, workflow, "report"))["inputs"][0]
    assert {"check", "severity", "n_failed"} <= {column["name"] for column in report["columns"]}


def test_a_value_of_a_parameter_without_a_case_is_told(api, datasets):  # noqa: F811
    workflow = build(api, [source(datasets), {**node("d", "switch", mode="value", cases=[{"id": "a", "values": ["x"]}]),
                                              "bindings": {"value": {"parameter": "kind"}}}],
                     [edge("s_loans", "d", source_port="dataset")])
    document = get(api, workflow["id"])["document"]
    document["definition"]["parameters"] = [{"id": "kind", "type": "string", "default": "x", "choices": ["x", "y"]}]
    graph = put(api, workflow, document)["graph"]
    assert graph["issues"] == []
    notice, = graph["notices"]
    assert (notice["code"], notice["node_id"], notice["details"]) == (
        "workflow_choices_without_case", "d", {"values": ["y"]})


def test_the_catalog_says_what_the_new_steps_offer(api):
    kinds = {item["kind"]: item for item in ok(api.get("/api/workflow-catalog"))["nodes"]}
    assert "size" in str(kinds["if"]["measures"]) and kinds["switch"]["modes"]
    assert [port["name"] for port in kinds["assert"]["outputs"]] == ["data", "report"]
    assert {item["type"] for item in kinds["assert"]["checks"]} >= {"not_null", "range", "table"}
    assert kinds["assert"]["severities"] == ["info", "warning", "critical"]
    assert pd.Series(kinds["assert"]["severities"]).is_unique


def test_a_condition_being_written_says_the_names_that_need_a_value(api, branches):
    document = get(api, branches["id"])["document"]
    decision = next(item for item in document["definition"]["nodes"] if item["id"] == "d")
    decision["config"]["condition"] = "n_rows > limit"
    graph = ok(api.post("/api/workflows/check", json={"document": document}))
    assert graph["bindings"]["d"]["names"] == ["limit", "n_rows"]
    assert [(issue["code"], issue["node_id"]) for issue in graph["issues"]] == [("workflow_invalid_config", "d")]
