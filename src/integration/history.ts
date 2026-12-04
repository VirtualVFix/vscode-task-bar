// Which recent-task history survives a write. No `vscode` import, so the unit tests can load it.
import type { ParseResult } from '../model';

/**
 * Ids of `historyIds` that survive the next history write: ids of loaded tasks, and every id of a folder
 * in `keepFolderKeys`, whose task file wasn't confirmed, so its tasks may only look gone.
 * Ids of other folders, a folder that left the workspace included, are pruned.
 */
export function historyIdsToKeep(
  historyIds: Iterable<string>,
  knownIds: ReadonlySet<string>,
  keepFolderKeys: Iterable<string>,
): Set<string> {
  // `taskId` joins the folder key and the label with a bar. A key never contains one, so the prefix is exact.
  const prefixes = [...keepFolderKeys].map((key) => `${key}|`);
  return new Set([...historyIds].filter((id) => knownIds.has(id) || prefixes.some((prefix) => id.startsWith(prefix))));
}

/**
 * True when a read gives the folder's full task list: the file was read (`text` defined and not blank), parsed
 * without throwing (`result` defined) and the parser says nothing may be missing (`result.complete`).
 * Blank text counts as unconfirmed: a save that isn't atomic can leave an empty file for a moment.
 */
export function isConfirmedRead(text: string | undefined, result: ParseResult | undefined): boolean {
  return text !== undefined && text.trim() !== '' && result !== undefined && result.complete;
}
