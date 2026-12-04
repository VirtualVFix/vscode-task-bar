import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import type { CoreFunctions } from '../../../src/contracts';
import { parseTaskFile } from '../../../src/core/parse';
import { taskId } from '../../../src/model';
import {
  alpha,
  beta,
  CHANGE_TIMEOUT_MS,
  Harness,
  keyOf,
  LOAD_TIMEOUT_MS,
  readText,
  ReadFileStub,
  RecordingMemento,
  sleep,
  tasksJsonUri,
  terminateAllTasks,
  waitFor,
} from './helpers';

const RUN_TIMEOUT_MS = 8000;

const alphaTest = () => taskId(keyOf(alpha()), 'test');
const alphaBuild = () => taskId(keyOf(alpha()), 'build');
const betaLint = () => taskId(keyOf(beta()), 'lint');
const betaDeploy = () => taskId(keyOf(beta()), 'deploy');
const betaRemoved = () => taskId(keyOf(beta()), 'removed from beta');
const LEFT_FOLDER = taskId('file:///no/such/folder', 'task of a folder that left the workspace');

/** Start times seeded before each test, in two folders, plus ids whose removal is confirmed. */
function seededHistory(): Record<string, number> {
  return {
    [alphaTest()]: 1_700_000_000_000,
    [alphaBuild()]: 1_700_000_100_000,
    [betaLint()]: 1_700_000_200_000,
    [betaRemoved()]: 1_700_000_300_000,
    [LEFT_FOLDER]: 1_700_000_400_000,
  };
}

function storedHistory(memento: vscode.Memento): Record<string, number> {
  return memento.get<Record<string, number>>(STATE_KEYS.history) ?? {};
}

/** Starts a short task named `deploy` in beta from a test source, so VS Code's own tasks.json reading isn't involved. */
async function startBetaDeploy(memento: vscode.Memento): Promise<void> {
  const before = storedHistory(memento)[betaDeploy()];
  const task = new vscode.Task({ type: 'process' }, beta(), 'deploy', 'taskBarTestSource', new vscode.ProcessExecution('node', ['-e', '']), []);
  await vscode.tasks.executeTask(task);
  await waitFor(
    () => {
      const stamp = storedHistory(memento)[betaDeploy()];
      return stamp !== undefined && stamp !== before;
    },
    RUN_TIMEOUT_MS,
    'the history should get the start of beta deploy',
  );
}

/** The alpha part of a history, the part a failed alpha read must not touch. */
function alphaPart(history: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(Object.entries(history).filter(([id]) => id.startsWith(`${keyOf(alpha())}|`)));
}

/** Alpha ids sorted most recent first, the order of the recent sort. */
function recentOrder(history: Readonly<Record<string, number>>): string[] {
  const part = alphaPart(history);
  return Object.keys(part).sort((a, b) => (part[b] ?? 0) - (part[a] ?? 0));
}

