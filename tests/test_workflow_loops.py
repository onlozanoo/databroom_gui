"""Workflows with loops: what the interface is told of their inside and of their rounds, and one round run to look at
what each node in there gives."""

import json

import pandas as pd
import pytest

from tests.test_components import clients, taken  # noqa: F401
from tests.test_workflow_runs import (build, by_node, data_dir, datasets, failed, get, inputs,  # noqa: F401
                                      names, node, ok, out_dir, publish, put, rows, run, runs)

BY_CLIENT = {"kind": "groups", "column": "client_id", "type": "integer"}


def edge(origin, target, port="input", source_port="result"):
    return {"id": f"{origin}-{target}-{port}".replace(":", "_"), "from": {"node": origin, "port": source_port},
            "to": {"node": target, "port": port}}


def body(*nodes, edges=None):
    """The nodes one after the other, from the data of the round."""
    row = [node("rows", "loop_input"), *nodes]
    return {"nodes": row, "edges": edges or [
        edge(one["id"], other["id"], source_port="dataset" if one["id"] == "rows" else "result")
        for one, other in zip(row, row[1:])]}


def loop(inside, over=BY_CLIENT, variable="client", **config):
    return node("each", "for_each", over=over, variable=variable, body=inside, **config)


def tagged(node_id="tag", expression="balance * 10 + who"):
    return {**node(node_id, "operation", operation="derive", kwargs={"expressions": {"tag": expression}}),
            "bindings": {"who": {"parameter": "client"}}}


def source(ids, state="original"):
    return node("s", "source", source=ids["loans"], state=state)


def looping(api, ids, inside, state="original", **config):
    """The loans in a loop, whose first output is the one of the workflow."""
    return build(api, [source(ids, state), loop(inside, **config), node("out", "output", name="all")],
                 [edge("s", "each", source_port="dataset"), edge("each", "out", source_port="out:o")])


@pytest.fixture
def each(api, datasets):  # noqa: F811
    """The loans of each client, with a column that uses the value of the round."""
    return looping(api, datasets, body(tagged(), node("o", "output", name="Tagged", round_column="client")))


def look(api, workflow, **options):
    return run(api, workflow, loop="each", **options)


def inside_of(workflow):
    return workflow["graph"]["inside"]["each"]


def changed(workflow, change):
    """The document with ``change`` made to the body of its loop."""
    document = json.loads(json.dumps(workflow["document"]))
    change(next(item for item in document["definition"]["nodes"] if item["id"] == "each")["config"]["body"])
    return document


# -- the graph ------------------------------------------------------------------------------------------------------

def test_the_graph_inside_a_loop_is_told_by_itself(api, each):
    graph = each["graph"]
    assert graph["issues"] == [] and set(graph["ports"]) == {"s", "each", "out"}
    assert [port["name"] for port in graph["ports"]["each"]["outputs"]] == ["out:o", "summary"]
    within = inside_of(each)
    assert set(within["ports"]) == {"rows", "tag", "o"} and within["bindings"]["tag"]["names"] == ["balance", "who"]
    assert within["issues"] == within["notices"] == within["untrusted"] == [] and within["components"] == {}
    assert within["engines"]["tag"] == {"engine": "auto", "level": "general"}


def test_the_engine_of_a_loop_is_the_one_of_its_nodes(api, each):
    document = changed(each, lambda inside: inside["nodes"][2]["config"].update(engine="pandas"))
    document["definition"]["nodes"][1]["config"]["engine"] = "polars"
    engines = inside_of(put(api, each, document))["engines"]
    assert engines["tag"] == {"engine": "polars", "level": "loop"}


def test_a_problem_inside_is_of_the_loop_and_of_its_node(api, each):
    def break_it(inside):
        inside["nodes"].append(node("alone", "operation", operation="drop_duplicates"))
        inside["edges"].append(edge("rows", "nobody", source_port="dataset"))

    workflow = put(api, each, changed(each, break_it))
    issues = workflow["graph"]["issues"]
    assert {(item["code"], item["node_id"], item["inside"], item["inside_edge"]) for item in issues} == {
        ("workflow_missing_input", "each", "alone", None),
        ("workflow_unknown_node", "each", None, "rows-nobody-input")}
    own = inside_of(workflow)["issues"]
    assert {(item["code"], item["node_id"], item["edge_id"]) for item in own} == {
        ("workflow_missing_input", "alone", None), ("workflow_unknown_node", None, "rows-nobody-input")}
    assert not any(item["message"].startswith("Inside") for item in own)


