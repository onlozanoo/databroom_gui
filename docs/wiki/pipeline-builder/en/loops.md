# Loops

A loop repeats the same steps several times and puts together what each time gives. Each repetition is called a *round*. It is made with one node,
**For Each: repeat by groups**, in the menu **Control**.

![Three loops: by groups, by values and by tables](../images/en/loops-light.webp)

| If you want to repeat… | In **What it goes over**, choose |
|---|---|
| For each city, customer or month of a column | **The groups of a column** |
| For each value of a list of yours | **A list of values** |
| For each table that is connected | **Several tables** |

> Before making a loop, think whether *Group and summarize* (`aggregate`) is enough. To sum by city nothing has to be repeated.

<a id="groups"></a>

## By groups

<!-- example: loop-groups -->

*Each city* makes one round for each city. Each round gets only its rows and keeps its best sale. The loop puts them one after
another:

<!-- result: loop-groups/best_sales -->

| sale | date | customer | product | units | amount | name | city | segment |
|---|---|---|---|---|---|---|---|---|
| 3 | 2026-01-12 | 103 | Coffee | 5 | 75 | Marta | Cali | Company |
| 6 | 2026-01-27 | 105 | Tea | 3 | 36 | Sofía | Bogotá | Company |
| 11 | 2026-02-20 | 104 | Mug | 3 | 36 | Pedro | Medellín | Person |

<a id="inside"></a>

## Inside

![The inside of the loop of the cities](../images/en/loop-inside-light.webp)

Double click on the loop, or press **Open its inside** in its panel. Another canvas opens, where what one round does is drawn:

- **Data of the round** is the source: the rows of that city.
- The value of the round is used as a parameter. Here it is called `city`, and its name is changed in **Name of the value of the round**.
- What you put in an **Output** is what the loop gives outside. There can be several.
- **Round shown**, over the canvas, chooses which city you work with. **Run** does only that round.

To go out, press the name of the workflow, over the canvas.

A loop cannot have another one inside, nor tables of its own. If all the rounds need another table, such as one of prices, connect it to the loop with
**Add a fixed table**.

<a id="values"></a>

## By values

<!-- example: loop-values -->

*Each minimum* goes over a list written by hand: 20, 40 and 60. Each round gets the whole table and counts the sales from that amount. Its output
uses **A column for each round**:

<!-- result: loop-values/sales_from -->

| city | 20 | 40 | 60 |
|---|---|---|---|
| Cali | 5 | 2 | 2 |
| Bogotá | 2 | null | null |
| Medellín | 1 | null | null |

<a id="tables"></a>

## By tables

<!-- example: loop-tables -->

*Each month* goes over the connected tables, `march` and `april`, and sums each one. **Name of each round** says what each table is called. The
output keeps that name in a column, `month`:

<!-- result: loop-tables/months -->

| month | total |
|---|---|
| March | 135 |
| April | 117 |

<a id="gives"></a>

## What a loop can give

- *A table for each output.* In **How the rounds go together** you choose rows or columns. In **Column with the value of the round (optional)**, the
  name of a column that says which round each row is of.
- *A* **Collection of values**. It gathers one value of each round in a list, a tuple, a set or a dictionary, to use it in a field of
  another step. In the example, `records` keeps the highest amount of each city.
- *A summary.* The output **Summary** has a row for each round, with how it went.

<a id="show"></a>

## Show a text

The node **Show** writes a text with values. In the example, `{city}: {n} sales, {total:,} in all` gives in the first round:

```
Cali: 6 sales, 228 in all
```

A name goes between braces, and in the panel you choose where it comes from. After the colon, the format: `,` separates the thousands, `.2f` gives two
decimals and `.0%` a percentage. It can also show the first rows of its table. It works the same outside a loop.

<a id="rounds"></a>

## Look at each round

Select the loop and open the tab **Rounds**. It says how many rows each one gave, what it showed and whether it failed. **See it inside** opens the inside
with that round.

In **If a round fails** you decide whether everything stops or it goes on with the others. If it goes on, the run is done in part, and when you save
the results you are asked to confirm it.

<a id="mistakes"></a>

## If something goes wrong

- *The loop says that it gives nothing.* It lacks an **Output**, a collection or a **Show** inside.
- *The preview shows only one round.* It is so for it to be fast. **Run** does all of them.
- *It says that there are too many rounds and does not start.* The column may have a different value in each row. If that is what you want, raise **Most
  rounds**.
- *A round has different columns.* In **Columns of the rounds**, choose **All of them, with the missing ones empty**.
