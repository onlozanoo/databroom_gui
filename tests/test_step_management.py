"""GUI 0.3 step management: edit, enable / disable, move, insert and remove steps, undo / redo of any history
change, and failing steps kept and reported (decision D2)."""

import json
from pathlib import Path

import pytest

from databroom_gui.projects import manifest as mf

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"
CLEAN_NAMES = {"remove_empty": False, "snake_case": True, "remove_accents": False}


@pytest.fixture
def data_dir(tmp_path):
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "sales.csv").write_bytes(SALES.encode())
    return folder


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


@pytest.fixture
def dataset_id(api, project, data_dir):
    """sales.csv with three steps: clean names, drop empty rows, rename client_name -> client."""
    state = api.post("/api/datasets/import", json={"path": str(data_dir / "sales.csv"), "sep": ";"}).json()
    dataset_id = state["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "remove_empty_rows")
    apply(api, dataset_id, "rename_columns", mapping={"client_name": "client"})
    return dataset_id


def apply(api, dataset_id, function, index=None, **kwargs):
    body = {"function": function, "kwargs": kwargs}
    if index is not None:
        body["index"] = index
    response = api.post(f"/api/datasets/{dataset_id}/steps", json=body)
    return response


def steps_of(state):
    return state["manifest"]["datasets"][0]["steps"]


def functions(state):
    return [step["function"] for step in steps_of(state)]


def current(api, dataset_id, **params):
    body = api.get(f"/api/datasets/{dataset_id}/preview", params=params).json()
    return [c["name"] for c in body["columns"]], body


def step_url(dataset_id, step):
    return f"/api/datasets/{dataset_id}/steps/{step['id']}"


def get_state(api):
    return api.get("/api/project").json()


# -- edit ------------------------------------------------------------------------------

def test_edit_step_reruns_the_following_steps_and_keeps_its_identity(api, dataset_id):
    before = steps_of(get_state(api))
    rename = before[2]
    state = api.put(step_url(dataset_id, rename),
                    json={"function": "rename_columns", "kwargs": {"mapping": {"client_name": "customer"}}}).json()
    edited = steps_of(state)[2]
    assert edited["id"] == rename["id"] and edited["enabled"] is True
    assert edited["kwargs"] == {"mapping": {"client_name": "customer"}}
    assert state["dirty"] is True and state["undo"] == {dataset_id: 4} and state["issues"] == {dataset_id: None}
    assert current(api, dataset_id)[0] == ["order_id", "customer", "amount"]

    # editing a middle step runs the ones after it again
    clean = steps_of(state)[0]
    api.put(step_url(dataset_id, clean), json={"function": "clean_columns", "kwargs": {
        "remove_empty": False, "snake_case": False, "remove_accents": False}})
    names, body = current(api, dataset_id)
    assert body["issue"]["index"] == 2  # rename_columns: 'client_name' no longer exists
    assert names == ["Order ID", "Client Name", "Amount"]  # state before the failing step


def test_edit_with_invalid_parameters_changes_nothing(api, dataset_id):
    before = steps_of(get_state(api))
    response = api.put(step_url(dataset_id, before[2]),
                       json={"function": "rename_columns", "kwargs": {"mapping": {"missing": "x"}}})
    assert response.status_code == 422 and response.json()["detail"]["code"] == "operation_failed"
    state = get_state(api)
    assert steps_of(state) == before and state["undo"] == {dataset_id: 3}
    assert current(api, dataset_id)[0] == ["order_id", "client", "amount"]


def test_edit_with_the_same_parameters_is_not_an_undoable_change(api, dataset_id):
    rename = steps_of(get_state(api))[2]
    state = api.put(step_url(dataset_id, rename),
                    json={"function": "rename_columns", "kwargs": rename["kwargs"]}).json()
    assert state["undo"] == {dataset_id: 3}


def test_edit_a_disabled_step_keeps_it_disabled(api, dataset_id):
    rename = steps_of(get_state(api))[2]
    api.patch(step_url(dataset_id, rename), json={"enabled": False})
    state = api.put(step_url(dataset_id, rename),
                    json={"function": "rename_columns", "kwargs": {"mapping": {"amount": "total"}}}).json()
    assert steps_of(state)[2]["enabled"] is False and steps_of(state)[2]["kwargs"] == {"mapping": {"amount": "total"}}
    assert current(api, dataset_id)[0] == ["order_id", "client_name", "amount"]
    bad = api.put(step_url(dataset_id, rename), json={"function": "rename_columns", "kwargs": {"mapping": {"x": "y"}}})
    assert bad.status_code == 422  # validated on a sample of the state before it


def test_edit_unknown_step(api, dataset_id):
    response = api.put(f"/api/datasets/{dataset_id}/steps/st_nope", json={"function": "drop_duplicates"})
    assert (response.status_code, response.json()["detail"]["code"]) == (404, "step_not_found")


# -- enable / disable, move, insert, remove ---------------------------------------------------

def test_disable_and_enable_a_step(api, dataset_id):
    empty_rows = steps_of(get_state(api))[1]
    state = api.patch(step_url(dataset_id, empty_rows), json={"enabled": False}).json()
    assert steps_of(state)[1]["enabled"] is False and len(steps_of(state)) == 3
    assert current(api, dataset_id)[1]["total_rows"] == 4
    same = api.patch(step_url(dataset_id, empty_rows), json={"enabled": False}).json()
    assert same["undo"] == state["undo"]  # no change, nothing to undo
    api.patch(step_url(dataset_id, empty_rows), json={"enabled": True})
    assert current(api, dataset_id)[1]["total_rows"] == 3


def test_move_a_step(api, dataset_id):
    rename = steps_of(get_state(api))[2]
    response = api.post(step_url(dataset_id, rename) + "/move", json={"to": 0})
    state = response.json()
    assert functions(state) == ["rename_columns", "clean_columns", "remove_empty_rows"]
    # 'client_name' does not exist before the names are cleaned: kept and reported
    assert state["issues"][dataset_id]["index"] == 0
    names, body = current(api, dataset_id)
    assert names == ["Order ID", "Client Name", "Amount"] and body["issue"]["function"] == "rename_columns"

    back = api.post(step_url(dataset_id, rename) + "/move", json={"to": 2}).json()
    assert functions(back) == ["clean_columns", "remove_empty_rows", "rename_columns"]
    assert back["issues"][dataset_id] is None
    assert current(api, dataset_id)[0] == ["order_id", "client", "amount"]

    bad = api.post(step_url(dataset_id, rename) + "/move", json={"to": 3})
    assert (bad.status_code, bad.json()["detail"]["code"]) == (422, "invalid_step_edit")
    assert api.post(step_url(dataset_id, rename) + "/move", json={"to": -1}).status_code == 422


def test_insert_a_step(api, dataset_id):
    response = apply(api, dataset_id, "rename_columns", index=1, mapping={"amount": "total"})
    state = response.json()
    assert functions(state) == ["clean_columns", "rename_columns", "remove_empty_rows", "rename_columns"]
    assert current(api, dataset_id)[0] == ["order_id", "client", "total"]
    assert current(api, dataset_id, at=2)[0] == ["order_id", "client_name", "total"]
    bad = apply(api, dataset_id, "rename_columns", index=1, mapping={"missing": "x"})
    assert bad.status_code == 422 and len(steps_of(get_state(api))) == 4
    assert apply(api, dataset_id, "drop_duplicates", index=9).status_code == 422


def test_remove_a_step_and_undo_it(api, dataset_id):
    clean = steps_of(get_state(api))[0]
    state = api.delete(step_url(dataset_id, clean)).json()
    assert functions(state) == ["remove_empty_rows", "rename_columns"]
    assert state["issues"][dataset_id]["index"] == 1  # 'client_name' was made by the removed step
    state = api.post(f"/api/datasets/{dataset_id}/undo").json()
    assert steps_of(state)[0] == clean and state["issues"][dataset_id] is None
    assert current(api, dataset_id)[0] == ["order_id", "client", "amount"]


# -- failing steps (D2) -------------------------------------------------------------------

def make_failing(api, dataset_id):
    """Disable the name cleaning: the rename (step 3) then fails."""
    clean = steps_of(get_state(api))[0]
    return api.patch(step_url(dataset_id, clean), json={"enabled": False}).json()


def test_a_failing_step_blocks_new_steps_after_it(api, project, dataset_id):
    state = make_failing(api, dataset_id)
    assert state["issues"][dataset_id] == {
        "index": 2, "function": "rename_columns", "message": state["issues"][dataset_id]["message"]}

    response = apply(api, dataset_id, "drop_duplicates")
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "step_failing")
    assert api.post(f"/api/datasets/{dataset_id}/preview-step",
                    json={"function": "drop_duplicates"}).status_code == 409
    # inserting before the failing step or editing it is allowed
    assert apply(api, dataset_id, "rename_columns", index=2, mapping={"Client Name": "client_name"}).status_code == 200
    fixed = get_state(api)
    assert fixed["issues"][dataset_id] is None
    assert current(api, dataset_id)[0] == ["Order ID", "client", "Amount"]

    # saved with the failing step, reopened: reported again, nothing lost
    api.post(f"/api/datasets/{dataset_id}/undo")
    api.post("/api/project/save")
    api.post("/api/project/close", json={})
    reopened = api.post("/api/projects/open", json={"path": str(project)}).json()
    assert len(steps_of(reopened)) == 3 and reopened["issues"] == {}
    assert current(api, dataset_id)[1]["issue"]["index"] == 2
    assert get_state(api)["issues"][dataset_id]["index"] == 2