def test_a_loop_inside_another_one_is_said(api, each):
    workflow = put(api, each, changed(each, lambda inside: inside["nodes"].append(
        loop(body(node("o", "output", name="x"))) | {"id": "deeper"})))
    assert ("workflow_nested_loop", "deeper") in [(item["code"], item["node_id"])
                                                  for item in inside_of(workflow)["issues"]]


def test_a_chain_inside_becomes_a_subpipeline(api, each):
    document = changed(each, lambda inside: (
        inside["nodes"].insert(2, node("one", "operation", operation="drop_duplicates")),
        inside["nodes"].insert(3, node("two", "operation", operation="sort_rows", kwargs={"by": ["balance"]})),
        inside["edges"].clear(), inside["edges"].extend(
            [edge("rows", "tag", source_port="dataset"), edge("tag", "one"), edge("one", "two"), edge("two", "o")])))
    made = ok(api.post("/api/workflows/collapse", json={"document": document, "nodes": ["one", "two"], "loop": "each"}))
    collapsed = put(api, each, made["document"])
    kinds = [item["kind"] for item in collapsed["document"]["definition"]["nodes"][1]["config"]["body"]["nodes"]]
    assert sorted(kinds) == ["loop_input", "operation", "output", "subpipeline"]
    assert made["node_id"] in inside_of(collapsed)["ports"] and collapsed["graph"]["issues"] == []
    assert ok(run(api, collapsed))["status"] == "success"


# -- runs -----------------------------------------------------------------------------------------------------------

def test_a_run_says_how_the_rounds_went(api, each):
    result = ok(run(api, each))
    nodes = by_node(result)
    assert (result["status"], result["loop"], result["stale"]) == ("success", None, False)
    assert [(item["number"], item["value"], item["rows"]) for item in nodes["each"]["rounds"]["ran"]] == [
        (1, 10, {"out:o": 2}), (2, 20, {"out:o": 1})]
    assert {port: (item["name"], item["rows"]) for port, item in nodes["each"]["outputs"].items()} == {
        "out:o": ("Tagged", 3), "summary": ("summary", 2)}
    assert rows(api, each, result, "out")["rows"] == [[10, 1, 10, 100, 1010], [10, 3, 10, 300, 3010],
                                                      [20, 2, 20, 200, 2020]]
    second = rows(api, each, result, "each", port="out:o", round=2)
    assert second["total"] == 1 and len(second["rows"]) == 1
    summary = rows(api, each, result, "each", port="summary")
    assert [column["name"] for column in summary["columns"]][:4] == ["round", "value", "status", "message"]
    assert summary["total"] == 2
    profile = ok(api.get(f"/api/workflows/{each['id']}/runs/{result['run_id']}/profile",
                         params={"node": "each", "port": "out:o", "round": 1}))
    assert profile["rows"] == 2


def test_a_preview_runs_the_round_that_is_chosen(api, each):
    first = by_node(ok(run(api, each, mode="preview")))["each"]
    assert [item["value"] for item in first["rounds"]["ran"]] == [10] and first["rounds"]["values"] == [10, 20]
    chosen = by_node(ok(run(api, each, mode="preview", rounds={"each": 20, "gone": 1})))["each"]
    assert [item["value"] for item in chosen["rounds"]["ran"]] == [20] and chosen["warnings"] == []
    missing = by_node(ok(run(api, each, mode="preview", rounds={"each": 99})))["each"]
    assert [item["code"] for item in missing["warnings"]] == ["round_not_found"]


def test_the_rounds_under_way_are_told(api, each, monkeypatch):
    from databroom_gui.services import core_adapter

    seen, real = [], core_adapter.run_workflow

    def spied(document, **options):
        told = options["on_round"]

        def on_round(*about):
            told(*about)
            seen.append(ok(api.get(f"/api/workflows/{each['id']}/progress"))["rounds"])
        return real(document, **{**options, "on_round": on_round})

    monkeypatch.setattr(core_adapter, "run_workflow", spied)
    ok(run(api, each))
    assert seen == [{"each": {"done": 1, "total": 2}}, {"each": {"done": 2, "total": 2}}]


