# Sources and results

A workflow starts at the tables of the project and ends in results with a name. Here you see which data a source gives, how to look
at a result and the two ways of saving it.

<!-- example: clean-and-combine -->

<a id="sources"></a>

## Sources

The tables of the project are in the menu **Sources**. The same table can be in several workflows, and also several times in one.

- If one is missing, open the panel on the left and press **Import data**.
- The same menu has the *snapshots* that Data Cleaning kept. A snapshot is the copy of a table at one moment: it does not change any more.
- To change the table of a source, choose another one in **Dataset**, in its panel. Its connections stay.

<a id="state"></a>

## Which data a source gives

A table can have steps made in Data Cleaning. In the panel, **Which data it gives** says how far the source follows them:

| Option | What it gives |
|---|---|
| **The current data** | The table as it is now, with all its steps. This is the usual one |
| **The file as it is, without the steps** | What the file has |
| After one of the steps | The table up to that step. What you add later in Data Cleaning does not count |

In the example, `march` has a step that takes the repeated sales out. With the current data it gives 4 rows. With the file as it is it
gives 5, because sale 14 is there twice.

<a id="outputs"></a>

## Outputs

An output gives a name to a result.

1. Open the menu **Output** and choose **Output**.
2. Connect it to the step that gives the result.
3. Write the **Name of the result**.

A workflow can have several, each one with a different name. The example has two: `city_totals` and `spring`.

What has no output is computed too, and you can look at it. Outputs are for saving, and for knowing what the workflow delivers.

<a id="look"></a>

## Look at a result

Select a node and look at the panel below:

| Tab | What it shows |
|---|---|
| **Preview** | The rows, 100 at a time |
| **Schema** | The columns and their type |
| **Profile** | The missing values, the most frequent ones and other measures of each column |
| **Code** | The script that does the same. It is explained in [The code](code.md) |
| **Logs** | What each node did, how long it took and with which engine |
| **History** | The complete runs before this one |

A mark says which data the rows were computed with:

- **Complete**: with all of them.
- **All the rows**: it is a preview, but the tables are so small that they went in whole.
- **Sample: first 1,000 rows**: only with the first ones of each table.
- **Approximate: first 1,000 rows**: the same, and some step also needs the others, as a sum does. The complete result will be different.

<a id="files"></a>

## Save to files

![The window for saving results, with two outputs](../images/en/save-results-light.webp)

1. Press **Run**. Only complete and current results are saved.
2. Press **Save results…**, in the panel below.
3. In **Save in**, leave **Files** and choose the folder.
4. Choose the name and the format of each one: CSV, Excel, JSON or Parquet.
5. Press **Save**.

If a file is already there you are told, and the button becomes **Replace**. The files your data comes from cannot be replaced.

<a id="datasets"></a>

## Save as a table of the project

In the same window, choose **Datasets of the project**. The result becomes one more table: you can go on cleaning it in Data Cleaning
or start another workflow with it. Decide how it stands with the workflow:

- **Linked**: it tells you when the workflow would give other data, and changes only when you press **Update from the workflow**. It is for what
  is renewed, such as a monthly report.
- **Independent**: a copy of what it is now. It is for keeping how something was.

The steps you make later on a linked table stay: when it is updated, they run on the new data. **Unlink** makes it independent.

<a id="mistakes"></a>

## If something goes wrong

- *You cannot press* **Save results…**. It has not run, or something changed since the last run. Press **Run**.
- *A source says that the project does not have its table.* It was removed, or it came from another project. Choose another one in **Dataset**.
- *A dataset would be made from itself.* The workflow reads the same table that you want to make. Save it as **Independent**.
