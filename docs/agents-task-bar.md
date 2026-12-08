# Task Bar: tasks.json guide for AI agents
**Project files**:

> [README.md](../README.md): every Task Bar feature, setting and limit

Instructions for AI coding agents that work in a project whose users run the Task Bar extension (`virtualvfix.vscode-task-bar`). Task Bar reads `.vscode/tasks.json` and the `tasks` section of `.code-workspace` files, shows the tasks in a list from the status bar, and gives pinned tasks a status bar button. When the user turns it on, the same tasks also show in a Tasks view in the side bar. The guide covers when to use the user's tasks, in four scenarios, and how to write tasks that read well there. Everything here is plain `tasks.json`, so VS Code's own Run Task keeps working. The comment tags are read by Task Bar only: VS Code ignores them, and its Run Task picker and terminal tabs use the `detail` and `icon` properties.

## Links
- [Tasks in VS Code](https://code.visualstudio.com/docs/editor/tasks)
- [Icons in labels, icon listing](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing)
- [Codicon browser](https://microsoft.github.io/vscode-codicons/dist/codicon.html)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)

## Scenarios
The user's tasks are the commands they really run. Four situations call for them. Each one names the files it reads or writes. Task Bar has no API for agents: everything goes through `tasks.json`.

### Learn the project's commands
Use this before you build, test or run anything. The user's tasks show the commands, arguments and folders they use, so you don't have to guess them from `package.json` or a README.

1. Open `.vscode/tasks.json` in each workspace folder. When the project has a `.code-workspace` file, open its `tasks` section too. Task Bar lists those under a group called Workspace. A script with no task can still be in use, because the user may run it as a task VS Code detects by itself or as a user-level task. Neither is in these files, and Task Bar doesn't list them.
2. Find the task for your job. Read its `label`, and its `@tasks.detail` tag or `detail` property. A task whose `group` is `{ "kind": "build", "isDefault": true }`, or `"test"` in place of `"build"`, is what VS Code's Run Build Task and Run Test Task run, so it's the default build or test command.
3. Read what it runs. A `shell` or `process` task has a `command` and `args`. An `npm` task has a `script`, which runs in the folder `path` names, or in the workspace folder when there is no `path`. On current VS Code, the `npm.scriptRunner` setting picks the program that runs the script. On VS Code 1.81, the `npm.packageManager` setting does. The setting is read for the task's folder, so `npm.scriptRunner` (or `npm.packageManager` on 1.81) in that folder's `.vscode/settings.json` can differ from the user's. With the default `auto`, the lock file decides, so the command may be `pnpm run test` or `yarn test`, not `npm run test`. A `windows`, `osx` or `linux` block overrides `command`, `args` or `options` on that system, so read the block for the system you run on.
4. Read where it runs. `options.cwd` is the folder, and it may use variables such as `${workspaceFolder}`. With no `options.cwd`, a task in a folder's `tasks.json` runs in that workspace folder. `options.env` sets environment variables for the run.
5. Follow `dependsOn`. It lists the tasks that run first, by label. `dependsOrder` says whether they run in parallel or in sequence, and defaults to parallel. A task with `dependsOn` and no `command` only runs its dependencies.
6. Read `problemMatcher`, such as `$tsc`. It tells you how VS Code reads errors from the output, so you know what output the user expects.
7. Prefer the pinned tasks, the ones with a `// @tasks.pin` tag. They're the tasks the user runs every day. Pins made from the Task Bar UI (the list or `Task Bar: Pin Task...`) live in VS Code's workspace storage, not in the project's files, so you can't see them. A task with no pin tag can still be used daily.
8. Run the same command the task runs, with the same arguments and folder, instead of a guess. When you ask the user to run something, name the task by its label.

### Add a task the user will want
Use this after you add a script, a test setup or a dev server. A task puts the command where the user, and the next agent, can find and run it.

1. Check that no task already does the job.
2. Add the task to the `tasks` array of `.vscode/tasks.json` in the folder it belongs to. Give it a short `label` (Rule 2), the `type`, and the `command` or `script` you used yourself. Create the file with `"version": "2.0.0"` when it is missing.
3. Write the `@tasks.detail` and `@tasks.icon` tags above it, as Rules 3, 4, 7 and 8 say. Take the icon from the Icons table.
4. Don't pin it. Add `// @tasks.pin` only when the user asks for a button, and then follow Rules 5 and 6.
5. Leave every other task and tag line where it is (Rule 16).
6. Say in your reply which task you added, by its label.

### Keep tasks working
Use this when you rename a script, move a file or change a port. A task that points to the old name, path or port fails or lies, and the user finds out when they click it.

1. Search the task files for the old script name, path or port number.
2. Update each task that uses it: `command`, `args`, `script`, `path`, `options.cwd`, and a detail that mentions a port.
3. Keep labels as they are. Rename a task only when the user asks.
4. When a label must change, update what you can edit: `dependsOn` in other tasks, and `preLaunchTask` and `postDebugTask` in `.vscode/launch.json`.
5. Tell the user what you can't update. A new label breaks pins made from the Task Bar UI (the list or `Task Bar: Pin Task...`), keybindings in `keybindings.json` that run `taskBar.runTask` or VS Code's own task commands with the label as the argument, and `taskBar.customOrder` entries (Rule 17 keeps you out of that setting).
6. Watch the pins too. A keybinding that gives `taskBar.runTask` a button number runs whichever button sits at that number. Adding, removing or reordering pinned tasks can shift it, and so can adding any task when `taskBar.statusBar.items` is `all`, or a task with a `filePattern`, whose button comes and goes with the active file. Only the buttons after the change shift. Tell the user when you change the pins.

### Hand a long process to the user
Use this for a dev server, a watcher or anything else that doesn't exit. In your own shell it blocks you or loses its output. In the user's terminal they can see it and stop it. Task Bar shows a spinner on the task while it runs.

1. Look for a task that starts it in the task files from the first scenario. Such tasks often have `"isBackground": true`.
2. When one exists, ask the user to start it. Name the button when it is pinned, or the row in the Task Bar list, using its pin name or label.
3. When none exists, add one as in the second scenario, with `"isBackground": true`. Then offer it to the user in the same way.
4. Don't start the process in your own shell. Go on with work that doesn't need it, and ask the user to say when it runs.

## Rules
1. Give every task a `label`. Task Bar skips tasks without one. Labels must be unique within a file: Task Bar keeps the first task with a label and skips the rest.
2. Keep labels short and stable: 1 to 3 lowercase words, such as `build`, `dev server`, `test unit`, `db migrate`. Pins made from the UI, keybindings and the `taskBar.customOrder` setting refer to the label, so renaming one silently drops them.
3. Add a detail to every task that isn't hidden: one short line, at most about 50 characters, no trailing period. Say what the task does or the one fact users need, such as `Dev server on port 5173` or `Run the unit tests once`. Write it as a comment tag, `// @tasks.detail=<text>`, with no quotes: the text is the rest of the line. It shows next to the name in the list and as the button tooltip. A tag beats a `detail` property on the same task. VS Code's own Run Task picker shows only the property, so when a task already has a `detail`, keep it and add no tag.
4. Add an icon to every task the user runs often. Write it as a comment tag, `// @tasks.icon=<id>`, with an id from the table below. Use lowercase letters, digits and hyphens, and nothing else after the id except an optional `~spin`. When a task already has an `icon` property, keep it and add no tag, because VS Code uses the property for the task's terminal tab. In new tasks, use the `icon` property instead of the tag only when the icon needs a `color`, because the tag has no color. The property needs its `id`, and the `color` is optional: an `icon` with only a color is ignored, and one with only an `id` is drawn in the default color. The color of an icon shows on the status bar buttons and on the Tasks view rows. A wrong name, or a name that is new in a later VS Code, shows no icon and no error. To pick an icon that isn't in the table, see the Icons section.
5. Add a pin only when the user asks for one. Pins belong to the user: they decide which tasks get a button. When they ask, pin the few tasks they name, or the ones they run every day, and don't pin one-off or rare tasks. Pinned tasks come first in the list and get a status bar button, and status bar space is small.
6. Pin with a comment tag, `// @tasks.pin`. Use `// @tasks.pin=<short name>` to give the button a shorter name, at most about 12 characters. To remove a task's pin, delete its `// @tasks.pin` line from the stack and leave the other tag lines where they are. A pin made from the Task Bar UI isn't in the files, so deleting the tag doesn't touch it: once the file without the `@tasks.pin` line is saved, the UI pin still pins the task. Ask the user to remove it with Unpin (`Task Bar: Unpin Task...` or the Unpin button). The same holds when you add a requested tag to a task the user had already pinned from the UI.
7. Put the tags of a task in one stack of line comments, each on its own line, directly above the task's opening brace. The tags can be in any order. Nothing may break the stack: no blank line and no plain comment between a tag and the `{`, or between two tags. A plain comment above the whole stack is fine. Use each tag once per task, because a repeat is ignored with a warning.
8. Spell the tags exactly: `@tasks.pin`, `@tasks.icon` and `@tasks.detail`, all lowercase, with `=` before the value. An unknown tag, such as `@tasks.icn` or `@tasks.pinned`, is ignored with a warning. So is a tag that is misplaced, or has an empty or invalid value. Task Bar writes these warnings to its channel in the Output panel.
9. Put tasks in the order users want them, most used first. The list keeps the file order by default.
10. Hide helper tasks that only exist as `dependsOn` steps with `"hide": true`. They disappear from Task Bar and from VS Code's Run Task.
11. Mark dangerous tasks (deploy, production, data reset) with `"backgroundColor": "statusBarItem.warningBackground"` in `options.statusbar`, or `statusBarItem.errorBackground` for the worst. No other background value renders. Don't pin them unless the user asks.
12. Use color sparingly. `icon.color` (a theme color ID such as `terminal.ansiGreen`) or `options.statusbar.color` (`#RRGGBB` or a theme color ID) colors the whole button text. A comment tag icon takes the color of the icon it replaces, so adding the tag doesn't change the button color. One or two colored buttons stand out, more turn into noise.
13. For long-running tasks (dev servers, watchers), you may set `options.statusbar.running` to change the label or icon while the task runs, such as `"running": { "label": "dev on" }`. The spinning icon is automatic, so this is optional.
14. For tasks that only make sense for certain files, set `options.statusbar.filePattern`, a regular expression tested against the active file's full path. A task with no pattern of its own inherits one from the file-level `options` or a platform block. The button then shows only while such a file is open. Double each backslash in JSON. To run a task on the active file, make it a `process` task and give `${file}` its own `args` entry, such as `"type": "process", "command": "node", "args": ["--test", "${file}"]`. Use a program that takes the filename as an argument. Don't use a shell (`sh`, `bash`, `zsh`, `cmd`, `powershell`) or a script runner (`npm`, `npx`, `pnpm`, `yarn`, `bun`), and don't write `${file}` inside a `command` string. A process task has no shell, so a filename with a space, `$`, quotes or `;` reaches the program as one literal argument. A shell would read those characters as code.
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
    // @tasks.detail=Dev server on port 5173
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
    // @tasks.detail=Bundle the app for release
    {
      "label": "build",
      "type": "npm",
      "script": "build",
      "group": "build",
      "dependsOn": "generate types",
      "problemMatcher": []
    },
    // @tasks.pin=tests
    // @tasks.icon=beaker
    // @tasks.detail=Run the unit tests once
    {
      "label": "test unit",
      "type": "npm",
      "script": "test",
      "group": "test",
      "problemMatcher": []
    },
    // @tasks.icon=checklist
    // @tasks.detail=Lint and format the sources
    {
      "label": "lint",
      "type": "npm",
      "script": "lint",
      "problemMatcher": []
    },
    // @tasks.icon=beaker
    // @tasks.detail=Run the open test file
    {
      "label": "test current file",
      "type": "process",
      "command": "node",
      "args": ["--experimental-strip-types", "--test", "${file}"],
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

Here the user asked for buttons on three tasks, so `dev`, `build` and `tests` have them. `dev server` keeps its `icon` property because it needs a color, and takes its detail from a tag. `test current file` sits in the list and gets a button only with `taskBar.statusBar.items` set to `all`, and then only while a `.test.ts` file is open. It is a `process` task: it starts `node` with no shell and passes `${file}` as its own `args` entry, so a filename with spaces, `$`, quotes or `;` reaches the program as one literal argument. The `--experimental-strip-types` flag needs Node 22.6 or later: older Node stops with "bad option". Type stripping runs test files that use no TypeScript-only syntax (enums, namespaces, parameter properties). Relative imports must name the `.ts` file, and type-only imports must use `import type`. For anything else, swap in your project's own test runner as a program path, such as `./node_modules/.bin/<runner>`, never through a shell, `npm` or `npx`. On Windows, don't point a `process` task at a `.cmd` or `.bat` shim: Windows runs those through `cmd.exe`, which parses the filename as shell text again. Point it at the real executable. `generate types` stays hidden because only `build` uses it, through `dependsOn`.

## Checklist
**Before you finish**:

- Every task has a unique, short `label`. Every task that isn't hidden has a one-line detail, as a `// @tasks.detail=` tag or a `detail` property it already had.
- Frequent tasks have a `// @tasks.icon=` tag with an id from the table, or an `icon` property they already had or that needs a color.
- A task is pinned only when the user asked for it, with a `// @tasks.pin` tag. A pin you added by mistake is removed by deleting its `// @tasks.pin` line. Once the file is saved, a pin the user made in the UI still pins the task, and the user removes it with Unpin. Unpin on a task you removed or hid keeps its UI pin and shows a message, so the user can unpin it only after the task is back in the task files. The pin does nothing while the task is gone or hidden, and pins a task with the same label when one is back in that folder.
- The tags of each task form one stack directly above its `{`, with no blank line or plain comment inside it, and each tag appears once.
- Tag names are spelled exactly, in lowercase, and every value is filled in.
- Button names are at most about 12 characters.
- Dangerous tasks have a warning background and aren't pinned without the user's say-so.
- Helper tasks have `"hide": true`.
- The file is still valid JSON with comments, and no tag line moved.
- You read the tasks before you guessed a build, test or run command, and you ran the command the task runs.
- Your reply names each task you added, by its label, and says whether you pinned it.
- After a rename, a move or a port change, the tasks that use it are updated and their labels are the same. A label that had to change is listed in your reply, with the pins and keybindings the user must fix by hand.
- No dev server or watcher runs in your own shell. The user knows which task to start.
