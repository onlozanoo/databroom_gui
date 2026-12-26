"""A whole project in one file: it goes to a new folder of another computer and gives the same, with only what was asked
for, and one made to do harm is refused before anything is written."""

import json
import pickle
import shutil
import zipfile
from pathlib import Path

import pandas as pd
import pytest
from databroom import workflow as core_workflow

from databroom_gui.projects import manifest as mf
from databroom_gui.projects import trust
from databroom_gui.services import core_adapter, function_runner

from tests.test_components import follow, save_function, save_pipeline, taken
from tests.test_workflow_parameters import declared, global_values, project_values
from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    TASK, build, data_dir, datasets, edge, failed, get, node, ok, out_dir, put, rows, run, totals, totals_of)
from tests.test_workflow_snapshots import BEFORE, freeze, project_folder

EVERYTHING = ["data", "snapshot", "runs", "script", "version"]
FEW = "loan_id,client_id,balance\n7,10,1000\n8,20,50\n"


def export(api, folder, **body):
    return api.post("/api/project/bundle", json={"folder": str(folder), **body})


def inspect(api, path):
    return api.post("/api/projects/bundle", json={"path": str(path)})


def bring(api, path, parent, name="Received", **body):
    return api.post("/api/projects/import", json={"path": str(path), "parent": str(parent), "name": name, **body})


def close(api):
    ok(api.post("/api/project/close", json={"discard": True}))


def names(path):
    with zipfile.ZipFile(path) as archive:
        return sorted(set(archive.namelist()) - {"manifest.json"})


def texts(path):
    """Everything readable of a bundle, together."""
    with zipfile.ZipFile(path) as archive:
        return "\n".join(archive.read(name).decode("utf-8", errors="replace") for name in archive.namelist())


def values(api, dataset):
    return ok(api.get(f"/api/datasets/{dataset}/rows", params={"limit": 100}))["rows"]


class Full:
    """A project with one of each thing: what it gives, and its ids."""

    def __init__(self, api, totals, datasets, data_dir):  # noqa: F811
        self.loans, self.clients = datasets["loans"], datasets["clients"]
        joined = ok(api.post(f"/api/datasets/{self.clients}/steps", json={
            "function": "join", "kwargs": {"other": self.loans, "on": ["client_id"]}}))
        assert joined["manifest"]["snapshots"]
        save_pipeline(api, self.clients, "With loans")
        ok(api.post(f"/api/datasets/{self.clients}/steps", json={"function": "drop_duplicates", "kwargs": {}}))
        self.pipeline = save_pipeline(api, self.clients, "With loans", overwrite=True)  # there is one before
        save_function(api)
        ok(api.post("/api/custom", json={"source": save_function.__globals__["TRIPLE"], "scope": "project",
                                         "name": "double", "overwrite": True, "base_sha256": None}))
        for name, code in (("report", "import pandas as pd\nprint(pd.__version__)\n"), ("statistics", "print(1)\n")):
            ok(api.post("/api/scripts", json={"name": name, "language": "pandas", "code": code}))
        ok(project_values(api, {"id": "low", "type": "integer", "default": 100},
                          {"id": "secret", "type": "string", "default": "s3cr3t"}))
        self.workflow = freeze(api, totals, "joined")
        result = ok(run(api, self.workflow))
        self.published = ok(api.post(f"/api/workflows/{self.workflow['id']}/runs/{result['run_id']}/datasets", json={
            "datasets": [{"node": "out", "name": "result", "linked": True}]}))["published"][0]
        made = taken(api, self.pipeline)
        self.live = follow(api, build(api, [
            node("s", "source", source="clients", state="original"),
            {**node("n", "subpipeline", pipeline=made["pipeline"]), "component": made["component"]},
            node("out", "output", name="live")], [
                {"id": "a", "from": {"node": "s", "port": "dataset"}, "to": {"node": "n", "port": "input"}},
                edge("n", "out")]), "live")
        self.values = {dataset: values(api, dataset) for dataset in (self.loans, self.clients, self.published)}
        self.live_rows = rows(api, self.live, ok(run(api, self.live)), "out")["rows"]


@pytest.fixture
def full(api, totals, datasets, data_dir):  # noqa: F811
    return Full(api, totals, datasets, data_dir)


