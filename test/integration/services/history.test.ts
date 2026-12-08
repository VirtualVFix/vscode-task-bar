import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import type { CoreFunctions, TaskBarServices } from '../../../src/contracts';
import { parseTaskFile } from '../../../src/core/parse';
import { createServices, stopServices } from '../../../src/integration';
import { taskId } from '../../../src/model';
import {
  alpha,
  beta,
  CHANGE_TIMEOUT_MS,
  fakeContext,
  FakeLogChannel,
  Harness,
  keyOf,
  LOAD_TIMEOUT_MS,
  readText,
  ReadFileStub,
  RecordingMemento,
  sleep,
  type Stubs,
  tasksJsonUri,
  terminateAllTasks,
  waitFor,
  withAddedTask,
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

/**
 * Holds reads of `uri` like `ReadFileStub.hold`, but each read returns the file as it was on disk when the read
 * began. So a held load reads the content of its time while the test writes a newer one. Reads, holds and releases
 * go through the returned stub.
 */
function snapshotReads(stubs: Stubs, uri: vscode.Uri): ReadFileStub {
  const disk = vscode.workspace.fs;
  const reads = new ReadFileStub(stubs);
  const held = vscode.workspace.fs;
  const fs: vscode.FileSystem = {
    stat: (target) => held.stat(target),
    readDirectory: (target) => held.readDirectory(target),
    createDirectory: (target) => held.createDirectory(target),
    readFile: async (target) => {
      if (target.toString() !== uri.toString()) {
        return held.readFile(target);
      }
      const snapshot = await disk.readFile(target);
      await held.readFile(target);
      return snapshot;
    },
    writeFile: (target, content) => held.writeFile(target, content),
    delete: (target, options) => held.delete(target, options),
    rename: (source, target, options) => held.rename(source, target, options),
    copy: (source, target, options) => held.copy(source, target, options),
    isWritableFileSystem: (scheme) => held.isWritableFileSystem(scheme),
  };
  stubs.define(vscode.workspace, 'fs', fs);
  return reads;
}

/** Writes `text` to the tasks.json of `folder` and resolves once a file watcher saw the change, plus a margin. */
async function writeSeen(harness: Harness, folder: vscode.WorkspaceFolder, text: string): Promise<void> {
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '.vscode/tasks.json'));
  let seen = false;
  const listeners = [watcher.onDidChange(() => (seen = true)), watcher.onDidCreate(() => (seen = true))];
  try {
    await harness.files.write(tasksJsonUri(folder).fsPath, text);
    await waitFor(() => seen, CHANGE_TIMEOUT_MS, 'a file watcher should see the change of tasks.json');
    // The services' watcher gets the same event; give it time to mark the file for a reload.
    await sleep(300);
  } finally {
    for (const disposable of [...listeners, watcher]) {
      disposable.dispose();
    }
  }
}

