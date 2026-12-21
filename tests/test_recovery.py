"""Unsaved changes survive an unexpected close (0.4.2): a copy apart from the project file after every change, offered
when the app starts again and never used without asking."""

import json
import subprocess
import sys
import textwrap
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app
from databroom_gui.config import sessions_dir
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import recovery

HEADERS = {"X-Databroom-Client": "1"}


def start(tmp_path):
    """A window of the app. Leaving the ``with`` stops it like Ctrl+C."""
    return TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1", headers=HEADERS)


@pytest.fixture
def source(tmp_path):
    path = tmp_path / "data.csv"
    pd.DataFrame({"City": ["Cali", "Pasto", "Cali", "Tunja"], "Amount": [5, 10, 15, 20]}).to_csv(path, index=False)
    return path


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def failed(response):
    return response.status_code, response.json()["detail"]["code"]


def new_project(api, tmp_path, name="Demo"):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": name}))["path"])


def add_data(api, source, copy=False, name=None):
    state = ok(api.post("/api/datasets/import", json={"path": str(source), "copy": copy, "name": name}))
    return state["manifest"]["ui"]["active_dataset"]


def step(api, dataset_id, function="filter_rows", **kwargs):
    return ok(api.post(f"/api/datasets/{dataset_id}/steps",
                       json={"function": function, "kwargs": kwargs or {"where": "Amount > 8"}}))


def rows(api, dataset_id):
    return ok(api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 0, "limit": 100}))["total_rows"]


def copy_of(folder):
    path = Path(folder) / ".databroom" / "recovery.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def steps_in(manifest):
    return [len(item["steps"]) for item in manifest["datasets"]]


def saved_manifest(folder):
    return json.loads((folder / mf.MANIFEST_NAME).read_text(encoding="utf-8"))


def recoverable(api):
    return ok(api.get("/api/projects/recovery"))


def unsaved_project(tmp_path, source, name="Demo"):
    """A saved project (one dataset, no steps) whose app stopped with one more step."""
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path, name)
        dataset_id = add_data(api, source)
        ok(api.post("/api/project/save"))
        step(api, dataset_id)
    return folder, dataset_id


# -- the copy -----------------------------------------------------------------------------------------
def test_every_change_is_copied_and_the_project_file_waits_for_save(api, tmp_path, source):
    folder = new_project(api, tmp_path)
    assert ok(api.get("/api/project"))["autosave"] is None and copy_of(folder) is None
    dataset_id = add_data(api, source)
    assert steps_in(copy_of(folder)["manifest"]) == [0]
    state = step(api, dataset_id)
    copy = copy_of(folder)
    assert steps_in(copy["manifest"]) == [1] and steps_in(saved_manifest(folder)) == []
    assert state["autosave"] == {"saved_at": copy["saved_at"], "problem": None}
    assert copy["base"] == recovery.fingerprint(folder)
    ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert steps_in(copy_of(folder)["manifest"]) == [0]
    state = ok(api.post("/api/project/save"))
    assert copy_of(folder) is None and state["autosave"] is None
    assert not list((folder / ".databroom").glob("*.tmp"))


def test_the_copy_is_only_written_when_something_changes(api, tmp_path, source, monkeypatch):
    new_project(api, tmp_path)
    add_data(api, source)
    written = []
    monkeypatch.setattr(recovery, "write", lambda *args: written.append(args) or "now")
    for _ in range(3):
        ok(api.get("/api/project"))
    assert written == []


@pytest.mark.parametrize("leave", ["close", "other project"])
def test_discarded_changes_are_not_offered(api, tmp_path, source, leave):
    folder = new_project(api, tmp_path)
    add_data(api, source)
    if leave == "close":
        assert api.post("/api/project/close", json={"discard": True}).status_code == 200
    else:
        ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Other", "discard": True}))
    assert copy_of(folder) is None and recoverable(api) == []
    assert ok(api.post("/api/projects/open", json={"path": str(folder)}))["dirty"] is False