@pytest.fixture
def sent(api, full, out_dir, data_dir, tmp_path):  # noqa: F811
    """The bundle of that project with everything, and nothing of where it was made."""
    written = Path(ok(export(api, out_dir, include=EVERYTHING))["written"])
    close(api)
    shutil.rmtree(tmp_path / "work")
    shutil.rmtree(data_dir)
    return written


def test_a_project_goes_to_another_folder_and_gives_the_same(api, full, sent, tmp_path):
    told = ok(inspect(api, sent))
    assert told["name"] == "Demo" and told["missing"] == [] and told["runs"] and told["parameters"] == []
    assert (told["datasets"], told["pipelines"]) == (["loans", "clients", "result"], ["With loans"])
    assert told["operations"] == ["double"] and len(told["workflows"]) == 2 and "report" in told["scripts"]

    state = ok(bring(api, sent, tmp_path / "far"))
    folder = tmp_path / "far" / "Received"
    assert Path(state["path"]) == folder and not state["dirty"] and state["summary"]["name"] == "Received"
    sent.unlink()
    assert {dataset: values(api, dataset) for dataset in full.values} == full.values
    workflow = get(api, full.workflow["id"])
    assert totals_of(api, workflow, ok(run(api, workflow))) == BEFORE
    live = get(api, full.live["id"])
    assert rows(api, live, ok(run(api, live)), "out")["rows"] == full.live_rows
    assert ok(api.get("/api/dataset-links"))[full.published]["outdated"] is False
    versions = ok(api.get(f"/api/workflows/components/{full.pipeline['id']}"))["versions"]
    assert [version["current"] for version in versions] == [True, False]
    record = ok(api.get(f"/api/workflows/{workflow['id']}/history"))
    assert [item.get("imported") for item in record] == [None, True]
    assert sorted(path.name for path in folder.iterdir()) == sorted({name.split("/")[0] for name in mf.PROJECT_DIRS}
                                                                    | {mf.MANIFEST_NAME})
    ok(api.post("/api/project/save"))
    close(api)
    ok(api.post("/api/projects/open", json={"path": str(folder)}))
    assert {dataset: values(api, dataset) for dataset in full.values} == full.values


def test_a_received_project_can_be_sent_again_and_is_the_same(api, full, sent, out_dir, tmp_path):  # noqa: F811
    ok(bring(api, sent, tmp_path / "far", "Demo"))
    again = Path(ok(export(api, out_dir, name="again", include=EVERYTHING))["written"])
    first, second = names(sent), names(again)
    assert set(first) - set(second) == {"scripts/statistics.py"} and set(second) <= set(first)
    with zipfile.ZipFile(sent) as one, zipfile.ZipFile(again) as other:
        for name in second:
            if name.startswith(("datasets/", "snapshots/", "pipelines/", "operations/", "workflows/")):
                assert one.read(name) == other.read(name), name


def test_it_has_another_identity_and_no_permission(api, full, sent, tmp_path):
    before = json.loads(zipfile.ZipFile(sent).read(mf.MANIFEST_NAME))
    (tmp_path / "config" / trust.FUNCTIONS_FILE).unlink()
    assert [item["trusted"] for item in ok(inspect(api, sent))["functions"]] == [False]
    state = ok(bring(api, sent, tmp_path / "far"))
    assert state["manifest"]["id"] != before["id"]
    operation = ok(api.get("/api/custom"))["project"][0]
    assert operation["name"] == "double" and operation["trusted"] is False
    script = next(item for item in state["manifest"]["scripts"] if item["name"] == "report")
    assert failed(api.post(f"/api/scripts/{script['id']}/run", json={})) == (409, "untrusted")


def test_a_script_that_hides_a_module_does_not_come(api, sent, tmp_path):
    assert ok(inspect(api, sent))["skipped"] == ["statistics.py"]
    state = ok(bring(api, sent, tmp_path / "far"))
    assert [item["name"] for item in state["manifest"]["scripts"]] == ["report"]
    assert [path.name for path in (tmp_path / "far" / "Received" / "scripts").iterdir()] == ["report.py"]


