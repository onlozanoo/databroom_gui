# Sharing

You can send a workflow or a whole project in a single file. You choose whether it has the data.

![The window for exporting a workflow](../images/en/sharing-light.webp)

<!-- example: closing -->

<a id="which"></a>

## What to send

| If you want… | Use |
|---|---|
| Someone else to use your workflow in their project | **Export…**, as **Bundle (.broomflow)** |
| To take everything to another computer, or keep a copy | **Export the project** |
| To run it on this computer without opening the app | **Export…**, as **Workflow (.json)** |
| Someone without Databroom to repeat the results | [The code](code.md), with pandas, Polars, R or SQL |

The `.json` says where your files are on this computer. To send it to someone, use the bundle, which does not.

<a id="export"></a>

## Export a workflow

1. Press **Export…**, in the toolbar.
2. Choose **Bundle (.broomflow)**.
3. In **What goes in**, tick what you want: the data of its sources, that of its snapshots or the history. Beside each one you see how much it takes.
4. Choose the folder and press **Export**.

When it ends it says what whoever opens it will need, such as a file that you did not include.

<a id="import"></a>

## Import a workflow

1. Press **Import…**, in the toolbar, and choose the file.
2. Look at what it brings. Nothing has been written or run yet.
3. In **What its sources read**, choose where each table comes from: the file that comes inside, a table of your project or another file.
4. Press **Import**.

This is how you use someone else's workflow with your own data. The tables have to have the columns that its steps use.

<a id="project"></a>

## A whole project

It is done from **Home**. **Export the project** is in the card of the project, and **Import a project**, beside **New project**. Importing it makes a
new one in a folder of its own: it is never mixed with another.

<a id="stays"></a>

## What does not travel

- The data, the snapshots and the history, if you do not tick them.
- The values of the parameters of this computer. In a workflow you can tick them; in a project they never go.
- The permission to run your functions. Whoever gets it will have to [review their code](reuse.md#review).
- Pickle files, because they can run code when they are opened.

<a id="mistakes"></a>

## If something goes wrong

- *The bundle has a project, not a workflow.* Import it from **Home**. And the other way round: a workflow is imported from the Pipeline Builder.
- *The steps give errors after importing.* The table you chose does not have their columns. Change the source, or the names of your columns with *Rename
  variables* (`rename_columns`).
- *It uses a library you do not have.* The app says which one, but does not install it. Install it yourself before running it.
