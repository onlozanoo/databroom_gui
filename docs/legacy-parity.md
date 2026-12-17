# Parity with the legacy Streamlit GUI

Inventory of what the Streamlit GUI shipped with Databroom Core (`databroom.gui`, Core 0.7.x) offers and where
each feature stands in Databroom GUI. It backs the v0.2.0 closing criterion ("replace the basic cleaning tasks
of Streamlit") and is the starting point of the full parity check planned for v0.4.0.

Last reviewed: 2026-12-17, for GUI 0.2.0 (Core 0.7.1).

Legend: ✅ covered · ⚠️ partly covered · ❌ not yet · ⛔ left out on purpose

## Inventory

| Legacy feature (Streamlit) | Databroom GUI 0.2.0 | Planned |
|---|---|---|
| Import CSV / TSV / TXT, Excel (sheet), JSON, Parquet | ✅ in-app file browser, linked or copied into the project | — |
| Separator presets and custom separator; encoding (utf-8, latin-1, cp1252) | ✅ any single symbol or `\t`; same encodings; automatic = UTF-8 with Core's latin-1 fallback | — |
| Preview of the first rows before loading | ✅ first 50 rows, live while options change; detected separator suggested | — |
| Excel sheet chosen from the workbook | ✅ | — |
| Pickle with "I trust this file" | ⛔ not offered (loading a pickle can run code) | pending user decision |
| Engine choice on import (auto / pandas / polars) | ⚠️ always automatic (Core picks by file size); no control in the UI | preferences, v0.4.0 |
| Current data: table with dtype in headers, rows, columns, engine | ✅ virtualized full table, dtype and missing count per column, status bar | — |
| Metrics: missing %, memory usage | ❌ | Profile, v0.4.0 |
| Operations: Clean All (with confirmation), promote headers, rename, reorder (drag), drop / keep columns, clean columns / rows, remove empty rows | ✅ all 43 transform operations of the Core catalog through declarative modals with step preview (reorder via ordered column list, no drag) | — |
| Join / concat with additional datasets | ❌ (several datasets per project exist; integration operations not offered) | merge / concat modals and snapshots, v0.3.0 |
| Validation (validate, reconcile) and its results tab | ❌ | Data Validation module, 1.4.0 |
| Step back (undo) | ✅ undo plus redo and non-destructive history navigation | — |
| Reset to original | ⚠️ the source (step 0) can be viewed read-only; no one-click reset | replace later steps from a historical state, v0.3.0 |
| Reload Broom (developer helper) | ⛔ not needed (operations come from the Core registry at start) | — |
| History list and pipeline load / save | ✅ steps panel; pipelines saved in the project or exported, applied from the project or a file (all or nothing) | — |
| Download cleaned data (CSV, Parquet) | ✅ written to a chosen folder as CSV, Excel, JSON or Parquet, current or viewed state | — |
| Export code (Databroom, pandas, polars, R, T-SQL) | ❌ | code panel and editor, v0.4.0 |
| Data info (ydata-profiling report) | ❌ | Profile v0.4.0; Data Profiling module 1.2.0 |
| Convert to Parquet / Parquet bridge notice | ❌ | cache and snapshots, v0.4.0 |
| "Learn" tab (guided demo of every operation) | ❌ not in the GUI roadmap | pending user decision |
| Spanish / English | ✅ plus light / dark / system theme | — |

## Conclusion for v0.2.0

The basic cleaning flow is covered end to end: import (with preview and read options), inspect, transform with
any catalog operation, undo / redo and history, reusable pipelines, and export of the processed data. Every
remaining gap is scheduled in the roadmap (v0.3.0, v0.4.0, 1.x) except two items that need a decision from the
user: pickle import and the "Learn" tab.
