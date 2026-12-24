"""Frozen nodes of the project's workflows: they keep giving the table of a file of the project, say when it is
outdated, and take that file along when the workflow is exported. And sources that stay at a step of the history."""

import json
import shutil
from pathlib import Path

from databroom import workflow as core_workflow

from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    LOANS, TASK, build, by_node, data_dir, datasets, edge, failed, get, node, ok, out_dir, put, rows, run, runs, totals,
    totals_of)

CLIENTS = "client_id,segment\n10,Retail\n20,Commercial\n"
BEFORE = [["Commercial", 200], ["Retail", 300]]


def take(api, workflow, node_id, headers=None, **body):
    return api.post(f"/api/workflows/{workflow['id']}/nodes/{node_id}/snapshot", headers=headers or {},
                    json={"revision": workflow["revision"], **body})


def changed(api, workflow, node_id, **keys):
    """The workflow with ``keys`` in a node; ``None`` takes one away."""
    document = get(api, workflow["id"])["document"]
    found = next(item for item in document["definition"]["nodes"] if item["id"] == node_id)
    found.update(keys)
    for key in [key for key, value in keys.items() if value is None]:
        del found[key]
    return put(api, get(api, workflow["id"]), document)


def freeze(api, workflow, node_id, **body):
    return changed(api, workflow, node_id, snapshot=ok(take(api, workflow, node_id, **body))["snapshot"])


def states(api, workflow):
    return ok(api.get(f"/api/workflows/{workflow['id']}/snapshots"))


def outdated(api, workflow):
    return {node_id: state["outdated"] for node_id, state in states(api, workflow).items()}


def add_step(api, dataset, where):
    return ok(api.post(f"/api/datasets/{dataset}/steps", json={"function": "filter_rows", "kwargs": {"where": where}}))


def project_folder(api):
    return Path(ok(api.get("/api/project"))["path"])


def kept_files(folder):
    return sorted(path.name for path in (folder / "workflows" / "snapshots").glob("*"))


# -- freezing and going back ------------------------------------------------------------------------------------

def test_a_frozen_node_stays_as_it_was(api, totals, datasets, data_dir):  # noqa: F811
    snapshot = ok(take(api, totals, "joined"))["snapshot"]
    assert snapshot["path"] == f"snapshots/{snapshot['sha256']}.parquet" and snapshot["rows"] == 2
    assert (project_folder(api) / "workflows" / snapshot["path"]).is_file()
    assert "snapshot" not in json.dumps(get(api, totals["id"])["document"])  # asking for it changes nothing
    frozen = changed(api, totals, "joined", snapshot=snapshot)
    assert states(api, frozen) == {"joined": {"outdated": False, "missing": False}}

    (data_dir / "loans.csv").write_text(LOANS + "4,20,1000\n", encoding="utf-8")
    (data_dir / "clients.csv").unlink()  # what is before it is not needed
    assert outdated(api, frozen) == {"joined": None}  # it cannot be told now
    result = ok(run(api, frozen))
    assert result["status"] == "success" and totals_of(api, frozen, result) == BEFORE
    assert set(by_node(result)) == {"joined", "by_segment", "out"}
    assert by_node(result)["joined"]["snapshot"]["sha256"] == snapshot["sha256"]
    assert ok(api.get(f"/api/workflows/{totals['id']}/history"))[0]["nodes"][0]["snapshot"]["path"].endswith(".parquet")

    (data_dir / "clients.csv").write_text(CLIENTS, encoding="utf-8")
    assert outdated(api, frozen) == {"joined": True}
    live = changed(api, frozen, "joined", snapshot=None)
    assert live["document"] == totals["document"] and states(api, live) == {}
    assert totals_of(api, live, ok(run(api, live))) == [["Commercial", 1200], ["Retail", 300]]


def test_only_what_follows_it_is_old_and_undoing_brings_it_back(api, totals, datasets):  # noqa: F811
    ok(run(api, totals))
    frozen = freeze(api, totals, "joined")
    old = {item["node_id"] for item in runs(api, frozen)[0]["nodes"] if item["stale"]}
    assert old == {"joined", "by_segment", "out"}
    result = ok(run(api, frozen))
    add_step(api, datasets["loans"], "balance > 250")  # before the frozen node: nothing after it changes
    assert not runs(api, frozen)[0]["stale"] and outdated(api, frozen) == {"joined": True}
    assert totals_of(api, frozen, result) == BEFORE
    undone = ok(api.post(f"/api/workflows/{totals['id']}/undo", json={"revision": frozen["revision"]}))["workflow"]
    assert undone["document"] == totals["document"]
    redone = ok(api.post(f"/api/workflows/{totals['id']}/redo", json={"revision": undone["revision"]}))["workflow"]
    assert redone["document"] == frozen["document"] and states(api, redone)["joined"]["missing"] is False


