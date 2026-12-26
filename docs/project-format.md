# Project format

A Databroom GUI project is a folder. Its `project.broom.json` manifest holds references and metadata, never data.
This page describes format 2, the format of GUI 0.3 to 1.x. The JSON Schema
[`src/databroom_gui/projects/project.schema.json`](../src/databroom_gui/projects/project.schema.json) describes the
same thing, and the tests check every project against it.

```text
<project>/
├── project.broom.json          # the manifest
├── datasets/                   # files copied into the project, and Parquet copies of pickles
│   └── published/              #   the data of the datasets linked to a workflow (since GUI 1.0.2)
├── pipelines/                  # Databroom Core pipelines (format v2) saved from the app
│   └── revisions/              #   the versions that were replaced (since GUI 1.0.2)
├── scripts/                    # code saved from the Code module
├── snapshots/                  # frozen states of datasets used by joins and concatenations (Parquet)
├── operations/                 # the project's own operations: functions (.py) and macros (.json)
│   └── revisions/              #   the versions that were replaced (since GUI 1.0.2)
├── workflows/                  # Databroom Core workflows (databroom-workflow), since GUI 1.0.2
└── .databroom/                 # working files, never needed to open the project:
    ├── cache/                  #   regenerable: results of workflows as Parquet, copies of your data (since GUI 1.0.2)
    ├── recovery.json           #   unsaved changes of a session that did not close
    ├── project.broom.json.bak  #   the manifest as it was before the last save
    ├── workflows/              #   the workflow files the last save replaced or removed (.bak)
    └── runs/                   #   what was run of each workflow, without data (since GUI 1.0.2)
```

## Compatibility

- **Versions.** `"version"` changes only when an older GUI could no longer read the project correctly. Adding keys
  does not change it: the keys of 0.4.x (`engine`, `sample`, `converted_from`, `operations`) were added to version 2.
- **Unknown keys are kept.** The app keeps the keys it does not know, at any level, when it saves. A project that a
  later 1.x version saved with new keys opens in 1.0 and keeps those keys.
- **An incompatible change** raises the version and comes with a migration, applied when the project is opened.
  The file is written in the new version on the next save. Version 1 (GUI 0.1 and 0.2) is migrated this way: same
  layout, without snapshots.
- **A newer version is refused.** An app that finds a version it does not know refuses to open the project
  (`unsupported_version`) and does not change it.
- **Workflows and bundles.** The same holds for them since 1.0.2: every 1.x opens the workflows and the `.broomflow` files
  of every earlier version, of a workflow or of a project (Core's `docs/compatibility.md`). A later version may refuse a
  bundle that turns out to be unsafe.
- **Tested.** `tests/test_old_projects.py` opens a project saved by every release since 0.1.0, each with the Core it
  came out with. The projects are in `tests/fixtures/projects/`, written by `tools/project_fixtures.py`. Each one is
  checked against the schema, run, saved and opened again, and must give the data it gave in its own version, its
  workflows too. The bundles that each version wrote are imported and must give the same.

## Saving

- `project.broom.json` changes only on **Save**. Every write goes to a temporary file in the same folder, which then
  takes the place of the old one. A save that stops halfway leaves the previous file whole.
- The manifest that a save replaces is kept as `.databroom/project.broom.json.bak`, only the last one. To go back one
  save, copy it over `project.broom.json` with the project closed.
- The same applies to files copied into the project, snapshots, pipelines, scripts, operations and exported data. An
  export that fails leaves the file that was already there as it was.
- Unsaved changes are written to `.databroom/recovery.json` after every change (see *Projects* in
  [reference.md](reference.md)).

## The manifest

```json
{
  "format": "databroom-project",
  "version": 2,
  "id": "3f137046-d61c-464c-8803-54b7d52c83e3",
  "name": "Sales",
  "created_at": "2026-12-21T19:37:32Z",
  "updated_at": "2026-12-21T19:40:02Z",
  "written_by": {"databroom_gui": "1.0.0", "databroom": "1.0.0"},
  "settings": {"engine": "polars"},
  "sources": {},
  "datasets": [],
  "pipelines": [],
  "scripts": [],
  "snapshots": [],
  "operations": [],
  "workflows": [],
  "ui": {"active_dataset": null, "active_module": "data-cleaning"}
}
```

| Key | Content |
|---|---|
| `format`, `version` | always `databroom-project`; `1` or `2` |
| `id`, `name` | a UUID; the project's name, not empty |
| `created_at`, `updated_at` | UTC times, ISO 8601 |
| `written_by` | the versions of Databroom GUI and Databroom Core of the last save |
| `settings.engine` | the project's engine: `auto`, `pandas` or `polars`; without it (new projects since 1.0.2) the project sets none: its files open with `auto` and its workflows use the engine of the app's settings |
| `settings.parameters` | the project's parameters (1.0.2, optional): `[{"id": "min_balance", "type": "float", "default": 100}]`, with the fields of those of a workflow (Core's `docs/workflows.md`, *Parameters*). A workflow uses those that it declares without a value of its own |
| `ui` | `active_dataset` (an id or `null`), `active_module`, `active_view`: where the app was |

