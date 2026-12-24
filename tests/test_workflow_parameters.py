"""Parameters of a workflow in a project: the values of the project and of the computer, those of one run, and what is
old after each change. Core checks and applies them."""

import json

import pytest
from databroom import workflow as core_workflow
from test_workflow_runs import (  # noqa: F401  (fixtures)
    by_node, build, data_dir, datasets, edge, failed, get, node, ok, out_dir, publish, put, rows, run, runs)

from databroom_gui.config import config_dir

MIN = {"id": "min_balance", "type": "float", "default": 100}


def declared(api, workflow, *parameters):
    document = workflow["document"]
    document["definition"]["parameters"] = list(parameters)
    return put(api, workflow, document)


@pytest.fixture
def filtered(api, datasets):  # noqa: F811
    """The loans of more than ``min_balance``, and all of them apart."""
    over = {**node("over", "operation", operation="filter_rows", kwargs={"where": "balance > low"}),
            "bindings": {"low": {"parameter": "min_balance"}}}
    workflow = build(api, [node("s_loans", "source", source="loans"), over, node("out", "output", name="totals"),
                           node("all", "output", name="all")],
                     [edge("s_loans", "over"), edge("over", "out"), edge("s_loans", "all")])
    return declared(api, workflow, MIN)


def project_values(api, *parameters):
    return api.patch("/api/project", json={"parameters": list(parameters)})


def global_values(api, *parameters):
    return api.put("/api/settings/parameters", json={"parameters": list(parameters)})


def loans_of(api, workflow, result, node_id="out"):
    return [row[0] for row in rows(api, workflow, result, node_id)["rows"]]


def stale(result):
    return sorted(node_id for node_id, item in by_node(result).items() if item["stale"])


def worth(workflow):
    return {item["id"]: (item["value"], item["level"], item["code"]) for item in workflow["graph"]["parameters"]}


def test_a_run_with_other_values(api, filtered):
    own = ok(run(api, filtered))
    assert loans_of(api, filtered, own) == [2, 3] and own["parameters"] == [
        {"id": "min_balance", "type": "float", "value": 100, "level": "workflow"}]
    other = ok(run(api, filtered, parameters={"min_balance": 250}))
    assert loans_of(api, filtered, other) == [3] and by_node(other)["over"]["values"] == {"low": 250}
    assert other["parameters"][0]["level"] == "run" and not other["stale"]
    assert get(api, filtered["id"])["revision"] == filtered["revision"]  # nothing of the workflow changed
    record = ok(api.get(f"/api/workflows/{filtered['id']}/history"))
    assert [item["parameters"][0]["value"] for item in record] == [250, 100]


def test_what_a_run_with_other_values_gave_can_be_written(api, filtered, out_dir):  # noqa: F811
    result = ok(run(api, filtered, parameters={"min_balance": 250}))
    ok(publish(api, filtered, result, out_dir))
    assert (out_dir / "totals.csv").read_text(encoding="utf-8").split() == ["loan_id,client_id,balance", "3,10,300"]


@pytest.mark.parametrize("parameters, code", [
    ({"nope": 1}, "workflow_unknown_parameter"), ({"min_balance": "250"}, "workflow_incompatible_type"),
    ({"min_balance": -1}, "workflow_invalid_value"), ({"fixed": 2}, "workflow_locked_parameter")])
def test_a_wrong_value_for_a_run(api, filtered, parameters, code):
    workflow = declared(api, filtered, {**MIN, "min": 0}, {"id": "fixed", "type": "integer", "default": 1,
                                                           "locked": True})
    assert failed(run(api, workflow, parameters=parameters)) == (422, code) and runs(api, workflow) == []


def test_the_value_comes_from_the_nearest_level(api, filtered):
    workflow = declared(api, filtered, {"id": "min_balance", "type": "float"})
    assert worth(workflow) == {"min_balance": (None, None, "workflow_missing_parameter")}
    assert workflow["graph"]["issues"] == []  # as a source without data, it is not a problem of the graph
    assert failed(run(api, workflow)) == (422, "workflow_missing_parameter")
    assert loans_of(api, workflow, ok(run(api, workflow, parameters={"min_balance": 250}))) == [3]
    ok(global_values(api, {**MIN, "default": 250}))
    assert worth(get(api, workflow["id"])) == {"min_balance": (250, "global", None)}
    assert loans_of(api, workflow, ok(run(api, workflow))) == [3]
    ok(project_values(api, {**MIN, "default": 200}))
    result = ok(run(api, workflow))
    assert loans_of(api, workflow, result) == [3] and result["parameters"][0]["level"] == "project"
    assert worth(declared(api, get(api, workflow["id"]), MIN)) == {"min_balance": (100, "workflow", None)}


def test_a_value_of_another_type_outside(api, filtered):
    workflow = declared(api, filtered, {"id": "min_balance", "type": "float"})
    ok(project_values(api, {"id": "min_balance", "type": "string", "default": "100"}))
    assert worth(get(api, workflow["id"]))["min_balance"][2] == "workflow_incompatible_type"
    assert failed(run(api, workflow)) == (422, "workflow_incompatible_type")


