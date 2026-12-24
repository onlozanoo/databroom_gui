"""Nodes made from what the project keeps to be used again (a saved pipeline, a function, a macro): pinned at a version,
always at the latest one or an independent copy. Earlier versions are kept, what does not fit is said and never dropped,
and each run says the version it used."""

import json
from pathlib import Path

import pytest

from databroom_gui.projects import trust
from databroom_gui.services import core_adapter

from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    build, data_dir, datasets, edge, failed, get, node, ok, out_dir, put, rows, run, runs)

DOUBLE = '''import pandas as pd

def double(df: pd.DataFrame, factor: int = 2) -> pd.DataFrame:
    """Double the balance."""
    df["balance"] = df["balance"] * factor
    return df
'''
TRIPLE = DOUBLE.replace("factor: int = 2", "times: int = 3").replace("* factor", "* times")


def step(api, dataset, function="filter_rows", **kwargs):
    return ok(api.post(f"/api/datasets/{dataset}/steps", json={"function": function, "kwargs": kwargs}))


def project(api):
    return ok(api.get("/api/project"))


def folder(api):
    return Path(project(api)["path"])


def save_pipeline(api, dataset, name="Large", overwrite=False):
    state = ok(api.post("/api/pipelines", json={"dataset_id": dataset, "name": name, "overwrite": overwrite}))
    return next(item for item in state["manifest"]["pipelines"] if item["name"] == name)


def save_function(api, source=DOUBLE, base=None):
    """Save a function in the project; its item."""
    answer = ok(api.post("/api/custom", json={"source": source, "scope": "project", "base_sha256": base}))
    return next(item for item in answer["project"] if item["name"] == answer["name"])


@pytest.fixture
def clients(api, datasets):  # noqa: F811
    """The dataset of the clients, and how to save other steps of it as the same pipeline."""
    dataset = datasets["clients"]

    def pipeline(where, overwrite=True):
        while ok(api.get("/api/project"))["manifest"]["datasets"][1]["steps"]:
            steps = project(api)["manifest"]["datasets"][1]["steps"]
            ok(api.delete(f"/api/datasets/{dataset}/steps/{steps[-1]['id']}"))
        step(api, dataset, where=where)
        return save_pipeline(api, dataset, "Segments", overwrite)

    pipeline.dataset = dataset
    return pipeline


def through(api, dataset, made, kind="subpipeline", **extra):
    """A workflow: the file of a dataset -> the node "n" -> the output "out"."""
    config = made.get("config") or {"pipeline": made["pipeline"]}
    own = {"id": "n", "kind": kind, "config": config, **({"component": made["component"]} if made["component"] else {}),
           **extra}
    return build(api, [node("s_in", "source", source=dataset, state="original"), own,
                       node("out", "output", name="result")], [edge("s_in", "n"), edge("n", "out")])


def taken(api, pipeline):
    return ok(api.post("/api/workflows/subpipelines", json={"pipeline": pipeline["id"]}))


def operation(api, name="double", type="function", scope="project"):
    return ok(api.post("/api/workflows/operations", json={"name": name, "type": type, "scope": scope}))


def node_of(workflow, node_id="n"):
    return next(item for item in workflow["document"]["definition"]["nodes"] if item["id"] == node_id)


def change(api, workflow, mode="pinned", digest=None, node_id="n"):
    """What the node would have at another version, or followed another way."""
    return ok(api.post("/api/workflows/component", json={"document": workflow["document"], "node": node_id,
                                                         "mode": mode, "digest": digest}))


def used(api, workflow, made, node_id="n"):
    """The workflow with that in the node."""
    current = get(api, workflow["id"])
    item = node_of(current, node_id)
    item["config"] = made["config"]
    item.pop("component", None)
    if made["component"]:
        item["component"] = made["component"]
    return put(api, current, current["document"])


def follow(api, workflow, mode, digest=None):
    current = get(api, workflow["id"])
    return used(api, current, change(api, current, mode, digest))


