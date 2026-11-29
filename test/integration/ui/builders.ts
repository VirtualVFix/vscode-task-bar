// Small builders for the view types, with defaults that keep each test short.
import {
  DEFAULT_SETTINGS,
  emptyView,
  taskId,
  type FolderInfo,
  type Settings,
  type TaskEntry,
  type TaskGroup,
  type TaskItem,
  type TaskView,
} from '../../../src/model';

/** A workspace folder. The key looks like a folder URI string. */
export function folder(name: string, key = `file:///work/${name}`): FolderInfo {
  return { key, name, kind: 'folder' };
}

/** The two folders most tests use. */
export const ALPHA = folder('alpha');
export const BETA = folder('beta');

/** A task entry in `ALPHA` unless `folderKey` says otherwise. The id always follows folder key and label. */
export function entry(label: string, overrides: Partial<Omit<TaskEntry, 'id' | 'label'>> = {}): TaskEntry {
  const folderKey = overrides.folderKey ?? ALPHA.key;
  return {
    label,
    folderKey,
    fileUri: `${folderKey}/.vscode/tasks.json`,
    index: 0,
    labelPosition: { line: 3, character: 6 },
    hidden: false,
    statusBar: {},
    ...overrides,
    id: taskId(folderKey, label),
  };
}

/** Options for `item`: any `TaskItem` field, the folder it lives in, and entry overrides. */
export interface ItemOptions extends Partial<Omit<TaskItem, 'entry'>> {
  folder?: FolderInfo;
  entry?: Partial<Omit<TaskEntry, 'id' | 'label' | 'folderKey'>>;
}

/**
 * A task item named after its label. Setting `pinSource` makes it pinned;
 * `pinSource: 'comment'` also gives the entry a pin comment.
 */
export function item(label: string, options: ItemOptions = {}): TaskItem {
  const { folder: owner = ALPHA, entry: entryOverrides = {}, ...fields } = options;
  const pinComment = fields.pinSource === 'comment' ? { position: { line: 2, character: 4 } } : undefined;
  const taskEntry = entry(label, {
    ...(pinComment ? { pinComment } : {}),
    ...entryOverrides,
    folderKey: owner.key,
  });
  return {
    name: label,
    pinned: fields.pinSource !== undefined,
    running: false,
    ...fields,
    entry: taskEntry,
  };
}

/** A pinned item, pinned from the UI unless `pinSource` says otherwise. */
export function pinnedItem(label: string, options: ItemOptions = {}): TaskItem {
  return item(label, { pinSource: 'state', ...options });
}

/** A group. Pass items already built for `folder`. */
export function group(owner: FolderInfo, pinned: TaskItem[] = [], unpinned: TaskItem[] = []): TaskGroup {
  return { folder: owner, pinned, unpinned };
}

/** Options for `view`. */
export interface ViewOptions {
  groups?: TaskGroup[];
  buttons?: TaskItem[];
  /** Defaults to two or more groups, like the real view. */
  showGroupHeaders?: boolean;
  settings?: Partial<Settings>;
}

/** A view on `DEFAULT_SETTINGS` with the given overrides. */
export function view(options: ViewOptions = {}): TaskView {
  const groups = options.groups ?? [];
  return {
    ...emptyView({ ...DEFAULT_SETTINGS, ...options.settings }),
    groups,
    buttons: options.buttons ?? [],
    showGroupHeaders: options.showGroupHeaders ?? groups.length >= 2,
  };
}

/** Every item of the view's groups in list order: per group, pinned then unpinned. */
export function listOrder(taskView: TaskView): TaskItem[] {
  return taskView.groups.flatMap((g) => [...g.pinned, ...g.unpinned]);
}
