# Task Bar

[![Version](https://img.shields.io/github/package-json/v/VirtualVFix/vscode-task-bar?label=version)](CHANGELOG.md)
[![Language](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](https://github.com/VirtualVFix/vscode-task-bar)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.81.0-007ACC)](https://code.visualstudio.com/)
[![License](https://img.shields.io/github/license/VirtualVFix/vscode-task-bar)](LICENSE)
[![AI agents](https://img.shields.io/badge/AI%20agents-supported-3FB950)](docs/agents-task-bar.md)

**Project files**:

> [CHANGELOG.md](CHANGELOG.md): what changed in each version
> [docs/agents-task-bar.md](docs/agents-task-bar.md): how AI agents use your tasks and write tasks.json for Task Bar
> [docs/release-task-bar.md](docs/release-task-bar.md): CI, version bumps and releases
> [LICENSE](LICENSE): MIT license

Task Bar puts the tasks of every folder in your workspace into the VS Code status bar. One main item opens a grouped task list. Tasks you pin also get a status bar button of their own. It works with one folder and with multi-root workspaces, and it replaces the Tasks extension (`actboy168.tasks`). The `options.statusbar` blocks you wrote for Tasks keep working.

## Links
- [Tasks in VS Code](https://code.visualstudio.com/docs/editor/tasks)
- [Multi-root workspaces](https://code.visualstudio.com/docs/editing/workspaces/multi-root-workspaces)
- [Icons in labels, icon listing](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing)
- [Codicon browser](https://microsoft.github.io/vscode-codicons/dist/codicon.html)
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
- [Comment tags](#comment-tags)
  - [The tags](#the-tags)
  - [Stacks](#stacks)
  - [Where a tag can go](#where-a-tag-can-go)
  - [Warnings](#warnings)
- [Choosing an icon](#choosing-an-icon)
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
- Reads comment tags above a task (`// @tasks.pin`, `// @tasks.icon`, `// @tasks.detail`), so you can pin a task and set its icon and detail without changing the task itself.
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
Put `// @tasks.pin` directly above a task object, or anywhere in the stack of comment tags right above it (see Stacks). `// @tasks.pin=<name>` also sets the name shown in the list and on the button. The task still runs under its real label.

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

`@tasks.pin` is one of three comment tags. It can sit in a stack with `@tasks.icon` and `@tasks.detail`, and every placement rule and warning is described under Comment tags.

A task pinned by a comment can't be unpinned from the UI. Its Unpin action opens the file at the comment, and you delete the comment yourself. When a task has both kinds of pin, the comment wins.

## Comment tags
Comment tags are line comments above a task. They set a pin, an icon and a detail without touching the task object. They work in `tasks.json` and in the `tasks` section of a `.code-workspace` file, and VS Code itself ignores them.

```jsonc
"tasks": [
  // @tasks.pin=build
  // @tasks.icon=tools
  // @tasks.detail=Compiles the app with esbuild
  {
    "label": "npm: build"
  },

  // icon and detail work without a pin too
  // @tasks.icon=beaker
  { "label": "test" }
]
```

### The tags
| Tag | Value | What it does |
|-----|-------|--------------|
| `// @tasks.pin` | An optional name after `=` | Pins the task. The name shows in the list and on the button. See Pin with a comment |
| `// @tasks.icon=<id>` | A codicon id | Sets the icon of the task in the list, the hover and on its button |
| `// @tasks.detail=<text>` | The rest of the line | Sets the detail: the description of the list row and the tooltip of the button |

Spaces around `=` are fine. Tag names are lowercase. A task with only an icon or a detail tag isn't pinned.

The icon is written as `tools`, as `$(tools)`, or with a `~spin` suffix, like `sync~spin`. Task Bar doesn't check the id against a list of icons, so a name that doesn't exist shows no icon. See Choosing an icon. The detail is the rest of the line, trimmed, and may hold any text, including `=`.

A comment icon has no color of its own. It takes the color of the icon it replaces, so adding the tag doesn't change the button color. The icon, detail and name chains are listed under Text and icon.

### Stacks
Tag lines form a stack. Each line comment is directly above the task or directly above another tag line of the same stack. The tags can be in any order.

- A plain comment, line or block, above the whole stack is fine. It isn't part of the stack.
- A blank line, a plain comment or a block comment between a tag and the task breaks the stack. The tags above the break are ignored, with a warning. The tags below it still apply.
- Any line comment that starts with `@tasks.` is a tag line. A broken one, like `// @tasks.icn=tools`, `// @tasks.icon tools` or `// @tasks.icon:tools`, gets its own warning and doesn't break the stack. The other tags still apply.
- Use each tag once per task. When a tag repeats in one stack, the first valid one is kept and every later valid one gets a warning. A broken line doesn't count, so a corrected line below it applies. This is also true for two `@tasks.pin` lines.

```jsonc
// Builds the app. A plain comment above the stack is fine.
// @tasks.detail=Compiles the app with esbuild
// @tasks.pin=build
{
  "label": "npm: build"
}

// @tasks.icon=tools
// This plain comment breaks the stack, so the icon is ignored.
{
  "label": "lint"
}
```

A value written without `=`, like `// @tasks.pin foo`, `// @tasks.icon tools` or `// @tasks.detail:text`, is ignored with a warning. A bare `// @tasks.pin` is a pin with no name.

A stack above a task that Task Bar skips (no label, or a label used before in the file) is dropped, and the skipped task has its own warning.

### Where a tag can go
Each tag must be a line comment on its own line, and the task's opening brace must start on the line below the stack. A tag is ignored, with a warning, when:

- the comment follows other text on its line
- the comment is outside the `tasks` array, or inside a task object
- the comment is a block comment such as `/* @tasks.icon=tools */`
- a blank line or a plain comment sits between the tag and the task

### Warnings
Problems with tags go to the Task Bar channel in the Output panel, with the file name and the line of the comment. They show once until you run `Task Bar: Refresh Tasks`.

| Problem | Message |
|---------|---------|
| Block comment with a tag | `Comment tags must be line comments, like // @tasks.pin. This block comment is ignored.` |
| Wrong place | `@tasks.<tag> ignored: <reason>.` The reason is one of `it comes after other text on its line`, `it is outside the tasks array`, `it is inside a task` and `it must be on the line directly above a task` |
| Repeated tag | `Duplicate @tasks.<tag> ignored. The first valid one in the stack is used.` |
| Icon is not an id | `@tasks.icon ignored: "<value>" is not a codicon id. Write an id like tools, $(tools) or sync~spin.` |
| Icon is empty | `@tasks.icon ignored: the icon id is empty.` |
| Detail is empty | `@tasks.detail ignored: the detail text is empty.` |
| A value without `=` | `@tasks.pin ignored: write it with =, like // @tasks.pin=build.`, and the same for `@tasks.icon` (`// @tasks.icon=tools`) and `@tasks.detail` (`// @tasks.detail=Builds the app`) |
| Unknown tag | `Unknown comment tag @tasks.<word> ignored. Known tags: @tasks.pin, @tasks.icon, @tasks.detail.` |

An unknown tag is any `// @tasks.<word>` line where the word isn't `pin`, `icon` or `detail`, such as `@tasks.icn`, `@tasks.pinned` or `@tasks.Icon`, whatever follows the word. It gets this one warning wherever it is. A block comment with an unknown tag gets none.

An invalid icon or an empty detail is ignored on its own. The other tags of the stack still apply.

## Choosing an icon
Icons are codicons, the icon set of VS Code. Find an id in one of these:

- [Icons in labels, icon listing](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing): the official list of ids
- [Codicon browser](https://microsoft.github.io/vscode-codicons/dist/codicon.html): search and preview

Write the id in one of these ways:

| Where | Form | Example |
|-------|------|---------|
| `// @tasks.icon=` | `id` or `$(id)` | `// @tasks.icon=tools` |
| `icon` or `options.statusbar.icon` | `{ "id": "<id>" }` | `"icon": { "id": "tools" }` |
| A `label` or `options.statusbar.label` | `$(id)` in the text | `"$(tools) build"` |

An id uses lowercase letters, digits and hyphens. `~spin` after the id makes the icon spin, like `sync~spin`. Task Bar already spins the icon of a running task, so you only need it for an icon that should always spin.

VS Code adds icons in most releases. An icon from a newer VS Code may not exist on 1.81, and then it shows no icon. Task Bar can't tell, so it doesn't warn. If a name shows nothing, try an older icon, or check the id against the listing for your VS Code version.

These old icons work on every supported VS Code:

| Icon id | A good fit for |
|---------|----------------|
| `tools` | Build, compile |
| `beaker` | Tests |
| `play` | Start, run |
| `rocket` | Deploy, release |
| `debug-alt` | Debug |
| `package` | Install, package |
| `sync` | Sync, fetch, refresh |
| `cloud-upload` | Upload, publish |
| `check` | Lint, verify |
| `terminal` | Shell scripts |

## Status bar buttons
By default only pinned tasks get a button. With `taskBar.statusBar.items` set to `all`, every task that isn't hidden gets one. A click on a button runs its task.

Buttons sit to the right of the main item. Their order is the folder order of the workspace, then the Workspace group. Inside a folder, pinned tasks come first in `taskBar.pinned.sort` order, then the rest in `taskBar.list.sort` order.

### Text and icon
The button text is the icon, a space, then the name. The name is the first of these that is set:

1. `options.statusbar.running.label`, while the task runs
2. The pin comment name
3. `options.statusbar.label`
4. The task's `label`

The icon is the first of these that is set:

1. `options.statusbar.running.icon`, while the task runs
2. The `@tasks.icon` comment tag
3. `options.statusbar.icon`
4. The task's own `icon`

A comment icon has no color of its own. It keeps the color of the icon it replaces, which is `options.statusbar.icon` when set, else the task's `icon`. The color chain below is the same with or without the tag. An `icon` with a `color` but no `id` is ignored, so it can't color a tag icon. Use `options.statusbar.color` for that.

The name can also hold `$(icon)` syntax of its own, for example `$(beaker) lint`. While the task runs, the icon spins. A running task with no icon at all gets `$(sync~spin)`.

The tooltip is the first of these that is set:

1. The `@tasks.detail` comment tag
2. `options.statusbar.detail`
3. The task's `detail`

A button with none of them has no tooltip. The tooltip is always plain text. The list row and the hover show the same icon and detail. The detail is also the row description.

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

The `@tasks.icon` and `@tasks.detail` comment tags beat `options.statusbar.icon` and `options.statusbar.detail`. See Comment tags.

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
- comment tags that were ignored, with the reason, such as a misplaced, repeated, unknown or invalid tag
- invalid `filePattern` values
- errors in a task file
- tasks that VS Code can't match to an entry of the file
- task names that VS Code has more than once in one folder

These warnings show once until you run `Task Bar: Refresh Tasks`. Two kinds repeat on every try: a task that can't run (VS Code has no task with its name, or it fails to start) logs a warning and shows a notification, and a command argument that matches no task logs a warning.

## For AI agents
[docs/agents-task-bar.md](docs/agents-task-bar.md) tells coding agents (Claude Code, Codex, Copilot and others) how to work with your tasks. It starts with four scenarios:

- Learn the project's commands: before it builds, tests or runs anything, the agent reads your tasks and runs the commands they run.
- Add a task you will want: after it adds a script, a test setup or a dev server, the agent adds a task with a label, a detail and an icon. It pins one only when you ask.
- Keep tasks working: when it renames a script, moves a file or changes a port, the agent updates the tasks that use them and keeps labels stable.
- Hand a long process to you: the agent asks you to start a dev server or watcher from its Task Bar button or list entry, and doesn't run it in its own shell.

The rest of the guide tells the agent how to write `tasks.json` for Task Bar: short labels, a one-line detail on every task, icons, which tasks to pin and how, the `@tasks.pin`, `@tasks.icon` and `@tasks.detail` comment tags, warning colors for risky tasks, and hidden helper tasks.

An agent reads it when your project points to it. Add this to your project's `AGENTS.md` or `CLAUDE.md`:

```md
## VS Code tasks
Before you build, test or run anything, and when you add or edit tasks in
`.vscode/tasks.json`, follow
https://github.com/VirtualVFix/vscode-task-bar/blob/main/docs/agents-task-bar.md
```

Agents that can't fetch web pages need the text itself: copy the guide's Scenarios, Rules, Icons and Checklist sections into the same file instead.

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
