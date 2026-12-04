// Turns one element of a task array into a TaskEntry.
import { getNodeValue, type Node } from 'jsonc-parser';
import type { TaskEntry, TaskFileSource } from '../model';
import { taskId } from '../model';
import type { CommentTags } from './commentTags';
import type { LineIndex } from './text';
import { finishIcon, finishOptions, isRecord, mergeOptions, nonEmptyString, platformBlock, readIcon, readStatusBarLevel } from './statusBarOptions';

/** The last `name` property of an object node, the one a JSON reader keeps. */
export function findProperty(objectNode: Node, name: string): { key: Node; value: Node } | undefined {
  let found: { key: Node; value: Node } | undefined;
  for (const property of objectNode.children ?? []) {
    const [key, value] = property.children ?? [];
    if (property.type === 'property' && key && value && key.value === name) {
      found = { key, value };
    }
  }
  return found;
}

/** The task's label, or undefined when it is missing, empty or not a string. */
export function labelOf(task: Node): string | undefined {
  const label = findProperty(task, 'label')?.value;
  return label?.type === 'string' ? nonEmptyString(label.value) : undefined;
}

/** What the entries of one file share: where they come from and the file-level options. */
export interface FileContext {
  source: TaskFileSource;
  lines: LineIndex;
  /** The plain value of the object that holds the file-level `options` and platform blocks. */
  fileLevel: unknown;
}

/** Builds the entry of a task object whose label is `label`. `tags` are the comment tags right above it. */
export function buildEntry(task: Node, label: string, index: number, tags: CommentTags | undefined, context: FileContext): TaskEntry {
  const { source, lines, fileLevel } = context;
  const value: unknown = getNodeValue(task);
  const statusBar = finishOptions(
    mergeOptions([
      readStatusBarLevel(fileLevel),
      readStatusBarLevel(platformBlock(fileLevel, source.platform)),
      readStatusBarLevel(value),
      readStatusBarLevel(platformBlock(value, source.platform)),
    ]),
  );

  const own = isRecord(value) ? value : {};
  const type = nonEmptyString(own.type);
  const detail = nonEmptyString(own.detail);
  const icon = finishIcon(readIcon(own.icon));
  const labelKey = findProperty(task, 'label')?.key;

  return {
    id: taskId(source.folderKey, label),
    label,
    folderKey: source.folderKey,
    fileUri: source.fileUri,
    index,
    labelPosition: lines.positionAt(labelKey?.offset ?? task.offset),
    ...(type !== undefined && { type }),
    ...(detail !== undefined && { detail }),
    ...(icon !== undefined && { icon }),
    ...(isRecord(value) && { definition: plainCopy(value) }),
    hidden: own.hide === true || statusBar.hide === true,
    statusBar,
    ...(tags?.pin !== undefined && { pinComment: tags.pin }),
    ...(tags?.icon !== undefined && { commentIcon: tags.icon }),
    ...(tags?.detail !== undefined && { commentDetail: tags.detail }),
  };
}

/** A copy of a parsed value made of ordinary objects: `getNodeValue` returns objects without a prototype. */
function plainCopy(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}
