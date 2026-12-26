# Transform and combine

Steps change a table or put several together. Here you see how to choose the one you need, fill in its fields and write conditions and formulas.

![A workflow that cleans sales, adds their city and sums them](../images/en/combine-light.webp)

<!-- example: clean-and-combine -->

<a id="choose"></a>

## Choose a step

Those that change one table are in **Transform**, and those that put several together, in **Combine**. They are the same ones as in Data Cleaning.

| If you want to… | Use |
|---|---|
| Keep some of the rows | *Filter observations* (`filter_rows`) |
| Take out repeated rows | *Remove duplicates* (`drop_duplicates`) |
| Fill in or take out missing values | *Handle missing values* (`handle_missing`) |
| Unify texts written in several ways | *Normalize text* (`transform_text`) |
| Change some values for others | *Replace or recode values* (`replace_values`) |
| Turn a text into a number or a date | *Convert data types* (`cast_types`) |
| Keep some of the columns | *Keep columns* (`keep_columns`) |
| Compute a new column | *Create variables with formulas* (`derive`) |
| Sum, count or average by groups | *Group and summarize* (`aggregate`) |
| Count how many times each value appears | *Frequencies* (`value_counts`) |
| Sort the rows | *Sort observations* (`sort_rows`) |
| Add columns from another table | *Join datasets* (`join`) |
| Put one table under another | *Concatenate datasets* (`concat`) |

<a id="fields"></a>

## Fill in its fields

The fields are in three places and always have the same values. Use the one that suits you:

- *In the node*: one or two, the most important ones.
- *In the panel on the right*: almost all of them, with their explanation.
- *In* **Configure…**: all of them, with more room. Lists and pairs of values are edited here.

The names of the fields, such as `where` or `on`, are the ones you will see in the code.

<a id="expressions"></a>

## Write conditions and formulas

In the example, *Valid sales* uses a condition and *Price of each unit*, a formula. They are written with the names of the columns:

| Write | It means |
|---|---|
| `amount > 0` | The amount is above zero |
| `product == 'Tea'` | The product is `Tea`. Texts go between quotes |
| `product in ['Tea', 'Mug']` | It is one of the list |
| `amount > 0 and product == 'Tea'` | Both are met. With `or`, one is enough |
| `not (product == 'Tea')` | The opposite |
| `is_null(date)` | The date is missing |
| `round(amount / units, 2)` | A division, with two decimals |
| `if_else(amount >= 60, 'large', 'normal')` | One value if it is met, and another if not |
| `col('Total amount') > 1` | A column with spaces in its name |

> To compare you write two signs: `==`. With only one, the field says that the expression is not valid and does not keep it.

A condition can also use a value that changes, such as a minimum. It is in [Parameters and values](parameters-and-values.md).

<a id="join"></a>

## Join two tables

*Add the city* puts in each sale the data of its customer. The main table, `sales`, goes in by the left, and the one that adds
columns, `customers`, by the right. `on` says which column they have in common.

`how` decides which rows stay:

| `how` | Which rows stay |
|---|---|
| `left` | All those of the left. Without a match, their new columns are empty. This is the usual one |
| `inner` | Only those with a match |
| `right` | All those of the right |
| `outer` | All those of both |
| `semi` | Those of the left with a match, without adding columns to them |
| `anti` | Those of the left without a match |
| `cross` | Each row of one with all those of the other |

`validate` keeps a join from multiplying rows without you noticing. The example uses `m:1`: a customer can have many sales, but is only once
in `customers`. If one was there twice, the step would fail instead of counting their sales double.

Then it is summed by city and sorted:

<!-- result: clean-and-combine/city_totals -->

| city | total |
|---|---|
| Cali | 228 |
| Bogotá | 78 |
| Medellín | 51 |

<a id="concat"></a>

## Put one table under another

*March and April* puts together two files of the same kind. `april` has one column more, `discount`, and `align` decides what happens then:

- `strict`: both have to have the same columns. If not, the step fails.
- `union`: all of them stay, and those that a table does not have are left empty. This is what the example uses.

The total by product of the two months:

<!-- result: clean-and-combine/spring -->

| product | total |
|---|---|
| Coffee | 156 |
| Mug | 36 |
| Tea | 60 |

The order of the tables is changed in **Inputs, in order**, in the panel.

<a id="mistakes"></a>

## If something goes wrong

- *After a join there are more rows than before.* The other table repeats the common column. Set `validate` to `m:1` and take its duplicates out first.
- *The new columns are empty.* The common column is not written the same way in both tables. *Harmonize identifiers* (`normalize_keys`) unifies
  it.
- *A formula with dates fails.* The date is a text. Convert it first with *Convert data types* (`cast_types`).
- *A field is not saved.* It says why under it. Correct it and leave the field with Tab.