def given(api, workflow):
    """``(rows of the output, what the run says of the node)``."""
    current = get(api, workflow["id"])
    result = ok(run(api, current))
    assert result["status"] == "success", result["nodes"]
    said = next(item for item in result["nodes"] if item["node_id"] == "n")
    return sorted(rows(api, current, result, "out")["rows"]), said["component"]


def standing(api, workflow, node_id="n"):
    return get(api, workflow["id"])["graph"]["components"][node_id]


def stored(api, workflow):
    """The workflow's file, once the project is saved."""
    ok(api.post("/api/project/save"))
    where = folder(api)
    entry = next(item for item in project(api)["manifest"]["workflows"] if item["id"] == workflow["id"])
    return json.loads((where / entry["path"]).read_text(encoding="utf-8"))


RETAIL, COMMERCIAL = [[10, "Retail"]], [[20, "Commercial"]]


# -- a new node ---------------------------------------------------------------------------------------------------

def test_a_saved_pipeline_is_added_at_the_version_it_has(api, clients):
    saved = clients("segment == 'Retail'")
    made = taken(api, saved)
    assert made["component"]["id"] == saved["id"] and made["component"]["mode"] == "pinned"
    assert made["component"]["name"] == "Segments"
    workflow = through(api, clients.dataset, made)
    assert workflow["graph"]["issues"] == []
    assert standing(api, workflow)["status"] == "current"

    clients("segment == 'Commercial'")  # the pipeline changes: the node does not
    result, said = given(api, workflow)
    assert result == RETAIL
    assert said == {**made["component"]}
    now = standing(api, workflow)
    assert now["status"] == "changed" and now["digest"] != made["component"]["digest"] and now["saved_at"]


def test_the_history_of_a_dataset_is_an_independent_copy(api, clients):
    clients("segment == 'Retail'")
    made = ok(api.post("/api/workflows/subpipelines", json={"dataset": clients.dataset}))
    assert made["component"] is None


def test_an_operation_of_the_user_is_added_at_the_version_it_has(api, datasets):  # noqa: F811
    item = save_function(api)
    made = operation(api)
    assert made["component"] == {"id": item["id"], "mode": "pinned", "digest": item["sha256"], "name": item["title"]}
    assert made["config"] == {"operation": "custom_function",
                              "kwargs": {"name": "double", "source": item["source"], "params": {}}}
    workflow = through(api, datasets["loans"], made, "custom")
    assert [row[2] for row in given(api, workflow)[0]] == [200, 400, 600]


def test_an_operation_of_the_library_is_copied_to_the_project_first(api, datasets):  # noqa: F811
    ok(api.post("/api/custom", json={"source": DOUBLE, "scope": "library", "base_sha256": None}))
    made = operation(api, scope="library")
    entry = made["state"]["manifest"]["operations"][0]
    assert entry["name"] == "double" and made["component"]["id"] == entry["id"]
    nothing = api.post("/api/workflows/operations", json={"name": "x", "type": "macro", "scope": "library"})
    assert failed(nothing) == (404, "operation_not_found")


def test_when_the_project_has_another_file_with_that_name_it_is_a_copy(api, datasets):  # noqa: F811
    save_function(api, TRIPLE)
    ok(api.delete("/api/custom/project/double?type=function"))  # its file stays
    ok(api.post("/api/custom", json={"source": DOUBLE, "scope": "library", "base_sha256": None}))
    made = operation(api, scope="library")
    assert made["component"] is None and made["config"]["kwargs"]["source"] == DOUBLE
    assert "* times" in (folder(api) / "operations" / "double.py").read_text(encoding="utf-8")


