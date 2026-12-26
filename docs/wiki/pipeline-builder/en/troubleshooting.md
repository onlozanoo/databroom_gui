# Problems and solutions

Look here for the message you see. If a node fails, the whole message is in the tab **Logs**, in the panel below.

<a id="before"></a>

## Before running

| What you see | What happens | What to do |
|---|---|---|
| **Not configured** | A connection or a field is missing | Press the notice of the problems, in the toolbar: it takes you to the node |
| The connection is not made | That input already has one, or it would make a circle | Remove the one there is, or change it in **Input**, in the panel |
| The columns are not known yet | Something before it cannot be computed | First put right the first node with problems |
| A name has no value | In a decision or in an Assert, names are not columns | Choose where it comes from in **Where its values come from** |
| The project does not have that dataset | It was removed, or its name changed | Choose another in **Dataset**, in the panel of the source |

<a id="running"></a>

## When it runs

| What you see | What happens | What to do |
|---|---|---|
| **Failed** | The step could not work with its data | Read the reason in the **Logs**. It is usually a column that is missing or a type that is not valid |
| **Blocked** | Something before it failed | Put right the one that says **Failed**, not this one |
| It has not run: first review its code | It has a function that was not written on this computer | [Review it](reuse.md#review) |
| The table does not meet its rules | An Assert has done its work | Look at the rows in the tab **Rules**. Correct the data or the rule |
| A parameter has no value | Neither the workflow, nor the project, nor this computer has it | Write it in **Parameters: 1**, in the toolbar |
| A join fails because of repeated rows | `validate` asks for a single row for each key and there are more | Take the duplicates out of the other table, or change `validate` |
| The loop has nothing to go over | Its table came empty | Look at the step before the loop |

<a id="results"></a>

## With the results

| What you see | What happens | What to do |
|---|---|---|
| **Old** | Something changed after it ran | Press **Run** |
| The preview does not give the same as the run | It uses only the first rows | Trust the one that says **Complete** |
| **Branch not chosen** | A decision chose another | It is normal. It is in [Decisions](decisions.md#skipped) |
| There are more rows than before a join | The other table repeats the key | Set `validate` to `m:1` |
| A new column is empty | The keys do not match, or a formula divides by zero | Compare the two keys in the tab **Schema** and in the rows |
| It cannot be saved | A complete and current run is missing | Press **Run** and then **Save results…** |

<a id="slow"></a>

## If it is slow

- Set the mode **Manual**, in the menu beside **Run**.
- Lower the **Sample: 1000**, in the panel below.
- [Freeze](running.md#freeze) the step that takes longest.
- Try the [engine](running.md#engine) Polars.
- Take out early the columns and the rows that you are not going to use.

<a id="saved"></a>

## If you fear you have lost something

- **Undo** goes back step by step, also what you removed.
- The workflow is saved with the project. If the app closed without saving, when you open it again it offers to recover the changes.
- Your data files are never modified.
