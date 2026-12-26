# Parameters and values

A *parameter* is a value with a name, such as a minimum amount. It is written once, the steps you want use it and it is changed in one
place. You can also take a value out of a table, such as its mean, and use it in another step.

![The same filter three times, with its limit from three different places](../images/en/parameters-light.webp)

<!-- example: parameters -->

<a id="create"></a>

## Create a parameter

1. Press **Parameters: 1**, in the toolbar. The number says how many there are.
2. Press **New parameter**.
3. Write its name and choose its type: number, whole number, text, yes or no, or date.
4. Write its value and press **Keep it**.

In **Rules of its value** you can set a minimum and a maximum, or the list of the values that are allowed. That way nobody writes one that is no use.

<a id="use"></a>

## Use it in a step

*Inside a condition or a formula.* The filter *From the minimum* says `amount >= minimum`. In an expression, names are columns unless you say
otherwise:

1. Write the condition with the name of the parameter and leave the field.
2. Under it, **Names in its expressions** says that `minimum` is also a parameter. Press **Use the parameter**.

*In place of a whole field.* Press the button beside the field, choose **A parameter** and which one.

The node shows what it is worth: `minimum = 30`. With it, `big_sales` has 6 sales.

<a id="expression"></a>

## Compute with parameters

*From twice the minimum* uses the same condition, but its `minimum` comes from **An expression of parameters**: `minimum * 2`. The sales of 60 or
more are left:

<!-- result: parameters/twice_the_minimum -->

| sale | date | customer | product | units | amount |
|---|---|---|---|---|---|
| 3 | 2026-01-12 | 103 | Coffee | 5 | 75 |
| 9 | 2026-02-11 | 106 | Coffee | 4 | 60 |

<a id="values"></a>

## Take a value out of a table

The menu **Values** has nodes that take a single value out of the table they get: the highest or the lowest of a column, the sum, the mean, the
median, how many rows there are and others.

*Average amount* takes the mean of `amount`, 32.45. *Above the average* uses it and leaves 4 sales. A dotted line goes from the value to each
step that uses it.

1. Add the value and choose its column.
2. In the other step, write the condition with a name, such as `amount >= average`.
3. Press **Give a value to a name…**, choose **The value of another step** and which one.

<a id="other"></a>

## Run with other values

To try something without changing the workflow, open the menu beside **Run** and choose **Run with other values…**. With `60` in `minimum`,
`big_sales` goes from 6 sales to 2.

The results and the history say which values they were made with. The workflow still has 30.

<a id="levels"></a>

## Whose parameter it is

| Where it is | What it is for |
|---|---|
| **Of this workflow** | What only matters to it |
| **Of the project** | The same for all its workflows, such as the current year |
| **Parameters of this computer** | What changes from one computer to another. It does not travel with the project |

A parameter of the workflow can have no value of its own: then it takes the project's and, if there is none, this computer's. If nobody has it, you
are asked for it when it runs.

<a id="mistakes"></a>

## If something goes wrong

- *The step says that there is no column with the name of the parameter.* It has not been told that it is one. Press **Use the parameter**.
- *Your parameter is not in the list.* It is of another type: a field for a number does not take a text.
- *You wrote `average`, but nothing happens when the table changes.* See that the name comes from **The value of another step** and not from **A value written here**.
- *A preview gives another mean.* It computes it with the first rows. The good one is that of a complete run.
