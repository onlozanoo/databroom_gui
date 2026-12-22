"""Importing a folder: the files found in it, the separators one configuration does not fit, and adding many files."""

import os
from pathlib import Path

import pandas as pd
import pytest

from databroom_gui.services import core_adapter, filesystem

DATA = pd.DataFrame({"id": [1, 2, 3], "city": ["Cali", "Bogotá", "Pasto"]})


@pytest.fixture
def folder(tmp_path):
    root = tmp_path / "sales"
    (root / "2025").mkdir(parents=True)
    DATA.to_csv(root / "january.csv", index=False, sep=";")
    DATA.to_csv(root / "february.csv", index=False)
    DATA.to_csv(root / "march.txt", index=False, sep="|")
    DATA.to_parquet(root / "2025" / "january.parquet", index=False)
    DATA.to_pickle(root / "model.pkl")
    (root / "project.broom.json").write_text("{}")  # the manifest of a project is not data
    (root / "notes.docx").write_bytes(b"x")
    (root / "~$book.xlsx").write_bytes(b"x")
    return root


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


def scan(api, folder, **params):
    return api.get("/api/fs/data-files", params={"path": str(folder), **params})


def test_the_files_of_a_folder(api, folder):
    body = scan(api, folder).json()
    assert body["path"] == str(folder.resolve()) and (body["truncated"], body["unreadable"]) == (False, [])
    assert [(file["name"], file["file_type"]) for file in body["files"]] == [
        ("february.csv", "csv"), ("january.csv", "csv"), ("march.txt", "csv"), ("model.pkl", "pickle")]
    file = body["files"][1]
    assert file["path"] == str(folder.resolve() / "january.csv")
    assert file["size"] == (folder / "january.csv").stat().st_size
    assert file["modified"] == pytest.approx((folder / "january.csv").stat().st_mtime)


def test_and_of_its_subfolders(api, folder):
    files = scan(api, folder, recursive="true").json()["files"]
    assert files[-1]["relative_path"] == "2025/january.parquet" and files[-1]["name"] == "january.parquet"
    assert len(files) == 5


def test_a_search_that_is_too_long_ends(api, folder, monkeypatch):
    monkeypatch.setattr(filesystem, "MAX_SCAN_FILES", 2)
    body = scan(api, folder).json()
    assert len(body["files"]) == 2 and body["truncated"]
    monkeypatch.setattr(filesystem, "MAX_SCAN_FILES", 1000)
    monkeypatch.setattr(filesystem, "SCAN_SECONDS", -1)
    assert scan(api, folder, recursive="true").json()["truncated"]
    monkeypatch.setattr(filesystem, "SCAN_SECONDS", 15)
    given_up = filesystem.scan_data_files(str(folder), True, lambda: True)
    assert given_up["files"] == [] and given_up["truncated"]


def test_folders_that_cannot_be_read(api, folder, monkeypatch):
    for wrong in (folder / "nothing", folder / "january.csv", ""):
        answer = scan(api, wrong)
        assert (answer.status_code, answer.json()["detail"]["code"]) == (404, "not_found")

    def denied(path):
        raise PermissionError("no")

    monkeypatch.setattr(os, "scandir", denied)
    answer = scan(api, folder)
    assert (answer.status_code, answer.json()["detail"]["code"]) == (403, "permission_denied")


def test_which_files_the_default_separator_does_not_fit(api, folder):
    (folder / "names.csv").write_text("name\nAna\nLuis\n")  # one column: any separator reads it
    paths = [str(folder / name)
             for name in ("january.csv", "february.csv", "march.txt", "names.csv", "model.pkl", "gone.csv")]
    body = api.post("/api/datasets/separators", json={"paths": paths}).json()
    assert body["separators"] == {paths[0]: {"separator": ",", "detected": ";"},
                                  paths[1]: {"separator": ",", "detected": ","},
                                  paths[2]: {"separator": "|", "detected": "|"},
                                  paths[3]: {"separator": ",", "detected": None}}


def test_a_file_imported_without_opening_it_is_not_kept_in_memory(api, project, folder):
    def add(name, **options):
        answer = api.post("/api/datasets/import", json={"path": str(folder / name), **options})
        assert answer.status_code == 200, answer.text
        return answer.json()

    first = add("february.csv")["manifest"]["ui"]["active_dataset"]
    state = add("january.csv", sep=";", activate=False, sample={"rows": 2, "take": "last"})
    assert state["manifest"]["ui"]["active_dataset"] == first and state["dirty"]
    second = state["manifest"]["datasets"][1]
    assert second["sample"] == {"rows": 2, "take": "last"} and second["id"] in state["samples"]
    session = api.app.state.session
    assert list(session._frames) == [first]

    preview = api.get(f"/api/datasets/{second['id']}/preview").json()  # read when it is opened
    assert (preview["total_rows"], [column["name"] for column in preview["columns"]]) == (2, ["id", "city"])
    assert set(session._frames) == {first, second["id"]}


def test_a_file_that_cannot_be_read_is_not_added(api, project, folder):
    (folder / "broken.json").write_text("{not json", encoding="utf-8")
    answer = api.post("/api/datasets/import", json={"path": str(folder / "broken.json"), "activate": False})
    assert (answer.status_code, answer.json()["detail"]["code"]) == (422, "load_failed")
    assert api.get("/api/project").json()["manifest"]["datasets"] == []


def test_separators_of_a_file_that_cannot_be_opened(folder, monkeypatch):
    from databroom.core import file_io

    def denied(*args, **kwargs):
        raise PermissionError("no")

    monkeypatch.setattr(file_io, "sniff_separator", denied)
    assert core_adapter.text_separators(str(folder / "january.csv")) == {"separator": ",", "detected": None}
