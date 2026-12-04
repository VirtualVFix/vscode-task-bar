import * as assert from 'node:assert/strict';
import { StartBuffer, type TaskStart } from '../../src/integration/startBuffer';
import { taskId } from '../../src/model';
import { FOLDER_A, FOLDER_B } from './helpers';

const alphaTest = taskId(FOLDER_A.key, 'test');
const alphaLong = taskId(FOLDER_A.key, 'long');
const betaLint = taskId(FOLDER_B.key, 'lint');
const unknown = taskId(FOLDER_A.key, 'not in any task file');

describe('StartBuffer', () => {
  it('TB-06: holds a start before the first load ends', () => {
    const buffer = new StartBuffer();
    assert.equal(buffer.hold({ id: alphaTest, startedAt: 1000 }), true);
  });

  it('TB-06: is holding until released', () => {
    const buffer = new StartBuffer();
    assert.equal(buffer.holding, true);
    buffer.release(new Set());
    assert.equal(buffer.holding, false);
  });

  it('TB-06: returns a held start of a known task with its own start time', () => {
    const buffer = new StartBuffer();
    buffer.hold({ id: alphaTest, startedAt: 1000 });
    assert.deepEqual(buffer.release(new Set([alphaTest])), [{ id: alphaTest, startedAt: 1000 }]);
  });

  it('TB-06: drops a held start of an unknown task and keeps the known one', () => {
    const buffer = new StartBuffer();
    buffer.hold({ id: unknown, startedAt: 1000 });
    buffer.hold({ id: alphaTest, startedAt: 1001 });
    assert.deepEqual(buffer.release(new Set([alphaTest])), [{ id: alphaTest, startedAt: 1001 }]);
  });

  it('TB-06: returns held starts in arrival order', () => {
    const buffer = new StartBuffer();
    const starts: TaskStart[] = [
      { id: betaLint, startedAt: 3000 },
      { id: alphaTest, startedAt: 1000 },
      { id: alphaLong, startedAt: 2000 },
    ];
    for (const start of starts) {
      buffer.hold(start);
    }
    assert.deepEqual(buffer.release(new Set([alphaTest, alphaLong, betaLint])), starts);
  });

  it('TB-06: returns two starts of one task, each with its own time', () => {
    const buffer = new StartBuffer();
    buffer.hold({ id: alphaTest, startedAt: 1000 });
    buffer.hold({ id: alphaTest, startedAt: 2000 });
    assert.deepEqual(buffer.release(new Set([alphaTest])), [
      { id: alphaTest, startedAt: 1000 },
      { id: alphaTest, startedAt: 2000 },
    ]);
  });

  it('TB-06: returns the held starts only once', () => {
    const buffer = new StartBuffer();
    buffer.hold({ id: alphaTest, startedAt: 1000 });
    const first = buffer.release(new Set([alphaTest]));
    const second = buffer.release(new Set([alphaTest]));
    assert.deepEqual({ first: first.length, second: second.length }, { first: 1, second: 0 });
  });

  it('does not hold a start after release, so the caller records it', () => {
    const buffer = new StartBuffer();
    buffer.release(new Set());
    assert.equal(buffer.hold({ id: alphaTest, startedAt: 1000 }), false);
    assert.deepEqual(buffer.release(new Set([alphaTest])), []);
  });

  it('releases nothing when nothing was held', () => {
    assert.deepEqual(new StartBuffer().release(new Set([alphaTest])), []);
  });

  it('TB-06: keeps a start with a unicode label', () => {
    const buffer = new StartBuffer();
    const id = taskId(FOLDER_A.key, 'тест 🚀');
    buffer.hold({ id, startedAt: 1000 });
    assert.deepEqual(buffer.release(new Set([id])), [{ id, startedAt: 1000 }]);
  });
});
