# Databroom GUI reference

How every feature behaves, with its limits and edge cases. For an introduction, read the [README](../README.md); for the
HTTP API between the frontend and the backend, [api.md](api.md). Names such as `step_failing` are the error codes of that
API.

## Projects

A project is a folder with a `project.broom.json` manifest (format `databroom-project`, version 2; version 1 up to GUI 0.2).
The full format, its JSON Schema and what 1.x keeps compatible: [project-format.md](project-format.md).

```text
<project>/
├── project.broom.json
├── datasets/  pipelines/  scripts/  snapshots/  operations/  workflows/
└── .databroom/                # working files: cache/ (regenerable), logs/, recovery.json (unsaved changes)
```

- The manifest holds references and metadata, never data: `sources` (path, `storage`: `linked` by default or
  `copied` into `datasets/` with a project-relative path, file type, read options), `datasets` (each with a linear list of
  `steps` `{id, enabled, function, args, kwargs}`, validated with Core's pipeline v2 step format), `pipelines`
  (Core pipeline v2 files), `scripts`, `snapshots`, `operations` (the user's own, see *Own operations*), `settings`,
  `ui`. Unknown keys are preserved.
- **Format v2** adds snapshot entries `{id, alias, name, path, sha256, rows, columns, schema, origin:
  {dataset, name, state}, created_at, updated_at}` (see *Combine and snapshots*) and `"source": "grid"` on
  `edit_cells` steps made in the table. A version 1 manifest is migrated when it is opened (nothing else
  changes) and written as version 2 on the next save; GUI 0.2 refuses a version 2 project
  (`unsupported_version`).
- Writes are atomic (temporary file + replace), exports and copies into the project too. Each save keeps the
  manifest it replaces as `.databroom/project.broom.json.bak`. `project.broom.json` only changes on **Save** (Ctrl+S);
  switching or closing a project with unsaved changes asks first (the API answers 409 `unsaved_changes`
  unless `discard` is sent).
- **Recovery copy (0.4.2):** after every change the manifest with the unsaved changes is written to
  `.databroom/recovery.json`, apart from the project file. Saving or discarding deletes it, so one that is still
  there belongs to a session that did not close: the app or the computer stopped, or the server was stopped with
  unsaved changes.
  - **Home → Unsaved changes** lists those of the recent projects and of quick sessions, with the time of the last
    copy. **Recover** opens the project with its changes, still unsaved; **Discard** deletes them after confirming.
    Opening such a project in any other way asks the same (409 `recovery_pending`). Nothing is recovered without
    asking.
  - **Undo and redo** survive (0.4.3): the copy keeps the last 50 changes of each dataset that can be undone and
    redone (steps and read options), and they are checked against the operations before they are restored. The copy
    holds references and steps, never data, so linked files must still be where they were.
  - When the project was saved somewhere else after the copy was made, both places say so before recovering. A
    damaged copy can only be discarded.
  - A project open in two windows: the second one keeps no copy and does not touch the first one's, until the first
    one closes the project. The top bar says *no recovery copy* then, and also when the copy cannot be written (full
    disk, read-only folder); the work goes on in both cases.
  - **The editor's unsaved text** (0.4.3): what is typed in the tabs of the Code module and not saved yet (scripts,
    own operations, generated code edited by hand) goes to the copy about a second after typing stops, also when
    the project itself has nothing unsaved, and opens again in its tabs when the project is recovered. Recovering
    does not mark the project as changed when only the editor had unsaved text. Up to 5 million characters (413
    `editor_too_large`). The browser still asks before closing the tab while there is some.
  - **Another project:** the script tabs and the generated code edited by hand belong to the project and close
    when another one opens; when a script has unsaved text, the unsaved-changes dialog names it first (*Cancel*
    lets you save it). Tabs of own operations of the personal library stay open.
- A **quick session** uses the same model in a folder of this computer (`%LOCALAPPDATA%\databroom\sessions`,
  `~/Library/Application Support/databroom/sessions`, `~/.local/state/databroom/sessions`) and becomes a project
  with **Save as project**. It is deleted when it is closed; one with unsaved changes when the app stops is kept, with
  the files copied into it, until it is recovered or discarded.
- **Continuing:** the active dataset, the module and the view of Data Cleaning (*Data*, *Profile*, *Schema*) are
  remembered as the user moves, without saving (`ui` in `recent.json`), and a project opens there. With nothing
  open, Home offers the last project with **Continue**.
- **Workflows (1.0.2, API):** the graphs of the project, one Core `databroom-workflow` file each.
  `GET/POST /api/workflows`, `GET/PUT/DELETE /api/workflows/{id}`; to send and receive them, see
  [Bundles](#bundles). A `PUT` sends the `revision` the change was made on (409 `revision_conflict` when
  it is not the current one) and Core checks the document (422 `workflow_<code>`). Like steps, changes are unsaved
  until the project is saved and are part of the recovery copy. Nothing in a workflow is run by these requests.
- **Workflow undo (1.0.2):** `POST /api/workflows/{id}/undo` and `/redo` `{revision}`. Each `PUT` that changes more than
  the viewport can be undone (100 kept per workflow, the last 50 in the recovery copy), while the project is open.
  Undoing leaves the viewport where it is. Each workflow comes with `history`: `undo`, `redo` (how many) and
  `undo_changes_results`, `redo_changes_results` (whether the next one changes what is computed, or only the drawing).
- **Workflow graphs:** `GET /api/workflow-catalog` gives the node kinds and port types, and for each operation the
  names of the `params` its node is configured with (their types and texts stay in `/api/operations`). Each workflow comes with `graph`: `issues` (`workflow_<code>`, `node_id`,
  `edge_id`), the `ports` of its nodes and `untrusted`, the users' code it carries that this computer has not confirmed
  (`node_id`, `name`, `source`, `sha256`; confirm it with `POST /api/custom/trust`); `POST /api/workflows/check` gives the same for a document that is not saved.
  A graph with problems is saved as it is: Core decides what can run.
- **Subpipelines:** `POST /api/workflows/subpipelines` `{pipeline}` (one saved in the project) or `{dataset}` (its
  enabled steps) gives what a `subpipeline` node is configured with, `{label, pipeline, component, warnings}`. A saved
  pipeline comes with its `component`, pinned at the version it has (see *Components*); the steps of a dataset are a
  copy with nothing to follow (`null`). Later changes of the original reach neither. The snapshots its steps read are copied to `workflows/snapshots/`, named by
  their SHA-256, and stay there if the node is removed or undone. A `warnings` entry (`edit_cells`, `remove_rows`, with
  `count`) says that some steps only make sense on the same rows. `POST /api/workflows/collapse` `{document, nodes,
  label}` gives `document` with a chain of nodes as one subpipeline (`node_id`), or 422 `workflow_not_linear` /
  `workflow_conflicting_datasets`; it saves nothing.
- **Components (1.0.2):** a node made from a saved pipeline, a function or a macro says so in `component`
  `{id, mode, digest, name}`. `pinned`: it carries the version `digest` and stays at it. `live`: it runs the version the
  project has now, and `digest` is the last one that was reviewed; the file of the workflow does not keep its content,
  and the answers say it in `config`. Without the key it is an independent copy. A version is what the node would run (the
  steps with the data they carry, the code or the macro), so saving the same again is not another one. When a pipeline
  or an operation is replaced, or taken out of the project, from the app, its earlier version is kept
  (`pipelines/revisions/`, `operations/revisions/`); what other programs write is only seen as it is now.
  - `POST /api/workflows/operations` `{name, type, scope}` gives what a `custom` node has, `{label, config, component,
    state}`: one of the library is copied to the project first, and `state` is then the project.
  - `graph.components` of a workflow says of each node `{name, status, digest, saved_at}`: `current`, `changed` (there is
    another version or, in a live one, it changed since it was reviewed), `missing` or `unreadable`.
  - `GET /api/workflows/components/{id}` lists its versions, and `POST /api/workflows/component` `{document, node, mode,
    digest?}` says what the node would have at one of them, or followed another way (`pinned`, `live`, `embedded`):
    `config`, `component`, `changes`, the fields whose value is `dropped`, and its `issues`. It saves nothing: the
    interface puts it in the workflow with a `PUT`, as one change to undo. Connections are never removed.
  - A run keeps, for each node, the version it used (`component`), also in the record of the complete runs. Saving
    another version makes old the results of the live nodes, and only those. A live node whose component is not there
    fails with `workflow_unresolved_component`; its name is never looked for anywhere else.
  - An exported workflow follows nothing of the project, unless it is asked for (`follow`): its live nodes are pinned at
    the version they have (`pinned` in the answer, their names).
- **Parameters of a workflow:** what they are, how a node takes a value (`bindings`) and what a `value` node gives is in
  Core's `docs/workflows.md`, *Parameters*. A run uses the value it was given, then the one the workflow has written, the
  project's and this computer's, in that order; only those that the workflow declares, and never converted to another
  type. The project's are in `settings.parameters` of its manifest (`PATCH /api/project` `{parameters: [...]}`, all of
  them), and the computer's in `parameters.json` of the configuration folder (`GET` / `PUT /api/settings/parameters`).
  One written wrong in those files is as if it was not there.
  - `graph.parameters` of a workflow says what each one is worth now, `{id, type, value, level, code, message}` (`level`:
    `workflow`, `project`, `global` or null; `code`: why it cannot be used), and `graph.bindings` what each node can take:
    `params` (`{name, types}`) and the `names` of its expressions.
  - `POST /api/workflows/{id}/run` takes `parameters: {id: value}`, only for that run and for what looks at it, which
    keeps them. A run says in `parameters` what each one was worth and its `level` (`run` also), and each node, the
    `values` it was given and the `value` it took. With other values it is not `stale` for that: it is when it would give
    something else with the same ones. A snapshot is never taken from it. A linked dataset made from it keeps them
    (`published.parameters`), and is updated with them.
  - When a node of the run needs a parameter without a value nothing runs (`workflow_missing_parameter`).
  - An exported workflow has as its own the values that came from the project or the computer (`inherited` in the answer:
    their ids), or only those of `parameters`. The dialog ticks those of the project and not those of the computer.
