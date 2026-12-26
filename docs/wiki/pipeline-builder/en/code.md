# The code

All you build on the canvas can be taken away as a script. It works without the app: you can read it, keep it, schedule it to run
by itself or give it to someone else.

![The code of a step, under the canvas](../images/en/code-light.webp)

<!-- example: clean-and-combine -->

<a id="see"></a>

## See it

Open the tab **Code**, in the panel below. It does not have to run first. The first list says which part you see:

- **Only “Total by city”**: the lines of the selected node. It is for understanding what it does.
- **“Total by city” and what it needs**: a complete script up to it.
- **“Total by city”, what uses it and what they need**: the whole branch.
- **The whole workflow**: the complete script, with all the outputs.

It changes along with the workflow.

<a id="languages"></a>

## In which language

Choose it in **Language**. Not all of them can do the same:

| What the workflow uses | Python | R | SQL Server |
|---|---|---|---|
| Usual steps, joins and sums | Yes | Yes | Yes, almost all |
| If, Switch and Select | Yes | Yes | No |
| Show | Yes | Yes | No |
| Loops | Yes | No | No |
| Assert and alternatives | Yes | No | No |
| Your functions | Yes | No | No |

In Python there are three versions: with Databroom, which is the shortest, with pandas and with Polars. The last two do not need Databroom.

If something cannot be written in a language, the script stops there and says so. It never does something different instead.

<a id="take"></a>

## Take it away

- **Copy** puts it on the clipboard.
- **Save as script…** writes a file, in the project or in another folder.
- **Export notebook…** makes a Jupyter notebook with a cell for each step.
- **Open in Code** takes it to the Code module, where it can be edited and run. What you change there does not change the workflow.

The script reads your files by their full path. If you move them or run it on another computer, change those paths, which are at the start.

<a id="order"></a>

## In which order the steps are written

When there are several branches, their steps can be written in more than one order. **Order…** decides it:

- **Automatic**: the steps of a branch go together. It is usually enough.
- **Assisted**: you choose at the points where several could go.
- **Manual**: you drag each step to its place.

A step never goes before what it needs. This changes how the script reads, not what it computes nor how the workflow runs.

<a id="differences"></a>

## What the script does in another way

Over the code, some notices say how it is not the same as the workflow. The most frequent ones:

- It uses a single engine for everything, even if some step has its own.
- It does not try again a step that fails, and it stops if a branch fails.
- If a step is frozen, it reads the saved table.

<a id="mistakes"></a>

## If something goes wrong

- *The script stops at a step.* That language cannot write it. Try one of Python.
- *It asks before writing the code.* For some languages the data has to be read, and there is a lot of it. Press **Write the code**.
- *The script does not find a file.* The path is that of your computer. Change it at the start of the script.