def test_only_what_was_asked_for_goes(api, full, out_dir, data_dir, tmp_path):  # noqa: F811
    answer = ok(export(api, out_dir, parameters=["low"]))
    inside = names(answer["written"])
    assert not [name for name in inside if name.startswith(("datasets/", "snapshots/", "scripts/", "runs/"))
                or name.endswith((".parquet", ".csv")) or "/revisions/" in name]
    text = texts(answer["written"])
    assert "s3cr3t" not in text and str(tmp_path) not in text and json.dumps(str(tmp_path))[1:-1] not in text
    assert "trusted" not in text and '"scripts": []' in text
    needed = {(item["kind"], item["file"]) for item in answer["requires"]}
    assert {("data", "datasets/loans.csv"), ("data", "datasets/clients.csv")} <= needed
    assert any(kind == "snapshot" for kind, _ in needed)
    assert json.loads(zipfile.ZipFile(answer["written"]).read(mf.MANIFEST_NAME))["settings"]["parameters"] == [
        {"id": "low", "type": "integer", "default": 100}, {"id": "secret", "type": "string"}]

    alone = {name: names(ok(export(api, out_dir, name=name, include=[name]))["written"]) for name in EVERYTHING}
    assert {name.split("/")[0] for name in set(alone["script"]) - set(inside)} == {"scripts"}
    assert {name.split("/")[0] for name in set(alone["runs"]) - set(inside)} == {"runs"}
    kept = set(alone["version"]) - set(inside)
    assert {name.split("/")[0] for name in kept} == {"pipelines", "operations"}
    assert all("/revisions/" in name for name in kept)
    assert not any("/revisions/data/" in name for name in kept)  # the data has to be asked for, too
    whole = names(ok(export(api, out_dir, name="whole", include=EVERYTHING))["written"])
    assert any(name.startswith("pipelines/revisions/data/") for name in whole)
    assert {name.split("/")[0] for name in set(alone["data"]) - set(inside)} == {"datasets"}
    assert not [name for name in alone["snapshot"] if name.startswith("datasets/")]


def test_all_is_told_before_it_is_written(api, full, data_dir):  # noqa: F811
    (data_dir / "clients.csv").unlink()
    told = ok(api.get("/api/project/bundle"))
    assert told["counts"]["dataset"] == 3 and told["counts"]["pipeline"] == 1 and told["counts"]["workflow"] == 2
    assert told["counts"]["script"] == 2 and told["counts"]["runs"] == 2 and told["counts"]["data"] == 2
    files = {item["name"]: item for item in told["files"] if item["role"] == "data"}
    assert files["clients"]["refused"] == "missing" and files["loans"]["bytes"] > 0
    assert told["bytes"]["data"] == files["loans"]["bytes"] + files["result"]["bytes"]
    assert {item["id"]: item["value"] for item in told["parameters"]} == {"low": 100, "secret": "s3cr3t"}
    assert told["left_out"] == [] and told["requires"] == []


def test_what_is_not_saved_goes_too_and_nothing_changes(api, totals, datasets, out_dir, tmp_path):  # noqa: F811
    before = ok(api.get("/api/project"))
    assert before["dirty"]
    written = ok(export(api, out_dir, include=["data"]))["written"]
    now = ok(api.get("/api/project"))
    assert now["manifest"] == before["manifest"] and now["dirty"]
    assert failed(bring(api, written, tmp_path / "far")) == (409, "unsaved_changes")
    state = ok(bring(api, written, tmp_path / "far", discard=True))
    assert len(state["manifest"]["datasets"][0]["steps"]) == 1 and len(state["manifest"]["workflows"]) == 1


def test_the_values_of_the_computer_stay_and_are_said(api, totals, out_dir, tmp_path):  # noqa: F811
    ok(global_values(api, {"id": "token", "type": "string", "default": "t0k3n"}))
    declared(api, totals, {"id": "token", "type": "string"})
    assert ok(api.get("/api/project/bundle"))["requires"] == [
        {"kind": "parameter", "name": "token", "type": "string"}]
    answer = ok(export(api, out_dir, include=EVERYTHING))
    assert [item["name"] for item in answer["requires"]] == ["token"] and "t0k3n" not in texts(answer["written"])
    assert ok(inspect(api, answer["written"]))["parameters"] == [{"name": "token", "type": "string"}]