- **Code in a workflow:** importing, drawing or checking a workflow never runs the functions it carries. Running it
  does, only when this computer has confirmed that exact code: otherwise the node fails with `untrusted_code`, also when
  an earlier run left results. What a function returns is not kept to be used again.
- **What reaches a node:** `GET /api/workflows/{id}/nodes/{node}/inputs` gives, for each connection into the node,
  `{port, node, columns, engine}`, for its forms, and the `engine` the node works in. What is before it is run on the
  first 1,000 rows and nothing is kept as a run; `columns` and `engine` are null when that cannot run, and `problem`
  (`code`, `message`, `node_id`) says why.
- **Engine of a workflow:** each node works in the engine set closest to it: its own (`config.engine`), the one of the
  dataset it reads, the workflow's (`execution.engine`), the project's (`settings.engine`, `PATCH /api/project`
  `{engine}`) and the general one of Settings, which the interface sends as `engine` with a run and with what reaches a
  node. `inherit`, or nothing, means the next one. The rules, and what *Automatic* does with inputs in different
  engines, are Core's (its `docs/workflows.md`, *Engines*). `engines` in a workflow says the engine set for each node
  and its `level` (`node`, `dataset`, `workflow`, `project`, `general`); each node of a run, the `engine` it worked in
  and its `conversions`. In the interface, the **Engine** button of the toolbar sets the workflow's and the project's,
  and the selection panel each node's, with a notice when an input is converted. Changing the project's engine reads its
  datasets again, except those with an engine of their own. A run is `stale` when any of these engines changed inside
  the project.
- **Workflow runs:** `POST /api/workflows/{id}/run` `{revision, scope, targets, mode, sample_rows, engine, automatic}` (a task
  with `X-Databroom-Task: 1`; cancel it as any task). A new run cancels the one of the same workflow and mode that is
  still going. `automatic: true` says that nobody asked for it: it is refused (409 `automatic_limit`, with `bytes` and
  `limit`) when a full run would read more than 200 MB of files, or a preview more than 50 MB of the types that are read
  whole (Excel, JSON, pickle). A source naming a dataset of the project (id or name) reads its source
  file with its current history (`config.state: "original"`: without it), on every row in `full` and on the first
  `sample_rows` in `preview`. `GET .../runs` gives the last full run and the last preview,
  each with what it was asked with, `started_at`, `seconds` and `stale`. Each node of a run says its own `stale` (it, or
  something it depends on, changed since: its configuration or engine, a dataset, a file), `sample` (made from only the
  first rows) and `approximate` (and a step on the way looks at other rows, so the full result can differ).
  `GET .../progress` gives, while there is a run, `full` and `preview` with the status of each node. `GET
  .../runs/{run_id}/rows?node=&offset=&limit=` gives the rows of a node, `GET .../runs/{run_id}/profile?node=&top=` its
  schema and statistics, and `POST .../runs/{run_id}/publish` `{targets: {output: {folder, name, format}}, overwrite}`
  writes current outputs of a successful full run, or with `allow_partial: true` those a `partial` one did finish (409
  `run_partial` without it) (an old one of another branch does not stop them), never over a source, snapshot, workflow or manifest of the project.
  What the outputs, the nodes asked for and the ends of the branches gave stays until the project is closed or the next
  run; the rest, while the cache has it (*Memory and cache*): each node says where it is now in `kept` (`result`,
  `memory`, `disk` or `null`) and, when it was not computed, where it came from in `cached_in`. The rows or the profile
  of one that is not kept answer 409 `workflow_not_kept`: run it again. An exported workflow carries, in each of those sources,
  `config.definition` (file, history and the files the history reads, with their paths on this computer), so
  `databroom workflow run` gives the same data without the project.
- **Decisions:** what `if`, `switch`, `select` and `assert` do, and what a skipped branch is, is in Core's
  `docs/workflows.md`, *Choosing a branch* and *Assert*. The interface calls each one by its name and says how it chooses.
  - A node of a run has `decision` `{port, also}` (the output that was chosen, and the cases that were met too),
    `branches` `{used, missing}` (`select`, and a `concat` that allows skipped branches), `checks` (what each rule gave)
    and `warnings` (`decided_on_sample`, `check_warning`, and `checks_failed` in a preview that a full run would stop).
    One that did not run is `skipped`, with the decision that left it out in `omitted_by` `{node, port}`; in a preview it
    has its rows and also `omitted_by`. The run lists in `skipped_outputs` the results nobody computed: `publish` and
    `datasets` never write them, and answer 409 `branch_not_chosen` (`details` `{node_id, decision}`) when they are asked
    for by name. A file or a dataset that was there stays as it is.
  - `GET /api/workflows/{id}/runs/{run_id}/failing-rows?node=&check=&columns=&offset=&limit=` gives the rows that do not
    meet a rule, as `rows` does. The rows of a node that failed for its rules are kept for this, and go nowhere else.
  - `graph.notices` says what may be a mistake without being one: `workflow_choices_without_case` (`details.values`: the
    choices of a parameter that no case has).
  - The rules of an `assert` and those of a `validate` are edited with the same form, or as JSON in its *Advanced*
    section. Nothing is kept until it is right.
- **Loops:** what a `for_each` goes over, what it gives, its collections and `show` are in Core's `docs/workflows.md`,
  *Repeating part of a workflow* and *Showing something*. The interface opens the inside of a loop in its own canvas (a
  double click, or **Open** in its box), with the way back above it. A loop, a dataset or a snapshot cannot be added,
  pasted or dragged in there: they are in the menus, and choosing them says why. The tables it needs besides its own are
  its *fixed tables*.
  - `graph.inside` of a workflow has, for each loop, what `graph` says of a workflow (`ports`, `bindings`, `engines`,
    `issues`…) for the nodes in it. A problem in there is also one of the loop, with the node as `inside` (or the
    connection as `inside_edge`).
  - A node of a run that is a loop has `rounds` `{total, values, ran, left_out}` and `outputs`, by port: `{name, type,
    rows, columns, value}` (`value`: what a collection gathered). `rows` and `profile`
    take `port`, which of its tables (the first one without it), and `round`, only what the round of that number gave.
    `GET .../progress` says in `rounds` how many are done, `{loop: {done, total}}`.
  - A preview runs one round of each loop: the first one, or the one in `rounds` `{loop: value}` of
    `POST /api/workflows/{id}/run`. The value of a round that is not there any more is the first one, with the warning
    `round_not_found`.
  - `loop` in that request runs one round to see its inside, with its `mode`; `targets` are then nodes in there, and
    `scope` is not used. That run is kept apart from the others, with `loop` `{node, number, value, total, values}`, and
    it is only to look at: it is not in the record, and `publish` and `datasets` refuse it. `GET
    .../nodes/{node}/inputs?loop=` says what reaches a node inside, in the first round or in that of `rounds` (JSON). What changes the component of a node or
    makes a subpipeline of several takes `loop` too, when they are in one.
  - A round that fails says which node and why (`ran[].node`, `message`, and `checks` when it was an `assert`). When the
    loop goes on with the others the run is `partial`.
- **When a node fails:** what Core does is in its `docs/workflows.md`, *When a node fails* (`execution.error_policy` and
  `on_error` of a node). A node of a run lists its `failures` and the `fallback` used, and its progress is `retrying` while it
  waits. A dataset whose file is not there refuses the run (409 `source_missing`), unless the workflow says what to do
  then: its node fails, with that code. A source that was tried again is current when the file it read is still the one
  there.
