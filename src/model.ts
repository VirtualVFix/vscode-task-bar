// Shared types for every section. Owned by the manager: ask before changing anything here.
// No `vscode` import: the core modules and the unit tests use this file too.

/** How a list of tasks is ordered: file order, by label, by last start, or by the user's `taskBar.customOrder`. */
export type SortMode = 'tasksJson' | 'alphabetical' | 'recent' | 'custom';
/** Which folders' tasks show: every folder of the window, or only the folder of the active editor. */
export type Scope = 'all' | 'current';
/** Where a click on the main item opens the task list. A hover always shows it above the item. */
export type ClickTarget = 'statusBar' | 'quickPick';
/** Which tasks get a status bar button: only the pinned ones, or all of them. */
export type StatusBarItemsMode = 'pinned' | 'all';

/** Folder key of the pseudo-folder that holds the tasks of the `.code-workspace` file. */
export const WORKSPACE_FOLDER_KEY = '$workspace';

/** Display name of the `.code-workspace` group. */
export const WORKSPACE_GROUP_NAME = 'Workspace';

/** Builds the id of a task. Labels are unique per folder, so this is unique per window. */
export function taskId(folderKey: string, label: string): string {
  return `${folderKey}|${label}`;
}

/** A codicon id with an optional `~spin`, as VS Code draws it in `$(id)`. Lowercase only, like VS Code's own labels. */
export const ICON_ID_PATTERN = '[a-z0-9-]+(?:~spin)?';

/** A task icon as written in tasks.json: `{ "id": "beaker", "color": "terminal.ansiGreen" }`. */
export interface TaskIcon {
  id: string;
  /** Theme color ID. */
  color?: string;
}

/** How a button looks. A missing field falls back to the next source. */
export interface StatusBarLook {
  /** May contain `$(icon)` syntax. */
  label?: string;
  icon?: TaskIcon;
  /** `#RRGGBB` or a theme color ID. */
  color?: string;
  /** Only `statusBarItem.errorBackground` and `statusBarItem.warningBackground` render. */
  backgroundColor?: string;
}

/**
 * `options.statusbar` of one task, deep-merged in this order, later wins:
 * file-level `options`, the file-level platform block, the task, the task's platform block.
 */
export interface StatusBarOptions extends StatusBarLook {
  hide?: boolean;
  detail?: string;
  /** Regular expression tested against the active editor's file path. */
  filePattern?: string;
  /** Overrides while the task runs. */
  running?: StatusBarLook;
}

/** Where a pin comes from: a `// @tasks.pin` comment in the file, or the user's pin saved in workspace state. */
export type PinSource = 'comment' | 'state';

/** 0-based, like `vscode.Position`. */
export interface Position {
  line: number;
  character: number;
}

/**
 * A `// @tasks.pin` or `// @tasks.pin=<name>` comment right above a task object. It may stand in a stack of
 * comment tags with `// @tasks.icon=<id>` and `// @tasks.detail=<text>`, one tag per line.
 */
export interface PinComment {
  /** The `<name>` part, trimmed. Undefined for a bare `// @tasks.pin` or an empty name. */
  name?: string;
  /** Where the comment starts. */
  position: Position;
}

/** Where a task file comes from. The integration layer builds it, the parser copies it into each entry. */
export interface TaskFileSource {
  /** `folder.uri.toString()`, or WORKSPACE_FOLDER_KEY for the `.code-workspace` file. */
  folderKey: string;
  /** URI string of the file itself, used by "Go to definition". */
  fileUri: string;
  /** `tasksJson`: tasks in the root `tasks` array. `workspaceFile`: tasks in `tasks.tasks`. */
  kind: 'tasksJson' | 'workspaceFile';
  /** Which platform block (`windows`, `osx`, `linux`) applies. */
  platform: 'windows' | 'osx' | 'linux';
}

/** One task object from a task file. Hidden tasks are included with `hidden: true`. */
export interface TaskEntry {
  /** `taskId(folderKey, label)`. */
  id: string;
  /** The real `label`. Tasks run and match by it. */
  label: string;
  folderKey: string;
  fileUri: string;
  /** Index in the file's task array, 0-based, counting every element. Defines `tasksJson` order. */
  index: number;
  /** Start of the `"label"` property name. "Go to definition" puts the cursor here. */
  labelPosition: Position;
  type?: string;
  /** The task's own `detail`. */
  detail?: string;
  /** The task's own `icon`. */
  icon?: TaskIcon;
  /** `hide: true` or `options.statusbar.hide: true`. */
  hidden: boolean;
  statusBar: StatusBarOptions;
  pinComment?: PinComment;
  /** `// @tasks.icon=<id>` above the task. Beats `options.statusbar.icon` and `icon`, but not `running.icon`. */
  commentIcon?: TaskIcon;
  /** `// @tasks.detail=<text>` above the task. Beats `options.statusbar.detail` and `detail`. */
  commentDetail?: string;
  /** The task object as plain JSON, used to tell apart VS Code tasks that share the label. */
  definition?: Readonly<Record<string, unknown>>;
}

/** A problem found while reading a task file. It is logged, and the rest of the file is still read. */
export interface ParseWarning {
  message: string;
  position?: Position;
}