def test_a_macro_is_told_by_the_digest_my_operations_shows(api, datasets):  # noqa: F811
    state = step(api, datasets["clients"], where="segment == 'Retail'")
    steps = [{"function": item["function"], "kwargs": item["kwargs"]}
             for item in state["manifest"]["datasets"][1]["steps"]]
    answer = ok(api.post("/api/custom/macros", json={"title": "Only retail", "description": "", "steps": steps,
                                                     "fields": [], "scope": "project"}))
    item = answer["project"][0]
    made = operation(api, item["name"], "macro")
    assert made["component"]["digest"] == item["sha256"]
    assert given(api, through(api, datasets["clients"], made, "custom"))[0] == RETAIL


# -- another version ----------------------------------------------------------------------------------------------

def test_the_new_version_is_compared_and_then_used(api, clients):
    workflow = through(api, clients.dataset, taken(api, clients("segment == 'Retail'")))
    old = node_of(workflow)["component"]["digest"]
    clients("segment == 'Commercial'")
    current = get(api, workflow["id"])
    made = change(api, current)
    assert [item["change"] for item in made["changes"]["steps"]] == ["changed"]
    assert made["changes"]["steps"][0]["before"]["kwargs"] == {"where": "segment == 'Retail'"}
    assert made["issues"] == [] and made["dropped"] == []
    assert get(api, workflow["id"])["revision"] == current["revision"]  # nothing was changed yet

    updated = used(api, workflow, made)
    assert standing(api, updated)["status"] == "current"
    assert given(api, updated)[0] == COMMERCIAL
    # and the one before can be used again
    versions = ok(api.get(f"/api/workflows/components/{made['component']['id']}"))
    assert versions["name"] == "Segments" and versions["type"] == "pipeline"
    assert [(item["digest"], item["current"]) for item in versions["versions"]] == [
        (made["component"]["digest"], True), (old, False)]
    assert all(item["saved_at"] for item in versions["versions"])
    assert given(api, follow(api, updated, "pinned", old))[0] == RETAIL
    undone = ok(api.post(f"/api/workflows/{workflow['id']}/undo",
                         json={"revision": get(api, workflow["id"])["revision"]}))["workflow"]
    assert undone["history"]["redo_changes_results"] and given(api, undone)[0] == COMMERCIAL


def test_a_version_keeps_the_data_it_carries(api, datasets):  # noqa: F811
    """The datasets of a pipeline are replaced when it is saved again: the version before had others."""
    loans = datasets["loans"]
    step(api, loans, "join", other=datasets["clients"], on=["client_id"])
    saved = save_pipeline(api, loans, "Enrich")
    workflow = through(api, loans, taken(api, saved))
    before = given(api, workflow)[0]
    old = node_of(workflow)["component"]["digest"]

    step(api, datasets["clients"], where="segment == 'Commercial'")
    snapshot = project(api)["manifest"]["snapshots"][0]
    ok(api.post(f"/api/snapshots/{snapshot['id']}/update"))
    save_pipeline(api, loans, "Enrich", overwrite=True)
    made = change(api, get(api, workflow["id"]))
    assert made["changes"]["datasets"]["changed"] == [snapshot["alias"]] and made["changes"]["steps"] == []
    after = given(api, used(api, workflow, made))[0]
    assert [row[3] for row in before] == ["Commercial", "Retail"] and [row[3] for row in after] == ["Commercial", None]
    assert given(api, follow(api, workflow, "pinned", old))[0] == before


def test_versions_that_give_the_same_are_kept_once(api, clients):
    saved = clients("segment == 'Retail'")
    for where in ("segment == 'Commercial'", "segment == 'Retail'", "segment == 'Commercial'"):
        clients(where)
    clients("segment == 'Commercial'")  # nothing new
    kept = list((folder(api) / "pipelines" / "revisions" / saved["id"]).iterdir())
    assert len(kept) == 2
    assert len(ok(api.get(f"/api/workflows/components/{saved['id']}"))["versions"]) == 2


def test_a_pinned_node_needs_no_version_to_be_kept(api, clients):
    import shutil

    saved = clients("segment == 'Retail'")
    workflow = through(api, clients.dataset, taken(api, saved))
    clients("segment == 'Commercial'")
    shutil.rmtree(folder(api) / "pipelines")
    assert given(api, workflow)[0] == RETAIL
    assert standing(api, workflow)["status"] == "unreadable"
    assert get(api, workflow["id"])["graph"]["issues"] == []