describe('services: history while a task file is broken', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    await terminateAllTasks();
    harness = new Harness();
    await harness.memento.update(STATE_KEYS.history, seededHistory());
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** After the repair: alpha's stamps and order are the seeded ones, and the confirmed removals are gone. */
  function assertRecovered(): void {
    const seeded = seededHistory();
    const latest = harness.core.lastInput();
    assert.ok(latest, 'the services should have built a view');
    assert.ok(latest.entries.some((entry) => entry.id === alphaTest()), 'the repaired alpha tasks should be loaded again');
    assert.deepEqual(alphaPart(latest.history), alphaPart(seeded), 'the view should get the original alpha start times');
    assert.deepEqual(recentOrder(latest.history), recentOrder(seeded), 'the recent order of alpha should be the original one');
    const stored = storedHistory(harness.memento);
    assert.deepEqual(alphaPart(stored), alphaPart(seeded), 'the stored alpha start times should be the original ones');
    assert.ok(!(betaRemoved() in stored), 'a task removed from a healthy beta file should still be pruned');
    assert.ok(!(LEFT_FOLDER in stored), 'a folder that left the workspace should still be pruned');
  }

  it('TB-05: keeps alpha history while its tasks.json parses incomplete and a beta task starts', async () => {
    // A malformed file that lost its tasks: the parser says so with `complete: false`.
    harness.core.dropFileTasks.add(keyOf(alpha()));
    harness.core.incomplete.add(keyOf(alpha()));
    const { services } = await harness.startLoaded();
    await startBetaDeploy(harness.memento);
    harness.core.dropFileTasks.delete(keyOf(alpha()));
    harness.core.incomplete.delete(keyOf(alpha()));
    await services.refresh();
    assertRecovered();
  });

  it('TB-05: keeps alpha history while its tasks.json is missing and a beta task starts', async () => {
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    await harness.files.remove(file);
    const { services } = await harness.startLoaded();
    await startBetaDeploy(harness.memento);
    await harness.files.write(file, original);
    await services.refresh();
    assertRecovered();
  });

  it('TB-05: keeps alpha history while its tasks.json can not be read and a beta task starts', async () => {
    const reads = new ReadFileStub(harness.stubs);
    const uri = tasksJsonUri(alpha());
    reads.fail(uri, () => vscode.FileSystemError.NoPermissions(uri));
    const { services } = await harness.startLoaded();
    assert.ok(reads.readsOf(uri) > 0, 'the services should read alpha tasks.json through workspace.fs');
    await startBetaDeploy(harness.memento);
    reads.heal(uri);
    await services.refresh();
    assertRecovered();
  });

  it('TB-05: keeps alpha history while parsing its tasks.json throws and a beta task starts', async () => {
    harness.core.throwOnParse.add(keyOf(alpha()));
    const { services } = await harness.startLoaded();
    await startBetaDeploy(harness.memento);
    harness.core.throwOnParse.delete(keyOf(alpha()));
    await services.refresh();
    assertRecovered();
  });

  it('TB-05: keeps alpha history through a JSON syntax error read by the real parser', async () => {
    // Needs the parser to fill `complete` (section H, G6) as well as the pruning fix.
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    // Cut the file inside the first task: the text ends without closing the array or the root object.
    await harness.files.write(file, original.slice(0, original.indexOf('"type": "shell"')));
    const core: CoreFunctions = { parseTaskFile, buildView: harness.core.buildView };
    const { services } = harness.start(harness.memento, core);
    await services.ready;
    await startBetaDeploy(harness.memento);
    await harness.files.write(file, original);
    await services.refresh();
    assertRecovered();
  });

  it('prunes a task removed from a healthy file and a folder that left the workspace', async () => {
    await harness.startLoaded();
    await startBetaDeploy(harness.memento);
    const stored = storedHistory(harness.memento);
    assert.deepEqual(
      { removed: betaRemoved() in stored, left: LEFT_FOLDER in stored, alpha: alphaPart(stored) },
      { removed: false, left: false, alpha: alphaPart(seededHistory()) },
    );
  });
});

