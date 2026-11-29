# Task Bar: tasks.json guide for AI agents
**Project files**:

> [README.md](../README.md): every Task Bar feature, setting and limit

Instructions for AI coding agents that add or edit VS Code tasks in a project whose users run the Task Bar extension (`virtualvfix.vscode-task-bar`). Task Bar reads `.vscode/tasks.json` and the `tasks` section of `.code-workspace` files, shows the tasks in a list from the status bar, and gives pinned tasks a status bar button. Follow these rules so the tasks read well there. Everything here is plain `tasks.json`, so VS Code's own Run Task keeps working.

## Links
- [Tasks in VS Code](https://code.visualstudio.com/docs/editor/tasks)
- [Icon names (codicons)](https://code.visualstudio.com/api/references/icons-in-labels)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)

## Rules
1. Give every task a `label`. Task Bar skips tasks without one. Labels must be unique within a file: Task Bar keeps the first task with a label and skips the rest.
2. Keep labels short and stable: 1 to 3 lowercase words, such as `build`, `dev server`, `test unit`, `db migrate`. Pins made from the UI, keybindings and the `taskBar.customOrder` setting refer to the label, so renaming one silently drops them.
3. Add a `detail` to every task: one short line, at most about 50 characters, no trailing period. Say what the task does or the one fact users need, such as `Vite dev server on port 5173` or `Unit tests with Vitest`. It shows next to the name in the list and as the button tooltip.
4. Add an `icon` with a codicon `id` to every task the user runs often. Pick from the table below. A wrong name shows no icon and no error.
5. Pin the 2 to 5 tasks the user runs every day, usually the dev server, build and tests. Don't pin one-off or rare tasks. Pinned tasks come first in the list and get a status bar button, and status bar space is small.
6. Pin with a comment on its own line directly above the task's opening brace: `// @tasks.pin`. Use `// @tasks.pin=<short name>` to give the button a shorter name, at most about 12 characters. Nothing may sit between the comment and the `{`: no blank line, no other comment.
7. Put tasks in the order users want them, most used first. The list keeps the file order by default.
8. Hide helper tasks that only exist as `dependsOn` steps with `"hide": true`. They disappear from Task Bar and from VS Code's Run Task.
9. Mark dangerous tasks (deploy, production, data reset) with `"backgroundColor": "statusBarItem.warningBackground"` in `options.statusbar`, or `statusBarItem.errorBackground` for the worst. No other background value renders. Don't pin them unless the user asks.
10. Use color sparingly. `icon.color` (a theme color ID such as `terminal.ansiGreen`) or `options.statusbar.color` (`#RRGGBB` or a theme color ID) colors the whole button text. One or two colored buttons stand out, more turn into noise.
11. For long-running tasks (dev servers, watchers), you may set `options.statusbar.running` to change the label or icon while the task runs, such as `"running": { "label": "dev on" }`. The spinning icon is automatic, so this is optional.
12. For tasks that only make sense for certain files, set `options.statusbar.filePattern`, a regular expression tested against the active file's full path. The button then shows only while such a file is open. Double each backslash in JSON.
13. Tasks for the whole multi-root workspace go into the `tasks` section of the `.code-workspace` file. Task Bar lists them in a group called Workspace.
14. When you reformat a task file, keep every `// @tasks.pin` comment directly above its task. Don't convert the file to strict JSON: VS Code reads `tasks.json` as JSON with comments.
15. Don't change `taskBar.*` settings unless the user asks. They belong to the user, not to the task file.

## Icons
| Task | Icon `id` |
|------|-----------|
| Build, compile | `tools` |
| Unit tests | `beaker` |
| All tests, test suite | `run-all` |
| Lint, type check | `checklist` |
| Dev server, local server | `server-process` |
| Open in a browser | `globe` |
| Start, run | `play` |
| Debug | `debug-alt` |
| Watch | `eye` |
| Deploy, release | `rocket` |
| Database, migrations | `database` |
| Install dependencies, package | `package` |
| Containers, VMs | `vm` |
| Clean | `trash` |
| Docs | `book` |
| Format | `wand` |
| Sync, fetch | `sync` |
| Upload, publish | `cloud-upload` |
| Version, tag | `tag` |
| Shell script | `terminal` |
| Settings, config | `gear` |

## Example
```jsonc
{
  "version": "2.0.0",
  "tasks": [
    // @tasks.pin=dev
    {
      "label": "dev server",
      "type": "npm",
      "script": "dev",
      "detail": "Vite dev server on port 5173",
      "icon": { "id": "server-process", "color": "terminal.ansiGreen" },
      "isBackground": true,
      "problemMatcher": []
    },
    // @tasks.pin
    {
      "label": "build",
      "type": "npm",
      "script": "build",
      "detail": "Bundle the app with esbuild",
      "icon": { "id": "tools" },
      "group": "build",
      "problemMatcher": []
    },
    // @tasks.pin=tests
    {
      "label": "test unit",
      "type": "npm",
      "script": "test",
      "detail": "Unit tests with Vitest",
      "icon": { "id": "beaker" },
      "group": "test",
      "problemMatcher": []
    },
    {
      "label": "lint",
      "type": "npm",
      "script": "lint",
      "detail": "ESLint and Prettier",
      "icon": { "id": "checklist" },
      "problemMatcher": []
    },
    {
      "label": "test current file",
      "type": "shell",
      "command": "npx vitest run ${file}",
      "detail": "Vitest on the open test file",
      "icon": { "id": "beaker" },
      "options": {
        "statusbar": { "filePattern": "\\.test\\.ts$" }
      },
      "problemMatcher": []
    },
    {
      "label": "deploy staging",
      "type": "shell",
      "command": "./scripts/deploy.sh staging",
      "detail": "Ship to staging",
      "icon": { "id": "rocket" },
      "options": {
        "statusbar": { "backgroundColor": "statusBarItem.warningBackground" }
      },
      "problemMatcher": []
    },
    {
      "label": "generate types",
      "type": "npm",
      "script": "codegen",
      "hide": true,
      "problemMatcher": []
    }
  ]
}
```

Here `dev`, `build` and `tests` get buttons. `test current file` sits in the list and gets a button only with `taskBar.statusBar.items` set to `all`, and then only while a `.test.ts` file is open. `generate types` stays hidden because only other tasks use it.

## Checklist
**Before you finish**:

- Every task has a unique, short `label` and a one-line `detail`.
- Frequent tasks have an `icon` from the table.
- 2 to 5 tasks are pinned, each with its `// @tasks.pin` comment directly above the `{`.
- Button names are at most about 12 characters.
- Dangerous tasks have a warning background and aren't pinned without the user's say-so.
- Helper tasks have `"hide": true`.
- The file is still valid JSON with comments, and no pin comment moved.