/** What reading one task file gives: the tasks, and the problems found on the way. */
export interface ParseResult {
  /** In file order, duplicates of an earlier label in the same file dropped. */
  entries: TaskEntry[];
  /** Parse errors, duplicate labels, tasks without a label, comment tags that are misplaced or invalid. */
  warnings: ParseWarning[];
  /** False when entries may be missing: JSON syntax errors, a `tasks` value that isn't an array, or a failed read. */
  complete: boolean;
}

/** A workspace folder, or the `.code-workspace` file's pseudo-folder, that holds tasks. */
export interface FolderInfo {
  /** Same as `TaskEntry.folderKey`. */
  key: string;
  /** Folder name, or WORKSPACE_GROUP_NAME. */
  name: string;
  kind: 'folder' | 'workspace';
}

/** The `taskBar.*` settings the core modules read, already validated. */
export interface Settings {
  scope: Scope;
  /** `taskBar.list.openOnClick`. */
  openOnClick: ClickTarget;
  /** `taskBar.statusBar.showMainItem`. False: no main item, only task buttons. */
  showMainItem: boolean;
  listSort: SortMode;
  pinnedSort: SortMode;
  /** `taskBar.customOrder` per folder key. The workspace group uses the workspace-level value. */
  customOrder: Readonly<Record<string, readonly string[]>>;
  statusBarItems: StatusBarItemsMode;
  /** Most task buttons, `null` for no limit. */
  statusBarLimit: number | null;
  /** `taskBar.statusBar.label`, the main item's text. */
  mainLabel: string;
  /** `taskBar.statusBar.color`, the main item's color. Empty for the theme default. */
  mainColor: string;
  /** `taskBar.statusBar.defaultColor`. Empty for the theme default. */
  defaultColor: string;
}

/** The value of every setting when the user has not changed it. Matches the defaults in `package.json`. */
export const DEFAULT_SETTINGS: Settings = {
  scope: 'all',
  openOnClick: 'statusBar',
  showMainItem: true,
  listSort: 'tasksJson',
  pinnedSort: 'tasksJson',
  customOrder: {},
  statusBarItems: 'pinned',
  statusBarLimit: null,
  mainLabel: '$(checklist) Tasks',
  mainColor: '',
  defaultColor: '',
};

/** Everything `buildView` needs. The integration layer gathers it on each refresh. */
export interface ViewInput {
  /** Workspace folders in workspace order, then the Workspace pseudo-folder if the file has tasks. */
  folders: readonly FolderInfo[];
  /** Entries of every task file, hidden ones included. */
  entries: readonly TaskEntry[];
  /** Ids pinned from the UI. Ids with no matching entry are ignored. */
  statePins: ReadonlySet<string>;
  /** Ids of running tasks. */
  running: ReadonlySet<string>;
  /** Last start time per id, ms since epoch. */
  history: Readonly<Record<string, number>>;
  /** Folder key of the current project. Undefined when the window has no folder. */
  currentFolderKey?: string;
  /** File path (`uri.fsPath`) of the active editor. Undefined with no editor. */
  activeFilePath?: string;
  settings: Settings;
}

/** A task ready to render, every fallback and running override applied. */
export interface TaskItem {
  entry: TaskEntry;
  /** Running: `running.label`, else pin name, else `options.statusbar.label`, else `label`. May contain `$(icon)`. */
  name: string;
  /**
   * Running: `running.icon`, else `// @tasks.icon`, else `options.statusbar.icon`, else the task's `icon`.
   * A comment icon keeps the color of the icon it replaces.
   */
  icon?: TaskIcon;
  /** `// @tasks.detail`, else `options.statusbar.detail`, else the task's `detail`. Row description and button tooltip. */
  detail?: string;
  pinned: boolean;
  /** `comment` wins when a task is pinned both ways. */
  pinSource?: PinSource;
  running: boolean;
  /** Running: `running.color`, else `options.statusbar.color`, else `icon.color`, else `defaultColor`. Undefined when all are empty. */
  color?: string;
  /** Running: `running.backgroundColor`, else `options.statusbar.backgroundColor`. */
  backgroundColor?: string;
}

/** The tasks of one folder as the list shows them. */
export interface TaskGroup {
  folder: FolderInfo;
  /** Sorted by `pinnedSort`. */
  pinned: TaskItem[];
  /** Sorted by `listSort`. */
  unpinned: TaskItem[];
}

/** What the UI renders. Rebuilt on every refresh. */
export interface TaskView {
  /** Groups of the task list in folder order, hidden tasks and scope applied, empty groups dropped. */
  groups: TaskGroup[];
  /** Every folder of the window in folder order, scope not applied. Names the folders of buttons that no group holds. */
  folders: FolderInfo[];
  /** True with two or more groups. */
  showGroupHeaders: boolean;
  /** Task buttons in status bar order, `filePattern` and `statusBarLimit` applied. */
  buttons: TaskItem[];
  /** Invalid `filePattern` values and other problems found while building. */
  warnings: string[];
  settings: Settings;
}

/** A view with no tasks, shown before the first load finishes. */
export function emptyView(settings: Settings = DEFAULT_SETTINGS): TaskView {
  return { groups: [], folders: [], showGroupHeaders: false, buttons: [], warnings: [], settings };
}
