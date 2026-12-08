// Section A owns this file. Signature fixed by the manager.
import { getNodeValue, parseTree, printParseErrorCode, type Node, type ParseError } from 'jsonc-parser';
import type { ParseResult, ParseWarning, TaskEntry, TaskFileSource } from '../model';
import { scanCommentTags, type CommentTags } from './commentTags';
import { createLineIndex, type LineIndex } from './text';
import { buildEntry, findProperty, labelOf, type FileContext } from './taskEntry';

/** Parses a tasks.json or .code-workspace text with jsonc-parser. Never throws: problems go to `warnings`. */
export function parseTaskFile(text: string, source: TaskFileSource): ParseResult {
  const entries: TaskEntry[] = [];
  const warnings: ParseWarning[] = [];
  let complete = true;
  try {
    if (typeof text === 'string' && text.trim() !== '') {
      complete = readFile(text, source, entries, warnings);
    }
  } catch (error) {
    complete = false;
    warnings.push({ message: `Could not read the task file: ${error instanceof Error ? error.message : String(error)}` });
  }
  return { entries, warnings, complete };
}

/**
 * Fills `entries` and `warnings` as it goes, so a late failure keeps what was read before it. Returns false when
 * entries may be missing: syntax errors, a `tasks` value of the wrong type, or a task member that is not an object.
 */
function readFile(text: string, source: TaskFileSource, entries: TaskEntry[], warnings: ParseWarning[]): boolean {
  const lines = createLineIndex(text);
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true, disallowComments: false });
  for (const error of errors) {
    warnings.push({ message: `JSON error: ${printParseErrorCode(error.error)}`, position: lines.positionAt(error.offset) });
  }

  const { holder, valid: holderIsValid } = findHolder(root, source, lines, warnings);
  const tasksProperty = holder ? findProperty(holder, 'tasks') : undefined;
  const tasksArray = tasksProperty?.value.type === 'array' ? tasksProperty.value : undefined;
  if (tasksProperty && !tasksArray) {
    warnings.push({ message: '"tasks" is not an array, so no tasks were read.', position: lines.positionAt(tasksProperty.key.offset) });
  }

  const tagScan = scanCommentTags(text, lines, tasksArray);
  warnings.push(...tagScan.warnings);
  let membersAreTasks = true;
  if (tasksArray) {
    const fileLevel: unknown = holder ? getNodeValue(holder) : undefined;
    membersAreTasks = readTasks(tasksArray, { source, lines, fileLevel }, tagScan.tags, entries, warnings);
  }
  // Parse errors, task problems and comment tag problems come from three passes, so put them back in file order.
  warnings.sort(byPosition);
  return errors.length === 0 && holderIsValid && !(tasksProperty && !tasksArray) && membersAreTasks;
}

/** Orders warnings by line, then character. Warnings without a position go first. */
function byPosition(a: ParseWarning, b: ParseWarning): number {
  return (a.position?.line ?? 0) - (b.position?.line ?? 0) || (a.position?.character ?? 0) - (b.position?.character ?? 0);
}

/**
 * The object that has the `tasks` array and the file-level `options`: the root, or `tasks` in a workspace file.
 * `valid` is false when the root is not an object, or a workspace file's `tasks` is not one, so its tasks could not be read.
 */
function findHolder(
  root: Node | undefined,
  source: TaskFileSource,
  lines: LineIndex,
  warnings: ParseWarning[],
): { holder: Node | undefined; valid: boolean } {
  if (root?.type !== 'object') {
    // A root that is valid JSON but no object (an array, say) holds no tasks, though the file may once have had some.
    return { holder: undefined, valid: root === undefined };
  }
  if (source.kind === 'tasksJson') {
    return { holder: root, valid: true };
  }
  const section = findProperty(root, 'tasks');
  if (section === undefined || section.value.type === 'object') {
    return { holder: section?.value, valid: true };
  }
  warnings.push({ message: '"tasks" in a workspace file must be an object, so no tasks were read.', position: lines.positionAt(section.key.offset) });
  return { holder: undefined, valid: false };
}

/**
 * Adds an entry for each valid task element, or a warning for each skipped one. Returns false when an element is not
 * an object: it may be a task an edit is halfway through, so the inventory can't be trusted to name every task.
 */
function readTasks(
  tasksArray: Node,
  context: FileContext,
  tags: ReadonlyMap<number, CommentTags>,
  entries: TaskEntry[],
  warnings: ParseWarning[],
): boolean {
  const seen = new Set<string>();
  let allObjects = true;
  (tasksArray.children ?? []).forEach((element, index) => {
    const position = context.lines.positionAt(element.offset);
    if (element.type !== 'object') {
      allObjects = false;
      warnings.push({ message: `Task ${index + 1} is not an object and was skipped.`, position });
      return;
    }
    const label = labelOf(element);
    if (label === undefined) {
      warnings.push({ message: `Task ${index + 1} has no label and was skipped.`, position });
      return;
    }
    if (seen.has(label)) {
      warnings.push({ message: `Duplicate label "${label}" skipped. The first task with this label is used.`, position });
      return;
    }
    seen.add(label);
    entries.push(buildEntry(element, label, index, tags.get(index), context));
  });
  return allObjects;
}
