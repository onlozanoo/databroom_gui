"""What else a session that did not close leaves to recover (0.4.3): the unsaved text of the Code module's tabs, and
the changes that could be undone and redone. Also: the tabs of one project do not stay open in another one, and
temporary pickle tables of an app that did not close are deleted when it starts again."""

import os
import tempfile
import time
from pathlib import Path

import pandas as pd
import pytest

from databroom_gui.projects import pickles, recovery
from tests.test_recovery import (HEADERS, add_data, copy_of, failed, new_project, ok, recoverable, rows, saved_manifest,
                                 start, step, steps_in)

SCRIPT = {"id": "sc_1", "name": "limpieza.py", "path": "scripts/limpieza.py", "language": "pandas",
          "code": "df = df.dropna()\n# more", "saved": "df = df.dropna()\n"}
FUNCTION = {"scope": "project", "name": "normalize", "project": "pr_1", "code": "def normalize(df):\n    return df\n",
            "saved": "", "base": None}


@pytest.fixture
def source(tmp_path):
    path = tmp_path / "data.csv"
    pd.DataFrame({"City": ["Cali", "Pasto", "Cali", "Tunja"], "Amount": [5, 10, 15, 20]}).to_csv(path, index=False)
    return path


def editor(api, session, **tabs):
    return ok(api.put("/api/project/editor", json={"session": session, **tabs}))


def test_the_editor_text_is_kept_even_when_the_project_is_saved(tmp_path, source):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        add_data(api, source)
        state = ok(api.post("/api/project/save"))
        assert copy_of(folder) is None
        state = editor(api, state["session"], scripts=[SCRIPT], functions=[FUNCTION],
                       drafts={"ds_1:pandas": {"code": "x = 1", "base": "x = 0"}})
        assert state["dirty"] is False and state["autosave"]["problem"] is None
        assert state["editor"]["scripts"] == [SCRIPT]
        assert copy_of(folder)["editor"] == state["editor"]
        # a tab whose text is its file's has nothing to keep
        state = editor(api, state["session"], scripts=[dict(SCRIPT, code=SCRIPT["saved"])])
        assert state["editor"] == {} and state["autosave"] is None and copy_of(folder) is None
        editor(api, state["session"], scripts=[SCRIPT])
    with start(tmp_path) as api:
        [item] = recoverable(api)
        assert item["path"] == str(folder)
        assert failed(api.post("/api/projects/open", json={"path": str(folder)})) == (409, "recovery_pending")
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert state["dirty"] is False  # the project itself had nothing unsaved
        assert state["editor"] == {"scripts": [SCRIPT]}


def test_text_of_an_earlier_opening_is_ignored(api, tmp_path, source):
    new_project(api, tmp_path, "First")
    old = ok(api.get("/api/project"))["session"]
    state = ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Second"}))
    assert state["session"] != old and state["editor"] == {}
    state = editor(api, old, scripts=[SCRIPT])
    assert state["editor"] == {}


def test_a_session_id_lives_while_the_project_is_open(api, tmp_path, source):
    """It changes when another project is opened, not on a quick session saved as a project."""
    state = ok(api.post("/api/projects/quick-session", json={}))
    session = state["session"]
    add_data(api, source)
    state = editor(api, session, scripts=[SCRIPT])
    state = ok(api.post("/api/project/save-as", json={"parent": str(tmp_path / "work"), "name": "Kept"}))
    assert state["session"] == session and state["editor"] == {"scripts": [SCRIPT]}
    state = ok(api.post("/api/project/close", json={"discard": True}))
    assert ok(api.get("/api/project")) is None


def test_badly_formed_tabs_are_left_out_and_too_much_text_is_refused(api, tmp_path):
    session = ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))["session"]
    state = editor(api, session, scripts=[{"id": 1, "code": "x"}, SCRIPT],
                   functions=[dict(FUNCTION, scope="elsewhere"), FUNCTION], drafts={"k": {"code": 3}})
    assert state["editor"] == {"scripts": [SCRIPT], "functions": [FUNCTION]}
    big = dict(SCRIPT, code="x" * (recovery.EDITOR_LIMIT + 1))
    answer = api.put("/api/project/editor", json={"session": session, "scripts": [big]})
    assert failed(answer) == (413, "editor_too_large")