def test_disabling_the_failing_step_clears_the_issue(api, dataset_id):
    state = make_failing(api, dataset_id)
    rename = steps_of(state)[2]
    state = api.patch(step_url(dataset_id, rename), json={"enabled": False}).json()
    assert state["issues"][dataset_id] is None
    assert apply(api, dataset_id, "drop_duplicates").status_code == 200


def test_editing_the_failing_step_fixes_it_and_later_steps_need_it_first(api, dataset_id):
    apply(api, dataset_id, "drop_duplicates")
    state = make_failing(api, dataset_id)
    rename, later = steps_of(state)[2], steps_of(state)[3]
    blocked = api.put(step_url(dataset_id, later), json={"function": "drop_duplicates", "kwargs": {}})
    assert (blocked.status_code, blocked.json()["detail"]["code"]) == (409, "step_failing")
    fixed = api.put(step_url(dataset_id, rename),
                    json={"function": "rename_columns", "kwargs": {"mapping": {"Client Name": "client"}}}).json()
    assert fixed["issues"][dataset_id] is None
    assert current(api, dataset_id)[0] == ["Order ID", "client", "Amount"]


def test_apply_pipeline_is_blocked_by_a_failing_step(api, project, dataset_id):
    saved = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "p"})
    assert saved.status_code == 200
    pipeline_id = saved.json()["manifest"]["pipelines"][0]["id"]
    make_failing(api, dataset_id)
    response = api.post("/api/pipelines/apply", json={"dataset_id": dataset_id, "pipeline_id": pipeline_id})
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "step_failing")
    assert len(steps_of(get_state(api))) == 3


