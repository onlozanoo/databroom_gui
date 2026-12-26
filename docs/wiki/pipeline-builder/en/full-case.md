# A full case

The shop closes the month. The sales have to be cleaned, checked and compared with the payments, and someone wants to know whether each city met its
goal. This workflow does it all, and next month it is enough to change the data.

![The workflow of the closing of the month](../images/en/full-case-light.webp)

<!-- example: closing -->

Open it beside this page and press **Run**. Each section explains a part and links to the page that tells it in full.

<a id="clean"></a>

## 1. Clean

*Clean sales* is a [subpipeline](reuse.md#subpipelines): it takes out the repeated sales and those with an impossible amount. Of 14 rows 11 are left.
As it comes from a saved pipeline, the same node is in the other workflows of the example.

<a id="check"></a>

## 2. Check

*Is it ready?* is an [Assert](checks.md#assert) with two rules: the table has rows and no sale is repeated. If one is not met, nothing goes
on. That way nobody sends a closing made with an empty file.

<a id="compare"></a>

## 3. Compare with the payments

*Against the payments* [reconciles](checks.md#compare) the sales with the table `payments`. The result `to_check` has three cases: a sale that was paid short, one that
was not paid and a payment that is of no sale. It is the list for whoever keeps the accounts.

<a id="sum"></a>

## 4. Sum and compare with the goal

Four steps in a row:

1. *Add the city* [joins](transform-and-combine.md#join) with `customers`. With `validate` set to `m:1`, a repeated customer cannot inflate the total.
2. *Total by city* counts the sales and sums their amounts.
3. *Add the goal* joins with `goals`.
4. *How much of the goal* computes the percentage with a [formula](transform-and-combine.md#expressions): `round(total / goal * 100, 1)`.

<!-- result: closing/closing -->

| city | n_sales | total | goal | percent |
|---|---|---|---|---|
| Cali | 6 | 228 | 200 | 114 |
| Bogotá | 3 | 78 | 100 | 78 |
| Medellín | 2 | 51 | 50 | 102 |

<a id="decide"></a>

## 5. Decide whether to tell someone

*Did all of them get there?* is an [If](decisions.md#if): it looks at whether the lowest percentage reaches the parameter `needed`, which is 100. It does not, so
the table goes by **No** and the list of the cities that fell short is made:

<!-- result: closing/behind -->

| city | n_sales | total | goal | percent |
|---|---|---|---|---|
| Bogotá | 3 | 78 | 100 | 78 |

Try it [with another value](parameters-and-values.md#other): with `75`, all of them get there and that list is not made.

<a id="tell"></a>

## 6. Tell it

*One line for each city* is a [loop](loops.md#show) that shows a sentence for each one. They are in the tab **Rounds**. The first one:

```
Cali: 228 of 200 (114 %)
```

<a id="next"></a>

## Next month

1. Change the data: choose another table in **Dataset**, in the panel of `sales` and in that of `payments`.
2. Press **Run**.
3. Press **Save results…**, or save the closing once as a [linked](sources-and-results.md#datasets) table and update it each month.

<a id="yours"></a>

## Make it yours

Three changes to practise:

- Add a rule to the Assert: that `amount` is **Within limits**.
- Change *One line for each city* so that it also says how many sales there were.
- Connect one more **Output**, with the total by product.