/** How many history writes include `id`. */
function historyWritesOf(memento: RecordingMemento, id: string): number {
  return memento.writes.filter((write) => {
    const value = write.value;
    return write.key === STATE_KEYS.history && typeof value === 'object' && value !== null && id in value;
  }).length;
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

  it('TB-05: keeps both folders\' history through an alpha tasks.json whose root is an array, read by the real parser', async () => {
    // Valid JSON that isn't a task file, as a hand edit or a tool can leave it for a moment: its tasks only look gone.
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    await harness.files.write(file, '[]\n');
    const core: CoreFunctions = { parseTaskFile, buildView: harness.core.buildView };
    const { services } = harness.start(harness.memento, core);
    await services.ready;
    await startBetaDeploy(harness.memento);
    assert.deepEqual(alphaPart(storedHistory(harness.memento)), alphaPart(seededHistory()), 'the beta start should leave alpha\'s start times alone');
    await harness.files.write(file, original);
    await services.refresh();
    assertRecovered();
    assert.equal(storedHistory(harness.memento)[betaLint()], seededHistory()[betaLint()], 'beta lint should keep its original start time');
  });

  /** Every alpha `test` task object, the fixture's and its ignored duplicate, as a regular expression. */
  const ALPHA_TEST_OBJECT = /\{\s*"label": "test",[^{}]*\}/g;

  it('TB-05: keeps alpha test history through a non-object member in its place, read by the real parser', async () => {
    // An external edit leaves a number where the task object was, for a moment. Both `test` objects go, so no
    // duplicate takes the id over.
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    const broken = original.replace(ALPHA_TEST_OBJECT, '42');
    assert.ok(!broken.includes('"label": "test"'), 'both alpha test objects should become a number');
    await harness.files.write(file, broken);
    const core: CoreFunctions = { parseTaskFile, buildView: harness.core.buildView };
    const { services } = harness.start(harness.memento, core);
    await services.ready;
    await startBetaDeploy(harness.memento);
    await harness.files.write(file, original);
    await services.refresh();
    assertRecovered();
  });

  it('TB-05: still lists the valid siblings of a non-object member, read by the real parser', async () => {
    const file = tasksJsonUri(alpha()).fsPath;
    await harness.files.write(file, (await readText(file)).replace(ALPHA_TEST_OBJECT, '42'));
    const core: CoreFunctions = { parseTaskFile, buildView: harness.core.buildView };
    const { services } = harness.start(harness.memento, core);
    await services.ready;
    const ids = (harness.core.lastInput()?.entries ?? []).map((entry) => entry.id);
    assert.ok(ids.includes(alphaBuild()), `alpha build should still show: ${ids.join(', ')}`);
    assert.ok(!ids.includes(alphaTest()), 'the number is no task');
  });

  it('TB-05: still prunes a task really deleted from a healthy file, read by the real parser', async () => {
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    // Deletes both `test` objects with their separating commas, so the file stays valid JSON with comments.
    const deleted = original
      .replace(/\{\s*"label": "test",[^{}]*\},/, '')
      .replace(/\},(\s*)\{\s*"label": "test",[^{}]*\}/, '}$1');
    assert.ok(!deleted.includes('"label": "test"'), 'both alpha test objects should be deleted');
    await harness.files.write(file, deleted);
    const core: CoreFunctions = { parseTaskFile, buildView: harness.core.buildView };
    const { services } = harness.start(harness.memento, core);
    await services.ready;
    await startBetaDeploy(harness.memento);
    const stored = storedHistory(harness.memento);
    assert.ok(!(alphaTest() in stored), 'a confirmed deletion should still prune the task history');
    assert.equal(stored[alphaBuild()], seededHistory()[alphaBuild()], 'alpha build should keep its start time');
  });

  it('TB-05: prunes a task removed from a healthy file and a folder that left the workspace, read by the real parser', async () => {
    const core: CoreFunctions = { parseTaskFile, buildView: harness.core.buildView };
    const { services } = harness.start(harness.memento, core);
    await services.ready;
    await startBetaDeploy(harness.memento);
    const stored = storedHistory(harness.memento);
    assert.deepEqual(
      { removed: betaRemoved() in stored, left: LEFT_FOLDER in stored, alpha: alphaPart(stored) },
      { removed: false, left: false, alpha: alphaPart(seededHistory()) },
    );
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

  it('TB-06: records once a start during the first load of a task only the next load finds, when a file change made that load due', async () => {
    const label = 'added during the first load';
    const id = taskId(keyOf(alpha()), label);
    const memento = new RecordingMemento();
    const uri = tasksJsonUri(alpha());
    const original = await readText(uri.fsPath);
    const reads = snapshotReads(harness.stubs, uri);
    reads.hold(uri);
    const { services } = harness.start(memento);
    // The first load reads alpha tasks.json without the task, and waits.
    await waitFor(() => reads.readsOf(uri) > 0, LOAD_TIMEOUT_MS, 'the first load should start reading alpha tasks.json');
    await writeSeen(harness, alpha(), withAddedTask(original, label));
    const beforeRun = Date.now();
    const seenAt = await runToEnd(new vscode.Task({ type: 'process' }, alpha(), label, 'taskBarTestSource', new vscode.ProcessExecution('node', ['-e', '']), []));
    const releasedAt = Date.now();
    reads.release(uri);
    await services.ready;
    const stamp = await waitFor(
      () => storedHistory(memento)[id],
      CHANGE_TIMEOUT_MS,
      'the history should get the start after the load that finds the task',
    );
    assert.ok(stamp >= beforeRun && stamp <= seenAt + 100, `start time ${stamp} should be when the task started (${seenAt})`);
    assert.ok(stamp < releasedAt, `start time ${stamp} should be before the first load ended (${releasedAt})`);
    await sleep(500);
    assert.equal(historyWritesOf(memento, id), 1, 'the start should be written once');
  });
});

