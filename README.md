# Task Bar

[![Version](https://img.shields.io/github/package-json/v/VirtualVFix/vscode-task-bar?label=version)](CHANGELOG.md)
[![Language](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](https://github.com/VirtualVFix/vscode-task-bar)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.81.0-007ACC)](https://code.visualstudio.com/)
[![License](https://img.shields.io/github/license/VirtualVFix/vscode-task-bar)](LICENSE)

**Project files**:

> [CHANGELOG.md](CHANGELOG.md): what changed in each version
> [docs/agents-task-bar.md](docs/agents-task-bar.md): how AI agents should write tasks.json for Task Bar
> [docs/release-task-bar.md](docs/release-task-bar.md): CI, version bumps and releases
> [LICENSE](LICENSE): MIT license

Task Bar puts the tasks of every folder in your workspace into the VS Code status bar. One main item opens a grouped task list. Tasks you pin also get a status bar button of their own. It works with one folder and with multi-root workspaces, and it replaces the Tasks extension (`actboy168.tasks`). The `options.statusbar` blocks you wrote for Tasks keep working.

## Links
- [Tasks in VS Code](https://code.visualstudio.com/docs/editor/tasks)
- [Multi-root workspaces](https://code.visualstudio.com/docs/editing/workspaces/multi-root-workspaces)
- [Icons in labels](https://code.visualstudio.com/api/references/icons-in-labels)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)
- [Tasks, the extension Task Bar replaces](https://github.com/actboy168/vscode-tasks)
- [Task Bar repository](https://github.com/VirtualVFix/vscode-task-bar)

## Contents
- [Install](#install)
- [What it does](#what-it-does)
  - [How it differs from Tasks](#how-it-differs-from-tasks)
- [The task list](#the-task-list)
  - [Row actions](#row-actions)
  - [Opening the list](#opening-the-list)
  - [Scope](#scope)
  - [Sorting](#sorting)
- [Pinning](#pinning)
  - [Pin from the list](#pin-from-the-list)
  - [Pin with a comment](#pin-with-a-comment)
- [Status bar buttons](#status-bar-buttons)
  - [Text and icon](#text-and-icon)
  - [Colors](#colors)
  - [Buttons that follow the active file](#buttons-that-follow-the-active-file)
  - [Limit](#limit)
- [Options in tasks.json](#options-in-tasksjson)
  - [File-level options and platform blocks](#file-level-options-and-platform-blocks)
- [Settings](#settings)
- [Commands](#commands)
  - [Keybindings](#keybindings)
- [Moving from Tasks](#moving-from-tasks)
- [Output channel](#output-channel)
- [For AI agents](#for-ai-agents)
- [VS Code tasks](#vs-code-tasks)
- [Limits](#limits)

## Install
Task Bar needs VS Code 1.81 or newer and a trusted workspace. Install it from the `.vsix` file:

```sh
code --install-extension vscode-task-bar-<version>.vsix
```

To build the `.vsix` from the source:

```sh
npm ci
npm run package
```

## What it does
- Reads `.vscode/tasks.json` of every workspace folder, and the `tasks` section of the `.code-workspace` file.
- Shows one main item in the status bar. A hover shows the task list above it. A click expands the same list, or opens it as a QuickPick, as you choose. The item can be hidden.
- Groups the list by folder, with pinned tasks first. Sorting and a scope filter are settings.
- Gives each pinned task a status bar button with its own text, icon and colors.
- Shows a spinner on the row and the button while a task runs.
- Adds completion for `options.statusbar` in `tasks.json` and in `.code-workspace` files.

The main item and the pinned task buttons. `dev` is running, `deploy` has a warning background:

![The Tasks item and pinned task buttons in the status bar](docs/images/status-bar.png)

The task list above the main item, on hover or click, grouped by folder, with Go to Definition and Pin links on each row:

![The task list above the Tasks item](docs/images/task-list-above-item.png)

### How it differs from Tasks
- Tasks puts every task on its own button. Task Bar puts only pinned tasks on buttons. Set `taskBar.statusBar.items` to `all` to get a button for every task again.
- Task Bar has a grouped list, a folder scope, pinning and four sort modes. Tasks has none of these.
- Task Bar reads the task files itself. It asks VS Code for its task providers (npm, gulp and others) only when you run a task, so large repositories stay quick.
- Tasks without a label are skipped, which Tasks didn't do. The setting names and the command ids changed. The Limits and Moving from Tasks sections below list them.

## The task list
The QuickPick opens at the top of the window. Type to filter by name or detail. The list above the main item has the same groups and rows, see Opening the list.

![The task list as a QuickPick, grouped by folder](docs/images/task-list.png)

With two or more groups, a header named after each folder separates them. The tasks of the `.code-workspace` file form a group called Workspace, after the folders. With one group there are no headers. A folder with no visible tasks has no group.

Inside a group, pinned tasks come first, then the rest. Each part has its own sort setting.

Each row shows the task's icon, its name, and its detail as a description. The icon spins while the task runs, and a task with no icon gets a spinner. The last row, `Run Task...`, opens VS Code's own Run Task picker. It stays visible while you filter.

### Row actions
| Action | How | What it does |
|--------|-----|--------------|
| Run | Click the row or press Enter | Runs the task and closes the list |
| Go to Definition | Row button | Opens the task file with the cursor on the start of the `"label"` property, and closes the list |
| Pin | Row button | Pins the task. The list stays open |
| Unpin | Row button | Unpins the task. The list stays open |
| Open the pin comment | Row button of a comment pin | Opens the task file at the `@tasks.pin` comment, and closes the list |

Row buttons show only on the row under the mouse, and the keyboard can't reach them. Use `Task Bar: Pin Task...` and `Task Bar: Unpin Task...` to pin from the keyboard.

### Opening the list
A hover over the main item always shows the task list above it. Click a name to run the task, and use the icons for Go to Definition and pin or unpin. A plain mouse hover hides when you press a key.

`taskBar.list.openOnClick` picks what a click on the main item, or Enter on the focused item, does.

| Value | Behavior |
|-------|----------|
| `statusBar` | The same list expands right above the item. It stays open until you press Escape or click elsewhere, and Tab moves through its links. This is the default |
| `quickPick` | The searchable QuickPick opens at the top of the window |

`taskBar.statusBar.showMainItem` set to `false` hides the main item. The task buttons stay. Open the list with `Task Bar: Show Tasks` or a keybinding.

`Task Bar: Show Tasks` always opens the QuickPick. The list above the item shows at most 50 tasks. Its last line tells how many more there are, with a "Show all tasks" link that opens the QuickPick.

On a VS Code build without the `workbench.action.showHover` command, `statusBar` falls back to the QuickPick. Task Bar checks for the command once at startup. VS Code 1.81 doesn't have it.

### Scope
`taskBar.scope` set to `current` limits the list, and the buttons of `taskBar.statusBar.items: all`, to the current folder. The current folder holds the file in the active editor. With no editor, or a file outside every folder, it is the first folder. The Workspace group and every pinned button stay visible.

### Sorting
`taskBar.list.sort` orders the unpinned tasks of each group. `taskBar.pinned.sort` orders the pinned tasks of each group and their buttons. Both take the same values.

| Value | Order |
|-------|-------|
| `tasksJson` | The order in the task file |
| `alphabetical` | By the shown name without a leading `$(icon)`. Case is ignored. The running label doesn't count |
| `recent` | The task started last comes first. Tasks that never ran follow in file order. Every start counts, also from VS Code's own Run Task |
| `custom` | The order of `taskBar.customOrder`, then the tasks it doesn't list, in file order |

`taskBar.customOrder` lists real task labels, not the names shown after a pin name or `options.statusbar.label`. It is resource-scoped, so each folder can set its own in its `.vscode/settings.json`. A value in user or workspace settings applies to every folder without its own. The Workspace group uses the user or workspace value.

```jsonc
// <folder>/.vscode/settings.json
{
  "taskBar.customOrder": ["build", "test", "lint"]
}
```

Set `taskBar.list.sort` or `taskBar.pinned.sort` to `custom` in your user or workspace settings to use it.

## Pinning
A pinned task moves to the top of its group and gets its own status bar button. Pinned buttons stay in the status bar when `taskBar.scope` is `current`, even for a task of another folder.

### Pin from the list
Use the Pin row button, or `Task Bar: Pin Task...` from the command palette. These pins live in VS Code's workspace storage, keyed by folder and task label, so they stay with the workspace and don't change your files. Unpin them the same way. A pin whose task was renamed or removed does nothing.

### Pin with a comment
Put `// @tasks.pin` on the line directly above a task object. `// @tasks.pin=<name>` also sets the name shown in the list and on the button. The task still runs under its real label.

```jsonc
"tasks": [
  // @tasks.pin
  {
    "label": "build",
    "type": "shell",
    "command": "npm run build"
  },
  // @tasks.pin=all tests
  {
    "label": "Run whole test suite",
    "type": "shell",
    "command": "npm test"
  }
]
```

This works in `tasks.json` and in the `tasks` section of a `.code-workspace` file. Spaces around `=` are fine, and the name is trimmed. An empty name pins the task under its normal name.

The comment must be a line comment on its own line, and the task's opening brace must start on the next line. The pin is ignored, with a warning in the output channel, when:

- another comment or a blank line sits between the comment and the task
- the comment follows other text on its line
- the comment is outside the `tasks` array or inside a task object
- the pin is a block comment such as `/* @tasks.pin */`

```jsonc
// @tasks.pin
// This second comment breaks the pin.
{
  "label": "not pinned"
}
```

`// @tasks.pin foo` and `// @tasks.pinned` aren't pin comments and are skipped without a warning. With two pin comments stacked above one task, the lower one applies.

A task pinned by a comment can't be unpinned from the UI. Its Unpin action opens the file at the comment, and you delete the comment yourself. When a task has both kinds of pin, the comment wins.

## Status bar buttons
By default only pinned tasks get a button. With `taskBar.statusBar.items` set to `all`, every task that isn't hidden gets one. A click on a button runs its task.

Buttons sit to the right of the main item. Their order is the folder order of the workspace, then the Workspace group. Inside a folder, pinned tasks come first in `taskBar.pinned.sort` order, then the rest in `taskBar.list.sort` order.

### Text and icon
The button text is the icon, a space, then the name. The name is the first of these that is set:

1. `options.statusbar.running.label`, while the task runs
2. The pin comment name
3. `options.statusbar.label`
4. The task's `label`

The icon is `options.statusbar.icon`, else the task's own `icon`. The name can also hold `$(icon)` syntax of its own, for example `$(beaker) lint`. While the task runs, the icon spins. Use `options.statusbar.running.icon` to swap it. A running task with no icon at all gets `$(sync~spin)`.

The tooltip is `options.statusbar.detail`, else the task's `detail`. A button with neither has no tooltip. The tooltip is always plain text.

### Colors
The text color of a button is the first of these that is set:

1. `options.statusbar.running.color`, while the task runs
2. `options.statusbar.color`
3. The `color` of the icon that is shown
4. `taskBar.statusBar.defaultColor`
5. The theme default

A color is `#RRGGBB` or a theme color ID such as `terminal.ansiGreen`.

The background is `options.statusbar.running.backgroundColor` while running, else `options.statusbar.backgroundColor`. VS Code allows only `statusBarItem.errorBackground` and `statusBarItem.warningBackground`. A button with a background ignores its text color, because VS Code swaps in the matching foreground. Icon colors show on buttons only.

### Buttons that follow the active file
`options.statusbar.filePattern` is a regular expression tested against the full path of the file in the active editor. It isn't anchored. The button shows only while the path matches.

- With no active file, or an untitled one, the button is hidden.
- An invalid pattern hides the button and writes one warning to the output channel. The pattern is checked only for tasks that could get a button (pinned, or every task with `items: all`), so an unpinned task's bad pattern logs nothing.
- It affects buttons only. The task stays in the list.
- Buttons hidden by it don't count toward `taskBar.statusBar.limit`.
- In JSON, double each backslash. Windows paths use backslashes, so match both with `[\\\\/]`.

```jsonc
"options": {
  "statusbar": {
    "filePattern": "test_.*\\.py$"
  }
}
```

### Limit
`taskBar.statusBar.limit` is the most buttons to show. `null` means no limit and `0` means no buttons. The limit counts the buttons in the order above, so a low limit can cut the pinned tasks of a later folder. Tasks past the limit stay in the list. There is no "..." button for them.

## Options in tasks.json
Per-task options go in `options.statusbar`. The names match Tasks.

| Field | Type | What it does |
|-------|------|--------------|
| `hide` | boolean | Hides the task from the list and the status bar, even when it is pinned |
| `label` | string | Name of the task in the list and on its button. Supports `$(icon)` syntax |
| `icon` | `{ "id", "color" }` | `id` is a codicon name. `color` is a theme color ID that feeds the button color chain |
| `color` | string | Text color of the button, `#RRGGBB` or a theme color ID |
| `backgroundColor` | string | `statusBarItem.errorBackground` or `statusBarItem.warningBackground` |
| `detail` | string | Tooltip of the button and description of the list row |
| `filePattern` | string | Regular expression for the active file's path, see above |
| `running` | object | Overrides used while the task runs: `label`, `icon`, `color`, `backgroundColor` |

A task's own `"hide": true` also hides it from Task Bar, the same way VS Code's Run Task picker skips it. A field that `running` leaves out keeps its normal value.

```jsonc
{
  "label": "watch",
  "type": "shell",
  "command": "npm run watch",
  "icon": { "id": "eye" },
  "detail": "Rebuild on every change",
  "options": {
    "statusbar": {
      "label": "$(beaker) watch",
      "color": "#22C1D6",
      "running": {
        "label": "watching",
        "icon": { "id": "eye", "color": "terminal.ansiGreen" },
        "backgroundColor": "statusBarItem.warningBackground"
      }
    }
  }
}
```

### File-level options and platform blocks
`options.statusbar` also works at the top of `tasks.json`, where it applies to every task. In a `.code-workspace` file, it goes inside the `tasks` object. Each level can have a platform block (`windows`, `osx` or `linux`) with its own `options.statusbar`. Only the block for the current system applies.

The levels merge field by field, later wins:

1. File-level `options.statusbar`
2. File-level platform block
3. The task's `options.statusbar`
4. The task's platform block

A value of the wrong type, or an empty string, doesn't override an earlier level. A task's own `icon`, `detail` and `hide` come from the task object, not from its platform block.

```jsonc
{
  "version": "2.0.0",
  "options": {
    "statusbar": { "color": "#22C1D6" }
  },
  "tasks": [
    {
      "label": "open",
      "type": "shell",
      "command": "./open.sh",
      "options": {
        "statusbar": { "label": "$(folder) open" }
      },
      "windows": {
        "options": { "statusbar": { "label": "$(folder) explorer" } }
      },
      "osx": {
        "options": { "statusbar": { "label": "$(folder) finder" } }
      }
    }
  ]
}
```

A file-level `options.statusbar.hide` set to `true` hides every task of the file. A task can set `hide` to `false` in its own `options.statusbar` to bring itself back.

## Settings
| Setting | Values | Default | What it does |
|---------|--------|---------|--------------|
| `taskBar.scope` | `all`, `current` | `all` | `all` shows the tasks of every folder. `current` shows the current folder and the Workspace group. Pinned buttons stay either way |
| `taskBar.list.openOnClick` | `statusBar`, `quickPick` | `statusBar` | What a click on the main item does. `statusBar` expands the list above the item, `quickPick` opens the QuickPick. A hover always shows the list |
| `taskBar.list.sort` | `tasksJson`, `alphabetical`, `recent`, `custom` | `tasksJson` | Order of the unpinned tasks inside each group |
| `taskBar.pinned.sort` | `tasksJson`, `alphabetical`, `recent`, `custom` | `tasksJson` | Order of the pinned tasks inside each group, and of their buttons |
| `taskBar.customOrder` | array of task labels | `[]` | Order for the `custom` sort. Resource-scoped, so each folder can set its own. Unlisted tasks follow in file order |
| `taskBar.statusBar.items` | `pinned`, `all` | `pinned` | `pinned` gives a button to pinned tasks only. `all` gives one to every task that isn't hidden |
| `taskBar.statusBar.limit` | whole number from 0, or `null` | `null` | Most task buttons to show. `null` means no limit, `0` means no buttons. Any other value, such as a fraction or a negative number, means no limit |
| `taskBar.statusBar.showMainItem` | `true`, `false` | `true` | `false` hides the main item and keeps the task buttons. Open the list with `Task Bar: Show Tasks` or a keybinding |
| `taskBar.statusBar.label` | string | `$(checklist) Tasks` | Text of the main item. Supports `$(icon)` syntax. An empty value falls back to the default |
| `taskBar.statusBar.color` | string | `""` | Color of the main item, `#RRGGBB` or a theme color ID. Empty uses the theme default |
| `taskBar.statusBar.defaultColor` | string | `""` | Button color for tasks with no `options.statusbar.color` and no icon color. Empty uses the theme default |

## Commands
These four appear in the command palette under "Task Bar".

| Command | Title | What it does |
|---------|-------|--------------|
| `taskBar.showTasks` | Show Tasks | Always opens the task list as a QuickPick |
| `taskBar.pinTask` | Pin Task... | Picks an unpinned task to pin. A message shows when there is nothing to pin |
| `taskBar.unpinTask` | Unpin Task... | Picks a pinned task to unpin. A comment pin opens its file at the comment instead. A message shows when nothing is pinned |
| `taskBar.refresh` | Refresh Tasks | Reads every task file again and forgets which warnings it has logged, so they show once more |

Task Bar refreshes by itself when a task file changes, when folders are added or removed, when a `taskBar` setting changes, when the active editor changes and when a task starts or ends. You rarely need Refresh Tasks.

The next four are internal. They run the row actions and hover links. They are hidden from the command palette, and they show in the Keyboard Shortcuts editor.

| Command | Title | Argument |
|---------|-------|----------|
| `taskBar.runTask` | Run Task | A task id, a task label or a button number |
| `taskBar.goToDefinition` | Go to Task Definition | A task id or label |
| `taskBar.pinItem` | Pin | A task id or label |
| `taskBar.unpinItem` | Unpin | A task id or label. A comment pin opens its file instead |

### Keybindings
`taskBar.runTask` takes one of three arguments:

- A number, the 1-based position of a task button in the status bar. Only buttons that are shown count. The main item, buttons hidden by `filePattern` and buttons past the limit don't.
- A task label. Task Bar looks in the current folder first, then in the other folders in workspace order, then in the Workspace group.
- A task id, `<folderUri>|<label>`, for example `file:///home/me/alpha|build`. For a task of the `.code-workspace` file the folder part is `$workspace`.

Only a JSON number is a button number. The string `"1"` is a label. A hidden task never runs. When nothing matches, nothing runs and a warning goes to the output channel.

Add these to `keybindings.json`:

```jsonc
[
  // Run the first task button
  { "key": "ctrl+alt+1", "command": "taskBar.runTask", "args": 1 },
  // Run the task labeled "build"
  { "key": "ctrl+alt+b", "command": "taskBar.runTask", "args": "build" }
]
```

## Moving from Tasks
Task Bar doesn't read the old settings. Copy your values by hand. Turn Tasks off while you use Task Bar, or you get both sets of buttons.

| Tasks | Task Bar | What changed |
|-------|----------|--------------|
| `tasks.statusbar.limit` | `taskBar.statusBar.limit` | Tasks past the limit stay in the list. There is no "..." button |
| `tasks.statusbar.default.color` | `taskBar.statusBar.defaultColor` | Same meaning |
| `tasks.statusbar.default.hide` | None | Dropped. Only pinned tasks get buttons now. Pin the tasks you want, or set `taskBar.statusBar.items` to `all` |
| `tasks.statusbar.select.label` | `taskBar.statusBar.label` | The main item now opens the whole list. Its default is `$(checklist) Tasks` instead of `...` |
| `tasks.statusbar.select.color` | `taskBar.statusBar.color` | Same meaning |
| `actboy168.run-task` in a keybinding | `taskBar.runTask` | Takes a button number, a label or a task id. It doesn't take a task object |
| `actboy168.select-task` | `taskBar.showTasks` | Opens the task list |

The `options.statusbar` blocks in your task files need no change.

## Output channel
Task Bar writes to the Task Bar channel in the Output panel. It logs:

- tasks that were skipped, because they have no label or repeat a label already used in the same file
- pin comments that were ignored, with the reason
- invalid `filePattern` values
- errors in a task file
- tasks that VS Code can't match to an entry of the file
- task names that VS Code has more than once in one folder

These warnings show once until you run `Task Bar: Refresh Tasks`. Two kinds repeat on every try: a task that can't run (VS Code has no task with its name, or it fails to start) logs a warning and shows a notification, and a command argument that matches no task logs a warning.

## For AI agents
[docs/agents-task-bar.md](docs/agents-task-bar.md) tells coding agents (Claude Code, Codex, Copilot and others) how to write `tasks.json` for Task Bar: short labels, a `detail` on every task, icons, which tasks to pin and how, warning colors for risky tasks, and hidden helper tasks.

An agent reads it when your project points to it. Add this to your project's `AGENTS.md` or `CLAUDE.md`:

```md
## VS Code tasks
When you add or edit tasks in `.vscode/tasks.json`, follow
https://github.com/VirtualVFix/vscode-task-bar/blob/main/docs/agents-task-bar.md
```

Agents that can't fetch web pages need the text itself: copy the guide's Rules, Icons and Checklist sections into the same file instead.

## Limits
Most of these come from what VS Code lets an extension do.

- A click on a status bar item can only run a command. The `statusBar` click runs VS Code's own `workbench.action.showHover` to expand the hover list. VS Code 1.81 lacks that command, so there a click opens the QuickPick at the top of the window. Task Bar checks for the command at startup, so builds that have it, such as 1.148, get the list above the item.
- A button background can only be `statusBarItem.errorBackground` or `statusBarItem.warningBackground`. Any other value is dropped, and a hex value can't be a background. A background replaces the text color of the button.
- Icon colors show on buttons only. List rows and hover icons are plain.
- Row buttons in the list show on the hovered row and can't be reached with the keyboard. Use `Pin Task...` and `Unpin Task...`.
- A hover opened with the mouse hides on any key press. To use the keyboard in `statusBar` mode, click the main item, or focus it and press Enter. The list then stays open and Tab reaches its links.
- The list above the item shows at most 50 tasks. Its "Show all tasks" link opens the QuickPick with the rest.
- You can hide a single button from the status bar menu, where it is named `Task Bar: <name>`. A button that moves (new pin, other sort, changed order) can come back until you reload the window.
- Tasks without a string `label` are skipped. The old Tasks extension matched some of them, for example npm entries with a `script`. Within one file only the first task with a given label is kept. Different folders can reuse a label.
- User-level tasks and tasks that VS Code detects by itself (npm, make, gulp) aren't listed. A task in `tasks.json` that customizes a detected task is listed.
- Tasks in a `.code-workspace` file need a workspace saved to disk. An untitled workspace has no file to read.
- Task Bar is off in Restricted Mode, because tasks can't run there.
