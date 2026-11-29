# Changelog

**Project files**:

> [README.md](README.md): features, settings and limits

All notable changes to Task Bar are listed here, newest first.

## Links
- [Task Bar repository](https://github.com/VirtualVFix/vscode-task-bar)
- [Tasks, the extension Task Bar replaces](https://github.com/actboy168/vscode-tasks)

## Unreleased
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
