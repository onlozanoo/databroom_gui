"""The project format of 1.0: its JSON Schema, and safe saving (docs/project-format.md)."""

import json
import os
import random
import shutil
from importlib import resources
from pathlib import Path

import jsonschema
import pandas as pd
import pytest

from databroom_gui.projects import manifest as mf
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.session import ProjectSession
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

SCHEMA = json.loads(resources.files("databroom_gui.projects").joinpath("project.schema.json").read_text("utf-8"))
SHA = "0" * 64


def _full_manifest():
    """A manifest with every key the app writes."""
    manifest = mf.new_manifest("Full", {"databroom_gui": "1.0.0", "databroom": "1.0.0"})
    manifest["settings"]["engine"] = "polars"
    manifest["sources"] = {
        "sales": {"path": "C:/data/sales.csv", "storage": "linked", "file_type": "csv",
                  "read_options": {"sep": ";", "encoding": "latin-1"}},
        "book": {"path": "datasets/book.xlsx", "storage": "copied", "file_type": "excel",
                 "read_options": {"sheet_name": "2024"}},
        "frame": {"path": "datasets/frame.parquet", "storage": "copied", "file_type": "parquet", "read_options": {},
                  "converted_from": "C:/data/frame.pkl"},
    }
    manifest["datasets"] = [
        {"id": "ds_1", "name": "sales", "source": "sales", "created_at": mf.now_iso(), "engine": "pandas",
         "sample": {"rows": 1000, "take": "random", "seed": 3},
         "steps": [{"id": "st_1", "enabled": True, "function": "filter_rows", "args": [], "kwargs": {"where": "a > 1"}},
                   {"id": "st_2", "enabled": False, "function": "edit_cells", "args": [], "source": "grid",
                    "kwargs": {"edits": [{"row": 0, "column": "a", "old": 1, "new": 2}]}}]},
        {"id": "ds_2", "name": "book", "source": "book", "sample": None, "steps": []},
        {"id": "ds_3", "name": "frame", "source": "frame", "sample": {"rows": 10, "take": "last"}, "steps": []},
    ]
    manifest["pipelines"] = [{"id": "pl_1", "name": "clean", "path": "pipelines/clean.json", "steps": 2,
                              "updated_at": mf.now_iso()}]
    manifest["scripts"] = [{"id": "sc_1", "name": "clean", "path": "scripts/clean.py", "dataset": "ds_1"}]
    manifest["snapshots"] = [{"id": "sn_1", "alias": "clients", "name": "clients", "path": "snapshots/c.parquet",
                              "sha256": SHA, "rows": 3, "columns": 2, "schema": [{"name": "a", "dtype": "Int64"}],
                              "origin": {"dataset": "ds_2", "name": "book", "state": "abc"},
                              "created_at": mf.now_iso(), "updated_at": mf.now_iso()}]
    manifest["operations"] = [{"id": "op_1", "name": "add_tax", "kind": "function", "path": "operations/add_tax.py",
                               "updated_at": mf.now_iso()},
                              {"id": "op_2", "name": "tidy", "kind": "macro", "path": "operations/tidy.json"}]
    manifest["workflows"] = [{"id": "wf_1", "name": "monthly", "path": "workflows/wf_1.json",
                              "updated_at": mf.now_iso()}]
    manifest["ui"].update({"active_dataset": "ds_1", "active_view": "profile"})
    return manifest


def test_the_schema_is_valid_and_ships_with_the_package():
    jsonschema.Draft202012Validator.check_schema(SCHEMA)
    assert resources.files("databroom_gui.projects").joinpath("project.schema.json").is_file()


def _changed(document, chance):
    """``document`` with something of it, anywhere, changed for something else."""
    spots, waiting = [], [document]
    while waiting:
        holder = waiting.pop()
        for key in (list(holder) if isinstance(holder, dict) else range(len(holder))):
            spots.append((holder, key))
            if isinstance(holder[key], (dict, list)):
                waiting.append(holder[key])
    holder, key = chance.choice(spots)
    if chance.random() < 0.25:
        del holder[key]
    else:
        holder[key] = chance.choice([None, True, 0, 1, -1, 1.5, "", " ", "x", "linked", "random", SHA, [], ["x"], [{}],
                                     "workflows/a.json", {}, {"path": "x"}, {"rows": 1, "take": "random"}])
    return document


def test_the_schema_is_checked_as_a_library_does():
    chance, validator, wrong = random.Random(7), jsonschema.Draft202012Validator(SCHEMA), 0
    assert mf.misfit(_full_manifest()) is None
    for _ in range(3000):
        document = _changed(_full_manifest(), chance)
        good = validator.is_valid(document)
        wrong += not good
        assert (mf.misfit(document) is None) == good, document
    assert 1000 < wrong < 2900


def test_the_place_that_is_wrong_is_said():
    full = _full_manifest()
    full["datasets"][0]["steps"][1]["enabled"] = "no"
    assert mf.misfit(full) == "/datasets/0/steps/1/enabled"
    full = _full_manifest()
    full["datasets"][0]["sample"] = {"rows": 10, "take": "random"}
    assert mf.misfit(full) == "/datasets/0/sample/seed"
    assert mf.misfit([]) == ""


def test_a_new_project_and_a_full_one_follow_the_schema(tmp_path):
    session = ProjectSession()
    session.create(str(tmp_path), "New")
    try:
        jsonschema.validate(json.loads((tmp_path / "New" / mf.MANIFEST_NAME).read_text("utf-8")), SCHEMA)
    finally:
        session.close()
    full = _full_manifest()
    jsonschema.validate(full, SCHEMA)
    assert mf.validate(full) == full  # the app accepts it as it is


