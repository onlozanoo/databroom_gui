<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="Databroom logo">
</p>

<h1 align="center">Databroom GUI</h1>

<p align="center">
  <em>Tidy your data without losing the trail: a local workspace to explore, clean and transform data,<br>
  where every change is a reproducible step.</em>
</p>

<p align="center">
  <a href="https://pypi.org/project/databroom-gui/"><img src="https://badge.fury.io/py/databroom-gui.svg" alt="PyPI version"></a>
  <a href="https://www.python.org/downloads/"><img src="https://img.shields.io/badge/python-3.10+-blue.svg" alt="Python 3.10+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License"></a>
</p>

> **Two parallel projects.** This repository is the **visual workspace**. The engine it runs on, with its Python API,
> its command line and its code generators, is **[Databroom Core](https://github.com/onlozanoo/databroom_core)**.
> Each has its own repository, versions and PyPI package; see [The Databroom projects](#-the-databroom-projects).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/data-cleaning-dark.png">
    <img src="assets/data-cleaning-light.png" width="860"
         alt="Databroom GUI: the datasets and the numbered steps of a project on the left, the cleaned table on the right">
  </picture>
</p>

## 📑 Table of Contents

- [🧭 The Databroom projects](#-the-databroom-projects)
- [🆚 Why a workspace?](#-why-a-workspace)
- [🚀 Quick Start](#-quick-start)
- [📸 Screenshots](#-screenshots)
- [📖 Guide](#-guide)
  - [Projects and quick sessions](#projects-and-quick-sessions)
  - [Import data](#import-data)
  - [Explore and profile](#explore-and-profile)
  - [Clean and transform](#clean-and-transform)
  - [Edit cells and paste](#edit-cells-and-paste)
  - [Remove rows by hand](#remove-rows-by-hand)
  - [Work with the history](#work-with-the-history)
  - [Large files](#large-files)
  - [Combine datasets](#combine-datasets)
  - [Write your own operations](#write-your-own-operations)
  - [Reuse steps as pipelines](#reuse-steps-as-pipelines)
  - [Build workflows](#build-workflows)
  - [Export data](#export-data)
  - [Get the code](#get-the-code)
  - [Run scripts](#run-scripts)
- [🔁 From the GUI to the command line](#-from-the-gui-to-the-command-line)
- [⌨️ Keyboard shortcuts](#️-keyboard-shortcuts)
- [⚙️ Configuration](#️-configuration)
- [🔒 Privacy and security](#-privacy-and-security)
- [🧩 Compatibility](#-compatibility)
- [🏗️ Architecture](#️-architecture)
- [🛠️ Development](#️-development)
- [🤝 Contributing](#-contributing)
- [📄 License](#-license)
- [🔗 Links](#-links)

---

## 🧭 The Databroom projects

| | [Databroom Core](https://github.com/onlozanoo/databroom_core) | Databroom GUI (this repository) |
|---|---|---|
| **What it is** | The cleaning engine: Python API, CLI and code generators | A local web app on top of that engine |
| **Use it to** | Automate, schedule, or clean inside your own scripts | Explore a file, try steps and see their effect |
| **Install** | `pip install databroom` | `pip install databroom-gui` or `pip install "databroom[gui]"` (Core too) |
| **Start** | `databroom clean data.csv --clean-all` | `databroom-gui`, or `databroom gui` from Core |
| **Python** | 3.10+ | 3.10+ |

They are developed side by side. The GUI never reimplements an operation: it asks Core to run it through its public
Python API, so a step gives the same result in the app, in a script and on the command line. Core does not need the GUI.

> Before 1.0, Core shipped a simpler Streamlit interface. Core 1.0 retired it: `databroom gui` (with a space) now opens
> this app when it is installed. [Where each feature of the old interface is here](docs/legacy-parity.md).

---

## 🆚 Why a workspace?

| | Spreadsheet | Notebook | Databroom GUI |
|---|---|---|---|
| **See the data while you work** | Yes | A few rows at a time | Yes, the whole table |
| **Every change is recorded** | No | Only if you write it as code | Yes, as numbered steps |
| **Change an early decision** | Redo the work | Edit and run again | Edit the step; the later ones run again |
| **Original file** | Often overwritten | Kept | Never modified |
| **Leaves code behind** | No | Yours | Python, R or SQL, generated |

---

## 🚀 Quick Start

### Installation

```bash
pip install databroom-gui
databroom-gui                            # opens http://127.0.0.1:8765/ in your browser
databroom-gui --port 9000 --no-browser   # other port, no browser window
```

You need Python 3.10 or newer and a browser. The package includes the compiled web app, so Node.js is not needed.

### Your first cleaning

1. On **Home**, press **Quick session** to try things out, or **New project** to keep your work in a folder.
2. Choose the **Data Cleaning** module.
3. Press **Import data**, pick a file, check how it is read in the preview and press **Import**.
4. Open **Clean** or **Transform**, choose an operation and fill in its form. The right side previews the result.
5. Press **Apply step**. It appears in the **Steps** panel; click any step to see the data as it was there.
6. **Export → Data…** writes the result. The **Code** module shows the script that reproduces it.
7. Press **Save** (`Ctrl+S`). A quick session can become a project at that point.

---

## 📸 Screenshots

The app follows the theme of your system, or the one you choose in **Settings**. Click an image to enlarge it.

| | Light | Dark |
|---|---|---|
| **Data Cleaning** | <img src="assets/data-cleaning-light.png" width="380" alt="Data Cleaning, light theme"> | <img src="assets/data-cleaning-dark.png" width="380" alt="Data Cleaning, dark theme"> |
| **Import data** | <img src="assets/import-light.png" width="380" alt="Import data, light theme"> | <img src="assets/import-dark.png" width="380" alt="Import data, dark theme"> |
| **Operation with live preview** | <img src="assets/step-preview-light.png" width="380" alt="Operation with live preview, light theme"> | <img src="assets/step-preview-dark.png" width="380" alt="Operation with live preview, dark theme"> |
| **Profile** | <img src="assets/profile-light.png" width="380" alt="Profile, light theme"> | <img src="assets/profile-dark.png" width="380" alt="Profile, dark theme"> |
| **Sample of a large file** | <img src="assets/large-file-light.png" width="380" alt="Sample of a large file, light theme"> | <img src="assets/large-file-dark.png" width="380" alt="Sample of a large file, dark theme"> |
| **Code** | <img src="assets/code-light.png" width="380" alt="Code, light theme"> | <img src="assets/code-dark.png" width="380" alt="Code, dark theme"> |

---

## 📖 Guide

The interface is available in English and Spanish, with light and dark themes (**Settings**). Every detail of the
behavior described here is in [docs/reference.md](docs/reference.md).

On small screens everything is drawn at 90 or 80 % of its size, so a 720p screen fits what a 1080p one does;
**Settings → Interface size** changes it. Drag the edge of the workspace panel to give it more or less room, and change
the module with the menu of the top bar.

### Projects and quick sessions

A project is a folder with a `project.broom.json` file that stores **references and steps, not your data**:

```text
my-project/
├── project.broom.json      # sources, steps, settings
├── datasets/               # only the files you chose to copy in
├── pipelines/  scripts/  snapshots/  operations/
└── .databroom/             # logs and working files
```

Files are linked where they are, unless you tick **Copy the file into the project** when importing. Opening a project
reads its sources again and replays its steps. A quick session works the same way in a temporary folder that is deleted
when you close it, unless you save it as a project.

Your project file only changes when you press **Save**. Meanwhile, every change goes to a separate recovery copy: if the
app or the computer stops before you save, **Home** offers **Recover** or **Discard** the next time, also for quick
sessions. The copy also keeps the text you have not saved yet in the tabs of the Code module, and what you could undo
and redo. After a normal close, **Continue** takes you back to the dataset and view you were in.

**Export…**, in the card of the open project on the start page, writes the whole project to **one file** (`.broomflow`), to
send it or to keep it. You see what goes and what it takes: your data, the snapshots, the record of the runs and the older
versions go only if you tick them. **Import…** makes a new project from one of those files, in a new folder. It first shows
what the file brings and lets you choose the data that did not come. Nothing in it is run.

If a file was moved, its dataset says so in Data Cleaning, and **Choose a file…** makes it read another one with the same
steps.

### Import data

CSV, TXT, TSV, Excel, JSON, Parquet and pickle. The dialog shows the first 50 rows and updates as you change the options:

- **Delimited text**: separator (the likely one is suggested) and encoding.
- **Excel**: which sheet.
- **Rows to work on**: all of them by default, or only some, see [Large files](#large-files).
- **Engine**: automatic (polars for Excel files and for other files of 50 MB or more, pandas for the rest), pandas or
  polars. Each dataset keeps its own; the one selected first is a preference in **Settings**.

**Import the whole folder…** lists the files of the folder that can be imported, with those of its subfolders if you
want, and you choose which ones. Set once how all the files of a type are read, and give any file options and a name of
its own; the preview shows any of them. Files separated in another way are marked. Each file becomes a dataset; one that
cannot be read does not stop the others, and you can change its options and try again.

To read an imported dataset in another way, use **Import → Read options…**: the same options and preview, starting from
how it is read now. Its steps are kept and run again on the data read; a step that fails is kept and marked, and
**Undo** puts the earlier way back.

When polars cannot read a file directly (for example a column with numbers and, far down, a text), Core reads it with
pandas and passes it to polars through a temporary Parquet file, which is slower. Data Cleaning says so, with the
reason, in a tab at the right edge, and **Save a Parquet copy in the project** keeps that Parquet in `datasets/`: from then on it is read directly,
with the same data and still with polars. It can be undone.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/import-dark.png">
    <img src="assets/import-light.png" width="860"
         alt="Import dialog: separator, encoding, the rows to work on with a slider, a number box and the choice First, Last or Random, the engine, and a preview of the file">
  </picture>
</p>

**Pickle files** can run code when they are opened, so nothing is read until you tick **I trust this file**. The file is
opened only once, in another process that you can cancel, and the project keeps its data in a Parquet copy: opening the
project again never reads the pickle. If the pickle changes, import it again.

### Explore and profile

- **Data**: the whole table, loaded as you scroll, with the type and missing values of each column. Select a range and
  copy it to a spreadsheet.
- **Profile**: rows, missing cells, duplicate rows and memory; for each column its distinct values and its minimum,
  maximum and mean, or its most frequent values.
- **Schema**: position, name, type, missing and distinct values.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/profile-dark.png">
    <img src="assets/profile-light.png" width="860"
         alt="The Profile tab: totals of the dataset and, for each column, type, missing, unique, minimum, maximum and mean or the most frequent values">
  </picture>
</p>

### Clean and transform

**Clean** and **Transform** list the operations of the
[Databroom Core catalog](https://github.com/onlozanoo/databroom_core/blob/main/docs/operations.md) by category: text,
missing values, duplicates, types, dates, formulas, conditions, intervals, aggregation, time series and more. Each one
opens a form with a live preview.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/step-preview-dark.png">
    <img src="assets/step-preview-light.png" width="860"
         alt="Form of the operation Create variables with formulas next to a preview of its result on the first 1,000 rows">
  </picture>
</p>

The preview runs on the first 1,000 rows and says whether it is exact or approximate. **Apply step** runs on all the
rows loaded, and records the step only if it works.

### Edit cells and paste

Press Enter, F2 or double-click a cell to edit it, and `Ctrl+V` to paste a block from Excel or Sheets. Values are
checked against the column type first. These edits are steps too: each remembers the value it replaced, so if an earlier
step later changes that cell, the edit fails visibly instead of overwriting the wrong value.

### Remove rows by hand

Click a row number to select the row, `Shift` + click or drag for a group, and `Ctrl` + click to add rows that are not
together. Then right-click and choose **Remove rows**, or press `Ctrl+Delete`. Undo brings them back.

The step keeps the **positions** of the rows, so it removes the same ones every time. If the file or an earlier step
changes, other rows may be in those positions: the step is marked so that you check it, and **The rows are right** in its
**⋯** menu takes the mark away.

The context menu (right click) starts the usual operations from the selected cell or columns: filter by this value,
replace it, sort, rename, change type.

### Work with the history

The **Steps** panel is the recipe of your dataset. From it you can:

- **View any earlier state** by clicking a step. From there you can insert a step, replace the ones that follow or
  start a new dataset.
- **Edit, disable, reorder or remove** a step from its **⋯** menu, or by dragging it. The later steps run again.
- **Describe a step** with **⋯ → Add a description…**: why it is there, in Markdown. It appears under the step, in the
  generated code as a comment, and in notebooks as text between the title of the step and its code.
- **Undo and redo** every change.

If a change makes a later step fail, that step is **kept and marked** with the reason, and the table shows the last
valid state. Nothing is lost silently.

### Large files

A file with more than **1,000,000 rows** opens with its first 100,000, so you can work quickly. When importing, or later
with **Import → Rows to work on…**, choose how many (with the slider or by typing the number) and which: the **first**,
the **last** or a **random** sample. Smaller files open whole unless you choose fewer rows.

A random sample has a **seed**, shown with the sample: the same file, number of rows and seed always give the same rows.

A sample is never presented as the full result:

- The status bar says which rows you are seeing, for example *Sample: first 100,000 of 5,000,000 rows*. The tab with
  the database icon, at the right edge, opens the details and the actions below.
- **Exporting data or code, and combining datasets, always use every row** of the file.
- **Process all** runs the steps on the whole file and reports its real size, the columns that differ from the sample
  and the step that fails there, if any.

Work on a large file (importing, processing every row, exporting) shows in the status bar while it runs, with its
time and a **Cancel** button. Cancelling leaves the project as it was. However long the work takes, the browser does
not give up on it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/large-file-dark.png">
    <img src="assets/large-file-light.png" width="860"
         alt="A dataset that works on the first 100,000 of 3,200,000 rows. After Process all, the notice gives the real size of the result and names a column that is not in the sample">
  </picture>
</p>

The whole dataset has to fit in memory while it is processed.

### Combine datasets

**Combine** joins or stacks the active dataset with another one of the project. The other dataset is frozen at that
moment as a **snapshot** (a Parquet file in the project), so your result does not change when its source does. The
**Snapshots** panel warns you when one is outdated and lets you update it, or undo the update.

### Write your own operations

There are two ways, and both end up in **My operations** of Data Cleaning, working like any other operation: a form with
a preview, one step in the history and undo.

**A macro** saves several steps as one operation, without code. Once the steps do what you want, press **My operations →
Create macro…** (or the icon next to *Steps*), choose which ones it includes and what it asks for each time, such as the
column to sort by. Everything else keeps the value you used.

**A Python function**, when the catalog does not have what you need. In the **Code** module, press **+** in the
**Operations** section on the left:

```python
"""Clean phone

Keeps the digits and adds the prefix."""
import pandas as pd
from databroom.custom import Column


def clean_phone(df: pd.DataFrame, column: Column, prefix: str = "+57") -> pd.DataFrame:
    df[column] = prefix + df[column].astype(str).str.replace(r"\D", "", regex=True)
    return df
```

- The **form** comes from the function: its title, its fields and which ones are optional.
- **Try** runs it on up to 1,000 rows of the active dataset and shows the result, what it prints or the line that fails.
  Nothing changes.
- Its code goes into the Databroom, pandas and polars scripts. A macro is exported to the five languages.
- Write it for pandas or for polars. If the data uses the other engine, it is converted and the app says so.

Operations are saved in the project, and in **your library** if you want them in every project. Steps keep the version
they ran with: after you change an operation, the app lists the steps that use an earlier one and you choose which to
update.

Your functions run in a separate process, with a time limit and **Cancel**. Code that was not written on your computer
[asks for your permission first](#-privacy-and-security); macros have no code, so they do not ask. The types of field and
the rules of a function are in Core's
[custom operations](https://github.com/onlozanoo/databroom_core/blob/main/docs/custom-operations.md).

### Reuse steps as pipelines

**Export → Steps as a pipeline…** saves your steps as a JSON file. Apply it to another dataset with
**Import → Pipeline…**: either every step runs, or none is added and the error names the one that failed. The same file
works [on the command line](#-from-the-gui-to-the-command-line).

### Build workflows

The **Pipeline Builder** module (1.0.2) draws a cleaning that has several files, branches and results as a graph. Its guide
goes from a first workflow to a full case, with an example project that opens with one click. Read it in the app, with
**Guide** or the **?** of its menus, panel and dialogs, or here: [English](docs/wiki/pipeline-builder/en/README.md) ·
[Español](docs/wiki/pipeline-builder/es/README.md).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/pipeline-builder-dark.png">
    <img src="assets/pipeline-builder-light.png" width="860"
         alt="Pipeline Builder: loans and clients cleaned apart, joined, and two results, with the rows of one under the graph">
  </picture>
</p>

1. Press **New** and add nodes from the menus over the canvas: **Sources** are the datasets of the project with their
   steps, **Subpipelines** are your saved pipelines, and **Transform**, **Combine**, **Validate** and **Output** the
   rest. A saved pipeline or an operation of yours stays at the version it has: when you save another one the node says
   so, and **Versions…** in its panel shows what would change before you use it. It can also run always the latest.
2. Connect them by dragging from the bottom of one to the top of the next, or in the panel of the selected node, where
   its parameters are too.
3. Select a node to see its rows on a sample. **Run** computes everything; the menu beside it, only a part. A change
   marks as old only what depends on it.
4. **Save results…** writes the outputs to files, or makes datasets of the project from them. A **linked** dataset says
   when the workflow would give other data and is updated when you ask, with its own steps on it; an **independent** one
   stays as it is. **History** says what was run before.
5. When a step fails everything stops, unless you say otherwise: go on with the other branches (menu beside **Run**), try
   again, or use another result in its place (panel of the node).
6. To keep a result as it is now, press **Freeze the result** in the panel of its node: it gives that table whatever
   changes before it, says when it is outdated, and is taken again only when you ask. A source can also stay at an earlier
   step of its dataset.
7. **Parameters** are values with a name and a type, such as a lowest balance, that steps use in their fields and expressions
   instead of a number written in each one. They are of the workflow, the project or your computer, and **Run with other
   values…** changes them for one run only. A step can also take a value out of a table, such as the highest date, for others
   to use.
8. **Control** has the nodes that decide: **If** and **Switch** choose the branch a table goes on through, **Select** takes
   the one that ran, and **Assert** stops, or warns, when a table does not meet its rules. **For Each** repeats what it has
   inside for each group of a column, value of a list or table: open it with a double click, and see any of its rounds
   there. It gives the rows of all the rounds together, or a column for each, and lists or dictionaries with a value of each
   round that other steps can use. **Show**, in **Output**, writes a text or some rows in the results and the log.
9. **Code**, beside the results, is the script of the selected step, of a part or of the whole workflow, in Python, R or SQL
   Server. **Order…** sets in which order its steps are written.
10. Notes, comments and groups document the graph; none of them change what is computed.
11. Branches run two at a time, and what takes long is kept in the project's folder for the next time you open it. The
    memory and disk it may use, and how many steps run at once, are in **Settings** and, for one workflow, in the menu beside
    **Run**.

**Export…** writes the workflow as a file that
[runs from the command line](https://github.com/onlozanoo/databroom_core/blob/main/docs/workflows.md) without the app,
with `databroom workflow run`: alone (`.json`), or as a **bundle** (`.broomflow`) with the data, the snapshots and the record of
its runs that you tick. **Import…** shows what either one brings before it is added to the project, and what each source
should read: the file that came, a dataset of the project or another file. More in
[docs/reference.md](docs/reference.md#pipeline-builder).

### Export data

**Export → Data…** writes the current state, or the earlier one you are viewing, as CSV, Excel, JSON or Parquet. It asks
before replacing a file and never overwrites a source of the project.

### Get the code

The **Code** module writes the script that rebuilds your data from the source file, in **Python** (Databroom, pandas or
polars), **R** (tidyverse) or **SQL Server** (T-SQL). Choose a step to see its lines marked and the data at that point.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/code-dark.png">
    <img src="assets/code-light.png" width="860"
         alt="The Code module: the steps of the dataset on the left and the generated Python script on the right, with the description and the code of the chosen step marked">
  </picture>
</p>

You can copy the script, edit it, save it in the project or export it as a **Jupyter notebook**. A step that a language
cannot express is listed, and the script stops there instead of doing something different.

**Code source** changes from the dataset to a saved pipeline or to a workflow of the project, whole or up to one of its steps.

### Run scripts

Scripts saved in the project can run from the app: Python, and R if it is installed. Each runs as a separate program,
with its output in a console, a time limit and a **Cancel run** button. The first time, the app asks you to confirm that
you trust the script.

---

## 🔁 From the GUI to the command line

Design the cleaning visually, then automate it with
[Databroom Core](https://github.com/onlozanoo/databroom_core), which is already installed with the GUI. Save the steps as
`clean_orders.json` with **Export → Steps as a pipeline…** and run:

```bash
databroom run orders_march.csv clean_orders.json --output-file clean_march.csv
```

Or from Python:

```python
from databroom import Broom

broom = Broom.from_file("orders_march.csv")
broom.run_pipeline(path="clean_orders.json")
df = broom.get_df()
```

It also works the other way: a pipeline saved by the CLI or the Python API opens in the GUI with **Import → Pipeline…**.

---

## ⌨️ Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl+S` | Save the project |
| `Ctrl+Z` · `Ctrl+Y` | Undo · redo a change of the history |
| Arrows, `Home`, `End`, `Page Up`, `Page Down` | Move in the table (`Shift` + arrows extends the selection) |
| `Ctrl+A` | Select the whole table |
| `Ctrl+C` · `Ctrl+Shift+C` | Copy the selection · copy it with the column names |
| `Ctrl+V` · `Delete` | Paste · empty the selected cells |
| `Ctrl` + click on row numbers | Select rows that are not together |
| `Ctrl+Delete` | Remove the selected rows |
| `Enter` or `F2` · `Esc` | Edit the cell · cancel |
| `Shift+F10` | Context menu |
| `Ctrl+F` | Search in the code editor |

---

## ⚙️ Configuration

Language, theme, the engine selected when importing, the time limit of scripts, your own operations and pickle files, and the parameters, the memory and the disk of the workflows are in **Settings**. These environment variables are optional:

| Variable | Purpose | Default |
|---|---|---|
| `DATABROOM_GUI_PROJECTS_DIR` | Folder suggested for new projects | `Documents/Databroom` |
| `DATABROOM_GUI_CONFIG_DIR` | Recent projects, your library of operations, the scripts and code you trust, and the parameters and limits of the workflows | The user's configuration folder |
| `DATABROOM_GUI_STATE_MEMORY_MB` | Memory for the earlier states of the active dataset (`0` keeps none) | `512` |
| `DATABROOM_RSCRIPT` | Path to `Rscript`, if it is not found | Detected |

---

## 🔒 Privacy and security

- Everything runs on your computer: the server listens on `127.0.0.1` only, and there is no telemetry.
- What a workflow takes long to compute is kept as files in the project's folder (`.databroom/cache/`). They are copies of
  your data, also when that folder is synchronized or shared. Set the disk to 0 in **Settings** to write none, which also
  deletes those of the open project.
- The snapshots of a project and of its workflows are copies of your data too (`snapshots/`, `workflows/snapshots/`), and
  so are the datasets made from a workflow (`datasets/`). A workflow exported as `.json` takes its own along, in a folder
  beside it, and has the paths of your source files.
- A bundle (`.broomflow`) has your data, your snapshots and the record of your runs only if you tick them, and it is not
  encrypted. The values of the project's parameters go too, unless you untick them. It never has the results kept in
  `.databroom/cache/`, the unsaved text of your scripts or the permissions to run code. Scripts and operations go as you
  wrote them, with whatever is in them.
- A bundle you receive is checked before anything is written: one with files that would end out of its folder, or that are
  not what it says, is refused. Importing it runs nothing and installs nothing.
- Other web pages cannot drive the app: it checks the host of each request and requires its own header on every write.
- A script runs only after you confirm that you trust it. So does an operation written in Python that did not come from
  the app's editor on your computer: the app shows its code and asks. That trust is stored on your computer, for that
  exact code and never in the project, so a project received from someone else carries none.
- Until you allow it, such a project opens with the steps before that code. Running in a separate process is **not a
  cage**: code you allow can read, change or delete your files, like any program.

The technical description is in [docs/api.md](docs/api.md#local-only-protections).

---

## 🧩 Compatibility

From 1.0, Core keeps its public API through all of 1.x and the GUI uses only that API, so a GUI 1.x works with the Core
1.x it asks for and every later one. Before 1.0, each minor version of the GUI worked with one minor version of Core. `pip` installs the right one.

| databroom-gui | databroom (Core) |
|---|---|
| 1.0.2 | `>=1.0.2,<2.0` (Pipeline Builder needs it) |
| 1.0.1 | `>=1.0.1,<2.0` |
| 1.0.0 | `>=1.0,<2.0` |
| 0.4.3 | `>=0.9.2,<0.10` |
| 0.4.2 | `>=0.9.2,<0.10` |
| 0.4.1 | `>=0.9.1,<0.10` |
| 0.4.0 | `>=0.9,<0.10` |
| 0.3.x | `>=0.8,<0.9` |
| 0.2.x | `>=0.7.1,<0.8` |
| 0.1.x | `>=0.7,<0.8` |

Projects from 0.1 and 0.2 open in later versions and are converted when saved; those old versions cannot open them
afterwards. From 0.3 on the project format is the same (version 2): a project saved by 1.0 also opens in 0.4.3
([docs/project-format.md](docs/project-format.md)).

---

## 🏗️ Architecture

A React frontend served by a local FastAPI backend, which calls Databroom Core:

```text
Browser (React + TypeScript)  ──►  FastAPI on 127.0.0.1  ──►  Databroom Core (pandas / polars)
```

```text
src/databroom_gui/
├── cli.py                    # `databroom-gui`: starts the server and opens the browser
├── api/                      # JSON API under /api, host and header checks
├── projects/                 # project file, session, datasets, snapshots, own operations, recent projects
├── services/core_adapter.py  # the only module that calls Databroom Core, through its public API
├── services/                 # file browser, script runner, process of the user's functions
└── static/                   # compiled frontend (generated, shipped in the package)

frontend/src/
├── shell/  home/  projects/  workspace/   # the frame shared by every module
├── modules/                  # data-cleaning/, code/ and pipeline-builder/; modules never import each other
├── code/  operations/        # shared code service, operation forms
├── ui/  api/                 # components and API client
├── theme/                    # design tokens, light and dark themes
└── i18n/                     # English and Spanish texts
```

Cleaning logic belongs in Core: if the GUI needs an operation or a fix in one, it is made in
[databroom_core](https://github.com/onlozanoo/databroom_core).

- [docs/reference.md](docs/reference.md): how every feature behaves, limits and edge cases
- [docs/project-format.md](docs/project-format.md): the project folder and `project.broom.json`, and what stays compatible
- [docs/modules.md](docs/modules.md): how a module plugs into the shell, and the rules a test enforces
- [docs/api.md](docs/api.md): the HTTP API between the frontend and the backend
- [docs/legacy-parity.md](docs/legacy-parity.md): what Core's retired Streamlit interface offered, and where it is here

---

## 🛠️ Development

### Local development

Requirements: Python 3.10+, Node.js 20+, and both repositories side by side.

```bash
git clone https://github.com/onlozanoo/databroom_core.git
git clone https://github.com/onlozanoo/databroom_gui.git
cd databroom_gui

python -m venv .venv
source .venv/bin/activate                 # Windows: .venv\Scripts\activate
pip install -e ../databroom_core -e ".[dev]"

cd frontend && npm install
```

Run the two parts in separate terminals:

```bash
databroom-gui --no-browser                # API on http://127.0.0.1:8765
cd frontend && npm run dev                # app on http://localhost:5173, reloads as you edit
```

Or compile the frontend once and use only the Python server:

```bash
cd frontend && npm run build              # writes src/databroom_gui/static/
databroom-gui
```

There is a longer walkthrough in Spanish in [TESTING.md](TESTING.md).

### Tests

```bash
pytest                                            # backend
python -m flake8                                  # style
cd frontend && npm run typecheck && npm test      # frontend
cd frontend && npm run e2e                        # end-to-end journeys with Playwright
```

GitHub Actions runs all of them on every push and pull request (`.github/workflows/tests.yml`).

### Packaging

```bash
python tools/build_dist.py                # compiles the frontend and builds the sdist and wheel in dist/
```

---

## 🤝 Contributing

Contributions are welcome:

- 🐛 **Bugs and ideas** about the app: [open an issue here](https://github.com/onlozanoo/databroom_gui/issues).
- 🧰 **Operations, results, code generation or the CLI**: those live in
  [Databroom Core](https://github.com/onlozanoo/databroom_core/issues).
- 🌍 **Translations**: the texts are in `frontend/src/i18n/locales/`; a test checks that every language has the same keys.

---

## 📄 License

MIT. See [LICENSE](LICENSE).

The compiled page includes libraries and fonts of others (React, React Flow, Radix, CodeMirror, Manrope…), each under its
own licence. The build writes their notices in `static/third-party-notices.txt`, which goes in the package
(`frontend/thirdPartyNotices.ts`); a library without a licence stops it.

---

## 🔗 Links

- **Databroom GUI**: [PyPI](https://pypi.org/project/databroom-gui/) · [GitHub](https://github.com/onlozanoo/databroom_gui) · [Issues](https://github.com/onlozanoo/databroom_gui/issues)
- **Databroom Core**: [PyPI](https://pypi.org/project/databroom/) · [GitHub](https://github.com/onlozanoo/databroom_core) · [Operations reference](https://github.com/onlozanoo/databroom_core/blob/main/docs/operations.md)
