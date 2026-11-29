import type { TaskEntry } from '../model';

/**
 * Finds a visible entry by exact id, else by exact label. Label search order: the current
 * project, then the folders in `folderOrder`. Keys missing from `folderOrder` are not searched.
 */
export function findEntry(
  entries: readonly TaskEntry[],
  idOrLabel: string,
  folderOrder: readonly string[],
  currentKey: string | undefined,
): TaskEntry | undefined {
  const visible = entries.filter((entry) => !entry.hidden);
  const byId = visible.find((entry) => entry.id === idOrLabel);
  if (byId) {
    return byId;
  }
  const searchOrder = currentKey === undefined ? folderOrder : [currentKey, ...folderOrder.filter((key) => key !== currentKey)];
  for (const key of searchOrder) {
    const found = visible.find((entry) => entry.folderKey === key && entry.label === idOrLabel);
    if (found) {
      return found;
    }
  }
  return undefined;
}
