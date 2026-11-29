// Builders shared by the core unit tests. No `vscode` import.
import { parseTaskFile } from '../../src/core/parse';
import {
  DEFAULT_SETTINGS,
  taskId,
  WORKSPACE_FOLDER_KEY,
  WORKSPACE_GROUP_NAME,
  type FolderInfo,
  type ParseResult,
  type ParseWarning,
  type Position,
  type Settings,
  type TaskEntry,
  type TaskFileSource,
  type TaskItem,
  type ViewInput,
} from '../../src/model';

/** First workspace folder used by the view tests. */
export const FOLDER_A: FolderInfo = { key: 'file:///ws/alpha', name: 'alpha', kind: 'folder' };

/** Second workspace folder used by the view tests. */
export const FOLDER_B: FolderInfo = { key: 'file:///ws/beta', name: 'beta', kind: 'folder' };

/** The `.code-workspace` pseudo-folder. */
export const WORKSPACE: FolderInfo = { key: WORKSPACE_FOLDER_KEY, name: WORKSPACE_GROUP_NAME, kind: 'workspace' };

/** A tasks.json source in FOLDER_A on Linux, with any field overridden. */
export function source(overrides: Partial<TaskFileSource> = {}): TaskFileSource {
  return {
    folderKey: FOLDER_A.key,
    fileUri: `${FOLDER_A.key}/.vscode/tasks.json`,
    kind: 'tasksJson',
    platform: 'linux',
    ...overrides,
  };
}

/** Parses `text` with `source(overrides)`. */
export function parse(text: string, overrides: Partial<TaskFileSource> = {}): ParseResult {
  return parseTaskFile(text, source(overrides));
}

/** Joins lines with `\n`, so tests can count lines and columns by eye. */
export function lines(...textLines: string[]): string {
  return textLines.join('\n');
}

/** Wraps task object texts into a tasks.json body, one task per element. */
export function tasksJson(...tasks: unknown[]): string {
  return JSON.stringify({ version: '2.0.0', tasks }, null, 2);
}

/** Drops `undefined` fields recursively, so deep comparisons ignore unset optional fields. */
export function defined<T>(value: T): T {
  if (value === undefined) {
    return value;
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The entry with `label`, failing the test when there is none. */
export function entryByLabel(entries: readonly TaskEntry[], label: string): TaskEntry {
  const found = entries.find((e) => e.label === label);
  if (!found) {
    throw new Error(`no entry with label ${JSON.stringify(label)}`);
  }
  return found;
}

/** Warnings whose position is exactly `position`. */
export function warningsAt(warnings: readonly ParseWarning[], position: Position): ParseWarning[] {
  return warnings.filter((w) => w.position?.line === position.line && w.position.character === position.character);
}

/** Fields of a TaskEntry the tests may override. */
export type EntryExtra = Partial<Omit<TaskEntry, 'folderKey' | 'label' | 'index'>>;

/** A visible, unpinned entry with an empty `statusBar`. */
export function makeEntry(folderKey: string, label: string, index: number, extra: EntryExtra = {}): TaskEntry {
  return {
    id: taskId(folderKey, label),
    label,
    folderKey,
    fileUri: `${folderKey}/.vscode/tasks.json`,
    index,
    labelPosition: { line: index * 5 + 4, character: 6 },
    hidden: false,
    statusBar: {},
    ...extra,
  };
}

/** One plain entry per label, indexes in the given order. */
export function makeEntries(folderKey: string, labels: readonly string[]): TaskEntry[] {
  return labels.map((label, index) => makeEntry(folderKey, label, index));
}

/** ViewInput fields the tests may override, with settings merged into DEFAULT_SETTINGS. */
export type InputOverrides = Partial<Omit<ViewInput, 'settings'>> & { settings?: Partial<Settings> };

/** A ViewInput with FOLDER_A only, no pins, nothing running, no history and default settings. */
export function makeInput(overrides: InputOverrides = {}): ViewInput {
  const { settings, ...rest } = overrides;
  return {
    folders: [FOLDER_A],
    entries: [],
    statePins: new Set<string>(),
    running: new Set<string>(),
    history: {},
    ...rest,
    settings: { ...DEFAULT_SETTINGS, ...settings },
  };
}

/** Item names, in order. */
export function names(items: readonly TaskItem[]): string[] {
  return items.map((i) => i.name);
}

/** Real labels of the items, in order. */
export function labels(items: readonly TaskItem[]): string[] {
  return items.map((i) => i.entry.label);
}