def test_a_copy_that_cannot_be_written_is_reported_and_does_not_stop_the_work(api, tmp_path, source, monkeypatch):
    folder = new_project(api, tmp_path)
    dataset_id = add_data(api, source)
    last = copy_of(folder)["saved_at"]
    real, full = mf.write_json, [True]

    def write_json(target, document):
        if full and target.name == "recovery.json":
            raise OSError("No space left on device")
        real(target, document)

    monkeypatch.setattr(mf, "write_json", write_json)
    state = step(api, dataset_id)
    assert steps_in(state["manifest"]) == [1] and state["autosave"] == {"saved_at": last, "problem": "failed"}
    full.clear()
    assert ok(api.get("/api/project"))["autosave"]["problem"] is None  # tried again
    assert steps_in(copy_of(folder)["manifest"]) == [1]


# -- recovering ---------------------------------------------------------------------------------------
def test_home_lists_the_changes_and_opening_asks_first(tmp_path, source):
    folder, dataset_id = unsaved_project(tmp_path, source)
    with start(tmp_path) as api:
        assert ok(api.get("/api/project")) is None  # nothing opens on its own
        [item] = recoverable(api)
        assert item == {"path": str(folder), "name": "Demo", "temporary": False, "readable": True, "outdated": False,
                        "saved_at": copy_of(folder)["saved_at"], "datasets": ["data"], "bytes": None}
        answer = api.post("/api/projects/open", json={"path": str(folder)})
        assert failed(answer) == (409, "recovery_pending")
        assert answer.json()["detail"]["details"] == {
            "name": "Demo", "saved_at": item["saved_at"], "outdated": False, "readable": True}
        assert ok(api.get("/api/project")) is None and copy_of(folder) is not None

        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert state["dirty"] is True and steps_in(state["manifest"]) == [1]
        assert rows(api, dataset_id) == 3
        assert steps_in(saved_manifest(folder)) == [0]  # the project file waits for Save
        assert recoverable(api) == []  # it is the open project now
        ok(api.post("/api/project/save"))
        assert steps_in(saved_manifest(folder)) == [1] and copy_of(folder) is None


def test_opening_what_was_saved_deletes_the_copy(tmp_path, source):
    folder, dataset_id = unsaved_project(tmp_path, source)
    with start(tmp_path) as api:
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": False}))
        assert state["dirty"] is False and rows(api, dataset_id) == 4
        assert copy_of(folder) is None


def test_recovered_changes_survive_another_unexpected_close(tmp_path, source):
    folder, dataset_id = unsaved_project(tmp_path, source)
    with start(tmp_path) as api:
        ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
    with start(tmp_path) as api:
        assert len(recoverable(api)) == 1
        ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert rows(api, dataset_id) == 3


def test_discarding_from_home(tmp_path, source):
    folder, _ = unsaved_project(tmp_path, source)
    with start(tmp_path) as api:
        assert ok(api.post("/api/projects/recovery/discard", json={"path": str(folder)})) == []
        assert copy_of(folder) is None and steps_in(saved_manifest(folder)) == [0]
        assert failed(api.post("/api/projects/open", json={"path": str(folder), "recover": True})) == (
            404, "recovery_missing")
        assert ok(api.post("/api/projects/open", json={"path": str(folder)}))["dirty"] is False


def test_a_project_saved_afterwards_somewhere_else_is_said(tmp_path, source):
    folder, _ = unsaved_project(tmp_path, source)
    manifest = saved_manifest(folder)
    mf.write(folder, dict(manifest, name="Renamed elsewhere"))
    with start(tmp_path) as api:
        assert [item["outdated"] for item in recoverable(api)] == [True]
        refused = api.post("/api/projects/open", json={"path": str(folder)})
        assert refused.json()["detail"]["details"]["outdated"] is True


def test_a_copy_equal_to_the_project_is_not_offered(tmp_path, source):
    """The app ended between saving the project and deleting the copy."""
    folder, _ = unsaved_project(tmp_path, source)
    mf.write(folder, dict(copy_of(folder)["manifest"], updated_at="2030-01-01T00:00:00Z"))
    with start(tmp_path) as api:
        assert recoverable(api) == []
        assert ok(api.post("/api/projects/open", json={"path": str(folder)}))["dirty"] is False


@pytest.mark.parametrize("content", ["{broken", "[]", '{"format": "databroom-recovery", "version": 99}',
                                     '{"format": "databroom-recovery", "version": 1, "manifest": {"format": "x"}}'])
