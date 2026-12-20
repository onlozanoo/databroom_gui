# Parity with the legacy Streamlit GUI

Inventory of what the Streamlit GUI shipped with Databroom Core (`databroom.gui`, Core 0.7.x) offers and where
each feature stands in Databroom GUI. It backed the v0.2.0 closing criterion ("replace the basic cleaning tasks
of Streamlit"), is kept up to date at each release and is the starting point of the full parity check, planned
for v0.4.2 (0.4.0 and 0.4.1 were released before the rest of the v0.4 roadmap by the user's decisions of 2026-12-19
and 2026-12-20).

Last reviewed: 2026-12-20, for GUI 0.4.1 (Core 0.9.1).

Legend: ✅ covered · ⚠️ partly covered · ❌ not yet · ⛔ left out on purpose

## Inventory

| Legacy feature (Streamlit) | Databroom GUI 0.4.1 | Planned |
|---|---|---|
| Import CSV / TSV / TXT, Excel (sheet), JSON, Parquet | ✅ in-app file browser, linked or copied into the project | — |
| Separator presets and custom separator; encoding (utf-8, latin-1, cp1252) | ✅ any single symbol or `\t`; same encodings; automatic = UTF-8 with Core's latin-1 fallback | — |
| Preview of the first rows before loading | ✅ first 50 rows, live while options change; detected separator suggested | — |
| Excel sheet chosen from the workbook | ✅ | — |
| Pickle with "I trust this file" | ❌ not offered yet (loading a pickle can run code) | v0.4.2, with a warning and an explicit "I trust this file" confirmation (user decision 2026-12-18) |
| Engine choice on import (auto / pandas / polars) | ⚠️ always automatic (Core picks by file size); no control in the UI | preferences, v0.4.2 |
| Current data: table with dtype in headers, rows, columns, engine | ✅ virtualized full table, dtype and missing count per column, status bar; since 0.3 range selection, keyboard, copy, direct cell editing and paste (recorded as reproducible `edit_cells` steps) and context menus | — |
| Metrics: missing %, memory usage | ✅ since 0.4.1: **Perfil** tab, plus duplicate rows | — |
| Operations: Clean All (with confirmation), promote headers, rename, reorder (drag), drop / keep columns, clean columns / rows, remove empty rows | ✅ all transform operations of the Core catalog through declarative modals with step preview (column order via an ordered list, no drag of columns) | — |
| Join / concat with additional datasets | ✅ **Combinar** menu with the other datasets of the project; the input is frozen as a Parquet snapshot (SHA-256 checked), *Snapshots* panel with outdated warning, update (undoable) and removal | — |
| Validation (validate, reconcile) and its results tab | ❌ | Data Validation module, 1.4.0 |
| Step back (undo) | ✅ undo plus redo and non-destructive history navigation; since 0.3 steps are edited, reordered (drag or keyboard), disabled, removed and inserted, and a change that breaks a later step keeps and marks it | — |
| Reset to original | ✅ from the source (step 0): **Reemplazar los pasos siguientes** with a new step (confirmed, undoable) or **Nuevo dataset desde aquí** (keeps the original history); no one-click destructive reset, on purpose | — |
| Reload Broom (developer helper) | ⛔ not needed (operations come from the Core registry at start) | — |
| History list and pipeline load / save | ✅ steps panel; pipelines saved in the project or exported, applied from the project or a file (all or nothing); pipelines that use snapshots carry them beside the file, with a warning (also for cell edits) | — |
| Download cleaned data (CSV, Parquet) | ✅ written to a chosen folder as CSV, Excel, JSON or Parquet, current or viewed state | — |
| Export code (Databroom, pandas, polars, R, T-SQL) | ✅ since 0.4: the **Código** module (same five languages, untranslatable steps listed, steps \| code \| preview with the chosen step's lines marked), editable, copied, saved as a project script or exported to another folder, exported as a Jupyter notebook, also for a saved pipeline applied to any dataset; project scripts run in their own process with a console and Cancel. It is a module of its own, not part of Data Cleaning (user decision 2026-12-18) | — |
| Data info (ydata-profiling report) | ⚠️ since 0.4.1 the **Perfil** and **Esquema** tabs give types, missing, distinct and most frequent values, minimum, maximum and mean, on all the rows loaded; no distributions, correlations or outliers | Data Profiling module 1.2.0 |
| Convert to Parquet / Parquet bridge notice | ❌ (snapshots of join / concat inputs are Parquet since 0.3) | left out of 0.4.1, which keeps states in memory and opens large files as a sample |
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