@pytest.mark.parametrize("mode", ["full", "preview"])
def test_one_round_is_run_to_see_its_inside(api, each, mode):
    outside = ok(run(api, each))
    result = ok(look(api, each, mode=mode, rounds={"each": 20}))
    assert result["loop"] == {"node": "each", "number": 2, "value": 20, "total": 2, "values": [10, 20]}
    assert set(by_node(result)) == {"rows", "tag", "o"} and result["outputs"] == {}
    assert by_node(result)["tag"]["values"] == {"who": 20}
    assert rows(api, each, result, "tag")["total"] == 1
    kept = runs(api, each)
    assert [(item["mode"], item["loop"] and item["loop"]["value"]) for item in kept] == [("full", None), (mode, 20)]
    assert kept[0]["run_id"] == outside["run_id"]
    assert len(ok(api.get(f"/api/workflows/{each['id']}/history"))) == 1  # it is only to look at it


def test_part_of_the_inside_can_be_run(api, each):
    result = ok(look(api, each, mode="preview", scope="until", targets=["tag"]))
    assert set(by_node(result)) == {"rows", "tag"} and result["loop"]["value"] == 10


def test_a_part_that_is_ready_runs_while_the_rest_is_built(api, each):
    def unfinished(inside):
        inside["nodes"] = [*inside["nodes"][:2], node("alone", "operation", operation="drop_duplicates")]
        inside["edges"] = inside["edges"][:1]

    workflow = put(api, each, changed(each, unfinished))
    assert {item["code"] for item in workflow["graph"]["issues"]} >= {"workflow_missing_input",
                                                                      "workflow_nothing_given"}
    result = ok(look(api, workflow, mode="preview", scope="until", targets=["tag"]))
    assert by_node(result)["tag"]["status"] == "success"
    assert failed(look(api, workflow, mode="preview")) == (422, "workflow_missing_input")


def test_what_a_round_gives_is_not_published(api, each, out_dir):  # noqa: F811
    result = ok(look(api, each))
    assert failed(publish(api, each, result, out_dir)) == (422, "workflow_invalid_request")
    made = api.post(f"/api/workflows/{each['id']}/runs/{result['run_id']}/datasets",
                    json={"datasets": [{"node": "tag", "name": "x"}]})
    assert failed(made) == (422, "workflow_invalid_request")
    assert list(out_dir.iterdir()) == []


def test_the_inside_gets_old_with_what_makes_it(api, each, datasets, data_dir):  # noqa: F811
    ok(look(api, each))

    def old():
        found = [item for item in runs(api, each) if item["loop"]]
        return {item["node_id"] for item in found[0]["nodes"] if item["stale"]}

    assert old() == set()
    workflow = put(api, each, changed(each, lambda inside: inside["nodes"][1]["config"]["kwargs"].update(
        expressions={"tag": "balance"}) or inside["nodes"][1].pop("bindings")))
    assert old() == {"tag", "o"}
    workflow = put(api, workflow, each["document"])
    assert old() == set()
    document = json.loads(json.dumps(each["document"]))
    document["definition"]["nodes"][1]["config"]["over"] = {"kind": "values", "type": "integer", "values": [1]}
    workflow = put(api, workflow, document)
    assert old() == {"rows", "tag", "o"}
    put(api, workflow, each["document"])
    (data_dir / "loans.csv").write_text("loan_id,client_id,balance\n1,10,100\n", encoding="utf-8")
    assert old() == {"rows", "tag", "o"}


def test_drawing_inside_makes_nothing_old(api, each):
    ok(run(api, each))
    document = json.loads(json.dumps(each["document"]))
    document["presentation"] = {**document.get("presentation", {}), "inside": {
        "each": {"positions": {"tag": {"x": 10, "y": 20}}}}}
    moved = put(api, each, document)
    assert moved["document"]["presentation"]["inside"]["each"]["positions"]["tag"] == {"x": 10, "y": 20}
    assert not any(item["stale"] for item in runs(api, each))
    assert ok(api.post(f"/api/workflows/{each['id']}/undo", json={"revision": moved["revision"]}))[
        "workflow"]["history"]["redo_changes_results"] is False


def test_a_round_that_fails(api, datasets):  # noqa: F811
    checked = {**node("check", "assert", checks=[
        {"type": "range", "column": "balance", "max": 250, "name": "small"}])}
    workflow = looping(api, datasets, body(checked, node("o", "output", name="Checked"), edges=[
        edge("rows", "check", source_port="dataset"), edge("check", "o", source_port="data")]))
    assert workflow["graph"]["issues"] == []
    result = ok(run(api, workflow))
    failure = by_node(result)["each"]
    assert (result["status"], failure["status"]) == ("failed", "failed") and "round 1 of 2" in failure["message"]
    document = json.loads(json.dumps(workflow["document"]))
    document["definition"]["nodes"][1]["config"]["on_round_error"] = "continue"
    workflow = put(api, workflow, document)
    result = ok(run(api, workflow))
    assert result["status"] == "partial"
    assert [item["status"] for item in by_node(result)["each"]["rounds"]["ran"]] == ["failed", "success"]
    noted = by_node(ok(api.get(f"/api/workflows/{workflow['id']}/history"))[0])["each"]
    assert "outputs" not in noted and "columns" not in noted
    assert {key: noted["rounds"][key] for key in ("total", "done", "failed")} == {"total": 2, "done": 1, "failed": 1}
    assert [(item["number"], item["node"]) for item in noted["rounds"]["ran"]] == [(1, "check")]
    assert failed(look(api, workflow, rounds={"each": 99})) == (422, "workflow_unknown_round")