Times are text, such as `"2026-12-21T19:37:32Z"`. Every list item has an `id` made of a prefix and 12 hexadecimal
characters (`ds_`, `st_`, `pl_`, `sc_`, `sn_`, `op_`, `wf_`).

### Sources

`sources` maps a source alias to the file a dataset reads:

```json
"sources": {
  "sales": {"path": "C:/data/sales.csv", "storage": "linked", "file_type": "csv",
            "read_options": {"sep": ";", "encoding": "latin-1"}},
  "frame": {"path": "datasets/frame.parquet", "storage": "copied", "file_type": "parquet", "read_options": {},
            "converted_from": "C:/data/frame.pkl"}
}
```

- `path`: with `storage: "linked"` (the default), the absolute path of the user's file. With `storage: "copied"`, a path
  relative to the project, so the folder can be moved.
- `file_type`: the Core file type (`csv`, `excel`, `json`, `parquet`...). `read_options`: `sep`, `encoding` (`utf-8`,
  `latin-1` or `cp1252`) and `sheet_name`. Empty means Core's defaults.
- `converted_from` (0.4.2): the pickle file that this Parquet copy was made from. Pickles are never read again.
- `published` (1.0.2, optional): the workflow this file is a result of. The dataset is linked to it:

  ```json
  "clean": {"path": "datasets/published/clean_1a2b3c4d5e6f.parquet", "storage": "copied", "file_type": "parquet",
            "read_options": {}, "sha256": "1a2b3c4d5e6f…",
            "published": {"workflow": "wf_3f2a9c1b7d40", "node": "n_8d1c", "fingerprint": "…", "run_id": "run_…",
                          "revision": "…", "published_at": "2026-12-23T10:01:00Z"}}
  ```

  `workflow` and `node` are ids, and may name something that is not in the project any more. `fingerprint` is Core's
  fingerprint of what the node gave (see *Publishing* in Core's `docs/workflows.md`): with another one now, the dataset is
  outdated. `parameters`, when there, are the values that were only for that run: the dataset is always updated with them.
  Without `published`, it is a dataset like any other. Earlier versions read the file and ignore the key.
- `sha256` (1.0.2, with `published`): the file is checked with it, never changes, and is deleted when the project is closed
  and nothing of the saved project names it, nor the version before the last save.

### Datasets and steps

```json
"datasets": [{
  "id": "ds_d1b739e185b6", "name": "sales", "source": "sales", "created_at": "2026-12-21T19:37:32Z",
  "engine": "polars",
  "sample": {"rows": 100000, "take": "random", "seed": 7},
  "steps": [
    {"id": "st_3d06bc38f07c", "enabled": true, "function": "filter_rows", "args": [], "kwargs": {"where": "amount > 0"}},
    {"id": "st_9a1f0c2b4e55", "enabled": true, "function": "edit_cells", "args": [], "source": "grid",
     "kwargs": {"edits": [{"row": 0, "column": "city", "old": "bogota", "new": "Bogotá"}]}},
    {"id": "st_5c7e21a80f13", "enabled": true, "function": "remove_rows", "args": [], "source": "grid",
     "kwargs": {"rows": [3, [10, 19]]}, "comment": "**Test records**, confirmed by sales.", "rows_state": "9b1c…"}
  ]
}]
```

- `source`: a key of `sources`.
- `steps`: the dataset's linear history. Each step is a Databroom Core pipeline v2 step (`function`, `args`,
  `kwargs`; Core's operation ids and parameters never change in 1.x) plus `id` and `enabled`. `"source": "grid"`
  marks an `edit_cells` or `remove_rows` step made in the table. The steps that use an own operation or a macro carry its whole
  definition (`custom_function`, `macro`).
- `comment` (1.0.1, optional, in a step): what the user wrote about it, in Markdown. It is part of Core's pipeline
  format too, and never empty.
- `rows_state` (1.0.1, optional, in a `remove_rows` step made in the table): a fingerprint of the source file and of the
  enabled steps before it (with their snapshots) when its rows were chosen. When it is no longer the same the app asks to check the rows; the
  step runs all the same. Without it nothing is asked.
- `engine` (0.4.2, optional): `auto`, `pandas` or `polars`. Without it, the dataset uses the project's.
- `sample` (0.4.1, optional): the dataset works on some rows of its source: `rows` (1 or more), `take` (`first`,
  `last` or `random`) and, for random rows, `seed`. `null` or no key means every row. Exports and code always use
  every row.

### Pipelines, scripts and operations

```json
"pipelines": [{"id": "pl_…", "name": "clean", "path": "pipelines/clean.json", "steps": 6, "updated_at": "…"}],
"scripts": [{"id": "sc_…", "name": "clean", "path": "scripts/clean.py", "dataset": "ds_…"}],
"operations": [{"id": "op_…", "name": "add_tax", "kind": "function", "path": "operations/add_tax.py", "updated_at": "…"}]
```

The paths are relative to the project. A script's `dataset` is the dataset it was written for, or `null`. An
operation's `kind` (0.4.2) is `function` (Python, `.py`) or `macro` (`.json`). Pipelines and scripts saved to other
folders are not listed.

**Earlier versions (1.0.2).** When the app replaces a pipeline or an operation, or takes an operation out of the
project, the version it had is kept in `pipelines/revisions/<id>/` or `operations/revisions/<id>/`, as
`<when it was saved>-<first 16 characters of its version>.json` (`.py` for a function). The data a pipeline carries goes
to `pipelines/revisions/data/`, each file named by its SHA-256. They are ordinary pipeline and operation files, and
nothing deletes them: the workflows can go back to them. Without these folders everything else works the same.

### Workflows

```json
"workflows": [{"id": "wf_3f2a9c1b7d40", "name": "Monthly", "path": "workflows/wf_3f2a9c1b7d40.json", "updated_at": "…"}]
```

Each file is a Databroom Core workflow (`databroom-workflow`, its own `version`; see *Workflows* in Core's
documentation): definition, execution preferences and presentation, never data. `path` is always a `.json` file in
`workflows/`; a manifest that points anywhere else is refused. Added in GUI 1.0.2 to format 2: earlier versions keep the
key and the files without using them.

A change of a workflow lives in the recovery copy until **Save**, which writes the changed files and keeps the ones it
replaces or removes in `.databroom/workflows/`. A file that cannot be read (a newer workflow format, a damaged or
missing file) is listed with its problem; it is never rewritten or deleted.

A node made from a pipeline or an operation of the project names it by its `id` (`component` in the node; see
*Components* in Core's `docs/workflows.md`). A node that is always at the latest version has no steps or code in the
file: they are those of the pipeline or the operation. GUI 1.0.1 keeps these files without using them.

The inside of a loop (`for_each`) is in its node (`config.body`); how it is drawn, as `presentation` of a workflow, is in
`presentation.inside`, by the id of the loop.

`workflows/snapshots/` keeps the data of the workflows: the tables of the nodes that are frozen (`snapshot` in the node,
see *Snapshots* in Core's `docs/workflows.md`) and the datasets that subpipelines carry. Each file is named by its
SHA-256 and is never changed: another snapshot is another file. When the project is closed, those that no saved workflow
names, nor the version of it before the last save, are deleted; any other file there is left alone.

`.databroom/runs/<workflow id>.json` (`{"format": "databroom-runs", "version": 1, "runs": […]}`) is the record of the
last 100 complete runs of a workflow: when, what ran, how each node went, and the paths of the files read and written. It
is written when a run ends, it holds no data of the tables, and the project works the same without it. Saving a project
without a workflow deletes its record.

### Snapshots

A join or concatenation with another dataset of the project uses a snapshot of that dataset's state. The snapshot is
a Parquet file in `snapshots/`, and the step refers to it by its alias:

```json
"snapshots": [{
  "id": "sn_…", "alias": "clients", "name": "clients", "path": "snapshots/clients_1a2b3c.parquet",
  "sha256": "…64 hexadecimal characters…", "rows": 120, "columns": 4,
  "schema": [{"name": "customer_id", "dtype": "Int64"}],
  "origin": {"dataset": "ds_…", "name": "clients", "state": "…"},
  "created_at": "…", "updated_at": "…"
}]
```

`alias` is a Core dataset alias (a letter or `_`, then letters, digits or `_`), and it is unique. `sha256` is checked
before the file is used. `origin.state` is a fingerprint of the origin dataset (source file and steps) when the
snapshot was taken, used to tell when the snapshot is outdated.

## Bundles

A project exported to one file (`.broomflow`, since GUI 1.0.2) is a ZIP with `manifest.json`, the manifest of the bundle
(`"kind": "project"`; see *Bundles* in Core's `docs/workflows.md`), and a project folder that names nothing out of it:

```text
manifest.json                   # the files, their SHA-256, and what the project needs and is not here
project.broom.json              # every source is "copied"
datasets/  snapshots/           # the files with data, if they were asked for
pipelines/  operations/         # with their revisions/, if they were asked for
scripts/                        # if they were asked for
workflows/                      # their data in snapshots/ and data/
runs/<workflow id>.json         # the record of the runs, if it was asked for
```

- `project.broom.json` is the one of the project as it was, saved or not, with the keys of this page only. A parameter
  that was not chosen has no `default`. `converted_from` has only the name of the file.
- A file with data that did not come is still named, where it would be, and `requires` of `manifest.json` lists it.
- When it is imported the project gets another `id`, the name of its new folder and the usual files: `runs/` becomes
  `.databroom/runs/`. A file chosen in the place of a missing one is `linked` where it is.
- A bundle that has a file the project does not name, or that names one out of its place, is refused.