# -- always the latest --------------------------------------------------------------------------------------------

def test_a_live_node_follows_its_original(api, clients):
    workflow = follow(api, through(api, clients.dataset, taken(api, clients("segment == 'Retail'"))), "live")
    assert node_of(workflow)["component"]["mode"] == "live"
    assert node_of(workflow)["config"]["pipeline"]["steps"]  # what it runs is shown
    in_file = next(item for item in stored(api, workflow)["definition"]["nodes"] if item["id"] == "n")
    assert in_file["config"] == {}  # and not written: it is that of the pipeline
    result, said = given(api, workflow)
    assert result == RETAIL and said["mode"] == "live"
    assert not runs(api, workflow)[0]["stale"]

    revision = get(api, workflow["id"])["revision"]
    clients("segment == 'Commercial'")
    now = get(api, workflow["id"])
    assert now["revision"] == revision  # the workflow itself did not change
    assert standing(api, workflow)["status"] == "changed"  # since it was reviewed
    old = {item["node_id"]: item["stale"] for item in runs(api, workflow)[0]["nodes"]}
    assert old == {"s_in": False, "n": True, "out": True}
    result, other = given(api, workflow)
    assert result == COMMERCIAL and other["digest"] != said["digest"]
    history = ok(api.get(f"/api/workflows/{workflow['id']}/history"))
    assert [next(item["component"]["digest"] for item in record["nodes"] if item["node_id"] == "n")
            for record in history] == [other["digest"], said["digest"]]

    reviewed = change(api, get(api, workflow["id"]), "live")  # what changed since then
    assert [item["change"] for item in reviewed["changes"]["steps"]] == ["changed"]
    assert standing(api, used(api, workflow, reviewed))["status"] == "current"
    # the version of the first run can be pinned
    assert given(api, follow(api, workflow, "pinned", said["digest"]))[0] == RETAIL


def test_what_a_live_node_is_sent_with_is_not_kept(api, clients):
    """The interface shows the content it was given, which can be old when it sends another change."""
    workflow = follow(api, through(api, clients.dataset, taken(api, clients("segment == 'Retail'"))), "live")
    seen = get(api, workflow["id"])
    clients("segment == 'Commercial'")
    seen["document"]["definition"]["nodes"][1]["label"] = "Mine"
    changed = put(api, seen, seen["document"])
    assert "Commercial" in json.dumps(node_of(changed)["config"]["pipeline"])
    assert given(api, workflow)[0] == COMMERCIAL
    checked = ok(api.post("/api/workflows/check", json={"document": seen["document"]}))
    assert checked["issues"] == [] and checked["components"]["n"]["status"] == "changed"


def test_a_function_and_the_values_of_its_fields(api, datasets):  # noqa: F811
    item = save_function(api)
    workflow = through(api, datasets["loans"], operation(api), "custom")
    document = workflow["document"]
    node_of(workflow)["config"]["kwargs"]["params"] = {"factor": 10}
    workflow = follow(api, put(api, workflow, document), "live")
    assert node_of(workflow)["config"]["kwargs"]["params"] == {"factor": 10}
    assert [row[2] for row in given(api, workflow)[0]] == [1000, 2000, 3000]

    save_function(api, TRIPLE, item["sha256"])  # without the field that has a value
    now = get(api, workflow["id"])
    assert [(issue["code"], issue["node_id"]) for issue in now["graph"]["issues"]] == [("workflow_invalid_config", "n")]
    assert failed(run(api, now)) == (422, "workflow_invalid_config")
    made = change(api, now, "live")
    assert made["dropped"] == ["factor"] and made["changes"]["fields"]["added"] == ["times"] and made["issues"] == []
    assert "+    df[\"balance\"] = df[\"balance\"] * times" in made["changes"]["code"]
    assert [row[2] for row in given(api, used(api, now, made))[0]] == [300, 600, 900]


