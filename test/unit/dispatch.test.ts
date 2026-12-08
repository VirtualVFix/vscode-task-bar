// The task dispatcher with a fake host: which task a click runs, when it fetches, and when it cancels.
import * as assert from 'node:assert/strict';
import { TaskDispatcher, type DispatchContext, type DispatchHost, type HostTaskInfo } from '../../src/core/dispatch';
import type { FolderInfo, TaskEntry, TaskFileSource } from '../../src/model';
import { FOLDER_A, FOLDER_B, makeEntry, parse, tasksJson } from './helpers';

const A = FOLDER_A.key;
const B = FOLDER_B.key;

/** A host task. `tag` tells two tasks apart in failure messages. */
interface FakeTask {
  readonly tag: string;
  readonly name: string;
  readonly source: string;
  readonly folderKey: string | undefined;
  readonly definition: Readonly<Record<string, unknown>>;
}

/** A task as a provider or tasks.json would give it. `Workspace` tasks get type `shell` unless the definition says otherwise. */
function task(tag: string, name: string, source: string, folderKey: string | undefined, definition: Record<string, unknown> = {}): FakeTask {
  return { tag, name, source, folderKey, definition: { type: source === 'Workspace' ? 'shell' : source, ...definition } };
}

/** An entry of a task file, its definition as the parser gives it. */
function entry(folderKey: string, label: string, definition?: Record<string, unknown>, index = 0): TaskEntry {
  const made = makeEntry(folderKey, label, index);
  if (definition) {
    made.definition = { label, ...definition };
    if (typeof definition.type === 'string') {
      made.type = definition.type;
    }
  }
  return made;
}

/** A plain shell entry, like most tasks.json tasks. */
function shellEntry(folderKey: string, label: string, index = 0): TaskEntry {
  return entry(folderKey, label, { type: 'shell', command: `echo ${label}` }, index);
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Lets pending promise callbacks run until `probe` holds. Fails after many turns, never by time. */
async function until(probe: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 1000; turn++) {
    if (probe()) {
      return;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.fail(`never happened: ${what}`);
}

/** Lets pending promise callbacks run for a while, for checks that something has not happened yet. */
async function turns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** The tags of some tasks, for readable comparisons. */
function tags(tasks: readonly FakeTask[]): string[] {
  return tasks.map((t) => t.tag);
}

/** A host that records what the dispatcher does and answers from lists the test sets. */
class FakeHost implements DispatchHost<FakeTask> {
  /** Returned by every fetch unless `respond` says otherwise. */
  tasks: FakeTask[] = [];
  /** Answers fetch number `n` (1-based). Defaults to `tasks`. */
  respond: (n: number) => PromiseLike<FakeTask[]> = () => Promise.resolve([...this.tasks]);
  /** Answers the picker. Defaults to Escape. */
  choose: (entry: TaskEntry, candidates: readonly FakeTask[]) => PromiseLike<FakeTask | undefined> = () => Promise.resolve(undefined);
  /** Starts a task. Defaults to success. */
  start: (task: FakeTask) => PromiseLike<unknown> = () => Promise.resolve();
  /** The OS the host runs on, whose platform block of a task applies. TB-04 tests set it. */
  platform: TaskFileSource['platform'] = 'linux';

  fetches = 0;
  readonly executed: FakeTask[] = [];
  readonly shown: string[] = [];
  readonly picks: { entry: TaskEntry; candidates: FakeTask[] }[] = [];
  readonly warnLines: string[] = [];
  readonly onceLines: string[] = [];
  readonly errorLines: string[] = [];
  infoCalls = 0;
  nameReads = 0;

  readonly log = {
    warn: (message: string) => {
      this.warnLines.push(message);
    },
    warnOnce: (message: string) => {
      if (!this.onceLines.includes(message)) {
        this.onceLines.push(message);
      }
    },
    error: (message: string) => {
      this.errorLines.push(message);
    },
  };

  fetchTasks(): PromiseLike<readonly FakeTask[]> {
    this.fetches++;
    return this.respond(this.fetches);
  }

  info(t: FakeTask): HostTaskInfo {
    this.infoCalls++;
    // A getter, so the TB-12 tests can count how often names are compared.
    const counted = (): string => {
      this.nameReads++;
      return t.name;
    };
    return {
      get name() {
        return counted();
      },
      source: t.source,
      definition: t.definition,
      folderKey: t.folderKey,
    };
  }

  execute(t: FakeTask): PromiseLike<unknown> {
    this.executed.push(t);
    return this.start(t);
  }

  showWarning(message: string): void {
    this.shown.push(message);
  }

  pick(e: TaskEntry, candidates: readonly FakeTask[]): PromiseLike<FakeTask | undefined> {
    this.picks.push({ entry: e, candidates: [...candidates] });
    return this.choose(e, candidates);
  }
}

/** The loaded entries the dispatcher sees. Tests replace `list` to model a reload. */
class FakeContext {
  list: TaskEntry[];

  /**
   * Answers `settle`. Defaults to no pending reload. Tests replace it to model the debounced reload of a task file,
   * or a settle that stopped at its bound with a change still pending, which resolves `false`.
   */
  onSettle: () => PromiseLike<boolean | void> = () => Promise.resolve();
  settleCalls = 0;
  /** The folder key of each `settle` call, in order. */
  readonly settledKeys: (string | undefined)[] = [];

  constructor(list: TaskEntry[]) {
    this.list = list;
  }

  entries(): readonly TaskEntry[] {
    return this.list;
  }

  settle(folderKey?: string): PromiseLike<void> {
    this.settleCalls++;
    this.settledKeys.push(folderKey);
    // Typed as `DispatchContext.settle` is until it reports the bound; the `false` it resolves reaches the dispatcher as is.
    return this.onSettle() as PromiseLike<void>;
  }

  folderName(key: string): string {
    return key === A ? FOLDER_A.name : key === B ? FOLDER_B.name : key;
  }

  /** The folders of the window, for a dispatcher that names folders from one list per fetch (TB-12). */
  folders(): readonly FolderInfo[] {
    return [FOLDER_A, FOLDER_B];
  }
}

function setup(entries: TaskEntry[]): { host: FakeHost; context: FakeContext; dispatcher: TaskDispatcher<FakeTask> } {
  const host = new FakeHost();
  const context = new FakeContext(entries);
  return { host, context, dispatcher: new TaskDispatcher(host, context) };
}

/** Makes fetch number `n` wait until the test resolves it. Other fetches answer from `host.tasks`. */
function deferFetches(host: FakeHost, ...numbers: number[]): Map<number, Deferred<FakeTask[]>> {
  const pending = new Map(numbers.map((n) => [n, deferred<FakeTask[]>()]));
  host.respond = (n) => pending.get(n)?.promise ?? Promise.resolve([...host.tasks]);
  return pending;
}

/** The deferred fetch `n`, failing when the test didn't defer it. */
function fetchNumber(pending: Map<number, Deferred<FakeTask[]>>, n: number): Deferred<FakeTask[]> {
  const found = pending.get(n);
  assert.ok(found, `fetch ${n} should be deferred`);
  return found;
}

describe('dispatch: running an entry', () => {
  it('runs the task with the same label in the same folder', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build, shellEntry(A, 'test', 1)]);
    const own = task('own', 'build', 'Workspace', A);
    host.tasks = [task('test', 'test', 'Workspace', A), own];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['own']);
  });

  it('ignores a task with the same label in another folder and tells the user', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build, shellEntry(B, 'lint')]);
    host.tasks = [task('beta build', 'build', 'Workspace', B)];
    await dispatcher.run(build);
    assert.deepEqual(host.executed, []);
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
  });

  it('ignores a task with no folder scope', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('global', 'build', 'Workspace', undefined)];
    await dispatcher.run(build);
    assert.deepEqual(host.executed, []);
  });

  it('runs a task with a unicode label', async () => {
    const label = 'Сборка 🚀 「ビルド」';
    const own = shellEntry(A, label);
    const { host, dispatcher } = setup([own]);
    host.tasks = [task('unicode', label, 'Workspace', A)];
    await dispatcher.run(own);
    assert.deepEqual(tags(host.executed), ['unicode']);
  });

  it('fetches once for two runs of the same folder', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    await dispatcher.run(build);
    await dispatcher.run(build);
    assert.equal(host.fetches, 1);
    assert.equal(host.executed.length, 2);
  });

  it('shares one fetch between two runs on a cold cache', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    const pending = deferFetches(host, 1);
    const first = dispatcher.run(build);
    const second = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the first run should fetch');
    const own = task('own', 'build', 'Workspace', A);
    fetchNumber(pending, 1).resolve([own]);
    await Promise.all([first, second]);
    assert.equal(host.fetches, 1);
    assert.deepEqual(tags(host.executed), ['own', 'own']);
  });

  it('fetches once more before telling the user a task is missing', async () => {
    const phantom = shellEntry(A, 'phantom');
    const { host, dispatcher } = setup([phantom]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    await dispatcher.run(phantom);
    assert.equal(host.fetches, 2);
    assert.deepEqual(host.executed, []);
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('phantom'), `message: ${host.shown[0]}`);
  });

  it('runs a task that appeared after the last fetch', async () => {
    const added = shellEntry(A, 'added');
    const { host, dispatcher } = setup([shellEntry(A, 'build'), added]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    await dispatcher.run(shellEntry(A, 'build'));
    host.tasks = [task('own', 'build', 'Workspace', A), task('added', 'added', 'Workspace', A)];
    await dispatcher.run(added);
    assert.deepEqual(tags(host.executed), ['own', 'added']);
  });

  it('tells the user the tasks could not be fetched when the fetch fails', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.respond = () => Promise.reject(new Error('task system unavailable'));
    await dispatcher.run(build);
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.toLowerCase().includes('could not get the vs code tasks'), `message: ${host.shown[0]}`);
    assert.equal(host.errorLines.length, 1, 'the failure should be logged as an error');
  });

  it('does not retry a failed fetch within one run', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.respond = () => Promise.reject(new Error('task system unavailable'));
    await dispatcher.run(build);
    assert.equal(host.fetches, 1);
    assert.deepEqual(host.executed, []);
  });

  it('tells the user and logs an error when the task fails to start', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    host.start = () => Promise.reject(new Error('cannot start'));
    await dispatcher.run(build);
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('cannot start'), `message: ${host.shown[0]}`);
    assert.equal(host.errorLines.length, 1);
  });

  it('logs every shown message as a warning too', async () => {
    const phantom = shellEntry(A, 'phantom');
    const { host, dispatcher } = setup([phantom]);
    await dispatcher.run(phantom);
    const shown = host.shown[0];
    assert.ok(shown, 'a message should be shown');
    assert.ok(host.warnLines.includes(shown), `the log should have "${shown}"`);
  });

  it('fetches again after clear()', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    await dispatcher.run(build);
    dispatcher.clear();
    await dispatcher.run(build);
    assert.equal(host.fetches, 2);
  });

  it('fetches again after dropFolder() of the entry folder', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    await dispatcher.run(build);
    dispatcher.dropFolder(A);
    await dispatcher.run(build);
    assert.equal(host.fetches, 2);
  });
});

