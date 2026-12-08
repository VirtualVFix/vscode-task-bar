# Changelog

**Project files**:

> [README.md](README.md): features, settings and limits

All notable changes to Task Bar are listed here, newest first.

## Links
- [Task Bar repository](https://github.com/VirtualVFix/vscode-task-bar)

## Unreleased
- A task that was hidden or edited a moment before your click is no longer run in its old form. Task Bar reads the changed file first: an edited task runs as it is now, and a hidden or removed one doesn't run.
- When several tasks share a name, Task Bar compares the command and arguments this OS runs, so a `windows`, `osx` or `linux` block counts, and asks you when it can't tell which one to run.
- A task entry in `tasks` that isn't an object no longer erases the `recent` start times of the tasks around it.
- `Task Bar: Show Tasks` opens at once with a "Loading tasks..." row while the task files are still being read, and Enter on that row does nothing. Before, Enter could open VS Code's own Run Task picker.
- Unpin keeps the pin from the list when a file you just saved gave the task a comment pin. It opens the file at the comment instead.
- Run, Go to Definition, Open the pin comment and Unpin use a change saved while an earlier change was still being read. The wait stops after 5 settle rounds of a file that keeps changing (a round can wait for up to two reloads), and Task Bar writes one line to the Output channel. A run or an unpin then stops with a message (`Didn't run "<label>": its task file kept changing. Run it again.` or `Didn't unpin ...`), and Go to Definition and Open the pin comment use the tasks loaded last. The Open the pin comment button of the Show Tasks list stops like Unpin.
- Unpin keeps the stored pin and shows `Can't unpin "<label>": <reason>.` when the task is gone from the task files or hidden in them by the time it acts, also when a reload removed it while the Unpin Task picker was open. Before, it removed the pin, or only logged a warning in the picker. The pin does nothing while the task is gone or hidden, and pins a task with the same label when one is back in that folder, where Unpin removes it.
- Go to Definition follows a task you just moved in a saved file, and says so when the task is gone or hidden now.
- Open the pin comment follows a comment you just moved or deleted, and says so when there is none. In the list, when the comment is gone and the task still has a pin from the list, the button acts like Unpin.
- The `recent` order keeps a task you started just before closing the window.
- `Task Bar: Unpin Task...` also lists the pinned buttons of other folders when `taskBar.scope` is `current`, with their folder name.
- Agents guide: the active-file example is a `process` task, so a filename with `$`, quotes or `;` reaches the program as one literal argument. The guide says the color of an icon is optional and shows on the buttons and the Tasks view rows, and that a pin made in the UI still pins the task after the `@tasks.pin` line is deleted.
- README and schema: a task with no `filePattern` of its own inherits the file-level or platform pattern, and the pattern narrows a button the task gets as a pinned task or with `items: all`. An unpinned task's invalid pattern warns with `items: all`. The Colors section says icon colors show on the Tasks view rows too.

## 0.4.0
- A Tasks view in the side bar, with a Task Bar icon in the activity bar. It is off by default. Set `taskBar.view.enabled` to `true` to turn it on, with no reload. It shows the tasks of the list with the same groups, order, names, icons and details, spins the icon of a running task and shows icon colors. A task with an icon only in its name shows that icon in its row. A click runs the task, row buttons go to the definition and pin or unpin, the same actions are in the row's context menu, and a title button refreshes the tasks. With no tasks it shows a welcome text. The status bar stays the same with the view on or off.
- A new internal command, `taskBar.revealPinComment` (Open Pin Comment), is the row button of a comment pin in the Tasks view. It opens the task file at the `@tasks.pin` comment.
- README: a Tasks view section, and the setting and the command in their tables.
- Agents guide: the intro says tasks can also show in the Tasks view.

## 0.3.2
- When VS Code has several tasks with one name in a folder, Task Bar prefers the one from `tasks.json`, narrows the rest by `type` and the fields both sides have, and asks with a picker that shows each task's source, type and command when more than one is left. Escape cancels. Before, it ran the first one and logged a warning.
- A run is cancelled with a warning when its task file changes while the task starts. Task Bar looks the task up again once first, so a task that is still in the file runs.
- A task that is hidden in its task file while a run waits for the file to reload doesn't run. A warning says it is hidden now.
- When several tasks share a name and the task's own definition agrees with none of the ones of its `type`, Task Bar asks with the picker. Before, it ran one of them.
- A task file whose top level isn't an object, such as an array, no longer clears the `recent` start times of its folder. They are kept until the file reads without problems.
- A start of a task added while the task files reload counts in the `recent` order, with its own start time.
- The hover leaves out an icon id that isn't a codicon id, such as one with a space or a parenthesis, and logs one warning. The row stays.
- The hover stays inside VS Code's size limit. A detail is cut at 200 characters, rows are added while they fit, and the "Show all tasks" line always shows.
- Go to Definition and Open the pin comment follow a task file with unsaved changes. When the task or its pin comment isn't in the unsaved text, a message says so.
- The `recent` order keeps its start times while a task file is missing, empty, unreadable or has JSON errors, and counts a task that starts before the first load ends.
- Commands wait for the first load of the task files, and a task picked in a picker is looked up again in the latest list. A task that is gone logs a warning, like `taskBar.pinTask: no task for "<id>"`.
- Watching a `.code-workspace` file no longer reacts to a file next to it with a similar name.
- A task label can no longer produce the status bar item id of another task.
- Comment tag scanning, button matching and the lookup of VS Code tasks no longer rescan their input for each task, so large task files stay quick.
- The `hide` field in the `options.statusbar` schema no longer shows a default of `true`. Its help says a task inherits `hide` from the file level and the platform level.
- README: the Output channel section is a table of every message, its level and whether it repeats. A parser failure has no line number, and the tasks read before it are kept. A new Running tasks section covers the picker and a run cancelled by a file change.
- README: Keybindings says button numbers also count buttons you hid in the status bar menu, and binds a task by label. Limits says a slow `filePattern` can stall the extension host, and why a restricted workspace can't send one.
- Agents guide: no new pin unless the user asks, and how to remove a comment pin. The example passes `${file}` as its own argument and wires its hidden helper into `dependsOn`. `npm.scriptRunner` runs npm scripts on current VS Code and `npm.packageManager` on 1.81, both read for the task's folder.
- CI runs the integration tests on the newest VS Code and on 1.81.0. The identity check runs on pushes to `main` and in the release workflow, skips `package-lock.json` and prints file and line only.
- The release workflow is split into jobs: build with read access, one job that writes and runs no npm, and a publish job with the locked `vsce`. `main` and the tag go in one atomic push, a failed GitHub Release step can be re-run, and every action is pinned to a commit. The release job commits `package.json` and `package-lock.json` only when the version fields are their sole change, and publish runs the locked `vsce` with `npm exec --no`. `docs/release-task-bar.md` describes both artifacts, `vsix` and `release-vsix`, and the retry.
- The release workflow records the name and SHA-256 of the built `.vsix` in `release-asset.json`. The new `scripts/release-github.mjs` checks the `.vsix` against it, and checks an existing tag against the build: it must sit on the tested commit and differ only in `package.json`, `package-lock.json` and `CHANGELOG.md`, with those files equal to the build's. The GitHub Release is a draft until its asset has the recorded name and SHA-256. An interrupted run is finished by a re-run, which uploads the asset again when it is missing, incomplete or wrong. The notes of an existing release are checked too and replaced from `release-notes.md` when they differ.
- The `.vsix` includes `ThirdPartyNotices.txt` with the notice of `jsonc-parser`. Dev dependency advisories are handled with npm `overrides`. Two minimatch advisories without a fix are listed in the release doc.
- The test scripts clear `out/` first, and the test profiles turn chat features off.
- Doc comments on the shared types and functions in `src/model.ts`, `src/contracts.ts` and `src/constants.ts`.
- README: the comparison and migration sections are gone, and a More extensions section lists our other extensions, now with History Keeper.
- `.vscodeignore` is an allowlist: it leaves out everything, then names the nine files the `.vsix` ships. A stray local file, such as `release-asset.json` or a scratch note, no longer gets into a package built from the checkout.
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
- First release.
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
