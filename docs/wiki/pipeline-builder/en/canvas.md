# The canvas

This is where the workflow is drawn. Everything you do with the mouse can also be done with the keyboard or from the panel on the right.

<!-- example: sales-by-city -->

<a id="add"></a>

## Adding nodes

The nodes are in the menus above the canvas, by family. Each menu explains what it is for when you point at it.

- Press a node and it appears below the one you have selected.
- Drag it to put it wherever you want.
- Type in **Search nodes** to find it by its name.
- Right-click the canvas to open the same menus right there.

<a id="connect"></a>

## Connecting

Drag from the point under a node to the point over another. You can also choose where the data comes from in the panel, in
**Input**.

- A connection that cannot be is not made, and you are told why. For example, if it would form a circle.
- Several connections can leave a node: its data goes to all of them.
- An input takes only one connection. To change it, remove the one it has first or choose another in the panel.
- To concatenate, connect several tables to the same input, and change their order in **Inputs, in order**.

<a id="panel"></a>

## The panel on the right

It shows what you have selected. What you type in a field is kept when you leave it, with Tab for example.

- **Label** gives the node a name of your own. It does not change what is computed.
- **Configure…** opens all the fields in a window, with more room. The fields that are lists are edited there.
- A value that is not valid is not kept: the field says what is wrong and holds what you typed.

Drag its edge to make it wider. **Hide the selection panel** folds it.

<a id="tidy"></a>

## Tidying up and explaining

It is all in **Document**. None of it changes what is computed.

- **Sticky note**: a short text.
- **Markdown text**: a text with headings, lists and links.
- **Group**: a frame around several nodes. They move together and it can be folded.

To group what is already drawn, select it and press **Group**. Each node can also have a **Comment**, in its panel.

<a id="undo"></a>

## Undoing

**Undo** and **Redo** are in the toolbar. Each gesture is one step back. When you point at it, the button says whether that step changes
what is computed or only the drawing.

<a id="problems"></a>

## Problems

The toolbar says how many problems the workflow has. Press it to see the list: each one takes you to its node.

<a id="keys"></a>

## Shortcuts

On macOS, use Cmd instead of Ctrl.

| Key | What it does |
|---|---|
| Ctrl+click | Adds to the selection |
| Shift+drag | Selects what is left inside |
| Arrows | Move what is selected |
| Delete | Removes what is selected |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+C, Ctrl+V | Copy, paste |
| Ctrl+D | Duplicates |
| Ctrl+A | Selects everything |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| Ctrl+S | Saves the project |

The shortcuts of the canvas work with the focus on it. They do nothing while you type in a field.

<a id="view"></a>

## Moving around the drawing

- Drag the background to move and use the wheel to zoom.
- **Fit the whole graph** fits the whole drawing on the screen.
- **Center on the selection** takes you to what is selected.
- The panel below can be folded with **Hide the results**, to have more room.
