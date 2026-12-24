"""Results of a workflow published as datasets of the project: independent, or linked to the node that makes them. A
linked one says when it is outdated, is made again only when asked, keeps its own history and is never made from itself.
"""

import json
import shutil
import time
from pathlib import Path

import pytest

from databroom_gui.projects import published as published_module
from databroom_gui.services import core_adapter

from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    LOANS, TASK, build, data_dir, datasets, edge, failed, get, node, ok, out_dir, put, run, runs, totals)

BEFORE = [["Commercial", 200], ["Retail", 300]]


def publish(api, workflow, result, *nodes, linked=True, name=None, headers=None, **extra):
    body = {"datasets": [{"node": node_id, "name": name or node_id, "linked": linked} for node_id in nodes], **extra}
    return api.post(f"/api/workflows/{workflow['id']}/runs/{result['run_id']}/datasets", json=body,
                    headers=headers or {})


def linked(api, workflow, node_id="out", **options):
    """Run and publish a node; the id of its dataset."""
    return ok(publish(api, workflow, ok(run(api, workflow)), node_id, **options))["published"][0]


def refresh(api, dataset, headers=None):
    return api.post(f"/api/datasets/{dataset}/refresh", json={}, headers=headers or {})


def unlink(api, dataset):
    return api.delete(f"/api/datasets/{dataset}/link")


def links(api):
    return ok(api.get("/api/dataset-links"))


def data(api, dataset):
    return sorted(ok(api.get(f"/api/datasets/{dataset}/rows"))["rows"])


def step(api, dataset, function="filter_rows", **kwargs):
    return ok(api.post(f"/api/datasets/{dataset}/steps", json={"function": function, "kwargs": kwargs}))


def entry(state, dataset):
    """The dataset and its source in the manifest."""
    found = next(item for item in state["manifest"]["datasets"] if item["id"] == dataset)
    return found, state["manifest"]["sources"][found["source"]]


def project(api):
    return ok(api.get("/api/project"))


def folder(api):
    return Path(project(api)["path"])


def managed(where):
    return sorted(path.name for path in (where / "datasets" / "published").glob("*"))


def changed(api, workflow, node_id, **config):
    """The workflow with ``config`` over that of a node."""
    current = get(api, workflow["id"])
    next(item for item in current["document"]["definition"]["nodes"] if item["id"] == node_id)["config"].update(config)
    return put(api, current, current["document"])


def more_loans(data_dir):  # noqa: F811
    (data_dir / "loans.csv").write_text(LOANS + "4,20,1000\n", encoding="utf-8")


def frozen(api, workflow, node_id):
    current = get(api, workflow["id"])
    snapshot = ok(api.post(f"/api/workflows/{workflow['id']}/nodes/{node_id}/snapshot",
                           json={"revision": current["revision"]}))["snapshot"]
    next(item for item in current["document"]["definition"]["nodes"] if item["id"] == node_id)["snapshot"] = snapshot
    return put(api, current, current["document"])


# -- publishing -------------------------------------------------------------------------------------------------

def test_an_independent_dataset_is_like_a_file_copied_to_the_project(api, totals, data_dir):  # noqa: F811
    result = ok(run(api, totals))
    active = project(api)["manifest"]["ui"]["active_dataset"]
    state = ok(publish(api, totals, result, "out", linked=False, name="Balance by segment"))
    dataset = state["published"][0]
    found, source = entry(state, dataset)
    assert (found["name"], found["steps"]) == ("Balance by segment", [])
    assert source == {"path": "datasets/balance_by_segment.parquet", "storage": "copied", "file_type": "parquet",
                      "read_options": {}}
    assert (folder(api) / source["path"]).is_file() and managed(folder(api)) == []
    assert data(api, dataset) == BEFORE and state["dirty"]
    assert state["manifest"]["ui"]["active_dataset"] == active  # what is on screen stays
    more_loans(data_dir)
    assert links(api) == {}
    assert failed(refresh(api, dataset)) == (409, "not_linked") == failed(unlink(api, dataset))


