// Status bar buttons: which items get one, the `filePattern` check and the limit.
import type { TaskItem } from '../model';

/** True when the item has no `filePattern` or the pattern matches. A broken pattern adds a warning and hides the item. */
function matchesActiveFile(item: TaskItem, folderName: string, activeFilePath: string | undefined, warnings: string[]): boolean {
  const pattern = item.entry.statusBar.filePattern;
  if (pattern === undefined || pattern === '') {
    return true;
  }
  try {
    // Compile first, so a broken pattern warns even when no file is open.
    const regex = new RegExp(pattern);
    return activeFilePath !== undefined && regex.test(activeFilePath);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warnings.push(`Task "${item.entry.label}" in ${folderName} has an invalid filePattern: ${reason}`);
    return false;
  }
}

/** Keeps the candidates whose `filePattern` matches the active file. Invalid patterns add a warning. */
export function filterByFilePattern(candidates: readonly TaskItem[], folderName: string, activeFilePath: string | undefined, warnings: string[]): TaskItem[] {
  return candidates.filter((item) => matchesActiveFile(item, folderName, activeFilePath, warnings));
}

/** Keeps the first `limit` buttons. A limit that isn't a number (or is NaN) keeps all, a negative one keeps none. */
export function applyLimit(buttons: readonly TaskItem[], limit: number | null): TaskItem[] {
  return typeof limit === 'number' && !Number.isNaN(limit) ? buttons.slice(0, Math.max(0, Math.floor(limit))) : [...buttons];
}
