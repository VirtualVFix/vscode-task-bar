// Section A owns this file. Signature fixed by the manager.
import type { ParseResult, TaskFileSource } from '../model';

/** Parses a tasks.json or .code-workspace text with jsonc-parser. Never throws: problems go to `warnings`. */
export function parseTaskFile(_text: string, _source: TaskFileSource): ParseResult {
  throw new Error('parseTaskFile: not implemented');
}
