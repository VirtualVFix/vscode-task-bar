import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { taskId, WORKSPACE_FOLDER_KEY, type TaskEntry } from '../../../src/model';
import { alpha, beta, CHANGE_TIMEOUT_MS, fakeTask, Harness, keyOf, readText, tasksJsonUri, waitFor } from './helpers';

describe('services: running and matching tasks', () => {
  let harness: Harness;
  let executed: vscode.Task[];
  let fetches: number;

  /** Makes fetchTasks return `tasks` and counts the calls. */
  function stubFetch(tasks: () => readonly vscode.Task[] | Thenable<vscode.Task[]>): void {
    harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
      fetches++;
      return Promise.resolve(tasks()).then((list) => [...list]);
    });
  }

  /** Makes executeTask record the task instead of running it. */
  function stubExecute(): void {
    harness.stubs.replace(vscode.tasks, 'executeTask', (task: vscode.Task) => {
      executed.push(task);
      const execution: vscode.TaskExecution = { task, terminate() {} };
      return Promise.resolve(execution);
    });
  }

  async function loadedEntry(id: string): Promise<{ run: (entry: TaskEntry) => Promise<void>; entry: TaskEntry }> {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(id);
    assert.ok(entry, `the view input should have ${id}`);
    return { run: (e) => services.run(e), entry };
  }

  beforeEach(() => {
    harness = new Harness();
    executed = [];
    fetches = 0;
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const buildId = () => taskId(keyOf(alpha()), 'build');

  it('runs the VS Code task with the same label in the same folder', async () => {
    const own = fakeTask('build', 'Workspace', alpha());
    stubFetch(() => [fakeTask('test', 'Workspace', alpha()), own]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [own]);
  });

  it('falls back to a task from another source when no Workspace task matches', async () => {
    const npm = fakeTask('build', 'npm', alpha());
    stubFetch(() => [npm]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [npm]);
  });

  it('prefers the Workspace source over another source', async () => {
    const npm = fakeTask('build', 'npm', alpha());
    const own = fakeTask('build', 'Workspace', alpha());
    stubFetch(() => [npm, own]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [own]);
  });

  it('runs the first of several fallback candidates', async () => {
    const first = fakeTask('build', 'npm', alpha());
    const second = fakeTask('build', 'gulp', alpha());
    stubFetch(() => [first, second]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [first]);
  });

  it('logs a warning when several fallback candidates match', async () => {
    stubFetch(() => [fakeTask('build', 'npm', alpha()), fakeTask('build', 'gulp', alpha())]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    const lines = harness.window.linesWith('warn', 'build').filter((l) => !l.message.includes('No VS Code task matches "build"'));
    assert.ok(lines.length >= 1, 'a warn line should name the ambiguous build task');
  });

  it('ignores a task with the same label in another folder', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', beta())]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, []);
    assert.equal(harness.window.warningMessages.length, 1, 'the user should be told the task was not found');
  });

  it('ignores a global task with the same label', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', vscode.TaskScope.Global)]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, []);
  });

  it('runs a workspace-scoped task for an entry of the Workspace group', async () => {
    const hello = fakeTask('workspace hello', 'Workspace', vscode.TaskScope.Workspace);
    stubFetch(() => [fakeTask('workspace hello', 'Workspace', alpha()), hello]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
    await run(entry);
    assert.deepEqual(executed, [hello]);
  });

  it('runs the real fixture task through fetchTasks', async () => {
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.equal(executed.length, 1);
    assert.equal(executed[0]?.name, 'build');
    const scope = executed[0]?.scope;
    assert.ok(typeof scope === 'object' && scope.uri.toString() === keyOf(alpha()), 'the task should be alpha build');
  });

  it('fetches tasks once for two runs', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha()), fakeTask('test', 'Workspace', alpha())]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    await run(entry);
    assert.equal(fetches, 1);
  });

  it('fetches again after refresh()', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    stubExecute();
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry);
    await services.run(entry);
    await services.refresh();
    const fresh = harness.core.entry(buildId());
    assert.ok(fresh);
    await services.run(fresh);
    assert.equal(fetches, 2);
  });

  it('fetches again after the folder task file changes', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    stubExecute();
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry);
    await services.run(entry);
    const file = tasksJsonUri(alpha()).fsPath;
    const parses = harness.core.parseCalls.length;
    await harness.files.write(file, `${await readText(file)}\n`);
    await waitFor(
      () => harness.core.parseCalls.slice(parses).some((c) => c.source.folderKey === keyOf(alpha())),
      CHANGE_TIMEOUT_MS,
      'alpha should be re-read after the change',
    );
    await services.run(entry);
    assert.equal(fetches, 2);
  });

  it('fetches once more before giving up on an unmatched task', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(keyOf(alpha()), 'phantom task'));
    await run(entry);
    assert.equal(fetches, 2);
    assert.deepEqual(executed, []);
  });

  it('shows a warning message naming an unmatched task', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(keyOf(alpha()), 'phantom task'));
    await run(entry);
    assert.equal(harness.window.warningMessages.length, 1);
    assert.ok(harness.window.warningMessages[0]?.includes('phantom task'), `message: ${harness.window.warningMessages[0]}`);
  });

  it('logs the warning it shows for an unmatched task', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(keyOf(alpha()), 'phantom task'));
    await run(entry);
    const shown = harness.window.warningMessages[0];
    assert.ok(shown, 'a warning message should be shown');
    assert.ok(harness.window.linesWith('warn', shown).length >= 1, `the log should have "${shown}"`);
  });

  it('logs entries without a VS Code task after any fetch', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(
      executed.map((t) => t.name),
      ['build'],
    );
    assert.equal(harness.window.warningMessages.length, 0, 'build matched, so nothing is shown to the user');
    assert.equal(harness.window.linesWith('warn', 'phantom task').length, 1);
  });

  it('shows a warning message when executeTask fails', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    harness.stubs.replace(vscode.tasks, 'executeTask', (_task: vscode.Task) => Promise.reject(new Error('cannot start')));
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.equal(harness.window.warningMessages.length, 1);
  });

  it('logs an error when executeTask fails', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    harness.stubs.replace(vscode.tasks, 'executeTask', (_task: vscode.Task) => Promise.reject(new Error('cannot start')));
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.ok(harness.window.lines.some((l) => l.level === 'error'), 'the failure should be logged as an error');
  });
});