def test_a_change_of_value_makes_old_what_uses_it(api, filtered):
    workflow = declared(api, filtered, {"id": "min_balance", "type": "float"}, {"id": "other", "type": "integer"})
    ok(project_values(api, MIN))
    assert stale(ok(run(api, workflow))) == []
    ok(project_values(api, MIN, {"id": "other", "type": "integer", "default": 1}))  # nothing uses it
    assert stale(runs(api, workflow)[0]) == []
    ok(global_values(api, {**MIN, "default": 7}))  # the project's is nearer
    assert stale(runs(api, workflow)[0]) == []
    ok(project_values(api, {**MIN, "default": 150}))
    assert stale(runs(api, workflow)[0]) == ["out", "over"]
    again = ok(run(api, workflow))
    assert by_node(again)["s_loans"]["cached"] and not by_node(again)["over"]["cached"]
    ok(project_values(api))
    assert ok(api.get("/api/project"))["manifest"]["settings"] == {} and stale(runs(api, workflow)[0]) == ["out",
                                                                                                           "over"]


def test_a_run_with_other_values_is_old_after_a_change_that_reaches_it(api, filtered):
    result = ok(run(api, filtered, parameters={"min_balance": 250}))
    changed = declared(api, filtered, {**MIN, "default": 200})  # not the value it was run with
    assert stale(runs(api, changed)[0]) == []
    document = changed["document"]
    document["definition"]["nodes"][1]["config"]["kwargs"]["where"] = "balance >= low"
    changed = put(api, changed, document)
    assert stale(runs(api, changed)[0]) == ["out", "over"]
    renamed = declared(api, changed)  # it cannot be run with that value any more
    assert stale(runs(api, renamed)[0]) == sorted(by_node(result))


def test_a_snapshot_is_of_the_values_of_the_workflow(api, filtered):
    ok(run(api, filtered, parameters={"min_balance": 250}))
    taken = ok(api.post(f"/api/workflows/{filtered['id']}/nodes/over/snapshot",
                        json={"revision": filtered["revision"]}))["snapshot"]
    assert taken["rows"] == 2  # not the row of the last run
    document = filtered["document"]
    document["definition"]["nodes"][1]["snapshot"] = taken
    frozen = put(api, filtered, document)
    states = f"/api/workflows/{filtered['id']}/snapshots"
    assert ok(api.get(states))["over"]["outdated"] is False
    declared(api, frozen, {**MIN, "default": 150})
    assert ok(api.get(states))["over"]["outdated"] is True


def published(api, workflow, result):
    state = ok(api.post(f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/datasets",
                        json={"datasets": [{"node": "out", "name": "big"}]}))
    return state["published"][0]


def test_a_linked_dataset_keeps_the_values_it_was_made_with(api, filtered):
    dataset = published(api, filtered, ok(run(api, filtered, parameters={"min_balance": 250})))
    links = "/api/dataset-links"
    assert ok(api.get(links))[dataset]["outdated"] is False
    ok(run(api, filtered))  # the last run is of other values: it does not serve
    refreshed = ok(api.post(f"/api/datasets/{dataset}/refresh", json={}))
    assert refreshed["refreshed"]["changed"] is False
    changed = declared(api, get(api, filtered["id"]), {**MIN, "default": 200})
    assert ok(api.get(links))[dataset]["outdated"] is False  # the value it does not use
    document = changed["document"]
    document["definition"]["nodes"][1]["config"]["kwargs"]["where"] = "balance < low"
    put(api, changed, document)
    assert ok(api.get(links))[dataset]["outdated"] is True
    assert ok(api.post(f"/api/datasets/{dataset}/refresh", json={}))["refreshed"]["changed"] is True
    assert ok(api.get(links))[dataset]["outdated"] is False


def test_a_linked_dataset_made_with_the_values_there_are(api, filtered):
    dataset = published(api, filtered, ok(run(api, filtered)))
    source = ok(api.get("/api/project"))["manifest"]["sources"]["big"]
    assert "parameters" not in source["published"]
    declared(api, get(api, filtered["id"]), {**MIN, "default": 200})
    assert ok(api.get("/api/dataset-links"))[dataset]["outdated"] is True


def test_an_exported_workflow_has_the_values_it_inherits(api, filtered, out_dir):  # noqa: F811
    workflow = declared(api, filtered, {"id": "min_balance", "type": "float"}, {"id": "own", "type": "integer",
                                                                                "default": 1})
    ok(project_values(api, {**MIN, "default": 200}))
    written = ok(api.post(f"/api/workflows/{workflow['id']}/export", json={"folder": str(out_dir), "name": "flow"}))
    assert written["inherited"] == ["min_balance"] and written["pinned"] == []
    alone = core_workflow.load_workflow(written["written"])
    assert core_workflow.run_workflow(alone).data("out")["balance"].tolist() == [300]
    assert "default" not in get(api, workflow["id"])["document"]["definition"]["parameters"][0]


