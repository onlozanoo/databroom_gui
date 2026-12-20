# Databroom GUI

Local, modular workspace to explore, clean and transform data with
[Databroom](https://github.com/onlozanoo/databroom). React + TypeScript + Vite frontend served by a local
FastAPI backend that consumes Databroom Core through its public Python API.

**Status:** **v0.4.0 — Professional Workspace (first part)**: the **Código** module (generated scripts in five
languages with the chosen step's lines marked, Jupyter notebooks, project scripts that run in their own process,
code of saved pipelines) and the module picker; see *Code module* below. Before it, v0.3.0 — Advanced Editing
(step management, work from historical states, grid selection and keyboard, direct editing and paste, combine
datasets with snapshots, project format v2). Published on PyPI (`pip install databroom-gui`).
**In development — v0.4.1** (needs Core 0.9.1, not released yet): the v0.4.0 roadmap items left out when 0.4.0
was released early (user decision 2026-12-19). Done: **Schema and basic Profile**, **states in memory with a
limit** (see *States in memory*), **samples of large files** (see *Samples of large files*). Pending: session
restore, custom operations, pickle import, the remaining preferences and the final parity check. Parity with the
legacy Streamlit GUI: [`docs/legacy-parity.md`](docs/legacy-parity.md).
The planning documents (roadmap, design guide) live outside this repo in `../Base READMEs/`.

## Compatibility

| GUI | Core |
|---|---|
| 0.1.x | `>=0.7,<0.8` |
| 0.2.x | `>=0.7.1,<0.8` |
| 0.3.x | `>=0.8,<0.9` |
| 0.4.x | `>=0.9,<0.10` |

GUI 0.4.x requires Core 0.9 (generated scripts that read the source like the GUI did, `CodeGenerator.step_spans`,
`render_notebook`); the planning table allows `>=0.9,<1.0`, and the GUI keeps one Core minor line per GUI minor
version, as before. The code features still detect what the installed Core offers. GUI 0.4.1 needs Core 0.9.1
(`core.profiling.profile_data`, `Broom.at` / `rewind` / `limit_states`, `file_io.count_rows`, `nrows` with `take`): the dependency range moves to `>=0.9.1,<0.10` when both are released; until
then use the sibling checkout of Core. GUI 0.3.x requires Core 0.8 (`history`, `check_steps`, `run_steps(start=, datasets=)`, `edit_cells`,
`snapshots`), as in the planning table. GUI 0.2.x needs Core 0.7.1 (form metadata, `row_local`,
`execution.run_steps` / `preview_step`); the planning table targeted Core 0.8 for GUI 0.2, but Core 0.8.0 was
held until all its *History & Execution* items were done, so 0.2.x stays on the 0.7 line (documented deviation).
GUI 0.3 writes projects in format v2; GUI 0.2 refuses them (`unsupported_version`).

## Architecture

```text
src/databroom_gui/
├── cli.py                    # `databroom-gui` entry point (uvicorn, opens the browser)
├── api/app.py                # create_app(): JSON API under /api, compiled React app elsewhere
├── api/routes/               # health, operations, projects, datasets, pipelines, snapshots, code, fs
├── api/security.py           # loopback-only host check + client header on writes
├── projects/                 # manifest.py (project.broom.json v2), session.py, datasets.py, snapshots.py, recent.py
├── services/core_adapter.py  # the only module that imports `databroom`
├── services/filesystem.py    # folder / data-file listing for the in-app browser
└── static/                   # compiled frontend (generated, git-ignored, shipped in the wheel)

frontend/src/
├── app/        # providers and routes: / (Home), /modules, /settings, /m/<module-id>
├── home/       # Home: projects (new / open / quick session / recent), modules, settings
├── projects/   # project actions + dialogs (new, open, save as, rename, unsaved changes, module picker), FolderBrowser
├── ui/         # shared Dialog (Radix), CodeEditor (CodeMirror 6), buttons and form styles
├── shell/      # Application Shell: TopBar, SidePanel (fixed workspace panel), StatusBar, SettingsMenu
├── workspace/  # Datasets section of the side panel, import and remove dialogs
├── code/       # shared code service: editor state (tabs, drafts, language), notices, save-script dialog
├── modules/    # internal module registry; data-cleaning/ (table, operation forms, steps), code/ (Code module)
├── api/        # fetch client, response types, TanStack Query hooks
├── theme/      # DESIGN_GUIDE tokens (tokens.css), light / dark / system theme
└── i18n/       # es / en (react-i18next); a test enforces identical keys
```

- Modules never import each other. A module declares `Main` (central area) and optionally `Context`
  (contextual section of the side panel) in `frontend/src/modules/registry.ts`.
- The backend only exposes plain JSON; engine logic stays in Databroom Core.

### Projects

A project is a folder with a `project.broom.json` manifest (format `databroom-project`, version 2 since GUI 0.3):

```text
<project>/
├── project.broom.json
├── datasets/  pipelines/  scripts/  snapshots/
└── .databroom/cache/          # regenerable
```

- The manifest holds references and metadata, never data: `sources` (path, `storage`: `linked` by default or
  `copied` into `datasets/` with a project-relative path, file type, read options), `datasets` (each with a linear list of
  `steps` `{id, enabled, function, args, kwargs}`, validated with Core's pipeline v2 step format), `pipelines`
  (Core pipeline v2 files), `scripts`, `snapshots`, `settings`, `ui`. Unknown keys are preserved.
- **Format v2 (0.3):** adds snapshot entries `{id, alias, name, path, sha256, rows, columns, schema, origin:
  {dataset, name, state}, created_at, updated_at}` (see *Combine and snapshots*) and `"source": "grid"` on
  `edit_cells` steps made in the table. A version 1 manifest is migrated when it is opened (nothing else
  changes) and written as version 2 on the next save; GUI 0.2 refuses a version 2 project
  (`unsupported_version`).
- Writes are atomic (temporary file + replace). Changes are kept in memory until **Save** (Ctrl+S);
  switching or closing a project with unsaved changes asks first (the API answers 409 `unsaved_changes`
  unless `discard` is sent).
- A **quick session** uses the same model in a temporary folder (deleted when closed or when the server
  stops) and becomes a project with **Save as project**.
- Recent projects live in the user config dir (`%APPDATA%\databroom\recent.json`, `~/Library/Application
  Support/databroom`, `~/.config/databroom`), never inside a project.

### Datasets

- **Import** (in-app file browser): CSV, TXT, TSV, Excel, JSON and Parquet. Pickle files are not offered (loading
  them can run code). The file is read by Core first (engine chosen by Core from the file size); only then is it
  linked, or copied into `datasets/` when asked. Two steps: choose the file, then set how it is read while a
  preview shows its first 50 rows (Core `Broom.from_file` with `nrows`; a JSON array is read whole; nothing is
  added). Options for delimited text: separator (default from the extension: `.csv` comma, `.tsv` tab, `.txt`
  detected; comma, semicolon, tab, pipe or any other single symbol, `\t` for tab; when none is chosen the
  separator detected in the first lines by Core `file_io.sniff_separator` is suggested) and encoding (automatic =
  UTF-8 with Core's latin-1 fallback, or `utf-8`, `latin-1`, `cp1252`). Excel: sheet chosen from the workbook's
  sheets (default: first). The options are stored in the manifest (`read_options`) and replayed on reopening.
- **Table:** the whole current state, virtualized on rows and columns (`@tanstack/react-virtual`): only the
  visible cells are in the DOM and rows are fetched in windows of 200 (`/rows`) as you scroll. Column type and
  missing values (count and %) are computed on the full data.
- **Profile and Schema (0.4.1):** Data Cleaning has three views of the state shown (current or viewed): *Datos*,
  *Perfil* and *Esquema* (arrow keys move between the tabs; the chosen one stays when the dataset or the module
  changes). *Perfil* gives rows, columns, missing cells, duplicate rows and memory, and per column its type,
  missing and distinct values, then minimum / maximum / mean of numbers (minimum / maximum of dates) or the five
  most frequent values of the rest. *Esquema* lists position, name, type, missing and distinct values. Figures
  come from Core `profile_data` on every row loaded, and say so when the dataset works on a sample of its file
  (about 2 s per million rows with pandas, less with polars), only while one of those two views is open, and again after each change. They are computed
  outside the session lock, so the table keeps answering meanwhile.
- **Grid selection and copy (0.3):** the table is an ARIA grid with one tab stop. Click a cell, Shift + click
  or drag for a rectangle; click a column header or a row number for whole columns / rows (Shift + click or
  drag extends), the corner or `Ctrl+A` for everything. Keyboard: arrows, Shift + arrows, Ctrl + arrows (edge
  of the grid), Home / End, Ctrl+Home / Ctrl+End, Page Up / Page Down, Esc (back to the active cell); the
  table scrolls to keep the moved corner visible. The caption shows the active cell or the size of the
  selection. `Ctrl+C` copies the selection as tab-separated text (empty for null, quoted when a value holds a
  tab, a newline or a quote), `Ctrl+Shift+C` with the column names; the text is built by the backend from the
  state shown (current or viewed), so rows that are not loaded are included (at most 1 000 000 cells:
  `selection_too_large`). Values are as the table shows them. Ctrl + arrow goes to the edge of the grid, not
  to the edge of the data block as in Excel.
- **Direct editing, paste and context menus (0.3):** in the current state (not while an earlier step is viewed
  or a step fails) Enter, F2, a double click or typing opens an editor over the cell; Enter / Shift+Enter save
  and move down / up, Tab / Shift+Tab right / left, Esc cancels. The value is checked against the column type
  (whole numbers, numbers with a dot as decimal separator, true/false · yes/no · 1/0, ISO dates; empty =
  null) before it is sent. `Delete` empties the selection; `Ctrl+V` pastes tab-separated text (Excel, Sheets)
  from the top-left cell of the selection: one value fills the selection, a block never adds rows or columns
  (`paste_out_of_bounds`) and is rejected whole when one value does not fit (`invalid_value`, with the first
  bad cell). Each change is a Core `edit_cells` step that records the row position, the column, the old and
  the new value (D1): when an earlier step changes and the cell no longer holds the old value the step fails
  (D2) instead of editing the wrong cell. Consecutive edits made in the table are merged into one step
  (`"source": "grid"` in the manifest; undo goes back one edit at a time; editing a cell back to its value
  removes it from the step). At most 10 000 cells per change (`edit_too_large`). The context menu (right
  click, Shift+F10 or the menu key) copies, pastes, edits and empties cells and opens operations filled for
  the cell (keep / remove the rows with this value, replace it, fill missing values), for the selected
  columns (sort, rename, change type, fill missing values, remove duplicates, remove the columns); the form
  opens for review, nothing runs before **Apply step**. `edit_cells` steps are not edited in a form.
- **Steps:** the **Limpiar** menu (selection, cleaning, standardization, structure) and the **Transformar** menu
  (transformation, aggregation, time series) list every Core operation of kind `transform`, grouped by category,
  catalog operations before the original (legacy) ones. Obsolete operations are not offered (old steps still
  replay); integration operations (`join`, `concat`) are in **Combinar** (see *Combine and snapshots*) and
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
  limits: *Aproximado: muestra de 1 000 de N filas* when the data has more rows, *Exacto* otherwise, and a
  warning when the operation is not row-local (sorting, grouping, deduplicating…: the full result may differ
  even for the sampled rows). **Aplicar paso** still runs on the whole dataset.
- **History:** the *Pasos* panel numbers the source 0 and the steps 1..n. Clicking a step shows the state after
  it in the table (banner *Viendo paso k de n · Nuevo dataset desde aquí… · Volver al final*; undo, redo and
  applying pipelines wait until back at the end). That state comes from Core's own history (`Broom.at`),
  without reading the source again (see *States in memory*).
- **From an earlier state (0.3):** while step k is viewed, Limpiar / Transformar open the operation on that
  state and the modal asks where the step goes: **Insertar como paso k+1** (the later steps run again and
  the preview checks them; the view moves to the new step), **Reemplazar los pasos siguientes** (they are named
  and a second click, *Sí, reemplazar*, confirms; one undoable change) or **Crear un dataset nuevo** (decision
  D3: same source, a copy of steps 1..k with new ids plus this step; the original does
  not change and the new dataset becomes the active one). **Nuevo dataset desde aquí…** in the banner, or
  **Nuevo dataset hasta este paso…** in a step's menu, does the same without a new step. A new dataset shares
  the source entry (no data is copied); its creation is not undone with Deshacer (remove the dataset instead).
  States after a failing step do not exist yet: from them nothing is offered.
- **Step management (0.3):** each step has a drag handle and a **⋯** menu: **Editar…** opens the operation's
  modal filled with the step's parameters, on the columns of the state before it; its preview runs there and
  also checks the following steps on the same sample (Core `check_steps`), naming the first one that would
  fail. **Desactivar / Activar** keeps a step without running it. **Subir / Bajar**, dragging, or the keyboard
  (Space, arrows, Space; announced to screen readers) reorder steps. **Eliminar** removes one. Every change is
  done with Core `history` (`replace_step`, `set_enabled`, `move_step`, `remove_step`): the backend brings the
  current state back to the first affected step with Core's own history (`step_back`, no source read) and runs
  the rest with `run_steps(start=k)`. An edit is validated on the full data before it is recorded (a disabled
  step on a 1 000-row sample); Core's message is shown otherwise and nothing changes.
- **Failing steps (decision D2):** a change that makes a later step fail is accepted. That step is kept and
  marked (icon, *Falla:* and Core's message), the steps after it read *no ejecutado*, the table shows the last
  valid state (the step before it is the current entry) and a banner explains how to go on. New steps, the
  Limpiar / Transformar menus and applying pipelines are blocked until it is fixed, disabled or removed
  (`step_failing`, 409); inserting before it or editing it is allowed. The same applies when a reopened project
  no longer runs (for example, its source changed): the project opens and shows the state before the failing
  step instead of an error.
- **Undo / redo:** **Deshacer** (`Ctrl+Z`) undoes the last history change of the dataset (a new step, an edit,
  enabling, moving, removing, an applied pipeline) and **Rehacer** (`Ctrl+Y` / `Ctrl+Shift+Z`) redoes it; steps
  keep their ids. Changes are remembered in the backend session only (up to 200 per dataset): another change
  drops what was undone, and after reopening a project undo removes the last step. Undo and redo mark the
  project unsaved. Inside a text field or a dialog the shortcuts keep their usual meaning.
- **Pipelines:** **Exportar → Pasos como pipeline…** (or **+** in the *Pipelines* section) writes the active
  dataset's enabled steps as a Core pipeline v2 document (`pipeline_io.build_document`): in the project's
  `pipelines/` folder (listed in the manifest and in the side panel) or exported to any folder (not listed). An
  existing file is replaced only after confirming. **Importar → Pipeline…** (a `.json` file, v1 or v2, migrated
  by Core) or a click on a project pipeline appends its steps to the active dataset and runs them on the full
  data with Core `run_steps`. All or nothing: when a step fails, the error names it (*Step k (function): …*),
  no step is recorded and the dataset goes back to the state it had. Saving and applying are
  disabled while an earlier step is being viewed. Removing a project pipeline is not offered yet.
- **Combine and snapshots (0.3):** the **Combinar** menu offers Core `join` and `concat`. Their dataset fields
  list the other datasets of the project (current state) and the project's snapshots; the key fields of the
  other side (`on`, `right_on`) also list the chosen dataset's columns. The preview uses the other dataset's
  current data without writing anything. When the step is applied, the other dataset's current state is
  frozen with Core `write_snapshot` in `snapshots/<alias>_<id>.parquet` (SHA-256, shape and schema in the
  manifest) and the step references the snapshot's alias; a snapshot of the same unchanged state is reused.
  A dataset cannot be combined with itself (`invalid_input`) nor with one whose history fails
  (`input_failing`). Snapshots never follow their dataset (D4): the **Snapshots** section of the side panel
  shows where each one comes from, its shape, who uses it and *Outdated* when its dataset changed (source
  file or steps); **Update** freezes the current state again (new file; the datasets that use it run again)
  and the update can be undone until the project is closed; **Remove** is only possible when no step uses it
  (`snapshot_in_use`). Each snapshot file is checked with its SHA-256 when it is read: a missing or changed
  file makes the step that uses it fail (*Snapshot 'x': …*), so it can be fixed or removed. Files no longer
  used are deleted when the project is saved or closed (never a file the saved manifest references).
- **Pipelines that depend on data (D8):** saving a pipeline whose steps use snapshots copies them beside the
  file (`<name>_snapshots/<alias>.parquet`, with their SHA-256 in the pipeline's `datasets` section, checked
  by Core when it runs); the dialog warns about that and about `edit_cells` steps (they only fit data with
  the same cells). Applying such a pipeline imports its datasets as snapshots of the project (one with the
  same alias and content is reused; other content under the same alias is refused: `snapshot_conflict`).
- **Exporting data:** **Exportar → Datos…** writes the dataset with all its rows to a folder chosen in the
  in-app browser, as CSV, Excel (`.xlsx`), JSON (records) or Parquet, with Core `file_io.write_file` (the format
  comes from the extension). While an earlier step is being viewed, that state is exported and the dialog says
  which one. The file is not added to the project and the project is not marked unsaved. An existing file is
  replaced only after confirming; a source file of the project or its manifest is never replaced
  (`protected_file`). Data is written to a temporary file in the same folder first, so a failed export
  (`export_failed`) leaves any previous file untouched. Excel is the slowest writer (about 16 s for 48 614 rows
  × 24 columns, openpyxl); the others take well under a second for that size.
- **Code module (0.4):** code generation is its own module, **Código** (`/m/code`), next to
  Data Cleaning (user decision 2026-12-18; `../Base READMEs/DESIGN_GUIDE.md` section 6 placed a code panel and a
  Code tab inside Data Cleaning: Data Cleaning has no code view and no link to the module, which is opened from
  the modules menu on the project already loaded). It works on the dataset active in the workspace.
  - *Layout:* editor tabs over three columns, **Pasos | código | Vista previa**. *Pasos* numbers the source 0
    and the steps 1..n (disabled steps struck through, a failing step marked); choosing one shows the code and
    the first 50 rows of the state after it (the module's own choice, independent of Data Cleaning's history
    view). The preview can be folded; it starts folded on windows under 1 366 px wide, the columns tighten
    below that and the preview always folds under 1 100 px. The language, the preview choice and the edits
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
    left edge) and scrolled into view, and a sentence says which they are (*Paso 3: líneas 85–86 del código*).
    Core reports them per operation it ran (`CodeGenerator.step_spans`); the GUI gives each span the position of
    its step in the history, so a disabled step marks nothing and says so. Nothing is marked on hand-edited
    code, on the source, after a failing step, or with Core 0.8.
  - *Notebooks (Core >= 0.9):* **Exportar notebook…** writes the code of the state shown as a Jupyter notebook
    (`.ipynb`, Core `render_notebook`): a title, the setup cell (imports, helpers, reading the data), a heading
    and a code cell per step and the summary. Python kernel for the Python languages, IRkernel for R; T-SQL has
    none. It is made from the steps (hand edits are not included) and exported to the project's `scripts/`
    folder (not added to the list) or to another folder, replacing a file only after confirming. Like the
    `# Step N` comments of the scripts, its headings number the operations it contains: with a disabled step,
    the history's step 3 can be the notebook's step 2.
  - *Editor:* CodeMirror 6 (line numbers, undo, search with `Ctrl+F`, highlighting from the theme tokens
    `--code-*`). On the current state the generated code can be edited: the edit is never synced back to the
    steps, is marked *Editado a mano* (or as outdated once the steps change) and lasts until the app is closed;
    **Regenerar** discards it. An earlier state is shown read only. **Guardar como script…** writes the code to
    the project's `scripts/` folder (listed in the *Scripts* section and in the manifest
    `scripts: [{id, name, path, language, dataset, updated_at}]`) or exports it to another folder; an existing
    file is replaced only after confirming, and the file is written to a temporary file first.
  - *Scripts:* while the Code module is open, a script of the *Scripts* section opens in its own tab (arrow keys
    move between tabs, a dot marks unsaved edits, **×** closes the tab) and is saved back to its file
    (**Guardar script**). In other modules the section only lists the scripts. **×** in the section takes a
    script out of the list (the file is kept).
  - *Code from a project pipeline:* when the project has pipelines, **Origen del código** next to the title
    switches the generated code from the active dataset's steps to a saved pipeline, and **Aplicado a** chooses
    the dataset whose source file it reads (the active one at first). The pipeline's steps run on a temporary
    copy of that file, as **Aplicar pipeline** would, and the code, the step lines, the preview and the
    notebook/script exports follow it, step by step like a dataset. Nothing is saved: the dataset keeps its steps
    and the project does not change. Join/concat inputs are the pipeline's own copies (`pipelines/<name>_snapshots/`,
    checked with their SHA-256), else the project's snapshots. A step that fails on that data is marked and the
    code stops before it.
  - *Running scripts (user decision 2026-12-18):* **Ejecutar** in a script tab runs the saved file (**Guardar y
    ejecutar** saves the edits first) as a program of its own — the app's Python for `.py`, `Rscript` for `.R`
    (when R is installed; `DATABROOM_RSCRIPT` points to it), never inside the server — in the project folder,
    with a time limit (10 minutes by default; *Inicio > Ajustes*). SQL Server scripts do not run from the app.
    - *Trust:* the first run of a script on a computer asks for confirmation (path, what a script can do, a
      required "Confío en este script" box). The answer is kept on this computer, in the user config folder
      (`trusted_scripts.json`: absolute path → SHA-256 of the content), never in the project, so a project
      received from someone else carries no trust and a file changed outside the app asks again. Saving a
      trusted script from the app's editor keeps it trusted. (The approved plan placed `trusted_sha256` in the
      manifest; it moved to the user's computer for that reason.)
    - *Console:* below the columns, the output (stdout and stderr in order, the last 100 000 characters; the
      whole output is in `.databroom/logs/<run>.log`), how the run ended (finished, failed with its exit code,
      cancelled, stopped by the time limit) and **Cancelar ejecución**, which kills the script and every process
      it started. The status bar says which scripts are running. Closing the app stops them; up to four run at
      a time, one per script.
  - Verified: the pandas, polars and Databroom scripts of a history with a join through a snapshot, and of
    sources read with an encoding or from an Excel sheet, run on their own in a child process, give the same
    data as the app (`tests/test_code.py`); so do the cells of the exported notebooks run in order.
- **Choosing a module (0.4):** opening, creating or continuing a project (and a quick session) shows the window
  **Elige un módulo**: the module last used with the project is preselected (`manifest.ui.active_module`, saved
  as UI state, which does not mark the project as changed), arrow keys move the choice and Enter or a double
  click opens it; closing it stays on Home with the project loaded. **Home → Módulos** opens a module when a
  project is loaded, and the top bar switches modules keeping the project and the active dataset.
- **Reopening:** loaded data is never stored in the project. The first time a dataset is shown, it is rebuilt
  by reading its source and running its enabled steps in order (Core `execution.run_steps`); a moved source
  (`source_missing`) is reported in the table area, and a step that no longer applies is kept and marked as
  described above.

- **States in memory (0.4.1):** Core keeps the state after each step, so viewing or changing an earlier step,
  undo and a new dataset from a step start there; the source file is read once, when the dataset is opened.
  States share the columns a step does not change (polars; pandas from version 3). The active dataset's earlier
  states take at most 512 MB (`DATABROOM_GUI_STATE_MEMORY_MB`; `0` keeps none), besides its original data and
  its current state; over that the oldest are released, and computed again if they are needed (same result,
  slower). The other datasets keep only their original data and current state. Nothing is written to disk:
  `.databroom/cache/` is not used. `databroom-gui` starts with `MIMALLOC_PURGE_DELAY=0` (unless it is already
  set), so polars and pyarrow give freed memory back to the system sooner. After a whole dataset is processed the
  process still keeps part of it for later use.
- **Samples of large files (0.4.1):** a file with more than 1 000 000 rows opens with its first 100 000. The
  import dialog (files over 100 000 rows) and *Importar → Filas para trabajar…* choose how many, with a slider or
  by typing the number, and which: the first, the last or random ones, always in the order of the file. The
  choice is kept in the manifest (`datasets[].sample`: `rows`, `take` and, for random rows, the `seed` that gives
  the same ones again; without it the dataset loads every row, and GUI 0.4.0 ignores it). Every view says it
  shows a sample, how many rows and which ones.
  - *Every row* is used to export data, to generate code and notebooks (they depend on the data: types,
    categories), for the snapshots of join / concat, and with **Procesar todo**, which reports the real size, the
    columns that differ and the step that fails there, if any. It runs apart (the app goes on answering), one
    dataset at a time, and keeps the result but not the data. The whole dataset has to fit in memory meanwhile.
  - A step can work on the sample and fail on every row (a text further down in a numeric column): then an export
    writes nothing and the step is marked.
  - Cells are edited by position, so only where a sample's rows are at the same positions as in the whole dataset:
    the first rows, with steps that work row by row (a filter; not a sort).
  - Files whose rows cannot be counted without reading them whole (a JSON list) open whole.

Environment overrides: `DATABROOM_GUI_STATE_MEMORY_MB` (above) and, useful for tests, `DATABROOM_GUI_CONFIG_DIR`
and `DATABROOM_GUI_PROJECTS_DIR` (default `Documents/Databroom`).

### API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | status, GUI and Core versions, languages |
| `GET /api/operations?lang=es` | Core operation registry (`OperationSpec.describe()`) plus translated `title`/`description` (Core guides), parameter `help` and `deprecated_by` |
| `GET /api/project` | open project (path, temporary, dirty, summary, manifest, `undo` / `redo` counts per dataset, `issues`: failing step `{index, function, message, snapshot?}` or `null` per dataset already built, `snapshots`: per snapshot id `{used_by, origin_missing, outdated, file_missing, error}`, `snapshot_undo`: updates that can be undone, `samples`: per dataset that works on a sample `{rows, take, editable, full}`, `full` = the result on every row with the current steps `{rows, columns, source_rows, issue, differences}` or `null`) or `null` |
| `POST /api/projects` · `/api/projects/open` · `/api/projects/quick-session` | create / open / start (body may include `discard`) |
| `PATCH /api/project` · `POST /api/project/save` · `/save-as` · `/close` | rename, save, save quick session as project, close |
| `GET /api/projects/recent` · `POST /api/projects/recent/remove` | recent projects |
| `GET /api/fs/folders?path=&files=true&kind=` | subfolders (projects flagged), with `files=true` its importable data files (`kind=data`, default) or pipeline files (`kind=pipeline`, `*.json`), roots, shortcuts |
| `POST /api/datasets/import-preview` | the first 50 rows of a file `{path, sep?, sheet?, encoding?}` read by Core (nothing added): `columns`, `rows`, `shown_rows`, `limit`; delimited text adds `separator`, `detected_separator`, `encoding`; Excel adds `sheets`, `sheet` |
| `POST /api/datasets/count-rows` | `{path, sep?, sheet?, encoding?}` → `rows` of the file (`null`: only reading it whole would tell) and `sample_rows`, the sample it opens with unless told (`null`: whole) |
| `POST /api/datasets/import` | add a file `{path, copy, name, sep, sheet, encoding, sample?: {rows, take: first \| last \| random}}` to the open project; `rows: 0` = all; without `sample` the app decides |
| `GET /api/datasets/{id}/source-rows` · `PUT /api/datasets/{id}/sample` | rows of its source, like `count-rows` · `{rows, take}`: work on other rows of it (the steps run again; not undoable) |
| `POST /api/datasets/{id}/process-all` | run the steps of a dataset that works on a sample on every row; the result is in `samples` of the project state. Exports and code do the same: `step_failing_full` (409, `details`: `dataset`, `step`, `message`, `sample`) when a step fails there; code and exports add `sample` |
| `GET /api/datasets/{id}/preview?limit=200&at=` | first rows, full shape, column name / dtype / missing, engine, `issue` (failing step or `null`); `at=k` = the state after the first k steps (read-only) |
| `GET /api/datasets/{id}/rows?offset=&limit=&at=` | a window of rows (`limit` ≤ 1000) of the current state (or of `at`), with the row count |
| `GET /api/datasets/{id}/copy?offset=&limit=&columns=0,2&header=&at=` | a rectangle of the current state (or of `at`) as tab-separated text for the clipboard: `text`, `rows`, `columns`; at most 1 000 000 cells (`selection_too_large`, 413) |
| `GET /api/datasets/{id}/profile?at=` | schema and statistics of the current state (or of the state after `at` steps), computed on all the rows loaded: `rows`, `total_columns`, `missing`, `missing_percent`, `duplicate_rows`, `memory_bytes` and, per column, `dtype`, `category`, `missing`, `unique`, `min` / `max` / `mean` or `top` (five most frequent values, texts cut at 200 characters); `profile_failed` (422) |
| `POST /api/datasets/{id}/preview-step` | run `{function, args, kwargs}` on the first 1 000 rows without changing anything: result shape, columns, first 100 rows, `sampled` / `row_local` / `approximate`. With `mode: "edit", at: i` it runs on the state before step `i`, with `mode: "insert", at: i` on the state after `i` steps; both add `later` (Core `check_steps`: `ok` / `error` / `disabled` / `not_run` per step from `i`) |
| `POST /api/datasets/{id}/steps` | run a Core operation `{function, args, kwargs, index?, replace?}` and record it at the end, or inserted at `index` (the steps after it run again); with `replace` the steps from `index` on are removed instead (one undoable change). In `dataset` / `datasets` parameters (`join`, `concat`) a dataset id of the project is replaced by the alias of a snapshot of its current state (also in `PUT …/steps/{step_id}`, `branch` and, without writing a snapshot, `preview-step`) |
| `POST /api/datasets/{id}/edit-cells` | `{row, column, height?, width?, mode: edit \| paste \| clear, text?}` (positions): edit one cell, paste tab-separated text from the top-left cell (one value fills the selection) or empty the selection, as a Core `edit_cells` step on the current state (merged into a last step made in the table); errors `invalid_value` / `paste_out_of_bounds` (422) and `edit_too_large` (413) carry `details` |
| `POST /api/datasets/{id}/branch` | `{at, name?, step?: {function, args, kwargs}}`: a new dataset with the same source and a copy of the first `at` steps (plus `step`), placed after the original and made active; the response adds `dataset_id`; nothing is added when `step` fails (422) |
| `PUT /api/datasets/{id}/steps/{step_id}` | new parameters `{function, args, kwargs}` for a step, validated on the state before it; later steps run again |
| `PATCH /api/datasets/{id}/steps/{step_id}` | `{enabled}`: enable or disable a step |
| `POST /api/datasets/{id}/steps/{step_id}/move` | `{to}`: move a step (0-based position); `invalid_step_edit` (422) when out of range |
| `DELETE /api/datasets/{id}/steps/{step_id}` | remove a step (undoable) |
| `POST /api/datasets/{id}/export` | write `{folder, name, format: csv\|xlsx\|json\|parquet, at?, overwrite?}` with Core to `<folder>/<name>.<ext>` (current state, or the state after `at` steps); not added to the project; `file_exists` (409) unless `overwrite`, `protected_file` (409), `export_failed` (422); returns `written`, `rows`, `columns`, `at`, `steps` |
| `POST /api/pipelines` | save `{dataset_id, name, folder?, overwrite?}` as `<name>.json`: in the project's `pipelines/` (no `folder`) or exported; `file_exists` (409) unless `overwrite`; snapshots the steps use are copied to `<name>_snapshots/`; the response adds `written` (path) and `warnings` (`[{code: "snapshots", aliases} \| {code: "edit_cells", count}]`) |
| `POST /api/pipelines/apply` | append `{dataset_id, pipeline_id \| path}` to the dataset, run on the full data, all or nothing (`pipeline_failed`, `invalid_pipeline`, `no_steps`); the pipeline's datasets become snapshots (`snapshot_conflict`, `snapshot_failed`) |
| `POST /api/snapshots/{id}/update` · `/revert` · `DELETE /api/snapshots/{id}` | freeze the origin dataset's current state again (`origin_missing`, `input_failing`), undo the last update (`nothing_to_undo`), remove an unused snapshot (`snapshot_in_use` with `details.datasets`) |
| `GET /api/code/languages` | code languages: Core target `id` (`broom`, `pandas`, `polars`, `r`, `tsql`), `label`, file `extension`, `notebook` (a Jupyter notebook can be written: Core >= 0.9, not `tsql`), `runnable` (its scripts can run from the app: Python, R with Rscript) |
| `GET /api/datasets/{id}/code?language=broom&at=` | the script that rebuilds the current state (or the state after `at` steps) from its source: `code` (`""` with no step), `problems` `[{step, operation, reason}]` (steps the language cannot express: explicit stop), `notes` `[{code: "read_option", option, value}]`, `history_steps`, `issue`, `at`, `steps`, `label`, `extension`, `spans` `[{index, first, last}]` (script lines of each step that wrote code, `index` = position in the dataset's steps; `null` before Core 0.9); `invalid_language` (400), `code_failed` (422) |
| `POST /api/scripts/{id}/run` | run a project script in a child process `{timeout_seconds? (1–86400, default 600), trust_sha256?}` → the run; `untrusted` (409, `details.sha256`: send it back as `trust_sha256` once the user confirms), `not_runnable` (400), `rscript_missing` / `already_running` / `too_many_runs` (409), `not_found` (404) |
| `GET /api/runs` · `GET /api/runs/{id}` · `POST /api/runs/{id}/cancel` | runs of the app session, newest first `[{id, script_id, name, path, log, status, exit_code, started_at, ended_at, timeout, elapsed}]` (`status`: `running`, `succeeded`, `failed`, `cancelled`, `timed_out`) · one run with `output` (the last part) and `truncated` · stop it and what it started; `run_not_found` (404) |
| `GET /api/pipelines/{id}/code?dataset=&language=&at=` | the script that applies a project pipeline (its first `at` steps, or all) to the dataset's source, like `GET /datasets/{id}/code` plus `pipeline_id` and `pipeline_steps` `[{function, kwargs}]`; `spans`/`issue` index the pipeline's steps; nothing is saved; `pipeline_not_found` / `not_found` (404), `invalid_pipeline` (422: unreadable file, or one of its datasets missing or changed) |
| `GET /api/pipelines/{id}/preview?dataset=&limit=&at=` | first rows of that result, like `GET /datasets/{id}/preview` plus `pipeline_id` |
| `POST /api/pipelines/{id}/notebook` | that code as a Jupyter notebook `{dataset_id, language, name, at?, folder?, overwrite?}` → `{written}`, like `POST /datasets/{id}/notebook` |
| `POST /api/datasets/{id}/notebook` | write `{language, name, at?, folder?, overwrite?}` as a Jupyter notebook `<name>.ipynb` in the project's `scripts/` (not listed) or exported to `folder` → `{written}`; nothing in the project changes; `notebook_unavailable` / `invalid_language` (400), `not_found` (404), `file_exists` (409), `no_steps` / `code_failed` (422) |
| `POST /api/scripts` · `GET` / `DELETE /api/scripts/{id}` | write `{name, language, code, dataset_id?, folder?, overwrite?}` as `<name><ext>` in the project's `scripts/` (listed) or exported (`file_exists` 409 unless `overwrite`; response adds `written`) · read a project script `{script, code}` · take it out of the list (file kept); `script_not_found` (404) |
| `POST /api/datasets/{id}/undo` · `/redo` | undo the last history change (kept to be redone) · redo it; `nothing_to_undo` / `nothing_to_redo` (409) |
| `DELETE /api/datasets/{id}` · `POST /api/project/active-dataset` | remove a dataset (its file is kept) · remember the active one |
| `POST /api/project/active-module` | remember the module last used `{module_id}` (UI state, not marked as a change; `invalid_module` 400) |
| `GET /api/docs` | OpenAPI UI |

Errors are `{"detail": {"code", "message", "path"}}`; the frontend translates `code` (`errors.<code>`).

### Local-only protections

The server binds to `127.0.0.1`, accepts only loopback `Host` headers (blocks DNS rebinding) and requires
the `X-Databroom-Client: 1` header on writes (other origins cannot send it without a CORS preflight, and no
origin is allowed). The browser lists folder names and data-file names and sizes; it never returns file contents.

## Development

Requirements: Python ≥ 3.10, Node.js ≥ 20 (only for development; end users get the compiled frontend).

```bash
# Python (Core as an editable sibling checkout)
python -m venv .venv
.venv/Scripts/python -m pip install -e ../databroom_core -e ".[dev]"   # Windows
# .venv/bin/python -m pip install -e ../databroom_core -e ".[dev]"     # macOS / Linux

# Frontend
cd frontend
npm install
```

Run in two terminals (step-by-step guide in Spanish: [TESTING.md](TESTING.md)):

```bash
.venv/Scripts/databroom-gui --no-browser     # API on http://127.0.0.1:8765
cd frontend && npm run dev                    # Vite on http://localhost:5173, proxies /api to 8765
```

Or build the frontend once and use only the Python server:

```bash
cd frontend && npm run build                  # writes src/databroom_gui/static/
.venv/Scripts/databroom-gui                   # opens http://127.0.0.1:8765/
```

### Tests

```bash
.venv/Scripts/python -m pytest                # backend
cd frontend && npm run typecheck && npm test  # frontend (Vitest + Testing Library)
```

## Installation

```bash
pip install databroom-gui      # once published; pulls databroom (Core) >=0.9,<0.10
databroom-gui                  # starts the local server and opens http://127.0.0.1:8765/
databroom-gui --port 9000 --no-browser
```

End users need only Python ≥ 3.10: the wheel ships the compiled frontend, Node.js is not required.

## Packaging

```bash
.venv/Scripts/python tools/build_dist.py   # npm ci + npm run build + sdist/wheel in dist/
```

The script fails when the wheel lacks `static/index.html` or any asset it references (a wheel built
without the frontend would install a server with no UI). v0.1.0, v0.2.0, v0.3.0 and v0.4.0 were verified by installing the Core and GUI
wheels in a clean virtual environment (Python 3.12, no Node.js, no Streamlit) and importing, transforming,
saving and reopening a project from the installed application. See `TESTING.md`.

## License

MIT
