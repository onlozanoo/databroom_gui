# All the nodes

A list to find each node and the page that explains it. They are in the same order as the menus of the canvas.

<a id="source"></a>

## Sources

| Node | What it is for |
|---|---|
| A table of the project | [Start with its data](sources-and-results.md#sources) |
| **Snapshot** | [Start with a copy that does not change](sources-and-results.md#sources) |

<a id="operation"></a>

## Transform

All the operations of Data Cleaning that change one table. The most used ones are in [Choose a step](transform-and-combine.md#choose).

<a id="combine"></a>

## Combine

| Node | What it is for |
|---|---|
| *Join datasets* (`join`) | [Add columns from another table](transform-and-combine.md#join) |
| *Concatenate datasets* (`concat`) | [Put one table under another](transform-and-combine.md#concat) |

<a id="validation"></a>

## Validate

| Node | What it is for |
|---|---|
| *Validate quality rules* (`validate`) | [A report of what is not met](checks.md#report) |
| *Reconcile with another source* (`reconcile`) | [The differences between two tables](checks.md#compare) |

<a id="custom"></a>

## My operations

| Node | What it is for |
|---|---|
| A function of yours | [Do what no step does](reuse.md#own) |
| A macro of yours | [Several steps with their own form](reuse.md#own) |

<a id="subpipeline"></a>

## Subpipelines

| Node | What it is for |
|---|---|
| A saved pipeline | [The same steps in several workflows](reuse.md#subpipelines) |
| **Steps of march**, for example | [A copy of the steps of a table](reuse.md#subpipelines) |

<a id="value"></a>

## Values

Each one takes [a value out of a table](parameters-and-values.md#values), to use it in another step:

| Node | What it takes |
|---|---|
| **The only value** | That of a table with one row |
| **Lowest value**, **Highest value** | The minimum or the maximum of a column |
| **Sum**, **Mean**, **Median** | Those of a column |
| **Standard deviation**, **Variance** | How far apart its values are |
| **First value**, **Last value** | In the order of the rows, without the missing ones |
| **How many values**, **How many different values** | How many a column has |
| **How many rows** | Those of the table |

<a id="decision"></a>

## Control

| Node | What it is for |
|---|---|
| **If: yes or no** | [Choose between two ways](decisions.md#if) |
| **Switch by value** | [One way for each value of something](decisions.md#switch) |
| **Switch by conditions** | [One way for each condition](decisions.md#conditions) |
| **Select: the branch that ran** | [Bring the branches together](decisions.md#select) |
| **Assert: check the table** | [Stop the workflow if the data is wrong](checks.md#assert) |
| **For Each: repeat by groups** | [Repeat the same steps](loops.md) |

<a id="output"></a>

## Output

| Node | What it is for |
|---|---|
| **Output** | [Give a name to a result](sources-and-results.md#outputs) |
| **Show** | [Write a text with values](loops.md#show) |
| **Collection of values** | [Gather one value of each round](loops.md#gives). Only inside a loop |

<a id="document"></a>

## Document

| Node | What it is for |
|---|---|
| **Sticky note** | [A short text](canvas.md#tidy) |
| **Markdown text** | [A text with titles, lists and links](canvas.md#tidy) |
| **Group** | [A frame around several nodes](canvas.md#tidy) |