# -- undo / redo of any change -----------------------------------------------------------

def test_undo_and_redo_every_kind_of_change(api, dataset_id):
    original = steps_of(get_state(api))
    rename = original[2]
    api.put(step_url(dataset_id, rename), json={"function": "rename_columns",
                                                "kwargs": {"mapping": {"client_name": "c"}}})
    api.patch(step_url(dataset_id, original[1]), json={"enabled": False})
    api.post(step_url(dataset_id, original[0]) + "/move", json={"to": 1})
    api.delete(step_url(dataset_id, original[1]))
    changed = steps_of(get_state(api))

    for _ in range(4):
        api.post(f"/api/datasets/{dataset_id}/undo")
    state = get_state(api)
    assert steps_of(state) == original and state["redo"] == {dataset_id: 4}
    assert current(api, dataset_id)[0] == ["order_id", "client", "amount"]

    for _ in range(4):
        api.post(f"/api/datasets/{dataset_id}/redo")
    state = get_state(api)
    assert steps_of(state) == changed and state["redo"] == {}
    assert api.post(f"/api/datasets/{dataset_id}/redo").status_code == 409


def test_a_new_change_drops_what_was_undone(api, dataset_id):
    rename = steps_of(get_state(api))[2]
    api.patch(step_url(dataset_id, rename), json={"enabled": False})
    assert api.post(f"/api/datasets/{dataset_id}/undo").json()["redo"] == {dataset_id: 1}
    assert api.post(step_url(dataset_id, rename) + "/move", json={"to": 0}).json()["redo"] == {}


def test_undo_after_reopening_removes_the_last_step(api, project, dataset_id):
    api.post("/api/project/save")
    api.post("/api/project/close", json={})
    reopened = api.post("/api/projects/open", json={"path": str(project)}).json()
    assert reopened["undo"] == {}
    state = api.post(f"/api/datasets/{dataset_id}/undo").json()
    assert functions(state) == ["clean_columns", "remove_empty_rows"] and state["redo"] == {dataset_id: 1}