describe('dispatch: TB-03 a folder that changes while a run waits', () => {
  /** alpha `build` and beta `lint`, with fetch 1 (and any of `more`) deferred. */
  function pendingRun(...more: number[]) {
    const build = shellEntry(A, 'build');
    const lint = shellEntry(B, 'lint');
    const made = setup([build, lint]);
    const pending = deferFetches(made.host, 1, ...more);
    return { ...made, build, lint, pending };
  }

  const stale = () => task('stale build', 'build', 'Workspace', A);
  const fresh = () => task('fresh build', 'build', 'Workspace', A);

  it('TB-03 does not run the stale task when the folder changed during the first fetch', async () => {
    const { host, dispatcher, build, pending } = pendingRun();
    host.tasks = [fresh()];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale()]);
    await run;
    assert.ok(!tags(host.executed).includes('stale build'), `executed: ${tags(host.executed).join(', ')}`);
  });

  it('TB-03 fetches once more and runs the fresh task when the folder changed during the first fetch', async () => {
    const { host, dispatcher, build, pending } = pendingRun();
    host.tasks = [fresh()];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale()]);
    await run;
    assert.equal(host.fetches, 2);
    assert.deepEqual(tags(host.executed), ['fresh build']);
  });

  it('TB-03 does not run the stale task in a run that joined the pending fetch', async () => {
    const { host, dispatcher, build, pending } = pendingRun();
    host.tasks = [fresh()];
    const first = dispatcher.run(build);
    const joined = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the runs should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale()]);
    await Promise.all([first, joined]);
    assert.deepEqual(tags(host.executed), ['fresh build', 'fresh build']);
  });

  it('TB-03 does not run the stale task when clear() happened during the fetch', async () => {
    const { host, dispatcher, build, pending } = pendingRun();
    host.tasks = [fresh()];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    dispatcher.clear();
    fetchNumber(pending, 1).resolve([stale()]);
    await run;
    assert.deepEqual(tags(host.executed), ['fresh build']);
  });

  it('TB-03 matches the refetched tasks against the entry as it is now, not as it was clicked', async () => {
    const clicked = entry(A, 'build', { type: 'shell', command: 'echo old' });
    const { host, context, dispatcher } = setup([clicked]);
    const pending = deferFetches(host, 1);
    host.tasks = [
      task('old build', 'build', 'Workspace', A, { id: 'u1', command: 'echo old' }),
      task('new build', 'build', 'Workspace', A, { id: 'u2', command: 'echo new' }),
    ];
    const run = dispatcher.run(clicked);
    await until(() => host.fetches === 1, 'the run should fetch');
    context.list = [entry(A, 'build', { type: 'shell', command: 'echo new' })];
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([task('stale build', 'build', 'Workspace', A, { id: 'u0', command: 'echo old' })]);
    await run;
    assert.deepEqual(tags(host.executed), ['new build']);
  });

  it('TB-03 cancels with a message when the refetch has no task for the entry', async () => {
    const { host, dispatcher, build, pending } = pendingRun();
    host.tasks = [task('lint', 'lint', 'Workspace', B)];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale()]);
    await run;
    assert.deepEqual(host.executed, []);
    assert.equal(host.fetches, 2, 'one refetch, no more');
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
  });

  it('TB-03 cancels with a message when the entry was removed from its task file', async () => {
    const { host, context, dispatcher, build, lint, pending } = pendingRun();
    host.tasks = [fresh()];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    context.list = [shellEntry(A, 'test'), lint];
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale()]);
    await run;
    assert.deepEqual(host.executed, []);
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
  });

  it('TB-03 cancels with a message when the folder is gone', async () => {
    const { host, context, dispatcher, build, lint, pending } = pendingRun();
    host.tasks = [fresh()];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    context.list = [lint];
    dispatcher.clear();
    fetchNumber(pending, 1).resolve([stale()]);
    await run;
    assert.deepEqual(host.executed, []);
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
  });

  it('TB-03 cancels with a message when the folder changed again during the refetch', async () => {
    const { host, dispatcher, build, pending } = pendingRun(2);
    host.tasks = [fresh()];
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale()]);
    await until(() => host.fetches === 2, 'the run should fetch again');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 2).resolve([task('second stale build', 'build', 'Workspace', A)]);
    await run;
    assert.deepEqual(host.executed, []);
    assert.equal(host.fetches, 2, 'one refetch, no more');
    assert.equal(host.shown.length, 1);
    assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
  });

  it('TB-03 runs a task of another folder from the pending fetch while one folder changed', async () => {
    const { host, dispatcher, build, lint, pending } = pendingRun(2);
    const runA = dispatcher.run(build);
    const runB = dispatcher.run(lint);
    await until(() => host.fetches === 1, 'the runs should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale(), task('lint', 'lint', 'Workspace', B)]);
    // The refetch for alpha is still pending: beta must not wait for it.
    await runB;
    assert.deepEqual(
      tags(host.executed).filter((tag) => tag.includes('lint')),
      ['lint'],
    );
    fetchNumber(pending, 2).resolve([fresh(), task('lint again', 'lint', 'Workspace', B)]);
    await runA;
  });

  it('TB-03 keeps the tasks of another folder cached when one folder changed during the fetch', async () => {
    const { host, dispatcher, build, lint, pending } = pendingRun();
    host.tasks = [fresh(), task('lint again', 'lint', 'Workspace', B)];
    const runA = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    dispatcher.dropFolder(A);
    fetchNumber(pending, 1).resolve([stale(), task('lint', 'lint', 'Workspace', B)]);
    await runA;
    const fetches = host.fetches;
    await dispatcher.run(lint);
    assert.equal(host.fetches, fetches, 'beta should run from the cache');
  });

  it('TB-03 does not run the task picked from a list that changed while the picker was open', async () => {
    const build = entry(A, 'build', { type: 'shell', command: 'echo build' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('fresh npm', 'build', 'npm', A), task('fresh gulp', 'build', 'gulp', A)];
    const pending = deferFetches(host, 1);
    host.choose = (_e, candidates) => {
      if (host.picks.length === 1) {
        // The task file changes while the user looks at the picker.
        dispatcher.dropFolder(A);
      }
      return Promise.resolve(candidates.find((c) => c.source === 'gulp'));
    };
    const run = dispatcher.run(build);
    await until(() => host.fetches === 1, 'the run should fetch');
    fetchNumber(pending, 1).resolve([task('stale npm', 'build', 'npm', A), task('stale gulp', 'build', 'gulp', A)]);
    await run;
    const ran = tags(host.executed);
    assert.ok(!ran.some((tag) => tag.startsWith('stale')), `a stale task ran: ${ran.join(', ')}`);
    assert.ok(ran.length > 0 || host.shown.length > 0, 'the run should either run a fresh task or say why it stopped');
  });

  // The services drop the folder the moment a file event arrives but re-read the entries after a debounce. A stale
  // fetch that resolves in between must not be retried against the entries as they were before the change.
  describe('TB-03 the retry waits for the task files to reload', () => {
    it('TB-03 cancels with a warning naming the task when the reload removes the entry the stale fetch was for', async () => {
      const { host, context, dispatcher, build, lint, pending } = pendingRun();
      // VS Code's own refetch may still list the task: its tasks.json watcher can lag behind ours.
      host.tasks = [fresh()];
      context.onSettle = () => {
        context.list = [lint];
        return Promise.resolve();
      };
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      assert.deepEqual(tags(host.executed), [], 'a task deleted from the file ran');
      assert.equal(host.shown.length, 1, `shown: ${host.shown.join(' | ')}`);
      assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
      assert.ok(
        host.warnLines.some((line) => line.includes('"build"')),
        `the log should have a warning naming the task: ${host.warnLines.join(' | ')}`,
      );
    });

    it('TB-03 runs the fresh task only after the reload settles when the entry is still in the file', async () => {
      const { host, context, dispatcher, build, pending } = pendingRun();
      host.tasks = [fresh()];
      const reload = deferred<void>();
      context.onSettle = () => reload.promise;
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await turns(50);
      assert.deepEqual(tags(host.executed), [], 'the run went on before the task files reloaded');
      // The reload keeps the entry: it is still in the file.
      reload.resolve();
      await run;
      assert.deepEqual(tags(host.executed), ['fresh build']);
      assert.deepEqual(host.shown, []);
    });

    it('TB-03 matches the refetch against the entry as the reload left it', async () => {
      const clicked = entry(A, 'build', { type: 'shell', command: 'echo old' });
      const { host, context, dispatcher } = setup([clicked]);
      const pending = deferFetches(host, 1);
      host.tasks = [
        task('old build', 'build', 'Workspace', A, { id: 'u1', command: 'echo old' }),
        task('new build', 'build', 'Workspace', A, { id: 'u2', command: 'echo new' }),
      ];
      context.onSettle = () => {
        context.list = [entry(A, 'build', { type: 'shell', command: 'echo new' })];
        return Promise.resolve();
      };
      const run = dispatcher.run(clicked);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([task('stale build', 'build', 'Workspace', A, { id: 'u0', command: 'echo old' })]);
      await run;
      assert.deepEqual(tags(host.executed), ['new build']);
    });

    /** Starts a run of alpha `build` whose fetch goes stale, and hides `build` in the reload the retry waits for. */
    async function runHiddenDuringWait() {
      const made = pendingRun();
      const { host, context, dispatcher, build, lint, pending } = made;
      // VS Code still lists the task: hiding it in the task file doesn't remove it from the host.
      host.tasks = [fresh()];
      context.onSettle = () => {
        context.list = [{ ...build, hidden: true }, lint];
        return Promise.resolve();
      };
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      return made;
    }

    it('TB-03 runs nothing when the reload hides the task the stale fetch was for', async () => {
      const { host } = await runHiddenDuringWait();
      assert.deepEqual(tags(host.executed), [], 'a task hidden during the wait ran');
    });

    it('TB-03 shows one warning naming the task when the reload hides it', async () => {
      const { host } = await runHiddenDuringWait();
      assert.equal(host.shown.length, 1, `shown: ${host.shown.join(' | ')}`);
      assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
    });

    it('TB-03 logs a warning naming the task when the reload hides it', async () => {
      const { host } = await runHiddenDuringWait();
      assert.ok(
        host.warnLines.some((line) => line.includes('"build"')),
        `the log should have a warning naming the task: ${host.warnLines.join(' | ')}`,
      );
    });

    it('TB-03 runs nothing when the task is hidden in the entries the retry reads, with no reload pending', async () => {
      const { host, context, dispatcher, build, lint, pending } = pendingRun();
      host.tasks = [fresh()];
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      context.list = [{ ...build, hidden: true }, lint];
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      assert.deepEqual(tags(host.executed), []);
      assert.equal(host.shown.length, 1, `shown: ${host.shown.join(' | ')}`);
    });

    it('TB-03 still runs a task the reload left visible after the wait', async () => {
      const { host, context, dispatcher, build, lint, pending } = pendingRun();
      host.tasks = [fresh()];
      context.onSettle = () => {
        context.list = [{ ...build, hidden: false, detail: 'reloaded' }, lint];
        return Promise.resolve();
      };
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      assert.deepEqual(tags(host.executed), ['fresh build']);
      assert.deepEqual(host.shown, []);
    });

    // The services settle one folder until no change of it is pending, so a change saved during the reload the
    // retry waits for still reaches the entry the retry runs. That needs the folder of the entry.
    it('TB-03 settles the folder of the entry before its retry', async () => {
      const { host, context, dispatcher, build, pending } = pendingRun();
      host.tasks = [fresh()];
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      assert.deepEqual(context.settledKeys, [A], 'the retry should settle the folder of the entry it runs');
    });

    // A settle that stops at its bound leaves a change of the folder on its way: the entries the retry would read may
    // already be outdated, so it runs nothing and asks the user to run the task again.
    const keptChanging = 'Didn\'t run "build": its task file kept changing. Run it again.';

    /** Starts a run of alpha `build` whose first fetch goes stale and whose retry's settle stops at its bound. */
    async function runWhoseRetryHitsTheBound() {
      const made = pendingRun();
      const { host, context, dispatcher, build, pending } = made;
      host.tasks = [fresh()];
      context.onSettle = () => Promise.resolve(false);
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      return made;
    }

    it('TB-03 runs nothing when the retry\'s settle stops at its bound', async () => {
      const { host } = await runWhoseRetryHitsTheBound();
      assert.deepEqual(tags(host.executed), [], 'a run whose folder kept changing ran');
    });

    it('TB-03 tells the user the task file kept changing when the retry\'s settle stops at its bound', async () => {
      const { host } = await runWhoseRetryHitsTheBound();
      assert.deepEqual(host.shown, [keptChanging]);
    });

    it('TB-03 counts a retry\'s settle that resolves true as settled', async () => {
      const { host, context, dispatcher, build, pending } = pendingRun();
      host.tasks = [fresh()];
      context.onSettle = () => Promise.resolve(true);
      const run = dispatcher.run(build);
      await until(() => host.fetches === 1, 'the run should fetch');
      dispatcher.dropFolder(A);
      fetchNumber(pending, 1).resolve([stale()]);
      await run;
      assert.deepEqual(tags(host.executed), ['fresh build']);
      assert.deepEqual(host.shown, []);
    });

    it('TB-03 does not wait for a reload on a run whose folder did not change', async () => {
      const build = shellEntry(A, 'build');
      const { host, context, dispatcher } = setup([build]);
      host.tasks = [fresh()];
      // A reload that never finishes must not hold up a run that needs no retry.
      context.onSettle = () => new Promise<void>(() => undefined);
      await dispatcher.run(build);
      assert.deepEqual(tags(host.executed), ['fresh build']);
    });
  });

  // The caller takes the generation when it resolves the entry. A change observed after that and before the run's
  // first look must not run the entry it resolved.
  describe('TB-03 a generation taken before the run starts', () => {
    it('TB-03 runs the task when the generation passed in is still current', async () => {
      const build = shellEntry(A, 'build');
      const { host, dispatcher } = setup([build]);
      host.tasks = [task('fresh build', 'build', 'Workspace', A)];
      await dispatcher.run(build, dispatcher.generationOf(A));
      assert.deepEqual(tags(host.executed), ['fresh build']);
    });

    it('TB-03 runs nothing from the old entry when the folder was dropped after the generation was taken', async () => {
      const build = shellEntry(A, 'build');
      const { host, context, dispatcher } = setup([build]);
      host.tasks = [task('fresh build', 'build', 'Workspace', A)];
      const generation = dispatcher.generationOf(A);
      dispatcher.dropFolder(A);
      context.list = [];
      await dispatcher.run(build, generation);
      assert.deepEqual(tags(host.executed), [], 'an entry removed after it was resolved ran');
      assert.equal(host.shown.length, 1, `shown: ${host.shown.join(' | ')}`);
      assert.ok(host.shown[0]?.includes('"build"'), `the message should name the task: ${host.shown[0]}`);
    });

    it('TB-03 settles and runs the entry as it is now when the folder was dropped after the generation was taken', async () => {
      const build = entry(A, 'build', { type: 'shell', command: 'echo old' });
      const { host, context, dispatcher } = setup([build]);
      host.tasks = [
        task('old build', 'build', 'Workspace', A, { id: 'u1', command: 'echo old' }),
        task('new build', 'build', 'Workspace', A, { id: 'u2', command: 'echo new' }),
      ];
      const generation = dispatcher.generationOf(A);
      dispatcher.clear();
      context.list = [entry(A, 'build', { type: 'shell', command: 'echo new' })];
      await dispatcher.run(build, generation);
      assert.deepEqual(tags(host.executed), ['new build']);
      assert.equal(context.settleCalls, 1, 'the retry should settle once');
    });

    it('TB-03 runs nothing when the entry is hidden now and the generation passed in is outdated', async () => {
      const build = shellEntry(A, 'build');
      const { host, context, dispatcher } = setup([build]);
      host.tasks = [task('fresh build', 'build', 'Workspace', A)];
      const generation = dispatcher.generationOf(A);
      dispatcher.dropFolder(A);
      context.list = [{ ...build, hidden: true }];
      await dispatcher.run(build, generation);
      assert.deepEqual(tags(host.executed), []);
      assert.equal(host.shown.length, 1, `shown: ${host.shown.join(' | ')}`);
    });

    it('TB-03 runs nothing from a cache another run refilled after the generation was taken', async () => {
      const build = shellEntry(A, 'build');
      const { host, context, dispatcher } = setup([build]);
      host.tasks = [task('old build', 'build', 'Workspace', A)];
      const generation = dispatcher.generationOf(A);
      dispatcher.dropFolder(A);
      // Another run fills the cache of folder A with the tasks as they are after the change.
      await dispatcher.run(build);
      host.executed.length = 0;
      context.list = [];
      await dispatcher.run(build, generation);
      assert.deepEqual(tags(host.executed), [], 'an entry removed after it was resolved ran from the refilled cache');
    });
  });
});