def test_what_a_loop_shows_and_gathers(api, datasets):  # noqa: F811
    most = node("most", "value", measure="max", column="balance", type="integer")
    told = {**node("told", "show", text="Client {who}: {most}", rows=1), "bindings": {
        "who": {"parameter": "client"}, "most": {"node": "most", "port": "value"}}}
    tops = {**node("tops", "collection", name="Tops", type="integer", **{"as": "dict"}),
            "bindings": {"value": {"node": "most", "port": "value"}}}
    inside = body(most, told, tops, node("o", "output", name="All"), edges=[
        edge("rows", "most", source_port="dataset"), edge("rows", "told", source_port="dataset"),
        edge("rows", "o", source_port="dataset")])
    workflow = looping(api, datasets, inside)
    assert workflow["graph"]["issues"] == []
    found = by_node(ok(run(api, workflow)))["each"]
    assert [item["shown"][0]["text"] for item in found["rounds"]["ran"]] == ["Client 10: 300", "Client 20: 200"]
    assert found["outputs"]["out:tops"]["value"]["items"] == [[10, 300], [20, 200]]
    noted = by_node(ok(api.get(f"/api/workflows/{workflow['id']}/history"))[0])["each"]
    assert "outputs" not in noted
    shown = by_node(ok(look(api, workflow)))["told"]["shown"]
    assert shown["text"] == "Client 10: 300" and len(shown["table"]["rows"]) == 1


# -- what reaches a node --------------------------------------------------------------------------------------------

def test_the_columns_that_reach_a_node_inside(api, each):
    found = ok(inputs(api, each, "o", loop="each"))
    assert found["problem"] is None
    assert names(found) == [("input", "tag", ["loan_id", "client_id", "balance", "tag"])]
    # a round that is not in the first rows, or not there, does not stop the forms
    assert names(ok(inputs(api, each, "tag", loop="each", rounds='{"each": 99, "gone": 1}'))) == [
        ("input", "rows", ["loan_id", "client_id", "balance"])]
    assert names(ok(inputs(api, each, "out"))) == [
        ("input", "each", ["client", "loan_id", "client_id", "balance", "tag"])]
    assert failed(inputs(api, each, "tag")) == (404, "not_found")
    assert failed(inputs(api, each, "tag", loop="each", rounds="[")) == (422, "invalid_request")
    assert runs(api, each) == []


def test_each_output_of_a_loop_has_its_columns(api, each):
    document = json.loads(json.dumps(each["document"]))
    document["definition"]["nodes"].append(node("told", "output", name="summary"))
    document["definition"]["edges"].append(edge("each", "told", source_port="summary"))
    found = ok(inputs(api, put(api, each, document), "told"))
    assert names(found)[0][2][:3] == ["round", "value", "status"]


# -- what it carries ------------------------------------------------------------------------------------------------

def test_the_code_inside_has_to_be_confirmed(api, datasets):  # noqa: F811
    code = "import pandas as pd\n\n\ndef twice(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n"
    own = node("own", "custom", operation="custom_function", kwargs={"name": "twice", "source": code, "params": {}})
    workflow = looping(api, datasets, body(own, node("o", "output", name="All")))
    outer, inner = workflow["graph"]["untrusted"], inside_of(workflow)["untrusted"]
    assert [(item["node_id"], item["inside"], item["name"]) for item in outer] == [("each", "own", "twice")]
    assert [(item["node_id"], item["name"]) for item in inner] == [("own", "twice")]
    failure = by_node(ok(run(api, workflow)))["each"]
    assert failure["code"] == "untrusted_code" and failure["details"]["functions"][0]["name"] == "twice"


def test_what_is_wrong_inside_is_said_when_it_runs(api, each):
    workflow = put(api, each, changed(each, lambda inside: inside["edges"].pop(0)))
    refused = run(api, workflow)
    assert failed(refused) == (422, "workflow_missing_input")
    assert refused.json()["detail"]["details"] == {"node_id": "each", "inside": "tag"}