def test_a_linked_dataset_says_where_it_comes_from(api, totals):  # noqa: F811
    result = ok(run(api, totals))
    state = ok(publish(api, totals, result, "out", name="Totals"))
    dataset = state["published"][0]
    _, source = entry(state, dataset)
    link = source["published"]
    assert source["path"] == f"datasets/published/totals_{source['sha256'][:12]}.parquet"
    assert (source["storage"], source["file_type"]) == ("copied", "parquet")
    assert (link["workflow"], link["node"], link["run_id"]) == (totals["id"], "out", result["run_id"])
    assert link["revision"] == totals["revision"] and len(link["fingerprint"]) == 64 and link["published_at"]
    assert links(api) == {dataset: {"workflow": totals["id"], "node": "out", "label": "totals", "outdated": False,
                                    "missing": None, "before": [], "cycle": False}}
    assert data(api, dataset) == BEFORE


def test_any_node_and_several_at_once(api, totals):  # noqa: F811
    result = ok(run(api, totals))
    state = ok(publish(api, totals, result, "joined", "out", "joined", name="Kept"))
    names = [entry(state, dataset)[0]["name"] for dataset in state["published"]]
    assert names == ["Kept", "Kept (2)", "Kept (3)"]  # a name in use is never taken
    assert [link["node"] for link in links(api).values()] == ["joined", "out", "joined"]
    assert len(data(api, state["published"][0])) == 2 and len(managed(folder(api))) == 3


def test_what_cannot_be_published_changes_nothing(api, totals, datasets, data_dir):  # noqa: F811
    preview = ok(run(api, totals, mode="preview", sample_rows=1))
    assert failed(publish(api, totals, preview, "out")) == (422, "workflow_not_publishable")
    result = ok(run(api, totals))
    assert failed(publish(api, totals, result, "nothing")) == (422, "workflow_no_data")
    assert failed(publish(api, totals, result, "out", name="  ")) == (400, "invalid_name")
    assert failed(publish(api, totals, {"run_id": "run_x"}, "out")) == (404, "run_not_found")
    assert publish(api, totals, result).status_code == 422  # nothing was asked for
    more_loans(data_dir)
    for as_linked in (True, False):
        assert failed(publish(api, totals, result, "out", linked=as_linked)) == (409, "run_stale")
    state = project(api)
    assert {item["id"] for item in state["manifest"]["datasets"]} == set(datasets.values())
    assert managed(folder(api)) == [] and list((folder(api) / "datasets").glob("*.parquet")) == []
    assert list((folder(api) / ".databroom").glob("publish-*")) == []


def partial(api, totals):  # noqa: F811
    document = totals["document"]
    definition = document["definition"]
    definition["nodes"] += [node("wrong", "operation", operation="filter_rows", kwargs={"where": "nothing > 1"}),
                            node("out_wrong", "output", name="wrong")]
    definition["edges"] += [edge("joined", "wrong"), edge("wrong", "out_wrong")]
    document["execution"] = {"error_policy": "fail_branch"}
    return put(api, totals, document)


def test_a_partial_run_is_published_when_asked(api, totals):  # noqa: F811
    workflow = partial(api, totals)
    result = ok(run(api, workflow))
    assert result["status"] == "partial"
    assert failed(publish(api, workflow, result, "out")) == (409, "run_partial")
    assert failed(publish(api, workflow, result, "out_wrong", allow_partial=True)) == (422, "workflow_no_data")
    dataset = ok(publish(api, workflow, result, "out", allow_partial=True))["published"][0]
    assert data(api, dataset) == BEFORE and links(api)[dataset]["outdated"] is False


def test_what_a_fallback_gave_is_only_published_on_its_own(api, totals):  # noqa: F811
    document = totals["document"]
    definition = document["definition"]
    definition["nodes"].append({**node("wrong", "operation", operation="filter_rows", kwargs={"where": "nothing > 1"}),
                                "on_error": {"fallback": "input"}})
    definition["edges"] = [item for item in definition["edges"] if item["to"]["node"] != "out"]
    definition["edges"] += [edge("by_segment", "wrong"), edge("wrong", "out")]
    workflow = put(api, totals, document)
    result = ok(run(api, workflow))
    assert failed(publish(api, workflow, result, "out")) == (422, "not_linkable")
    assert data(api, ok(publish(api, workflow, result, "out", linked=False))["published"][0]) == BEFORE