def test_code_that_was_not_confirmed_does_not_run_because_it_is_the_latest(api, datasets, monkeypatch):  # noqa: F811
    save_function(api)
    workflow = follow(api, through(api, datasets["loans"], operation(api), "custom"), "live")
    (folder(api) / "operations" / "double.py").write_text(TRIPLE, encoding="utf-8")  # by someone else
    now = get(api, workflow["id"])
    assert [item["node_id"] for item in now["graph"]["untrusted"]] == ["n"]
    result = ok(run(api, now))
    assert next(item for item in result["nodes"] if item["node_id"] == "n")["code"] == "untrusted_code"
    trust.trust_functions([core_adapter.function_digest(TRIPLE)])
    assert [row[2] for row in given(api, workflow)[0]] == [300, 600, 900]


def test_what_was_taken_out_of_the_project_is_never_replaced_in_silence(api, datasets):  # noqa: F811
    item = save_function(api)
    pinned = through(api, datasets["loans"], operation(api), "custom")
    live = follow(api, through(api, datasets["loans"], operation(api), "custom"), "live")
    ok(api.delete("/api/custom/project/double?type=function"))
    ok(api.post("/api/custom", json={"source": TRIPLE, "overwrite": True}))  # another one, with the same name
    assert standing(api, pinned)["status"] == standing(api, live)["status"] == "missing"
    assert [row[2] for row in given(api, pinned)[0]] == [200, 400, 600]
    now = get(api, live["id"])
    assert [issue["code"] for issue in now["graph"]["issues"]] == ["workflow_unresolved_component"]
    assert failed(run(api, now)) == (422, "workflow_unresolved_component")
    # its last version was kept
    versions = ok(api.get(f"/api/workflows/components/{item['id']}"))["versions"]
    assert [(version["digest"], version["current"]) for version in versions] == [(item["sha256"], False)]
    assert [row[2] for row in given(api, follow(api, live, "pinned", item["sha256"]))[0]] == [200, 400, 600]


# -- what does not fit --------------------------------------------------------------------------------------------

def test_a_version_that_does_not_fit_keeps_the_connections(api, datasets):  # noqa: F811
    """The first version asks for a dataset, and the second does not."""
    where = folder(api) / "pipelines"
    step(api, datasets["clients"], where="client_id > 0")
    saved = save_pipeline(api, datasets["clients"], "Enrich")
    file = where / "Enrich.json"
    plain = json.loads(file.read_text(encoding="utf-8"))
    joined = {**plain, "steps": [{"function": "join", "args": [],
                                  "kwargs": {"other": "segments", "on": ["client_id"]}}]}
    file.write_text(json.dumps(joined), encoding="utf-8")
    made = taken(api, saved)
    workflow = build(api, [
        node("s_in", "source", source=datasets["loans"]), node("s_other", "source", source=datasets["clients"]),
        {"id": "n", "kind": "subpipeline", "config": {"pipeline": made["pipeline"]}, "component": made["component"]},
        node("out", "output", name="result"),
    ], [edge("s_in", "n"), edge("s_other", "n", "ref:segments"), edge("n", "out")])
    assert workflow["graph"]["issues"] == []

    file.write_text(json.dumps(plain), encoding="utf-8")
    preview = change(api, get(api, workflow["id"]))
    assert preview["changes"]["inputs"] == {"added": [], "removed": ["segments"]}
    assert [issue["code"] for issue in preview["issues"]] == ["workflow_unknown_port"]
    updated = used(api, workflow, preview)
    assert len(updated["document"]["definition"]["edges"]) == 3
    assert failed(run(api, updated)) == (422, "workflow_unknown_port")
    fixed = updated["document"]
    fixed["definition"]["edges"] = [item for item in fixed["definition"]["edges"] if item["from"]["node"] != "s_other"]
    assert ok(run(api, put(api, updated, fixed)))["status"] == "success"