def test_changes_after_the_first_affected_step_do_not_read_the_source(api, dataset_id, monkeypatch):
    from databroom_gui.services import core_adapter

    current(api, dataset_id)  # the current state is built
    calls = []
    original = core_adapter.replay
    monkeypatch.setattr(core_adapter, "replay", lambda *a, **k: calls.append(a) or original(*a, **k))
    steps = steps_of(get_state(api))
    api.patch(step_url(dataset_id, steps[2]), json={"enabled": False})
    api.put(step_url(dataset_id, steps[1]), json={"function": "remove_empty_rows", "kwargs": {"threshold": 0.5}})
    api.post(step_url(dataset_id, steps[2]) + "/move", json={"to": 1})
    api.post(f"/api/datasets/{dataset_id}/undo")
    api.post(f"/api/datasets/{dataset_id}/redo")
    assert calls == []  # brought back with Core's history (step_back), then resumed


def test_saved_changes_survive_reopening(api, project, dataset_id):
    steps = steps_of(get_state(api))
    api.patch(step_url(dataset_id, steps[1]), json={"enabled": False})
    api.post(step_url(dataset_id, steps[2]) + "/move", json={"to": 1})
    api.post("/api/project/save")
    saved = json.loads((project / mf.MANIFEST_NAME).read_text(encoding="utf-8"))
    api.post("/api/project/close", json={})
    reopened = api.post("/api/projects/open", json={"path": str(project)}).json()
    assert steps_of(reopened) == saved["datasets"][0]["steps"]
    assert [s["id"] for s in steps_of(reopened)] == [steps[0]["id"], steps[2]["id"], steps[1]["id"]]
    assert steps_of(reopened)[2]["enabled"] is False
    names, body = current(api, dataset_id)
    assert names == ["order_id", "client", "amount"] and body["total_rows"] == 4


# -- preview of an edit / insert -----------------------------------------------------------

def preview(api, dataset_id, function, mode="append", at=None, **kwargs):
    body = {"function": function, "kwargs": kwargs, "mode": mode}
    if at is not None:
        body["at"] = at
    return api.post(f"/api/datasets/{dataset_id}/preview-step", json=body)


def test_preview_an_edit_runs_on_the_state_before_the_step_and_checks_the_following(api, dataset_id):
    clean = preview(api, dataset_id, "clean_columns", mode="edit", at=0,
                    remove_empty=False, snake_case=False, remove_accents=False).json()
    assert clean["at"] == 0 and clean["mode"] == "edit"
    assert [c["name"] for c in clean["columns"]] == ["Order ID", "Client Name", "Amount"]
    later = clean["later"]
    assert [s["status"] for s in later["steps"]] == ["ok", "ok", "error"]
    assert later["first_error"] == 2 and "client_name" in later["steps"][2]["message"]

    rename = preview(api, dataset_id, "rename_columns", mode="edit", at=2, mapping={"amount": "total"}).json()
    assert [c["name"] for c in rename["columns"]] == ["order_id", "client_name", "total"]
    assert rename["later"]["ok"] is True
    # nothing changed
    assert len(steps_of(get_state(api))) == 3 and get_state(api)["undo"] == {dataset_id: 3}


def test_preview_an_insert(api, dataset_id):
    body = preview(api, dataset_id, "rename_columns", mode="insert", at=1, mapping={"client_name": "x"}).json()
    assert [c["name"] for c in body["columns"]] == ["order_id", "x", "amount"]
    assert [s["status"] for s in body["later"]["steps"]] == ["ok", "ok", "error"]  # rename of client_name


@pytest.mark.parametrize("mode, at", [("edit", None), ("edit", 3), ("insert", 4), ("bogus", 0)])
def test_preview_rejects_invalid_positions(api, dataset_id, mode, at):
    assert preview(api, dataset_id, "drop_duplicates", mode=mode, at=at).status_code == 422


def test_preview_append_has_no_later_report(api, dataset_id):
    body = preview(api, dataset_id, "drop_duplicates").json()
    assert "later" not in body and body["mode"] == "append" and body["at"] is None


def test_step_writes_need_client_header(tmp_path):
    from fastapi.testclient import TestClient

    from databroom_gui.api.app import create_app

    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1") as client:
        assert client.put("/api/datasets/ds_x/steps/st_x", json={"function": "x"}).status_code == 403
        assert client.patch("/api/datasets/ds_x/steps/st_x", json={"enabled": False}).status_code == 403
        assert client.post("/api/datasets/ds_x/steps/st_x/move", json={"to": 0}).status_code == 403
        assert client.delete("/api/datasets/ds_x/steps/st_x").status_code == 403