- **Code:** `POST /api/workflows/{id}/code` gives Core's script of a workflow (`databroom.workflow.workflow_code`; what it
  does and does not do is in its `docs/workflows.md`, *The code of a workflow*). It is always asked for with
  `strict=False`: the nodes that the language cannot write come in `problems`, and the script stops there. In every
  language but Databroom's own the data of each node is looked at, so it is a task, needs the functions of the user to be
  trusted and, when nobody asked for it (`automatic`), is refused if it would read more than a run that starts by itself
  does (409 `automatic_limit`). Nodes without a label are called as their dataset, their operation or what they are.
  Nothing of it is kept in the project. The order is `export_preferences` of the workflow, which changes like the rest of
  it; `POST /api/workflows/order` says what an order gives without saving it.
- **Memory and cache:** what is kept, what goes first and what never goes to disk is in Core's `docs/workflows.md`,
  *Cache* and *Limits*. The general limits are of the computer (`GET` / `PUT /api/settings/resources`, `resources.json` in the
  configuration folder: 512 MB of memory, 2 GB of disk for each project and 2 nodes at once); a workflow can set its
  own (`execution.limits`) and say where its results are kept (`execution.cache_policy`, and `cache` in a node). The files
  are in `.databroom/cache/workflows/`, sealed with a key of this computer (`cache.key` in the configuration folder):
  those that came with somebody else's project are not read. *Save as* does not copy them. `GET /api/workflow-cache` says
  what they take and `DELETE` removes them; snapshots and the last results are not touched. A node with functions of the
  user never runs at the same time as another one with them.
- **Frozen nodes:** what a node with a `snapshot` does, and when it is outdated, is in Core's `docs/workflows.md`,
  *Snapshots*. `POST /api/workflows/{id}/nodes/{node}/snapshot` `{revision, engine}` (a task) keeps every row of what the
  node gives now and answers `{snapshot}`, which the interface puts in the node with a `PUT`, so it is undone like any
  other change. The last complete run is used while it is current; otherwise the node and what it needs are run, in the
  place of no other run (the snapshot the node has is not used). What came from a fallback is refused. `GET
  /api/workflows/{id}/snapshots` says of each frozen node whether it is `outdated` (`null`: that cannot be told) and
  whether its file is `missing`. `POST /api/workflows/snapshots` `{snapshot}` (one of the project) gives the `source` and
  the `snapshot` of a source node with a copy of that data: updating or removing the project's one does not reach it.
  The files are in `workflows/snapshots/`, named by their SHA-256 and checked with it each time. They go when the project
  is closed and no saved workflow, nor the version before it, names them. A workflow exported as `.json` takes them along,
  in `<name>_snapshots/`; in a bundle they go when they are asked for.
- **Datasets made from a workflow:** `POST /api/workflows/{id}/runs/{run_id}/datasets` `{datasets: [{node, name, linked}],
  allow_partial}` (a task) makes datasets from what nodes of a complete, current run gave, all or none (Core
  `publish_table`). An independent one is a Parquet file copied to `datasets/`. A linked one is in `datasets/published/`,
  and its source says in `published` which workflow and node made it and the fingerprint of what they gave. `GET
  /api/dataset-links` says how each one stands: `outdated` when that fingerprint is another one now (its own steps have
  nothing to do with it; `null`: it cannot be told), `missing` (its `workflow` or `node` is gone), `before` (the outdated
  datasets it is made from, which are updated first) and `cycle`. Nothing is updated by itself: `POST
  /api/datasets/{id}/refresh` (a task) uses the last complete run while it is current, or else runs the node and what it
  needs in the place of no other run, and then runs the steps of the dataset on the new table, as reading its source again
  does: a step that no longer fits is kept and marked. It can be undone. With the same data only the link is renewed.
  `DELETE /api/datasets/{id}/link` makes it independent, and can be undone too. What came from a fallback cannot be linked
  (`not_linkable`).
- **No dataset is made from itself:** a linked dataset depends on those its node reads, also through other workflows. When
  it comes back to itself the graph has the problem `project_cycle`, in the node that makes it, and nothing that includes
  that node is run, published or updated. A frozen source depends on nothing, so freezing one, or unlinking the dataset,
  solves it.
- **The files of the linked datasets** are named by their SHA-256 and never change: updating one writes another. When the
  project is closed, those of `datasets/published/` that nothing of the saved project names, nor the version before it, are
  deleted; any other file there is left alone.
- **Which state a source gives:** the last one of its dataset (no `config.state`), the file without the steps
  (`"original"`) or the one after a step (`{"step": "<step id>"}`): what comes after that step does not count, and what
  comes before it does. A run whose step is no longer in the dataset is refused (409 `state_missing`, with `node_id`).
