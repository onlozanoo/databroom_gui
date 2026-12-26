# Decisions

A decision looks at the data or at a parameter and chooses which branch the table follows. The whole table goes by one of them: it is not
shared out. To keep some of its rows, use *Filter observations* (`filter_rows`).

Everything is in the menu **Control**.

| If you want… | Use |
|---|---|
| To choose between two ways | **If: yes or no** |
| One way for each value of something | **Switch by value** |
| One way for each condition, in order | **Switch by conditions** |
| To go back to a single way | **Select: the branch that ran** |

<a id="if"></a>

## If: yes or no

![An If with its two branches: only one ran](../images/en/if-light.webp)

<!-- example: if -->

*Was the goal met?* compares the total of the sales with the parameter `target`. Its **Condition** is `total >= target`. The total is 357 and the
target, 300, so the table goes by **Yes**, and you get the list of those who bought most:

<!-- result: if/to_thank -->

| name | total |
|---|---|
| Ana | 69 |
| Marta | 99 |
| Sofía | 66 |
| Juan | 60 |

Try it with another value: in the menu beside **Run**, choose **Run with other values…** and write `400`. Now it goes by **No** and the
result is `to_call`, with Luis and Pedro.

To make one:

1. Add **If: yes or no** and connect the table to it.
2. Write the **Condition**. Its names are not columns, because it is checked once for the whole table.
3. In **Where its values come from**, press **Choose…** in each name: a parameter, the value of another step or a measure of the table, such as
   the sum of a column.
4. Connect each output to what has to happen. One of them can be left unconnected.

<a id="switch"></a>

## Switch by value

![A Switch with two reports, and a Select that takes the one that was made](../images/en/switch-light.webp)

<!-- example: switch -->

*Which report?* looks at the parameter `by`. With `city` it sums by city, and with `product`, by product. The result is always called `report`:

<!-- result: switch/report -->

| group | total |
|---|---|
| Cali | 228 |
| Bogotá | 78 |
| Medellín | 51 |

- The **Value to compare** can be a text, a whole number, a date or a yes or no.
- Each case has one or more values, one on each line.
- The table goes by **Other** if no case matches. If you do not connect it and it is needed, the step fails and says so.

If what is compared is a parameter with a list of allowed values, the panel tells you which ones have no case and adds them for you.

<a id="conditions"></a>

## Switch by conditions

Each case has a condition, such as `total >= 1000`. They are checked in order and the first one that is met wins, so the order matters: put
the most demanding one first. Drag a case to move it.

Use it for ranges and decimals. In **How it chooses** you can go from one mode to the other: the canvas draws them differently, so that you see which
one it is.

<a id="select"></a>

## Select: bring the branches together

After a decision there are several branches and only one runs. *The one that ran* gives the table of that one, and what comes after does not
have to know which it was.

- **Fill in columns** makes the result always have the same columns. Those that a branch does not have are left empty.
- **Optional** makes the step be left out, instead of failing, if none of them ran.

To put together the tables of several branches, and not choose one, use *Concatenate datasets* (`concat`) and tick **Allow skipped branches**.

<a id="skipped"></a>

## The branches that are not chosen

Their nodes say **Branch not chosen**. It is not an error: there was no need to compute them.

- Their results are not saved. If there was a file from another time, it stays as it was.
- You can work on them all the same. Select a node and press **See it anyway with a sample**.

<a id="mistakes"></a>

## If something goes wrong

- *The preview chooses another branch.* It decides with the first rows. The one that counts is that of the complete run.
- *A name has no value.* In a decision, names are not columns. Choose where it comes from in **Where its values come from**.
- *The Switch fails and says that no case matches.* Add a case with that value or connect **Other**.
- *A step that gets two branches does not run.* It lacks the one that was not chosen. Put a **Select** before it.