describe('services: task starts during the first load', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    await terminateAllTasks();
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** The fixture's alpha task named `label`, as VS Code knows it. */
  async function alphaTask(label: string): Promise<vscode.Task> {
    const tasks = await vscode.tasks.fetchTasks();
    const task = tasks.find(
      (t) => t.name === label && t.source === 'Workspace' && typeof t.scope === 'object' && t.scope.uri.toString() === keyOf(alpha()),
    );
    assert.ok(task, `VS Code should know the fixture task alpha ${label}`);
    return task;
  }

  /** Runs `task` and resolves after it started and ended. Resolves with the time the start event arrived. */
  async function runToEnd(task: vscode.Task): Promise<number> {
    let startedAt: number | undefined;
    let ended = false;
    const isIt = (execution: vscode.TaskExecution) => execution.task.name === task.name && execution.task.source === task.source;
    const listeners = [
      vscode.tasks.onDidStartTask((event) => {
        if (isIt(event.execution) && startedAt === undefined) {
          startedAt = Date.now();
        }
      }),
      vscode.tasks.onDidEndTask((event) => {
        if (isIt(event.execution)) {
          ended = true;
        }
      }),
    ];
    try {
      await vscode.tasks.executeTask(task);
      await waitFor(() => ended, RUN_TIMEOUT_MS, `${task.name} should start and end`);
    } finally {
      for (const listener of listeners) {
        listener.dispose();
      }
    }
    assert.ok(startedAt !== undefined, `the start of ${task.name} should have been seen`);
    return startedAt;
  }

  /** Starts the services with alpha's tasks.json read held open. Resolves once the read began. */
  async function startHeld(memento: vscode.Memento): Promise<{ release: () => Promise<void>; isReady: () => boolean }> {
    const reads = new ReadFileStub(harness.stubs);
    const uri = tasksJsonUri(alpha());
    reads.hold(uri);
    const { services } = harness.start(memento);
    let ready = false;
    void services.ready.then(() => {
      ready = true;
    });
    await waitFor(() => reads.readsOf(uri) > 0, LOAD_TIMEOUT_MS, 'the first load should start reading alpha tasks.json');
    return {
      release: async () => {
        reads.release(uri);
        await services.ready;
      },
      isReady: () => ready,
    };
  }

  function historyWritesOf(memento: RecordingMemento, id: string): number {
    return memento.writes.filter((write) => {
      const value = write.value;
      return write.key === STATE_KEYS.history && typeof value === 'object' && value !== null && id in value;
    }).length;
  }

  it('TB-06: records a start that arrives during the first load once, with its own start time', async () => {
    const memento = new RecordingMemento();
    const task = await alphaTask('build');
    const load = await startHeld(memento);
    const beforeRun = Date.now();
    const seenAt = await runToEnd(task);
    assert.equal(load.isReady(), false, 'the first load should still wait for alpha tasks.json');
    await sleep(500);
    const releasedAt = Date.now();
    await load.release();
    const stamp = await waitFor(
      () => storedHistory(memento)[alphaBuild()],
      CHANGE_TIMEOUT_MS,
      'the history should get the start of alpha build after the first load',
    );
    assert.ok(stamp >= beforeRun && stamp <= seenAt + 100, `start time ${stamp} should be when alpha build started (${seenAt})`);
    assert.ok(stamp < releasedAt, `start time ${stamp} should be before the first load ended (${releasedAt})`);
    await sleep(500);
    assert.equal(historyWritesOf(memento, alphaBuild()), 1, 'the start of alpha build should be written once');
  });

  it('TB-06: leaves a task in no task file out of the history replayed after the first load', async () => {
    const memento = new RecordingMemento();
    const known = await alphaTask('build');
    const unknown = new vscode.Task(
      { type: 'process' },
      alpha(),
      'not in any task file',
      'taskBarTestSource',
      new vscode.ProcessExecution('node', ['-e', '']),
      [],
    );
    const load = await startHeld(memento);
    await runToEnd(unknown);
    await runToEnd(known);
    await load.release();
    await waitFor(() => storedHistory(memento)[alphaBuild()], CHANGE_TIMEOUT_MS, 'the known start should be replayed after the first load');
    await sleep(300);
    assert.ok(!(taskId(keyOf(alpha()), 'not in any task file') in storedHistory(memento)), 'a task in no task file should stay out of the history');
  });

  it('TB-06: does not mark a task running after it ended during the first load', async () => {
    const task = await alphaTask('build');
    const load = await startHeld(harness.memento);
    await runToEnd(task);
    await load.release();
    const latest = harness.core.lastInput();
    assert.equal(latest?.running.has(alphaBuild()), false);
  });
});

/** A memento whose next history write rejects once it is armed, as a full or broken storage would. */
class FailingOnceMemento extends RecordingMemento {
  private armed = false;

  arm(): void {
    this.armed = true;
  }

  override update(key: string, value: unknown): Thenable<void> {
    if (this.armed && key === STATE_KEYS.history) {
      this.armed = false;
      return Promise.reject(new Error('storage is full'));
    }
    return super.update(key, value);
  }
}

describe('services: a failed history write', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    await terminateAllTasks();
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('logs a failed history write once and still records the next start', async () => {
    const memento = new FailingOnceMemento();
    await harness.startLoaded(memento);
    memento.arm();
    const task = new vscode.Task({ type: 'process' }, beta(), 'deploy', 'taskBarTestSource', new vscode.ProcessExecution('node', ['-e', '']), []);
    await vscode.tasks.executeTask(task);
    await waitFor(
      () => harness.window.linesWith('error', 'Could not save the task history').length > 0,
      RUN_TIMEOUT_MS,
      'the failed history write should be logged',
    );
    assert.equal(storedHistory(memento)[betaDeploy()], undefined, 'the failed write should leave no start time');
    await terminateAllTasks();
    await startBetaDeploy(memento);
    assert.equal(harness.window.linesWith('error', 'Could not save the task history').length, 1, 'the failure should be logged once');
  });
});
