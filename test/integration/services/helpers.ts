// Shared helpers for the services integration tests: fakes for section A's core functions,
// a Map-backed Memento, stubs for the window API, and guards that restore files and settings.
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { findNodeAtLocation, getNodeValue, parseTree, type Node } from 'jsonc-parser';
import * as vscode from 'vscode';
import type { CoreFunctions, TaskBarServices } from '../../../src/contracts';
import { createServices, type ServicesOptions } from '../../../src/integration';
import {
  emptyView,
  taskId,
  type ParseResult,
  type ParseWarning,
  type PinComment,
  type Position,
  type TaskEntry,
  type TaskFileSource,
  type TaskView,
  type ViewInput,
} from '../../../src/model';

/** How long a test waits for the first view. Short, so a failing run stays quick. */
export const LOAD_TIMEOUT_MS = 2000;

/** How long a test waits for a file watcher or a setting change to reach a new view. */
export const CHANGE_TIMEOUT_MS = 5000;

/** Resolves after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls `probe` every 25 ms until it returns a truthy value, which it resolves with. */
export async function waitFor<T>(probe: () => T | undefined | null | false, timeoutMs: number, message: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) {
      return value;
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${timeoutMs} ms: ${message}`);
    }
    await sleep(25);
  }
}

/** Resolves once the current turn of the event loop, with every promise callback it queued, has finished. */
export function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** How long a setup step may take on a slow runner before the test reports it as not reached. */
export const SETUP_TIMEOUT_MS = 10000;

/**
 * Waits for a setup step like `waitFor` and prints `[setup-ms] <what> <ms>`, so slow steps can be found in the logs.
 * A step that never happens fails with `setup not reached: <what>`: a timing miss must not read as a behavior failure.
 */
export async function setupStep<T>(what: string, probe: () => T | undefined | null | false, timeoutMs = SETUP_TIMEOUT_MS): Promise<T> {
  const started = Date.now();
  try {
    return await waitFor(probe, timeoutMs, what);
  } catch {
    throw new Error(`setup not reached: ${what} (waited ${timeoutMs} ms)`);
  } finally {
    console.log(`[setup-ms] ${what} ${Date.now() - started}`);
  }
}

/** How many times the services under test have parsed the task file of folder `key`. */
export function parsesOf(core: FakeCore, key: string): number {
  return core.parseCalls.filter((call) => call.source.folderKey === key).length;
}

/** A `vscode.Memento` backed by a Map. Values are copied through JSON like the real one. */
export class MemoryMemento implements vscode.Memento {
  private readonly values = new Map<string, string>();

  keys(): readonly string[] {
    return [...this.values.keys()];
  }

  get<T>(key: string): T | undefined;
  get<T>(key: string, defaultValue: T): T;
  get<T>(key: string, defaultValue?: T): T | undefined {
    const stored = this.values.get(key);
    return stored === undefined ? defaultValue : (JSON.parse(stored) as T);
  }

  update(key: string, value: unknown): Thenable<void> {
    if (value === undefined) {
      this.values.delete(key);
    } else {
      this.values.set(key, JSON.stringify(value));
    }
    return Promise.resolve();
  }
}

/** The part of the extension context the services use. */
export type ServicesContext = Pick<vscode.ExtensionContext, 'workspaceState' | 'subscriptions'>;

/** A small context for `createServices`: the given memento and an empty subscriptions list. */
export function fakeContext(memento: vscode.Memento): ServicesContext {
  return { workspaceState: memento, subscriptions: [] };
}

/** A task the fake parser adds to a file's real tasks. */
export interface ExtraTask {
  label: string;
  hidden?: boolean;
  detail?: string;
  pinComment?: PinComment;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

function positionAt(lineStarts: readonly number[], offset: number): Position {
  let line = 0;
  while (line + 1 < lineStarts.length && (lineStarts[line + 1] ?? Infinity) <= offset) {
    line++;
  }
  return { line, character: offset - (lineStarts[line] ?? 0) };
}

const PIN_COMMENT = /^\s*\/\/\s*@tasks\.pin(?:=(.*))?\s*$/;

function pinCommentAbove(lines: readonly string[], objectLine: number): PinComment | undefined {
  const above = lines[objectLine - 1];
  if (objectLine === 0 || above === undefined) {
    return undefined;
  }
  const match = PIN_COMMENT.exec(above.replace(/\r$/, ''));
  if (!match) {
    return undefined;
  }
  const name = match[1]?.trim();
  const position = { line: objectLine - 1, character: above.indexOf('//') };
  return name ? { name, position } : { position };
}

function isHidden(task: Record<string, unknown>): boolean {
  if (task.hide === true) {
    return true;
  }
  const options = task.options;
  return isRecord(options) && isRecord(options.statusbar) && options.statusbar.hide === true;
}

/** A small stand-in for section A's parser, built on jsonc-parser. */
export function fakeParse(text: string, source: TaskFileSource): ParseResult {
  const root = parseTree(text);
  const arrayPath = source.kind === 'tasksJson' ? ['tasks'] : ['tasks', 'tasks'];
  const array = root ? findNodeAtLocation(root, arrayPath) : undefined;
  const entries: TaskEntry[] = [];
  if (!array || array.type !== 'array') {
    return { entries, warnings: [], complete: true };
  }
  const lineStarts = lineStartsOf(text);
  const lines = text.split('\n');
  const seen = new Set<string>();
  (array.children ?? []).forEach((node: Node, index: number) => {
    if (node.type !== 'object') {
      return;
    }
    const value: unknown = getNodeValue(node);
    if (!isRecord(value) || typeof value.label !== 'string' || seen.has(value.label)) {
      return;
    }
    seen.add(value.label);
    const labelProperty = (node.children ?? []).find((property) => property.children?.[0]?.value === 'label');
    const labelOffset = labelProperty?.children?.[0]?.offset ?? node.offset;
    const objectLine = positionAt(lineStarts, node.offset).line;
    const entry: TaskEntry = {
      id: taskId(source.folderKey, value.label),
      label: value.label,
      folderKey: source.folderKey,
      fileUri: source.fileUri,
      index,
      labelPosition: positionAt(lineStarts, labelOffset),
      hidden: isHidden(value),
      statusBar: {},
    };
    if (typeof value.type === 'string') {
      entry.type = value.type;
    }
    if (typeof value.detail === 'string') {
      entry.detail = value.detail;
    }
    const pinComment = pinCommentAbove(lines, objectLine);
    if (pinComment) {
      entry.pinComment = pinComment;
    }
    entries.push(entry);
  });
  return { entries, warnings: [], complete: true };
}

/** Fake `CoreFunctions`: records every call, and lets a test add tasks, warnings or failures per folder key. */
export class FakeCore implements CoreFunctions {
  /** Every `parseTaskFile` call, in order. */
  readonly parseCalls: { text: string; source: TaskFileSource }[] = [];
  /** Every `buildView` input, in order. */
  readonly viewInputs: ViewInput[] = [];
  /** Every view `buildView` returned, in order. */
  readonly views: TaskView[] = [];
  /** Tasks added after the file's own, per folder key. */
  readonly extraTasks = new Map<string, ExtraTask[]>();
  /** Warnings returned with a file's result, per folder key. */
  readonly extraWarnings = new Map<string, ParseWarning[]>();
  /** Folder keys whose own tasks are dropped (extra tasks still apply). */
  readonly dropFileTasks = new Set<string>();
  /** Folder keys whose parse throws. */
  readonly throwOnParse = new Set<string>();
  /** Folder keys whose results say `complete: false`, as the parser does when a malformed file may have lost tasks. */
  readonly incomplete = new Set<string>();
  /** Warnings put into each built view. */
  viewWarnings: string[] = [];
  /** Makes `buildView` throw. */
  throwOnBuild = false;

  readonly parseTaskFile = (text: string, source: TaskFileSource): ParseResult => {
    this.parseCalls.push({ text, source });
    if (this.throwOnParse.has(source.folderKey)) {
      throw new Error(`fake parse failure for ${source.folderKey}`);
    }
    const parsed = fakeParse(text, source);
    const entries = this.dropFileTasks.has(source.folderKey) ? [] : parsed.entries;
    const extra = (this.extraTasks.get(source.folderKey) ?? []).map((task, i): TaskEntry => {
      const entry: TaskEntry = {
        id: taskId(source.folderKey, task.label),
        label: task.label,
        folderKey: source.folderKey,
        fileUri: source.fileUri,
        index: 1000 + i,
        labelPosition: { line: 0, character: 0 },
        hidden: task.hidden ?? false,
        statusBar: {},
      };
      if (task.detail !== undefined) {
        entry.detail = task.detail;
      }
      if (task.pinComment) {
        entry.pinComment = task.pinComment;
      }
      return entry;
    });
    return {
      complete: parsed.complete && !this.incomplete.has(source.folderKey),
      entries: [...entries, ...extra],
      warnings: [...parsed.warnings, ...(this.extraWarnings.get(source.folderKey) ?? [])],
    };
  };

  readonly buildView = (input: ViewInput): TaskView => {
    this.viewInputs.push(input);
    if (this.throwOnBuild) {
      throw new Error('fake buildView failure');
    }
    const view: TaskView = { ...emptyView(input.settings), warnings: [...this.viewWarnings] };
    this.views.push(view);
    return view;
  };

  /** The latest `buildView` input. */
  lastInput(): ViewInput | undefined {
    return this.viewInputs[this.viewInputs.length - 1];
  }

  /** The latest view the fake returned. */
  lastView(): TaskView | undefined {
    return this.views[this.views.length - 1];
  }

  /** An entry of the latest input by id. */
  entry(id: string): TaskEntry | undefined {
    return this.lastInput()?.entries.find((e) => e.id === id);
  }
}

/** Replaces properties for one test and puts the originals back. */
export class Stubs {
  private readonly restores: (() => void)[] = [];

  replace<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void {
    const original = target[key];
    target[key] = value;
    this.restores.push(() => {
      target[key] = original;
    });
  }

  /** Like `replace`, for a property that may be a getter: defines a plain value and puts the old descriptor back. */
  define<T extends object, K extends keyof T & string>(target: T, key: K, value: T[K]): void {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { value, configurable: true, writable: true, enumerable: original?.enumerable ?? true });
    this.restores.push(() => {
      if (original) {
        Object.defineProperty(target, key, original);
      } else {
        Reflect.deleteProperty(target, key);
      }
    });
  }

  /** Runs `restore` with the other restores, last added first. */
  onRestore(restore: () => void): void {
    this.restores.push(restore);
  }

  restoreAll(): void {
    while (this.restores.length > 0) {
      this.restores.pop()?.();
    }
  }
}

/** One line written to the fake output channel. */
export interface LogLine {
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'append';
  message: string;
}

function formatLog(message: string | Error, args: readonly unknown[]): string {
  const head = message instanceof Error ? message.message : message;
  return [head, ...args.map((arg) => (arg instanceof Error ? arg.message : String(arg)))].join(' ');
}

/** A `LogOutputChannel` that records what is written to it. */
export class FakeLogChannel implements vscode.LogOutputChannel {
  readonly lines: LogLine[] = [];
  readonly logLevel = vscode.LogLevel.Info;
  disposed = false;
  private readonly levelEmitter = new vscode.EventEmitter<vscode.LogLevel>();
  readonly onDidChangeLogLevel = this.levelEmitter.event;

  constructor(readonly name: string) {}

  trace(message: string, ...args: unknown[]): void {
    this.lines.push({ level: 'trace', message: formatLog(message, args) });
  }
  debug(message: string, ...args: unknown[]): void {
    this.lines.push({ level: 'debug', message: formatLog(message, args) });
  }
  info(message: string, ...args: unknown[]): void {
    this.lines.push({ level: 'info', message: formatLog(message, args) });
  }
  warn(message: string, ...args: unknown[]): void {
    this.lines.push({ level: 'warn', message: formatLog(message, args) });
  }
  error(error: string | Error, ...args: unknown[]): void {
    this.lines.push({ level: 'error', message: formatLog(error, args) });
  }
  append(value: string): void {
    this.lines.push({ level: 'append', message: value });
  }
  appendLine(value: string): void {
    this.lines.push({ level: 'append', message: value });
  }
  replace(value: string): void {
    this.lines.push({ level: 'append', message: value });
  }
  clear(): void {}
  show(_columnOrPreserveFocus?: vscode.ViewColumn | boolean, _preserveFocus?: boolean): void {}
  hide(): void {}
  dispose(): void {
    this.disposed = true;
    this.levelEmitter.dispose();
  }
}

/** Replaces `createOutputChannel` and `showWarningMessage`, recording what the services do with them. */
export class WindowStub {
  /** Every channel created, with the arguments it was created with. */
  readonly channels: { name: string; options: string | { log: true } | undefined; channel: FakeLogChannel }[] = [];
  /** Text of every warning message shown. */
  readonly warningMessages: string[] = [];

  constructor(stubs: Stubs) {
    stubs.replace(vscode.window, 'createOutputChannel', (name: string, options?: string | { log: true }) => {
      const channel = new FakeLogChannel(name);
      this.channels.push({ name, options, channel });
      return channel;
    });
    stubs.replace(vscode.window, 'showWarningMessage', (message: string, ..._rest: unknown[]) => {
      this.warningMessages.push(message);
      return Promise.resolve(undefined);
    });
  }

  /** Every line of every channel, in order per channel. */
  get lines(): LogLine[] {
    return this.channels.flatMap((c) => c.channel.lines);
  }

  /** Lines at `level` that contain `text`. */
  linesWith(level: LogLine['level'], text: string): LogLine[] {
    return this.lines.filter((line) => line.level === level && line.message.includes(text));
  }

  /** Lines at any level that contain `text`. */
  anyLinesWith(text: string): LogLine[] {
    return this.lines.filter((line) => line.message.includes(text));
  }
}

/** The workspace folder at `index`. Fails the test when the fixture isn't open. */
export function folderAt(index: number): vscode.WorkspaceFolder {
  const folder = vscode.workspace.workspaceFolders?.[index];
  if (!folder) {
    throw new Error(`the fixture should have a workspace folder at index ${index}`);
  }
  return folder;
}

/** The `alpha` folder. */
export function alpha(): vscode.WorkspaceFolder {
  return folderAt(0);
}

/** The `beta` folder. */
export function beta(): vscode.WorkspaceFolder {
  return folderAt(1);
}

/** Folder key of a workspace folder, as the services build it. */
export function keyOf(folder: vscode.WorkspaceFolder): string {
  return folder.uri.toString();
}

/** The `.vscode/tasks.json` URI of a folder. */
export function tasksJsonUri(folder: vscode.WorkspaceFolder): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, '.vscode', 'tasks.json');
}

/** The open `.code-workspace` file. */
export function workspaceFileUri(): vscode.Uri {
  const file = vscode.workspace.workspaceFile;
  if (!file) {
    throw new Error('the fixture should be opened as a .code-workspace');
  }
  return file;
}

/** Reads a file from disk as UTF-8. */
export function readText(fsPath: string): Promise<string> {
  return fs.readFile(fsPath, 'utf8');
}

/**
 * Adds a task object at the start of the first `"tasks": [` array of a task file text:
 * the root array of a tasks.json, `tasks.tasks` of a .code-workspace.
 */
export function withAddedTask(text: string, label: string): string {
  const marker = '"tasks": [';
  const at = text.indexOf(marker);
  if (at < 0) {
    throw new Error('the task file should have a "tasks": [ array');
  }
  const insertAt = at + marker.length;
  const task = `\n    { "label": "${label}", "type": "shell", "command": "echo added", "problemMatcher": [] },`;
  return text.slice(0, insertAt) + task + text.slice(insertAt);
}

/** `text` with the first task labeled `label` hidden. The label must be followed by a comma on its line. */
export function withTaskHidden(text: string, label: string): string {
  const needle = `"label": "${label}",`;
  if (!text.includes(needle)) {
    throw new Error(`the task file should have a task labeled ${label}`);
  }
  return text.replace(needle, `"label": "${label}", "hide": true,`);
}

/** `text` with the first task labeled `label` renamed, so no task has its id. */
export function withTaskRenamed(text: string, label: string): string {
  const needle = `"label": "${label}"`;
  if (!text.includes(needle)) {
    throw new Error(`the task file should have a task labeled ${label}`);
  }
  return text.replace(needle, `"label": "${label} renamed"`);
}

/**
 * `text` with the task object of the first task labeled `label` replaced by a number. The parser skips a member that
 * isn't an object and says the file may have lost tasks, so the task is missing from an incomplete read.
 */
export function withTaskObjectReplaced(text: string, label: string): string {
  const lines = text.split('\n');
  const labelLine = lines.findIndex((line) => line.includes(`"label": "${label}"`));
  if (labelLine < 1 || !/^\s*\{\s*$/.test(lines[labelLine - 1] ?? '')) {
    throw new Error(`the task labeled ${label} should start its own task object on the line above its label`);
  }
  const end = lines.findIndex((line, index) => index > labelLine && /^\s*\},?\s*$/.test(line));
  if (end < 0) {
    throw new Error(`the task labeled ${label} should end its task object on a line of its own`);
  }
  const indent = /^[ \t]*/.exec(lines[labelLine - 1] ?? '')?.[0] ?? '';
  lines.splice(labelLine - 1, end - labelLine + 2, `${indent}42,`);
  return lines.join('\n');
}

/** A task as a provider or tasks.json would return it. Tests that use it stub executeTask, so it never runs. */
export function fakeTask(name: string, source: string, scope: vscode.WorkspaceFolder | vscode.TaskScope.Global | vscode.TaskScope.Workspace): vscode.Task {
  return new vscode.Task({ type: source === 'Workspace' ? 'shell' : source }, scope, name, source, new vscode.ShellExecution('echo fake'), []);
}

/** Remembers files before a test changes them and puts them back afterwards. */
export class FileGuard {
  private readonly originals = new Map<string, string | undefined>();

  /** Saves the current content of `fsPath` (or that it doesn't exist) once per test. */
  async save(fsPath: string): Promise<void> {
    if (this.originals.has(fsPath)) {
      return;
    }
    try {
      this.originals.set(fsPath, await readText(fsPath));
    } catch {
      this.originals.set(fsPath, undefined);
    }
  }

  /** Saves, then writes `text` to `fsPath`. */
  async write(fsPath: string, text: string): Promise<void> {
    await this.save(fsPath);
    await fs.mkdir(path.dirname(fsPath), { recursive: true });
    await fs.writeFile(fsPath, text, 'utf8');
  }

  /** Saves, then deletes `fsPath`. */
  async remove(fsPath: string): Promise<void> {
    await this.save(fsPath);
    await fs.rm(fsPath, { force: true });
  }

  /** Puts every saved file back. Returns true when something had changed. */
  async restoreAll(): Promise<boolean> {
    let changed = false;
    for (const [fsPath, original] of this.originals) {
      let current: string | undefined;
      try {
        current = await readText(fsPath);
      } catch {
        current = undefined;
      }
      if (current === original) {
        continue;
      }
      changed = true;
      if (original === undefined) {
        await fs.rm(fsPath, { force: true });
      } else {
        await fs.mkdir(path.dirname(fsPath), { recursive: true });
        await fs.writeFile(fsPath, original, 'utf8');
      }
    }
    this.originals.clear();
    return changed;
  }
}

/** Changes `taskBar.*` settings for one test and puts the old values back. */
export class SettingsGuard {
  private readonly restores: (() => Thenable<void>)[] = [];

  /** Sets `taskBar.<key>` at `target`, for `folder` when the target is `WorkspaceFolder`. */
  async set(key: string, value: unknown, target: vscode.ConfigurationTarget, folder?: vscode.WorkspaceFolder): Promise<void> {
    const config = vscode.workspace.getConfiguration('taskBar', folder?.uri);
    const inspected = config.inspect(key);
    const original =
      target === vscode.ConfigurationTarget.WorkspaceFolder
        ? inspected?.workspaceFolderValue
        : target === vscode.ConfigurationTarget.Workspace
          ? inspected?.workspaceValue
          : inspected?.globalValue;
    this.restores.push(() => vscode.workspace.getConfiguration('taskBar', folder?.uri).update(key, original, target));
    await config.update(key, value, target);
  }

  /** Puts every changed setting back. Returns true when something was restored. */
  async restoreAll(): Promise<boolean> {
    const changed = this.restores.length > 0;
    while (this.restores.length > 0) {
      await this.restores.pop()?.();
    }
    return changed;
  }
}

/** Opens a file in an editor and makes it active. */
export async function openFile(uri: vscode.Uri): Promise<vscode.TextEditor> {
  return vscode.window.showTextDocument(uri);
}

/** Closes every editor. */
export async function closeAllEditors(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

/** Terminates every task execution and waits a little for them to end. */
export async function terminateAllTasks(): Promise<void> {
  for (const execution of vscode.tasks.taskExecutions) {
    execution.terminate();
  }
  const deadline = Date.now() + 3000;
  while (vscode.tasks.taskExecutions.length > 0 && Date.now() < deadline) {
    await sleep(50);
  }
}

/** Everything one test needs: stubs, fakes and guards, created in `beforeEach` and torn down in `afterEach`. */
export class Harness {
  readonly stubs = new Stubs();
  readonly window: WindowStub;
  readonly core = new FakeCore();
  readonly memento = new MemoryMemento();
  readonly files = new FileGuard();
  readonly settings = new SettingsGuard();
  private readonly created: TaskBarServices[] = [];

  constructor() {
    this.window = new WindowStub(this.stubs);
  }

  /** Creates services on the given memento and core (the harness's by default), with `options`. */
  start(
    memento: vscode.Memento = this.memento,
    core: CoreFunctions = this.core,
    options: ServicesOptions = {},
  ): { services: TaskBarServices; context: ServicesContext } {
    const context = fakeContext(memento);
    const services = createServices(context, core, options);
    this.created.push(services);
    return { services, context };
  }

  /** Creates services with `options` and waits for the first `buildView` input. */
  async startLoaded(
    memento: vscode.Memento = this.memento,
    core: FakeCore = this.core,
    options: ServicesOptions = {},
  ): Promise<{ services: TaskBarServices; input: ViewInput }> {
    const before = core.viewInputs.length;
    const { services } = this.start(memento, core, options);
    await services.ready;
    const input = await waitFor(() => core.viewInputs[before], LOAD_TIMEOUT_MS, 'the services should build a first view');
    return { services, input };
  }

  /** Waits for a `buildView` input, made after `afterCount` inputs, that passes `predicate`. */
  async nextInput(predicate: (input: ViewInput) => boolean, message: string, timeoutMs = CHANGE_TIMEOUT_MS, afterCount = 0): Promise<ViewInput> {
    return waitFor(() => this.core.viewInputs.slice(afterCount).find(predicate), timeoutMs, message);
  }

  /** Disposes every services instance, then restores stubs, files, settings, editors and tasks. */
  async teardown(): Promise<void> {
    for (const services of this.created) {
      try {
        services.dispose();
      } catch {
        // A failing dispose has its own test. Teardown keeps going.
      }
    }
    this.created.length = 0;
    this.stubs.restoreAll();
    await terminateAllTasks();
    const filesChanged = await this.files.restoreAll();
    const settingsChanged = await this.settings.restoreAll();
    await closeAllEditors();
    if (filesChanged || settingsChanged) {
      // Let watcher and configuration events from the restore settle before the next test.
      await sleep(400);
    }
  }
}

/** A MemoryMemento that also records every write, so a test can count them. */
export class RecordingMemento extends MemoryMemento {
  /** Every update in order, the value copied through JSON. */
  readonly writes: { key: string; value: unknown }[] = [];

  override update(key: string, value: unknown): Thenable<void> {
    this.writes.push({ key, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) });
    return super.update(key, value);
  }
}

/**
 * Replaces `vscode.workspace.fs` for one test with a copy whose `readFile` can hold a read open or fail it.
 * The real `fs` object is frozen, so the stub swaps the whole object; every other call goes to the real one.
 */
export class ReadFileStub {
  /** URI strings of every `readFile` call, in order. */
  readonly reads: string[] = [];
  private readonly gates = new Map<string, { opened: Promise<void>; open: () => void; readFirst: boolean }>();
  private readonly failures = new Map<string, () => Error>();
  /** Reads held by `holdAfterReading` still taking their copy of the file. */
  private copying = 0;

  constructor(stubs: Stubs) {
    const real = vscode.workspace.fs;
    const fake: vscode.FileSystem = {
      stat: (uri) => real.stat(uri),
      readDirectory: (uri) => real.readDirectory(uri),
      createDirectory: (uri) => real.createDirectory(uri),
      readFile: (uri) => this.read(real, uri),
      writeFile: (uri, content) => real.writeFile(uri, content),
      delete: (uri, options) => real.delete(uri, options),
      rename: (source, target, options) => real.rename(source, target, options),
      copy: (source, target, options) => real.copy(source, target, options),
      isWritableFileSystem: (scheme) => real.isWritableFileSystem(scheme),
    };
    stubs.define(vscode.workspace, 'fs', fake);
    if (vscode.workspace.fs !== fake) {
      throw new Error('vscode.workspace.fs should be replaceable for the test');
    }
    // A test that fails while a read is held must not leave the services' load waiting forever.
    stubs.onRestore(() => {
      for (const gate of this.gates.values()) {
        gate.open();
      }
      this.gates.clear();
      this.failures.clear();
    });
  }

  /** Holds every read of `uri` until `release(uri)`. A held read gets the file as it is when released. */
  hold(uri: vscode.Uri): void {
    this.addGate(uri, false);
  }

  /**
   * Holds every read of `uri` until `release(uri)`, like `hold`, but each read gets the file as it was when the read
   * began. A change saved during the hold reaches only a later read, as if this one had finished reading already.
   */
  holdAfterReading(uri: vscode.Uri): void {
    this.addGate(uri, true);
  }

  private addGate(uri: vscode.Uri, readFirst: boolean): void {
    let open = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    this.gates.set(uri.toString(), { opened, open, readFirst });
  }

  /** True while reads of `uri` are held. */
  holding(uri: vscode.Uri): boolean {
    return this.gates.has(uri.toString());
  }

  /** Lets the held reads of `uri` go on. */
  release(uri: vscode.Uri): void {
    this.gates.get(uri.toString())?.open();
    this.gates.delete(uri.toString());
  }

  /** Makes every read of `uri` fail with `error()` until `heal(uri)`. */
  fail(uri: vscode.Uri, error: () => Error): void {
    this.failures.set(uri.toString(), error);
  }

  /** Lets reads of `uri` succeed again. */
  heal(uri: vscode.Uri): void {
    this.failures.delete(uri.toString());
  }

  /** How many times `uri` was read. */
  readsOf(uri: vscode.Uri): number {
    return this.reads.filter((read) => read === uri.toString()).length;
  }

  /**
   * Reads held by `holdAfterReading` that have begun and not yet taken their copy of the file. While one is in
   * flight, a change saved now may or may not reach it.
   */
  get copiesInFlight(): number {
    return this.copying;
  }

  private async read(real: vscode.FileSystem, uri: vscode.Uri): Promise<Uint8Array> {
    const key = uri.toString();
    this.reads.push(key);
    const gate = this.gates.get(key);
    let early: Uint8Array | undefined;
    if (gate?.readFirst) {
      this.copying++;
      try {
        early = await real.readFile(uri);
      } finally {
        this.copying--;
      }
    }
    if (gate) {
      await gate.opened;
    }
    const failure = this.failures.get(key);
    if (failure) {
      throw failure();
    }
    return early ?? real.readFile(uri);
  }
}

/**
 * One folder's tasks.json, for tests that save a newer change while the reload of an older one is held. Reads of the
 * file are held from the start unless `holdFromStart` is false, and each held read gets the file as it was when the
 * read began.
 */
export class HeldTaskFile {
  readonly uri: vscode.Uri;
  private readonly reads: ReadFileStub;
  private events = 0;

  constructor(
    private readonly harness: Harness,
    folder: vscode.WorkspaceFolder,
    holdFromStart = true,
  ) {
    this.uri = tasksJsonUri(folder);
    this.reads = new ReadFileStub(harness.stubs);
    if (holdFromStart) {
      this.reads.holdAfterReading(this.uri);
    }
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '.vscode/tasks.json'));
    const count = (): void => {
      this.events++;
    };
    const listeners = [watcher.onDidChange(count), watcher.onDidCreate(count)];
    harness.stubs.onRestore(() => {
      for (const disposable of [...listeners, watcher]) {
        disposable.dispose();
      }
    });
  }

  /** Reads of the file so far, by every reader in the window. */
  get readCount(): number {
    return this.reads.readsOf(this.uri);
  }

  /** The file's text on disk. */
  text(): Promise<string> {
    return readText(this.uri.fsPath);
  }

  /**
   * Resolves once every held read that has begun has its copy of the file, so a change saved after this reaches
   * none of them. Reads of every reader in the window count, the extension's own services included.
   */
  async copiesTaken(): Promise<void> {
    // A call made just before starts its read in promise callbacks of this turn: let them run, so that read counts.
    await nextTurn();
    await setupStep('held reads have their copy of the task file', () => this.reads.copiesInFlight === 0);
  }

  /**
   * Saves `text` and resolves once a reload of the change is held at its read. A reader's reload starts after the
   * same event reached every watcher, so the services under test have observed the change by then: a call made now
   * waits for it, and the read it starts is held too.
   */
  async saveAndHoldReload(text: string): Promise<void> {
    await this.copiesTaken();
    const before = this.readCount;
    await this.harness.files.write(this.uri.fsPath, text);
    await setupStep('saveAndHoldReload: a reload of the saved change is held at its read', () => this.readCount > before);
    // A margin only, for the services under test to begin their own held read: nothing depends on it.
    await sleep(300);
  }

  /**
   * Saves `text` and resolves once the services under test have observed the change. Reads held now stay held, so
   * a change saved while one is held reaches the services only through a later read. Reads that began before the
   * save get the older text: the save waits until they have their copy.
   */
  async saveAndObserve(text: string): Promise<void> {
    await this.copiesTaken();
    const before = this.events;
    await this.harness.files.write(this.uri.fsPath, text);
    // Every watcher gets the same event in the same dispatch, the services' ones included.
    await setupStep('saveAndObserve: a watcher sees the saved change', () => this.events > before);
    // A margin only, past the reload debounce of the services under test: nothing depends on it.
    await sleep(300);
  }

  /** Lets the held reads go on. Later reads aren't held. */
  release(): void {
    this.reads.release(this.uri);
  }

  /** Holds the reads that begin from now on, each with the file as it is when it begins. No change while reads are held. */
  holdNext(): void {
    if (!this.reads.holding(this.uri)) {
      this.reads.holdAfterReading(this.uri);
    }
  }

  /** Lets the held reads go on and holds the reads that begin after, each with the file as it is when it begins. */
  releaseAndHoldNext(): void {
    this.reads.release(this.uri);
    this.reads.holdAfterReading(this.uri);
  }
}

/** `text` with comment line `n` appended: a change that leaves every task as it is. */
export function withNoteAppended(text: string, n: number): string {
  return `${text}\n// Note ${n}, saved while the file keeps changing.`;
}

/** How a call went while its task file kept changing. */
export interface KeptChangingCall {
  /** Whether the call resolved while changes still came, rather than only after the reads stopped being held. */
  readonly resolvedWhileChanging: boolean;
  /** Changes saved before the call resolved, the first one included. */
  readonly changesBeforeResolve: number;
}

/**
 * Keeps the tasks.json of `folder` changing while `call` waits. Saves `change(text, 1)` and holds its reload, starts
 * `call()`, then saves `change(text, n)` during each held read before letting that read go on, until the call resolves
 * or `maxChanges` are saved. Then lets the reads go on and waits for the call. Start the services first, on
 * `harness.core`, whose parses pace the changes: their first load must not be held.
 */
export async function callWhileTaskFileKeepsChanging(
  harness: Harness,
  folder: vscode.WorkspaceFolder,
  change: (text: string, n: number) => string,
  call: () => Promise<void>,
  maxChanges = 9,
  hangMs = 5000,
): Promise<KeptChangingCall> {
  const held = new HeldTaskFile(harness, folder);
  let changes = 1;
  /** The next text, failing when the change leaves the file as it is: no file event would come. */
  const next = (text: string): string => {
    const changed = change(text, changes);
    if (changed === text) {
      throw new Error(`change ${changes} should change ${held.uri.fsPath}`);
    }
    return changed;
  };
  let text = next(await held.text());
  await held.saveAndHoldReload(text);
  const at: { changes?: number } = {};
  const pending = call().then(() => {
    at.changes = changes;
  });
  const key = keyOf(folder);
  while (at.changes === undefined && changes < maxChanges) {
    changes++;
    text = next(text);
    // Waits until the read the call waits for has its copy, so this change lands after it.
    await held.saveAndObserve(text);
    const parsesBefore = parsesOf(harness.core, key);
    held.releaseAndHoldNext();
    // Paced by the services under test, not by any reader: once they have parsed the released read, the call has
    // either resolved or begun its next read in the same turn, and that read is held.
    await setupStep(
      `change ${changes}: the call resolves or the services under test load the released read`,
      () => at.changes !== undefined || parsesOf(harness.core, key) > parsesBefore,
    );
  }
  const resolvedWhileChanging = at.changes !== undefined || (await Promise.race([pending.then(() => true), sleep(hangMs).then(() => false)]));
  held.release();
  await pending;
  return { resolvedWhileChanging, changesBeforeResolve: at.changes ?? changes };
}

/** Replaces `showInformationMessage`, recording the text of every message. */
export class InfoMessageStub {
  /** Text of every information message shown. */
  readonly messages: string[] = [];

  constructor(stubs: Stubs) {
    stubs.replace(vscode.window, 'showInformationMessage', (message: string, ..._rest: unknown[]) => {
      this.messages.push(message);
      return Promise.resolve(undefined);
    });
  }
}

/** Reverts every unsaved file, so closing the editors afterwards never asks to save. */
export async function revertDirtyDocuments(): Promise<void> {
  for (const document of vscode.workspace.textDocuments) {
    if (document.isDirty && !document.isUntitled) {
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  }
}