def test_what_is_asked_wrong_of_a_component(api, clients):
    workflow = through(api, clients.dataset, taken(api, clients("segment == 'Retail'")))
    ask = {"document": workflow["document"], "node": "n", "mode": "pinned"}
    assert failed(api.post("/api/workflows/component", json={**ask, "node": "x"}))[0] == 404
    assert failed(api.post("/api/workflows/component", json={**ask, "node": "out"})) == (409, "not_component")
    assert failed(api.post("/api/workflows/component", json={**ask, "digest": "0" * 64})) == (404, "version_not_found")
    assert api.post("/api/workflows/component", json={**ask, "mode": "other"}).status_code == 422
    for wrong in ("nothing", "%2e%2e", "%2e%2e%5c%2e%2e"):
        assert api.get(f"/api/workflows/components/{wrong}").status_code == 404


def test_a_received_workflow_can_say_anything_of_its_components(api, clients, tmp_path):
    """Its ids name no folder, and what they do not name is not followed."""
    workflow = through(api, clients.dataset, taken(api, clients("segment == 'Retail'")))
    document = get(api, workflow["id"])["document"]
    item = document["definition"]["nodes"][1]
    item["config"] = {}
    for wrong in ("../../secret", "C:\\x", "", "op_1"):
        item["component"] = {"id": wrong or "x", "mode": "live"}
        (tmp_path / "w.json").write_text(json.dumps(document), encoding="utf-8")
        made = ok(api.post("/api/workflows/import", json={"path": str(tmp_path / "w.json")}))["workflow"]
        assert [issue["code"] for issue in made["graph"]["issues"]] == ["workflow_unresolved_component"]
        assert api.post("/api/workflows/component", json={"document": made["document"], "node": "n", "mode": "pinned"}
                        ).status_code == 404
    function = save_function(api)  # one that is not of the kind of the node
    item["component"] = {"id": function["id"], "mode": "live"}
    checked = ok(api.post("/api/workflows/check", json={"document": document}))
    assert [issue["code"] for issue in checked["issues"]] == ["workflow_unresolved_component"]


# -- with everything else -----------------------------------------------------------------------------------------

def test_an_independent_copy_forgets_where_it_came_from(api, clients):
    workflow = through(api, clients.dataset, taken(api, clients("segment == 'Retail'")))
    copied = follow(api, workflow, "embedded")
    assert "component" not in node_of(copied) and copied["graph"]["components"] == {}
    clients("segment == 'Commercial'")
    result, said = given(api, copied)
    assert result == RETAIL and said is None


def test_an_exported_workflow_runs_by_itself(api, clients, tmp_path):
    from databroom import workflow as core_workflow

    workflow = follow(api, through(api, clients.dataset, taken(api, clients("segment == 'Retail'"))), "live")
    answer = ok(api.post(f"/api/workflows/{workflow['id']}/export", json={"folder": str(tmp_path)}))
    assert answer["pinned"] == ["Segments"]
    exported = core_workflow.load_workflow(answer["written"])
    found = next(item for item in exported.nodes if item["id"] == "n")
    assert found["component"]["mode"] == "pinned"
    alone = core_workflow.run_workflow(exported, base_dir=tmp_path)
    assert alone.status == "success" and len(alone.data("out")) == 1

    clients("segment == 'Commercial'")  # brought back, it is still at that version
    back = ok(api.post("/api/workflows/import", json={"path": answer["written"]}))["workflow"]
    assert given(api, back)[0] == RETAIL and standing(api, back)["status"] == "changed"


def test_one_that_cannot_be_found_is_not_exported(api, datasets, tmp_path):  # noqa: F811
    save_function(api)
    live = follow(api, through(api, datasets["loans"], operation(api), "custom"), "live")
    ok(api.delete("/api/custom/project/double?type=function"))
    assert failed(api.post(f"/api/workflows/{live['id']}/export", json={"folder": str(tmp_path)})) == (
        409, "component_missing")


