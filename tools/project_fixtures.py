"""Write tests/fixtures/projects/<version>/: a project saved by an earlier version of Databroom GUI (each with the Core
it was released with) and the data each of its datasets had. tests/test_old_projects.py opens, runs and saves them
with this version.

Each pair of tags is installed in turn, without dependencies, into a Python environment that already has them, and a
small script runs there with that version: it creates a project, imports tests/fixtures/projects/data/*.csv (copied
into the project, so it can be moved) and applies steps with the features that version has (snapshots of a join from
0.3, a sample from 0.4.1, an engine, a macro step and an own operation from 0.4.2, rows removed in the table and a
described step from 1.0.1, a workflow, datasets made from it and the project in one file from 1.0.2), saves it and
writes each dataset's data, and what the workflow gave, as Parquet.

    python tools/project_fixtures.py --python <throwaway env>/python [--tags databroom-gui-v0.4.3]
                                     [--core ../databroom_core]

Use a throwaway environment: its ``databroom`` and ``databroom_gui`` are replaced by each tag. The fixtures are written
once per tag; a later run only adds tags that are missing, unless --force.

The fixtures of a release go in its own tag, so they are written before it exists, from the commit that has the version
(--core-rev, if Core's tag does not exist yet either):

    python tools/project_fixtures.py --python <env>/python --tags databroom-gui-v1.0.2 --rev HEAD
"""

import argparse
import io
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures" / "projects"
#: each Databroom GUI release and the Core release it came out with
TAGS = {
    "databroom-gui-v0.1.0": "databroom-v0.7.0",
    "databroom-gui-v0.2.0": "databroom-v0.7.1",
    "databroom-gui-v0.3.0": "databroom-v0.8.0",
    "databroom-gui-v0.4.0": "databroom-v0.9.0",
    "databroom-gui-v0.4.1": "databroom-v0.9.1",
    "databroom-gui-v0.4.2": "databroom-v0.9.2",
    "databroom-gui-v0.4.3": "databroom-v0.9.3",
    "databroom-gui-v1.0.0": "databroom-v1.0.0",
    "databroom-gui-v1.0.1": "databroom-v1.0.1",
    "databroom-gui-v1.0.2": "databroom-v1.0.2",
}

