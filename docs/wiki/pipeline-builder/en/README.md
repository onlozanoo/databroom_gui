# Pipeline Builder

A *workflow* is a drawing of what you do with your data: where it comes from, which steps it goes through and which results
it gives. You build it once and run it whenever you want. If the data changes, the same steps give the new result.

## Where to start

- [Start from the beginning](quick-start.md), if it is your first time. You build a small workflow, step by step, and save its result.
- [A full case](full-case.md), if you want to see what it can do. The closing of a month that uses almost everything.
- [Problems and solutions](troubleshooting.md), if something does not work.

In the app, the “?” of the menus, the panel and the dialogs opens this guide where it is explained. The search is in the contents of the
guide.

## What you want to do

| If you want to… | Read |
|---|---|
| Draw with ease | [The canvas](canvas.md) |
| Choose the data, and save what comes out | [Sources and results](sources-and-results.md) |
| Clean, compute and put tables together | [Transform and combine](transform-and-combine.md) |
| Make sure that the data is right | [Check the data](checks.md) |
| Change a number in a single place | [Parameters and values](parameters-and-values.md) |
| Do one thing or another according to the data | [Decisions](decisions.md) |
| Repeat the same by city, month or file | [Loops](loops.md) |
| Use the same steps in several workflows, or your own | [Reuse steps](reuse.md) |
| Decide what runs, when and what happens if it fails | [Running](running.md) |
| Take a script away | [The code](code.md) |
| Send it to someone else | [Sharing](sharing.md) |
| Find a node | [All the nodes](all-nodes.md) |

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
- *Branch*: one way through the drawing. Several can leave from a node.
- *Output*: a node that names a result, so that you can save it.
- *Preview*: the result of a node with the first rows. It appears by itself while you work.
- *Run*: the calculation with all the data. It starts when you ask for it.