- **Record of the runs:** `GET /api/workflows/{id}/history` gives the last 100 complete runs, the newest first, also the
  failed and cancelled ones and those of other sessions: what ran and when (`automatic`: by itself), each node, the files
  read (`sources`: path, size, date) and written (`artifacts`). `DELETE` forgets them. It is not part of the workflow or
  of its undo, and is written when a run ends, not when the project is saved
  ([where](project-format.md#workflows)).
- Recent projects live in the user config dir (`%APPDATA%\databroom\recent.json`, `~/Library/Application
  Support/databroom`, `~/.config/databroom`), never inside a project.

## Bundles

A bundle (`.broomflow`, 1.0.2) is one file with a workflow or with a whole project. It is a ZIP with a manifest and the
SHA-256 of each file; Core writes it, reads it and says what is refused (Core's `docs/workflows.md`, *Bundles*). The
requests are in [api.md](api.md), and what is inside one of a project in [project-format.md](project-format.md#bundles).

- **What goes is chosen.** Without choosing anything, the interface leaves out what has data or says something of this
  computer: the files of the sources, those of the snapshots, the record of the runs and the older versions. Each one says
  how many files it is, what they take and which of them cannot go (they are not there, or are pickles, which never go).
  What the bundle needs and does not have is said when it is written, and in the bundle (`requires`).
- **What never goes:** the results kept for speed, the recovery copy, the unsaved text of scripts (the dialog names
  them), the values of the computer's parameters in a project, the trust given to code, and any file of the folder that
  the project does not list. The paths of the sources are not written either, except in the record of the runs and in
  what your scripts, operations and notes say.
- **A workflow** is exported alone (`.json`: it runs with `databroom workflow run` on this computer, because it has the
  paths of the sources) or as a bundle. Its live nodes are pinned at the version they have, or stay live (`follow`), and then
  who opens it needs the same pipeline or operation: Core knows it by its `id`, never by its name.
- **Importing a workflow** has two steps: the file, and what it brings (`POST /api/workflows/inspect`, which writes and
  runs nothing). Each source reads the file that came, the dataset of the project with the same name (the first choice
  when its file did not come), another dataset, another file, or is left for later. Choosing a file also looks in its
  folder for the others that are missing, by name. A source without a dataset has the file it reads in its panel, where
  it can be changed. The data that comes is kept in `workflows/snapshots/`, by its SHA-256, and goes with the workflow.
- **A project** is exported as it is now, also what is not saved, from its card on the start page. What cannot be read (a
  damaged pipeline, for example) does not go, and it is said.
- **Importing a project** makes a new one, with an `id` of its own, in a new or empty folder; it is never mixed with
  another. The files that are missing can be chosen before, or later in each dataset. A script called like a module of
  Python (`pandas.py`) is not imported: Python would use it in the place of that module when another script runs.
- **What comes is not trusted.** Before anything is written, every file has to be one that the workflow or the project
  names, in its place; a path that goes out of the folder, a file nobody names, one that is not the one listed and one
  that would unpack to far more than it says refuse the whole bundle (`workflow_unsafe_bundle`,
  `workflow_invalid_bundle`). If it fails halfway nothing is left. Its code runs only after being reviewed, like that of
  any project received; the packages it was used with are listed beside those of this computer, and none is installed.
- **The record of the runs** that comes is shown as from another project (`imported`): it is what the bundle says, and
  its results cannot be opened.

## Datasets

- **Import** (in-app file browser): CSV, TXT, TSV, Excel, JSON, Parquet and, with the user's permission, pickle. The
  file is read by Core first; only then is it linked, or copied into `datasets/` when asked. Two steps: choose the file, then set how it is read while a
  preview shows its first 50 rows (Core `Broom.from_file` with `nrows`; a JSON array is read whole; nothing is
  added). Options for delimited text: separator (default from the extension: `.csv` comma, `.tsv` tab, `.txt`
  detected; comma, semicolon, tab, pipe or any other single symbol, `\t` for tab; when none is chosen the
  separator detected in the first lines by Core `file_io.sniff_separator` is suggested) and encoding (automatic =
  UTF-8 with Core's latin-1 fallback, or `utf-8`, `latin-1`, `cp1252`). Excel: sheet chosen from the workbook's
  sheets (default: first). The options are stored in the manifest (`read_options`) and replayed on reopening.
- **Import a folder (1.0.1):** *Import the whole folder…*, in the first step of the import dialog, lists the
  importable files of the folder shown (Core `scan_folder`), with those of its subfolders if asked, without opening
  any: type, size and date, filters by name and type, and a box to choose each one or all those shown. All are chosen
  at first but pickles and the files that are already in the project. The search stops at 1,000 files or 15 seconds and says so.
  Then the files are grouped by type: the options of a type are used for all its files, previewed on any of them, and
  a file can have options and a dataset name of its own. Files whose first lines show another separator are marked,
  and one button gives each its own. In the options of a type, *Rows of each file* is automatic (all, or the first
  100,000 of a file with more than 1,000,000) or the same number for each. Pickles need the trust of each file, given
  one by one or for all those listed. The files are imported one after another, each in a task (`POST
  /api/datasets/import`); the first one becomes the active dataset, and the others are read when they are opened. A
  file that fails keeps its error and does not stop the others: its options can be changed to try it again. **Stop**
  cancels the one being read and leaves the rest; those already imported stay. Names: the file's, with the subfolder
  or the extension added when it is repeated.
- **Engine:** automatic (Core chooses: polars for Excel files and from 50 MB on), pandas or polars, chosen when
  importing and kept in the dataset (`engine`, only when it is not the one of the project's `settings`, which is
  automatic). A dataset made from another one keeps its engine. The choice offered first is a preference of this
  computer (*Settings*).
- **Read options (0.4.3):** *Import → Read options…* reads a dataset's source in another way: separator, encoding,
  sheet, rows to work on and engine, in the import form with its preview, starting from the current values. The steps
  are kept and run again on the data read; one that fails now is kept and marked (like a change in the history). It is
  undoable (Undo / Redo, this app session). A source that other datasets also read (for example one made with *New
  dataset from here*) is not changed: the dataset gets a source entry of its own for the same file. Snapshots made from
  the dataset show that they are out of date. When the file cannot be read that way nothing changes. The old Streamlit
  GUI dropped the steps when the import was set again.
- **Another file for a dataset (1.0.2):** when its file is not there, the table area offers **Choose a file…** (`PUT
  /api/datasets/{id}/source-file`). The steps stay and run on the new file, which is linked where it is, and it is read
  the same way while it is of the same type. The other datasets that read the missing file read the new one too. A pickle
  cannot be chosen: import it as another dataset.
- **Polars fallback (0.4.3):** when polars cannot read a source directly, Core reads it with pandas and passes it to
  polars through a temporary Parquet file (Core `LoadReport.fallback_used`, `fallback_reason`). Data Cleaning shows a
  notice with the reason at the right edge of that dataset's views (see [Window](#window)), and the Code module's *Source file* section says it too
  (state `fallbacks`, from its current state or, for a sample, from its run on every row). **Save a Parquet copy in the
  project** writes `datasets/<file>.parquet` (Core's temporary Parquet when it read the whole file, otherwise Core
  `convert_to_parquet` with pandas and the same read options: the same data) without holding the project, then points
  the dataset at it (`storage: copied`, `converted_from`: the file it was made from) and keeps the polars engine (stored
  in the dataset when the project's is automatic). The steps run again; it is undoable (the file stays in `datasets/`).
  A source that other datasets also read is not changed for them.
- **Pickle files** can run code when they are read (user decision 2026-12-20). The dialog reads nothing until the user
  ticks *I trust this file*; then the file is opened once, in the same kind of process as the user's functions (its
  time limit and *Cancel* apply), and its table is kept as a temporary Parquet file that the preview, the row count and
  the import share. Importing moves it to `datasets/` (`storage: copied`, `converted_from` with the path of the pickle);
  it is deleted when another pickle is opened or the project or the app closes. One left by an app that did not close
  (a `databroom-pickle-*` folder in the temporary folder of the system) is deleted the next time the app starts,
  unless another running window still uses it (0.4.3). The project and the code it generates
  only read the copy; a pickle named in a project or pipeline file is never read. The data kept in the index become the
  last columns, and columns that mix values Parquet cannot hold together (numbers and text) are stored as text: the
  preview names them. The trust is asked for every import and is not remembered.
- **Table:** the whole current state, virtualized on rows and columns (`@tanstack/react-virtual`): only the
  visible cells are in the DOM and rows are fetched in windows of 200 (`/rows`) as you scroll. Column type and
  missing values (count and %) are computed on the full data.
- **Profile and Schema:** Data Cleaning has three views of the state shown (current or viewed): *Data*,
  *Profile* and *Schema* (arrow keys move between the tabs; the chosen one stays when the dataset or the module
  changes). *Profile* gives rows, columns, missing cells, duplicate rows and memory, and per column its type,
  missing and distinct values, then minimum / maximum / mean of numbers (minimum / maximum of dates) or the five
  most frequent values of the rest. *Schema* lists position, name, type, missing and distinct values. Figures
  come from Core `profile_data` on every row loaded, and say so when the dataset works on a sample of its file
  (about 2 s per million rows with pandas, less with polars), only while one of those two views is open, and again after each change. They are computed
  outside the session lock, so the table keeps answering meanwhile.
- **Grid selection and copy:** the table is an ARIA grid with one tab stop. Click a cell, Shift + click
  or drag for a rectangle; click a column header or a row number for whole columns / rows (Shift + click or
  drag extends), the corner or `Ctrl+A` for everything. `Ctrl` + click or drag on the row numbers (1.0.1) adds rows
  that are not together, or takes them out; copying, pasting and emptying need a single block and say so. Keyboard: arrows, Shift + arrows, Ctrl + arrows (edge
  of the grid), Home / End, Ctrl+Home / Ctrl+End, Page Up / Page Down, Esc (back to the active cell); the
  table scrolls to keep the moved corner visible. The caption shows the active cell or the size of the
  selection. `Ctrl+C` copies the selection as tab-separated text (empty for null, quoted when a value holds a
  tab, a newline or a quote), `Ctrl+Shift+C` with the column names; the text is built by the backend from the
  state shown (current or viewed), so rows that are not loaded are included (at most 1 000 000 cells:
  `selection_too_large`). Values are as the table shows them. Ctrl + arrow goes to the edge of the grid, not
  to the edge of the data block as in Excel.
- **Direct editing, paste and context menus:** in the current state (not while an earlier step is viewed
  or a step fails) Enter, F2, a double click or typing opens an editor over the cell; Enter / Shift+Enter save
  and move down / up, Tab / Shift+Tab right / left, Esc cancels. The value is checked against the column type
  (whole numbers, numbers with a dot as decimal separator, true/false · yes/no · 1/0, ISO dates; empty =
  null) before it is sent. `Delete` empties the selection; `Ctrl+V` pastes tab-separated text (Excel, Sheets)
  from the top-left cell of the selection: one value fills the selection, a block never adds rows or columns
  (`paste_out_of_bounds`) and is rejected whole when one value does not fit (`invalid_value`, with the first
  bad cell). Each change is a Core `edit_cells` step that records the row position, the column, the old and
  the new value: when an earlier step changes and the cell no longer holds the old value the step fails
  instead of editing the wrong cell. Consecutive edits made in the table are merged into one step
  (`"source": "grid"` in the manifest; undo goes back one edit at a time; editing a cell back to its value
  removes it from the step). At most 10 000 cells per change (`edit_too_large`). The context menu (right
  click, Shift+F10 or the menu key) copies, pastes, edits and empties cells and opens operations filled for
  the cell (keep / remove the rows with this value, replace it, fill missing values), for the selected
  columns (sort, rename, change type, fill missing values, remove duplicates, remove the columns); the form
  opens for review, nothing runs before **Apply step**. `edit_cells` steps are not edited in a form.
- **Removing rows by hand (1.0.1):** *Remove N rows* in the menu of a row number or a cell, or `Ctrl+Delete`, removes the
  rows of the selection, at once: undo brings them back. It is a Core `remove_rows` step with their positions, numbered
  from 0 in the data the step receives (the steps panel shows them from 1, like the table), so the same positions
  are removed every time the steps run, here or in a script. Removals made one after another in the table are one
  step, whose positions are those of the data before the first one. It is offered where cells can be edited: in the
  current state, with no step failing, and on a sample only when its rows are at the same positions in the whole
  dataset (`sample_positions`). With whole columns selected `Ctrl+Delete` removes nothing.
  Only positions are kept, not what the rows held: when the source file, the rows of it in use or an enabled
  step before it changes, the step still removes those positions, and is marked *Check the rows: something before this
  step changed*. *The rows are right* in its menu takes the mark away; so does going back to how it was. The mark
  compares the date of the source file, so a project copied to another computer can show it with the same data.
- **Steps:** the **Clean** menu (selection, cleaning, standardization, structure) and the **Transform** menu
  (transformation, aggregation, time series) list every Core operation of kind `transform`, grouped by category,
  catalog operations before the original (legacy) ones. Obsolete operations are not offered (old steps still
  replay); integration operations (`join`, `concat`) are in **Combine** (see *Combine and snapshots*) and
  validation operations are hidden. Each one opens a modal whose form is built
  from the operation's `Param` schema: column / columns pickers, text, numbers with Core's min/max, yes/no,
  options, a key → value editor for mappings, an ordered item editor for lists, conditions as an expression
  or JSON DSL, free values as text or JSON. Labels are the parameter names (as in code and pipelines) with
  Core's translated help; values equal to Core's defaults are not recorded. A step is recorded only when Core
  runs it on the whole dataset without error; Core's message is shown otherwise.
- **Step preview:** the right column of the modal shows the step run by Core on the first 1 000 rows of the
  current state (`execution.preview_step`: nothing changes, nothing is recorded), with the result's shape and
  its first 100 rows. It is requested 300 ms after the parameters stop changing; the answer is keyed by the
  parameters, so a late answer for older ones is never shown (its request is aborted). It always states its
  limits: *Approximate: first 1,000 of N rows* when the data has more rows, *Exact* otherwise, and a
  warning when the operation is not row-local (sorting, grouping, deduplicating…: the full result may differ
  even for the sampled rows). **Apply step** still runs on the whole dataset.
- **History:** the *Steps* panel numbers the source 0 and the steps 1..n. Clicking a step shows the state after
  it in the table (banner *Viewing step k of n · New dataset from here… · Back to the end*; undo, redo and
  applying pipelines wait until back at the end). That state comes from Core's own history (`Broom.at`),
  without reading the source again (see *States in memory*).
- **Descriptions (1.0.1):** *Add a description…* in a step's menu writes what the step is for, in Markdown (up to 10 000
  characters), with a preview. The list shows its first line, and all of it with its format when it is opened: HTML shows
  as text, images as their description (nothing is requested from other sites) and links open in another tab. Saving it
  runs nothing and can be undone. It stays with the step when it is edited, moved, disabled or copied to another
  dataset, and goes with it to pipelines. In the generated code it is a comment above the code of the step, in every
  language; in a notebook, a Markdown cell between the heading of the step and its code.
- **From an earlier state:** while step k is viewed, Clean / Transform open the operation on that
  state and the modal asks where the step goes: **Insert as step k+1** (the later steps run again and
  the preview checks them; the view moves to the new step), **Replace the next steps** (they are named
  and a second click, *Yes, replace*, confirms; one undoable change) or **Create a new dataset** (same source, a copy of steps 1..k with new ids plus this step; the original does
  not change and the new dataset becomes the active one). **New dataset from here…** in the banner, or
  **New dataset up to this step…** in a step's menu, does the same without a new step. A new dataset shares
  the source entry (no data is copied); its creation is not undone with Undo (remove the dataset instead).
  States after a failing step do not exist yet: from them nothing is offered.
- **Step management:** each step has a drag handle and a **⋯** menu: **Edit…** opens the operation's
  modal filled with the step's parameters, on the columns of the state before it; its preview runs there and
  also checks the following steps on the same sample (Core `check_steps`), naming the first one that would
  fail. **Disable / Enable** keeps a step without running it. **Move up / Move down**, dragging, or the keyboard
  (Space, arrows, Space; announced to screen readers) reorder steps. **Remove** removes one. Every change is
  done with Core `history` (`replace_step`, `set_enabled`, `move_step`, `remove_step`): the backend brings the
  current state back to the first affected step with Core's own history (`step_back`, no source read) and runs
  the rest with `run_steps(start=k)`. An edit is validated on the full data before it is recorded (a disabled
  step on a 1 000-row sample); Core's message is shown otherwise and nothing changes.
- **Failing steps:** a change that makes a later step fail is accepted. That step is kept and
  marked (icon, *Fails:* and Core's message), the steps after it read *not run*, the table shows the last
  valid state (the step before it is the current entry) and a banner explains how to go on. New steps, the
  Clean / Transform menus and applying pipelines are blocked until it is fixed, disabled or removed
  (`step_failing`, 409); inserting before it or editing it is allowed. The same applies when a reopened project
  no longer runs (for example, its source changed): the project opens and shows the state before the failing
  step instead of an error.
- **Undo / redo:** **Undo** (`Ctrl+Z`) undoes the last history change of the dataset (a new step, an edit,
  enabling, moving, removing, an applied pipeline) and **Redo** (`Ctrl+Y` / `Ctrl+Shift+Z`) redoes it; steps
  keep their ids. Changes are remembered in the backend session only (up to 200 per dataset): another change
  drops what was undone, and after reopening a project undo removes the last step. Undo and redo mark the
  project unsaved. Inside a text field or a dialog the shortcuts keep their usual meaning.
- **Pipelines:** **Export → Steps as a pipeline…** (or **+** in the *Pipelines* section) writes the active
  dataset's enabled steps as a Core pipeline v2 document (`pipeline_io.build_document`): in the project's
  `pipelines/` folder (listed in the manifest and in the side panel) or exported to any folder (not listed). An
  existing file is replaced only after confirming. **Import → Pipeline…** (a `.json` file, v1 or v2, migrated
  by Core) or a click on a project pipeline appends its steps to the active dataset and runs them on the full
  data with Core `run_steps`. All or nothing: when a step fails, the error names it (*Step k (function): …*),
  no step is recorded and the dataset goes back to the state it had. Saving and applying are
  disabled while an earlier step is being viewed. Removing a project pipeline is not offered yet.
- **Combine and snapshots:** the **Combine** menu offers Core `join` and `concat`. Their dataset fields
  list the other datasets of the project (current state) and the project's snapshots; the key fields of the
  other side (`on`, `right_on`) also list the chosen dataset's columns. The preview uses the other dataset's
  current data without writing anything. When the step is applied, the other dataset's current state is
  frozen with Core `write_snapshot` in `snapshots/<alias>_<id>.parquet` (SHA-256, shape and schema in the
  manifest) and the step references the snapshot's alias; a snapshot of the same unchanged state is reused.
  A dataset cannot be combined with itself (`invalid_input`) nor with one whose history fails
  (`input_failing`). Snapshots never follow their dataset: the **Snapshots** section of the side panel
  shows where each one comes from, its shape, who uses it and *Outdated* when its dataset changed (source
  file or steps); **Update** freezes the current state again (new file; the datasets that use it run again)
  and the update can be undone until the project is closed; **Remove** is only possible when no step uses it
  (`snapshot_in_use`). Each snapshot file is checked with its SHA-256 when it is read: a missing or changed
  file makes the step that uses it fail (*Snapshot 'x': …*), so it can be fixed or removed. Files no longer
  used are deleted when the project is saved or closed (never a file the saved manifest references).
- **Pipelines that depend on data:** saving a pipeline whose steps use snapshots copies them beside the
  file (`<name>_snapshots/<alias>.parquet`, with their SHA-256 in the pipeline's `datasets` section, checked
  by Core when it runs); the dialog warns about that and about `edit_cells` and `remove_rows` steps (they only fit data
  with the same cells or rows). Applying such a pipeline imports its datasets as snapshots of the project (one with the
  same alias and content is reused; other content under the same alias is refused: `snapshot_conflict`).
- **Exporting data:** **Export → Data…** writes the dataset with all its rows to a folder chosen in the
  in-app browser, as CSV, Excel (`.xlsx`), JSON (records) or Parquet, with Core `file_io.write_file` (the format
  comes from the extension). While an earlier step is being viewed, that state is exported and the dialog says
  which one. The file is not added to the project and the project is not marked unsaved. An existing file is
  replaced only after confirming; a source file of the project or its manifest is never replaced
  (`protected_file`). Data is written to a temporary file in the same folder first, so a failed export
  (`export_failed`) leaves any previous file untouched. Excel is the slowest writer (about 16 s for 48 614 rows
  × 24 columns, openpyxl); the others take well under a second for that size.
- **Code module:** code generation is its own module, **Code** (`/m/code`), next to
  Data Cleaning (Data Cleaning has no code view and no link to it: it is opened from the modules menu on the project already
  loaded). It works on the dataset active in the workspace.
  - *Layout:* editor tabs over three columns, **Steps | code | Preview**. *Steps* numbers the source 0
    and the steps 1..n (disabled steps struck through, a failing step marked); choosing one shows the code and
    the first 50 rows of the state after it (the module's own choice, independent of Data Cleaning's history
    view). The preview can be folded; it starts folded on windows under 1 366 px wide. The columns tighten when
    the central area is under 1 125 px wide and the preview always folds under 859 px (at 100 %; both follow the
    interface size and the width of the workspace panel). The language, the preview choice and the edits
    are remembered on this computer (`localStorage`) or for the app session. The side panel's context section
    shows the source file and its read options.
  - *Generation:* Core's `CodeGenerator` (`render_script`) turns the operations the state repeats (the frame's
    Core history: the enabled steps that ran, up to the chosen step) into a complete script in **Python
    (Databroom)** (default), **Python (pandas)**, **Python (polars)**, **R (tidyverse)** or **SQL Server
    (T-SQL)**. The script reads the source by its absolute path, as it was imported (separator, encoding and
    Excel sheet; Core >= 0.9), and the snapshots its `join` / `concat` steps use by theirs. A step the language
    cannot express faithfully (for example `edit_cells` in T-SQL) becomes an explicit stop in the script and is
    listed; the script never does something different. With Core 0.8 the encoding and the Excel sheet are not
    in the script and are listed. With a failing step the script covers the steps before it. The code is
    regenerated whenever the steps or the snapshots change.
  - *Step lines (Core >= 0.9):* the lines the chosen step wrote are marked in the editor (a tint and a bar on the
    left edge) and scrolled into view, and a sentence says which they are (*Step 3: lines 85–86 of the code*).
    Core reports them per operation it ran (`CodeGenerator.step_spans`); the GUI gives each span the position of
    its step in the history, so a disabled step marks nothing and says so. Nothing is marked on hand-edited
    code, on the source, after a failing step, or with Core 0.8.
  - *Notebooks (Core >= 0.9):* **Export notebook…** writes the code of the state shown as a Jupyter notebook
    (`.ipynb`, Core `render_notebook`): a title, the setup cell (imports, helpers, reading the data), a heading,
    its description if it has one, and a code cell per step, and the summary. Python kernel for the Python languages, IRkernel for R; T-SQL has
    none. It is made from the steps (hand edits are not included) and exported to the project's `scripts/`
    folder (not added to the list) or to another folder, replacing a file only after confirming. Like the
    `# Step N` comments of the scripts, its headings number the operations it contains: with a disabled step,
    the history's step 3 can be the notebook's step 2.
  - *Editor:* CodeMirror 6 (line numbers, undo, search with `Ctrl+F`, highlighting from the theme tokens
    `--code-*`). On the current state the generated code can be edited: the edit is never synced back to the
    steps, is marked *Edited by hand* (or as outdated once the steps change) and lasts until the app is closed;
    **Regenerate** discards it. An earlier state is shown read only. **Save as script…** writes the code to
    the project's `scripts/` folder (listed in the *Scripts* section and in the manifest
    `scripts: [{id, name, path, language, dataset, updated_at}]`) or exports it to another folder; an existing
    file is replaced only after confirming, and the file is written to a temporary file first.
  - *Scripts:* while the Code module is open, a script of the *Scripts* section opens in its own tab (arrow keys
    move between tabs, a dot marks unsaved edits, **×** closes the tab) and is saved back to its file
    (**Save script**). In other modules the section only lists the scripts. **×** in the section takes a
    script out of the list (the file is kept).
  - *Code from a project pipeline:* when the project has pipelines, **Code source** next to the title
    switches the generated code from the active dataset's steps to a saved pipeline, and **Applied to** chooses
    the dataset whose source file it reads (the active one at first). The pipeline's steps run on a temporary
    copy of that file, as **Apply pipeline** would, and the code, the step lines, the preview and the
    notebook/script exports follow it, step by step like a dataset. Nothing is saved: the dataset keeps its steps
    and the project does not change. Join/concat inputs are the pipeline's own copies (`pipelines/<name>_snapshots/`,
    checked with their SHA-256), else the project's snapshots. A step that fails on that data is marked and the
    code stops before it.
  - *Code from a workflow (1.0.2):* **Code source** has the workflows of the project too. *Steps* lists what the script
    does, in its order, with what each loop has inside; the menu over the code writes all of it or one step and what it
    needs, and **Order…** is that of [Pipeline Builder](#pipeline-builder). It has no preview: the results are in the
    workflow (**Open the workflow**). Each part and language keeps its own edited text, which never changes the workflow.
  - *Running scripts:* **Run** in a script tab runs the saved file (**Save and
    run** saves the edits first) as a program of its own — the app's Python for `.py`, `Rscript` for `.R`
    (when R is installed; `DATABROOM_RSCRIPT` points to it), never inside the server — in the project folder,
    with a time limit (10 minutes by default; *Home > Settings*). SQL Server scripts do not run from the app.
    - *Trust:* the first run of a script on a computer asks for confirmation (path, what a script can do, a
      required "I trust this script" box). The answer is kept on this computer, in the user config folder
      (`trusted_scripts.json`: absolute path → SHA-256 of the content), never in the project, so a project
      received from someone else carries no trust and a file changed outside the app asks again. Saving a
      trusted script from the app's editor keeps it trusted.
    - *Console:* below the columns, the output (stdout and stderr in order, the last 100 000 characters; the
      whole output is in `.databroom/logs/<run>.log`), how the run ended (finished, failed with its exit code,
      cancelled, stopped by the time limit) and **Cancel run**, which kills the script and every process
      it started. The status bar says which scripts are running. Closing the app stops them; up to four run at
      a time, one per script.
  - Verified: the pandas, polars and Databroom scripts of a history with a join through a snapshot, and of
    sources read with an encoding or from an Excel sheet, run on their own in a child process, give the same
    data as the app (`tests/test_code.py`); so do the cells of the exported notebooks run in order.
- **Own operations (0.4.2):** a Python function of the user or a macro (several steps saved as one, see below), used
  like an operation of the catalog. Places, versions and the library work the same for both.
  - *The function:* one `.py` file with one function that receives the table and returns it. Its form (title,
    description, fields, defaults, engine) is read from the text with Core's `databroom.core.custom`; **reading never
    runs it**. The rules are in Core's `docs/custom-operations.md`.
  - *Places:* the project's `operations/` folder (manifest `operations: [{id, name, kind, path, updated_at}]`) and the
    personal library, the `operations/` folder of the user config folder. Using one of the library copies it to the
    project, so the project stays complete on another computer. The copies are independent: the menu of each operation
    (**⋯**) saves it to the library, or brings the library's version, asking before replacing a different one.
  - *Writing it:* in the Code module, **+** or a click in the *Operations* section opens a tab: editor on the left; on
    the right its fields and **Try**. Try runs it on the first 1,000 rows of the active dataset and shows the result,
    what it printed, or the error with its line marked. It runs twice on the same rows, and warns when the results
    differ (random numbers without a seed). Nothing in the project changes. In other modules the section only lists the
    operations.
  - *Using it:* **My operations** in Data Cleaning. One step `custom_function` with `kwargs: {name, source, params}`.
    The preview is always marked as approximate, because the app cannot know whether the function depends on all the
    rows. Data of the other engine is converted before and after, and the form says so.
  - *Versions:* the step carries the code it ran, so editing or removing the operation never changes a result. A step
    whose code is not the project's current one is marked *earlier version*. Saving an operation that steps already use
    lists them, and the chosen ones are updated: one change per dataset, which undo reverts. A dataset where an updated
    step fails does not change. Editing a step keeps its version unless **Use the project's version** is pressed.
  - *Permission:* code runs only if this computer trusts its exact content (`trusted_functions.json` in the user config
    folder: SHA-256, never in the project). What is written in the app's editor is trusted; an imported file, a
    project, a pipeline or a file changed outside the app is not, and neither is an edit that starts from such code.
    **Review code** shows it and requires the "I have read the code and I trust it" box. A project with code that is
    not trusted opens with the steps before it.
  - *Running:* always in a child process (`services/function_worker.py`), one per run, with one started in advance so
    that previews do not wait. The result is read back by a restricted reader that only accepts tables and known data
    types. **It is not a sandbox:** the code has the same permissions as the user.
  - *Limits:* 30 seconds for the preview and Try; the time limit of scripts (10 minutes by default) when the steps run.
    A preview is stopped as soon as its form changes, closes or is applied. Other changes wait meanwhile. The running
    function is shown with its time and a cancel button in the status bar and in the dialog; a run that fails, is
    cancelled or takes too long leaves the dataset as it was. A project whose function stops this way while opening
    shows the steps before it and **Run again**.
  - *Code:* the Databroom, pandas and polars scripts include the function. R and SQL Server stop at that step and say
    why.
  - *Checks:* the function must return a table without repeated column names. A table with labels in its index (common
    after `groupby`) is an error that suggests `reset_index()`, not a silent loss.
  - *Macros:* **Create macro…**, in **My operations** and next to *Steps*. The user chooses the steps, a name and what is
    asked each time; the rest keeps the value it has in the steps. Columns are proposed as fields, once when several
    steps use the same one, except those the macro itself makes. A field can start with a value; a column has no
    default, and is chosen beforehand when the table has it.
    - The step is one `macro` with `kwargs: {definition, params}`, where `definition` is Core's macro document
      (`databroom.core.macros`), the same as its `.json` file in `operations/`. It gives the code of its steps in the
      five languages. A macro only has operations of Core, so there is nothing to confirm.
    - Not allowed inside, shown disabled with the reason: the user's own operations, other macros, steps that use other
      datasets and cells edited by hand.
    - Its name, description, fields and fixed values can be changed later from the *Operations* section, in any module;
      its steps cannot. On update, a step keeps its values, and what was fixed and is now asked keeps the value it had.
    - A function and a macro cannot have the same name in the same place.
  - A project with own operations opens in GUI 0.4.1 with the steps before them; saving it there keeps them.
- **Choosing a module:** opening, creating or continuing a project (and a quick session) shows the window
  **Choose a module**: the module last used with the project is preselected (`manifest.ui.active_module`, saved
  as UI state, which does not mark the project as changed), arrow keys move the choice and Enter or a double
  click opens it; closing it stays on Home with the project loaded. **Home → Modules** opens a module when a
  project is loaded, and the menu of the top bar changes the module keeping the project and the active dataset.
- **Reopening:** loaded data is never stored in the project. The first time a dataset is shown, it is rebuilt
  by reading its source and running its enabled steps in order (Core `execution.run_steps`); a moved source
  (`source_missing`) is reported in the table area, and a step that no longer applies is kept and marked as
  described above.

- **States in memory:** Core keeps the state after each step, so viewing or changing an earlier step,
  undo and a new dataset from a step start there; the source file is read once, when the dataset is opened.
  States share the columns a step does not change (polars; pandas from version 3). The active dataset's earlier
  states take at most 512 MB (`DATABROOM_GUI_STATE_MEMORY_MB`; `0` keeps none), besides its original data and
  its current state; over that the oldest are released, and computed again if they are needed (same result,
  slower). The other datasets keep only their original data and current state. Nothing of
  them is written to disk: `.databroom/cache/` is only for the results of workflows. `databroom-gui` starts with `MIMALLOC_PURGE_DELAY=0` (unless it is already
  set), so polars and pyarrow give freed memory back to the system sooner. After a whole dataset is processed the
  process still keeps part of it for later use.
- **Samples of large files:** a file with more than 1 000 000 rows opens with its first 100 000. The
  import dialog (every file, with all its rows chosen by default up to that size) and *Import → Rows to work
  on…* choose how many, with a slider or by typing the number, and which: the first, the last or random ones,
  always in the order of the file. Random rows have a seed, suggested by the app and editable: the same file,
  number of rows and seed give the same rows, with any engine. The choice is kept in the manifest
  (`datasets[].sample`: `rows`, `take` and, for random rows, `seed`; without it the dataset loads every row).
  The status bar always says that a sample is shown, how many rows and which ones; the notice at the right edge of
  the views (see [Window](#window)) also gives the seed and the actions.
  - *Every row* is used to export data, to generate code and notebooks (they depend on the data: types,
    categories), for the snapshots of join / concat, and with **Process all**, which reports the real size, the
    columns that differ and the step that fails there, if any. It runs apart (the app goes on answering), one
    dataset at a time, and keeps the result but not the data. The whole dataset has to fit in memory meanwhile.
  - A step can work on the sample and fail on every row (a text further down in a numeric column): then an export
    writes nothing and the step is marked.
  - Cells are edited by position, so only where a sample's rows are at the same positions as in the whole dataset:
    the first rows, with steps that work row by row (a filter; not a sort).
  - Files whose rows cannot be counted without reading them whole (a JSON list) open whole.
- **Long tasks (1.0):** importing (pickles too), loading other rows, reading a source again, saving a Parquet copy,
  **Process all**, exporting data, and generating code and notebooks from every row run as tasks. One that ends
  within 2 seconds answers as before. A longer one answers at once and the app asks about it every second, so no
  request waits longer than a browser allows (Firefox gives up after 5 minutes). The status bar lists the running
  tasks, with their time and **Cancel**, also the ones started before the window was reloaded. When one that this
  window did not start ends, the project is read again.
  - **Cancel** stops what it can stop. The user's functions and an opened pickle are killed at once (they run in
    other processes), and the steps stop before the next one. A file being read or written, or a single step, runs
    to its end first. The task then ends as cancelled, having changed nothing: no dataset added, no file copied or
    written, the rows and read options as they were, no failing step left behind. A task that ended before it
    could stop keeps its result.
  - The answer of a task is kept 10 minutes after it ends (the last 50).

## Pipeline Builder

The module `/m/pipeline-builder` (1.0.2) draws one of the project's workflows as a graph that flows from top to bottom.
Each change is an edit of the workflow's document, sent at once with `PUT /api/workflows/{id}` and written to its file
when the project is saved. The guide of the module, for whoever uses it, is in [its wiki](wiki/pipeline-builder/README.md).

- **Workflows:** pick one in the toolbar; **New**, **Import…** (a workflow file), **Export…**, **Delete**.
- **Adding nodes:** from the menus at the top of the canvas: **Sources** (the project's datasets), **Transform** and
  **Combine** (the operations Data Cleaning offers), **Validate** (quality rules, reconciliation), **My operations**
  (your functions and macros, of the project and the library), **Subpipelines**, **Output** and **Document**. Click or press Enter on one and it goes
  under the selected node if there is one, or drag it to a place. What is added, pasted or duplicated is brought into view,
  moving the canvas only as far as it takes. Each menu explains itself under the pointer or the
  keyboard focus, and in its panel. Escape, a click outside or adding a node closes it. **Search nodes** looks in all of
  them. When the canvas is narrow the buttons keep only their icon.
  The menus stay where they are when the selection panel opens: they go over it and the canvas.
- **Context menu:** right click (or a long press) on the empty canvas, or on the frame of a group, offers the same
  families and puts the node where the menu was opened; on a group, inside it. On a node, a connection or their fields
  the browser's own menu shows. With the keyboard, use the menus at the top.
- **Room:** the workspace panel starts collapsed in this module; the button at its edge opens and closes it, and the
  choice is remembered on this computer (`databroom.sidePanelCollapsed`). The other modules do not change.
- **Connecting:** drag from the point under a node to one over another, or choose in the panel of the selected node,
  which also disconnects and sets the order of the tables that go into a concatenation. A connection Core finds wrong
  (a taken input, a type, a cycle) is not made, and the reason is shown.
- **Parameters:** those of the operation, with the same fields and help as in Data Cleaning, and the columns that
  reach the node. In three places, which keep the same values:
  - in the **selected node**, up to two quick ones (the required ones first);
  - in the **panel** on the right, all of them except mappings and lists, which show what they hold;
  - in **Configure…**, the whole form, which asks for what is required and keeps nothing until **Save**.
  In the node and the panel a value is kept when its field is left (or with Enter), a box or a choice at once. A value
  that is not valid (not a number, an expression Core cannot read) is not saved: the field says why and keeps what was
  typed. Datasets are chosen by connecting them, and the result of a step is its node's output.
- **Values from somewhere else:** **Parameters**, in the toolbar, are values of a fixed type (number, whole number, text, yes
  or no, date) that the steps use by name. One is written once, with its limits or the values it allows, and is
  changed in one place. It is of the workflow, of the project, or of this computer (also in **Home → Settings**): one of
  the workflow without a value of its own takes the project's or, if it has none, the computer's. In the panel, the button beside a
  field takes its value from a parameter, from an expression of parameters or from another step, and **Names in its
  expressions** does the same with a name of an expression, which is a column otherwise. The node says each one and what
  it is worth.
  - **Values**, in the menus of the canvas, are steps that take one value out of a table: the highest of a column, its
    mean, how many rows there are. A dotted line goes to the steps that use it; removing the line releases the name.
  - **Run with other values…**, in the menu beside **Run**, is for one run: the workflow stays as it is, and the results,
    the logs and the history say the values it had. When a value is missing, **Run** asks for it; what starts by itself
    leaves out the steps that wait for one.
- **My operations:** the node has the function or the macro at the version it has now, with the fields it asks for.
  One of the library is copied to the project. When the code has not been reviewed on this computer (an imported workflow, for example)
  the node says so and does not run; **Review code** in the panel shows it and lets you allow it.
- **Subpipelines:** several steps in one node. From **Subpipelines**, a pipeline saved in the project or the steps of a
  dataset; or from what is drawn: select a group, or several steps in a row, and **Turn into a subpipeline**. It is one
  change to undo, and what the steps read from other nodes stays connected. Each step must feed only the next one:
  otherwise the reason is shown and nothing changes. The panel lists its steps and the data it carries.
- **Version:** what a step made from a saved pipeline, a function or a macro follows, in its panel: **Pinned version**
  (as it is added), **Always the latest**, or **A copy of its own**, which follows nothing from then on. The
  canvas marks the ones that are always at the latest, and those with another version. **Versions…** lists the ones
  there are and what changes with each (steps, data, inputs, fields, code), the values that would be lost and the
  problems the step would have; nothing changes until it is used. In one that is always the latest, **Mark as reviewed**
  takes the mark away. The steps of a dataset, and what was drawn, are copies of their own.
- **Labels:** every step can have a name of its own, in the panel. It changes nothing that is computed.
- **Room for the selection panel:** drag its left edge, or focus it and use the arrows, Home and End; the button at its
  top collapses it. Both are remembered on this computer (`databroom.inspector`). It starts from its top for each selection.
- **Selection:** click; Ctrl+click or Shift+drag for several; arrows move what is selected; Delete or Backspace,
  with the focus on the canvas, remove it.
- **Documenting:** from **Document**, sticky notes, Markdown texts and groups; each node can carry a
  comment. Texts are written in the panel and kept when the field is left. A group has a label, a color and a size, can
  be collapsed, and moves what is in it: drag a node or a note onto a group to put it in, out of it to take it out, or
  choose in its panel. Removing a group keeps what was in it. None of this changes what is computed.
- **Copying:** Ctrl+C, Ctrl+V and Ctrl+D (duplicate), or the buttons of the panel. Copies get new ids, outputs a free
  name, and only the connections among what is copied go with it.
- **Undo and redo:** the buttons of the toolbar, or Ctrl+Z and Ctrl+Y / Ctrl+Shift+Z. One gesture is one step back.
- **Keys:** Ctrl (Cmd on macOS) with A selects all, G groups the selection and Shift+G ungroups. None of them act while a
  text is being written or a dialog is open.
- **View:** drag the background to pan, the wheel to zoom, the buttons to zoom, fit everything or center on the
  selection, and a map of the graph. Where nodes are and the view are part of the workflow file.
- **Running:** **Run** runs everything on all the data. The menu beside it runs up to the selected node or the selected
  node and what follows, previews it, and sets when the workflow runs (kept in the workflow, `execution.mode`):
  *Manual*, only when asked; *Hybrid* (by default), which previews the selected node on a sample 0.4 s after the last
  change; *Reactive*, which also runs everything after 1.2 s without changes, computing only what is affected. What
  starts by itself is cancelled after 20 s (preview) or 60 s (complete), is not run when its files are too large, and
  is not tried again until something changes. Nothing is previewed by itself while the results are hidden.
- **Memory and steps at once:** branches that do not depend on each other run at the same time, two by default, and by
  turns when the computer is short of memory. The results are kept so that nothing is computed twice: in memory and,
  when having them again would take 2 seconds or more, as files in the project's folder, which are there when the
  project is opened again. The limits are in **Home → Settings**, with what the open project keeps and **Empty the
  cache**; the menu beside **Run** sets others for one workflow, and the panel of a node, where its result is kept (or that it
  is always computed). A result that had to go says so, and **Compute it again** brings it back. The limits change how
  long things take, never the results, and are for what is kept: a step can take more while it works.
- **Snapshots:** **Freeze the result**, in the panel of a step or a source, saves the whole table it gives now. From then
  on it gives that table and nothing before it runs for it, whatever changes: its connections are drawn faded and the node
  says *Snapshot*, or *outdated* when it would give something else now. **Take it again** saves the table of now and
  **Unfreeze** has the step computed again; both can be undone. An outdated snapshot is used until you decide. The
  snapshots that Data Cleaning keeps for its joins are in **Sources**, to start a workflow from one of them.
- **Which data a source gives:** its dataset as it is now (by default), the file without the steps, or the state after
  one of the steps, so that the cleaning can go on in Data Cleaning without changing the workflow.
- **If a step fails:** the same menu sets whether everything stops (by default) or the other branches go on. In the panel
  of a node, **If it fails** says what is used in place of its result (nothing, its input unchanged, or the result of another
  node, connected with a dashed line) and how many times it is tried again, with a wait before each: only after an error
  that may go away, such as a missing or busy file. Your own code is tried again only if you confirm that it can run
  more than once.
- **State of each node**, in words and with an icon: not configured, ready, waiting, running, waiting to try again, done
  (with its rows), failed, failed with an alternative used, blocked, cancelled, or old when it, or something before it, changed since it ran.
- **Results,** under the canvas: the rows of the selected node by pages of 100, its schema, its profile and what each
  node of the run did (time, engine, conversions, what came from memory, why it failed). It always says whether the rows
  are of all the data, of a sample or approximate. A complete, current result is shown before a preview, and when there
  are both a list changes between them. The height, whether it is open and the size of the sample are remembered on this
  computer.
- **History** lists the complete runs of the workflow, kept with the project: when, what ran, how it ended, the files
  read and written and what failed. It holds no data of the tables, and can be deleted.
- **Save results…** writes the current outputs of a complete run (those of the branches that finished, once you confirm
  it, when others failed) to files (CSV, Excel, JSON or Parquet) in a folder,
  and can then open one in Data Cleaning as a new dataset. It can also make **datasets of the project** from them, and from
  the selected step. A **linked** one is marked in the list of datasets when the workflow would give other data, because
  it or the data it starts from changed; **Update from the workflow**, in the list, in the notice of Data Cleaning and in
  the panel of the node that makes it, brings the new data and runs its own steps on it. **Unlink** leaves it as it is. An
  **independent** one is a copy that has nothing more to do with the workflow.
- **Code**, beside the results: the lines of the selected step, that step and what it needs, the whole branch it is in, the
  steps selected or the whole workflow, in the languages of the Code module. It needs no run and follows the workflow as it
  changes; with a lot of data it asks before reading it. The code can be copied, saved as a script, exported as a notebook
  or opened in **Code** to be edited. What the language cannot write, and what the script does in another way than the
  workflow, is said over the code. Of a step inside a loop, its lines are those of the script of its loop.
- **Order…** sets in which order a script writes the steps, and changes nothing of how the workflow runs. **Automatic** is
  always the same for the same workflow; **Assisted** lets you choose in the places where several steps could go;
  **Manual** puts each step where you want by dragging it, with its arrows or with the keyboard (Space, arrows, Space). A step
  never goes before what it needs, and the dialog says which one stops it. The order is kept with the workflow, can be
  undone and is put right, and said, when the workflow changes.
- **Problems:** the toolbar says how many the graph has; each one of the list selects its node.
- A change the project refuses (it changed meanwhile, no answer) stays on screen with **Try again** and **Discard**.

**What it does not do yet:** a script edited by hand does not go back to the workflow; the order of the steps inside a loop
is always the automatic one; the results of one complete run and one preview are shown for each workflow, until the
project is closed.

**Versions:** it needs Databroom Core 1.0.2, which pip installs with this app. With an older one the module says so and
the rest of the app works.

The canvas is [React Flow](https://reactflow.dev) (MIT), loaded the first time the module is opened. Only
`Canvas.tsx`, `CanvasNodes.tsx` and `graphAdapter.ts` know it: the document holds nothing of the library. Groups and
notes are written as Core's [workflow format](https://github.com/onlozanoo/databroom_core/blob/main/docs/workflows.md)
says.

## Guides

A module can have a guide (1.0.2; the Pipeline Builder has one), with the same pages as `docs/wiki`, in the language of the
interface and with the pictures of the theme in use.

- **Beside the module:** **Guide**, in the top bar, opens and closes it. Whether it is open, its page (by module) and its width are
  remembered on this computer (`databroom.guide`). Drag its edge, or focus it and use the arrows, Home and End; a double
  click goes back to the original width. It is never wider than 40 % of the window. Escape, with the focus in it, closes it.
- **On its own:** `/guide` lists the guides and `/guide/<module>/<page>#<part>` is a page, without a project. The button at the top
  of the panel opens it in another tab.
- **Search:** at the top of **Contents**. It finds the parts of the pages that have every word, without minding capitals or
  accents, first the ones with it in their heading. Escape empties it.
- **?:** beside each menu of nodes, in the panel of what is selected and in the dialogs, it opens the guide where that is
  explained. From a dialog it is in another tab, so what is written in the dialog stays.
- **Example project:** a button of the guide makes a project with it in the folder of the projects (`… 2` when there is one with
  its name) and opens it, after asking about unsaved changes. When the open project already has the example, the button
  goes to it.

## Window

How the window is laid out (since 1.0.1). These choices belong to this computer (`localStorage`), not to the project.

- **Interface size:** *Settings → Interface size* is automatic by default: 80 % on screens up to 800 px high, 90 % up to
  960 px and 100 % on the rest, so a 1280×720 screen shows about what a 1920×1080 one does. It can be fixed at 100, 90
  or 80 % (`databroom.scale`). Automatic looks at the height of the screen, in the pixels the browser sees (after the
  scaling of the system), not at the window: resizing the window never changes the size, and moving it to another
  screen does. The zoom of the browser works on top of it.
- **Workspace panel:** its right edge is dragged with the mouse, or moved with the keyboard when it has the focus
  (arrows by 16 px, Home and End for the limits); a double click gives back the 240 px it starts with. From 200 to
  560 px, and never more than 45 % of the window. The same width in every module (`databroom.sidePanelWidth`).
- **Modules:** the top bar has one button with the icon and name of the module in use. It drops the list of modules over
  the screen; the module under the pointer, or reached with the arrows, is described at the foot of the list.
- **Notices of a dataset:** that it works on a sample, and that polars could not read its file directly, are tabs with
  an icon at the right edge of Data Cleaning, beside *Data*, *Profile* and *Schema*, so they never move or cover the
  table. A tab comes out a little under the pointer; a click opens the notice over the content, and it closes when the
  pointer leaves it, with Escape or with a press outside. The tab marks what the notice's action is doing or how it
  ended (running, done, failed), and screen readers are told. What needs an answer stays in its place: a step that
  fails, and that an earlier step is being viewed.
