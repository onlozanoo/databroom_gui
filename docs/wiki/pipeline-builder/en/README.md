# Pipeline Builder

A *workflow* is a drawing of what you do with your data: where it comes from, which steps it goes through and which results
it gives. You build it once and run it whenever you want. If the data changes, the same steps give the new result.

## Where to start

- [Start from the beginning](quick-start.md), if it is your first time. You build a small workflow, step by step, and save its result.
- [The canvas](canvas.md), if you know your way around. Everything you can do while drawing, with its shortcuts.

## When to use it

| If you want to… | Use |
|---|---|
| Clean one table and see each change | Data Cleaning |
| Put several tables together and get one or more results | Pipeline Builder |
| Repeat the same work every month with other data | Pipeline Builder |
| Take the steps with you as code | Either: the code comes from what you did |

You do not have to choose only one. A workflow starts from the tables of the project, also the ones you cleaned in Data Cleaning.

## Words you will see

- *Node*: each box of the drawing. It is a table, a step or a result.
- *Source*: a node that gives a table of the project. A workflow starts at one or more.
- *Connection*: the line that takes a table from one node to the next.
- *Output*: a node that names a result, so that you can save it.
- *Preview*: the result of a node with the first rows. It appears by itself while you work.
- *Run*: the calculation with all the data. It starts when you ask for it.
