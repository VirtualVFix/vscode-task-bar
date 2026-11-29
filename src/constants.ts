// Ids shared with package.json. Owned by the manager: ask before changing anything here.

export const EXTENSION_ID = 'virtualvfix.vscode-task-bar';
export const CONFIG_SECTION = 'taskBar';
export const OUTPUT_CHANNEL_NAME = 'Task Bar';

export const COMMANDS = {
  showTasks: 'taskBar.showTasks',
  pinTask: 'taskBar.pinTask',
  unpinTask: 'taskBar.unpinTask',
  refresh: 'taskBar.refresh',
  /** Internal. Arg: a task id, a task label, or a 1-based button number (for keybindings). */
  runTask: 'taskBar.runTask',
  /** Internal. Arg: a task id. */
  goToDefinition: 'taskBar.goToDefinition',
  /** Internal. Arg: a task id. */
  pinItem: 'taskBar.pinItem',
  /** Internal. Arg: a task id. A comment pin opens the file at the comment instead. */
  unpinItem: 'taskBar.unpinItem',
} as const;

/** VS Code's own Run Task picker, opened by the last row of the list. */
export const VSCODE_RUN_TASK_COMMAND = 'workbench.action.tasks.runTask';

/** `workspaceState` keys. */
export const STATE_KEYS = {
  /** `string[]` of task ids pinned from the UI. */
  pins: 'taskBar.pins',
  /** `Record<taskId, number>`: last start time, ms since epoch. */
  history: 'taskBar.history',
} as const;
