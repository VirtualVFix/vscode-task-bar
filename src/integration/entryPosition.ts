// Where a task stands in a text that may differ from the file on disk. No `vscode` import.
import { parseTaskFile } from '../core/parse';
import type { ParseResult, TaskEntry, TaskFileSource } from '../model';

/**
 * Parses `text` (an editor's unsaved text, for example) as the task file `source` and returns the entry with
 * `id`, so its `labelPosition` and `pinComment` match that text. Undefined when the text has no such task.
 */
export function findEntryInText(
  text: string,
  source: TaskFileSource,
  id: string,
  parse: (text: string, source: TaskFileSource) => ParseResult = parseTaskFile,
): TaskEntry | undefined {
  return parse(text, source).entries.find((entry) => entry.id === id);
}
