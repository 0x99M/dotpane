---
title: 'Boards: an endless canvas for your panes — Dotpane Docs'
description: 'A board is a canvas without columns: put panes anywhere, group them in sections, zoom from 10% to 200%, and jump to any pane from the Panes list.'
date: 2026-11-20
updated: 2026-11-24
heading: Boards
group: Start
order: 5
related:
  - /docs/quickstart
  - /docs/tv-mode
  - /docs/limits
---

A canvas is one of two kinds. A **Dashboard** is a grid that fits your screen: panes line up in columns and stack on a phone. A **Board** is an endless dotted canvas: put panes anywhere, group them in sections, and zoom out to see everything. Boards are on every plan.

## Make a board

Choose **New canvas** and pick **Board** under **Kind**.

To turn a dashboard into a board, choose **Edit**, open **Canvas settings**, pick **Board** and save. Every pane keeps its place. A board can become a dashboard again only when every pane fits the columns from the top-left, and its sections are removed.

## Move around

- **Drag empty space** to move. Over a pane, hold **Space** and drag, or drag with the middle mouse button.
- **Ctrl + scroll** (⌘ + scroll on a Mac) or **pinch** to zoom, from 10% to 200%. It works over a running pane too.
- One dock in the bottom-right corner has it all: **−** and **+** zoom, the percentage between them is a menu (50%, 75%, 100%, 150%, Fit all), and **Fit all** shows every pane.
- **Map**, on the dock, opens a small map of the whole board. Choose a spot on it to go there.
- **Panes**, on the dock, lists every pane by section. Choose one to go to it.
- On the keyboard: the arrow keys move, **+** and **−** zoom, **0** shows 100% and **1** fits every pane.

Each board remembers where you were, on each device.

## Panes rest when you can't see them

Only panes on the screen, or within one screen of it, run. Panes further away are unloaded until you come back.

Below 45% zoom every pane rests: it shows as a light card with its name, nothing refreshes and no API calls are made. So zooming out over a large board costs nothing. Choose a card to go to that pane.

## Place panes

**Add pane** puts the new pane in the free spot nearest the middle of your screen. In **Edit**, drag a pane to move it and drag its corner to resize it.

Positions and sizes are whole cells. At 100% a cell is 96 pixels wide and as tall as the canvas's cell height. Panes can't overlap, and a pane keeps to the smallest and largest size its manifest allows. A board holds as many panes as a dashboard: 40, or 6 on Free.

## Sections

A section is a named, coloured area that groups panes: one for sales, one for servers, one for the team.

In **Edit**, choose **+ Section** to add one. Drag it to move it and drag its corner to resize it. Select it to change its name or its colour, or to delete it. Deleting a section leaves its panes where they are.

Moving a section moves every pane that is wholly inside it. Sections also group the **Panes** list. A board can have 50.

## Several panes at once

In **Edit** you can choose several panes:

- click a pane, then **Shift + click** others to add or remove them,
- **Shift + drag** on empty space to draw a box around them,
- or tick them in the **Panes** list.

Drag one of the chosen panes and they all move. The bar that appears can open a pane’s **Options** (when one is chosen), **Align tops**, **Align left edges**, **Make a section** around them, or **Zoom to them**. A move that would put one pane on another is refused, and nothing moves. **Escape**, or a click on empty space, lets go.

This works when you are zoomed out to cards too: drag a card to move its pane, press it to choose it.

## On a phone

Below 768 pixels wide a board opens as a **List** of its panes in reading order; choose **Board** to look around it by dragging and pinching. Editing the layout needs a wider screen.

## On a TV

[TV mode](/docs/tv-mode) scales the whole board down to fit the screen, so a board with a few large panes reads well from across a room.