def test_the_files_that_did_not_come_are_chosen_when_it_is_imported(api, full, out_dir, data_dir, tmp_path):  # noqa: F811, E501
    written = ok(export(api, out_dir, include=["snapshot"]))["written"]
    close(api)
    told = {item["place"]: item for item in ok(inspect(api, written))["missing"]}
    assert told["datasets/loans.csv"] == {"place": "datasets/loans.csv", "kind": "data", "names": ["loans"],
                                          "file": "loans.csv"}
    few = data_dir / "few.csv"
    few.write_text(FEW, encoding="utf-8")
    state = ok(bring(api, written, tmp_path / "far", files={"datasets/loans.csv": str(few)}))
    source = state["manifest"]["sources"][state["manifest"]["datasets"][0]["source"]]
    assert (source["path"], source["storage"]) == (str(few), "linked")
    assert values(api, full.loans) == [[7, 10, 1000]]
    assert failed(api.get(f"/api/datasets/{full.clients}/rows")) == (409, "source_missing")
    ok(api.put(f"/api/datasets/{full.clients}/source-file", json={"path": str(data_dir / "clients.csv")}))
    assert values(api, full.clients) == full.values[full.clients]


def test_a_file_that_cannot_be_chosen_stops_it(api, full, sent, data_dir, tmp_path):  # noqa: F811
    for files, code in (({"datasets/loans.csv": str(sent)}, "invalid_request"), ({"x": str(sent)}, "invalid_request")):
        assert failed(bring(api, sent, tmp_path / "far", files=files)) == (422, code)
    assert not (tmp_path / "far").exists()


def test_a_pickle_cannot_be_chosen_for_a_file_that_did_not_come(api, full, out_dir, tmp_path):  # noqa: F811
    without = Path(ok(export(api, out_dir))["written"])
    close(api)
    place = next(item["place"] for item in ok(inspect(api, without))["missing"] if item["kind"] == "data")
    pickled = tmp_path / "table.pkl"
    pd.DataFrame({"a": [1, 2]}).to_pickle(pickled)
    assert failed(bring(api, without, tmp_path / "far", files={place: str(pickled)})) == (400, "unsupported_file")
    assert not (tmp_path / "far").exists()


def test_the_files_of_an_imported_workflow_go_with_the_project(api, datasets, out_dir, data_dir, tmp_path):  # noqa: F811, E501
    document = core_workflow.new_workflow("Theirs").document
    document["definition"].update(
        nodes=[node("a", "source", source="theirs", definition={"path": "theirs.csv"}),
               node("out", "output", name="o")],
        edges=[{"id": "e", "from": {"node": "a", "port": "dataset"}, "to": {"node": "out", "port": "input"}}])
    (data_dir / "theirs.csv").write_text(FEW, encoding="utf-8")
    (data_dir / "theirs.json").write_text(json.dumps(document), encoding="utf-8")
    ok(api.post("/api/workflows/import", json={"path": str(data_dir / "theirs.json")}))
    full = ok(export(api, out_dir, include=["data"]))["written"]
    without = ok(export(api, out_dir, name="without"))
    assert "workflows/data/theirs.csv" in names(full)
    assert ("data", "workflows/data/theirs.csv") in [(item["kind"], item["file"]) for item in without["requires"]]
    few = data_dir / "other.csv"
    few.write_text(FEW.replace("1000", "1"), encoding="utf-8")
    for written, files, balance in ((full, {}, 1000), (without["written"], {"workflows/data/theirs.csv": str(few)}, 1)):
        ok(bring(api, written, tmp_path / "far", f"P{balance}", files=files, discard=True))
        workflow = ok(api.get("/api/workflows"))[0]
        workflow = get(api, workflow["id"])
        assert rows(api, workflow, ok(run(api, workflow)), "out")["rows"][0] == [7, 10, balance]


def test_what_cannot_be_read_stays_out_and_is_said(api, full, out_dir):  # noqa: F811
    ok(api.post("/api/project/save"))
    folder = project_folder(api)
    (folder / "pipelines" / "With loans.json").write_text("{", encoding="utf-8")
    (folder / "scripts" / "report.py").unlink()
    (folder / "workflows" / f"{full.workflow['id']}.json").write_text("[]", encoding="utf-8")
    left_out = ok(api.get("/api/project/bundle"))["left_out"]
    assert {(item["kind"], item["reason"]) for item in left_out} == {
        ("pipeline", "unreadable"), ("script", "missing"), ("workflow", "unreadable")}
    answer = ok(export(api, out_dir, include=EVERYTHING))
    assert answer["left_out"] == left_out
    assert ok(inspect(api, answer["written"]))["pipelines"] == []