# Runs inside the environment with the old versions installed. Uses what every version since 0.1 has
# (ProjectSession: create, import_dataset, apply_step, save, close; its frames), and the later features when the
# version has them.
WRITER = r'''
import inspect, json, os, shutil, sys
from importlib.metadata import version

out_dir, data_dir = (os.path.abspath(p) for p in sys.argv[1:3])
os.makedirs(os.path.join(out_dir, "expected"), exist_ok=True)
config = os.path.join(out_dir, "_config")
os.environ["DATABROOM_GUI_CONFIG_DIR"] = config
os.environ["DATABROOM_GUI_PROJECTS_DIR"] = config

import pandas as pd
from databroom_gui.projects.session import ProjectSession

FUNCTION = """import pandas as pd
from databroom.custom import Column


def add_tax(df: pd.DataFrame, column: Column, rate: float = 0.19) -> pd.DataFrame:
    \"\"\"Add a column with the tax included.\"\"\"
    df[column + "_with_tax"] = df[column] * (1 + rate)
    return df
"""
MACRO = {
    "name": "tidy_city",
    "title": "Tidy the city",
    "steps": [
        {"function": "transform_text", "kwargs": {"columns": ["city"], "steps": ["strip", "upper"]}},
        {"function": "filter_rows", "kwargs": {"where": "amount > 0"}},
    ],
    "fields": [{"name": "column", "targets": [{"step": 0, "param": "columns"}]}],
}

report = {"databroom": version("databroom"), "databroom_gui": version("databroom-gui"), "pandas": pd.__version__,
          "python": sys.version.split()[0], "features": [], "left_out": []}
session = ProjectSession()
session.create(out_dir, "project")
data = lambda name: os.path.join(data_dir, name)


def last():
    return session.manifest["datasets"][-1]["id"]


def attempt(feature, action):
    try:
        action()
        report["features"].append(feature)
    except Exception as exc:
        report["left_out"].append(f"{feature}: {type(exc).__name__}: {exc}"[:300])


session.import_dataset(data("orders.csv"), copy=True, name="orders")
orders = last()
for function, kwargs in [
    ("clean_columns", {"remove_empty": False}),
    ("filter_rows", {"where": "amount > 0"}),
    ("handle_missing", {"strategy": "value", "columns": ["qty"], "value": 0}),
    ("derive", {"expressions": {"total": "amount * qty"}}),
    ("transform_text", {"columns": ["city"], "steps": ["strip", "upper"]}),
    ("sort_rows", {"by": ["total"], "descending": True}),
]:
    session.apply_step(orders, function, [], kwargs)
report["features"].append("steps")
if hasattr(session, "set_step_enabled"):
    def disabled():
        session.apply_step(orders, "drop_columns", [], {"columns": ["status"]})
        step = session.manifest["datasets"][0]["steps"][-1]["id"]
        session.set_step_enabled(orders, step, False)
    attempt("disabled step", disabled)

if hasattr(session, "update_snapshot"):  # 0.3: a join with another dataset of the project takes a snapshot
    def join():
        session.import_dataset(data("clients.csv"), copy=True, name="clients")
        clients = last()
        session.apply_step(orders, "join", [], {"other": clients, "on": ["customer_id"], "how": "left"})
    attempt("snapshot", join)

if hasattr(session, "set_sample"):  # 0.4.1
    def sample():
        session.import_dataset(data("orders.csv"), copy=True, name="orders sample")
        params = inspect.signature(session.set_sample).parameters
        if "seed" in params:
            session.set_sample(last(), 4, "random", 7)
        else:
            session.set_sample(last(), 4, "last")
    attempt("sample", sample)

if "engine" in inspect.signature(session.import_dataset).parameters:  # 0.4.2
    def engine():
        session.import_dataset(data("orders.csv"), copy=True, name="orders polars", engine="polars")
        session.apply_step(last(), "clean_columns", [], {"remove_empty": False})
    attempt("engine", engine)

if hasattr(session, "save_operation"):  # 0.4.2: own operations and macros
    attempt("operation", lambda: session.save_operation(FUNCTION))
    attempt("macro step", lambda: session.apply_step(orders, "macro", [],
                                                     {"definition": MACRO, "params": {"column": ["city"]}}))

if hasattr(session, "remove_rows"):  # 1.0.1: rows removed in the table and steps described in Markdown
    def removed():
        session.import_dataset(data("orders.csv"), copy=True, name="orders by hand")
        session.remove_rows(last(), [[1, 1], [3, 3]])
        session.remove_rows(last(), [[3, 3]])  # joins the step before it
    attempt("removed rows", removed)

    def described():
        step = session.manifest["datasets"][-1]["steps"][-1]["id"]
        session.comment_step(last(), step, "Checked with the **shop**:\n\n- the refund\n- the empty row")
    attempt("description", described)

outputs = {}  # what the workflow gave, by the name of the output
if hasattr(session, "create_workflow"):  # 1.0.2
    named = lambda name: next(item["id"] for item in session.manifest["datasets"] if item["name"] == name)
    node = lambda node_id, kind, config, **more: {"id": node_id, "kind": kind, "config": config, **more}
    link = lambda one, other, takes="input", gives="result": {
        "id": f"{one}-{other}.{takes}", "from": {"node": one, "port": gives}, "to": {"node": other, "port": takes}}

    def workflow():
        """Two datasets, a pipeline and a function kept in the project, one of its parameters and a frozen step."""
        session.set_parameters([{"id": "least", "type": "float", "default": 50.0}])
        session.save_pipeline(named("orders by hand"), "by hand")
        kept = session.workflow_subpipeline(session.manifest["pipelines"][-1]["id"])
        own = session.workflow_operation("add_tax", "function", "project")
        kwargs = {**own["config"]["kwargs"], "params": {"column": "amount", "rate": 0.1}}
        session.create_workflow("Monthly")
        made = next(item for item in session.workflows() if item["name"] == "Monthly")
        read = lambda: json.loads(json.dumps(session.workflow(made["id"])))  # a copy, as the page gets it
        found = read()
        document = found["document"]
        document["definition"] = {
            "parameters": [{"id": "least", "type": "float"}],
            "nodes": [
                node("orders", "source", {"source": named("orders polars")}),
                node("clients", "source", {"source": named("clients")}),
                node("raw", "source", {"source": named("orders by hand"), "state": "original"}),
                node("large", "operation", {"operation": "filter_rows", "kwargs": {"where": "amount > least"}},
                     bindings={"least": {"parameter": "least"}}),
                node("taxed", "custom", {**own["config"], "kwargs": kwargs}, component=own["component"]),
                node("joined", "combine", {"operation": "join", "kwargs": {"on": ["customer_id"], "how": "left"}}),
                node("by_segment", "operation", {"operation": "aggregate", "kwargs": {
                    "group_by": ["segment"], "sort_by": ["segment"],
                    "aggs": [{"column": "amount_with_tax", "func": "sum", "alias": "total"}]}}),
                node("by_hand", "subpipeline", {"pipeline": kept["pipeline"]}, component=kept["component"]),
                node("detail", "output", {"name": "detail"}), node("totals", "output", {"name": "totals"}),
                node("checked", "output", {"name": "checked"})],
            "edges": [link("orders", "large", gives="dataset"), link("large", "taxed"), link("taxed", "joined", "left"),
                      link("clients", "joined", "right", "dataset"), link("joined", "detail"),
                      link("joined", "by_segment"), link("by_segment", "totals"),
                      link("raw", "by_hand", gives="dataset"), link("by_hand", "checked")]}
        document["presentation"]["annotations"] = [{"id": "a1", "type": "note", "text": "Of the **month**"}]
        session.update_workflow(made["id"], document, found["revision"])
        found = read()
        frozen = session.take_node_snapshot(made["id"], "by_segment", found["revision"])["snapshot"]
        document = found["document"]
        next(item for item in document["definition"]["nodes"] if item["id"] == "by_segment")["snapshot"] = frozen
        session.update_workflow(made["id"], document, found["revision"])
        run = session.run_workflow(made["id"], read()["revision"])
        if run["status"] != "success":
            raise RuntimeError(json.dumps(run["nodes"])[:2000])
        for name in ("detail", "totals", "checked"):
            outputs[name] = session._run(made["id"], run["run_id"])["result"].data(name)
        session.publish_datasets(made["id"], run["run_id"], [
            {"node": "detail", "name": "month linked", "linked": True},
            {"node": "totals", "name": "month totals", "linked": False}])
    attempt("workflow", workflow)

session.save()
for dataset in session.manifest["datasets"]:
    frame = session._frames.get(dataset["id"]) or session._frame(dataset)
    df = frame.get_df()
    df = df if isinstance(df, pd.DataFrame) else df.to_pandas()
    df.reset_index(drop=True).to_parquet(os.path.join(out_dir, "expected", dataset["name"] + ".parquet"), index=False)
report["datasets"] = [dataset["name"] for dataset in session.manifest["datasets"]]
for name, df in outputs.items():
    df = df if isinstance(df, pd.DataFrame) else df.to_pandas()
    df.reset_index(drop=True).to_parquet(os.path.join(out_dir, "expected", f"Monthly.{name}.parquet"), index=False)
if hasattr(session, "export_project"):  # 1.0.2: with its data and all the rest
    def bundle():
        """The record of the runs says where the files were in the computer: here, a folder that is of nobody."""
        records = os.path.join(out_dir, "project", ".databroom", "runs")
        for name in os.listdir(records):
            with open(os.path.join(records, name), encoding="utf-8") as f:
                text = f.read()
            with open(os.path.join(records, name), "w", encoding="utf-8") as f:
                f.write(text.replace(json.dumps(out_dir)[1:-1], "/projects"))
        session.export_project(out_dir, "project", include=["data", "snapshot", "runs", "script", "version"])
    attempt("bundle", bundle)
session.close()
shutil.rmtree(os.path.join(out_dir, "project", ".databroom"), ignore_errors=True)  # cache and recovery copies
shutil.rmtree(config, ignore_errors=True)
shutil.rmtree(os.path.join(out_dir, "project", "logs"), ignore_errors=True)
with open(os.path.join(out_dir, "info.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump(report, f, indent=1, ensure_ascii=False)
    f.write("\n")
print(json.dumps(report))
'''


