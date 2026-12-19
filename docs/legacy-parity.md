# Parity with the legacy Streamlit GUI

Inventory of what the Streamlit GUI shipped with Databroom Core (`databroom.gui`, Core 0.7.x) offers and where
each feature stands in Databroom GUI. It backed the v0.2.0 closing criterion ("replace the basic cleaning tasks
of Streamlit"), is kept up to date at each release and is the starting point of the full parity check planned
for v0.4.0.

Last reviewed: 2026-12-18, for GUI 0.3.0 (Core 0.8.0).

Legend: ✅ covered · ⚠️ partly covered · ❌ not yet · ⛔ left out on purpose

## Inventory

| Legacy feature (Streamlit) | Databroom GUI 0.3.0 | Planned |
|---|---|---|
| Import CSV / TSV / TXT, Excel (sheet), JSON, Parquet | ✅ in-app file browser, linked or copied into the project | — |
| Separator presets and custom separator; encoding (utf-8, latin-1, cp1252) | ✅ any single symbol or `\t`; same encodings; automatic = UTF-8 with Core's latin-1 fallback | — |
| Preview of the first rows before loading | ✅ first 50 rows, live while options change; detected separator suggested | — |
| Excel sheet chosen from the workbook | ✅ | — |
| Pickle with "I trust this file" | ❌ not offered yet (loading a pickle can run code) | v0.4.0, with a warning and an explicit "I trust this file" confirmation (user decision 2026-12-18) |
| Engine choice on import (auto / pandas / polars) | ⚠️ always automatic (Core picks by file size); no control in the UI | preferences, v0.4.0 |
| Current data: table with dtype in headers, rows, columns, engine | ✅ virtualized full table, dtype and missing count per column, status bar; since 0.3 range selection, keyboard, copy, direct cell editing and paste (recorded as reproducible `edit_cells` steps) and context menus | — |
| Metrics: missing %, memory usage | ❌ | Profile, v0.4.0 |
| Operations: Clean All (with confirmation), promote headers, rename, reorder (drag), drop / keep columns, clean columns / rows, remove empty rows | ✅ all transform operations of the Core catalog through declarative modals with step preview (column order via an ordered list, no drag of columns) | — |
| Join / concat with additional datasets | ✅ **Combinar** menu with the other datasets of the project; the input is frozen as a Parquet snapshot (SHA-256 checked), *Snapshots* panel with outdated warning, update (undoable) and removal | — |
| Validation (validate, reconcile) and its results tab | ❌ | Data Validation module, 1.4.0 |
| Step back (undo) | ✅ undo plus redo and non-destructive history navigation; since 0.3 steps are edited, reordered (drag or keyboard), disabled, removed and inserted, and a change that breaks a later step keeps and marks it | — |
| Reset to original | ✅ from the source (step 0): **Reemplazar los pasos siguientes** with a new step (confirmed, undoable) or **Nuevo dataset desde aquí** (keeps the original history); no one-click destructive reset, on purpose | — |
| Reload Broom (developer helper) | ⛔ not needed (operations come from the Core registry at start) | — |
| History list and pipeline load / save | ✅ steps panel; pipelines saved in the project or exported, applied from the project or a file (all or nothing); pipelines that use snapshots carry them beside the file, with a warning (also for cell edits) | — |
| Download cleaned data (CSV, Parquet) | ✅ written to a chosen folder as CSV, Excel, JSON or Parquet, current or viewed state | — |
| Export code (Databroom, pandas, polars, R, T-SQL) | ✅ since 0.4 (in development): the **Código** module (same five languages, untranslatable steps listed, steps | code | preview), editable, copied or saved as a script in the project or another folder; it is a module of its own, not part of Data Cleaning (user decision 2026-12-18) | — |
| Data info (ydata-profiling report) | ❌ | Profile v0.4.0; Data Profiling module 1.2.0 |
| Convert to Parquet / Parquet bridge notice | ❌ (snapshots of join / concat inputs are Parquet since 0.3) | cache, v0.4.0 |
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
