# Parity with the legacy Streamlit GUI

Inventory of what the Streamlit GUI shipped with Databroom Core (`databroom.gui`, Core 0.7.x to 0.9.x, retired in Core
1.0) offered and where each feature stands in Databroom GUI. It backed the v0.2.0 closing criterion ("replace the basic cleaning tasks
of Streamlit"), is kept up to date at each release and records the full parity check of v0.4.2, the last item of the
v0.4 roadmap (0.4.0 and 0.4.1 were released before it by the user's decisions of 2026-12-19 and 2026-12-20).

Last reviewed: 2026-12-25, for GUI 1.0.2 (Core 1.0.2); Core retired the Streamlit interface in 1.0.0 (see the
conclusion for v1.0.0). The two differences that the full check of 0.4.2 left without a version were closed in 0.4.3. The full check of 0.4.2 was made against the legacy code
(`databroom/gui/app.py` and `components/`: import, controls, operations, catalog, additional datasets, tabs and the
Learn tab).

Legend: ✅ covered · ⚠️ partly covered · ❌ not yet · ⛔ left out on purpose

## Inventory

| Legacy feature (Streamlit) | Databroom GUI 1.0.2 | Planned |
|---|---|---|
| Import CSV / TSV / TXT, Excel (sheet), JSON, Parquet | ✅ in-app file browser, linked or copied into the project | — |
| Separator presets and custom separator; encoding (utf-8, latin-1, cp1252) | ✅ any single symbol or `\t`; same encodings; automatic = UTF-8 with Core's latin-1 fallback | — |
| Preview of the first rows before loading | ✅ first 50 rows, live while options change; detected separator suggested | — |
| Excel sheet chosen from the workbook | ✅ | — |
| Re-configure the import of the loaded file (other separator or encoding; the steps are dropped) | ✅ since 0.4.3: *Import → Read options…* changes the separator, encoding, sheet, rows and engine with the import preview; unlike the legacy GUI the steps are kept and run again (one that fails is kept and marked), and the change is undoable | — |
| Pickle with "I trust this file" | ✅ since 0.4.2: a warning and an explicit "I trust this file" confirmation, nothing is read before it; the file is read once in a separate process and kept in the project as Parquet, columns of mixed types as text (with a notice) | — |
| Engine choice on import (auto / pandas / polars) | ✅ since 0.4.2: in the import dialog, stored per dataset and shown in the Code module's context; the default is a preference in Settings | — |
| Current data: table with dtype in headers, rows, columns, engine | ✅ virtualized full table, dtype and missing count per column, status bar; since 0.3 range selection, keyboard, copy, direct cell editing and paste (recorded as reproducible `edit_cells` steps) and context menus; since 1.0.1 rows removed by hand (`remove_rows`) | — |
| Metrics: missing %, memory usage | ✅ since 0.4.1: **Profile** tab, plus duplicate rows | — |
| Operations: Clean All (with confirmation), promote headers, rename, reorder (drag), drop / keep columns, clean columns / rows, remove empty rows | ✅ all transform operations of the Core catalog through declarative modals with step preview (column order via an ordered list, no drag of columns) | — |
| Join / concat with additional datasets (registered by alias, pickles with a confirmation) | ✅ **Combine** menu with the other datasets of the project (any imported file, pickles included since 0.4.2); the input is frozen as a Parquet snapshot (SHA-256 checked), *Snapshots* panel with outdated warning, update (undoable) and removal | — |
| Validation (validate, reconcile) and its results tab | ⚠️ since 1.0.2 as steps of the Pipeline Builder (*Checks*), with their table of results; not in Data Cleaning | Data Validation module |
| Step back (undo) | ✅ undo plus redo and non-destructive history navigation; since 0.3 steps are edited, reordered (drag or keyboard), disabled, removed and inserted, and a change that breaks a later step keeps and marks it | — |
| Reset to original | ✅ from the source (step 0): **Replace the next steps** with a new step (confirmed, undoable) or **New dataset from here** (keeps the original history); no one-click destructive reset, on purpose | — |
| Reload Broom (developer helper) | ⛔ not needed (operations come from the Core registry at start) | — |
| History list and pipeline load / save | ✅ steps panel; pipelines saved in the project or exported, applied from the project or a file (all or nothing); pipelines that use snapshots carry them beside the file, with a warning (also for cell edits) | — |
| Download cleaned data (CSV, Parquet) | ✅ written to a chosen folder as CSV, Excel, JSON or Parquet, current or viewed state | — |
| Export code (Databroom, pandas, polars, R, T-SQL) | ✅ since 0.4: the **Code** module (same five languages, untranslatable steps listed, steps \| code \| preview with the chosen step's lines marked), editable, copied, saved as a project script or exported to another folder, exported as a Jupyter notebook, also for a saved pipeline applied to any dataset; project scripts run in their own process with a console and Cancel. It is a module of its own, not part of Data Cleaning (user decision 2026-12-18) | — |
| Data info (ydata-profiling report) | ⚠️ since 0.4.1 the **Profile** and **Schema** tabs give types, missing, distinct and most frequent values, minimum, maximum and mean, on all the rows loaded; no distributions, correlations or outliers | Data Profiling module 1.2.0 |
| Convert the original or the cleaned data to Parquet | ✅ **Export → Data** writes Parquet of the source (step 0) or of any state; snapshots of join / concat inputs are Parquet since 0.3 and imported pickles since 0.4.2 | — |
| Notice when polars cannot read a file directly (read with pandas through a temporary Parquet), with a download of that Parquet | ✅ since 0.4.3: Data Cleaning shows a notice with the reason (and the Code module's source section), and **Save a Parquet copy in the project** keeps that Parquet in `datasets/` and reads it directly from then on (undoable); **Export → Data** also writes Parquet anywhere | — |
| "Learn" tab (guided demo of every operation) | ⛔ out of scope (user decision 2026-12-18); the operation modals keep their descriptions and parameter help from Core's guides | — |
| Spanish / English | ✅ plus light / dark / system theme | — |

## Conclusion for v0.2.0

The basic cleaning flow is covered end to end: import (with preview and read options), inspect, transform with
any catalog operation, undo / redo and history, reusable pipelines, and export of the processed data. Every
remaining gap is scheduled in the roadmap (v0.3.0, v0.4.0, 1.x) except two items that need a decision from the
user: pickle import and the "Learn" tab.

## Conclusion for v0.3.0

The two gaps scheduled for v0.3.0 are closed: join / concat with other datasets (with snapshots) and going back
to the original data (from the source state, without losing the history). Every other gap keeps its roadmap
version (v0.4.0, 1.x); pickle import and the "Learn" tab still need a decision from the user.

## Conclusion for v0.4.0

Code export, the remaining gap scheduled for v0.4.0 that this release covers, is closed and goes further than
the legacy GUI (step lines, notebooks, pipeline code, running scripts). The user decided on 2026-12-19 to release
v0.4.0 before the rest of its roadmap, so the full parity check is not part of this release: the gaps above
marked v0.4.1 (pickle import, engine choice, metrics and profile, Parquet conversion) move to GUI 0.4.1 with
Core 0.9.1, where the parity check closes. The "Learn" tab stays out of scope.

## Conclusion for v0.4.1

Metrics (missing, memory) are covered by the **Profile** tab, and the data info report partly (the rest belongs to the
Data Profiling module, 1.2.0). Large files, which the legacy GUI always loaded whole, open as a sample that is never
presented as the full result. The user decided on 2026-12-20 to release v0.4.1 with this part: pickle import, engine
choice and the full parity check move to v0.4.2. A cache on disk was left out of 0.4.1; files can be
converted with `databroom convert` (Core).

## Conclusion for v0.4.2 (full parity check)

Every feature of the legacy code was checked against the app. Pickle import and the engine choice, the last gaps
scheduled for 0.4.x, are closed, so the basic and advanced cleaning flows of the legacy GUI are covered. What remains:

- Scheduled in the roadmap: validation and its results (Data Validation, 1.4.0) and the distributions, correlations
  and outliers of the data info report (Data Profiling, 1.2.0).
- Two small differences without a version, for the user to decide: changing the read options of a dataset already
  imported, and a notice when polars cannot read a file directly.
- Left out on purpose: the "Learn" tab and "Reload Broom".

Beyond the legacy GUI: projects with a recovery copy of unsaved changes, a full editable table, editable history,
snapshots, the Code module, project scripts and the user's own operations (Python functions and macros), which run in
a separate process after a confirmation. This check is the parity verification that the v0.4 roadmap asks for; retiring
Streamlit belongs to Core 1.0 and is not decided here.

## Conclusion for v0.4.3

The user decided on 2026-12-21 to include the two differences in this version. Both are closed: **Import → Read
options…** changes how an imported dataset is read and, unlike the legacy GUI, keeps its steps; and a notice says when
polars could not read a file directly, with a Parquet copy in the project instead of the legacy download. What remains
is what the 0.4.2 conclusion lists as scheduled (Data Validation 1.4.0, Data Profiling 1.2.0) or left out on purpose
(the "Learn" tab, which Core keeps as `databroom list <op> --demo`, and "Reload Broom").

## Conclusion for v1.0.0

Core 1.0 retires the Streamlit interface (user decision of 2026-12-21): `pip install "databroom[gui]"` installs
Databroom GUI 1.x and `databroom gui [--port] [--no-browser]` opens it. Core's `docs/migrating-from-streamlit.md`
takes from this inventory where each feature went. The coverage does not change from 0.4.3: every feature of the
legacy GUI is here, or scheduled (validation and its results, Data Validation 1.4.0; distributions, correlations and
outliers, Data Profiling 1.2.0), or left out on purpose (the "Learn" tab, kept by Core as `databroom list <op> --demo`,
and "Reload Broom", which the app does not need).

## Conclusion for v1.0.1

No feature of the legacy GUI changes state. 1.0.1 adds three it never had: importing a whole folder, removing rows by
hand in the table and describing each step in Markdown. They need Core 1.0.1. The layout changes too (interface size,
adjustable workspace panel, modules in a menu, notices at the right edge; see *Window* in [reference.md](reference.md)).
It departs from the design guide in one point, asked for by the user on 2026-12-22: the workspace panel can be wider
than its 220 to 260 px.

## Conclusion for v1.0.2

One feature of the legacy GUI is partly here now: the `validate` and `reconcile` operations, and the table of results they
leave, are steps of the Pipeline Builder (*Checks*). Data Cleaning still does not offer them, and comparing two datasets
value by value is for the Data Validation module. Pipeline Builder itself, the bundles and the guides have no equivalent in
the legacy GUI. They need Core 1.0.2.
