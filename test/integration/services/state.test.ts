import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import { taskId } from '../../../src/model';
import {
  alpha,
  callWhileTaskFileKeepsChanging,
  CHANGE_TIMEOUT_MS,
  closeAllEditors,
  Harness,
  InfoMessageStub,
  keyOf,
  type KeptChangingCall,
  ReadFileStub,
  readText,
  sleep,
  tasksJsonUri,
  waitFor,
  withNoteAppended,
  withTaskHidden,
  withTaskObjectReplaced,
  withTaskRenamed,
} from './helpers';

const testId = () => taskId(keyOf(alpha()), 'test');
const buildId = () => taskId(keyOf(alpha()), 'build');

describe('services: pins', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const storedPins = () => harness.memento.get<string[]>(STATE_KEYS.pins);

  it('stores a pinned id in workspaceState', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.deepEqual(storedPins(), [testId()]);
  });

  it('resolves pin() after a view with the new pin', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.ok(harness.core.lastInput()?.statePins.has(testId()), 'the latest input should have the pin');
    assert.equal(services.view, harness.core.lastView());
  });

  it('stores a pin once when pinned twice', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    await services.pin(entry);
    assert.deepEqual(storedPins(), [testId()]);
  });

  it('keeps a pin in a new services instance on the same memento', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    services.dispose();
    const { input } = await harness.startLoaded();
    assert.ok(input.statePins.has(testId()));
  });

  it('removes the pin on unpin() and resolves after a view without it', async () => {
    await harness.memento.update(STATE_KEYS.pins, [testId()]);
    const { services, input } = await harness.startLoaded();
    assert.ok(input.statePins.has(testId()), 'the stored pin should be loaded');
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.unpin(entry);
    assert.deepEqual(storedPins() ?? [], []);
    assert.equal(harness.core.lastInput()?.statePins.has(testId()), false);
  });

  it('keeps an unpin in a new services instance on the same memento', async () => {
    await harness.memento.update(STATE_KEYS.pins, [testId()]);
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.unpin(entry);
    services.dispose();
    const { input } = await harness.startLoaded();
    assert.equal(input.statePins.has(testId()), false);
  });

  it('keeps stored pins of unknown ids when pinning another task', async () => {
    await harness.memento.update(STATE_KEYS.pins, ['gone|task']);
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.deepEqual([...(storedPins() ?? [])].sort(), ['gone|task', testId()].sort());
  });

  it('leaves the pin comment in the file on unpin()', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry?.pinComment, 'alpha build has a pin comment in the fixture');
    const file = tasksJsonUri(alpha()).fsPath;
    const before = await readText(file);
    await services.unpin(entry);
    await sleep(300);
    assert.equal(await readText(file), before);
  });
});

const longId = () => taskId(keyOf(alpha()), 'long');

// A row taken before a saved change: the change is saved and observed, and its reload is held at the read when the
// unpin comes. The services settle first and find the task hidden or gone, so there is nothing they may unpin.
describe('services: unpin of a row whose task is gone or hidden after a saved change', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    harness = new Harness();
    await closeAllEditors();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const storedPins = () => harness.memento.get<string[]>(STATE_KEYS.pins) ?? [];

  /**
   * Services with alpha `long` pinned from the UI. Saves `edit` of alpha's tasks.json, holds its reload at the read,
   * calls `unpin` with the entry from before the save, then lets the read go on. Resolves once `unpin` is done.
   */
  async function unpinDuringPendingReload(edit: (text: string) => string): Promise<{ info: InfoMessageStub }> {
    await harness.memento.update(STATE_KEYS.pins, [longId()]);
    const { services } = await harness.startLoaded();
    const stale = harness.core.entry(longId());
    assert.ok(stale && !stale.hidden, 'the first load should have alpha long, visible');
    const info = new InfoMessageStub(harness.stubs);
    const file = tasksJsonUri(alpha());
    const reads = new ReadFileStub(harness.stubs);
    reads.hold(file);
    await harness.files.write(file.fsPath, edit(await readText(file.fsPath)));
    await waitFor(() => reads.readsOf(file) > 0, CHANGE_TIMEOUT_MS, 'the change should start a held reload of alpha tasks.json');
    // Every watcher gets the same event; this margin lets the services under test start their own held read too.
    await sleep(300);
    const pending = services.unpin(stale);
    await sleep(100);
    reads.release(file);
    await pending;
    return { info };
  }

  const cases: { what: string; edit: (text: string) => string; incomplete?: true }[] = [
    { what: 'hidden in the saved file', edit: (text) => withTaskHidden(text, 'long') },
    { what: 'renamed away in the saved file', edit: (text) => withTaskRenamed(text, 'long') },
    { what: 'missing from a saved file that lost a task object', edit: (text) => withTaskObjectReplaced(text, 'long'), incomplete: true },
  ];

  for (const { what, edit, incomplete } of cases) {
    /** Marks alpha's reads incomplete as the real parser would for this edit. */
    const prepare = (): void => {
      if (incomplete) {
        harness.core.incomplete.add(keyOf(alpha()));
      }
    };

    it(`TB-15: unpin of a task ${what} keeps its stored pin`, async () => {
      prepare();
      await unpinDuringPendingReload(edit);
      assert.deepEqual(storedPins(), [longId()]);
    });

    it(`TB-15: unpin of a task ${what} says it can't unpin it, naming the task`, async () => {
      prepare();
      const { info } = await unpinDuringPendingReload(edit);
      assert.equal(info.messages.length, 1, `one information message: ${JSON.stringify(info.messages)}`);
      assert.ok(info.messages[0]?.startsWith(`Can't unpin "long": `), `the message should name the task: ${info.messages[0] ?? ''}`);
    });

    it(`TB-15: unpin of a task ${what} opens no editor`, async () => {
      prepare();
      await unpinDuringPendingReload(edit);
      await sleep(200);
      assert.deepEqual(
        vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath),
        [],
        'unpin should open nothing when it does nothing',
      );
    });
  }
});

