import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as vscode from 'vscode';
import type { TaskBarServices } from '../../../src/contracts';
import { taskId, type TaskEntry } from '../../../src/model';
import {
  alpha,
  beta,
  callWhileTaskFileKeepsChanging,
  CHANGE_TIMEOUT_MS,
  fakeTask,
  Harness,
  HeldTaskFile,
  InfoMessageStub,
  keyOf,
  ReadFileStub,
  readText,
  setupStep,
  sleep,
  tasksJsonUri,
  waitFor,
  withNoteAppended,
  withTaskHidden,
} from './helpers';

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
    describe('TB-03: a click inside the debounce window', function () {
      // Room for the retries of the click on a slow runner.
      this.timeout(60000);

      /** How many saves of the edit are tried before the debounce window counts as not reached. */
      const CLICK_ATTEMPTS = 4;

      /**
       * Writes `edit(current text)` to alpha's tasks.json and calls `services.run(entry)` as soon as a watcher of our
       * own sees the change, before the debounce lets the reload start. Resolves once the run is done. The window is
       * short (the reload debounce), and a slow runner can deliver the event late, or a watcher of ours can miss the
       * first one: when a read began before the click, it puts the file back, waits for the services to load it and
       * tries again, up to CLICK_ATTEMPTS times, then fails with "setup not reached".
       */
      async function clickInsideDebounceWindow(services: TaskBarServices, entry: TaskEntry, edit: (text: string) => string): Promise<void> {
        const uri = tasksJsonUri(alpha());
        const key = keyOf(alpha());
        const original = await readText(uri.fsPath);
        const edited = edit(original);
        assert.notEqual(edited, original, 'the edit should change alpha tasks.json');
        const reads = new ReadFileStub(harness.stubs);
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(alpha(), '.vscode/tasks.json'));
        // The attempt in progress: set while its save of the edit waits for a click.
        let attempt: { run?: Promise<void>; readsAtClick?: number } | undefined;
        const onEvent = (): void => {
          const current = attempt;
          // A late event of an earlier save must not click: only the edited file on disk counts.
          if (!current || current.run !== undefined || readFileSync(uri.fsPath, 'utf8') !== edited) {
            return;
          }
          // The services' watcher gets the same event in the same dispatch. A microtask runs after every listener of
          // it, so the services have marked the file by then, and long before the debounce timer can fire.
          current.run = Promise.resolve().then(() => {
            current.readsAtClick = reads.readsOf(uri);
            return services.run(entry);
          });
        };
        const listeners = [watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent)];
        harness.stubs.onRestore(() => {
          for (const disposable of [...listeners, watcher]) {
            disposable.dispose();
          }
        });
        for (let n = 1; ; n++) {
          const current: { run?: Promise<void>; readsAtClick?: number } = {};
          const readsBefore = reads.readsOf(uri);
          attempt = current;
          await harness.files.write(uri.fsPath, edited);
          await setupStep(`click attempt ${n}: a watcher sees the saved edit`, () => current.run !== undefined);
          await current.run;
          attempt = undefined;
          if (current.readsAtClick === readsBefore) {
            return;
          }
          if (n >= CLICK_ATTEMPTS) {
            throw new Error(`setup not reached: a click before the reload reads alpha tasks.json, in ${n} attempts`);
          }
          // Back to the state the test started from: the file as it was, loaded, and nothing run or shown.
          const parsesBefore = harness.core.parseCalls.length;
          await harness.files.write(uri.fsPath, original);
          await setupStep(`click attempt ${n}: the services load the file put back`, () =>
            harness.core.parseCalls.slice(parsesBefore).some((call) => call.source.folderKey === key && call.text === original),
          );
          executed.length = 0;
          harness.window.warningMessages.length = 0;
        }
      }

      it('TB-03: a task hidden in its task file is not run when the click comes before the reload starts', async () => {
        stubFetch([fakeTask('build', 'Workspace', alpha())]);
        const { services, entry } = await loaded();
        await clickInsideDebounceWindow(services, entry, hideBuild);
        assert.deepEqual(executed, [], 'a task hidden in its task file before the click should not run');
      });

      it('TB-03: a task removed from its task file is not run when the click comes before the reload starts', async () => {
        stubFetch([fakeTask('build', 'Workspace', alpha())]);
        const { services, entry } = await loaded();
        await clickInsideDebounceWindow(services, entry, renameBuild);
        assert.deepEqual(executed, [], 'a task gone from its task file before the click should not run');
      });

      it('TB-03: an edit runs the current definition when the click comes before the reload starts', async () => {
        const shellBuild = fakeTask('build', 'Workspace', alpha());
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        stubFetch([shellBuild, processBuild]);
        const { services, entry } = await loaded();
        assert.equal(entry.type, 'shell', 'the clicked row should still have the old type');
        await clickInsideDebounceWindow(services, entry, makeBuildAProcess);
        assert.deepEqual(executed, [processBuild], 'the run should use the task as the file defines it now');
      });
    });

    // A first change is held at its read when the click comes. A second change is saved and observed while that read
    // is still held, so the read the run waits for has the first change only. The run must use the second.
    describe('TB-03: a second change saved while the reload of the first is held', function () {
      // Room for several setup steps on a slow runner, so a missed step reports itself instead of timing out.
      this.timeout(60000);

      /**
       * Saves `first(text)` to alpha's tasks.json and holds its reload, clicks `entry`, saves `second(first text)`
       * while the reload is still held, then lets the reads go on and waits for the run.
       */
      async function clickBetweenTwoChanges(
        services: TaskBarServices,
        entry: TaskEntry,
        first: (text: string) => string,
        second: (text: string) => string,
      ): Promise<void> {
        const held = new HeldTaskFile(harness, alpha());
        const original = await held.text();
        const firstText = first(original);
        assert.notEqual(firstText, original, 'the first change should change alpha tasks.json');
        const secondText = second(firstText);
        assert.notEqual(secondText, firstText, 'the second change should change alpha tasks.json again');
        await held.saveAndHoldReload(firstText);
        // The services have observed the first change, so the run waits for its held read from this call on.
        const run = services.run(entry);
        await held.saveAndObserve(secondText);
        held.release();
        await run;
      }

      const makeBuildAShell = (text: string) => text.replace(/("label": "build",\s*"type": )"process"/, '$1"shell"');

      it('TB-03: a task hidden by a second change saved during the held reload of the first is not run', async () => {
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        stubFetch([fakeTask('build', 'Workspace', alpha()), processBuild]);
        const { services, entry } = await loaded();
        await clickBetweenTwoChanges(services, entry, makeBuildAProcess, hideBuild);
        assert.deepEqual(executed, [], 'the task the second change hid should not run');
      });

      it('TB-03: a second change saved during the held reload of the first decides which definition runs', async () => {
        const shellBuild = fakeTask('build', 'Workspace', alpha());
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        stubFetch([shellBuild, processBuild]);
        const { services, entry } = await loaded();
        await clickBetweenTwoChanges(services, entry, makeBuildAProcess, makeBuildAShell);
        assert.deepEqual(executed, [shellBuild], 'the run should use the definition of the second change, never the first');
      });

      // The gap after the wait: the run has settled on the first change and looks up the VS Code tasks when the
      // second change hides the task. The fetch stub saves it, so it lands after the settle and before any dispatch.
      it('TB-03: a task hidden after the run settled on the first change, while it fetches the VS Code tasks, is not run', async () => {
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        const duringFetch: { hide?: () => Promise<void> } = {};
        harness.stubs.replace(vscode.tasks, 'fetchTasks', async (_filter?: vscode.TaskFilter) => {
          fetches++;
          const hide = duringFetch.hide;
          duringFetch.hide = undefined;
          await hide?.();
          return [fakeTask('build', 'Workspace', alpha()), processBuild];
        });
        const { services, entry } = await loaded();
        // Created after the first load, which must not be held.
        const held = new HeldTaskFile(harness, alpha());
        const firstText = makeBuildAProcess(await held.text());
        const hiddenText = hideBuild(firstText);
        assert.notEqual(hiddenText, firstText, 'the hiding change should change alpha tasks.json');
        duringFetch.hide = () => held.saveAndObserve(hiddenText);
        await held.saveAndHoldReload(firstText);
        // The services have observed the first change, so the run waits for its held read from this call on.
        const run = services.run(entry);
        held.release();
        await run;
        assert.ok(fetches >= 1, 'the run should have looked up the VS Code tasks');
        assert.deepEqual(executed, [], 'the task hidden after the settle should not run');
      });

      // The gap in the retry: the run settled on the first change, a second change saved while it fetched the VS Code
      // tasks made that look stale, and the retry waits for the reload of the second change. A third change saved
      // while that reload is held must still decide what the retry runs.
      const appendNewline = (text: string) => `${text}\n`;

      /**
       * Runs `entry` once its run has settled on `first(text)`. The run's first fetch of the VS Code tasks saves
       * `second(first text)`, so its first look is stale. While the read the retry waits for is held, it saves
       * `third(second text)`, then lets the reads go on and waits for the run. Every fetch returns `hostTasks`.
       */
      async function saveThirdWhileRetryReloadIsHeld(
        services: TaskBarServices,
        entry: TaskEntry,
        hostTasks: readonly vscode.Task[],
        first: (text: string) => string,
        second: (text: string) => string,
        third: (text: string) => string,
      ): Promise<void> {
        // Nothing is held until the run fetches: a hold set earlier could catch a read the run waits for, which no
        // later step would let go.
        const held = new HeldTaskFile(harness, alpha(), false);
        const firstText = first(await held.text());
        const secondText = second(firstText);
        const thirdText = third(secondText);
        assert.notEqual(secondText, firstText, 'the second change should change alpha tasks.json');
        assert.notEqual(thirdText, secondText, 'the third change should change alpha tasks.json');
        const firstFetch: { done: boolean; error?: unknown } = { done: false };
        harness.stubs.replace(vscode.tasks, 'fetchTasks', async (_filter?: vscode.TaskFilter) => {
          fetches++;
          if (fetches === 1) {
            try {
              // The run has settled on the first change by now: only the reads of the second change are held.
              held.holdNext();
              await held.saveAndObserve(secondText);
            } catch (error) {
              firstFetch.error = error;
              throw error;
            }
            firstFetch.done = true;
          }
          return [...hostTasks];
        });
        const parsesBefore = harness.core.parseCalls.length;
        await harness.files.write(held.uri.fsPath, firstText);
        await setupStep('the services under test load the first change', () =>
          harness.core.parseCalls.slice(parsesBefore).some((call) => call.source.folderKey === keyOf(alpha()) && call.text === firstText),
        );
        const state: { runDone: boolean } = { runDone: false };
        const run = services.run(entry).then(() => {
          state.runDone = true;
        });
        await setupStep('the run fetches the VS Code tasks once and saves the second change', () => firstFetch.done || firstFetch.error !== undefined);
        if (firstFetch.error !== undefined) {
          throw firstFetch.error;
        }
        // The stale first look, the retry's settle and the read it starts follow the fetch in the turn it resolved in,
        // so the retry's read of the second change has begun; once it has its copy, the third change can't reach it.
        await held.copiesTaken();
        if (state.runDone) {
          throw new Error('setup not reached: the first look of the run should go stale on the second change and the retry wait for its reload');
        }
        await held.saveAndObserve(thirdText);
        held.release();
        await run;
      }

      it('TB-03: a task hidden by a third change saved while the retry waits for the reload of the second is not run', async () => {
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        const { services, entry } = await loaded();
        await saveThirdWhileRetryReloadIsHeld(
          services,
          entry,
          [fakeTask('build', 'Workspace', alpha()), processBuild],
          makeBuildAProcess,
          appendNewline,
          hideBuild,
        );
        assert.deepEqual(executed, [], 'the task the third change hid should not run');
      });

      it('TB-03: says the task is hidden when a third change hid it while the retry waited for the reload of the second', async () => {
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        const { services, entry } = await loaded();
        await saveThirdWhileRetryReloadIsHeld(
          services,
          entry,
          [fakeTask('build', 'Workspace', alpha()), processBuild],
          makeBuildAProcess,
          appendNewline,
          hideBuild,
        );
        const messages = harness.window.warningMessages;
        assert.ok(
          messages.includes('Can\'t run "build": it is hidden in the task files now.'),
          `a warning should say the task is hidden now: ${JSON.stringify(messages)}`,
        );
      });

      it('TB-03: a third change saved while the retry waits for the reload of the second decides which definition runs', async () => {
        const shellBuild = fakeTask('build', 'Workspace', alpha());
        const processBuild = new vscode.Task({ type: 'process' }, alpha(), 'build', 'Workspace', new vscode.ProcessExecution('node'), []);
        const { services, entry } = await loaded();
        await saveThirdWhileRetryReloadIsHeld(services, entry, [shellBuild, processBuild], makeBuildAProcess, appendNewline, makeBuildAShell);
        assert.ok(fetches >= 2, `the run should have looked up the VS Code tasks again after the stale look, fetches: ${fetches}`);
        assert.deepEqual(executed, [shellBuild], 'the run should use the definition of the third change, never the second');
      });
    });
  });

  // A change lands during every read the run waits for, so the settle stops at its bound with a change still on its
  // way. The entries the run has may be outdated already: it runs nothing and asks the user to run the task again.
  describe('TB-03: a run while the task file keeps changing', function () {
    this.timeout(90000);

    const keptChanging = 'Didn\'t run "build": its task file kept changing. Run it again.';

    /** The changes: the first hides alpha build, the next ones only add a comment line. */
    const hidingFirst = (text: string, n: number): string => (n === 1 ? withTaskHidden(text, 'build') : withNoteAppended(text, n));

    /**
     * Services with at most two settle rounds run alpha build from the first load while `change` keeps alpha's
     * tasks.json changing. Every fetch returns alpha build. Resolves once the run is done.
     */
    async function runWhileChanging(change: (text: string, n: number) => string): Promise<{ info: InfoMessageStub }> {
      harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
        fetches++;
        return Promise.resolve([fakeTask('build', 'Workspace', alpha())]);
      });
      const { services } = await harness.startLoaded(harness.memento, harness.core, { maxSettleRounds: 2 });
      const entry = harness.core.entry(buildId());
      assert.ok(entry && !entry.hidden, 'the first load should have alpha build, visible');
      const info = new InfoMessageStub(harness.stubs);
      const outcome = await callWhileTaskFileKeepsChanging(harness, alpha(), change, () => services.run(entry));
      assert.ok(outcome.resolvedWhileChanging, `the run should stop waiting at the bound (${outcome.changesBeforeResolve} changes saved)`);
      return { info };
    }

    it('TB-03: with maxSettleRounds 2, a run whose task the first of the changes hid runs nothing', async () => {
      await runWhileChanging(hidingFirst);
      assert.deepEqual(executed, [], 'a run whose task file kept changing should run nothing');
    });

    it('TB-03: with maxSettleRounds 2, a run whose task the first of the changes hid says the task file kept changing', async () => {
      const { info } = await runWhileChanging(hidingFirst);
      assert.deepEqual(info.messages, [keptChanging]);
      assert.deepEqual(harness.window.warningMessages, [], 'no warning message');
    });

    it('TB-03: with maxSettleRounds 2, a run while changes that leave the task as it is keep coming runs nothing', async () => {
      await runWhileChanging(withNoteAppended);
      assert.deepEqual(executed, [], 'a run whose task file kept changing should run nothing');
    });

    it('TB-03: with maxSettleRounds 2, a run while changes that leave the task as it is keep coming says the task file kept changing', async () => {
      const { info } = await runWhileChanging(withNoteAppended);
      assert.deepEqual(info.messages, [keptChanging]);
      assert.deepEqual(harness.window.warningMessages, [], 'no warning message');
    });

    it('TB-03: with maxSettleRounds 2, a run that hits the bound writes one info line naming the folder', async () => {
      await runWhileChanging(withNoteAppended);
      const key = keyOf(alpha());
      const lines = harness.window.linesWith('info', key);
      assert.equal(lines.length, 1, `one info line should name ${key}: ${JSON.stringify(harness.window.lines)}`);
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