def test_it_is_taken_from_the_last_run_when_that_is_current(api, totals, datasets, monkeypatch):  # noqa: F811
    from databroom_gui.services import core_adapter

    ok(run(api, totals))
    ran = []
    original = core_adapter.run_workflow
    monkeypatch.setattr(core_adapter, "run_workflow", lambda *a, **k: ran.append(k["targets"]) or original(*a, **k))
    freeze(api, totals, "by_segment")
    assert ran == []
    add_step(api, datasets["loans"], "balance > 250")
    workflow = get(api, totals["id"])
    before = runs(api, totals)[0]["run_id"]
    again = ok(take(api, workflow, "by_segment"))["snapshot"]  # another one, of what it gives now
    assert ran == [["by_segment"]] and again["rows"] == 1
    assert runs(api, totals)[0]["run_id"] == before  # it takes the place of no run


def test_it_can_be_taken_as_a_task(api, totals):  # noqa: F811
    answer = take(api, totals, "joined", headers=TASK)
    assert answer.status_code in (200, 202)


def test_what_cannot_be_frozen_says_why(api, totals, datasets, data_dir):  # noqa: F811
    assert failed(take(api, {**totals, "revision": "x"}, "joined")) == (409, "revision_conflict")
    assert failed(take(api, totals, "nothing")) == (404, "not_found")
    assert failed(take(api, totals, "out")) == (422, "workflow_invalid_request")
    wrong = changed(api, totals, "joined", config={"operation": "join", "kwargs": {"on": ["nothing"]}})
    answer = take(api, wrong, "by_segment")
    assert failed(answer) == (409, "workflow_execution_failed")
    assert answer.json()["detail"]["details"]["node_id"] == "joined"
    (data_dir / "clients.csv").unlink()
    assert failed(take(api, wrong, "by_segment")) == (409, "source_missing")


def test_a_frozen_file_that_changed_or_is_gone_is_never_used(api, totals):  # noqa: F811
    frozen = freeze(api, totals, "joined")
    file = project_folder(api) / "workflows" / next(
        item for item in frozen["document"]["definition"]["nodes"] if item["id"] == "joined")["snapshot"]["path"]
    whole = file.read_bytes()
    file.write_bytes(whole + b" ")
    result = ok(run(api, frozen))
    assert result["status"] == "failed" and by_node(result)["joined"]["code"] == "workflow_snapshot_changed"
    file.unlink()
    assert states(api, frozen)["joined"]["missing"] is True
    answer = run(api, frozen)
    assert failed(answer) == (422, "workflow_snapshot_missing")
    assert answer.json()["detail"]["details"]["node_id"] == "joined"


def test_the_code_of_a_frozen_node_does_not_wait_for_trust(api, totals):  # noqa: F811
    source = "import pandas as pd\n\ndef same(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n"
    snapshot = ok(take(api, totals, "by_segment"))["snapshot"]
    document = totals["document"]
    spare = next(item for item in document["definition"]["nodes"] if item["id"] == "by_segment")
    spare.update(kind="custom", config={"operation": "custom_function",
                                        "kwargs": {"name": "same", "source": source, "params": {}}})
    live = put(api, totals, document)
    assert [item["node_id"] for item in live["graph"]["untrusted"]] == ["by_segment"]
    frozen = changed(api, live, "by_segment", snapshot=snapshot)
    assert frozen["graph"]["untrusted"] == [] and ok(run(api, frozen))["status"] == "success"


# -- the files --------------------------------------------------------------------------------------------------

def test_the_files_nothing_uses_go_when_the_project_is_closed(api, totals, datasets, tmp_path):  # noqa: F811
    folder = project_folder(api)
    kept = freeze(api, totals, "joined")
    add_step(api, datasets["loans"], "balance > 250")
    other = ok(take(api, kept, "joined"))["snapshot"]  # never put in the workflow
    mine = folder / "workflows" / "snapshots" / "notes.txt"
    mine.write_text("mine", encoding="utf-8")
    ok(api.post("/api/project/save"))
    assert len(kept_files(folder)) == 3  # undoing could still need them
    ok(api.post("/api/project/close", json={}))
    left = kept_files(folder)
    assert f"{other['sha256']}.parquet" not in left and len(left) == 2 and "notes.txt" in left

    ok(api.post("/api/projects/open", json={"path": str(folder)}))
    again = get(api, kept["id"])
    assert again["document"] == kept["document"] and ok(run(api, again))["status"] == "success"
    changed(api, again, "joined", snapshot=None)
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    assert len(kept_files(folder)) == 2  # the version of the workflow before that one still names it


