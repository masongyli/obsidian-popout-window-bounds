# Popout Window Bounds

An Obsidian desktop plugin that keeps the **Settings**, **Community plugins** and **Community themes** pop-out windows inside the screen, and (optionally) remembers their size and position.

## Why

Since Obsidian 1.14, these dialogs open in their own window:

- at a hard-coded size,
- always centered on the main window,
- without remembering where you moved or resized them.

On a small screen, or when the main window isn't maximized, the window can end up partly off-screen, so the title bar's close and minimize buttons can't be reached.

Obsidian already has unused code for saving and restoring pop-out window bounds (`popoutStorageKey`). This plugin turns it on.

## Features

- **Fits on first open**: the window is at most 90% of the main window's size and centered on it.
- **Setting "Remember last position and size"**
  - On (default): reopen where you last left the window.
  - Off: always open at 90% of the main window, centered.
- **Command "Reset saved pop-out window sizes/positions"**: clears the remembered bounds. Close and reopen Settings to apply.

## Install

There is no build step. The plugin is plain JavaScript.

1. Create `<vault>/.obsidian/plugins/popout-window-bounds/`.
2. Copy `main.js` and `manifest.json` into it.
3. In Obsidian, go to **Settings → Community plugins** and enable **Popout Window Bounds**.

## Compatibility

- Desktop only, Obsidian 1.14.0 or later.
- It hooks into Obsidian's internal (undocumented) pop-out modal class. If a future Obsidian version changes that code, the plugin disables itself and shows the notice "this Obsidian version is not supported".
