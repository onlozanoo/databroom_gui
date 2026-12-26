# Running

While you work you see previews, and when you ask for it everything is computed. Here you see how to choose what runs and when, and what to do if
something fails.

<a id="preview"></a>

## Preview and run

| | Preview | Run |
|---|---|---|
| Which data it uses | The first rows of each table | All of it |
| When it starts | By itself, when you select or change a node | When you press **Run** |
| What it is for | Seeing whether the step does what you expect | Having the result, and saving it |

How many rows the preview uses is changed in the list **Sample: 1000**, in the panel below.

<a id="modes"></a>

## When it runs

In the menu beside **Run**:

- **Manual**: only when you ask for it. Useful if the data takes long to be read.
- **Hybrid**: the selected node is previewed by itself. This is the usual one.
- **Reactive**: also, after each change it runs with all the data. Useful with small tables.

What starts by itself is not done with very large files and is cancelled if it takes long. You can always ask for it.

<a id="part"></a>

## Run a part

In the same menu, with a node selected:

- **Run up to “Total by city”** computes that node and what it needs.
- **Run “Total by city” and what comes after it** also computes what depends on it.

Nothing is computed twice if it has not changed, so running everything is usually fast too.

<a id="states"></a>

## What each node says

| State | What it means |
|---|---|
| **Not configured** | It lacks a connection or a field |
| **Ready** | It can run |
| **Done** | It ended well. It says how many rows it gave |
| **Done, with warnings** | It ended, but there is something to look at in the **Logs** or in the **Rules** |
| **Old** | Something changed after it ran |
| **Failed** | The reason is in the panel below |
| **Blocked** | It did not run because something before it failed |
| **Branch not chosen** | A [decision](decisions.md) chose another branch |
| **Failed: alternative used** | It failed, and the run went on with something else |
| **Done in part** | A [loop](loops.md) ended, but some round failed |

<a id="failures"></a>

## If a step fails

In the menu of **Run** you choose what happens with the rest:

- **Stop everything**: there are no results to save. This is the usual one.
- **Go on with the other branches**: only what comes after the failure is left out. You can save the other results.

<a id="alternative"></a>

## Have an alternative

![An Assert that fails and uses the table of March instead](../images/en/running-light.webp)

<!-- example: backup -->

*Is April complete?* asks for at least 4 sales. `april` has 3, so it fails, but it has an alternative: `march`. The dashed line is
that connection. The report is made with the last full month:

<!-- result: backup/last_full_month -->

| product | total |
|---|---|
| Coffee | 75 |
| Mug | 12 |
| Tea | 48 |

It is set in **If it fails**, in the panel of the node. **What is used instead** can be nothing, its own input unchanged or the result of
another node.

In **Times to try again** you say how many times it is tried again. It is only for what can solve itself, such as a busy file or a network that does not
answer: an error in the data would give the same again.

<a id="freeze"></a>

## Freeze a result

**Freeze the result**, in the panel of a node, saves the table it gives now and gives it always from then on, whatever changes before it. Use it
to work without repeating a slow step, or for a report not to move.

The node tells you when the saved table is outdated. **Take it again** renews it and **Unfreeze** computes again.

<a id="engine"></a>

## Engine

The engine is the library that does the computing: pandas or Polars. The result is the same. Polars is faster with large files.

Press **Engine: Automatic**, in the toolbar, to choose that of the workflow or of the project. In the panel of a node you choose its own. With
**Automatic**, each step goes on in that of the data it gets.

<a id="memory"></a>

## Memory and kept results

Results are kept so that nothing is computed again, and those that take long are also written in the folder of the project. The general limits are
in **Home**, in **Settings**. Those of a workflow, in **Memory and steps at once…**, in the menu of **Run**.

A step whose result changes without its data changing, such as one that looks at the time, needs **Not kept: always computed**, in its panel.

<a id="history"></a>

## History

The tab **History** has the last 100 complete runs: when they were, with which values, which files they read and wrote, and what failed. It keeps no
data of your tables.

<a id="mistakes"></a>

## If something goes wrong

- *Everything is shown as old.* A source table or one of the first steps changed. Press **Run**.
- *The preview does not start.* The file is large or the mode is manual. Press **Preview it on a sample**.
- *The rows of a step are not kept any more.* They made room for others. Press **Compute it again**.
