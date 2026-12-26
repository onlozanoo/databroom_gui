# Reuse steps

If you repeat the same steps in several workflows, put them in a single node. And if no step does what you need, write it yourself.

![A workflow with a saved pipeline and a function of its own](../images/en/reuse-light.webp)

<!-- example: reuse -->

<a id="subpipelines"></a>

## Subpipelines: several steps in one node

*Clean sales* takes out the repeated sales and those with no amount. It is in almost all the workflows of the example. A subpipeline can
be made in three ways:

- *From a saved pipeline.* In Data Cleaning, **Save the steps as a pipeline…** keeps them with a name. Then it is in the menu **Subpipelines**.
- *From the steps of a table.* In the same menu, choose **Steps of march**, for example. It is a copy.
- *From what you have drawn.* Select several steps in a row and press **Turn into a subpipeline**.

In its panel, **Steps** says which ones it has.

<a id="own"></a>

## Functions and macros

The menu **My operations** has yours, those of the project and those of your library:

- *A macro* is several steps with a form of its own, where you leave in sight only the fields that change. It is made in Data Cleaning, with **Create
  macro…**.
- *A function* is Python code written by you. It is made in the Code module, with **New operation**.

In the example, `add_tax` is a function with three fields: the column, the rate and the name of the new column. With a rate of `0.1`:

<!-- result: reuse/with_tax -->

| product | total | with_tax |
|---|---|---|
| Coffee | 225 | 247.5 |
| Tea | 72 | 79.2 |
| Mug | 60 | 66 |

<a id="review"></a>

## Review the code before running it

A function that comes from outside does not run by itself. That of the example is like this too: when it runs, its node says **Failed** and the rest of the
workflow goes on.

1. Select it and press **Review code**.
2. Read what it does. It is a program: it can read, change or delete your files and use the network.
3. If you trust it, tick **I have read the code and I trust it** and press **Allow and run**.

It is remembered on this computer, for that exact code. If it changes, you are asked again. What you write yourself asks for no review.

<a id="versions"></a>

## What happens if the original changes

In the panel, **Version** says what the node does when you change the pipeline, the macro or the function it came from:

| Option | What it does | When to use it |
|---|---|---|
| **Pinned version** | It stays as it is until you choose another | Almost always. It is the one it starts with |
| **Always the latest** | It changes with the original | If you want to correct something once for all the workflows |
| **A copy of its own** | It follows nothing | If you are going to change it only here |

The canvas marks the nodes that have another version available. **Versions…** shows what would change with each one, and nothing changes until you
press **Use this version**.

<a id="mistakes"></a>

## If something goes wrong

- *It cannot be turned into a subpipeline.* The steps have to be in a row, each one connected only to the next. Take out of the selection those
  that branch off.
- *A step takes a value from somewhere else.* A subpipeline cannot have it inside. Write the value in the step first, or leave it out.
- *The function fails with all the data.* The tab **Logs** says on which line.
- *You corrected the pipeline and the workflow is the same.* The node has a pinned version. Press **Versions…** and choose the new one.
