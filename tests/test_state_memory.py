"""States of the history in memory (0.4.1): the source is read once, and results do not depend on the limit."""

import os

import pytest

from databroom_gui import config
from databroom_gui.services import core_adapter

ROWS = 400
CLIENTS = ["Ana", "Luis", "Eva"]
DATA = "Order ID;Client;Amount\n" + "".join(f"{i};{CLIENTS[i % 3]};{(i * 37) % 101}\n" for i in range(ROWS))
STEPS = [
    ("clean_columns", {"remove_empty": False, "snake_case": True, "remove_accents": False}),
    ("sort_rows", {"by": ["amount"]}),
    ("filter_rows", {"where": "amount > 20"}),
    ("transform_text", {"columns": ["client"], "steps": ["upper"]}),
    ("sort_rows", {"by": ["order_id"], "descending": True}),
]


@pytest.fixture
def reads(monkeypatch):
    """Files read by Core as a dataset."""
    files = []
    original = core_adapter.load
    monkeypatch.setattr(core_adapter, "load", lambda *a, **k: files.append(a[0]) or original(*a, **k))
    return files


@pytest.fixture(params=["512", "0"])
def limit(request, monkeypatch):
    monkeypatch.setenv("DATABROOM_GUI_STATE_MEMORY_MB", request.param)
    return float(request.param)


@pytest.mark.parametrize("value, expected", [(None, "0"), ("50", "50")])
def test_freed_memory_goes_back_to_the_system(monkeypatch, value, expected):
    """Set when the app starts, unless the user chose a value."""
    import uvicorn

    from databroom_gui import cli

    monkeypatch.setenv("MIMALLOC_PURGE_DELAY", value or "")
    if value is None:
        monkeypatch.delenv("MIMALLOC_PURGE_DELAY")
    seen = []

    def run(server):
        seen.append(os.environ["MIMALLOC_PURGE_DELAY"])
        server.started = True

    monkeypatch.setattr(uvicorn.Server, "run", run)
    assert cli.main(["--no-browser"]) == 0 and seen == [expected]


def load_file(api, tmp_path, name="sales"):
    (tmp_path / f"{name}.csv").write_text(DATA, encoding="utf-8")
    state = ok(api.post("/api/datasets/import", json={"path": str(tmp_path / f"{name}.csv"), "sep": ";"}))
    return state["manifest"]["ui"]["active_dataset"]


@pytest.fixture
def dataset_id(api, tmp_path, limit, reads):
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))
    dataset_id = load_file(api, tmp_path)
    for function, kwargs in STEPS:
        ok(api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs}))
    return dataset_id


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def table(api, dataset_id, at=None):
    params = {"limit": ROWS} if at is None else {"limit": ROWS, "at": at}
    body = ok(api.get(f"/api/datasets/{dataset_id}/preview", params=params))
    return [c["name"] for c in body["columns"]], body["rows"], body["total_rows"]


def kept(api, dataset_id):
    """Which states of the dataset are in memory, from the original data to the current one."""
    return [state is not None for state in api.app.state.session._frames[dataset_id].pipeline.df_snapshots]


def built_from_source(api, dataset_id, at):
    """The same state computed from the file, step by step."""
    session = api.app.state.session
    dataset = next(d for d in session.manifest["datasets"] if d["id"] == dataset_id)
    frame, issue = session._build(dataset, at)
    assert issue is None
    data = core_adapter.preview(frame, ROWS)
    return [c["name"] for c in data["columns"]], data["rows"], data["total_rows"]


def test_earlier_states_do_not_read_the_source_again(api, dataset_id, reads):
    shown = {at: table(api, dataset_id, at) for at in (4, 1, 3, 0, 2)}
    assert len(reads) == 1  # the import
    for at, state in shown.items():
        assert state == built_from_source(api, dataset_id, at), at
    assert table(api, dataset_id) == built_from_source(api, dataset_id, None)


