# Databroom GUI

A local workspace to explore, clean and transform data with
[Databroom](https://pypi.org/project/databroom/). It runs on your machine: a small local server opens the app
in your browser, your files never leave your computer, and every change is recorded as a reproducible
Databroom step.

```bash
pip install databroom-gui           # or: pip install "databroom[gui]"
databroom-gui                       # opens http://127.0.0.1:8765/ (from Core: databroom gui)
databroom-gui --port 9000 --no-browser
```

Python 3.10 or newer. The package ships the compiled web app: Node.js is not needed.

## What's new in 1.0.1

Whole folders, rows removed by hand, steps that explain themselves, and more room for the data (it needs Databroom
Core 1.0.1):

- **Import a whole folder**: see the files it has that can be imported, subfolders too, choose which ones, and set how
  they are read once for all the files of a type, or one by one. Files separated in another way are marked, and one that
  cannot be read does not stop the others.
- **Remove rows in the table**: choose them one by one with `Ctrl` + click on their numbers, or in groups, and remove them
  with the menu or `Ctrl+Delete`. It is a step with their positions, so it can be undone and repeated anywhere. If
  something before it changes, the app asks you to check the rows.
- **Describe each step in Markdown**: why it is there, with its format. It goes into the generated code as a comment and
  into notebooks as a text cell between the title of the step and its code.
- **Interface size**: on screens up to 960 px high everything is drawn smaller (90 %, or 80 % up to 800 px), so a 720p
  screen fits what a 1080p one does. *Settings* can fix it at 100, 90 or 80 %.
- **A workspace panel of adjustable width**: drag its edge, or use the keyboard; a double click resets it.
- **Modules in a menu** that drops from the top bar over the screen and describes the module under the pointer.
- **Notices that take no room**: that a dataset works on a sample, or that Polars could not read its file, is a tab at
  the right edge that opens over the table. The status bar still says when a sample is shown.
- **Fixed**: pressing *Export*, *Save* or *Choose* while the folder you had just gone to was still being read wrote the
  file in the folder before it. A path pasted while the first folder was being read was added to the one that appeared.
  Closing a dialog gives the focus back to the button that opened it, and *New dataset* opened from a step's menu starts
  on its name. The text of missing values in a selected
  column's header has enough contrast.

## What's new in 1.0

The first stable version, with Databroom Core 1.0.

- **A stable project format**: `project.broom.json` is documented (`docs/project-format.md`, with a JSON Schema),
  every 1.x opens the projects of every earlier version, keys it does not know are kept, and the manifest a save
  replaces stays as `.databroom/project.broom.json.bak`. Every write of the app is atomic.
- **Long work runs as a task**: importing, applying a step to every row, **Process all**, exporting and converting
  pickles answer at once and show in the status bar, with Cancel; the page never waits on a request.
- **Databroom Core 1.x through its public API only**, so any Core 1.x works. Core 1.0 retires its Streamlit
  interface: `pip install "databroom[gui]"` installs this app and `databroom gui` opens it. In automatic mode, Core
  1.0 opens Excel files with polars.
- **Tested end to end**: journeys in a real browser (Playwright) in English and Spanish, light and dark, with
  accessibility checks (axe on every screen, text contrast, a journey with the keyboard alone, 1280 px width).
- **Faster to open**: the code editor loads the first time it is needed, so the page loads about a third less.
  Measured with a million rows: opening, scrolling, a step, the profile and reopening a project take about a second.

## What you can do

- **Projects**: a folder with a `project.broom.json` manifest that keeps references and steps, never copies
  of your data (unless you choose to copy the files in). Quick sessions for one-off work.
- **Import** CSV / TSV / TXT (separator and encoding, with a preview), Excel (sheet), JSON, Parquet and
  pickle files, which are read only after you confirm that you trust the file, once, and kept in the project as
  Parquet. Each dataset has its engine (automatic, pandas or polars); the default is in Settings. Change the
  read options of an imported dataset later (separator, encoding, sheet, rows, engine): its steps are kept and run
  again. When polars cannot read a file directly, a notice says why and offers a Parquet copy in the project.
- **Import a whole folder**: choose among the files found (subfolders too), with one configuration for all the files
  of a type or one for each file.
- **Explore** large tables (virtualized grid, type and missing values per column), select ranges, copy
  them to Excel or Sheets.
- **Profile and Schema**: missing cells, duplicate rows and memory; per column, its distinct values and its
  minimum, maximum and mean or its most frequent values.
- **Large files**: a file with more than 1,000,000 rows opens with its first 100,000. Choose how many, and
  whether they are the first, the last or random ones. The app always says it shows a sample; exports, code and
  combined datasets use every row, and **Process all** tells what the whole file gives.
- **Clean and transform** with the cleaning and transformation operations of the Databroom catalog,
  through forms with a live preview on a sample before running on all rows.
- **Remove rows by hand** and **describe each step** in Markdown, for whoever reads the project or its code later.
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
- **Your own operations**: write a Python function in the Code module (its parameters make the form), try it
  on up to 1,000 rows and use it in Data Cleaning like any operation; its code goes into the Python scripts. Or save
  several steps as one **macro**, without code. Keep them in the project and in your personal library.
- **Pipeline Builder** (a module of its own): draw workflows that combine several datasets on a canvas, with sticky
  notes, Markdown texts, comments, groups, copy and paste, and undo. Set the parameters of each step in the node, in
  the side panel or in a dialog, with the columns that reach it. Add quality checks and your own operations, and reuse
  a saved pipeline, the steps of a dataset or a group of steps as one node. Take decisions, repeat steps
  for each group, value or table, run it all or a part, and take away its code. They are Core workflow files. Its guide, in the
  app and [on GitHub](https://github.com/onlozanoo/databroom_gui/blob/main/docs/wiki/pipeline-builder/en/README.md),
  starts from nothing and has an example project.
- **Recovery**: changes not yet saved go to a recovery copy, and after an unexpected close Home offers to
  recover or discard them; also the text not yet saved in the Code module's tabs, and what you could undo and
  redo. **Continue** opens the last project where you left it.
- Opening a project asks which module to open (Data Cleaning, Code or Pipeline Builder).
- Spanish and English, light and dark themes.

## Compatibility

| databroom-gui | databroom (Core) |
|---|---|
| 1.0.x | `>=1.0,<2.0` |
| 0.4.3 | `>=0.9.2,<0.10` |
| 0.4.2 | `>=0.9.2,<0.10` |
| 0.4.1 | `>=0.9.1,<0.10` |
| 0.4.0 | `>=0.9,<0.10` |
| 0.3.x | `>=0.8,<0.9` |

GUI 1.x works with any Core 1.x. GUI 0.3 and later write projects in format v2 (projects from 0.1 / 0.2 open and are
migrated).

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
