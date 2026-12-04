import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { TaskBarServices } from '../../../src/contracts';
import { taskId, type TaskEntry } from '../../../src/model';
import { alpha, beta, CHANGE_TIMEOUT_MS, fakeTask, Harness, keyOf, readText, sleep, tasksJsonUri, waitFor } from './helpers';

describe('services: fetchTasks cache', () => {
  let harness: Harness;
  let executed: vscode.Task[];
  let fetches: number;

  beforeEach(() => {
    harness = new Harness();
    executed = [];
    fetches = 0;
    harness.stubs.replace(vscode.tasks, 'executeTask', (task: vscode.Task) => {
      executed.push(task);
      const execution: vscode.TaskExecution = { task, terminate() {} };
      return Promise.resolve(execution);
    });
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const buildId = () => taskId(keyOf(alpha()), 'build');

  /**
   * Makes the first fetchTasks call wait until the test resolves it. Later calls return `later` at once.
   * Returns the resolver of the first call once it has been made.
   */
  function stubDeferredFetch(later: readonly vscode.Task[]): () => Promise<(tasks: vscode.Task[]) => void> {
    let resolveFirst: ((tasks: vscode.Task[]) => void) | undefined;
    harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
      fetches++;
      if (fetches === 1) {
        return new Promise<vscode.Task[]>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve([...later]);
    });
    return () => waitFor(() => resolveFirst, 2000, 'run() should call fetchTasks');
  }

  async function loaded(): Promise<{ services: TaskBarServices; entry: TaskEntry }> {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry, 'the view input should have alpha build');
    return { services, entry };
  }

  it('does not cache a fetch that was pending when refresh() dropped the cache', async () => {
    const stale = fakeTask('build', 'Workspace', alpha());
    const fresh = fakeTask('build', 'Workspace', alpha());
    const firstFetch = stubDeferredFetch([fresh]);
    const { services, entry } = await loaded();
    const firstRun = services.run(entry);
    const resolveFirst = await firstFetch();
    await services.refresh();
    resolveFirst([stale]);
    await firstRun;
    await services.run(entry);
    assert.equal(fetches, 2, 'the second run should fetch again');
    assert.equal(executed[1], fresh, 'the second run should use the fresh fetch');
  });

  it('does not cache a fetch that was pending when the folder task file changed', async () => {
    const stale = fakeTask('build', 'Workspace', alpha());
    const fresh = fakeTask('build', 'Workspace', alpha());
    const firstFetch = stubDeferredFetch([fresh]);
    const { services, entry } = await loaded();
    const firstRun = services.run(entry);
    const resolveFirst = await firstFetch();
    const file = tasksJsonUri(alpha()).fsPath;
    const parses = harness.core.parseCalls.length;
    await harness.files.write(file, `${await readText(file)}\n`);
    await waitFor(
      () => harness.core.parseCalls.slice(parses).some((c) => c.source.folderKey === keyOf(alpha())),
      CHANGE_TIMEOUT_MS,
      'alpha should be re-read after the change',
    );
    resolveFirst([stale]);
    await firstRun;
    await services.run(entry);
    assert.equal(fetches, 2, 'the second run should fetch again');
    assert.equal(executed[1], fresh, 'the second run should use the fresh fetch');
  });

  /** Rewrites alpha's tasks.json unchanged and waits until the services read it again. */
  async function touchAlphaTasksJson(): Promise<void> {
    const file = tasksJsonUri(alpha()).fsPath;
    const parses = harness.core.parseCalls.length;
    await harness.files.write(file, `${await readText(file)}\n`);
    await waitFor(
      () => harness.core.parseCalls.slice(parses).some((c) => c.source.folderKey === keyOf(alpha())),
      CHANGE_TIMEOUT_MS,
      'alpha should be re-read after the change',
    );
  }

  it('TB-03 runs the fresh task in the run whose fetch was pending when the task file changed', async () => {
    const stale = fakeTask('build', 'Workspace', alpha());
    const fresh = fakeTask('build', 'Workspace', alpha());
    const firstFetch = stubDeferredFetch([fresh]);
    const { services, entry } = await loaded();
    const firstRun = services.run(entry);
    const resolveFirst = await firstFetch();
    await touchAlphaTasksJson();
    resolveFirst([stale]);
    await firstRun;
    assert.equal(fetches, 2, 'the pending run should fetch once more');
    assert.deepEqual(executed, [fresh], 'the pending run should run the task of the new fetch, never the stale one');
  });

  it('TB-03 runs the fresh task in the run whose fetch was pending during refresh()', async () => {
    const stale = fakeTask('build', 'Workspace', alpha());
    const fresh = fakeTask('build', 'Workspace', alpha());
    const firstFetch = stubDeferredFetch([fresh]);
    const { services, entry } = await loaded();
    const firstRun = services.run(entry);
    const resolveFirst = await firstFetch();
    await services.refresh();
    resolveFirst([stale]);
    await firstRun;
    assert.deepEqual(executed, [fresh], 'the pending run should run the task of the new fetch, never the stale one');
  });

  it('TB-03 runs a beta task from the pending fetch while alpha changed', async () => {
    const lint = fakeTask('lint', 'Workspace', beta());
    const firstFetch = stubDeferredFetch([fakeTask('build', 'Workspace', alpha()), fakeTask('lint', 'Workspace', beta())]);
    const { services } = await loaded();
    const lintEntry = harness.core.entry(taskId(keyOf(beta()), 'lint'));
    assert.ok(lintEntry, 'the view input should have beta lint');
    const lintRun = services.run(lintEntry);
    const resolveFirst = await firstFetch();
    await touchAlphaTasksJson();
    resolveFirst([fakeTask('build', 'Workspace', alpha()), lint]);
    await lintRun;
    assert.deepEqual(executed, [lint]);
  });

  it('shares one fetchTasks call between two runs on a cold cache', async () => {
    const build = fakeTask('build', 'Workspace', alpha());
    harness.stubs.replace(vscode.tasks, 'fetchTasks', async (_filter?: vscode.TaskFilter) => {
      fetches++;
      await sleep(50);
      return [build];
    });
    const { services, entry } = await loaded();
    await Promise.all([services.run(entry), services.run(entry)]);
    assert.equal(fetches, 1);
    assert.deepEqual(executed, [build, build]);
  });

  it('tells the user the tasks could not be fetched when fetchTasks fails', async () => {
    harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
      fetches++;
      return Promise.reject(new Error('task system unavailable'));
    });
    const { services, entry } = await loaded();
    await services.run(entry);
    assert.equal(harness.window.warningMessages.length, 1);
    const message = harness.window.warningMessages[0] ?? '';
    assert.ok(message.includes('build'), `the message should name the task: ${message}`);
    assert.ok(message.toLowerCase().includes('could not get the vs code tasks'), `the message should say the fetch failed: ${message}`);
    assert.ok(!message.includes('no task with this name'), `the message should not blame the task name: ${message}`);
  });

  it('does not retry fetchTasks after it fails', async () => {
    harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
      fetches++;
      return Promise.reject(new Error('task system unavailable'));
    });
    const { services, entry } = await loaded();
    await services.run(entry);
    assert.equal(fetches, 1);
    assert.deepEqual(executed, []);
  });
});