# -- what should not be there -------------------------------------------------------------------------------------

def rewritten(origin, target, change):
    """A copy of a bundle after ``change(names -> contents)``, whose hashes are right: only the project can tell."""
    with zipfile.ZipFile(origin) as archive:
        contents = {name: archive.read(name) for name in archive.namelist()}
    manifest = json.loads(contents.pop("manifest.json"))
    change(contents)
    core_workflow.write_bundle(target, [core_workflow.BundleItem(name, "data", content)
                                        for name, content in contents.items()], kind=manifest["kind"],
                               name=manifest["name"], main=manifest["main"], overwrite=True)
    return target


def in_manifest(change):
    def changed(files):
        document = json.loads(files[mf.MANIFEST_NAME])
        change(document)
        files[mf.MANIFEST_NAME] = json.dumps(document).encode("utf-8")

    return changed


def in_file(prefix, change):
    """``change`` in the first file of that folder that has what it changes."""
    def changed(files):
        for name in sorted(name for name in files if name.startswith(prefix) and name.endswith(".json")):
            document = json.loads(files[name])
            try:
                change(document)
            except StopIteration:
                continue
            files[name] = json.dumps(document).encode("utf-8")
            return
        raise AssertionError(f"Nothing to change in {prefix}")

    return changed


def first_source(**about):
    return in_manifest(lambda document: next(iter(document["sources"].values())).update(about))


UNSAFE = {
    "a linked source": first_source(storage="linked", path="C:/Windows/win.ini"),
    "a source that is linked by its place": first_source(storage="linked"),
    "a source of the network": first_source(path="//server/share/x.csv"),
    "a source out of the folder": first_source(path="../../x.csv"),
    "a source with a drive": first_source(path="C:/x.csv"),
    "a source that is another thing": first_source(path="project.broom.json"),
    "a snapshot out of the folder": in_manifest(lambda document: document["snapshots"][0].update(path="../x.parquet")),
    "a script out of its folder": in_manifest(lambda document: document["scripts"][0].update(path="../x.py")),
    "a program as a script": in_manifest(lambda document: document["scripts"][0].update(path="scripts/x.exe")),
    "an operation in another folder": in_manifest(
        lambda document: document["operations"][0].update(path="scripts/report.py")),
    "a pipeline that names a file out": in_file("pipelines/", lambda document: next(
        iter(document["datasets"].values())).update(path="../../x.parquet")),
    "a pipeline that names a file of the computer": in_file("pipelines/", lambda document: next(
        iter(document["datasets"].values())).update(path="/etc/passwd")),
    "a workflow that names a file out": in_file("workflows/", lambda document: next(
        item["snapshot"] for item in document["definition"]["nodes"] if "snapshot" in item).update(
            path="../x.parquet")),
    "a version that names a file out": in_file("pipelines/revisions/", lambda document: next(
        iter(document["datasets"].values())).update(path="../../../x.parquet")),
    "a file that nobody names": lambda files: files.update({"notes.txt": b"x"}),
    "a program in the project": lambda files: files.update({"scripts/other.py": b"print(1)"}),
    "a module beside the project": lambda files: files.update({"pandas.py": b"print(1)"}),
}
WRONG = {
    "a manifest that is not one": lambda files: files.update({mf.MANIFEST_NAME: b"{}"}),
    "a manifest that is not json": lambda files: files.update({mf.MANIFEST_NAME: b"{"}),
    "a manifest with no end": lambda files: files.update({mf.MANIFEST_NAME: b"[" * 100_000}),
    "a name that is not a text": in_manifest(lambda document: document["datasets"][0].update(name={"a": 1})),
    "an id that is not a text": in_manifest(lambda document: document["scripts"][0].update(id=None)),
    "a source of another kind": in_manifest(lambda document: document["datasets"][0].update(source=["a"])),
    "options of another kind": first_source(read_options="sep"),
    "a date of another kind": in_manifest(lambda document: document["workflows"][0].update(updated_at=3)),
    "a list of another kind": in_manifest(lambda document: document.update(pipelines=[3])),
    "steps of another kind": in_manifest(lambda document: document["datasets"][0].update(steps=[{"id": "a"}])),
    "a pipeline that is not there": lambda files: files.pop("pipelines/With loans.json"),
    "a pipeline that is not one": lambda files: files.update({"pipelines/With loans.json": b"3"}),
    "a workflow that is not one": in_file("workflows/", lambda document: document.update(format="x")),
    "a workflow with an id that is a path": in_manifest(lambda document: document["workflows"][0].update(id="../a")),
}


