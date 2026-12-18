"""GUI 0.3 from a historical state (the state after k steps): insert there, replace the later steps, or create
an independent dataset with the same source and a copy of the first k steps (decision D3)."""

import json
from pathlib import Path

import pytest

from databroom_gui.projects import manifest as mf

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"
CLEAN_NAMES = {"remove_empty": False, "snake_case": True, "remove_accents": False}


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


@pytest.fixture
def dataset_id(api, project, tmp_path):
    """sales.csv with three steps: clean names, drop empty rows, rename client_name -> client."""
    (tmp_path / "sales.csv").write_bytes(SALES.encode())
    state = api.post("/api/datasets/import", json={"path": str(tmp_path / "sales.csv"), "sep": ";"}).json()
    dataset_id = state["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "remove_empty_rows")
    apply(api, dataset_id, "rename_columns", mapping={"client_name": "client"})
    return dataset_id


def apply(api, dataset_id, function, index=None, replace=None, **kwargs):
    body = {"function": function, "kwargs": kwargs}
    if index is not None:
        body["index"] = index
    if replace is not None:
        body["replace"] = replace
    return api.post(f"/api/datasets/{dataset_id}/steps", json=body)


def branch(api, dataset_id, at, name=None, step=None):
    body = {"at": at}
    if name is not None:
        body["name"] = name
    if step is not None:
        body["step"] = step
    return api.post(f"/api/datasets/{dataset_id}/branch", json=body)


def dataset(state, dataset_id):
    return next(item for item in state["manifest"]["datasets"] if item["id"] == dataset_id)


def functions(state, dataset_id):
    return [step["function"] for step in dataset(state, dataset_id)["steps"]]


def current(api, dataset_id, **params):
    body = api.get(f"/api/datasets/{dataset_id}/preview", params=params).json()
    return [c["name"] for c in body["columns"]], body


def get_state(api):
    return api.get("/api/project").json()


def make_failing(api, dataset_id):
    """Disable the name cleaning: the rename (step 3) then fails."""
    clean = dataset(get_state(api), dataset_id)["steps"][0]
    return api.patch(f"/api/datasets/{dataset_id}/steps/{clean['id']}", json={"enabled": False}).json()


# -- replace the later steps -----------------------------------------------------------------

def test_replace_the_steps_after_an_earlier_state_is_one_undoable_change(api, dataset_id):
    before = dataset(get_state(api), dataset_id)["steps"]
    response = apply(api, dataset_id, "rename_columns", index=1, replace=True, mapping={"client_name": "buyer"})
    assert response.status_code == 200
    state = response.json()
    steps = dataset(state, dataset_id)["steps"]
    assert [s["function"] for s in steps] == ["clean_columns", "rename_columns"]
    assert steps[0]["id"] == before[0]["id"] and steps[1]["id"] not in {s["id"] for s in before}
    assert state["issues"][dataset_id] is None and state["dirty"] is True
    names, body = current(api, dataset_id)
    assert names == ["order_id", "buyer", "amount"] and body["total_rows"] == 4  # the empty row is back

    undone = api.post(f"/api/datasets/{dataset_id}/undo").json()
    assert dataset(undone, dataset_id)["steps"] == before
    assert current(api, dataset_id)[0] == ["order_id", "client", "amount"]
    redone = api.post(f"/api/datasets/{dataset_id}/redo").json()
    assert dataset(redone, dataset_id)["steps"] == steps


def test_replace_from_the_source_keeps_only_the_new_step(api, dataset_id):
    state = apply(api, dataset_id, "drop_duplicates", index=0, replace=True).json()
    assert functions(state, dataset_id) == ["drop_duplicates"]
    assert current(api, dataset_id)[0] == ["Order ID", "Client Name", "Amount"]


def test_replace_at_the_end_is_a_new_last_step(api, dataset_id):
    state = apply(api, dataset_id, "drop_duplicates", index=3, replace=True).json()
    assert functions(state, dataset_id) == ["clean_columns", "remove_empty_rows", "rename_columns", "drop_duplicates"]


def test_a_rejected_replacement_changes_nothing(api, dataset_id):
    before = get_state(api)
    response = apply(api, dataset_id, "rename_columns", index=1, replace=True, mapping={"missing": "x"})
    assert response.status_code == 422
    after = get_state(api)
    assert dataset(after, dataset_id)["steps"] == dataset(before, dataset_id)["steps"]
    assert after["undo"] == before["undo"]
    names, body = current(api, dataset_id)
    assert names == ["order_id", "client", "amount"] and body["total_rows"] == 3


def test_replacing_the_failing_step_clears_the_issue_but_not_after_it(api, dataset_id):
    make_failing(api, dataset_id)
    blocked = apply(api, dataset_id, "drop_duplicates", index=3, replace=True)
    assert (blocked.status_code, blocked.json()["detail"]["code"]) == (409, "step_failing")
    state = apply(api, dataset_id, "rename_columns", index=2, replace=True, mapping={"Client Name": "client"}).json()
    assert state["issues"][dataset_id] is None
    assert functions(state, dataset_id) == ["clean_columns", "remove_empty_rows", "rename_columns"]
    assert current(api, dataset_id)[0] == ["Order ID", "client", "Amount"]


# -- an independent dataset ----------------------------------------------------------------

def test_branch_copies_the_source_and_the_first_steps(api, project, dataset_id):
    original = dataset(get_state(api), dataset_id)
    response = branch(api, dataset_id, 2, name="Sales without empty rows")
    assert response.status_code == 200
    state = response.json()
    new_id = state["dataset_id"]
    assert [item["id"] for item in state["manifest"]["datasets"]] == [dataset_id, new_id]
    assert state["manifest"]["ui"]["active_dataset"] == new_id and state["dirty"] is True
    new = dataset(state, new_id)
    assert new["name"] == "Sales without empty rows" and new["source"] == original["source"]
    assert [(s["function"], s["kwargs"], s["enabled"]) for s in new["steps"]] == [
        (s["function"], s["kwargs"], s["enabled"]) for s in original["steps"][:2]]
    assert not {s["id"] for s in new["steps"]} & {s["id"] for s in original["steps"]}
    assert dataset(state, dataset_id) == original  # the original does not change
    assert state["issues"][new_id] is None and new_id not in state["undo"]
    assert len(state["manifest"]["sources"]) == 1  # no data is copied

    names, body = current(api, new_id)
    assert names == ["order_id", "client_name", "amount"] and body["total_rows"] == 3
    assert current(api, dataset_id)[0] == ["order_id", "client", "amount"]


def test_branch_with_a_new_step(api, dataset_id):
    step = {"function": "rename_columns", "kwargs": {"mapping": {"client_name": "buyer"}}}
    state = branch(api, dataset_id, 1, name="Buyers", step=step).json()
    new_id = state["dataset_id"]
    assert functions(state, new_id) == ["clean_columns", "rename_columns"]
    names, body = current(api, new_id)
    assert names == ["order_id", "buyer", "amount"] and body["total_rows"] == 4
    # the new dataset has its own history: undo removes its last step, the original is untouched
    undone = api.post(f"/api/datasets/{new_id}/undo").json()
    assert functions(undone, new_id) == ["clean_columns"]
    assert len(dataset(undone, dataset_id)["steps"]) == 3


def test_branch_from_the_source(api, dataset_id):
    state = branch(api, dataset_id, 0).json()
    new = dataset(state, state["dataset_id"])
    assert new["steps"] == [] and new["name"] == "sales - step 0"
    assert current(api, new["id"])[0] == ["Order ID", "Client Name", "Amount"]


def test_branch_keeps_disabled_steps_disabled(api, dataset_id):
    steps = dataset(get_state(api), dataset_id)["steps"]
    api.patch(f"/api/datasets/{dataset_id}/steps/{steps[1]['id']}", json={"enabled": False})
    state = branch(api, dataset_id, 3).json()
    assert [s["enabled"] for s in dataset(state, state["dataset_id"])["steps"]] == [True, False, True]
    assert current(api, state["dataset_id"])[1]["total_rows"] == 4


def test_a_failing_new_step_adds_no_dataset(api, dataset_id):
    before = get_state(api)
    response = branch(api, dataset_id, 1, step={"function": "rename_columns", "kwargs": {"mapping": {"x": "y"}}})
    assert response.status_code == 422
    after = get_state(api)
    assert after["manifest"]["datasets"] == before["manifest"]["datasets"]
    assert after["manifest"]["ui"]["active_dataset"] == dataset_id


def test_branch_names_are_unique(api, dataset_id):
    first = branch(api, dataset_id, 1, name="Copy").json()
    second = branch(api, dataset_id, 1, name="Copy").json()
    assert dataset(first, first["dataset_id"])["name"] == "Copy"
    assert dataset(second, second["dataset_id"])["name"] == "Copy (2)"


@pytest.mark.parametrize("at", [4, 99])
def test_branch_rejects_positions_past_the_end(api, dataset_id, at):
    response = branch(api, dataset_id, at)
    assert (response.status_code, response.json()["detail"]["code"]) == (422, "invalid_request")


def test_branch_after_a_failing_step_is_refused(api, dataset_id):
    make_failing(api, dataset_id)
    response = branch(api, dataset_id, 3)
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "step_failing")
    state = branch(api, dataset_id, 2).json()  # up to the state before it is fine
    assert functions(state, state["dataset_id"]) == ["clean_columns", "remove_empty_rows"]
    assert state["issues"][state["dataset_id"]] is None


def test_a_branch_survives_reopening_and_removing_the_original(api, project, dataset_id):
    new_id = branch(api, dataset_id, 2, name="Branch").json()["dataset_id"]
    api.post("/api/project/save")
    saved = json.loads((project / mf.MANIFEST_NAME).read_text(encoding="utf-8"))
    assert [item["name"] for item in saved["datasets"]] == ["sales", "Branch"]
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(project)})
    state = api.delete(f"/api/datasets/{dataset_id}").json()
    assert len(state["manifest"]["sources"]) == 1  # still used by the branch
    names, body = current(api, new_id)
    assert names == ["order_id", "client_name", "amount"] and body["total_rows"] == 3


def test_branch_needs_client_header(tmp_path):
    from fastapi.testclient import TestClient

    from databroom_gui.api.app import create_app

    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1") as client:
        assert client.post("/api/datasets/ds_x/branch", json={"at": 0}).status_code == 403
