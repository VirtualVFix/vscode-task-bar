import * as assert from 'node:assert/strict';
import { STATE_KEYS } from '../../src/constants';
import { historyIdsToKeep } from '../../src/integration/history';
import { addPin, readHistory, readPins, recordStart, removePin } from '../../src/integration/storedState';
import { StartBuffer } from '../../src/integration/startBuffer';
import { taskId } from '../../src/model';
import { FOLDER_A, FOLDER_B } from './helpers';

/** The Memento type, taken from the module so this file doesn't import `vscode`. */
type Memento = Parameters<typeof readPins>[0];

/** A Memento backed by a Map. Values go through JSON like the real one, and every write is counted. */
class FakeMemento implements Memento {
  private readonly values = new Map<string, string>();
  /** Every update, in order, as stored. */
  readonly writes: { key: string; value: unknown }[] = [];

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
    this.writes.push({ key, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) });
    return Promise.resolve();
  }
}

const alphaTest = taskId(FOLDER_A.key, 'test');
const alphaBuild = taskId(FOLDER_A.key, 'build');
const betaLint = taskId(FOLDER_B.key, 'lint');
const betaGone = taskId(FOLDER_B.key, 'removed from beta');
const leftFolder = taskId('file:///ws/gamma', 'task');

describe('storedState: pins', () => {
  it('reads no pins from an empty memento', () => {
    assert.deepEqual(readPins(new FakeMemento()), []);
  });

  it('keeps only the string ids of stored pins', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.pins, [alphaTest, 7, null, { id: alphaBuild }, betaLint]);
    assert.deepEqual(readPins(memento), [alphaTest, betaLint]);
  });

  it('reads pins that are not a list as no pins', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.pins, alphaTest);
    assert.deepEqual(readPins(memento), []);
  });

  it('adds a pin once', async () => {
    const memento = new FakeMemento();
    await addPin(memento, alphaTest);
    await addPin(memento, alphaTest);
    assert.deepEqual(readPins(memento), [alphaTest]);
  });

  it('keeps a pin of an unknown id when adding another', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.pins, [leftFolder]);
    await addPin(memento, alphaTest);
    assert.deepEqual(readPins(memento), [leftFolder, alphaTest]);
  });

  it('removes only the given pin', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.pins, [alphaTest, betaLint]);
    await removePin(memento, alphaTest);
    assert.deepEqual(readPins(memento), [betaLint]);
  });
});