def test_a_copy_that_cannot_be_read_is_kept_until_the_user_decides(tmp_path, source, content):
    folder, _ = unsaved_project(tmp_path, source)
    path = folder / ".databroom" / "recovery.json"
    path.write_text(content, encoding="utf-8")
    with start(tmp_path) as api:
        assert [item["readable"] for item in recoverable(api)] == [False]
        assert failed(api.post("/api/projects/open", json={"path": str(folder), "recover": True})) == (
            400, "recovery_unreadable")
        assert path.read_text(encoding="utf-8") == content
        assert ok(api.post("/api/projects/open", json={"path": str(folder), "recover": False}))["dirty"] is False
        assert not path.exists()


def test_unsaved_changes_of_the_open_project_are_asked_first(tmp_path, source):
    folder, _ = unsaved_project(tmp_path, source)
    with start(tmp_path) as api:
        new_project(api, tmp_path, "Other")
        add_data(api, source)
        answer = api.post("/api/projects/open", json={"path": str(folder), "recover": True})
        assert failed(answer) == (409, "unsaved_changes")
        assert copy_of(folder) is not None


@pytest.mark.parametrize("recover", [True, False])
def test_snapshot_files_follow_the_decision(tmp_path, source, recover):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        left, right = add_data(api, source, name="left"), add_data(api, source, name="right")
        ok(api.post("/api/project/save"))
        step(api, left, "join", other=right, on=["City"], how="left")
    files = list((folder / "snapshots").glob("*.parquet"))
    assert len(files) == 1
    with start(tmp_path) as api:
        ok(api.post("/api/projects/open", json={"path": str(folder), "recover": recover}))
        assert files[0].exists() is recover
        if recover:
            assert rows(api, left) > 0
            assert api.post("/api/project/close", json={"discard": True}).status_code == 200
            assert not files[0].exists()  # discarded later: nothing is left


# -- quick sessions -----------------------------------------------------------------------------------
def test_an_unsaved_quick_session_is_kept_and_can_become_a_project(tmp_path, source):
    with start(tmp_path) as api:
        folder = Path(ok(api.post("/api/projects/quick-session", json={}))["path"])
        assert folder.parent == sessions_dir()
        dataset_id = add_data(api, source, copy=True)
        step(api, dataset_id)
    with start(tmp_path) as api:
        [item] = recoverable(api)
        assert (item["path"], item["temporary"], item["datasets"]) == (str(folder), True, ["data"])
        assert item["bytes"] >= source.stat().st_size
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert state["temporary"] is True and state["dirty"] is True and rows(api, dataset_id) == 3
        assert ok(api.get("/api/projects/recent")) == []
        ok(api.post("/api/project/save-as", json={"parent": str(tmp_path / "work"), "name": "Kept"}))
        assert rows(api, dataset_id) == 3
        assert copy_of(tmp_path / "work" / "Kept") is None
        assert list(sessions_dir().iterdir()) == []


def test_discarding_a_quick_session_deletes_it(tmp_path, source):
    with start(tmp_path) as api:
        folder = Path(ok(api.post("/api/projects/quick-session", json={}))["path"])
        add_data(api, source, copy=True)
    with start(tmp_path) as api:
        assert ok(api.post("/api/projects/recovery/discard", json={"path": str(folder)})) == []
        assert list(sessions_dir().iterdir()) == []
    assert source.exists()


def test_what_is_left_of_sessions_without_changes_is_cleaned(tmp_path):
    folder = recovery.new_session_folder()
    mf.create_layout(folder)
    mf.write(folder, mf.new_manifest("Quick session", {}))
    other = sessions_dir() / "something else"
    other.mkdir()
    with start(tmp_path):
        assert not folder.exists() and other.exists()


def test_only_session_folders_are_deleted_whole(tmp_path, source):
    outside = tmp_path / "databroom-session-mine"
    outside.mkdir()
    (outside / "thesis.docx").write_text("x")
    with start(tmp_path) as api:
        api.post("/api/projects/recovery/discard", json={"path": str(outside)})
    assert (outside / "thesis.docx").exists()


