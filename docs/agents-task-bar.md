# Task Bar: tasks.json guide for AI agents
**Project files**:

> [README.md](../README.md): every Task Bar feature, setting and limit

Instructions for AI coding agents that add or edit VS Code tasks in a project whose users run the Task Bar extension (`virtualvfix.vscode-task-bar`). Task Bar reads `.vscode/tasks.json` and the `tasks` section of `.code-workspace` files, shows the tasks in a list from the status bar, and gives pinned tasks a status bar button. Follow these rules so the tasks read well there. Everything here is plain `tasks.json`, so VS Code's own Run Task keeps working. The comment tags are read by Task Bar only: VS Code ignores them, and its Run Task picker and terminal tabs use the `detail` and `icon` properties.

## Links
- [Tasks in VS Code](https://code.visualstudio.com/docs/editor/tasks)
- [Icons in labels, icon listing](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing)
- [Codicon browser](https://microsoft.github.io/vscode-codicons/dist/codicon.html)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)

## Rules
1. Give every task a `label`. Task Bar skips tasks without one. Labels must be unique within a file: Task Bar keeps the first task with a label and skips the rest.
2. Keep labels short and stable: 1 to 3 lowercase words, such as `build`, `dev server`, `test unit`, `db migrate`. Pins made from the UI, keybindings and the `taskBar.customOrder` setting refer to the label, so renaming one silently drops them.
3. Add a detail to every task that isn't hidden: one short line, at most about 50 characters, no trailing period. Say what the task does or the one fact users need, such as `Vite dev server on port 5173` or `Unit tests with Vitest`. Write it as a comment tag, `// @tasks.detail=<text>`, with no quotes: the text is the rest of the line. It shows next to the name in the list and as the button tooltip. A tag beats a `detail` property on the same task. VS Code's own Run Task picker shows only the property, so when a task already has a `detail`, keep it and add no tag.
4. Add an icon to every task the user runs often. Write it as a comment tag, `// @tasks.icon=<id>`, with an id from the table below. Use lowercase letters, digits and hyphens, and nothing else after the id except an optional `~spin`. When a task already has an `icon` property, keep it and add no tag, because VS Code uses the property for the task's terminal tab. In new tasks, use the `icon` property instead of the tag only when the icon needs a `color`, because the tag has no color. The property needs both `id` and `color`: an `icon` with only a color is ignored. A wrong name, or a name that is new in a later VS Code, shows no icon and no error. To pick an icon that isn't in the table, see the Icons section.
5. Pin the 2 to 5 tasks the user runs every day, usually the dev server, build and tests. Don't pin one-off or rare tasks. Pinned tasks come first in the list and get a status bar button, and status bar space is small.
6. Pin with a comment tag, `// @tasks.pin`. Use `// @tasks.pin=<short name>` to give the button a shorter name, at most about 12 characters.
7. Put the tags of a task in one stack of line comments, each on its own line, directly above the task's opening brace. The tags can be in any order. Nothing may break the stack: no blank line and no plain comment between a tag and the `{`, or between two tags. A plain comment above the whole stack is fine. Use each tag once per task, because a repeat is ignored with a warning.
8. Spell the tags exactly: `@tasks.pin`, `@tasks.icon` and `@tasks.detail`, all lowercase, with `=` before the value. An unknown tag, such as `@tasks.icn` or `@tasks.pinned`, is ignored with a warning. So is a tag that is misplaced, or has an empty or invalid value. Task Bar writes these warnings to its channel in the Output panel.
9. Put tasks in the order users want them, most used first. The list keeps the file order by default.
10. Hide helper tasks that only exist as `dependsOn` steps with `"hide": true`. They disappear from Task Bar and from VS Code's Run Task.
11. Mark dangerous tasks (deploy, production, data reset) with `"backgroundColor": "statusBarItem.warningBackground"` in `options.statusbar`, or `statusBarItem.errorBackground` for the worst. No other background value renders. Don't pin them unless the user asks.
12. Use color sparingly. `icon.color` (a theme color ID such as `terminal.ansiGreen`) or `options.statusbar.color` (`#RRGGBB` or a theme color ID) colors the whole button text. A comment tag icon takes the color of the icon it replaces, so adding the tag doesn't change the button color. One or two colored buttons stand out, more turn into noise.
13. For long-running tasks (dev servers, watchers), you may set `options.statusbar.running` to change the label or icon while the task runs, such as `"running": { "label": "dev on" }`. The spinning icon is automatic, so this is optional.
14. For tasks that only make sense for certain files, set `options.statusbar.filePattern`, a regular expression tested against the active file's full path. The button then shows only while such a file is open. Double each backslash in JSON.
15. Tasks for the whole multi-root workspace go into the `tasks` section of the `.code-workspace` file. Task Bar lists them in a group called Workspace. The same tags work there.
16. When you reformat a task file, keep every tag line directly above its task, in one unbroken stack. Don't convert the file to strict JSON: VS Code reads `tasks.json` as JSON with comments.
17. Don't change `taskBar.*` settings unless the user asks. They belong to the user, not to the task file.

## Icons
Icons are codicons. Pick from this table first:

| Task | Icon id |
|------|---------|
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

For any other task, find an id in the [icon listing](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing) or the [codicon browser](https://microsoft.github.io/vscode-codicons/dist/codicon.html). Task Bar doesn't check ids. VS Code adds codicons in most releases, and Task Bar runs on VS Code 1.81 and newer, so prefer older, well-known icons over ones that were added recently.

## Example
```jsonc
{
  "version": "2.0.0",
  "tasks": [
    // @tasks.pin=dev
    // @tasks.detail=Vite dev server on port 5173
    {
      "label": "dev server",
      "type": "npm",
      "script": "dev",
      "icon": { "id": "server-process", "color": "terminal.ansiGreen" },
      "isBackground": true,
      "problemMatcher": []
    },
    // @tasks.pin
    // @tasks.icon=tools
    // @tasks.detail=Bundle the app with esbuild
    {
      "label": "build",
      "type": "npm",
      "script": "build",
      "group": "build",
      "problemMatcher": []
    },
    // @tasks.pin=tests
    // @tasks.icon=beaker
    // @tasks.detail=Unit tests with Vitest
    {
      "label": "test unit",
      "type": "npm",
      "script": "test",
      "group": "test",
      "problemMatcher": []
    },
    // @tasks.icon=checklist
    // @tasks.detail=ESLint and Prettier
    {
      "label": "lint",
      "type": "npm",
      "script": "lint",
      "problemMatcher": []
    },
    // @tasks.icon=beaker
    // @tasks.detail=Vitest on the open test file
    {
      "label": "test current file",
      "type": "shell",
      "command": "npx vitest run ${file}",
      "options": {
        "statusbar": { "filePattern": "\\.test\\.ts$" }
      },
      "problemMatcher": []
    },
    // @tasks.icon=rocket
    // @tasks.detail=Ship to staging
    {
      "label": "deploy staging",
      "type": "shell",
      "command": "./scripts/deploy.sh staging",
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

Here `dev`, `build` and `tests` get buttons. `dev server` keeps its `icon` property because it needs a color, and takes its detail from a tag. `test current file` sits in the list and gets a button only with `taskBar.statusBar.items` set to `all`, and then only while a `.test.ts` file is open. `generate types` stays hidden because only other tasks use it.

## Checklist
**Before you finish**:

- Every task has a unique, short `label`. Every task that isn't hidden has a one-line detail, as a `// @tasks.detail=` tag or a `detail` property it already had.
- Frequent tasks have a `// @tasks.icon=` tag with an id from the table, or an `icon` property they already had or that needs a color.
- 2 to 5 tasks are pinned, each with its `// @tasks.pin` tag.
- The tags of each task form one stack directly above its `{`, with no blank line or plain comment inside it, and each tag appears once.
- Tag names are spelled exactly, in lowercase, and every value is filled in.
- Button names are at most about 12 characters.
- Dangerous tasks have a warning background and aren't pinned without the user's say-so.
- Helper tasks have `"hide": true`.
- The file is still valid JSON with comments, and no tag line moved.
