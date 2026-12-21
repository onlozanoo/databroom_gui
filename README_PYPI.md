# Databroom GUI

A local workspace to explore, clean and transform data with
[Databroom](https://pypi.org/project/databroom/). It runs on your machine: a small local server opens the app
in your browser, your files never leave your computer, and every change is recorded as a reproducible
Databroom step.

```bash
pip install databroom-gui
databroom-gui                       # opens http://127.0.0.1:8765/
databroom-gui --port 9000 --no-browser
```

Python 3.10 or newer. The package ships the compiled web app: Node.js is not needed.

## What you can do (0.4)

- **Projects**: a folder with a `project.broom.json` manifest that keeps references and steps, never copies
  of your data (unless you choose to copy the files in). Quick sessions for one-off work.
- **Import** CSV / TSV / TXT (separator and encoding, with a preview), Excel (sheet), JSON, Parquet and (0.4.2)
  pickle files, which are read only after you confirm that you trust the file, once, and kept in the project as
  Parquet. Each dataset has its engine (automatic, pandas or polars); the default is in Settings. (0.4.3) Change the
  read options of an imported dataset later (separator, encoding, sheet, rows, engine): its steps are kept and run
  again. When polars cannot read a file directly, a notice says why and offers a Parquet copy in the project.
- **Explore** large tables (virtualized grid, type and missing values per column), select ranges, copy
  them to Excel or Sheets.
- **Profile and Schema** (0.4.1): missing cells, duplicate rows and memory; per column, its distinct values and its
  minimum, maximum and mean or its most frequent values.
- **Large files** (0.4.1): a file with more than 1,000,000 rows opens with its first 100,000. Choose how many, and
  whether they are the first, the last or random ones. The app always says it shows a sample; exports, code and
  combined datasets use every row, and **Process all** tells what the whole file gives.
- **Clean and transform** with the cleaning and transformation operations of the Databroom catalog,
  through forms with a live preview on a sample before running on all rows.
- **Edit cells directly and paste** from a spreadsheet: each change is a reproducible `edit_cells` step that
  fails loudly, instead of editing the wrong cell, when earlier steps change the data.
- **Manage the history**: edit, reorder (drag or keyboard), disable, insert or remove steps; view any
  earlier state and replace the later steps or start a new dataset from it. A change that breaks a later
  step keeps and marks that step: nothing is lost silently. Undo / redo.
- **Combine datasets** (join, concat): the other dataset is frozen as a Parquet snapshot (checked by
  SHA-256), with an *outdated* warning and an undoable update when its source changes.
- **Pipelines**: save the steps as a Databroom pipeline (snapshots travel with it) and apply them to other
  data; export the result as CSV, Excel, JSON or Parquet.
- **Code** (a module of its own): the script that rebuilds any dataset state in Python (Databroom, pandas,
  polars), R or SQL Server, with the lines of the chosen step marked and a preview of the data at that step;
  steps a language cannot express are listed, never rewritten. Edit it, copy it, save it as a project script
  or export it as a Jupyter notebook. Generate the code of a saved pipeline applied to any dataset's source.
- **Run scripts** of the project (Python, and R when Rscript is installed) as separate programs, after
  confirming you trust them: their output in a console, a time limit, and Cancel.
- **Your own operations** (0.4.2): write a Python function in the Code module (its parameters make the form), try it
  on up to 1,000 rows and use it in Data Cleaning like any operation; its code goes into the Python scripts. Or save
  several steps as one **macro**, without code. Keep them in the project and in your personal library.
- **Recovery** (0.4.2): changes not yet saved go to a recovery copy, and after an unexpected close Home offers to
  recover or discard them; (0.4.3) also the text not yet saved in the Code module's tabs, and what you could undo and
  redo. **Continue** opens the last project where you left it.
- Opening a project asks which module to open (Data Cleaning or Code).
- Spanish and English, light and dark themes.

## Compatibility

| databroom-gui | databroom (Core) |
|---|---|
| 0.4.3 | `>=0.9.2,<0.10` |
| 0.4.2 | `>=0.9.2,<0.10` |
| 0.4.1 | `>=0.9.1,<0.10` |
| 0.4.0 | `>=0.9,<0.10` |
| 0.3.x | `>=0.8,<0.9` |

GUI 0.3 and later write projects in format v2 (projects from 0.1 / 0.2 open and are migrated).

## Privacy and security

The server binds to `127.0.0.1` only, accepts loopback `Host` headers only (blocks DNS rebinding) and
requires a custom header on every write, so other web pages cannot drive it. No telemetry. Project scripts run
only after you confirm that you trust them on this computer; a project received from someone else carries no
trust, and a script changed outside the app asks again. The same goes for an own operation whose code was not
written in the app on this computer; it runs in a separate process, which is not a sandbox. Pickle files are read only
after you confirm that you trust them.

## Links

- Source, documentation and issues: <https://github.com/onlozanoo/databroom_gui>
- Databroom Core, the parallel project this app is built on (engine, API, CLI, code generation):
  <https://github.com/onlozanoo/databroom_core>

MIT license.
