# Check the data

A workflow can give a wrong result without anything failing, only because the data was wrong. These nodes find it.

![Three ways of checking the same sales](../images/en/checks-light.webp)

<!-- example: checks -->

<a id="which"></a>

## Which one to use

| If you want… | Use | What it gives |
|---|---|---|
| A report of what is not met | *Validate quality rules* (`validate`) | A table with what it found |
| To know how two tables differ | *Reconcile with another source* (`reconcile`) | A table with the differences |
| Nothing to go on if the data is wrong | **Assert: check the table** | The same table, if it meets the rules |

The first two are in the menu **Validate**. The last one, in **Control**. It is the only one that can stop the workflow.

<a id="report"></a>

## A report: validate

*Rules of the sales* checks the table before it is cleaned:

<!-- result: checks/rules -->

| check | n_rows | n_failed | passed |
|---|---|---|---|
| No sale is repeated | 14 | 4 | false |
| Every amount is above zero | 14 | 1 | false |

There are two repeated sales, and their four rows count. The workflow goes on: this only reports.

The field `mode` decides which table it gives:

- `summary`: one row for each rule, as in the example.
- `failures`: the rows that do not meet them.
- `flag`: all the rows, with a column for each rule that says whether it is met.

<a id="compare"></a>

## Compare two tables: reconcile

*Against the payments* looks for each sale in `payments` and compares its amount. `keys` is the column that matches them and `compare`, what is compared:

<!-- result: checks/differences -->

| sale | _status | amount_left | amount_right | amount_diff | amount_match | _match |
|---|---|---|---|---|---|---|
| 4 | both | 24 | 20 | 4 | false | false |
| 9 | left_only | 60 | null | null | false | false |
| 20 | right_only | null | 18 | null | false | false |

- Sale 4 is in both, but 4 less was paid.
- Sale 9 was not paid.
- Payment 20 is of no sale.

With `mode` set to `mismatches` only the differences come out, with `detail` all the rows and with `summary` how many there are of each kind.
`tolerance` allows small differences, such as those of rounding.

<a id="assert"></a>

## Stop the workflow: Assert

*Is it ready?* has three rules. The clean sales meet them, so their 11 rows go through. Try what happens if they do not:

1. Select *Is it ready?* and, in **Input**, choose `sales`, the table before it is cleaned.
2. Press **Run**.

The node fails and gives no table. In the tab **Rules** you see that 2 of 3 are not met, and **See the rows that fail** shows them. Press **Undo** to
leave it as it was.

<a id="rules"></a>

## The rules

They are the same ones in a validation and in an Assert. Press **Add a rule** and choose in **What it checks**:

| Rule | It is met if… |
|---|---|
| **No missing values** | The column always has a value |
| **Least percentage of values** | The missing ones are not more than you allow |
| **No duplicates** | No row repeats the values of those columns |
| **Allowed values** | Each value is in your list |
| **Within limits** | It is between a minimum and a maximum |
| **With a format** | The text follows a pattern, such as that of a postal code |
| **Type of the column** | It is a number, a text, a date… |
| **A condition on each row** | What you write is met, such as `amount > 0` |
| **One date before another** | The start is not after the end |
| **Always in order** | The values only go up, or only down |
| **Two equal columns** | They are the same in each row |
| **Is in another table** | The value is in another table, which is connected to the node |
| **A condition on the whole table** | It is met once for all of it, such as `n_rows > 1000`. Only in an Assert |

Give it a **Name of the rule** that is understood without looking at the detail: it is what the report will say.

<a id="severity"></a>

## Warn or stop

In an Assert, each rule says what happens if it is not met:

- **Stop**: the node fails and its table does not go on.
- **Warn and go on**: the table goes on, and the run ends with warnings.
- **Warn and, if it is worse, stop**: it has two limits. For example, it warns if more than 1 % fails and stops if more than 5 % does.
- **Only write it down**: it does not warn. It stays in the tab **Rules**.

The limit is a percentage of the rows. With 0, one that fails is enough.

<a id="mistakes"></a>

## If something goes wrong

- *The preview goes on although a rule is not met.* It is so for you to be able to work. The complete run does stop.
- *A rule on the whole table asks for a value.* Its names are not columns: you have to say where each one comes from. `n_rows`, for example, from
  **How many rows**.
- *You want to use another table when one does not meet them.* An Assert can have an alternative: it is in [Running](running.md#alternative).