@pytest.mark.parametrize("what", [*UNSAFE, *WRONG])
def test_one_made_to_do_harm_is_refused_and_nothing_is_written(api, sent_once, tmp_path, what):
    bad = rewritten(sent_once, tmp_path / "bad.broomflow", {**UNSAFE, **WRONG}[what])
    for answer in (inspect(api, bad), bring(api, bad, tmp_path / "far")):
        status, code = failed(answer)
        assert 400 <= status < 500 and (code == "workflow_unsafe_bundle") == (what in UNSAFE), (what, code)
    assert not (tmp_path / "far").exists() and ok(api.get("/api/project")) is None


def test_what_has_no_name_gets_its_id(api, sent_once, tmp_path):
    def nameless(document):
        for section in ("datasets", "workflows", "pipelines", "operations"):
            document[section][0].pop("name")

    sent = rewritten(sent_once, tmp_path / "nameless.broomflow", in_manifest(nameless))
    told = ok(inspect(api, sent))
    manifest = ok(bring(api, sent, tmp_path / "far"))["manifest"]
    assert told["datasets"][0] == manifest["datasets"][0]["id"] == manifest["datasets"][0]["name"]
    first = manifest["workflows"][0]
    assert first["name"] == first["id"] and ok(api.get(f"/api/workflows/{first['id']}"))["document"]["name"]


class Program:
    def __init__(self, target):
        self.target = target

    def __reduce__(self):
        return open, (self.target, "w")


@pytest.mark.parametrize("file_type", ["pickle", "csv", None])
def test_a_pickle_that_comes_is_never_read(api, sent_once, tmp_path, file_type):
    ran = tmp_path / "ran.txt"

    def with_a_pickle(files):
        document = json.loads(files[mf.MANIFEST_NAME])
        source = document["sources"][document["datasets"][0]["source"]]
        files.pop(source["path"])
        source.update(path="datasets/table.pkl", read_options={"trust_pickle": True}, file_type=file_type)
        if file_type is None:
            del source["file_type"]
        files.update({"datasets/table.pkl": pickle.dumps(Program(str(ran))),
                      mf.MANIFEST_NAME: json.dumps(document).encode("utf-8")})

    sent = rewritten(sent_once, tmp_path / "pickle.broomflow", with_a_pickle)
    ok(inspect(api, sent))
    state = ok(bring(api, sent, tmp_path / "far"))
    read = api.get(f"/api/datasets/{state['manifest']['datasets'][0]['id']}/rows")
    assert (read.status_code == 200) == (file_type == "csv") and read.status_code < 500  # as a text, it is not run
    assert not ran.exists()


@pytest.mark.parametrize("about", [{"read_options": [[]]}, {"read_options": "sep"}, {"file_type": ["csv"]},
                                   {"sha256": 3}], ids=["list", "text", "type", "hash"])
def test_a_pipeline_that_says_badly_how_its_data_is_read(api, sent_once, tmp_path, about):
    changed = in_file("pipelines/", lambda document: next(iter(document["datasets"].values())).update(about))
    sent = rewritten(sent_once, tmp_path / "pipeline.broomflow", changed)
    manifest = ok(bring(api, sent, tmp_path / "far"))["manifest"]
    used = api.post("/api/workflows/subpipelines", json={"pipeline": manifest["pipelines"][0]["id"]})
    assert failed(used) == (422, "invalid_pipeline")


@pytest.fixture(scope="module")
def kept_bundle():
    return {}


@pytest.fixture
def sent_once(kept_bundle, request, tmp_path_factory):
    """The bundle with everything, made once for all the tests that change it."""
    if "file" not in kept_bundle:
        file = tmp_path_factory.mktemp("bundle") / "all.broomflow"
        shutil.copyfile(request.getfixturevalue("sent"), file)
        kept_bundle["file"] = file
    return kept_bundle["file"]


