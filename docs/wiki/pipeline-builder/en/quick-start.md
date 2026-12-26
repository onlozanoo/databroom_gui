# Start from the beginning

You are going to count how many sales each city has, from two tables with mistakes in them. You do not need to know how to program.

![The finished workflow, with its result below](../images/en/quick-start-light.webp)

<a id="project"></a>

## 1. Open the example project

<!-- example -->

It is your own copy: change whatever you like. It has two tables:

- `sales`: 14 rows. Two sales are repeated and one has an impossible amount, `-12`.
- `customers`: 6 customers, each with their city.

It also has the workflow `Sales by city`, which is the one on this page, already finished. You can compare yours with it.

<a id="new"></a>

## 2. Create a workflow

1. Press **New**, above the canvas.
2. Type a name, such as `My first workflow`, and press **Create**.

The canvas is the area where you are going to draw. The data goes down from one node to the next.

<a id="source"></a>

## 3. Add the sales

Open **Sources**, in the menus of the canvas, and choose `sales`.

The first node appears. Below, in **Results**, are its 14 rows.

<a id="duplicates"></a>

## 4. Remove the repeated sales

1. Type `duplicates` in **Search nodes** and choose *Remove duplicates* (`drop_duplicates`).
2. In the panel on the right, in **Input**, choose `sales`.

A line joins the two nodes. 12 rows are left: the two repeated ones are gone.

> You can also join them with the mouse: drag from the point under `sales` to the point over the other node. If you do
> not see both at once, press **Fit the whole graph**.

<a id="filter"></a>

## 5. Remove the impossible sale

1. Search for `filter` and choose *Filter observations* (`filter_rows`).
2. In **Input**, choose *Remove duplicates*.
3. In the field `where`, type `amount > 0` and press Tab.

11 rows are left.

<a id="join"></a>

## 6. Add the city of each customer

The city is in the other table. Both have the column `customer`, and that is how they are joined.

1. Open **Sources** and choose `customers`.
2. Open **Combine** and choose *Join datasets* (`join`). It has two inputs.
3. In **Input “left”**, choose *Filter observations*. In **Input “right”**, choose `customers`.
4. In the field `on`, tick `customer`.

Each sale now has the name, the city and the segment of its customer.

<a id="count"></a>

## 7. Count the sales of each city

1. Search for `frequencies` and choose *Frequencies* (`value_counts`).
2. In **Input**, choose *Join datasets*.
3. In the field `columns`, tick `city`.

<a id="run"></a>

## 8. Name it and run it

1. Open **Output** and choose **Output**.
2. In **Input**, choose *Frequencies*.
3. In **Name of the result**, type `sales_by_city` and press Tab.
4. Press **Run**.

Until now you saw previews, made with the first rows. **Run** uses all the data. With the output selected, the
result is below:

<!-- result: sales-by-city/sales_by_city -->

| city | count |
|---|---|
| Cali | 6 |
| Bogotá | 3 |
| Medellín | 2 |

<a id="save"></a>

## 9. Save the result

1. Press **Save results…**, in the panel below.
2. Choose a folder and press **Save**.

You now have a CSV file with the count. To keep the workflow, press **Save** in the top bar: it stays in the project.

<a id="help"></a>

## If something goes wrong

- *A node says* **Not configured**. It needs a connection or a field. Press the notice of problems, at the top right, and it takes you there.
- *You made a mistake.* Press **Undo**, or Ctrl+Z.
- *The result is not the same.* Compare it with the one that is already made:

<!-- example: sales-by-city -->

<a id="yours"></a>

## Now, with your files

1. Go back to **Home** and press **New project**.
2. Open the Pipeline Builder and press **Show the workspace panel**, at the left edge.
3. Press **Import data** and choose a CSV, Excel, JSON or Parquet file. Do it again for each table.
4. Create a workflow: your tables are in **Sources**.

Go on with [The canvas](canvas.md), to get more out of the drawing.