@pytest.fixture
def following(api, datasets, clients):  # noqa: F811
    """A saved pipeline that a loop follows inside, at the version it has or always at the latest one."""
    made = taken(api, clients("client_id == 10"))
    part = {**node("part", "subpipeline", pipeline=made["pipeline"]), "component": made["component"]}
    nodes = [{**source(datasets), "config": {"source": datasets["clients"], "state": "original"}},
             loop(body(part, node("o", "output", name="Kept"))), node("out", "output", name="all")]
    return build(api, nodes, [edge("s", "each", source_port="dataset"), edge("each", "out", source_port="out:o")])


def part_of(workflow):
    inside = workflow["document"]["definition"]["nodes"][1]["config"]["body"]
    return next(item for item in inside["nodes"] if item["id"] == "part")


def test_a_component_inside_a_loop(api, following, clients, out_dir):  # noqa: F811
    assert inside_of(following)["components"]["part"]["status"] == "current" and \
        following["graph"]["components"] == {}
    clients("client_id == 20")
    workflow = get(api, following["id"])
    assert inside_of(workflow)["components"]["part"]["status"] == "changed"
    assert rows(api, workflow, ok(run(api, workflow)), "out")["rows"] == [[10, "Retail"]]
    asked = {"document": workflow["document"], "node": "part", "mode": "live"}
    assert failed(api.post("/api/workflows/component", json=asked)) == (404, "not_found")
    made = ok(api.post("/api/workflows/component", json={**asked, "loop": "each"}))
    assert made["changes"]["same"] is False and made["issues"] == []
    live = put(api, workflow, changed(workflow, lambda inside: inside["nodes"][1].update(
        config=made["config"], component=made["component"])))
    assert "pipeline" in part_of(live)["config"]  # shown with what it runs, which is not kept in the workflow
    result = ok(run(api, live))
    assert rows(api, live, result, "out")["rows"] == [[20, "Commercial"]]
    assert by_node(ok(look(api, live)))["part"]["component"]["mode"] == "live"
    clients("client_id > 0")
    assert [item["node_id"] for item in runs(api, live)[0]["nodes"] if item["stale"]] == ["each", "out"]
    ok(api.post("/api/project/save"))
    stored = next(item for item in ok(api.get("/api/project"))["manifest"]["workflows"] if item["id"] == live["id"])
    text = open(f"{ok(api.get('/api/project'))['path']}/{stored['path']}", encoding="utf-8").read()
    assert "filter_rows" not in text
    exported = ok(api.post(f"/api/workflows/{live['id']}/export", json={"folder": str(out_dir)}))
    assert exported["pinned"] == ["Segments"]
    assert "filter_rows" in open(exported["written"], encoding="utf-8").read()


def test_a_frozen_loop(api, each):
    snapshot = ok(api.post(f"/api/workflows/{each['id']}/nodes/each/snapshot", json={"revision": each["revision"]}))
    document = json.loads(json.dumps(each["document"]))
    document["definition"]["nodes"][1].update(snapshot)
    frozen = put(api, each, document)
    assert frozen["graph"]["issues"] == []
    result = ok(run(api, frozen))
    assert rows(api, frozen, result, "out")["total"] == 3
    assert ok(api.get(f"/api/workflows/{each['id']}/snapshots"))["each"]["outdated"] is False
    assert failed(look(api, frozen)) == (422, "workflow_invalid_request")


def test_a_dataset_made_from_a_loop_knows_when_it_is_old(api, each):
    result = ok(run(api, each))
    state = ok(api.post(f"/api/workflows/{each['id']}/runs/{result['run_id']}/datasets",
                        json={"datasets": [{"node": "out", "name": "tagged"}]}))
    dataset = state["published"][0]
    assert ok(api.get("/api/dataset-links"))[dataset]["outdated"] is False
    put(api, each, changed(each, lambda inside: inside["nodes"][1]["config"]["kwargs"].update(
        expressions={"tag": "balance + who"})))
    assert ok(api.get("/api/dataset-links"))[dataset]["outdated"] is True


def test_an_exported_loop_runs_alone(api, each, out_dir):  # noqa: F811
    from databroom import workflow as core

    written = ok(api.post(f"/api/workflows/{each['id']}/export", json={"folder": str(out_dir)}))["written"]
    result = core.run_workflow(core.load_workflow(written), base_dir=str(out_dir))
    assert result.status == "success" and len(pd.DataFrame(result.data("out"))) == 3