def test_the_values_of_the_computer(api):
    assert ok(api.get("/api/settings/parameters")) == {"parameters": []}
    kept = ok(global_values(api, MIN))
    assert kept == {"parameters": [MIN]} == ok(api.get("/api/settings/parameters"))
    assert failed(global_values(api, {**MIN, "default": "x"})) == (422, "workflow_incompatible_type")
    assert failed(global_values(api, MIN, MIN))[0] == 422
    assert ok(api.get("/api/settings/parameters")) == {"parameters": [MIN]}
    file = config_dir() / "parameters.json"
    file.write_text(json.dumps({"version": 1, "parameters": [{"id": "x", "type": "nope"}, MIN]}), encoding="utf-8")
    assert ok(api.get("/api/settings/parameters")) == {"parameters": [MIN]}
    file.write_text("{", encoding="utf-8")
    assert ok(api.get("/api/settings/parameters")) == {"parameters": []}


def test_the_values_of_the_project_are_saved_with_it(api, filtered):
    path = ok(api.post("/api/project/save"))["path"]
    state = ok(project_values(api, MIN))
    assert state["dirty"] and state["manifest"]["settings"]["parameters"] == [MIN]
    assert failed(project_values(api, {"id": "x", "type": "float", "default": "1"})) == (
        422, "workflow_incompatible_type")
    assert not ok(api.post("/api/project/save"))["dirty"]
    assert not ok(project_values(api, MIN))["dirty"]  # the same ones are not a change
    ok(api.post("/api/project/close", json={}))
    file = f"{path}/project.broom.json"
    manifest = json.loads(open(file, encoding="utf-8").read())
    manifest["settings"]["parameters"].insert(0, {"id": "x"})  # wrong, by hand: it does not exist
    open(file, "w", encoding="utf-8").write(json.dumps(manifest))
    ok(api.post("/api/projects/open", json={"path": path}))
    workflow = declared(api, get(api, filtered["id"]), {"id": "min_balance", "type": "float"})
    assert worth(workflow) == {"min_balance": (100, "project", None)}


def test_a_value_of_another_node(api, datasets):  # noqa: F811
    top = node("top", "value", measure="max", column="balance", type="integer")
    biggest = {**node("over", "operation", operation="filter_rows", kwargs={"where": "balance == biggest"}),
               "bindings": {"biggest": {"node": "top"}}}
    workflow = build(api, [node("s_loans", "source", source="loans"), top, biggest,
                           node("out", "output", name="totals")],
                     [edge("s_loans", "top"), edge("s_loans", "over"), edge("over", "out")])
    graph = workflow["graph"]
    assert graph["issues"] == [] and graph["bindings"]["over"] == {
        "params": [{"name": "keep", "types": ["bool"]}], "names": ["balance", "biggest"]}
    assert graph["ports"]["top"]["outputs"][0]["name"] == "value"
    result = ok(run(api, workflow))
    assert loans_of(api, workflow, result) == [3] and by_node(result)["top"]["value"] == 300
    assert by_node(result)["over"]["values"] == {"biggest": 300}
    reached = ok(api.get(f"/api/workflows/{workflow['id']}/nodes/out/inputs"))
    assert reached["problem"] is None and len(reached["inputs"][0]["columns"]) == 3
    document = workflow["document"]
    document["definition"]["nodes"][1]["config"]["measure"] = "min"
    changed = put(api, workflow, document)
    assert stale(runs(api, changed)[0]) == ["out", "over", "top"]
    assert failed(api.post("/api/workflows/collapse", json={"document": document, "nodes": ["over"]})) == (
        422, "workflow_bound_values")


def test_what_reaches_a_node_that_waits_for_a_value(api, filtered):
    workflow = declared(api, filtered, {"id": "min_balance", "type": "float"})
    reached = ok(api.get(f"/api/workflows/{workflow['id']}/nodes/out/inputs"))
    assert reached["problem"]["code"] == "workflow_missing_parameter" and reached["problem"]["node_id"] == "over"


def test_undoing_a_value_changes_the_results(api, filtered):
    changed = declared(api, filtered, {**MIN, "description": "Smaller ones are left out"})
    assert changed["history"]["undo_changes_results"] is False
    changed = declared(api, changed, {**MIN, "default": 200})
    assert changed["history"]["undo_changes_results"] is True


def test_a_version_of_a_component_without_the_name_it_was_given(api, filtered):
    steps = {"format": "databroom-pipeline", "version": 2, "datasets": {},
             "steps": [{"function": "filter_rows", "kwargs": {"where": "balance > low"}}]}
    made = core_workflow.component_digest({"pipeline": steps})
    document = filtered["document"]
    document["definition"]["nodes"][1] = {
        "id": "over", "kind": "subpipeline", "config": {"pipeline": steps},
        "component": {"id": "pl_1", "mode": "pinned", "digest": made, "name": "Big ones"},
        "bindings": {"low": {"parameter": "min_balance"}}}
    workflow = put(api, filtered, document)
    assert workflow["graph"]["issues"] == []
    change = ok(api.post("/api/workflows/component", json={"document": document, "node": "over", "mode": "embedded"}))
    assert change["bindings"] == {"low": {"parameter": "min_balance"}} and change["dropped"] == []
    assert loans_of(api, workflow, ok(run(api, workflow))) == [2, 3]