def version_of(tag: str) -> str:
    return tag.rsplit("-v", 1)[-1]


def extract(repo: Path, tag: str, folder: Path) -> None:
    archive = subprocess.run(["git", "archive", "--format=tar", tag], cwd=repo, check=True, capture_output=True).stdout
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(folder, filter="data") if sys.version_info >= (3, 12) else tar.extractall(folder)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--python", required=True, help="python of a throwaway environment with the dependencies")
    parser.add_argument("--tags", nargs="*", default=list(TAGS), help="Databroom GUI tags")
    parser.add_argument("--rev", help="with one tag that does not exist yet: the commit to take that version from")
    parser.add_argument("--core-rev", help="the same, for the version of Core that goes with it")
    parser.add_argument("--core", default=str(ROOT.parent / "databroom_core"), help="the Databroom Core repository")
    parser.add_argument("--force", action="store_true", help="write again the tags that already have fixtures")
    args = parser.parse_args()
    if (args.rev or args.core_rev) and len(args.tags) != 1:
        parser.error("--rev and --core-rev are for a single tag")
    with tempfile.TemporaryDirectory(prefix="databroom-gui-fixtures-") as tmp:
        tmp = Path(tmp)
        (tmp / "writer.py").write_text(WRITER, encoding="utf-8")
        for tag in args.tags:
            out = FIXTURES / version_of(tag)
            if (out / "info.json").exists() and not args.force:  # written in full by an earlier run
                print(f"{tag}: already written ({out.relative_to(ROOT)})")
                continue
            for repo, name, rev in ((Path(args.core), TAGS[tag], args.core_rev), (ROOT, tag, args.rev)):
                extract(repo, rev or name, tmp / name)
                subprocess.run([args.python, "-m", "pip", "install", "-q", "--no-deps", "--force-reinstall",
                                str(tmp / name)], check=True)
            if out.exists():
                shutil.rmtree(out)
            result = subprocess.run([args.python, "-I", str(tmp / "writer.py"), str(out), str(FIXTURES / "data")],
                                    cwd=tmp, capture_output=True, text=True, encoding="utf-8")
            if result.returncode != 0:
                shutil.rmtree(out, ignore_errors=True)
                sys.exit(f"{tag} failed:\n{result.stderr}")
            print(f"{tag}: {result.stdout.strip().splitlines()[-1][:300]}")


if __name__ == "__main__":
    main()
