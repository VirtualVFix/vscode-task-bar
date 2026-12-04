import * as assert from 'node:assert/strict';
import { StartBuffer, type TaskStart } from '../../src/integration/startBuffer';
import { taskId } from '../../src/model';
import { FOLDER_A, FOLDER_B } from './helpers';

const alphaTest = taskId(FOLDER_A.key, 'test');
const alphaLong = taskId(FOLDER_A.key, 'long');
const betaLint = taskId(FOLDER_B.key, 'lint');
const unknown = taskId(FOLDER_A.key, 'not in any task file');

/** A buffer whose first load already ended: what the services have after startup. */
function afterFirstLoad(): StartBuffer {
  const buffer = new StartBuffer();
  buffer.release(new Set([alphaTest]));
  return buffer;
}

const added = taskId(FOLDER_A.key, 'added after startup');
const addedToo = taskId(FOLDER_B.key, 'also added after startup');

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

  it('TB-06: does not hold a start after release when no reload is outstanding, so the caller records it', () => {
    const buffer = new StartBuffer();
    buffer.release(new Set());
    assert.equal(buffer.hold({ id: alphaTest, startedAt: 1000 }, false), false);
    assert.deepEqual(buffer.release(new Set([alphaTest])), []);
  });

  it('TB-06: does not hold a start after release when the caller says nothing about a reload', () => {
    const buffer = new StartBuffer();
    buffer.release(new Set());
    assert.equal(buffer.hold({ id: alphaTest, startedAt: 1000 }), false);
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

  describe('TB-06 starts during a later reload', () => {
    it('TB-06: holds a start before the first load ends even when no reload is flagged', () => {
      const buffer = new StartBuffer();
      assert.equal(buffer.hold({ id: alphaTest, startedAt: 1000 }, false), true);
    });

    it('TB-06: holds a start after a release while a reload is outstanding', () => {
      const buffer = afterFirstLoad();
      assert.equal(buffer.hold({ id: added, startedAt: 5000 }, true), true);
    });

    it('TB-06: returns a start held during a reload from the next release, with its own start time', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      assert.deepEqual(buffer.release(new Set([alphaTest, added])), [{ id: added, startedAt: 5000 }]);
    });

    it('TB-06: returns a start held during a reload only once', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      const first = buffer.release(new Set([added]));
      const second = buffer.release(new Set([added]));
      assert.deepEqual({ first: first.length, second: second.length }, { first: 1, second: 0 });
    });

    it('TB-06: returns the starts held during one reload in arrival order, each with its own time', () => {
      const buffer = afterFirstLoad();
      const starts: TaskStart[] = [
        { id: addedToo, startedAt: 7000 },
        { id: added, startedAt: 5000 },
        { id: added, startedAt: 6000 },
      ];
      for (const start of starts) {
        buffer.hold(start, true);
      }
      assert.deepEqual(buffer.release(new Set([added, addedToo])), starts);
    });

    it('TB-06: holds again for each of several reloads', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      const first = buffer.release(new Set([added]));
      buffer.hold({ id: addedToo, startedAt: 6000 }, true);
      const second = buffer.release(new Set([added, addedToo]));
      assert.deepEqual({ first, second }, { first: [{ id: added, startedAt: 5000 }], second: [{ id: addedToo, startedAt: 6000 }] });
    });

    it('TB-06: drops a start held during a reload when the reload does not know its task', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: unknown, startedAt: 5000 }, true);
      buffer.hold({ id: added, startedAt: 5001 }, true);
      assert.deepEqual(buffer.release(new Set([alphaTest, added])), [{ id: added, startedAt: 5001 }]);
    });

    it('TB-06: does not bring back a dropped start in a later release', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: unknown, startedAt: 5000 }, true);
      buffer.release(new Set([alphaTest]));
      assert.deepEqual(buffer.release(new Set([alphaTest, unknown])), []);
    });

    it('TB-06: stops holding once the reload is released and no other reload is outstanding', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      buffer.release(new Set([added]));
      assert.equal(buffer.hold({ id: addedToo, startedAt: 6000 }, false), false);
    });
  });

  describe('TB-06 starts of tasks a later reload may find', () => {
    it('TB-06: keeps a held start of an unknown task when the release keeps unknown starts', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      assert.deepEqual(buffer.release(new Set([alphaTest]), true), []);
      assert.deepEqual(buffer.release(new Set([alphaTest, added])), [{ id: added, startedAt: 5000 }]);
    });

    it('TB-06: returns the known starts at once when the release keeps unknown ones', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: alphaTest, startedAt: 5000 }, true);
      buffer.hold({ id: added, startedAt: 5001 }, true);
      assert.deepEqual(buffer.release(new Set([alphaTest]), true), [{ id: alphaTest, startedAt: 5000 }]);
    });

    it('TB-06: returns a known start only once when the release keeps unknown ones', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: alphaTest, startedAt: 5000 }, true);
      buffer.hold({ id: added, startedAt: 5001 }, true);
      buffer.release(new Set([alphaTest]), true);
      assert.deepEqual(buffer.release(new Set([alphaTest, added])), [{ id: added, startedAt: 5001 }]);
    });

    it('TB-06: returns a kept start from the release whose load knows its task, with its own start time', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      buffer.release(new Set([alphaTest]), true);
      assert.deepEqual(buffer.release(new Set([alphaTest, added]), true), [{ id: added, startedAt: 5000 }]);
    });

    it('TB-06: returns a kept start only once', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      buffer.release(new Set([alphaTest]), true);
      const first = buffer.release(new Set([added]), true);
      const second = buffer.release(new Set([added]), true);
      assert.deepEqual({ first: first.length, second: second.length }, { first: 1, second: 0 });
    });

    it('TB-06: keeps an unknown start through several releases until a load knows its task', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      buffer.release(new Set([alphaTest]), true);
      buffer.release(new Set([alphaTest]), true);
      assert.deepEqual(buffer.release(new Set([added])), [{ id: added, startedAt: 5000 }]);
    });

    it('TB-06: returns kept starts and starts held later in arrival order, each with its own time', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      buffer.hold({ id: addedToo, startedAt: 5500 }, true);
      buffer.release(new Set([alphaTest]), true);
      buffer.hold({ id: added, startedAt: 6000 }, true);
      assert.deepEqual(buffer.release(new Set([added, addedToo])), [
        { id: added, startedAt: 5000 },
        { id: addedToo, startedAt: 5500 },
        { id: added, startedAt: 6000 },
      ]);
    });

    it('TB-06: keeps two unknown starts of one task, each with its own time', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: added, startedAt: 5000 }, true);
      buffer.hold({ id: added, startedAt: 6000 }, true);
      buffer.release(new Set([alphaTest]), true);
      assert.deepEqual(buffer.release(new Set([added])), [
        { id: added, startedAt: 5000 },
        { id: added, startedAt: 6000 },
      ]);
    });

    it('TB-06: drops a kept start at a release that does not keep unknown starts', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: unknown, startedAt: 5000 }, true);
      buffer.release(new Set([alphaTest]), true);
      assert.deepEqual(buffer.release(new Set([alphaTest]), false), []);
      assert.deepEqual(buffer.release(new Set([alphaTest, unknown])), []);
    });

    it('TB-06: drops an unknown start when the release is told not to keep it', () => {
      const buffer = afterFirstLoad();
      buffer.hold({ id: unknown, startedAt: 5000 }, true);
      buffer.hold({ id: added, startedAt: 5001 }, true);
      assert.deepEqual(buffer.release(new Set([added]), false), [{ id: added, startedAt: 5001 }]);
      assert.deepEqual(buffer.release(new Set([added, unknown])), []);
    });

    it('TB-06: keeps a start held before the first load ends when that load does not know its task and keeps unknown starts', () => {
      const buffer = new StartBuffer();
      buffer.hold({ id: added, startedAt: 1000 });
      assert.deepEqual(buffer.release(new Set([alphaTest]), true), []);
      assert.deepEqual(buffer.release(new Set([alphaTest, added])), [{ id: added, startedAt: 1000 }]);
    });

    it('TB-06: stops holding new starts after the first release even when it kept unknown ones', () => {
      const buffer = new StartBuffer();
      buffer.hold({ id: added, startedAt: 1000 });
      buffer.release(new Set([alphaTest]), true);
      assert.equal(buffer.holding, false);
      assert.equal(buffer.hold({ id: addedToo, startedAt: 2000 }, false), false);
    });

    it('TB-06: keeps an unknown start with a unicode label', () => {
      const buffer = afterFirstLoad();
      const id = taskId(FOLDER_A.key, 'тест 🚀 ünï');
      buffer.hold({ id, startedAt: 5000 }, true);
      buffer.release(new Set([alphaTest]), true);
      assert.deepEqual(buffer.release(new Set([id])), [{ id, startedAt: 5000 }]);
    });
  });
});