def test_snapshots_and_linked_datasets_follow_the_latest_version(api, clients):
    workflow = follow(api, through(api, clients.dataset, taken(api, clients("segment == 'Retail'"))), "live")
    result = ok(run(api, workflow))
    published = ok(api.post(f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/datasets",
                            json={"datasets": [{"node": "out", "name": "result", "linked": True}]}))["published"][0]
    kept = ok(api.post(f"/api/workflows/{workflow['id']}/nodes/n/snapshot", json={"revision": workflow["revision"]}))
    assert ok(api.get("/api/dataset-links"))[published]["outdated"] is False

    clients("segment == 'Commercial'")
    assert ok(api.get("/api/dataset-links"))[published]["outdated"] is True
    assert ok(api.post(f"/api/datasets/{published}/refresh", json={}))["refreshed"]["changed"]
    assert ok(api.get(f"/api/datasets/{published}/rows"))["rows"] == COMMERCIAL

    current = get(api, workflow["id"])
    node_of(current)["snapshot"] = kept["snapshot"]
    frozen = put(api, current, current["document"])
    assert ok(api.get(f"/api/workflows/{workflow['id']}/snapshots"))["n"]["outdated"] is True
    assert given(api, frozen) == (RETAIL, None)


def test_the_columns_that_reach_a_node_are_those_of_the_latest_version(api, datasets):  # noqa: F811
    save_function(api)
    workflow = follow(api, through(api, datasets["loans"], operation(api), "custom"), "live")
    reach = ok(api.get(f"/api/workflows/{workflow['id']}/nodes/out/inputs"))
    assert [column["name"] for column in reach["inputs"][0]["columns"]] == ["loan_id", "client_id", "balance"]


def test_a_live_node_is_pinned_before_it_is_put_in_a_subpipeline(api, clients):
    made = taken(api, clients("segment == 'Retail'"))
    own = {"kind": "subpipeline", "config": {"pipeline": made["pipeline"]}, "component": made["component"]}
    workflow = build(api, [node("s_in", "source", source=clients.dataset), {"id": "n", **own}, {"id": "m", **own},
                           {"id": "p", **own}, node("out", "output", name="result")],
                     [edge("s_in", "n"), edge("n", "m"), edge("m", "p"), edge("p", "out")])
    live = used(api, workflow, change(api, workflow, "live", node_id="p"), "p")
    collapsed = ok(api.post("/api/workflows/collapse", json={"document": live["document"], "nodes": ["n", "m"]}))
    assert node_of({"document": collapsed["document"]}, "p")["config"]["pipeline"]["steps"]  # as it is shown
    assert failed(api.post("/api/workflows/collapse", json={"document": live["document"], "nodes": ["m", "p"]})) == (
        422, "workflow_live_component")


def test_undoing_says_whether_it_changes_what_is_computed(api, clients):
    workflow = through(api, clients.dataset, taken(api, clients("segment == 'Retail'")))
    live = follow(api, workflow, "live")  # the same version, followed another way
    assert live["history"]["undo_changes_results"] is False
    clients("segment == 'Commercial'")
    assert get(api, workflow["id"])["history"]["undo_changes_results"] is True


def test_the_references_are_there_when_the_project_is_opened_again(api, clients):
    workflow = follow(api, through(api, clients.dataset, taken(api, clients("segment == 'Retail'"))), "live")
    clients("segment == 'Commercial'")
    ok(api.post("/api/project/save"))
    where = str(folder(api))
    ok(api.post("/api/project/close", json={}))
    ok(api.post("/api/projects/open", json={"path": where}))
    assert standing(api, workflow)["status"] == "changed"
    assert given(api, workflow)[0] == COMMERCIAL
    versions = ok(api.get(f"/api/workflows/components/{node_of(workflow)['component']['id']}"))["versions"]
    assert len(versions) == 2
