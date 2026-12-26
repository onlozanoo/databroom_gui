"""Projects saved by every version of Databroom GUI from 0.1.0 to 1.0.2 open, run and save with this version, and
give the data they gave (docs/project-format.md).

Each folder of tests/fixtures/projects/ was written by that version with the Core it came out with
(tools/project_fixtures.py): the project it saved and, in ``expected/``, the data of each dataset. Since 1.0.2 also a
workflow, with what its outputs gave, and the same project in one file (``project.broomflow``).
"""

import io
import json
import shutil
from importlib import resources
from pathlib import Path

import jsonschema
import pandas as pd
import pytest

from databroom_gui import __version__
from databroom_gui.projects import manifest as mf, trust
from databroom_gui.projects.session import ProjectSession
from databroom_gui.services.function_runner import functions

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "projects"
VERSIONS = ["0.1.0", "0.2.0", "0.3.0", "0.4.0", "0.4.1", "0.4.2", "0.4.3", "1.0.0", "1.0.1", "1.0.2"]
WITH_WORKFLOWS = ["1.0.2"]
SCHEMA = json.loads(resources.files("databroom_gui.projects").joinpath("project.schema.json").read_text("utf-8"))
#: what each version had to put in its project (tools/project_fixtures.py)
FEATURES = {
    "0.1.0": ["steps"],
    "0.2.0": ["steps"],
    "0.3.0": ["steps", "disabled step", "snapshot"],
    "0.4.0": ["steps", "disabled step", "snapshot"],
    "0.4.1": ["steps", "disabled step", "snapshot", "sample"],
    "0.4.2": ["steps", "disabled step", "snapshot", "sample", "engine", "operation", "macro step"],
    "0.4.3": ["steps", "disabled step", "snapshot", "sample", "engine", "operation", "macro step"],
    "1.0.0": ["steps", "disabled step", "snapshot", "sample", "engine", "operation", "macro step"],
    "1.0.1": ["steps", "disabled step", "snapshot", "sample", "engine", "operation", "macro step", "removed rows",
              "description"],
    "1.0.2": ["steps", "disabled step", "snapshot", "sample", "engine", "operation", "macro step", "removed rows",
              "description", "workflow", "bundle"],
}


def _comparable(df):
    """The data without what depends on the pandas version that holds it: the time unit of dates and how text is
    stored (``object`` or the ``str`` dtype of pandas 3)."""
    columns = {}
    for name in df.columns:
        column = df[name]
        if pd.api.types.is_datetime64_any_dtype(column):
            column = column.astype("datetime64[ns]")
        elif column.dtype == object or isinstance(column.dtype, pd.StringDtype):
            column = column.astype(object).where(column.notna(), None)
        columns[name] = column
    return pd.DataFrame(columns)


def _data(session, dataset):
    """The dataset's data as the app holds it (a sample when it works on one)."""
    return _through_parquet(session._frame(dataset).get_df())


def _through_parquet(df):
    """A table as the expected ones were written."""
    df = df if isinstance(df, pd.DataFrame) else df.to_pandas()
    buffer = io.BytesIO()
    df.reset_index(drop=True).to_parquet(buffer, index=False)
    return pd.read_parquet(buffer)


def _check_data(session, folder):
    names = []
    for dataset in session.manifest["datasets"]:
        expected = pd.read_parquet(folder / "expected" / f"{dataset['name']}.parquet")
        pd.testing.assert_frame_equal(_comparable(_data(session, dataset)), _comparable(expected))
        names.append(dataset["name"])
    return names


def _check_workflow(session, folder):
    """Its own function waits to be reviewed, like in any project that comes; then it runs and gives what it gave."""
    [entry] = session.workflows()
    assert entry["name"] == "Monthly" and entry["problem"] is None
    base = session.workflow(entry["id"])["revision"]
    nodes = {node["node_id"]: node for node in session.run_workflow(entry["id"], base)["nodes"]}
    assert (nodes["taxed"]["status"], nodes["taxed"]["code"]) == ("failed", "untrusted_code")
    assert (nodes["detail"]["status"], nodes["checked"]["status"]) == ("blocked", "success")
    trust.trust_functions([item["sha256"] for item in nodes["taxed"]["details"]["functions"]])
    run = session.run_workflow(entry["id"], base)
    failed = {node["node_id"]: node.get("message") for node in run["nodes"] if node["status"] != "success"}
    assert (run["status"], failed) == ("success", {})
    result = session._run(entry["id"], run["run_id"])["result"]
    expected = {path.stem.split(".", 1)[1]: path for path in (folder / "expected").glob("Monthly.*.parquet")}
    assert sorted(expected) == ["checked", "detail", "totals"]
    for name, path in expected.items():
        pd.testing.assert_frame_equal(_comparable(_through_parquet(result.data(name))),
                                      _comparable(pd.read_parquet(path)))
    return entry["id"]


