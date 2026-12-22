"""Write tests/fixtures/projects/<version>/: a project saved by an earlier version of Databroom GUI (each with the Core
it was released with) and the data each of its datasets had. tests/test_old_projects.py opens, runs and saves them
with this version.

Each pair of tags is installed in turn, without dependencies, into a Python environment that already has them, and a
small script runs there with that version: it creates a project, imports tests/fixtures/projects/data/*.csv (copied
into the project, so it can be moved) and applies steps with the features that version has (snapshots of a join from
0.3, a sample from 0.4.1, an engine, a macro step and an own operation from 0.4.2, rows removed in the table and a
described step from 1.0.1), saves it and writes each dataset's data as Parquet.

    python tools/project_fixtures.py --python <throwaway env>/python [--tags databroom-gui-v0.4.3]
                                     [--core ../databroom_core]

Use a throwaway environment: its ``databroom`` and ``databroom_gui`` are replaced by each tag. The fixtures are written
once per tag; a later run only adds tags that are missing, unless --force.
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

session.save()
for dataset in session.manifest["datasets"]:
    frame = session._frames.get(dataset["id"]) or session._frame(dataset)
    df = frame.get_df()
    df = df if isinstance(df, pd.DataFrame) else df.to_pandas()
    df.reset_index(drop=True).to_parquet(os.path.join(out_dir, "expected", dataset["name"] + ".parquet"), index=False)
report["datasets"] = [dataset["name"] for dataset in session.manifest["datasets"]]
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
    parser.add_argument("--core", default=str(ROOT.parent / "databroom_core"), help="the Databroom Core repository")
    parser.add_argument("--force", action="store_true", help="write again the tags that already have fixtures")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="databroom-gui-fixtures-") as tmp:
        tmp = Path(tmp)
        (tmp / "writer.py").write_text(WRITER, encoding="utf-8")
        for tag in args.tags:
            out = FIXTURES / version_of(tag)
            if (out / "info.json").exists() and not args.force:  # written in full by an earlier run
                print(f"{tag}: already written ({out.relative_to(ROOT)})")
                continue
            for repo, name in ((Path(args.core), TAGS[tag]), (ROOT, tag)):
                extract(repo, name, tmp / name)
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
