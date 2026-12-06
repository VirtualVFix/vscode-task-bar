// Shared helpers for the end-to-end tests: the real activated extension, waiting for its view, and guards that put
// settings, stored state, editors and tasks back after each test. The `e2e-single` tests import this file too.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { CONFIG_SECTION, COMMANDS, EXTENSION_ID, STATE_KEYS, TASKS_VIEW_ID } from '../../../src/constants';
import type { TaskBarExtensionApi, TaskBarServices } from '../../../src/contracts';
import type { TaskItem, TaskView } from '../../../src/model';
import type { TaskBarUi } from '../../../src/ui';
import type { TaskPickItem } from '../../../src/ui/quickPick';
import type { TasksViewHandle } from '../../../src/ui/tasksView';

/** How long a test waits for a rebuild after a setting, pin or editor change. The rebuild itself is debounced 150 ms. */
export const VIEW_TIMEOUT_MS = 5000;

/** How long a test waits for a task to start, and for `long` or `watch` (4 s each) to end. */
export const TASK_TIMEOUT_MS = 10000;

/** The test hooks of the activated extension, present only in test mode. */
export type TestHooks = NonNullable<TaskBarExtensionApi['test']>;

/** The api `activate` returns in test mode, with its test hooks present. */
export type TestModeApi = TaskBarExtensionApi & { readonly test: TestHooks };

/** The activated extension: its services, its real `workspaceState` and its real UI. */
export interface ActiveExtension {
  readonly services: TaskBarServices;
  readonly memento: vscode.Memento;
  readonly ui: TaskBarUi;
}

/** Resolves after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls `probe` every 25 ms until it returns a truthy value, which it resolves with. */
export async function waitFor<T>(probe: () => T | undefined | null | false, message: string, timeoutMs = VIEW_TIMEOUT_MS): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) {
      return value;
    }
    if (Date.now() >= deadline) {
      assert.fail(`timed out after ${timeoutMs} ms: ${message}`);
    }
    await sleep(25);
  }
}