describe('dispatch: TB-04 several tasks with the same name', () => {
  it('TB-04 runs the tasks.json task over provider tasks with the same name', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('own', 'build', 'Workspace', A), task('gulp', 'build', 'gulp', A)];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['own']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 runs a unique provider task that customizes the entry, with no picker', async () => {
    const build = entry(A, 'build', { type: 'npm', script: 'build' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A, { script: 'build' })];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['npm']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 runs a unique same-name task even when its type differs from the entry', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('gulp', 'build', 'gulp', A)];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['gulp']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 narrows several provider tasks to the one with the entry type', async () => {
    const build = entry(A, 'build', { type: 'gulp', task: 'build' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A, { script: 'build' }), task('gulp', 'build', 'gulp', A, { task: 'build' })];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['gulp']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 narrows by type when the entry has a type but no definition', async () => {
    const build = makeEntry(A, 'build', 0, { type: 'gulp' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['gulp']);
  });

  it('TB-04 narrows tasks of one type by the fields the entry definition has', async () => {
    const build = entry(A, 'build', { type: 'npm', script: 'build', path: 'packages/b' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [
      task('a', 'build', 'npm', A, { script: 'build', path: 'packages/a' }),
      task('b', 'build', 'npm', A, { script: 'build', path: 'packages/b' }),
    ];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['b']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 ignores task fields the entry definition does not have', async () => {
    const build = entry(A, 'build', { type: 'npm', script: 'build' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [
      task('compile', 'build', 'npm', A, { script: 'compile', id: 'k1' }),
      task('build', 'build', 'npm', A, { script: 'build', id: 'k2', _key: 'k2' }),
    ];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['build']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 compares array fields by value', async () => {
    const build = entry(A, 'build', { type: 'process', command: 'node', args: ['b.js', '--fast'] });
    const { host, dispatcher } = setup([build]);
    host.tasks = [
      task('a', 'build', 'Workspace', A, { type: 'process', id: 'u1', command: 'node', args: ['a.js', '--fast'] }),
      task('b', 'build', 'Workspace', A, { type: 'process', id: 'u2', command: 'node', args: ['b.js', '--fast'] }),
    ];
    await dispatcher.run(build);
    assert.deepEqual(tags(host.executed), ['b']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 tells apart two tasks.json tasks with the same label by their command', async () => {
    const test = entry(A, 'test', { type: 'shell', command: 'echo test alpha' });
    const { host, dispatcher } = setup([test]);
    host.tasks = [
      task('duplicate', 'test', 'Workspace', A, { id: 'u1', _key: 'u1', command: 'echo duplicate' }),
      task('own', 'test', 'Workspace', A, { id: 'u2', _key: 'u2', command: 'echo test alpha' }),
    ];
    await dispatcher.run(test);
    assert.deepEqual(tags(host.executed), ['own']);
    assert.equal(host.picks.length, 0);
  });

  it('TB-04 asks which task to run when the definition leaves several', async () => {
    const build = entry(A, 'build', { type: 'npm', script: 'build' });
    const { host, dispatcher } = setup([build]);
    host.tasks = [
      task('a', 'build', 'npm', A, { script: 'build', path: 'packages/a' }),
      task('b', 'build', 'npm', A, { script: 'build', path: 'packages/b' }),
    ];
    host.choose = (_e, candidates) => Promise.resolve(candidates.find((c) => c.tag === 'b'));
    await dispatcher.run(build);
    assert.equal(host.picks.length, 1);
    assert.deepEqual(tags(host.picks[0]?.candidates ?? []).sort(), ['a', 'b']);
    assert.deepEqual(tags(host.executed), ['b']);
  });

  it('TB-04 gives the picker the entry it runs', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)];
    await dispatcher.run(build);
    assert.equal(host.picks[0]?.entry.id, build.id);
  });

  it('TB-04 asks among every same-name task when the definition matches none of them', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A), task('other', 'other', 'npm', A)];
    await dispatcher.run(build);
    assert.equal(host.picks.length, 1);
    assert.deepEqual(tags(host.picks[0]?.candidates ?? []).sort(), ['gulp', 'npm']);
  });

  it('TB-04 asks when the entry has neither a type nor a definition', async () => {
    const build = makeEntry(A, 'build', 0);
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)];
    await dispatcher.run(build);
    assert.equal(host.picks.length, 1);
  });

  it('TB-04 runs nothing when the user cancels the picker', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)];
    host.choose = () => Promise.resolve(undefined);
    await dispatcher.run(build);
    assert.deepEqual(host.executed, []);
  });

  it('TB-04 shows no message when the user cancels the picker', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)];
    host.choose = () => Promise.resolve(undefined);
    await dispatcher.run(build);
    assert.deepEqual(host.shown, []);
  });

  it('TB-04 runs nothing before the user picks', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)];
    const answer = deferred<FakeTask | undefined>();
    host.choose = () => answer.promise;
    const run = dispatcher.run(build);
    await until(() => host.picks.length === 1, 'the run should ask which task');
    assert.deepEqual(host.executed, [], 'nothing should run while the picker is open');
    answer.resolve(host.picks[0]?.candidates.find((c) => c.tag === 'gulp'));
    await run;
    assert.deepEqual(tags(host.executed), ['gulp']);
  });

  // The one task of the entry's type has a different script, path or command than the entry asks for: it is not
  // the entry's task, so it must not run without the user saying so.
  describe('TB-04 one type match whose explicit field conflicts with the entry', () => {
    const scriptCase = () => ({
      entry: entry(A, 'build', { type: 'npm', script: 'build' }),
      tasks: [task('npm compile', 'build', 'npm', A, { script: 'compile' }), task('gulp', 'build', 'gulp', A, { task: 'build' })],
    });

    it('TB-04 asks instead of running the one type match whose script conflicts', async () => {
      const { entry: build, tasks } = scriptCase();
      const { host, dispatcher } = setup([build]);
      host.tasks = tasks;
      await dispatcher.run(build);
      assert.equal(host.picks.length, 1, `ran without asking: ${tags(host.executed).join(', ')}`);
    });

    it('TB-04 offers the type matches in the picker when the one type match conflicts', async () => {
      const { entry: build, tasks } = scriptCase();
      const { host, dispatcher } = setup([build]);
      host.tasks = tasks;
      await dispatcher.run(build);
      assert.deepEqual(tags(host.picks[0]?.candidates ?? []), ['npm compile']);
    });

    it('TB-04 runs nothing when the user cancels the picker for a conflicting type match', async () => {
      const { entry: build, tasks } = scriptCase();
      const { host, dispatcher } = setup([build]);
      host.tasks = tasks;
      host.choose = () => Promise.resolve(undefined);
      await dispatcher.run(build);
      assert.deepEqual(tags(host.executed), []);
    });

    it('TB-04 runs the conflicting type match only after the user picks it', async () => {
      const { entry: build, tasks } = scriptCase();
      const { host, dispatcher } = setup([build]);
      host.tasks = tasks;
      host.choose = (_e, candidates) => Promise.resolve(candidates.find((c) => c.tag === 'npm compile'));
      await dispatcher.run(build);
      assert.deepEqual({ picks: host.picks.length, ran: tags(host.executed) }, { picks: 1, ran: ['npm compile'] });
    });

    it('TB-04 asks instead of running the one type match whose path conflicts', async () => {
      const build = entry(A, 'build', { type: 'npm', script: 'build', path: 'packages/b' });
      const { host, dispatcher } = setup([build]);
      host.tasks = [task('npm a', 'build', 'npm', A, { script: 'build', path: 'packages/a' }), task('gulp', 'build', 'gulp', A, { task: 'build' })];
      await dispatcher.run(build);
      assert.deepEqual({ picks: host.picks.length, ran: tags(host.executed) }, { picks: 1, ran: [] });
    });

    it('TB-04 asks instead of running the one type match whose command conflicts', async () => {
      const build = entry(A, 'build', { type: 'process', command: 'make', args: ['all'] });
      const { host, dispatcher } = setup([build]);
      host.tasks = [
        task('cmake', 'build', 'cmakeTools', A, { type: 'process', command: 'cmake', args: ['all'] }),
        task('gulp', 'build', 'gulp', A, { task: 'build' }),
      ];
      await dispatcher.run(build);
      assert.deepEqual({ picks: host.picks.length, ran: tags(host.executed) }, { picks: 1, ran: [] });
    });

    it('TB-04 still runs the one type match directly when its fields agree with the entry', async () => {
      const build = entry(A, 'build', { type: 'npm', script: 'build' });
      const { host, dispatcher } = setup([build]);
      host.tasks = [task('npm build', 'build', 'npm', A, { script: 'build' }), task('gulp', 'build', 'gulp', A, { task: 'build' })];
      await dispatcher.run(build);
      assert.deepEqual({ picks: host.picks.length, ran: tags(host.executed) }, { picks: 0, ran: ['npm build'] });
    });

    it('TB-04 still runs the one definition match among several type matches directly', async () => {
      const build = entry(A, 'build', { type: 'npm', script: 'build', path: 'packages/b' });
      const { host, dispatcher } = setup([build]);
      host.tasks = [
        task('a', 'build', 'npm', A, { script: 'build', path: 'packages/a' }),
        task('b', 'build', 'npm', A, { script: 'build', path: 'packages/b' }),
        task('gulp', 'build', 'gulp', A, { task: 'build' }),
      ];
      await dispatcher.run(build);
      assert.deepEqual({ picks: host.picks.length, ran: tags(host.executed) }, { picks: 0, ran: ['b'] });
    });
  });

  describe('TB-04 the provider order never changes which task runs silently', () => {
    const scenarios: { name: string; entry: () => TaskEntry; tasks: () => FakeTask[] }[] = [
      {
        name: 'two providers, the entry names one type',
        entry: () => entry(A, 'build', { type: 'gulp', task: 'build' }),
        tasks: () => [task('npm', 'build', 'npm', A, { script: 'build' }), task('gulp', 'build', 'gulp', A, { task: 'build' })],
      },
      {
        name: 'one provider, two paths',
        entry: () => entry(A, 'build', { type: 'npm', script: 'build', path: 'packages/b' }),
        tasks: () => [
          task('a', 'build', 'npm', A, { script: 'build', path: 'packages/a' }),
          task('b', 'build', 'npm', A, { script: 'build', path: 'packages/b' }),
        ],
      },
      {
        name: 'duplicate tasks.json labels',
        entry: () => entry(A, 'build', { type: 'shell', command: 'echo two' }),
        tasks: () => [
          task('one', 'build', 'Workspace', A, { id: 'u1', command: 'echo one' }),
          task('two', 'build', 'Workspace', A, { id: 'u2', command: 'echo two' }),
        ],
      },
      {
        name: 'two providers, no evidence',
        entry: () => shellEntry(A, 'build'),
        tasks: () => [task('npm', 'build', 'npm', A), task('gulp', 'build', 'gulp', A)],
      },
    ];

    /** What a run does with Escape on any picker: the task it ran silently, or that it asked. */
    async function outcome(e: TaskEntry, tasks: FakeTask[]): Promise<string> {
      const { host, dispatcher } = setup([e]);
      host.tasks = tasks;
      await dispatcher.run(e);
      return host.picks.length > 0 ? `asked: ${tags(host.picks[0]?.candidates ?? []).sort().join(', ')}` : `ran: ${tags(host.executed).join(', ')}`;
    }

    for (const scenario of scenarios) {
      it(`TB-04 does the same with the tasks reversed: ${scenario.name}`, async () => {
        const forward = await outcome(scenario.entry(), scenario.tasks());
        const reversed = await outcome(scenario.entry(), scenario.tasks().reverse());
        assert.equal(reversed, forward);
      });
    }
  });

  // The parser keeps the first of two same-label tasks, its definition as written. VS Code runs each task with the
  // command and args of the active OS, its platform block applied. Matching the written command alone would run the
  // second task when the first replaces, on this OS, the command the second uses as its base.
  describe('TB-04 the command and args the active OS runs', () => {
    /** The entry the parser keeps (the first with its label) when the file is read on `platform`. */
    function firstParsed(platform: TaskFileSource['platform'], ...tasks: Record<string, unknown>[]): TaskEntry {
      const [first] = parse(tasksJson(...tasks), { platform }).entries;
      assert.ok(first, 'the file should give an entry');
      return first;
    }

    /** A tasks.json `build` task as the host gives it: its own id, and the command and args it runs on this OS. */
    function hostTask(tag: string, type: string, command: string, args: string[]): FakeTask {
      return task(tag, 'build', 'Workspace', A, { type, id: tag, command, args });
    }

    /** Runs `e` on a host for `platform` that lists `tasks` in the given order. */
    async function runOn(platform: TaskFileSource['platform'], e: TaskEntry, tasks: FakeTask[], choose?: FakeHost['choose']): Promise<FakeHost> {
      const { host, dispatcher } = setup([e]);
      host.platform = platform;
      host.tasks = tasks;
      if (choose) {
        host.choose = choose;
      }
      await dispatcher.run(e);
      return host;
    }

    /** What a run did: how often it asked, and what ran. */
    function outcome(host: FakeHost): { picks: number; ran: string[] } {
      return { picks: host.picks.length, ran: tags(host.executed) };
    }

    /** The first `build`: `make all`, but `gmake all` on the OS of `platform`. */
    const overridden = (platform: TaskFileSource['platform']) => ({ label: 'build', type: 'process', command: 'make', args: ['all'], [platform]: { command: 'gmake' } });
    /** The second `build`: `make all` on every OS. */
    const plain = { label: 'build', type: 'process', command: 'make', args: ['all'] };
    /** The two `build` tasks as a linux host runs them. */
    const hostPair = () => [hostTask('first', 'process', 'gmake', ['all']), hostTask('second', 'process', 'make', ['all'])];

    it('TB-04 runs the first task when its linux block replaces the command the second task has as its base', async () => {
      const host = await runOn('linux', firstParsed('linux', overridden('linux'), plain), hostPair());
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    it('TB-04 runs the first task when its linux block replaces the command, with the host tasks in reverse order', async () => {
      const host = await runOn('linux', firstParsed('linux', overridden('linux'), plain), hostPair().reverse());
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    for (const platform of ['windows', 'osx', 'linux'] as const) {
      it(`TB-04 applies the ${platform} block on ${platform}`, async () => {
        const host = await runOn(platform, firstParsed(platform, overridden(platform), plain), hostPair().reverse());
        assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
      });
    }

    it('TB-04 ignores the block of another OS', async () => {
      // On linux the first task runs its base `make all`; the second runs `gmake all` everywhere.
      const e = firstParsed('linux', overridden('osx'), { label: 'build', type: 'process', command: 'gmake', args: ['all'] });
      const tasks = [hostTask('first', 'process', 'make', ['all']), hostTask('second', 'process', 'gmake', ['all'])];
      const host = await runOn('linux', e, tasks.reverse());
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    it('TB-04 ignores an OS block that is not an object', async () => {
      const e = firstParsed('linux', { ...plain, linux: 'gmake' }, { label: 'build', type: 'process', command: 'gmake', args: ['all'] });
      const tasks = [hostTask('first', 'process', 'make', ['all']), hostTask('second', 'process', 'gmake', ['all'])];
      const host = await runOn('linux', e, tasks.reverse());
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    it('TB-04 runs the first task when its linux block replaces the args the second task has', async () => {
      const e = firstParsed(
        'linux',
        { label: 'build', type: 'process', command: 'node', args: ['a.js'], linux: { args: ['b.js'] } },
        { label: 'build', type: 'process', command: 'node', args: ['a.js'] },
      );
      const tasks = [hostTask('first', 'process', 'node', ['b.js']), hostTask('second', 'process', 'node', ['a.js'])];
      const host = await runOn('linux', e, tasks.reverse());
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    it('TB-04 takes the args of the OS block in place of the base args, not after them', async () => {
      const e = firstParsed('linux', { label: 'build', type: 'process', command: 'node', args: ['a.js'], linux: { args: ['--watch'] } });
      const tasks = [hostTask('joined', 'process', 'node', ['a.js', '--watch']), hostTask('first', 'process', 'node', ['--watch'])];
      const host = await runOn('linux', e, tasks);
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    it('TB-04 runs the first shell task when its linux block replaces the command', async () => {
      const e = firstParsed(
        'linux',
        { label: 'build', type: 'shell', command: 'make', args: ['all'], linux: { command: 'gmake' } },
        { label: 'build', type: 'shell', command: 'make', args: ['all'] },
      );
      const tasks = [hostTask('first', 'shell', 'gmake', ['all']), hostTask('second', 'shell', 'make', ['all'])];
      const host = await runOn('linux', e, tasks.reverse());
      assert.deepEqual(outcome(host), { picks: 0, ran: ['first'] });
    });

    describe('TB-04 no same-label task runs the command of this OS', () => {
      /** The first `build` runs `gmake all` on linux; the host has `cmake all` and `make all`, neither of which is it. */
      const noMatch = () => ({
        entry: firstParsed('linux', overridden('linux'), plain),
        tasks: [hostTask('cmake', 'process', 'cmake', ['all']), hostTask('make', 'process', 'make', ['all'])],
      });

      it('TB-04 asks among the same-label tasks instead of running the one that matches the written command', async () => {
        const { entry: e, tasks } = noMatch();
        const host = await runOn('linux', e, tasks);
        assert.deepEqual(
          { picks: host.picks.length, offered: tags(host.picks[0]?.candidates ?? []).sort(), ran: tags(host.executed) },
          { picks: 1, offered: ['cmake', 'make'], ran: [] },
        );
      });

      it('TB-04 asks the same way with the host tasks in reverse order', async () => {
        const { entry: e, tasks } = noMatch();
        const host = await runOn('linux', e, tasks.reverse());
        assert.deepEqual(
          { picks: host.picks.length, offered: tags(host.picks[0]?.candidates ?? []).sort(), ran: tags(host.executed) },
          { picks: 1, offered: ['cmake', 'make'], ran: [] },
        );
      });

      it('TB-04 runs nothing and shows nothing when the user cancels that choice', async () => {
        const { entry: e, tasks } = noMatch();
        const host = await runOn('linux', e, tasks, () => Promise.resolve(undefined));
        assert.deepEqual({ ran: tags(host.executed), shown: host.shown }, { ran: [], shown: [] });
      });

      it('TB-04 runs the task the user picks in that choice', async () => {
        const { entry: e, tasks } = noMatch();
        const host = await runOn('linux', e, tasks, (_e, candidates) => Promise.resolve(candidates.find((c) => c.tag === 'cmake')));
        assert.deepEqual(outcome(host), { picks: 1, ran: ['cmake'] });
      });
    });

    // The adapter gives `args: []` for a task VS Code runs with no arguments. That is evidence: such a task does not
    // run the arguments the entry asks for, so it must not win over a task whose arguments conflict too.
    describe('TB-04 a candidate known to run with no arguments', () => {
      const wantsB = () => entry(A, 'build', { type: 'process', command: 'node', args: ['b.js'] });

      it('TB-04 asks when one candidate runs no arguments and the other conflicting ones', async () => {
        const tasks = [hostTask('empty', 'process', 'node', []), hostTask('other', 'process', 'node', ['a.js'])];
        const host = await runOn('linux', wantsB(), tasks);
        assert.deepEqual(
          { picks: host.picks.length, offered: tags(host.picks[0]?.candidates ?? []).sort(), ran: tags(host.executed) },
          { picks: 1, offered: ['empty', 'other'], ran: [] },
        );
      });

      it('TB-04 asks the same way with the candidates in reverse order', async () => {
        const tasks = [hostTask('other', 'process', 'node', ['a.js']), hostTask('empty', 'process', 'node', [])];
        const host = await runOn('linux', wantsB(), tasks);
        assert.deepEqual(
          { picks: host.picks.length, offered: tags(host.picks[0]?.candidates ?? []).sort(), ran: tags(host.executed) },
          { picks: 1, offered: ['empty', 'other'], ran: [] },
        );
      });

      it('TB-04 runs nothing and shows nothing when the user cancels between them', async () => {
        const tasks = [hostTask('empty', 'process', 'node', []), hostTask('other', 'process', 'node', ['a.js'])];
        const host = await runOn('linux', wantsB(), tasks, () => Promise.resolve(undefined));
        assert.deepEqual({ ran: tags(host.executed), shown: host.shown }, { ran: [], shown: [] });
      });

      it('TB-04 runs the candidate whose arguments match without asking', async () => {
        const tasks = [hostTask('empty', 'process', 'node', []), hostTask('match', 'process', 'node', ['b.js'])];
        const host = await runOn('linux', wantsB(), tasks);
        assert.deepEqual(outcome(host), { picks: 0, ran: ['match'] });
      });

      it('TB-04 asks between shell tasks when one runs no arguments and the other conflicting ones', async () => {
        const e = entry(A, 'build', { type: 'shell', command: 'echo', args: ['b'] });
        const tasks = [hostTask('empty', 'shell', 'echo', []), hostTask('other', 'shell', 'echo', ['a'])];
        const host = await runOn('linux', e, tasks);
        assert.deepEqual(outcome(host), { picks: 1, ran: [] });
      });
    });
  });
});

describe('dispatch: TB-12 matching work grows linearly', () => {
  /** One folder with `n` entries and `n` tasks, every fifth entry without a task. Runs the first entry once. */
  async function coldRun(n: number): Promise<FakeHost> {
    const entries = Array.from({ length: n }, (_, i) => shellEntry(A, `task ${i}`, i));
    const { host, dispatcher } = setup(entries);
    host.tasks = entries.map((e, i) => (i % 5 === 4 ? task(`other ${i}`, `other ${i}`, 'Workspace', A) : task(e.label, e.label, 'Workspace', A)));
    const first = entries[0];
    assert.ok(first);
    await dispatcher.run(first);
    assert.deepEqual(tags(host.executed), ['task 0']);
    return host;
  }

  it('TB-12 reads task names about twice as often when the folder doubles', async () => {
    const small = await coldRun(300);
    const large = await coldRun(600);
    const ratio = large.nameReads / small.nameReads;
    assert.ok(ratio < 3, `name reads went from ${small.nameReads} to ${large.nameReads} (x${ratio.toFixed(2)})`);
  });

  it('TB-12 reads task info about twice as often when the folder doubles', async () => {
    const small = await coldRun(300);
    const large = await coldRun(600);
    const ratio = large.infoCalls / small.infoCalls;
    assert.ok(ratio < 3, `info calls went from ${small.infoCalls} to ${large.infoCalls} (x${ratio.toFixed(2)})`);
  });

  it('TB-12 counts the same reads for the same input', async () => {
    const first = await coldRun(300);
    const second = await coldRun(300);
    assert.deepEqual([second.nameReads, second.infoCalls], [first.nameReads, first.infoCalls]);
  });

  it('TB-12 still logs one warning per entry without a task', async () => {
    const host = await coldRun(300);
    const unmatched = host.onceLines.filter((line) => line.includes('No VS Code task matches'));
    assert.equal(unmatched.length, 60);
    assert.ok(unmatched.some((line) => line.includes('"task 4"') && line.includes(FOLDER_A.name)), unmatched[0]);
    assert.ok(!unmatched.some((line) => line.includes('"task 0"')), 'a matched entry should not be logged');
  });

  it('TB-12 logs an entry whose task only exists in another folder', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build, shellEntry(B, 'lint')]);
    host.tasks = [task('own', 'build', 'Workspace', A), task('lint in alpha', 'lint', 'Workspace', A)];
    await dispatcher.run(build);
    assert.equal(host.onceLines.filter((line) => line.includes('"lint"')).length, 1);
  });

  it('TB-12 logs nothing for a matched entry', async () => {
    const build = shellEntry(A, 'build');
    const { host, dispatcher } = setup([build]);
    host.tasks = [task('own', 'build', 'Workspace', A)];
    await dispatcher.run(build);
    assert.deepEqual(host.onceLines, []);
  });
});

describe('dispatch: TB-12 naming the folders of unmatched entries grows linearly', () => {
  /** Folder key of root `i`. */
  const rootKey = (i: number): string => `file:///roots/r${i}`;
  /** Display name of root `i`, unlike its key so a warning shows which one it used. */
  const rootName = (i: number): string => `root ${i}`;

  /**
   * The loaded entries and the folder list of a window with `roots` folders. Like the services, `folders()` builds
   * every folder descriptor anew on each call and `folderName` searches them. Each read of a descriptor's key or
   * name is counted.
   */
  class FolderListContext implements DispatchContext {
    descriptorReads = 0;

    constructor(
      private readonly list: readonly TaskEntry[],
      private readonly roots: number,
    ) {}

    entries(): readonly TaskEntry[] {
      return this.list;
    }

    settle(): PromiseLike<void> {
      return Promise.resolve();
    }

    folderName(key: string): string {
      return this.folders().find((folder) => folder.key === key)?.name ?? key;
    }

    folders(): readonly FolderInfo[] {
      return Array.from({ length: this.roots }, (_, i) => this.descriptor(i));
    }

    private descriptor(i: number): FolderInfo {
      const count = (): void => {
        this.descriptorReads++;
      };
      return {
        get key() {
          count();
          return rootKey(i);
        },
        get name() {
          count();
          return rootName(i);
        },
        kind: 'folder',
      };
    }
  }

  /** Every root has `build <i>`, which the host has, and `missing <i>`, which it lacks. Runs `build 0` once on a cold cache. */
  async function coldRun(roots: number, extra: TaskEntry[] = []): Promise<{ host: FakeHost; context: FolderListContext }> {
    const entries = [
      ...Array.from({ length: roots }, (_, i) => [shellEntry(rootKey(i), `build ${i}`, 0), shellEntry(rootKey(i), `missing ${i}`, 1)]).flat(),
      ...extra,
    ];
    const host = new FakeHost();
    host.tasks = Array.from({ length: roots }, (_, i) => task(`build ${i}`, `build ${i}`, 'Workspace', rootKey(i)));
    const context = new FolderListContext(entries, roots);
    const first = entries[0];
    assert.ok(first);
    await new TaskDispatcher(host, context).run(first);
    assert.deepEqual(tags(host.executed), ['build 0']);
    return { host, context };
  }

  it('TB-12 reads folder descriptors about twice as often when roots and unmatched entries double together', async () => {
    const small = await coldRun(150);
    const large = await coldRun(300);
    const ratio = large.context.descriptorReads / small.context.descriptorReads;
    assert.ok(ratio < 3, `descriptor reads went from ${small.context.descriptorReads} to ${large.context.descriptorReads} (x${ratio.toFixed(2)})`);
  });

  it('TB-12 counts the same descriptor reads for the same input', async () => {
    const first = await coldRun(150);
    const second = await coldRun(150);
    assert.equal(second.context.descriptorReads, first.context.descriptorReads);
  });

  it('TB-12 keeps the warning text: one line per unmatched entry, naming its folder', async () => {
    const { host } = await coldRun(20);
    const expected = Array.from({ length: 20 }, (_, i) => `No VS Code task matches "missing ${i}" in root ${i}`);
    assert.deepEqual([...host.onceLines].sort(), expected.sort());
  });

  it('TB-12 names a folder the folder list does not have by its key', async () => {
    const { host } = await coldRun(3, [shellEntry('file:///gone', 'orphan', 0)]);
    assert.ok(host.onceLines.includes('No VS Code task matches "orphan" in file:///gone'), host.onceLines.join(' | '));
  });

  it('TB-12 names a folder with a unicode name in its warning', async () => {
    const key = 'file:///roots/%D0%BF%D0%B0%D0%BF%D0%BA%D0%B0';
    const host = new FakeHost();
    const context = new FakeContext([shellEntry(key, 'сборка 🚀', 0)]);
    context.folderName = (k) => (k === key ? 'папка 🚀' : k);
    context.folders = () => [{ key, name: 'папка 🚀', kind: 'folder' }];
    const lone = context.list[0];
    assert.ok(lone);
    await new TaskDispatcher(host, context).run(lone);
    assert.ok(host.onceLines.includes('No VS Code task matches "сборка 🚀" in папка 🚀'), host.onceLines.join(' | '));
  });
});
