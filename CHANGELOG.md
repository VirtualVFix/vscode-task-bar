# Changelog

**Project files**:

> [README.md](README.md): features, settings and limits

All notable changes to Task Bar are listed here, newest first.

## Links
- [Task Bar repository](https://github.com/VirtualVFix/vscode-task-bar)
- [Tasks, the extension Task Bar replaces](https://github.com/actboy168/vscode-tasks)

## Unreleased
- README: an "AI agents: supported" badge that links to the agents guide. The Project files list under the badges is gone, since the badges link to the changelog, the license and the guide.

## 0.3.1
- README: the table of contents no longer links to "VS Code tasks", a heading that exists only inside the `AGENTS.md` example.
- The agents guide now starts with four scenarios for coding agents: learn the project's commands from its tasks, add a task the user will want, keep tasks working after a rename or move, and hand a long process to the user. The README's For AI agents section lists them, and its `AGENTS.md` snippet now also tells the agent to read the guide before it builds, tests or runs anything.

## 0.3.0
- README: a table of contents.
- Fix: a running task whose icon id already ends with `~spin`, like `"icon": { "id": "sync~spin" }`, got a second `~spin` while running, so VS Code couldn't draw the icon.
- New comment tags `// @tasks.icon=<id>` and `// @tasks.detail=<text>`, next to `// @tasks.pin`. They set the icon and the detail of a task from a comment. They work without a pin. The icon is written as `tools`, `$(tools)` or `tools~spin`.
- Tags form a stack: line comments directly above a task, or directly above another tag of the stack, in any order. A blank line or a plain comment inside the stack breaks it, and the tags above the break are ignored with a warning. A plain comment above the whole stack is fine.
- New icon chain: `options.statusbar.running.icon`, then `@tasks.icon`, then `options.statusbar.icon`, then the task's `icon`. A comment icon keeps the color of the icon it replaces, so the button color doesn't change when you add the tag.
- New detail chain for the list row, the hover and the button tooltip: `@tasks.detail`, then `options.statusbar.detail`, then the task's `detail`.
- Unknown tags, like `@tasks.icn` or `@tasks.pinned`, now log a warning that names the known tags. Before, `@tasks.pinned` was skipped without one.
- Every line comment that starts with `@tasks.` is now a tag line. A value written without `=`, like `// @tasks.pin foo` or `// @tasks.icon:tools`, logs a warning that says to add it. Before, `// @tasks.pin foo` was a plain comment. A broken tag line doesn't break the stack, so the tags around it still apply.
- Behavior change: when a tag repeats in one stack, the first valid one is kept and the later ones log a warning. A broken line doesn't count, so a corrected line below it applies. For two stacked `@tasks.pin` lines the upper one now applies. Before, the lower one did.
- Pin comment warnings are reworded to start with the tag, like `@tasks.pin ignored: it must be on the line directly above a task`. The block comment warning now covers all three tags.
- README: new Comment tags and Choosing an icon sections, with links to the VS Code icon listing and the codicon browser. The agents guide uses the tags.

## 0.2.0
- A hover over the main item always shows the task list above it.
- New setting `taskBar.list.openOnClick`. `statusBar` (default) makes a click, or Enter on the focused item, expand the same list above the item. It stays open until Escape or a click elsewhere, and Tab moves through its links. `quickPick` opens the QuickPick at the top, as before.
- On VS Code builds without the `workbench.action.showHover` command (VS Code 1.81 is one), `statusBar` falls back to the QuickPick. Task Bar checks once at startup.
- New setting `taskBar.statusBar.showMainItem`. Set it to `false` to hide the main item and keep the task buttons.
- The last line of the list for more than 50 tasks now ends with a "Show all tasks" link that opens the QuickPick.
- Removed `taskBar.list.openOn`. Use the hover plus `taskBar.list.openOnClick` in place of `click` and `hover`, and `taskBar.statusBar.showMainItem: false` in place of `commandPalette`.
- Removed the short click tooltip ("Task Bar: 5 tasks, 1 running"). The screen reader label stays.
- `Task Bar: Show Tasks` always opens the QuickPick.
- Adds `docs/agents-task-bar.md`, a guide that tells AI coding agents how to write `tasks.json` for Task Bar.
- README: version, language, VS Code and license badges, and a For AI agents section.
- CI on GitHub Actions, and a release workflow that bumps the version and publishes releases.

## 0.1.1
- Adds the extension icon.

## 0.1.0
- First release. Replaces the Tasks extension (`actboy168.tasks`).
- Reads the tasks of every workspace folder (`.vscode/tasks.json`) and of the `.code-workspace` file.
- One main status bar item opens a task list grouped by folder, with a Workspace group.
- Task list rows show the icon, name, detail and a spinner while the task runs. Row actions: run, Go to Definition, Pin and Unpin.
- A `Run Task...` row opens VS Code's own Run Task picker.
- Three ways to open the list with `taskBar.list.openOn`: `click`, `hover` and `commandPalette`.
- Pin tasks from the list or with `// @tasks.pin` and `// @tasks.pin=<name>` comments. Pinned tasks come first and get a status bar button.
- Buttons for pinned tasks, or for every task with `taskBar.statusBar.items`, with a limit from `taskBar.statusBar.limit`.
- `options.statusbar` fields: `hide`, `label`, `icon`, `color`, `backgroundColor`, `detail`, `filePattern` and `running`. File-level options and `windows`, `osx` and `linux` blocks merge in order.
- Button colors fall back from `options.statusbar.color` to the icon color to `taskBar.statusBar.defaultColor`.
- Folder scope with `taskBar.scope`. Pinned buttons stay when the scope is `current`.
- Sorting with `tasksJson`, `alphabetical`, `recent` and `custom` for pinned and unpinned tasks, plus `taskBar.customOrder` per folder.
- Commands: Show Tasks, Pin Task..., Unpin Task..., Refresh Tasks, and internal `taskBar.runTask` for keybindings with a button number, a label or a task id.
- JSON schema for `options.statusbar` in `tasks.json` and `.code-workspace` files.
- Warnings about skipped tasks, ignored pin comments and invalid `filePattern` values go to the Task Bar output channel.
- Off in Restricted Mode. Needs VS Code 1.81 or newer.