def test_undo_and_redo_survive(tmp_path, source):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        dataset_id = add_data(api, source)
        ok(api.post("/api/project/save"))
        step(api, dataset_id)
        step(api, dataset_id, "filter_rows", where="Amount < 20")
        state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
        assert state["undo"][dataset_id] == 1 and state["redo"][dataset_id] == 1
        history = copy_of(folder)["history"]
        assert history["undo"] == {dataset_id: [[]]}
        assert [[item["kwargs"]["where"] for item in steps] for steps in history["redo"][dataset_id]] == [
            ["Amount > 8", "Amount < 20"]]
    with start(tmp_path) as api:
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert state["undo"] == {dataset_id: 1} and state["redo"] == {dataset_id: 1}
        assert steps_in(state["manifest"]) == [1]
        state = ok(api.post(f"/api/datasets/{dataset_id}/redo"))
        assert steps_in(state["manifest"]) == [2]
        state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
        state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
        assert steps_in(state["manifest"]) == [0] and rows(api, dataset_id) == 4
        assert failed(api.post(f"/api/datasets/{dataset_id}/undo")) == (409, "nothing_to_undo")
        assert steps_in(saved_manifest(folder)) == [0]


def test_a_read_change_can_be_undone_after_recovering(tmp_path, source):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        dataset_id = add_data(api, source)
        ok(api.put(f"/api/datasets/{dataset_id}/source", json={"sep": ";"}))
    with start(tmp_path) as api:
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        alias = state["manifest"]["datasets"][0]["source"]
        assert state["manifest"]["sources"][alias]["read_options"] == {"sep": ";"}
        state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
        assert state["manifest"]["sources"][alias].get("read_options") in (None, {})
        assert rows(api, dataset_id) == 4


def test_history_that_does_not_fit_the_project_is_left_out(tmp_path, source):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        dataset_id = add_data(api, source)
        step(api, dataset_id)
    document = copy_of(folder)
    document["history"] = {"undo": {dataset_id: [[{"no": "function"}], "text", [], {"read": 3}],
                                    "ds_gone": [[]]}, "redo": "broken"}
    (folder / ".databroom" / "recovery.json").write_text(__import__("json").dumps(document), encoding="utf-8")
    with start(tmp_path) as api:
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert state["undo"] == {dataset_id: 1} and state["redo"] == {}


def test_leftover_pickle_tables_are_deleted_at_start(tmp_path, tmp_path_factory):
    temp = Path(tempfile.gettempdir())
    assert tmp_path_factory.getbasetemp() in temp.parents  # the tests never touch the real one (conftest)
    past = time.time() - 3600

    def folder(prefix, when=past):
        made = Path(tempfile.mkdtemp(prefix=prefix))
        (made / "table.parquet").write_bytes(b"x")
        os.utime(made, (when, when))
        return made

    left, used, other = folder(pickles.PREFIX), folder(pickles.PREFIX), folder("someone-else-")
    new = folder(pickles.PREFIX, time.time() + 3600)  # made after the start
    another_window = pickles._hold(used)
    assert another_window.take()
    try:
        with start(tmp_path):
            pass
    finally:
        another_window.release()
    assert not left.exists()
    assert used.exists() and new.exists() and other.exists()
    assert not pickles._hold(left).file.exists()


def test_a_pickle_table_in_use_is_held(api, tmp_path):
    """The folder of the table this app uses is marked, so another app that starts does not delete it."""
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))
    source = tmp_path / "data.pkl"
    pd.DataFrame({"a": [1, 2]}).to_pickle(source)
    ok(api.post("/api/datasets/import-preview", json={"path": str(source), "trusted": True}))
    [folder] = Path(tempfile.gettempdir()).glob(pickles.PREFIX + "*")
    hold = pickles._hold(folder)
    assert hold.file.exists()
    assert pickles.clean_leftovers(time.time() + 60) == 0 and folder.exists()
    ok(api.post("/api/datasets/import", json={"path": str(source), "trusted": True}))  # the table moves in
    assert not folder.exists() and not hold.file.exists()