def test_nothing_is_deleted_when_a_workflow_cannot_be_read(api, totals):  # noqa: F811
    folder = project_folder(api)
    ok(take(api, totals, "joined"))
    ok(api.post("/api/project/save"))
    (folder / "workflows" / "newer.json").write_text('{"format": "databroom-workflow", "version": 9}', encoding="utf-8")
    ok(api.post("/api/project/close", json={}))
    assert len(kept_files(folder)) == 1


def test_a_large_frozen_file_is_not_read_without_being_asked_for(api, totals, monkeypatch):  # noqa: F811
    from databroom_gui.projects import workflow_runs

    frozen = freeze(api, totals, "joined")
    ok(run(api, frozen, automatic=True))
    monkeypatch.setattr(workflow_runs, "AUTOMATIC_FULL_BYTES", 1000)  # the file of three rows is larger
    assert failed(run(api, frozen, automatic=True)) == (409, "automatic_limit")
    ok(run(api, frozen))


def test_an_export_never_replaces_a_frozen_file(api, totals, datasets):  # noqa: F811
    frozen = freeze(api, totals, "joined")
    folder = project_folder(api) / "workflows" / "snapshots"
    name = kept_files(project_folder(api))[0]
    target = {"folder": str(folder), "name": name[:-len(".parquet")], "format": "parquet", "overwrite": True}
    assert failed(api.post(f"/api/datasets/{datasets['clients']}/export", json=target)) == (409, "protected_file")
    result = ok(run(api, frozen))
    answer = api.post(f"/api/workflows/{frozen['id']}/runs/{result['run_id']}/publish",
                      json={"targets": {"out": {key: target[key] for key in ("folder", "name", "format")}},
                            "overwrite": True})
    assert failed(answer) == (422, "workflow_protected_path")


def test_an_exported_workflow_takes_its_frozen_data_along(api, totals, out_dir, data_dir, tmp_path):  # noqa: F811
    frozen = freeze(api, totals, "joined")
    written = Path(ok(api.post(f"/api/workflows/{frozen['id']}/export", json={"folder": str(out_dir)}))["written"])
    exported = core_workflow.load_workflow(written)
    snapshot = next(item for item in exported.nodes if item["id"] == "joined")["snapshot"]
    assert snapshot["path"] == f"Totals_snapshots/{snapshot['sha256']}.parquet"
    moved = tmp_path / "elsewhere"
    shutil.move(str(out_dir), str(moved))
    shutil.rmtree(data_dir)
    alone = core_workflow.run_workflow(core_workflow.load_workflow(moved / "Totals.json"), base_dir=moved)
    assert alone.status == "success" and sorted(alone.data("out").values.tolist()) == BEFORE

    for name in kept_files(project_folder(api)):  # as in another project
        (project_folder(api) / "workflows" / "snapshots" / name).unlink()
    brought = ok(api.post("/api/workflows/import", json={"path": str(moved / "Totals.json")}))["workflow"]
    shutil.rmtree(moved)
    result = ok(run(api, brought))
    assert result["status"] == "success" and totals_of(api, brought, result) == BEFORE


def test_a_workflow_that_arrives_without_its_data_opens_and_says_it(api, totals, out_dir):  # noqa: F811
    frozen = freeze(api, totals, "joined")
    ok(api.post(f"/api/workflows/{frozen['id']}/export", json={"folder": str(out_dir)}))
    shutil.rmtree(out_dir / "Totals_snapshots")
    brought = ok(api.post("/api/workflows/import", json={"path": str(out_dir / "Totals.json")}))["workflow"]
    assert states(api, brought)["joined"]["missing"] is True
    assert failed(run(api, brought)) == (422, "workflow_snapshot_missing")