@pytest.mark.parametrize("change", [
    lambda m: m.update(version=3),  # newer than this app: refused
    lambda m: m.update(format="other"),
    lambda m: m.update(name=" "),
    lambda m: m["settings"].update(engine="spark"),
    lambda m: m["datasets"][0].update(sample={"rows": 5, "take": "random"}),  # random rows need a seed
    lambda m: m["datasets"][0].update(sample={"rows": 0, "take": "first"}),
    lambda m: m["sources"]["sales"].update(storage="moved"),
    lambda m: m["sources"]["sales"]["read_options"].update(encoding="utf-16"),
    lambda m: m["snapshots"][0].update(alias="1clients"),
    lambda m: m["datasets"][0]["steps"][0].pop("function"),
    lambda m: m["datasets"][0]["steps"][0].update(enabled="yes"),
    lambda m: m["operations"][0].update(kind="plugin"),
    lambda m: m["workflows"][0].update(path="../wf_1.json"),
])
def test_the_schema_rejects_what_the_app_rejects(change):
    manifest = _full_manifest()
    change(manifest)
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(manifest, SCHEMA)


def test_unknown_keys_are_allowed():
    manifest = _full_manifest()
    manifest["x_later"] = 1
    manifest["datasets"][0]["x_later"] = [1]
    manifest["datasets"][0]["steps"][0]["x_later"] = {}
    jsonschema.validate(manifest, SCHEMA)


def test_saving_keeps_the_previous_manifest(tmp_path):
    folder = tmp_path / "p"
    folder.mkdir()
    first = mf.new_manifest("P", {"databroom_gui": "1.0.0"})
    mf.write(folder, first)
    assert not (folder / mf.BACKUP_NAME).exists()  # nothing to keep yet
    second = dict(first, name="P2")
    mf.write(folder, second)
    assert json.loads((folder / mf.BACKUP_NAME).read_text("utf-8")) == first
    assert json.loads((folder / mf.MANIFEST_NAME).read_text("utf-8")) == second
    mf.write(folder, dict(first, name="P3"))
    assert json.loads((folder / mf.BACKUP_NAME).read_text("utf-8")) == second  # only the last one is kept


def test_a_backup_that_cannot_be_written_does_not_stop_the_save(tmp_path, monkeypatch):
    folder = tmp_path / "p"
    folder.mkdir()
    mf.write(folder, mf.new_manifest("P", {}))

    def failing(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(mf, "copy_file", failing)
    mf.write(folder, mf.new_manifest("Q", {}))
    assert json.loads((folder / mf.MANIFEST_NAME).read_text("utf-8"))["name"] == "Q"


def test_a_failed_copy_leaves_the_target_as_it_was(tmp_path, monkeypatch):
    source, target = tmp_path / "a.csv", tmp_path / "b.csv"
    source.write_text("new", encoding="utf-8")
    target.write_text("old", encoding="utf-8")

    def half_copy(src, dst, *args, **kwargs):
        Path(dst).write_text("ne", encoding="utf-8")
        raise OSError("interrupted")

    monkeypatch.setattr(shutil, "copyfile", half_copy)
    with pytest.raises(OSError):
        mf.copy_file(source, target)
    assert target.read_text(encoding="utf-8") == "old"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["a.csv", "b.csv"]  # no temporary file left


class _Frame:
    def __init__(self, df):
        self.df = df

    def get_df(self):
        return self.df


def test_a_failed_export_keeps_the_file_already_there(tmp_path, monkeypatch):
    from databroom.core import file_io

    target = tmp_path / "out.csv"
    target.write_text("earlier export\n", encoding="utf-8")

    def failing(df, path, *args, **kwargs):
        Path(path).write_text("half", encoding="utf-8")
        raise ValueError("cannot write this")

    monkeypatch.setattr(file_io, "write_file", failing)
    with pytest.raises(CoreOperationError):
        core_adapter.export(_Frame(pd.DataFrame({"a": [1]})), str(target))
    assert target.read_text(encoding="utf-8") == "earlier export\n"
    assert [p.name for p in tmp_path.iterdir()] == ["out.csv"]


def test_an_export_replaces_the_file_in_one_step(tmp_path):
    target = tmp_path / "out.csv"
    target.write_text("earlier export\n", encoding="utf-8")
    assert core_adapter.export(_Frame(pd.DataFrame({"a": [1, 2]})), str(target)) == {"rows": 2, "columns": 1}
    assert target.read_text(encoding="utf-8").splitlines() == ["a", "1", "2"]
    assert [p.name for p in tmp_path.iterdir()] == ["out.csv"]


def test_a_dataset_copied_into_the_project_never_appears_half_written(tmp_path, monkeypatch):
    from databroom_gui.projects import datasets as ds

    (tmp_path / "datasets").mkdir()
    source = tmp_path / "sales.csv"
    source.write_text("a\n1\n", encoding="utf-8")

    def half_copy(src, dst, *args, **kwargs):
        Path(dst).write_text("a", encoding="utf-8")
        raise OSError("interrupted")

    monkeypatch.setattr(shutil, "copy2", half_copy)
    with pytest.raises(ProjectError):
        ds.copy_into_project(tmp_path, source)
    assert os.listdir(tmp_path / "datasets") == []