describe('services: task starts during a reload after startup', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    await terminateAllTasks();
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const ADDED_LABEL = 'added after startup';
  const alphaAdded = () => taskId(keyOf(alpha()), ADDED_LABEL);

  /** A short task in alpha from a test source, so VS Code's own tasks.json reading isn't involved. */
  function alphaTestSourceTask(name: string): vscode.Task {
    return new vscode.Task({ type: 'process' }, alpha(), name, 'taskBarTestSource', new vscode.ProcessExecution('node', ['-e', '']), []);
  }

  /**
   * Starts the services and waits for the first load. Then adds a task named `added after startup` to alpha's
   * tasks.json and holds the reload that the change starts at its read. Resolves once that read began.
   */
  async function startThenHoldReload(memento: vscode.Memento): Promise<{ release: () => void }> {
    const reads = new ReadFileStub(harness.stubs);
    const uri = tasksJsonUri(alpha());
    await harness.startLoaded(memento);
    const readsBefore = reads.readsOf(uri);
    reads.hold(uri);
    const original = await readText(uri.fsPath);
    await harness.files.write(uri.fsPath, withAddedTask(original, ADDED_LABEL));
    await waitFor(() => reads.readsOf(uri) > readsBefore, CHANGE_TIMEOUT_MS, 'the change should start a reload of alpha tasks.json');
    return { release: () => reads.release(uri) };
  }

  it('TB-06: records a start of a task added after startup, delivered while the reload is held, once with its own start time', async () => {
    const memento = new RecordingMemento();
    const reload = await startThenHoldReload(memento);
    const beforeRun = Date.now();
    const seenAt = await runToEnd(alphaTestSourceTask(ADDED_LABEL));
    await sleep(500);
    const releasedAt = Date.now();
    reload.release();
    const stamp = await waitFor(
      () => storedHistory(memento)[alphaAdded()],
      CHANGE_TIMEOUT_MS,
      'the history should get the start of the added task after the reload',
    );
    assert.ok(stamp >= beforeRun && stamp <= seenAt + 100, `start time ${stamp} should be when the added task started (${seenAt})`);
    assert.ok(stamp < releasedAt, `start time ${stamp} should be before the reload ended (${releasedAt})`);
    await sleep(500);
    assert.equal(historyWritesOf(memento, alphaAdded()), 1, 'the start of the added task should be written once');
  });

  it('TB-06: leaves a task in no task file out of the history replayed after a reload', async () => {
    const memento = new RecordingMemento();
    const reload = await startThenHoldReload(memento);
    await runToEnd(alphaTestSourceTask('not in any task file'));
    await runToEnd(alphaTestSourceTask(ADDED_LABEL));
    reload.release();
    await waitFor(() => storedHistory(memento)[alphaAdded()], CHANGE_TIMEOUT_MS, 'the added task should be replayed after the reload');
    await sleep(300);
    assert.ok(!(taskId(keyOf(alpha()), 'not in any task file') in storedHistory(memento)), 'a task in no task file should stay out of the history');
  });

  it('TB-06: records a start of an already loaded task during a held reload once, with its own start time', async () => {
    const memento = new RecordingMemento();
    const reload = await startThenHoldReload(memento);
    const beforeRun = Date.now();
    const seenAt = await runToEnd(alphaTestSourceTask('build'));
    reload.release();
    const stamp = await waitFor(() => storedHistory(memento)[alphaBuild()], CHANGE_TIMEOUT_MS, 'the history should get the start of alpha build');
    assert.ok(stamp >= beforeRun && stamp <= seenAt + 100, `start time ${stamp} should be when alpha build started (${seenAt})`);
    await sleep(500);
    assert.equal(historyWritesOf(memento, alphaBuild()), 1, 'the start of alpha build should be written once');
  });

  it('TB-06: records once a start of a task that a held reload does not find and the next reload does', async () => {
    const memento = new RecordingMemento();
    const uri = tasksJsonUri(alpha());
    const original = await readText(uri.fsPath);
    const reads = snapshotReads(harness.stubs, uri);
    await harness.startLoaded(memento);
    // Reload B: a change without the new task. Its read takes the file as it is now, then waits.
    const readsBefore = reads.readsOf(uri);
    reads.hold(uri);
    await harness.files.write(uri.fsPath, `${original}\n`);
    await waitFor(() => reads.readsOf(uri) > readsBefore, CHANGE_TIMEOUT_MS, 'the change should start reload B of alpha tasks.json');
    // Reload C is due: the file now has the task, which B will not see.
    await writeSeen(harness, alpha(), withAddedTask(original, ADDED_LABEL));
    const beforeRun = Date.now();
    const seenAt = await runToEnd(alphaTestSourceTask(ADDED_LABEL));
    await sleep(500);
    const releasedAt = Date.now();
    reads.release(uri);
    const stamp = await waitFor(
      () => storedHistory(memento)[alphaAdded()],
      CHANGE_TIMEOUT_MS,
      'the history should get the start of the added task after reload C',
    );
    assert.ok(stamp >= beforeRun && stamp <= seenAt + 100, `start time ${stamp} should be when the added task started (${seenAt})`);
    assert.ok(stamp < releasedAt, `start time ${stamp} should be before reload B ended (${releasedAt})`);
    await sleep(500);
    assert.equal(historyWritesOf(memento, alphaAdded()), 1, 'the start of the added task should be written once');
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

/** A memento that holds the next history write open, once armed, until `release()`. */
class HeldHistoryMemento extends RecordingMemento {
  private armed = false;
  private open: (() => void) | undefined;
  /** True once a history write is held. */
  held = false;

  /** Holds the next history write. */
  holdNextHistoryWrite(): void {
    this.armed = true;
  }

  /** Lets the held write go on. */
  release(): void {
    this.open?.();
  }

  override update(key: string, value: unknown): Thenable<void> {
    if (!this.armed || key !== STATE_KEYS.history) {
      return super.update(key, value);
    }
    this.armed = false;
    this.held = true;
    const opened = new Promise<void>((resolve) => {
      this.open = resolve;
    });
    return opened.then(() => super.update(key, value));
  }
}

/** A log channel whose `warn` throws `failure` once `throwOnWarn` is set. */
class WarnThrowingChannel extends FakeLogChannel {
  throwOnWarn = false;

  constructor(
    name: string,
    private readonly failure: Error,
  ) {
    super(name);
  }

  override warn(message: string, ...args: unknown[]): void {
    super.warn(message, ...args);
    if (this.throwOnWarn) {
      throw this.failure;
    }
  }
}

/** The services' drain promise (TB-31). Fails the test when the services don't offer one. */
function drainedOf(services: TaskBarServices): Promise<void> {
  const { drained } = services;
  assert.ok(drained instanceof Promise, 'the services should offer a `drained` promise for deactivate() to return');
  return drained;
}

describe('services: history writes queued when the services are disposed', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    await terminateAllTasks();
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /**
   * Starts a short test-source task `name` in `folder`. Resolves with the time its start event arrived, once the task
   * has also ended. Waiting for the end matters: VS Code names an execution by the task's definition alone, so a task
   * with the same definition that starts while the first one's execution is still known reuses that execution, and its
   * start event then carries the first task's name.
   */
  async function startSeen(folder: vscode.WorkspaceFolder, name: string): Promise<number> {
    let seenAt: number | undefined;
    let ended = false;
    const isIt = (execution: vscode.TaskExecution) => execution.task.name === name && execution.task.source === 'taskBarTestSource';
    const listeners = [
      vscode.tasks.onDidStartTask((event) => {
        if (isIt(event.execution) && seenAt === undefined) {
          seenAt = Date.now();
        }
      }),
      vscode.tasks.onDidEndTask((event) => {
        if (isIt(event.execution)) {
          ended = true;
        }
      }),
    ];
    try {
      await vscode.tasks.executeTask(new vscode.Task({ type: 'process' }, folder, name, 'taskBarTestSource', new vscode.ProcessExecution('node', ['-e', '']), []));
      const startedAt = await waitFor(() => seenAt, RUN_TIMEOUT_MS, `${name} should start`);
      await waitFor(() => ended, RUN_TIMEOUT_MS, `${name} should end`);
      return startedAt;
    } finally {
      for (const listener of listeners) {
        listener.dispose();
      }
    }
  }

  /** When a start was recorded: after the test started it, and at most a little after its start event. */
  interface StartWindow {
    readonly before: number;
    readonly seenAt: number;
  }

  /**
   * Loads services on a memento that holds the first history write: the start of alpha `build`. Starts beta `deploy`,
   * which queues behind it, then stops the services with `stop` (`dispose()` by default). The held write is still
   * open when this resolves.
   */
  async function disposeWithQueuedStart(stop: (services: TaskBarServices) => void = (services) => services.dispose()): Promise<{
    memento: HeldHistoryMemento;
    services: TaskBarServices;
    build: StartWindow;
    deploy: StartWindow;
    events: () => number;
  }> {
    const memento = new HeldHistoryMemento();
    harness.stubs.onRestore(() => memento.release());
    const { services } = await harness.startLoaded(memento);
    let events = 0;
    services.onDidChangeView(() => (events += 1));
    memento.holdNextHistoryWrite();
    const buildBefore = Date.now();
    const buildSeen = await startSeen(alpha(), 'build');
    await waitFor(() => memento.held, RUN_TIMEOUT_MS, 'the history write of alpha build should be held');
    const deployBefore = Date.now();
    const deploySeen = await startSeen(beta(), 'deploy');
    // The services' listener ran before ours, so the start is queued; the margin is for safety.
    await sleep(100);
    stop(services);
    const disposedEvents = events;
    return {
      memento,
      services,
      build: { before: buildBefore, seenAt: buildSeen },
      deploy: { before: deployBefore, seenAt: deploySeen },
      events: () => events - disposedEvents,
    };
  }

  function assertStampIn(stamp: number | undefined, window: StartWindow, what: string): void {
    assert.ok(stamp !== undefined, `${what} should have a start time`);
    assert.ok(stamp >= window.before && stamp <= window.seenAt + 100, `${what}: ${stamp} should be when it started (${window.seenAt})`);
  }

  it('TB-31: both starts are in the history read by services reopened after the held write ends', async () => {
    const { memento, build, deploy } = await disposeWithQueuedStart();
    memento.release();
    await waitFor(() => storedHistory(memento)[betaDeploy()], CHANGE_TIMEOUT_MS, 'the start queued behind the held write should be saved');
    const { input } = await harness.startLoaded(memento);
    assertStampIn(input.history[alphaBuild()], build, 'alpha build');
    assertStampIn(input.history[betaDeploy()], deploy, 'beta deploy');
  });

  it('TB-31: drained waits for the held write and the start queued behind it', async () => {
    const { memento, services, build, deploy } = await disposeWithQueuedStart();
    const drained = drainedOf(services);
    const early = await Promise.race([drained.then(() => 'drained' as const), sleep(300).then(() => 'pending' as const)]);
    assert.equal(early, 'pending', 'drained should wait while a history write is held');
    memento.release();
    await drained;
    const stored = storedHistory(memento);
    assertStampIn(stored[alphaBuild()], build, 'alpha build');
    assertStampIn(stored[betaDeploy()], deploy, 'beta deploy');
  });

  it('TB-31: the promise of stopServices waits for the held write and the start queued behind it', async () => {
    const stopping: { promise?: Promise<void> } = {};
    const { memento, build, deploy } = await disposeWithQueuedStart((services) => {
      stopping.promise = stopServices(services);
    });
    const stopped = stopping.promise;
    assert.ok(stopped, 'stopServices should return a promise');
    const early = await Promise.race([stopped.then(() => 'stopped' as const), sleep(300).then(() => 'pending' as const)]);
    assert.equal(early, 'pending', 'stopServices should wait while a history write is held');
    memento.release();
    await stopped;
    const stored = storedHistory(memento);
    assertStampIn(stored[alphaBuild()], build, 'alpha build');
    assertStampIn(stored[betaDeploy()], deploy, 'beta deploy');
  });

  it('TB-31: fires no view event and builds no view while the queued writes finish after dispose', async () => {
    const { memento, events } = await disposeWithQueuedStart();
    const builds = harness.core.viewInputs.length;
    memento.release();
    await waitFor(() => storedHistory(memento)[alphaBuild()], CHANGE_TIMEOUT_MS, 'the held write should end');
    await sleep(500);
    assert.equal(events(), 0, 'no view event after dispose');
    assert.equal(harness.core.viewInputs.length, builds, 'no rebuild after dispose');
  });

  describe('a history write that never ends', () => {
    /** The shutdown budget the tests inject, far below the real one. */
    const BUDGET_MS = 200;
    /** How much later than the budget `drained` may resolve. */
    const SLACK_MS = 1000;

    /**
     * Services with a `BUDGET_MS` budget on a memento whose history write for alpha `build` never ends (until teardown),
     * disposed while that write hangs. Resolves with the services and when they were disposed.
     */
    async function disposeWithHangingWrite(beforeDispose: () => void = () => undefined): Promise<{ services: TaskBarServices; disposedAt: number }> {
      const memento = new HeldHistoryMemento();
      harness.stubs.onRestore(() => memento.release());
      const builds = harness.core.viewInputs.length;
      const services = createServices(fakeContext(memento), harness.core, { shutdownBudgetMs: BUDGET_MS });
      try {
        await services.ready;
        await waitFor(() => harness.core.viewInputs.length > builds, LOAD_TIMEOUT_MS, 'the services should build a first view');
        memento.holdNextHistoryWrite();
        await startSeen(alpha(), 'build');
        await waitFor(() => memento.held, RUN_TIMEOUT_MS, 'the history write of alpha build should hang');
      } finally {
        beforeDispose();
        services.dispose();
      }
      return { services, disposedAt: Date.now() };
    }

    /** Makes the output channels the services create throw `error` from `warn` once `arm()` is called. */
    function stubWarnThrowingChannel(error: Error): { arm: () => void } {
      const channels: WarnThrowingChannel[] = [];
      harness.stubs.replace(vscode.window, 'createOutputChannel', (name: string, _options?: string | { log: true }) => {
        const channel = new WarnThrowingChannel(name, error);
        channels.push(channel);
        return channel;
      });
      return {
        arm: () => {
          for (const channel of channels) {
            channel.throwOnWarn = true;
          }
        },
      };
    }

    it('TB-31: drained resolves within the shutdown budget when the log channel throws on the budget warning', async () => {
      const channel = stubWarnThrowingChannel(new Error('channel warn failed'));
      const { services, disposedAt } = await disposeWithHangingWrite(channel.arm);
      const outcome = await Promise.race([
        drainedOf(services).then(
          () => 'drained' as const,
          () => 'rejected' as const,
        ),
        sleep(BUDGET_MS + SLACK_MS).then(() => 'still waiting' as const),
      ]);
      assert.equal(outcome, 'drained', `drained should resolve within ${BUDGET_MS} ms plus ${SLACK_MS} ms of slack`);
      assert.ok(Date.now() - disposedAt <= BUDGET_MS + SLACK_MS, `drained took ${Date.now() - disposedAt} ms`);
    });

    it('TB-31: a log channel that throws on the budget warning leaves no unhandled rejection', async () => {
      const error = new Error('channel warn failed');
      const unhandled: unknown[] = [];
      const listener = (reason: unknown): void => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', listener);
      harness.stubs.onRestore(() => process.off('unhandledRejection', listener));
      const channel = stubWarnThrowingChannel(error);
      const { services } = await disposeWithHangingWrite(channel.arm);
      await Promise.race([drainedOf(services), sleep(BUDGET_MS + SLACK_MS)]);
      // Node reports an unhandled rejection after the microtasks of the turn it happened in.
      await sleep(100);
      assert.ok(!unhandled.includes(error), 'the channel failure should not end in an unhandled rejection');
    });

    it('TB-31: drained resolves within the injected shutdown budget when a history write never ends', async () => {
      const { services, disposedAt } = await disposeWithHangingWrite();
      const outcome = await Promise.race([
        drainedOf(services).then(() => 'drained' as const),
        sleep(BUDGET_MS + SLACK_MS).then(() => 'still waiting' as const),
      ]);
      assert.equal(outcome, 'drained', `drained should resolve within ${BUDGET_MS} ms plus ${SLACK_MS} ms of slack`);
      assert.ok(Date.now() - disposedAt <= BUDGET_MS + SLACK_MS, `drained took ${Date.now() - disposedAt} ms`);
    });

    it('TB-31: logs how many history writes are left when the shutdown budget runs out', async () => {
      const { services } = await disposeWithHangingWrite();
      await Promise.race([drainedOf(services), sleep(BUDGET_MS + SLACK_MS)]);
      const lines = harness.window.anyLinesWith('history').filter((line) => /\b1\b/.test(line.message));
      assert.equal(
        lines.length,
        1,
        `one log line should say 1 history write is left: ${JSON.stringify(harness.window.lines.map((line) => line.message))}`,
      );
    });
  });
});