def test_the_files_an_imported_workflow_names_from_its_folder_are_still_found(api, data_dir, datasets):  # noqa: F811
    document = core_workflow.new_workflow("Theirs").document
    document["definition"].update(
        nodes=[node("s_a", "source", source="a", definition="clients.csv"),
               node("s_b", "source", source="b", definition={"path": "clients.csv"}),
               node("both", "combine", operation="concat"), node("out", "output", name="both")],
        edges=[edge("s_a", "both", "inputs"), {**edge("s_b", "both", "inputs"), "order": 2}, edge("both", "out")])
    document["definition"]["edges"][0]["order"] = 1
    (data_dir / "theirs.json").write_text(json.dumps(document), encoding="utf-8")
    brought = ok(api.post("/api/workflows/import", json={"path": str(data_dir / "theirs.json")}))["workflow"]
    result = ok(run(api, brought))
    assert result["status"] == "success" and by_node(result)["out"]["rows"] == 4


# -- a snapshot of the project as a source ----------------------------------------------------------------------

def test_a_snapshot_of_the_project_becomes_a_frozen_source(api, datasets):  # noqa: F811
    state = ok(api.post(f"/api/datasets/{datasets['clients']}/steps",
                        json={"function": "join", "kwargs": {"other": datasets["loans"], "on": ["client_id"]}}))
    entry = state["manifest"]["snapshots"][0]
    made = ok(api.post("/api/workflows/snapshots", json={"snapshot": entry["id"]}))
    assert made["source"] == datasets["loans"] and made["label"] == "loans"
    assert made["snapshot"]["sha256"] == entry["sha256"] and made["snapshot"]["rows"] == 2
    workflow = build(api, [
        {**node("s_loans", "source", source=made["source"]), "snapshot": made["snapshot"]},
        node("out", "output", name="kept"),
    ], [edge("s_loans", "out")])
    assert outdated(api, workflow) == {"s_loans": False}
    add_step(api, datasets["loans"], "balance > 250")
    assert outdated(api, workflow) == {"s_loans": True}
    assert len(rows(api, workflow, ok(run(api, workflow)), "out")["rows"]) == 2
    late = ok(api.post("/api/workflows/snapshots", json={"snapshot": entry["id"]}))["snapshot"]
    assert outdated(api, changed(api, workflow, "s_loans", snapshot=late)) == {"s_loans": True}

    ok(api.delete(f"/api/datasets/{datasets['loans']}"))  # it does not hold the one of the project
    alone = ok(api.post("/api/workflows/snapshots", json={"snapshot": entry["id"]}))
    assert alone["source"] == entry["id"] and "fingerprint" not in alone["snapshot"].get("origin", {})
    ok(api.delete(f"/api/datasets/{datasets['clients']}"))
    ok(api.delete(f"/api/snapshots/{entry['id']}"))
    ok(api.post("/api/project/save"))
    assert ok(run(api, get(api, workflow["id"])))["status"] == "success"
    assert failed(api.post("/api/workflows/snapshots", json={"snapshot": entry["id"]})) == (404, "snapshot_not_found")


# -- a source at a step of the history --------------------------------------------------------------------------

def test_a_source_can_stay_at_a_step_of_its_history(api, totals, datasets, out_dir):  # noqa: F811
    steps = add_step(api, datasets["loans"], "balance > 250")["manifest"]["datasets"][0]["steps"]
    config = {"source": datasets["loans"], "state": {"step": steps[0]["id"]}}
    workflow = changed(api, totals, "s_loans", config=config)
    result = ok(run(api, workflow))
    assert totals_of(api, workflow, result) == BEFORE  # the later step does not count
    ok(api.delete(f"/api/datasets/{datasets['loans']}/steps/{steps[1]['id']}"))
    assert not runs(api, workflow)[0]["stale"]

    written = ok(api.post(f"/api/workflows/{workflow['id']}/export", json={"folder": str(out_dir)}))["written"]
    alone = core_workflow.run_workflow(core_workflow.load_workflow(written), base_dir=out_dir)
    assert sorted(alone.data("out").values.tolist()) == BEFORE

    ok(api.delete(f"/api/datasets/{datasets['loans']}/steps/{steps[0]['id']}"))
    assert {item["node_id"] for item in runs(api, workflow)[0]["nodes"] if item["stale"]} \
        == {"s_loans", "joined", "by_segment", "out"}
    answer = run(api, workflow)
    assert failed(answer) == (409, "state_missing") and answer.json()["detail"]["details"]["node_id"] == "s_loans"
    told = ok(api.get(f"/api/workflows/{workflow['id']}/nodes/joined/inputs"))
    assert told["problem"]["code"] == "state_missing" and told["problem"]["node_id"] == "s_loans"