// A change lands during every read the unpin waits for, so the settle stops at its bound with a change still on its
// way. The task may have gained a pin comment or gone in it: the unpin changes nothing and asks the user to try again.
describe('services: unpin while the task file keeps changing', function () {
  this.timeout(90000);
  let harness: Harness;

  beforeEach(async () => {
    harness = new Harness();
    await closeAllEditors();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const storedPins = () => harness.memento.get<string[]>(STATE_KEYS.pins) ?? [];

  /**
   * Services with at most two settle rounds and alpha `long` pinned from the UI. Unpins `long` with its entry from the
   * first load while comment lines keep being saved to alpha's tasks.json. Resolves once the unpin is done.
   */
  async function unpinWhileChanging(): Promise<{ info: InfoMessageStub; outcome: KeptChangingCall }> {
    await harness.memento.update(STATE_KEYS.pins, [longId()]);
    const { services } = await harness.startLoaded(harness.memento, harness.core, { maxSettleRounds: 2 });
    const entry = harness.core.entry(longId());
    assert.ok(entry && !entry.hidden, 'the first load should have alpha long, visible');
    assert.equal(entry.pinComment, undefined, 'alpha long should have no pin comment');
    const info = new InfoMessageStub(harness.stubs);
    const outcome = await callWhileTaskFileKeepsChanging(harness, alpha(), withNoteAppended, () => services.unpin(entry));
    return { info, outcome };
  }

  it('TB-15: with maxSettleRounds 2, an unpin resolves while changes still come', async () => {
    const { outcome } = await unpinWhileChanging();
    assert.ok(outcome.resolvedWhileChanging, `the unpin should stop waiting at the bound (${outcome.changesBeforeResolve} changes saved)`);
  });

  it('TB-15: with maxSettleRounds 2, an unpin that hits the bound keeps the stored pin', async () => {
    await unpinWhileChanging();
    assert.deepEqual(storedPins(), [longId()]);
  });

  it('TB-15: with maxSettleRounds 2, an unpin that hits the bound says the task file kept changing', async () => {
    const { info } = await unpinWhileChanging();
    assert.deepEqual(info.messages, ['Didn\'t unpin "long": its task file kept changing. Unpin it again.']);
  });

  it('TB-15: with maxSettleRounds 2, an unpin that hits the bound opens no editor', async () => {
    await unpinWhileChanging();
    await sleep(200);
    assert.deepEqual(
      vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath),
      [],
      'unpin should open nothing when it does nothing',
    );
  });
});

describe('services: stored state', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  function assertPlainHistory(history: unknown): void {
    assert.ok(typeof history === 'object' && history !== null && !Array.isArray(history), 'history should be a plain object');
    for (const [id, stamp] of Object.entries(history)) {
      assert.ok(typeof stamp === 'number' && Number.isFinite(stamp), `history of ${id} should be a finite number, got ${String(stamp)}`);
    }
  }

  it('reads a null history as a plain object', async () => {
    await harness.memento.update(STATE_KEYS.history, null);
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('reads a string history as a plain object', async () => {
    await harness.memento.update(STATE_KEYS.history, 'not a record');
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('reads an array history as a plain object', async () => {
    await harness.memento.update(STATE_KEYS.history, [1, 2, 3]);
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('keeps only finite numbers in the history', async () => {
    await harness.memento.update(STATE_KEYS.history, { [testId()]: 'yesterday', [buildId()]: null, other: { at: 1 } });
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('passes a valid history as it is', async () => {
    const history = { [testId()]: 1700000000000, [buildId()]: 1700000001000 };
    await harness.memento.update(STATE_KEYS.history, history);
    const { input } = await harness.startLoaded();
    assert.deepEqual({ ...input.history }, history);
  });

  it('reads pins that are not an array as no pins', async () => {
    await harness.memento.update(STATE_KEYS.pins, { [testId()]: true });
    const { input } = await harness.startLoaded();
    assert.deepEqual([...input.statePins], []);
  });

  it('reads a string as no pins', async () => {
    await harness.memento.update(STATE_KEYS.pins, testId());
    const { input } = await harness.startLoaded();
    assert.deepEqual([...input.statePins], []);
  });

  it('keeps only the string ids of stored pins', async () => {
    await harness.memento.update(STATE_KEYS.pins, [testId(), 7, null, { id: buildId() }, buildId()]);
    const { input } = await harness.startLoaded();
    assert.deepEqual([...input.statePins].sort(), [buildId(), testId()].sort());
  });

  it('pins a task when the stored pins were garbage', async () => {
    await harness.memento.update(STATE_KEYS.pins, 'garbage');
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.deepEqual(harness.memento.get<unknown>(STATE_KEYS.pins), [testId()]);
  });
});
