"""Another file in the place of the one of a dataset: it was moved, it did not come with the project or there is a newer
one. The steps stay, and the datasets that read a file that is gone go together."""

import pandas as pd

from tests.test_read_options import (  # noqa: F401 (fixtures)
    dataset, error, import_file, ok, project, read, rows, source, source_of)

STEP = {"function": "filter_rows", "kwargs": {"where": "Amount > 50"}}


def change(api, dataset_id, path):
    return api.put(f"/api/datasets/{dataset_id}/source-file", json={"path": str(path)})


def newer(source, name="newer.csv", count=30, sep=";"):  # noqa: F811
    path = source.with_name(name)
    pd.DataFrame({"Order": range(count), "City": ["Cali"] * count, "Amount": [100] * count}).to_csv(
        path, index=False, sep=sep)
    return path


def test_the_steps_run_on_the_other_file_and_it_can_be_undone(api, project, source):  # noqa: F811
    first, _ = import_file(api, source, sep=";")
    ok(api.post(f"/api/datasets/{first}/steps", json=STEP))
    before = rows(api, first)
    second = ok(api.post(f"/api/datasets/{first}/branch", json={"at": 0, "name": "copy"}))["manifest"]["ui"][
        "active_dataset"]
    state = ok(change(api, first, newer(source)))
    assert source_of(state, first) == {"path": str(source.with_name("newer.csv").resolve()), "storage": "linked",
                                       "file_type": "csv", "read_options": {"sep": ";"}}
    assert rows(api, first) == 30 and state["dirty"]
    assert source_of(state, second)["path"] == str(source)  # the other one still reads the file there was
    ok(api.post(f"/api/datasets/{first}/undo"))
    assert rows(api, first) == before
    ok(api.post(f"/api/datasets/{first}/redo"))
    assert rows(api, first) == 30


def test_the_datasets_of_a_file_that_is_gone_go_together(api, project, source):  # noqa: F811
    first, _ = import_file(api, source, sep=";")
    ok(api.post(f"/api/datasets/{first}/steps", json=STEP))
    second = ok(api.post(f"/api/datasets/{first}/branch", json={"at": 0, "name": "copy"}))["manifest"]["ui"][
        "active_dataset"]
    ok(read(api, second, sep=";", engine="polars"))
    third = import_file(api, source, sep=";", name="apart")[0]
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    source.unlink()
    ok(api.post("/api/projects/open", json={"path": str(project)}))
    assert error(api.get(f"/api/datasets/{first}/preview")) == (409, "source_missing")

    state = ok(change(api, first, newer(source)))
    assert dataset(state, first)["source"] == dataset(state, second)["source"] != dataset(state, third)["source"]
    assert rows(api, first) == 30 and rows(api, second) == 30 and dataset(state, second)["engine"] == "polars"
    assert len(state["manifest"]["sources"]) == 2 and first not in state["undo"]
    assert error(api.get(f"/api/datasets/{third}/preview")) == (409, "source_missing")


def test_what_was_undone_reads_the_new_file(api, project, source):  # noqa: F811
    first, _ = import_file(api, source, sep=";")
    ok(api.post(f"/api/datasets/{first}/steps", json=STEP))
    ok(read(api, first, sep=";", encoding="latin-1"))
    source.unlink()
    state = ok(change(api, first, newer(source)))
    assert state["undo"][first] == 2 and source_of(state, first)["read_options"]["encoding"] == "latin-1"
    state = ok(api.post(f"/api/datasets/{first}/undo"))
    assert source_of(state, first)["read_options"] == {"sep": ";"}
    assert source_of(state, first)["path"].endswith("newer.csv")
    state = ok(api.post(f"/api/datasets/{first}/undo"))
    assert dataset(state, first)["steps"] == []

    (source.with_name("newer.csv")).unlink()  # of another type: how the old one was read says nothing of it
    book = source.with_name("book.xlsx")
    pd.DataFrame({"Order": [1], "City": ["Cali"], "Amount": [80]}).to_excel(book, index=False)
    state = ok(change(api, first, book))
    assert source_of(state, first)["read_options"] == {} and state["redo"][first] == 1
    ok(api.post(f"/api/datasets/{first}/redo"))
    assert rows(api, first) == 1


def test_a_file_that_does_not_serve_changes_nothing(api, project, source, tmp_path):  # noqa: F811
    first, before = import_file(api, source, sep=";")
    broken = tmp_path / "broken.xlsx"
    broken.write_text("nothing", encoding="utf-8")
    pickled = tmp_path / "table.pkl"
    pd.DataFrame({"a": [1]}).to_pickle(pickled)
    for path, found in ((tmp_path / "none.csv", 404), (tmp_path, 404), (broken, 422), (pickled, 400)):
        assert change(api, first, path).status_code == found
    assert ok(api.get("/api/project"))["manifest"] == before["manifest"]
    state = ok(change(api, first, source))
    assert first not in state["undo"]  # the same one
