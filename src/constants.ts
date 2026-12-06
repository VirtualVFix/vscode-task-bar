// Ids shared with package.json. Owned by the manager: ask before changing anything here.

/** The extension's id in the Marketplace, `publisher.name`. */
export const EXTENSION_ID = 'virtualvfix.vscode-task-bar';
/** The prefix of every setting this extension contributes. */
export const CONFIG_SECTION = 'taskBar';
/** The name of the output channel the extension logs to. */
export const OUTPUT_CHANNEL_NAME = 'Task Bar';

/** Command ids. The ones marked Internal are only called by the list, the buttons and keybindings. */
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
  /** Internal. Arg: a task id or label. Opens the task file at the comment that pins the task. */
  revealPinComment: 'taskBar.revealPinComment',
} as const;

/** The activity bar container of the Tasks view. */
export const VIEW_CONTAINER_ID = 'taskBar';
/** The Tasks view in the side bar, shown while `taskBar.view.enabled` is on. */
export const TASKS_VIEW_ID = 'taskBar.tasks';

/** VS Code's own Run Task picker, opened by the last row of the list. */
export const VSCODE_RUN_TASK_COMMAND = 'workbench.action.tasks.runTask';

/** `workspaceState` keys. */
export const STATE_KEYS = {
  /** `string[]` of task ids pinned from the UI. */
  pins: 'taskBar.pins',
  /** `Record<taskId, number>`: last start time, ms since epoch. */
  history: 'taskBar.history',
} as const;