# -- two windows ----------------------------------------------------------------------------------------
def test_a_project_open_in_another_window_is_not_offered(tmp_path, source):
    with start(tmp_path) as first, start(tmp_path) as second:
        folder = new_project(first, tmp_path)
        dataset_id = add_data(first, source)
        ok(first.post("/api/project/save"))
        step(first, dataset_id)
        mine = copy_of(folder)
        assert recoverable(second) == []
        assert failed(second.post("/api/projects/recovery/discard", json={"path": str(folder)})) == (
            409, "project_in_use")
        assert failed(second.post("/api/projects/open", json={"path": str(folder), "recover": True})) == (
            409, "project_in_use")
        state = ok(second.post("/api/projects/open", json={"path": str(folder)}))
        assert state["dirty"] is False and steps_in(state["manifest"]) == [0]
        state = step(second, dataset_id, where="Amount > 12")
        assert state["autosave"] == {"saved_at": None, "problem": "in_use"}  # it does not touch the other's copy
        assert copy_of(folder) == mine
        ok(second.post("/api/project/save"))
        assert copy_of(folder) == mine

        ok(first.post("/api/project/save"))
        assert first.post("/api/project/close", json={}).status_code == 200
        state = step(second, dataset_id, where="Amount > 14")
        assert state["autosave"]["problem"] is None and copy_of(folder) is not None  # the first one closed it


def test_a_quick_session_in_use_is_neither_offered_nor_cleaned(tmp_path, source):
    with start(tmp_path) as first:
        folder = Path(ok(first.post("/api/projects/quick-session", json={}))["path"])
        with start(tmp_path) as second:
            assert folder.exists()
            add_data(first, source)
            assert recoverable(second) == []


# -- where the user was -----------------------------------------------------------------------------------
def test_a_project_opens_where_it_was_left_without_saving(tmp_path, source):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        first, second = add_data(api, source), add_data(api, source)
        ok(api.post("/api/project/save"))
        ok(api.post("/api/project/active-dataset", json={"dataset_id": first}))
        state = ok(api.post("/api/project/active-module", json={"module_id": "data-cleaning", "view": "profile"}))
        assert state["dirty"] is False and copy_of(folder) is None
    assert saved_manifest(folder)["ui"]["active_dataset"] == second
    with start(tmp_path) as api:
        ui = ok(api.post("/api/projects/open", json={"path": str(folder)}))["manifest"]["ui"]
        assert (ui["active_dataset"], ui["active_module"], ui["active_view"]) == (first, "data-cleaning", "profile")
        assert failed(api.post("/api/project/active-module", json={"module_id": "code", "view": "../x"})) == (
            400, "invalid_module")


def test_a_dataset_that_is_gone_is_not_opened(tmp_path, source):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        first = add_data(api, source)
        ok(api.post("/api/project/save"))
        second = add_data(api, source)  # never saved
        ok(api.post("/api/project/active-dataset", json={"dataset_id": second}))
        assert api.post("/api/project/close", json={"discard": True}).status_code == 200
        state = ok(api.post("/api/projects/open", json={"path": str(folder)}))
        assert state["manifest"]["ui"]["active_dataset"] == first


# -- a process that dies -----------------------------------------------------------------------------------
def test_changes_survive_a_process_killed_at_once(tmp_path, source):
    script = tmp_path / "victim.py"
    script.write_text(textwrap.dedent("""
        import os, sys
        from databroom_gui.projects.session import ProjectSession
        session = ProjectSession()
        session.create(sys.argv[1], "Killed")
        session.import_dataset(sys.argv[2])
        session.save()
        dataset_id = session.manifest["datasets"][0]["id"]
        session.apply_step(dataset_id, "filter_rows", [], {"where": "Amount > 8"})
        print(dataset_id, flush=True)
        sys.stdin.read()
    """), encoding="utf-8")
    process = subprocess.Popen([sys.executable, str(script), str(tmp_path / "work"), str(source)], text=True,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        dataset_id = process.stdout.readline().strip()
        with start(tmp_path) as api:
            assert recoverable(api) == []  # alive: the project is open there
        process.kill()
        process.wait(timeout=30)
        with start(tmp_path) as api:
            [item] = recoverable(api)
            assert item["name"] == "Killed"
            ok(api.post("/api/projects/open", json={"path": item["path"], "recover": True}))
            assert rows(api, dataset_id) == 3
    finally:
        process.kill()
        process.communicate()
