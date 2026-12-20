"""GUI 0.4.1 profile: schema and statistics of a dataset's state, on all its rows."""

import threading

import pytest

from databroom_gui.services import core_adapter

SALES = "id,city,amount,big\n1,Cali,10.5,9007199254740993\n2,Bogotá,,2\n3,Bogotá,7,3\n3,Bogotá,7,3\n"


@pytest.fixture
def dataset_id(api, tmp_path):
    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"})
    (tmp_path / "sales.csv").write_text(SALES, encoding="utf-8")
    state = api.post("/api/datasets/import", json={"path": str(tmp_path / "sales.csv")}).json()
    return state["manifest"]["datasets"][0]["id"]


def profile(api, dataset_id, **params):
    return api.get(f"/api/datasets/{dataset_id}/profile", params=params)


def test_profile_of_the_current_state(api, dataset_id):
    body = profile(api, dataset_id).json()
    assert (body["dataset_id"], body["at"], body["steps"]) == (dataset_id, None, 0)
    assert (body["rows"], body["total_columns"], body["missing"], body["duplicate_rows"]) == (4, 4, 1, 1)
    assert body["missing_percent"] == 6.25 and body["memory_bytes"] > 0
    columns = {column["name"]: column for column in body["columns"]}
    assert columns["city"]["category"] == "text"
    assert columns["city"]["top"] == [{"value": "Bogotá", "count": 3}, {"value": "Cali", "count": 1}]
    amount = columns["amount"]
    assert (amount["min"], amount["max"], amount["missing"], amount["unique"]) == (7, 10.5, 1, 2)
    assert amount["mean"] == pytest.approx(24.5 / 3)
    assert columns["big"]["max"] == "9007199254740993"  # exact: JavaScript would round the number


def test_profile_of_a_viewed_state(api, dataset_id):
    added = api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "drop_duplicates", "kwargs": {}})
    assert added.status_code == 200, added.text
    assert profile(api, dataset_id).json()["rows"] == 3
    viewed = profile(api, dataset_id, at=0).json()
    assert (viewed["rows"], viewed["at"], viewed["steps"]) == (4, 0, 1)


def test_profile_does_not_change_the_project(api, dataset_id):
    api.post("/api/project/save")
    profile(api, dataset_id)
    assert api.get("/api/project").json()["dirty"] is False


def test_the_table_answers_while_a_profile_is_computed(api, dataset_id, monkeypatch):
    started, release = threading.Event(), threading.Event()
    real = core_adapter.profile

    def slow(df, top):
        started.set()
        assert release.wait(20)
        return real(df, top)

    monkeypatch.setattr(core_adapter, "profile", slow)
    answers = []
    worker = threading.Thread(target=lambda: answers.append(profile(api, dataset_id)))
    worker.start()
    try:
        assert started.wait(20)
        rows = []
        reader = threading.Thread(target=lambda: rows.append(api.get(f"/api/datasets/{dataset_id}/rows")))
        reader.start()
        reader.join(10)
        assert rows and rows[0].status_code == 200
    finally:
        release.set()
        worker.join(20)
    assert answers[0].json()["rows"] == 4


def test_long_texts_are_cut(api, dataset_id, tmp_path):
    (tmp_path / "long.csv").write_text("t,n\n" + "x" * 5000 + ",1\n", encoding="utf-8")
    state = api.post("/api/datasets/import", json={"path": str(tmp_path / "long.csv")}).json()
    body = profile(api, state["manifest"]["datasets"][-1]["id"]).json()
    assert body["columns"][0]["top"][0]["value"] == "x" * 200 + "…"


def test_errors(api, dataset_id, monkeypatch):
    missing = profile(api, "ds_missing")
    assert (missing.status_code, missing.json()["detail"]["code"]) == (404, "dataset_not_found")

    def broken(*_args, **_kwargs):
        raise RuntimeError("engine said no")

    monkeypatch.setattr("databroom.core.profiling.profile_data", broken)
    failed = profile(api, dataset_id)
    assert (failed.status_code, failed.json()["detail"]["code"]) == (422, "profile_failed")