def test_the_run_remembers_the_datasets_made_from_it(api, totals):  # noqa: F811
    result = ok(run(api, totals))
    dataset = ok(publish(api, totals, result, "out", name="Totals"))["published"][0]
    record = ok(api.get(f"/api/workflows/{totals['id']}/history"))[0]
    artifact = record["artifacts"][0]
    assert (artifact["node_id"], artifact["name"]) == ("out", "Totals")
    assert artifact["dataset"] == {"id": dataset, "linked": True} and artifact["path"].endswith(".parquet")


# -- when it is outdated ----------------------------------------------------------------------------------------

def test_it_is_outdated_when_what_makes_it_changes(api, totals, datasets, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    assert links(api)[dataset]["outdated"] is False
    more_loans(data_dir)
    assert links(api)[dataset]["outdated"] is True
    (data_dir / "loans.csv").write_text(LOANS, encoding="utf-8")
    assert links(api)[dataset]["outdated"] is False
    step(api, datasets["loans"], where="balance > 250")
    assert links(api)[dataset]["outdated"] is True
    ok(api.post(f"/api/datasets/{datasets['loans']}/undo"))
    # another name of the output is not another result; another sum is
    assert links(api)[dataset]["outdated"] is False
    changed(api, totals, "out", name="another")
    assert links(api)[dataset]["outdated"] is False
    changed(api, totals, "by_segment", kwargs={"group_by": ["segment"],
                                               "aggs": [{"column": "balance", "func": "mean", "alias": "total"}]})
    assert links(api)[dataset]["outdated"] is True
    assert data(api, dataset) == BEFORE  # nothing changed by itself
    (data_dir / "clients.csv").unlink()
    assert links(api)[dataset]["outdated"] is None  # it cannot be told


def test_its_own_steps_do_not_make_it_outdated(api, totals):  # noqa: F811
    dataset = linked(api, totals)
    step(api, dataset, where="total > 250")
    assert links(api)[dataset]["outdated"] is False


def test_what_it_comes_from_can_be_gone(api, totals):  # noqa: F811
    of_output, of_node = linked(api, totals), linked(api, totals, "by_segment")
    current = get(api, totals["id"])
    definition = current["document"]["definition"]
    definition["nodes"] = [item for item in definition["nodes"] if item["id"] != "out"]
    definition["edges"] = [item for item in definition["edges"] if item["to"]["node"] != "out"]
    put(api, current, current["document"])
    found = links(api)
    assert (found[of_output]["missing"], found[of_output]["outdated"]) == ("node", None)
    assert (found[of_node]["missing"], found[of_node]["outdated"]) == (None, False)
    ok(api.delete(f"/api/workflows/{totals['id']}"))
    assert {link["missing"] for link in links(api).values()} == {"workflow"}
    assert failed(refresh(api, of_node)) == (409, "publication_missing")
    assert data(api, of_node) == BEFORE and unlink(api, of_node).status_code == 200


def test_freezing_its_node_does_not_make_it_outdated(api, totals, data_dir):  # noqa: F811
    dataset, before = linked(api, totals, "by_segment"), linked(api, totals, "joined")
    of_output = linked(api, totals)
    workflow = frozen(api, totals, "by_segment")
    more_loans(data_dir)
    found = links(api)
    assert found[dataset]["outdated"] is False is found[of_output]["outdated"]  # the node keeps giving that table
    assert found[before]["outdated"] is True
    assert ok(refresh(api, dataset))["refreshed"] == {"changed": False}
    assert data(api, dataset) == BEFORE
    assert get(api, workflow["id"])["revision"] == workflow["revision"]


# -- making it again --------------------------------------------------------------------------------------------

def test_it_is_made_again_with_its_own_history_and_can_be_undone(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    step(api, dataset, where="total > 250")
    assert data(api, dataset) == [["Retail", 300]]
    more_loans(data_dir)
    state = ok(refresh(api, dataset))
    assert state["refreshed"] == {"changed": True} and links(api)[dataset]["outdated"] is False
    assert [item["function"] for item in entry(state, dataset)[0]["steps"]] == ["filter_rows"]
    assert data(api, dataset) == [["Commercial", 1200], ["Retail", 300]]
    ok(api.post(f"/api/datasets/{dataset}/undo"))
    assert data(api, dataset) == [["Retail", 300]] and links(api)[dataset]["outdated"] is True
    ok(api.post(f"/api/datasets/{dataset}/redo"))
    assert data(api, dataset) == [["Commercial", 1200], ["Retail", 300]] and links(api)[dataset]["outdated"] is False


def test_a_step_that_no_longer_fits_is_kept_and_said(api, totals):  # noqa: F811
    dataset = linked(api, totals)
    step(api, dataset, where="total > 250")
    changed(api, totals, "by_segment", kwargs={"group_by": ["segment"],
                                               "aggs": [{"column": "balance", "func": "sum", "alias": "amount"}]})
    state = ok(refresh(api, dataset))
    assert state["issues"][dataset]["index"] == 0 and len(entry(state, dataset)[0]["steps"]) == 1


def test_rows_removed_by_hand_are_to_be_checked(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    ok(api.post(f"/api/datasets/{dataset}/remove-rows", json={"rows": [[0, 1]]}))
    assert dataset not in ok(unlink(api, dataset))["rows_to_check"]  # the same data
    ok(api.post(f"/api/datasets/{dataset}/undo"))
    more_loans(data_dir)
    assert dataset in ok(refresh(api, dataset))["rows_to_check"]


def test_the_last_run_is_used_while_it_is_current(api, totals, data_dir, monkeypatch):  # noqa: F811
    dataset = linked(api, totals)
    more_loans(data_dir)
    result = ok(run(api, totals))
    ran = []
    original = core_adapter.run_workflow
    monkeypatch.setattr(core_adapter, "run_workflow", lambda *a, **k: ran.append(k["targets"]) or original(*a, **k))
    ok(refresh(api, dataset))
    assert ran == [] and entry(project(api), dataset)[1]["published"]["run_id"] == result["run_id"]
    changed(api, totals, "by_segment", kwargs={"group_by": ["segment"],
                                               "aggs": [{"column": "balance", "func": "max", "alias": "total"}]})
    ok(refresh(api, dataset))
    assert ran == [["out"]] and runs(api, totals)[0]["run_id"] == result["run_id"]  # it takes the place of no run


def test_the_same_data_only_renews_the_link(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    before = entry(project(api), dataset)[1]
    (data_dir / "loans.csv").write_text(LOANS + "4,20,1\n", encoding="utf-8")  # the dataset's filter leaves it out
    assert links(api)[dataset]["outdated"] is True
    state = ok(refresh(api, dataset))
    after = entry(state, dataset)[1]
    assert state["refreshed"] == {"changed": False} and state["undo"] == {} or dataset not in state["undo"]
    assert after["path"] == before["path"] and after["published"]["fingerprint"] != before["published"]["fingerprint"]
    assert links(api)[dataset]["outdated"] is False


def test_a_file_that_is_gone_is_made_again(api, totals):  # noqa: F811
    dataset = linked(api, totals)
    (folder(api) / entry(project(api), dataset)[1]["path"]).unlink()
    assert ok(refresh(api, dataset))["refreshed"] == {"changed": False}
    assert data(api, dataset) == BEFORE


def test_a_run_that_fails_changes_nothing(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    before = project(api)["manifest"]
    changed(api, totals, "joined", kwargs={"on": ["nothing"]})
    answer = refresh(api, dataset)
    assert failed(answer) == (409, "workflow_execution_failed")
    assert answer.json()["detail"]["details"]["node_id"] == "joined"
    (data_dir / "clients.csv").unlink()
    assert failed(refresh(api, dataset)) == (409, "source_missing")
    assert project(api)["manifest"]["sources"] == before["sources"] and data(api, dataset) == BEFORE


def test_making_it_again_can_be_cancelled(api, totals, data_dir, monkeypatch):  # noqa: F811
    from databroom_gui.services import tasks

    monkeypatch.setattr(tasks, "QUICK_SECONDS", 0.0)
    dataset = linked(api, totals)
    more_loans(data_dir)
    original = core_adapter.run_workflow

    def held(*args, **options):
        while not options["cancel"]():
            time.sleep(0.01)
        return original(*args, **options)

    monkeypatch.setattr(core_adapter, "run_workflow", held)
    task = refresh(api, dataset, TASK).json()["task"]
    assert (task["kind"], task["name"]) == ("refresh", "out")
    ok(api.post(f"/api/tasks/{task['id']}/cancel"))
    while ok(api.get(f"/api/tasks/{task['id']}"))["status"] in ("running", "cancelling"):
        time.sleep(0.01)
    assert ok(api.get(f"/api/tasks/{task['id']}"))["status"] == "cancelled"
    assert links(api)[dataset]["outdated"] is True and data(api, dataset) == BEFORE


def test_a_branch_keeps_its_data_until_it_is_updated_too(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    step(api, dataset, where="total > 0")
    branch = ok(api.post(f"/api/datasets/{dataset}/branch", json={"at": 1}))["dataset_id"]
    more_loans(data_dir)
    ok(refresh(api, dataset))
    found = links(api)
    assert (found[dataset]["outdated"], found[branch]["outdated"]) == (False, True)
    assert data(api, branch) == BEFORE and data(api, dataset) == [["Commercial", 1200], ["Retail", 300]]


def test_it_can_be_unlinked(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    step(api, dataset, where="total > 250")
    before = entry(project(api), dataset)[1]
    state = ok(unlink(api, dataset))
    assert entry(state, dataset)[1] == {key: value for key, value in before.items() if key != "published"}
    more_loans(data_dir)
    assert links(api) == {} and data(api, dataset) == [["Retail", 300]]
    assert failed(refresh(api, dataset)) == (409, "not_linked")
    ok(api.post(f"/api/datasets/{dataset}/undo"))
    assert links(api)[dataset]["outdated"] is True


def test_what_is_joined_with_it_is_not_old_for_being_unlinked(api, totals, datasets):  # noqa: F811
    dataset = linked(api, totals)
    step(api, datasets["clients"], "join", other=dataset, on=["segment"])
    state = ok(unlink(api, dataset))
    assert [item["outdated"] for item in state["snapshots"].values()] == [False]


# -- one made from another, and cycles --------------------------------------------------------------------------

def reading(api, dataset, **config):
    """A workflow that filters a dataset."""
    return build(api, [node("s_kept", "source", source=dataset, **config),
                       node("some", "operation", operation="filter_rows", kwargs={"where": "total > 0"}),
                       node("out", "output", name="some")], [edge("s_kept", "some"), edge("some", "out")])


def test_one_made_from_an_outdated_one_says_so(api, totals, data_dir):  # noqa: F811
    first = linked(api, totals, name="First")
    second = linked(api, reading(api, first), name="Second")
    assert links(api)[second] == {**links(api)[second], "outdated": False, "before": []}
    more_loans(data_dir)
    assert (links(api)[second]["outdated"], links(api)[second]["before"]) == (False, [first])
    ok(refresh(api, first))
    assert (links(api)[second]["outdated"], links(api)[second]["before"]) == (True, [])
    ok(refresh(api, second))
    assert links(api)[second]["outdated"] is False


def cycles(workflow):
    return [(issue["node_id"], issue["details"]) for issue in workflow["graph"]["issues"]
            if issue["code"] == "project_cycle"]


def test_a_dataset_cannot_be_made_from_itself(api, totals, datasets):  # noqa: F811
    dataset = linked(api, totals, name="Totals")
    assert cycles(get(api, totals["id"])) == []
    before = get(api, totals["id"])
    workflow = changed(api, totals, "s_clients", source=dataset)
    cycle = {"node_id": "out", "dataset": "Totals", "source": "Totals"}
    assert cycles(workflow) == [("out", cycle)]
    for scope in ({}, {"scope": "until", "targets": ["out"]}, {"mode": "preview"}):
        answer = run(api, workflow, **scope)
        assert failed(answer) == (409, "project_cycle") and answer.json()["detail"]["details"] == cycle
    assert ok(run(api, workflow, scope="until", targets=["s_clients"]))["status"] == "success"  # so it can be frozen
    assert len(cycles(frozen(api, workflow, "s_clients"))) == 0
    workflow = ok(api.post(f"/api/workflows/{totals['id']}/undo",
                           json={"revision": get(api, totals["id"])["revision"]}))["workflow"]
    assert failed(refresh(api, dataset)) == (409, "project_cycle") and links(api)[dataset]["cycle"]
    # going back, unlinking it or giving the source another dataset leave none
    undone = ok(api.post(f"/api/workflows/{totals['id']}/undo", json={"revision": workflow["revision"]}))["workflow"]
    assert undone["document"] == before["document"] and cycles(undone) == []
    redone = ok(api.post(f"/api/workflows/{totals['id']}/redo", json={"revision": undone["revision"]}))["workflow"]
    assert len(cycles(redone)) == 1
    ok(unlink(api, dataset))
    assert cycles(get(api, totals["id"])) == [] and not links(api)


def test_a_frozen_source_leaves_no_cycle(api, totals):  # noqa: F811
    dataset = linked(api, totals)
    second = reading(api, dataset)
    kept = frozen(api, second, "s_kept")["document"]["definition"]["nodes"][0]["snapshot"]
    current = get(api, totals["id"])
    next(item for item in current["document"]["definition"]["nodes"]
         if item["id"] == "s_clients").update(config={"source": dataset}, snapshot=kept)
    workflow = put(api, current, current["document"])
    assert cycles(workflow) == [] and links(api)[dataset]["cycle"] is False


def test_a_cycle_through_another_workflow_is_told_in_both(api, totals):  # noqa: F811
    first = linked(api, totals, name="First")
    other = reading(api, first)
    second = linked(api, other, name="Second")
    workflow = changed(api, totals, "s_clients", source="Second")  # by its name
    assert cycles(workflow) == [("out", {"node_id": "out", "dataset": "First", "source": "Second"})]
    assert cycles(get(api, other["id"])) == [("out", {"node_id": "out", "dataset": "Second", "source": "First"})]
    assert {dataset for dataset, link in links(api).items() if link["cycle"]} == {first, second}
    assert failed(run(api, get(api, other["id"]))) == (409, "project_cycle")


def test_publishing_never_makes_one(api, totals):  # noqa: F811
    """A source that names no dataset of the project reads its own definition: a dataset with its name would take its
    place."""
    current = get(api, totals["id"])
    origin = next(item for item in current["document"]["definition"]["nodes"] if item["id"] == "s_clients")
    clients = next(source["path"] for source in project(api)["manifest"]["sources"].values()
                   if source["path"].endswith("clients.csv"))
    origin["config"] = {"source": "outside", "definition": {"path": clients}}
    workflow = put(api, current, current["document"])
    result = ok(run(api, workflow))
    assert failed(publish(api, workflow, result, "out", name="outside")) == (409, "project_cycle")
    assert managed(folder(api)) == []
    assert links(api) == {} and len(project(api)["manifest"]["datasets"]) == 2
    ok(publish(api, workflow, result, "out", name="outside", linked=False))


# -- files, saving and opening ----------------------------------------------------------------------------------

def reopen(api, path, **options):
    ok(api.post("/api/project/close", json={"discard": options.pop("discard", False)}))
    return ok(api.post("/api/projects/open", json={"path": str(path), **options}))


def test_it_is_the_same_after_saving_and_opening(api, totals, data_dir):  # noqa: F811
    dataset = linked(api, totals)
    step(api, dataset, where="total > 250")
    ok(api.post("/api/project/save"))
    where = folder(api)
    reopen(api, where)
    assert links(api)[dataset]["outdated"] is False and data(api, dataset) == [["Retail", 300]]
    more_loans(data_dir)
    assert links(api)[dataset]["outdated"] is True


def test_the_files_nobody_needs_go_when_the_project_is_closed(api, totals, data_dir):  # noqa: F811
    where = folder(api)
    dataset = linked(api, totals)
    ok(api.post("/api/project/save"))
    first = managed(where)
    more_loans(data_dir)
    ok(refresh(api, dataset))
    assert len(managed(where)) == 2 and set(first) < set(managed(where))
    mine = where / "datasets" / "published" / "notes.txt"
    mine.write_text("not of the app", encoding="utf-8")
    reopen(api, where, discard=True)  # without saving: the new one goes and the one before is still used
    assert managed(where) == sorted([*first, "notes.txt"]) and data(api, dataset) == BEFORE

    ok(refresh(api, dataset))
    ok(api.post("/api/project/save"))
    reopen(api, where)
    assert len(managed(where)) == 3  # the version before the last save is kept as well
    ok(api.patch("/api/project", json={"name": "Another"}))
    ok(api.post("/api/project/save"))
    reopen(api, where)
    assert len(managed(where)) == 2 and first[0] not in managed(where)

    ok(api.delete(f"/api/datasets/{dataset}"))
    for name in ("Third", "Fourth"):
        ok(api.patch("/api/project", json={"name": name}))
        ok(api.post("/api/project/save"))
    reopen(api, where)
    assert managed(where) == ["notes.txt"]


def test_a_file_that_a_script_of_the_project_reads_stays(api, totals, data_dir):  # noqa: F811
    where = folder(api)
    dataset = linked(api, totals)
    path = entry(project(api), dataset)[1]["path"]
    (where / "scripts" / "mine.py").write_text(f"import pandas as pd\npd.read_parquet('{path}')\n", encoding="utf-8")
    ok(api.delete(f"/api/datasets/{dataset}"))
    ok(api.post("/api/project/save"))
    reopen(api, where)
    assert managed(where) == [Path(path).name]


def test_the_unsaved_changes_of_a_session_that_did_not_close_find_their_files(api, totals, data_dir):  # noqa: F811
    where = folder(api)
    ok(api.post("/api/project/save"))
    dataset = linked(api, totals)
    api.app.state.session.shutdown()
    assert len(managed(where)) == 1
    ok(api.post("/api/projects/open", json={"path": str(where), "recover": True}))
    assert links(api)[dataset]["outdated"] is False and data(api, dataset) == BEFORE


def test_an_export_never_replaces_its_file(api, totals):  # noqa: F811
    dataset = linked(api, totals)
    path = folder(api) / entry(project(api), dataset)[1]["path"]
    answer = api.post(f"/api/datasets/{dataset}/export",
                      json={"folder": str(path.parent), "name": path.stem, "format": "parquet", "overwrite": True})
    assert failed(answer) == (409, "protected_file")


def test_an_exported_workflow_takes_the_data_along(api, totals, out_dir, tmp_path):  # noqa: F811
    from databroom import workflow as core_workflow

    dataset = linked(api, totals)
    step(api, dataset, where="total > 250")
    second = reading(api, dataset)
    ok(api.post(f"/api/workflows/{second['id']}/export", json={"folder": str(out_dir), "name": "second"}))
    definition = json.loads((out_dir / "second.json").read_text(encoding="utf-8"))["definition"]["nodes"][0]
    read = definition["config"]["definition"]
    assert read["path"].startswith("second_snapshots/") and "published" not in read
    moved = tmp_path / "moved"
    shutil.copytree(out_dir, moved)
    shutil.rmtree(folder(api) / "datasets" / "published")
    result = core_workflow.run_workflow(core_workflow.load_workflow(moved / "second.json"), base_dir=moved)
    assert result.status == "success" and len(result.data("out")) == 1


@pytest.mark.parametrize("wrong", ["wf_1", {"workflow": "wf_1"}, {"workflow": 1, "node": "out"}, []])
def test_a_link_that_makes_no_sense_is_refused(api, totals, wrong):  # noqa: F811
    where = folder(api)
    linked(api, totals)
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    file = where / "project.broom.json"
    manifest = json.loads(file.read_text(encoding="utf-8"))
    next(source for source in manifest["sources"].values() if "published" in source)["published"] = wrong
    file.write_text(json.dumps(manifest), encoding="utf-8")
    assert failed(api.post("/api/projects/open", json={"path": str(where)})) == (400, "invalid_manifest")


def test_a_large_result_opens_with_a_sample(api, totals, monkeypatch):  # noqa: F811
    from databroom_gui.projects import session

    monkeypatch.setattr(session, "SAMPLE_THRESHOLD", 1)
    monkeypatch.setattr(session, "SAMPLE_ROWS", 1)
    dataset = linked(api, totals)
    state = project(api)
    assert entry(state, dataset)[0]["sample"] == {"rows": 1, "take": "first"} and state["samples"][dataset]["rows"] == 1


def test_only_its_own_files_are_ever_deleted(tmp_path):
    (tmp_path / "datasets" / "published").mkdir(parents=True)
    (tmp_path / "datasets" / "kept.parquet").write_bytes(b"x")
    ours = tmp_path / "datasets" / "published" / f"totals_{'a' * 12}.parquet"
    for path in (ours, ours.with_name("mine.parquet")):
        path.write_bytes(b"x")
    published_module.delete_unused(tmp_path)  # there is no manifest: nobody can tell
    assert ours.is_file()
    (tmp_path / "project.broom.json").write_text(json.dumps({"sources": {}}), encoding="utf-8")
    published_module.delete_unused(tmp_path)
    assert not ours.exists() and ours.with_name("mine.parquet").is_file()
    assert (tmp_path / "datasets" / "kept.parquet").is_file()