def test_a_project_that_fails_at_the_end_leaves_nothing(api, sent, tmp_path, monkeypatch):
    monkeypatch.setattr(mf, "create_layout", lambda folder: (_ for _ in ()).throw(OSError("no room")))
    assert failed(bring(api, sent, tmp_path / "far")) == (400, "write_failed")
    monkeypatch.undo()
    assert not (tmp_path / "far" / "Received").exists() and ok(api.get("/api/project")) is None
    (tmp_path / "far" / "Mine").mkdir(parents=True)
    (tmp_path / "far" / "Mine" / "file.txt").write_text("x", encoding="utf-8")
    assert failed(bring(api, sent, tmp_path / "far", "Mine")) == (409, "already_exists")
    assert (tmp_path / "far" / "Mine" / "file.txt").is_file()


def test_both_can_be_given_up(api, full, out_dir, tmp_path, monkeypatch):  # noqa: F811
    written = ok(export(api, out_dir, include=EVERYTHING))["written"]
    monkeypatch.setattr(function_runner, "cancelled", lambda: True)
    assert failed(export(api, out_dir, name="half", include=EVERYTHING)) == (409, core_adapter.CANCELLED)
    assert failed(bring(api, written, tmp_path / "far", discard=True)) == (409, core_adapter.CANCELLED)
    monkeypatch.undo()
    assert [path.name for path in out_dir.iterdir()] == ["Demo.broomflow"]
    assert not (tmp_path / "far" / "Received").exists() and ok(api.get("/api/project"))["summary"]["name"] == "Demo"
    assert api.post("/api/project/bundle", json={"folder": str(out_dir), "name": "t"}, headers=TASK).status_code in (
        200, 202)


def test_it_asks_before_it_replaces_and_says_what_is_not_a_project(api, totals, out_dir, tmp_path):  # noqa: F811
    ok(export(api, out_dir))
    assert failed(export(api, out_dir)) == (409, "file_exists")
    ok(export(api, out_dir, overwrite=True))
    assert failed(export(api, out_dir / "none")) == (404, "not_found")
    assert failed(export(api, out_dir, name="a/b")) == (400, "invalid_name")
    workflow = ok(api.post(f"/api/workflows/{totals['id']}/export",
                           json={"folder": str(out_dir), "format": "bundle", "name": "w"}))["written"]
    assert failed(inspect(api, workflow)) == (422, "bundle_of_workflow")
    assert failed(api.post("/api/workflows/inspect", json={"path": str(out_dir / "Demo.broomflow")})) == (
        422, "bundle_of_project")
    close(api)
    assert failed(export(api, out_dir)) == (409, "no_project")


def test_the_folders_show_the_files_that_can_be_chosen(api, tmp_path):
    for name in ("a.json", "b.broomflow", "c.csv", "D.BROOMFLOW"):
        (tmp_path / name).write_text("{}", encoding="utf-8")
    for kind, expected in (("workflow", ["a.json", "b.broomflow", "D.BROOMFLOW"]), ("pipeline", ["a.json"]),
                           ("bundle", ["b.broomflow", "D.BROOMFLOW"])):
        listing = ok(api.get("/api/fs/folders", params={"path": str(tmp_path), "files": "true", "kind": kind}))
        assert [item["name"] for item in listing["files"]] == expected, kind
    assert {item["name"]: item["file_type"] for item in ok(api.get("/api/fs/folders", params={
        "path": str(tmp_path), "files": "true", "kind": "workflow"}))["files"]}["a.json"] == "workflow"


def test_a_quick_session_can_be_sent(api, out_dir, tmp_path):  # noqa: F811
    ok(api.post("/api/projects/quick-session", json={}))
    pickled = tmp_path / "table.pkl"
    pd.DataFrame({"a": [1, 2]}).to_pickle(pickled)
    ok(api.post("/api/datasets/import", json={"path": str(pickled), "trusted": True}))
    written = ok(export(api, out_dir, include=["data"]))["written"]
    assert str(tmp_path) not in texts(written).replace("\\\\", "\\")
    state = ok(bring(api, written, tmp_path / "far", discard=True))
    assert values(api, state["manifest"]["datasets"][0]["id"]) == [[1], [2]] and not state["temporary"]