def test_the_limit_releases_earlier_states(api, dataset_id, limit):
    states = kept(api, dataset_id)
    assert len(states) == 6 and states[0] and states[-1]
    assert all(states) is (limit > 0)


def test_changes_and_undo_do_not_read_the_source_again(api, dataset_id, reads):
    url = f"/api/datasets/{dataset_id}"
    before = table(api, dataset_id)
    steps = ok(api.get("/api/project"))["manifest"]["datasets"][0]["steps"]
    ok(api.patch(f"{url}/steps/{steps[2]['id']}", json={"enabled": False}))
    assert table(api, dataset_id)[2] == ROWS
    assert table(api, dataset_id) == built_from_source(api, dataset_id, None)
    ok(api.post(f"{url}/undo"))
    assert table(api, dataset_id) == before
    failed = api.post(f"{url}/steps", json={"function": "drop_columns", "kwargs": {"columns": ["nope"]}, "index": 2})
    assert failed.status_code == 422 and table(api, dataset_id) == before
    assert len(reads) == 2  # the import and the check against the source


def test_a_branch_is_independent_and_shares_the_data(api, dataset_id, reads):
    before = table(api, dataset_id)
    expected = table(api, dataset_id, 2)
    branch = ok(api.post(f"/api/datasets/{dataset_id}/branch", json={"at": 2}))["dataset_id"]
    assert table(api, branch) == expected
    ok(api.post(f"/api/datasets/{branch}/steps", json={"function": "drop_columns", "kwargs": {"columns": ["client"]}}))
    assert table(api, branch)[0] == ["order_id", "amount"]
    assert table(api, dataset_id) == before and table(api, dataset_id, 2) == expected
    assert len(reads) == 1


def test_a_pipeline_is_previewed_on_the_original_data_in_memory(api, dataset_id, reads):
    state = ok(api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "Clean"}))
    pipeline = state["manifest"]["pipelines"][0]["id"]
    before = table(api, dataset_id)
    body = ok(api.get(f"/api/pipelines/{pipeline}/preview", params={"dataset": dataset_id, "limit": ROWS}))
    assert body["rows"] == before[1]
    assert len(reads) == 1


def test_a_pipeline_that_fails_leaves_the_dataset_as_it_was(api, dataset_id, reads):
    ok(api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "Clean"}))  # sorts by "amount"
    pipeline = ok(api.get("/api/project"))["manifest"]["pipelines"][0]["id"]
    drop = {"function": "drop_columns", "kwargs": {"columns": ["amount"]}}
    ok(api.post(f"/api/datasets/{dataset_id}/steps", json=drop))
    before = table(api, dataset_id)
    failed = api.post("/api/pipelines/apply", json={"dataset_id": dataset_id, "pipeline_id": pipeline})
    assert failed.status_code == 422, failed.text
    assert table(api, dataset_id) == before and len(kept(api, dataset_id)) == 7
    assert len(reads) == 1


@pytest.mark.parametrize("limit", ["512"], indirect=True)
def test_only_the_active_dataset_keeps_earlier_states(api, dataset_id, tmp_path, limit):
    shown = table(api, dataset_id, 2)
    other = load_file(api, tmp_path, "other")
    assert not all(kept(api, dataset_id)) and kept(api, dataset_id)[-1]
    assert table(api, dataset_id, 2) == shown
    ok(api.post("/api/project/active-dataset", json={"dataset_id": dataset_id}))
    ok(api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "sort_rows", "kwargs": {"by": ["amount"]}}))
    assert kept(api, dataset_id)[-2:] == [True, True] and kept(api, other) == [True]


@pytest.mark.parametrize("value, expected", [("", 512), ("abc", 512), ("-1", 512), ("nan", 512), ("inf", 512),
                                             ("0", 0), ("64.5", 64.5)])
def test_the_limit_is_read_from_the_environment(monkeypatch, value, expected):
    monkeypatch.setenv("DATABROOM_GUI_STATE_MEMORY_MB", value)
    assert config.state_memory_mb() == expected