/** The api `activate` returned. Fails when the test hooks are missing, so every e2e test sees the real objects. */
export async function activeApi(): Promise<TestModeApi> {
  const extension = vscode.extensions.getExtension<TaskBarExtensionApi>(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} should be installed`);
  const api = await extension.activate();
  const hooks = api.test;
  assert.ok(hooks, 'activate should return the test hooks under @vscode/test-cli');
  return { ...api, test: hooks };
}

/** The activated extension after its first view is built. */
export async function activeExtension(): Promise<ActiveExtension> {
  const api = await activeApi();
  await api.services.ready;
  return { services: api.services, memento: api.test.workspaceState, ui: api.test.ui };
}

/**
 * Waits until the extension's view passes `predicate` and resolves with it. Checks the current view first, then each
 * new one: the UI renders on the same `onDidChangeView` event, so the status bar matches once this resolves.
 */
export async function waitForView(
  services: TaskBarServices,
  predicate: (view: TaskView) => boolean,
  message: string,
  timeoutMs = VIEW_TIMEOUT_MS,
): Promise<TaskView> {
  return waitFor(() => (predicate(services.view) ? services.view : undefined), message, timeoutMs);
}

/** Every task item of the view in list order, across all groups. */
export function viewItems(view: TaskView): TaskItem[] {
  return view.groups.flatMap((group) => [...group.pinned, ...group.unpinned]);
}

/** The item with `id` in the task list, if it shows. */
export function viewItem(view: TaskView, id: string): TaskItem | undefined {
  return viewItems(view).find((item) => item.entry.id === id);
}

/** Ids of the view's buttons, in status bar order. */
export function viewButtonIds(view: TaskView): string[] {
  return view.buttons.map((item) => item.entry.id);
}

/** Ids of the extension's real status bar buttons, in status bar order. */
export function uiButtonIds(ui: TaskBarUi): string[] {
  return ui.statusBar.buttons.map((button) => button.taskId);
}

/** The real status bar item of the task with `id`, if it has a button. */
export function uiButton(ui: TaskBarUi, id: string): vscode.StatusBarItem | undefined {
  return ui.statusBar.buttons.find((button) => button.taskId === id)?.item;
}

/** The workspace folder named `name`. Fails the test when the fixture doesn't have it. */
export function folderNamed(name: string): vscode.WorkspaceFolder {
  const folder = (vscode.workspace.workspaceFolders ?? []).find((f) => f.name === name);
  assert.ok(folder, `the fixture should have a workspace folder named ${name}`);
  return folder;
}

/** Folder key of a workspace folder, as the services build it. */
export function keyOf(folder: vscode.WorkspaceFolder): string {
  return folder.uri.toString();
}

/** The `.vscode/tasks.json` URI of a folder. */
export function tasksJsonUri(folder: vscode.WorkspaceFolder): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, '.vscode', 'tasks.json');
}

/** Reads a file the way VS Code sees it now, as UTF-8 text. */
export async function readFileText(uri: vscode.Uri): Promise<string> {
  return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

/** The 0-based line and character of the first line of `text` that `matches`. Fails when no line matches. */
export function findLine(text: string, matches: (line: string) => boolean, startOf: string): vscode.Position {
  const lines = text.split('\n');
  const line = lines.findIndex(matches);
  assert.ok(line >= 0, `the file should have a line for ${startOf}`);
  const character = (lines[line] ?? '').indexOf(startOf);
  assert.ok(character >= 0, `the line should contain ${startOf}`);
  return new vscode.Position(line, character);
}

/** Opens a fixture file of a folder in an editor and waits until it is the active editor. */
export async function openFixtureFile(folder: string, ...segments: string[]): Promise<vscode.TextEditor> {
  const uri = vscode.Uri.joinPath(folderNamed(folder).uri, ...segments);
  const editor = await vscode.window.showTextDocument(uri);
  await waitFor(
    () => vscode.window.activeTextEditor?.document.uri.toString() === uri.toString(),
    `${folder}/${segments.join('/')} should be the active editor`,
  );
  return editor;
}

/** The active editor, once its file is `uri`. */
export async function activeEditorOn(uri: vscode.Uri): Promise<vscode.TextEditor> {
  return waitFor(() => {
    const editor = vscode.window.activeTextEditor;
    return editor && editor.document.uri.fsPath === uri.fsPath ? editor : undefined;
  }, `the active editor should show ${uri.fsPath}`);
}

/** The cursor of the active editor, once that editor shows `uri` and its cursor sits on `line`. */
export async function cursorOnLine(uri: vscode.Uri, line: number, message: string): Promise<vscode.Position> {
  const editor = await activeEditorOn(uri);
  await waitFor(() => editor.selection.active.line === line, message);
  return editor.selection.active;
}

/** Opens the extension's own task list with `taskBar.showTasks` and resolves with its QuickPick. */
export async function openTaskList(ui: TaskBarUi): Promise<vscode.QuickPick<TaskPickItem>> {
  await vscode.commands.executeCommand(COMMANDS.showTasks);
  return waitFor(() => ui.list.quickPick, 'taskBar.showTasks should open the task list');
}

/** The task rows of a QuickPick, without separators and the "Run Task..." row. */
export function taskRows(quickPick: vscode.QuickPick<TaskPickItem>): Extract<TaskPickItem, { type: 'task' }>[] {
  return quickPick.items.flatMap((item) => (item.type === 'task' ? [item] : []));
}

/** A task watched by name: resolves when it starts and when it ends. */
export interface TaskWatch {
  readonly started: Promise<vscode.TaskExecution>;
  readonly ended: Promise<void>;
  dispose(): void;
}

/**
 * Watches for the next start and end of a task named `name`. Call it before starting the task: a short `echo` task can
 * end before a listener added afterwards would see it. Each promise rejects after `timeoutMs`.
 */
export function watchTask(name: string, timeoutMs = TASK_TIMEOUT_MS): TaskWatch {
  const disposables: vscode.Disposable[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  const timed = <T>(what: string, subscribe: (resolve: (value: T) => void) => vscode.Disposable): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      timers.push(setTimeout(() => reject(new Error(`task "${name}" did not ${what} within ${timeoutMs} ms`)), timeoutMs));
      disposables.push(subscribe(resolve));
    });
  const started = timed<vscode.TaskExecution>('start', (resolve) =>
    vscode.tasks.onDidStartTask((event) => {
      if (event.execution.task.name === name) {
        resolve(event.execution);
      }
    }),
  );
  const ended = timed<void>('end', (resolve) =>
    vscode.tasks.onDidEndTask((event) => {
      if (event.execution.task.name === name) {
        resolve();
      }
    }),
  );
  // A test that fails before awaiting both must not leave an unhandled rejection behind.
  started.catch(() => undefined);
  ended.catch(() => undefined);
  return {
    started,
    ended,
    dispose: () => {
      timers.forEach((timer) => clearTimeout(timer));
      disposables.forEach((disposable) => disposable.dispose());
    },
  };
}

/** How long `waitForTasksToEnd` waits for terminated tasks to report their end. */
const TERMINATE_TIMEOUT_MS = 3000;

/** Waits until no task runs, or `deadline` passes. */
async function noTaskRunsBy(deadline: number): Promise<void> {
  while (vscode.tasks.taskExecutions.length > 0 && Date.now() < deadline) {
    await sleep(50);
  }
}

/**
 * Waits for every running task to end on its own, then terminates what is left and waits for those ends too, so the
 * next test never starts with a running task. Fails when a terminated task still runs after the timeout.
 */
export async function waitForTasksToEnd(timeoutMs = TASK_TIMEOUT_MS): Promise<void> {
  await noTaskRunsBy(Date.now() + timeoutMs);
  const leftovers = [...vscode.tasks.taskExecutions];
  if (leftovers.length === 0) {
    return;
  }
  leftovers.forEach((execution) => execution.terminate());
  await noTaskRunsBy(Date.now() + TERMINATE_TIMEOUT_MS);
  const names = vscode.tasks.taskExecutions.map((execution) => execution.task.name);
  assert.deepEqual(names, [], 'terminated tasks should end');
}

/** Changes `taskBar.*` settings for one test and puts the values from before the test back. */
export class SettingsGuard {
  private readonly originals = new Map<string, () => Thenable<void>>();

  /** Sets `taskBar.<key>` at `target`. For `WorkspaceFolder`, pass the folder: `customOrder` is resource-scoped. */
  async set(key: string, value: unknown, target: vscode.ConfigurationTarget, folder?: vscode.WorkspaceFolder): Promise<void> {
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION, folder?.uri);
    const slot = `${key}|${target}|${folder?.uri.toString() ?? ''}`;
    if (!this.originals.has(slot)) {
      const original = valueAt(config.inspect(key), target);
      this.originals.set(slot, () => vscode.workspace.getConfiguration(CONFIG_SECTION, folder?.uri).update(key, original, target));
    }
    await config.update(key, value, target);
  }

  /** Puts every changed setting back, last change first. Returns true when something was restored. */
  async restoreAll(): Promise<boolean> {
    const restores = [...this.originals.values()].reverse();
    this.originals.clear();
    for (const restore of restores) {
      await restore();
    }
    return restores.length > 0;
  }
}

/** The value an `inspect` result holds at `target` itself, ignoring the other targets and the default. */
function valueAt(inspected: ReturnType<vscode.WorkspaceConfiguration['inspect']>, target: vscode.ConfigurationTarget): unknown {
  switch (target) {
    case vscode.ConfigurationTarget.WorkspaceFolder:
      return inspected?.workspaceFolderValue;
    case vscode.ConfigurationTarget.Workspace:
      return inspected?.workspaceValue;
    default:
      return inspected?.globalValue;
  }
}

/** Snapshots the stored pins and run history and writes them back afterwards. */
export class MementoGuard {
  private readonly pins: unknown;
  private readonly history: unknown;

  constructor(private readonly memento: vscode.Memento) {
    this.pins = memento.get<unknown>(STATE_KEYS.pins);
    this.history = memento.get<unknown>(STATE_KEYS.history);
  }

  /** Writes the snapshot back. `undefined` removes a key that wasn't there before. */
  async restore(): Promise<void> {
    await this.memento.update(STATE_KEYS.pins, this.pins);
    await this.memento.update(STATE_KEYS.history, this.history);
  }
}

/** Replaces properties for one test and puts the originals back. */
export class Stubs {
  private readonly restores: (() => void)[] = [];

  /** Sets `target[key]` to `value` until `restoreAll`. */
  replace<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void {
    const original = target[key];
    target[key] = value;
    this.restores.push(() => {
      target[key] = original;
    });
  }

  /** Puts every replaced property back, last one first. */
  restoreAll(): void {
    while (this.restores.length > 0) {
      this.restores.pop()?.();
    }
  }
}

/** What one e2e test works with. Fresh guards for every test, the extension itself is shared. */
export interface E2eContext {
  readonly extension: ActiveExtension;
  readonly settings: SettingsGuard;
  readonly stubs: Stubs;
}

/**
 * Registers `beforeEach` and `afterEach` hooks in the calling `describe` and returns a getter for the current test's
 * context. Before each test: editors closed and a refresh. After each test: quick input and editors closed, tasks
 * ended, stubs, settings, pins and history put back, then a full refresh, so no test sees state from another one,
 * in this file or any other.
 */
export function useE2e(): () => E2eContext {
  let current: (E2eContext & { readonly memento: MementoGuard }) | undefined;

  beforeEach(async () => {
    const extension = await activeExtension();
    current = { extension, settings: new SettingsGuard(), stubs: new Stubs(), memento: new MementoGuard(extension.memento) };
    // Tests from other folders may leave editors open, and the active editor changes the current folder and `filePattern`.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // Starts every test from a view built on the current files, settings and stored state, with no editor open.
    await extension.services.refresh();
  });

  afterEach(async () => {
    const context = current;
    current = undefined;
    if (!context) {
      return;
    }
    // Closes whatever quick input is open, ours or VS Code's.
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    context.extension.ui.list.hide();
    // A task that won't end fails the hook, but only after everything else is put back.
    const taskError = await waitForTasksToEnd().then(
      () => undefined,
      (error: unknown) => error,
    );
    context.stubs.restoreAll();
    const settingsChanged = await context.settings.restoreAll();
    await context.memento.restore();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    if (settingsChanged) {
      // Let the configuration events of the restore arrive before the refresh reads the settings.
      await sleep(300);
    }
    await context.extension.services.refresh();
    if (taskError !== undefined) {
      throw taskError;
    }
  });

  return () => {
    assert.ok(current, 'the e2e context exists only inside a test');
    return current;
  };
}

/** The Tasks view of the real UI. Fails the test when the UI has none. */
export function tasksViewOf(ui: TaskBarUi): TasksViewHandle {
  const handle = ui.tasksView;
  assert.ok(handle, 'the real UI should expose its Tasks view as ui.tasksView');
  return handle;
}

/** The child ids of `parent` in the Tasks view, the root rows for undefined. */
export async function treeChildren(handle: TasksViewHandle, parent?: string): Promise<string[]> {
  return (await handle.provider.getChildren(parent)) ?? [];
}

/** The tree item of the row `id` in the Tasks view. */
export async function treeItemOf(handle: TasksViewHandle, id: string): Promise<vscode.TreeItem> {
  return handle.provider.getTreeItem(id);
}

/** The text of a tree item label, whichever form it takes. */
export function treeLabel(item: vscode.TreeItem): string | undefined {
  const label = item.label;
  return typeof label === 'string' ? label : label?.label;
}

/** The labels of the rows `ids` in the Tasks view, in order. */
export async function treeLabels(handle: TasksViewHandle, ids: readonly string[]): Promise<(string | undefined)[]> {
  return Promise.all(ids.map(async (id) => treeLabel(await treeItemOf(handle, id))));
}

/** Runs the Tasks view's focus command. A failure is ignored: the command exists only while the view is enabled. */
export async function focusTasksView(): Promise<void> {
  await vscode.commands.executeCommand(`${TASKS_VIEW_ID}.focus`).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Opens the Tasks view with its focus command and waits until VS Code shows it. Retries the command, since VS Code
 * adds the view a moment after `taskBar.view.enabled` turns on.
 */
export async function openTasksView(handle: TasksViewHandle, timeoutMs = VIEW_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!handle.treeView.visible) {
    if (Date.now() >= deadline) {
      assert.fail(`timed out after ${timeoutMs} ms: the Tasks view should become visible`);
    }
    await focusTasksView();
    await sleep(100);
  }
}

/** The label `platform` shows on this OS: its `osx`, `windows` or `linux` block. */
export function platformLabel(): string {
  switch (process.platform) {
    case 'darwin':
      return 'mac label';
    case 'win32':
      return 'windows label';
    default:
      return 'linux label';
  }
}
