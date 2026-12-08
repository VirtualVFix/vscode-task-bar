// Section A owns this file. Signature fixed by the manager.
import { emptyView, type FolderInfo, type TaskGroup, type TaskItem, type TaskView, type ViewInput } from '../model';
import { applyLimit, filterByFilePattern } from './buttons';
import { buildItem } from './items';
import { sortItems } from './sort';

/** A folder's items, already sorted. */
interface FolderItems {
  folder: FolderInfo;
  pinned: TaskItem[];
  unpinned: TaskItem[];
  inScope: boolean;
}

/** Builds the task list groups and the status bar buttons. Pure, never throws. */
export function buildView(input: ViewInput): TaskView {
  if (!input) {
    return { ...emptyView(), warnings: ['Could not build the task list: no input.'] };
  }
  try {
    return build(input);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...emptyView(input.settings), warnings: [`Could not build the task list: ${reason}`] };
  }
}

/** A pinned task the Unpin Task command offers, with the folder it belongs to. */
export interface UnpinCandidate {
  task: TaskItem;
  folder: FolderInfo;
}

/**
 * The pinned tasks Unpin Task offers: those of the list first, then the pinned status bar buttons of folders the
 * scope leaves out of the list, in button order. Without the second part a visible button could not be unpinned.
 */
export function unpinCandidates(view: TaskView): UnpinCandidate[] {
  const candidates: UnpinCandidate[] = view.groups.flatMap((group) => group.pinned.map((task) => ({ task, folder: group.folder })));
  const offered = new Set(candidates.map((candidate) => candidate.task.entry.id));
  const folders = new Map(view.folders.map((folder) => [folder.key, folder]));
  for (const task of view.buttons) {
    const folder = folders.get(task.entry.folderKey);
    if (task.pinned && folder && !offered.has(task.entry.id)) {
      offered.add(task.entry.id);
      candidates.push({ task, folder });
    }
  }
  return candidates;
}

/** Workspace-file tasks are always in scope; folder tasks follow the `scope` setting. */
function isInScope(folder: FolderInfo, input: ViewInput): boolean {
  return input.settings.scope === 'all' || folder.kind === 'workspace' || folder.key === input.currentFolderKey;
}

/** Items of every folder, hidden tasks dropped, the two parts sorted by their own setting. */
function collectFolders(input: ViewInput): FolderItems[] {
  const { settings } = input;
  const context = { statePins: input.statePins, running: input.running, defaultColor: settings.defaultColor };
  const itemsByFolder = new Map<string, TaskItem[]>();
  for (const entry of input.entries) {
    if (!entry.hidden) {
      const items = itemsByFolder.get(entry.folderKey) ?? [];
      items.push(buildItem(entry, context));
      itemsByFolder.set(entry.folderKey, items);
    }
  }

  return input.folders.map((folder) => {
    const items = itemsByFolder.get(folder.key) ?? [];
    const sortContext = { history: input.history, folderKey: folder.key, customOrder: settings.customOrder };
    return {
      folder,
      pinned: sortItems(items.filter((item) => item.pinned), settings.pinnedSort, sortContext),
      unpinned: sortItems(items.filter((item) => !item.pinned), settings.listSort, sortContext),
      inScope: isInScope(folder, input),
    };
  });
}

/** The body of `buildView`, allowed to throw. */
function build(input: ViewInput): TaskView {
  const { settings } = input;
  const folders = collectFolders(input);
  const warnings: string[] = [];

  const groups: TaskGroup[] = folders
    .filter((f) => f.inScope && f.pinned.length + f.unpinned.length > 0)
    .map(({ folder, pinned, unpinned }) => ({ folder, pinned, unpinned }));

  // Pins show as buttons from every folder, whatever the scope. Unpinned tasks only from folders in scope.
  const candidates = folders.flatMap((f) => {
    const shown = settings.statusBarItems === 'all' && f.inScope ? [...f.pinned, ...f.unpinned] : f.pinned;
    return filterByFilePattern(shown, f.folder.name, input.activeFilePath, warnings);
  });

  return {
    groups,
    folders: [...input.folders],
    showGroupHeaders: groups.length >= 2,
    buttons: applyLimit(candidates, settings.statusBarLimit),
    warnings,
    settings,
  };
}