def test_every_version_left_its_project():
    assert sorted(p.parent.name for p in FIXTURES.glob("*/info.json")) == VERSIONS
    for version in VERSIONS:
        report = json.loads((FIXTURES / version / "info.json").read_text(encoding="utf-8"))
        assert report["databroom_gui"] == version
        assert report["features"] == FEATURES[version] and report["left_out"] == []


@pytest.mark.parametrize("version", VERSIONS)
def test_an_old_project_opens_runs_and_saves(tmp_path, version):
    folder = FIXTURES / version
    project = tmp_path / "project"
    shutil.copytree(folder / "project", project)
    path = project / mf.MANIFEST_NAME
    document = json.loads(path.read_text(encoding="utf-8"))
    jsonschema.validate(document, SCHEMA)
    # keys this version does not know, as a later version could write: kept when it saves
    document["x_later"] = {"kept": True}
    document["datasets"][0]["x_note"] = "kept"
    path.write_text(json.dumps(document, indent=2), encoding="utf-8")

    session = ProjectSession()
    session.open(str(project))
    try:
        names = _check_data(session, folder)
        assert names == json.loads((folder / "info.json").read_text(encoding="utf-8"))["datasets"]
        assert session._issues == {} or all(issue is None for issue in session._issues.values())
        session.save()
    finally:
        session.close()

    saved = json.loads(path.read_text(encoding="utf-8"))
    jsonschema.validate(saved, SCHEMA)
    assert saved["version"] == mf.FORMAT_VERSION and saved["written_by"]["databroom_gui"] == __version__
    assert saved["x_later"] == {"kept": True} and saved["datasets"][0]["x_note"] == "kept"
    assert [d["steps"] for d in saved["datasets"]] == [d["steps"] for d in document["datasets"]]
    assert json.loads((project / mf.BACKUP_NAME).read_text(encoding="utf-8")) == document  # the manifest it replaced

    again = ProjectSession()
    again.open(str(project))
    try:
        _check_data(again, folder)
    finally:
        again.close()


@pytest.fixture
def own_functions():
    """What runs them, as the app has it while it is open (here there is no app: another test may have closed it)."""
    functions.start()
    yield
    functions.shutdown()


@pytest.mark.usefixtures("own_functions")
@pytest.mark.parametrize("version", WITH_WORKFLOWS)
def test_an_old_workflow_runs_and_stays_as_it_was(tmp_path, version):
    folder = FIXTURES / version
    project = tmp_path / "project"
    shutil.copytree(folder / "project", project)
    [path] = (project / "workflows").glob("*.json")
    before = json.loads(path.read_text(encoding="utf-8"))
    session = ProjectSession()
    session.open(str(project))
    try:
        workflow_id = _check_workflow(session, folder)
        [frozen] = [node for node in session.workflow(workflow_id)["document"]["definition"]["nodes"]
                    if "snapshot" in node]
        assert frozen["id"] == "by_segment"
        session.save()
    finally:
        session.close()
    assert json.loads(path.read_text(encoding="utf-8")) == before


@pytest.mark.usefixtures("own_functions")
@pytest.mark.parametrize("version", WITH_WORKFLOWS)
def test_an_old_project_in_one_file_opens_and_gives_the_same(tmp_path, version):
    folder = FIXTURES / version
    session = ProjectSession()
    session.import_project(str(folder / "project.broomflow"), str(tmp_path), "received")
    try:
        assert _check_data(session, folder) == json.loads(
            (folder / "info.json").read_text(encoding="utf-8"))["datasets"]
        [entry] = session.workflows()
        assert [(run["status"], run["imported"]) for run in session.workflow_history(entry["id"])] == [
            ("success", True)]
        _check_workflow(session, folder)
    finally:
        session.close()
