import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { TaskBarServices } from '../../../src/contracts';
import { taskId, type TaskEntry } from '../../../src/model';
import { alpha, beta, CHANGE_TIMEOUT_MS, fakeTask, Harness, keyOf, ReadFileStub, readText, sleep, tasksJsonUri, waitFor } from './helpers';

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

  describe('TB-03: a task file change observed before the click', () => {
    /** Makes every fetchTasks call return `tasks` at once. */
    function stubFetch(tasks: readonly vscode.Task[]): void {
      harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
        fetches++;
        return Promise.resolve([...tasks]);
      });
    }

    /**
     * Holds reads of alpha's tasks.json, writes `edit(current text)` to it and resolves once the reload the change
     * starts is held at its read. The watcher has fired by then, so the services have observed the change.
     */
    async function holdReloadOfAlpha(edit: (text: string) => string): Promise<{ release: () => void }> {
      const uri = tasksJsonUri(alpha());
      const original = await readText(uri.fsPath);
      const edited = edit(original);
      assert.notEqual(edited, original, 'the edit should change alpha tasks.json');
      const reads = new ReadFileStub(harness.stubs);
      reads.hold(uri);
      await harness.files.write(uri.fsPath, edited);
      await waitFor(() => reads.readsOf(uri) > 0, CHANGE_TIMEOUT_MS, 'the change should start a held reload of alpha tasks.json');
      // Every watcher gets the same event; this margin lets ours mark the file and start its own held read too.
      await sleep(300);
      return { release: () => reads.release(uri) };
    }

    /** Clicks `entry` while the reload is held, lets the reload go on a moment later and waits for the run. */
    async function clickDuringHeldReload(services: TaskBarServices, entry: TaskEntry, reload: { release: () => void }): Promise<void> {
      const run = services.run(entry);
      await sleep(100);
      reload.release();
      await run;
    }

    const hideBuild = (text: string) => text.replace('"label": "build",', '"label": "build", "hide": true,');
    const renameBuild = (text: string) => text.replace('"label": "build",', '"label": "build renamed",');
    const makeBuildAProcess = (text: string) => text.replace(/("label": "build",\s*"type": )"shell"/, '$1"process"');

    it('TB-03: a hidden entry observed before the click is not run', async () => {
      stubFetch([fakeTask('build', 'Workspace', alpha())]);
      const { services, entry } = await loaded();
      const reload = await holdReloadOfAlpha(hideBuild);
      await clickDuringHeldReload(services, entry, reload);
      assert.deepEqual(executed, [], 'a task hidden in its task file before the click should not run');
    });

    it('TB-03: tells the user why a task hidden before the click did not run', async () => {
      stubFetch([fakeTask('build', 'Workspace', alpha())]);
      const { services, entry } = await loaded();
      const reload = await holdReloadOfAlpha(hideBuild);
      await clickDuringHeldReload(services, entry, reload);
      const messages = harness.window.warningMessages;
      assert.ok(
        messages.some((message) => message.includes('build')),
        `a message should name the task that did not run: ${JSON.stringify(messages)}`,
      );
    });

    it('TB-03: an entry removed from its task file before the click is not run', async () => {
      stubFetch([fakeTask('build', 'Workspace', alpha())]);
      const { services, entry } = await loaded();
      const reload = await holdReloadOfAlpha(renameBuild);
      await clickDuringHeldReload(services, entry, reload);
      assert.deepEqual(executed, [], 'a task gone from its task file before the click should not run');
    });

    it('TB-03: an edit observed before the click runs the current definition', async () => {
      const shellBuild = fakeTask('build', 'Workspace', alpha());
      const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
      stubFetch([shellBuild, processBuild]);
      const { services, entry } = await loaded();
      assert.equal(entry.type, 'shell', 'the clicked row should still have the old type');
      const reload = await holdReloadOfAlpha(makeBuildAProcess);
      await clickDuringHeldReload(services, entry, reload);
      assert.deepEqual(executed, [processBuild], 'the run should use the task as the file defines it now');
    });

    it('TB-03: a task of a folder the change does not touch runs without waiting for the reload', async () => {
      const lint = fakeTask('lint', 'Workspace', beta());
      stubFetch([fakeTask('build', 'Workspace', alpha()), lint]);
      const { services } = await loaded();
      const lintEntry = harness.core.entry(taskId(keyOf(beta()), 'lint'));
      assert.ok(lintEntry, 'the view input should have beta lint');
      const reload = await holdReloadOfAlpha((text) => `${text}\n`);
      try {
        const outcome = await Promise.race([
          services.run(lintEntry).then(() => 'ran' as const),
          sleep(2000).then(() => 'still waiting' as const),
        ]);
        assert.equal(outcome, 'ran', 'beta lint should run while the alpha reload is still held');
        assert.deepEqual(executed, [lint]);
      } finally {
        reload.release();
      }
    });

    // The tests above click while the reload is already reading. These click earlier: the watcher has fired and
    // the services have marked the file, but the reload is only scheduled behind the debounce. Nothing is reading,
    // so only the marked change itself tells the run to load the file first.
    describe('TB-03: a click inside the debounce window', () => {
      /** When the click came, measured against reads of alpha's tasks.json. */
      interface DebounceClick {
        /** Reads of alpha's tasks.json before the file was written. */
        readonly readsBefore: number;
        /** Reads of alpha's tasks.json when `run` was called. */
        readonly readsAtClick: number;
      }

      /**
       * Writes `edit(current text)` to alpha's tasks.json and calls `services.run(entry)` as soon as a watcher of our
       * own sees the change, before the debounce lets the reload start. Resolves once the run is done.
       */
      async function clickInsideDebounceWindow(services: TaskBarServices, entry: TaskEntry, edit: (text: string) => string): Promise<DebounceClick> {
        const uri = tasksJsonUri(alpha());
        const original = await readText(uri.fsPath);
        const edited = edit(original);
        assert.notEqual(edited, original, 'the edit should change alpha tasks.json');
        const reads = new ReadFileStub(harness.stubs);
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(alpha(), '.vscode/tasks.json'));
        const clicked: { run?: Promise<void>; readsAtClick?: number } = {};
        const onEvent = (): void => {
          if (clicked.run !== undefined) {
            return;
          }
          // The services' watcher gets the same event in the same dispatch. A microtask runs after every listener of
          // it, so the services have marked the file by then, and long before the debounce timer can fire.
          clicked.run = Promise.resolve().then(() => {
            clicked.readsAtClick = reads.readsOf(uri);
            return services.run(entry);
          });
        };
        const listeners = [watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent)];
        harness.stubs.onRestore(() => {
          for (const disposable of [...listeners, watcher]) {
            disposable.dispose();
          }
        });
        const readsBefore = reads.readsOf(uri);
        await harness.files.write(uri.fsPath, edited);
        await waitFor(() => clicked.run !== undefined, CHANGE_TIMEOUT_MS, 'a watcher should see the change of alpha tasks.json');
        await clicked.run;
        return { readsBefore, readsAtClick: clicked.readsAtClick ?? -1 };
      }

      /** Fails unless the click came before the reload began to read the file. */
      function assertInsideDebounceWindow(click: DebounceClick): void {
        assert.equal(click.readsAtClick, click.readsBefore, 'the click should come before the reload reads alpha tasks.json');
      }

      it('TB-03: a task hidden in its task file is not run when the click comes before the reload starts', async () => {
        stubFetch([fakeTask('build', 'Workspace', alpha())]);
        const { services, entry } = await loaded();
        const click = await clickInsideDebounceWindow(services, entry, hideBuild);
        assertInsideDebounceWindow(click);
        assert.deepEqual(executed, [], 'a task hidden in its task file before the click should not run');
      });

      it('TB-03: a task removed from its task file is not run when the click comes before the reload starts', async () => {
        stubFetch([fakeTask('build', 'Workspace', alpha())]);
        const { services, entry } = await loaded();
        const click = await clickInsideDebounceWindow(services, entry, renameBuild);
        assertInsideDebounceWindow(click);
        assert.deepEqual(executed, [], 'a task gone from its task file before the click should not run');
      });

      it('TB-03: an edit runs the current definition when the click comes before the reload starts', async () => {
        const shellBuild = fakeTask('build', 'Workspace', alpha());
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        stubFetch([shellBuild, processBuild]);
        const { services, entry } = await loaded();
        assert.equal(entry.type, 'shell', 'the clicked row should still have the old type');
        const click = await clickInsideDebounceWindow(services, entry, makeBuildAProcess);
        assertInsideDebounceWindow(click);
        assert.deepEqual(executed, [processBuild], 'the run should use the task as the file defines it now');
      });
    });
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