describe('storedState: history', () => {
  it('reads an empty history from an empty memento', () => {
    assert.deepEqual(readHistory(new FakeMemento()), {});
  });

  it('keeps only finite numbers under string keys', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, { [alphaTest]: 5, [alphaBuild]: 'yesterday', [betaLint]: null });
    assert.deepEqual(readHistory(memento), { [alphaTest]: 5 });
  });

  it('reads a history that is a list as empty', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, [1, 2]);
    assert.deepEqual(readHistory(memento), {});
  });

  it('records the given start time, not the clock', async () => {
    const memento = new FakeMemento();
    await recordStart(memento, alphaTest, new Set([alphaTest]), 1234);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 1234 });
  });

  it('replaces the start time of a task that started before', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, { [alphaTest]: 1 });
    await recordStart(memento, alphaTest, new Set([alphaTest]), 2);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 2 });
  });

  it('prunes ids outside the kept set when it writes', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, { [betaGone]: 1, [leftFolder]: 2 });
    await recordStart(memento, betaLint, new Set([betaLint]), 3);
    assert.deepEqual(readHistory(memento), { [betaLint]: 3 });
  });

  it('TB-05: keeps the stamps of an unconfirmed folder when a task of another folder starts', async () => {
    const memento = new FakeMemento();
    const seeded = { [alphaTest]: 100, [alphaBuild]: 200, [betaGone]: 300, [leftFolder]: 400 };
    await memento.update(STATE_KEYS.history, seeded);
    // Alpha's file failed to read, so no alpha task is loaded. Beta is healthy and only has lint.
    const known = new Set([betaLint]);
    const keep = historyIdsToKeep(Object.keys(readHistory(memento)), known, [FOLDER_A.key]);
    await recordStart(memento, betaLint, new Set([...known, ...keep]), 500);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 100, [alphaBuild]: 200, [betaLint]: 500 });
  });

  it('TB-05: keeps the recent order of an unconfirmed folder through two writes', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, { [alphaTest]: 100, [alphaBuild]: 200 });
    const known = new Set([betaLint]);
    for (const now of [300, 400]) {
      const keep = historyIdsToKeep(Object.keys(readHistory(memento)), known, [FOLDER_A.key]);
      await recordStart(memento, betaLint, new Set([...known, ...keep]), now);
    }
    const history = readHistory(memento);
    const alphaOrder = [alphaTest, alphaBuild].sort((a, b) => (history[b] ?? 0) - (history[a] ?? 0));
    assert.deepEqual(alphaOrder, [alphaBuild, alphaTest]);
    assert.deepEqual(history, { [alphaTest]: 100, [alphaBuild]: 200, [betaLint]: 400 });
  });

  it('TB-06: records each start replayed after the first load once, with its own time', async () => {
    const memento = new FakeMemento();
    const buffer = new StartBuffer();
    buffer.hold({ id: alphaTest, startedAt: 1000 });
    buffer.hold({ id: leftFolder, startedAt: 1100 });
    const known = new Set([alphaTest, betaLint]);
    for (const start of buffer.release(known)) {
      await recordStart(memento, start.id, known, start.startedAt);
    }
    for (const start of buffer.release(known)) {
      await recordStart(memento, start.id, known, start.startedAt);
    }
    assert.deepEqual(readHistory(memento), { [alphaTest]: 1000 });
    assert.equal(memento.writes.filter((write) => write.key === STATE_KEYS.history).length, 1);
  });

  it('TB-06: keeps the newer start time when an older replayed start of the same task is recorded after it', async () => {
    const memento = new FakeMemento();
    await recordStart(memento, alphaTest, new Set([alphaTest]), 2000);
    await recordStart(memento, alphaTest, new Set([alphaTest]), 1000, true);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 2000 });
  });

  it('TB-06: keeps a stored newer start time when an older replayed start is recorded', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, { [alphaTest]: 2000, [betaLint]: 1500 });
    await recordStart(memento, alphaTest, new Set([alphaTest, betaLint]), 1000, true);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 2000, [betaLint]: 1500 });
  });

  it('TB-06: a live start writes its own time even when the stored time is later', async () => {
    const memento = new FakeMemento();
    await memento.update(STATE_KEYS.history, { [alphaTest]: 2000 });
    await recordStart(memento, alphaTest, new Set([alphaTest]), 1000);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 1000 });
  });

  it('TB-06: still records an older start of another task', async () => {
    const memento = new FakeMemento();
    await recordStart(memento, alphaTest, new Set([alphaTest, betaLint]), 2000);
    await recordStart(memento, betaLint, new Set([alphaTest, betaLint]), 1000);
    assert.deepEqual(readHistory(memento), { [alphaTest]: 2000, [betaLint]: 1000 });
  });

  it('TB-06: keeps the time of a start recorded at once when an older held start of the task is replayed after it', async () => {
    const memento = new FakeMemento();
    const buffer = new StartBuffer();
    buffer.release(new Set([alphaTest]));
    const known = new Set([alphaTest]);
    // Held while a reload was outstanding, then the task loaded and started again before the replay.
    buffer.hold({ id: alphaTest, startedAt: 5000 }, true);
    await recordStart(memento, alphaTest, known, 6000);
    for (const start of buffer.release(known)) {
      await recordStart(memento, start.id, known, start.startedAt, true);
    }
    assert.deepEqual(readHistory(memento), { [alphaTest]: 6000 });
  });
});
