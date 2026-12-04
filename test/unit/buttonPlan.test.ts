import * as assert from 'node:assert/strict';
import { taskId } from '../../src/model';
import { buttonFallbackId, buttonItemId, planButtons, type PlacedTask } from '../../src/ui/buttonPlan';
import { FOLDER_A, FOLDER_B } from './helpers';

const A = FOLDER_A.key;

/** Buttons on screen for `ids`, each at its position. */
function placedOf(ids: readonly string[]): PlacedTask[] {
  return ids.map((id, index) => ({ taskId: id, index }));
}

/** Buttons on screen that count every read of their `taskId`. */
function countingPlaced(ids: readonly string[]): { placed: PlacedTask[]; reads: () => number } {
  let reads = 0;
  const placed = ids.map(
    (id, index) =>
      new Proxy<PlacedTask>(
        { taskId: id, index },
        {
          get(target, property, receiver) {
            if (property === 'taskId') {
              reads += 1;
            }
            return Reflect.get(target, property, receiver) as unknown;
          },
        },
      ),
  );
  return { placed, reads: () => reads };
}

/** `n` distinct task ids in FOLDER_A. */
function idsOf(n: number): string[] {
  return Array.from({ length: n }, (_, i) => taskId(A, `task${i}`));
}

/** How many old task ids the plan reads for `n` buttons moved by `reorder`. */
function readsFor(n: number, reorder: (ids: string[]) => string[]): number {
  const ids = idsOf(n);
  const { placed, reads } = countingPlaced(ids);
  planButtons(placed, reorder([...ids]));
  return reads();
}

describe('button plan', () => {
  describe('TB-12 linear comparison', () => {
    const SCENARIOS: Readonly<Record<string, (ids: string[]) => string[]>> = {
      'an unchanged order': (ids) => ids,
      'a reversed order': (ids) => ids.reverse(),
      'the last button moved to the front': (ids) => [...ids.slice(-1), ...ids.slice(0, -1)],
      'a new button in front of all others': (ids) => [taskId(A, 'new'), ...ids],
    };

    for (const [name, reorder] of Object.entries(SCENARIOS)) {
      it(`TB-12: reads the old task ids about twice as often for twice the buttons, with ${name}`, () => {
        const small = readsFor(500, reorder);
        const large = readsFor(1000, reorder);
        const ratio = large / Math.max(1, small);
        assert.ok(ratio < 3, `reads ${small} at 500 buttons and ${large} at 1000, ratio ${ratio.toFixed(2)}`);
      });
    }

    it('TB-12: reads each old task id a bounded number of times', () => {
      const n = 1000;
      const reads = readsFor(n, (ids) => ids.reverse());
      assert.ok(reads <= 4 * n, `reads ${reads} for ${n} buttons`);
    });
  });

  describe('TB-12 same plan as before', () => {
    const [a, b, c] = idsOf(3) as [string, string, string];

    it('keeps every button when the order is unchanged', () => {
      const placed = placedOf([a, b, c]);
      const plan = planButtons(placed, [a, b, c]);
      assert.deepEqual(plan.keep, placed);
      plan.keep.forEach((button, i) => assert.equal(button, placed[i]));
      assert.deepEqual(plan.dispose, []);
    });

    it('keeps the existing buttons and creates the new one when a task is added at the end', () => {
      const placed = placedOf([a, b]);
      const plan = planButtons(placed, [a, b, c]);
      assert.equal(plan.keep[0], placed[0]);
      assert.equal(plan.keep[1], placed[1]);
      assert.equal(plan.keep[2], undefined);
      assert.equal(plan.keep.length, 3);
      assert.deepEqual(plan.dispose, []);
    });

    it('recreates the buttons whose index changed and keeps the one that stayed', () => {
      const placed = placedOf([a, b, c]);
      const plan = planButtons(placed, [a, c, b]);
      assert.equal(plan.keep[0], placed[0]);
      assert.equal(plan.keep[1], undefined);
      assert.equal(plan.keep[2], undefined);
      assert.deepEqual(plan.dispose, [placed[1], placed[2]]);
    });

    it('recreates the rest when the first task goes away', () => {
      const placed = placedOf([a, b]);
      const plan = planButtons(placed, [b]);
      assert.deepEqual(plan.keep, [undefined]);
      assert.deepEqual(plan.dispose, [placed[0], placed[1]]);
    });

    it('disposes the button of a removed task and keeps the ones before it', () => {
      const placed = placedOf([a, b, c]);
      const plan = planButtons(placed, [a, b]);
      assert.equal(plan.keep[0], placed[0]);
      assert.equal(plan.keep[1], placed[1]);
      assert.deepEqual(plan.dispose, [placed[2]]);
    });

    it('creates every button when none is on screen', () => {
      const plan = planButtons([], [a, b]);
      assert.deepEqual(plan.keep, [undefined, undefined]);
      assert.deepEqual(plan.dispose, []);
    });

    it('disposes every button when the view has none', () => {
      const placed = placedOf([a, b]);
      const plan = planButtons(placed, []);
      assert.deepEqual(plan.keep, []);
      assert.deepEqual(plan.dispose, placed);
    });

    it('keeps apart tasks with the same label in different folders', () => {
      const alphaBuild = taskId(A, 'build');
      const betaBuild = taskId(FOLDER_B.key, 'build');
      const placed = placedOf([alphaBuild, betaBuild]);
      const plan = planButtons(placed, [betaBuild, alphaBuild]);
      assert.deepEqual(plan.keep, [undefined, undefined]);
      assert.deepEqual(plan.dispose, placed);
    });
  });

  describe('TB-13 status item ids', () => {
    const PREFIX = 'taskBar';
    /** Priorities a button can get: 99 for the first, going down, below zero past 100 buttons. */
    const PRIORITIES = Array.from({ length: 121 }, (_, i) => 105 - i);

    /** Task ids that a raw `@` or `%` would make collide. */
    const TRICKY_IDS = [
      taskId(A, 'build'),
      taskId(A, 'build@98'),
      taskId(A, 'build@98@97'),
      taskId(A, 'build@'),
      taskId(A, 'build%40'),
      taskId(A, 'build%4098'),
      taskId(A, 'build%2540'),
      taskId(A, '%'),
      taskId(A, '@'),
      taskId(A, '%25'),
      taskId(A, '%40'),
      taskId(A, '@@'),
      taskId(A, ''),
      taskId(A, 'сборка@1'),
      taskId(A, 'build@-1'),
      taskId('file:///c%3A/work', 'build'),
      taskId('file:///c%253A/work', 'build'),
      taskId('$workspace', 'build@98'),
    ];

    it('TB-13: gives build and build@98 in one folder primary ids that differ', () => {
      assert.notEqual(buttonItemId(PREFIX, taskId(A, 'build')), buttonItemId(PREFIX, taskId(A, 'build@98')));
    });

    it('TB-13: never gives the fallback id of build to the button of build@98 in the same folder', () => {
      const other = buttonItemId(PREFIX, taskId(A, 'build@98'));
      for (const priority of PRIORITIES) {
        assert.notEqual(buttonFallbackId(PREFIX, taskId(A, 'build'), priority), other, `priority ${priority}`);
      }
    });

    it('TB-13: never gives the fallback id of build@98 to a fallback of build', () => {
      for (const p of PRIORITIES) {
        for (const q of PRIORITIES) {
          assert.notEqual(buttonFallbackId(PREFIX, taskId(A, 'build@98'), p), buttonFallbackId(PREFIX, taskId(A, 'build'), q), `${p}, ${q}`);
        }
      }
    });

    it('TB-13: has @ in a primary id only in runs of even length', () => {
      for (const id of TRICKY_IDS) {
        const runs = buttonItemId(PREFIX, id).match(/@+/g) ?? [];
        assert.ok(
          runs.every((run) => run.length % 2 === 0),
          buttonItemId(PREFIX, id),
        );
      }
    });

    it('TB-13: makes a fallback id the primary id, @ and the priority', () => {
      for (const id of TRICKY_IDS) {
        for (const priority of [99, 0, -3]) {
          assert.equal(buttonFallbackId(PREFIX, id, priority), `${buttonItemId(PREFIX, id)}@${priority}`);
        }
      }
    });

    it('TB-13: never gives two tasks the same id, primary or fallback', () => {
      const owners = new Map<string, string>();
      for (const id of TRICKY_IDS) {
        const own = [buttonItemId(PREFIX, id), ...PRIORITIES.map((p) => buttonFallbackId(PREFIX, id, p))];
        for (const itemId of own) {
          const owner = owners.get(itemId);
          assert.ok(owner === undefined || owner === id, `${JSON.stringify(itemId)} belongs to ${JSON.stringify(owner)} and ${JSON.stringify(id)}`);
          owners.set(itemId, id);
        }
      }
    });

    it('TB-13: never gives one task the same id at two places', () => {
      const id = taskId(A, 'build@98');
      const all = [buttonItemId(PREFIX, id), ...PRIORITIES.map((p) => buttonFallbackId(PREFIX, id, p))];
      assert.equal(new Set(all).size, all.length);
    });

    it('TB-13: doubles @ and keeps % as it is in the task id part', () => {
      assert.equal(buttonItemId(PREFIX, taskId(A, 'a%b@c')), `taskBar.task.${A}|a%b@@c`);
      assert.equal(buttonItemId(PREFIX, taskId(A, 'build@98')), `taskBar.task.${A}|build@@98`);
      assert.equal(buttonItemId(PREFIX, taskId(A, '@@')), `taskBar.task.${A}|@@@@`);
      assert.equal(buttonItemId(PREFIX, taskId(A, 'build%40')), `taskBar.task.${A}|build%40`);
    });

    // The user hides a button in VS Code's status bar menu by its item id, so an id without @ must not change.
    for (const id of [
      taskId(A, 'build'),
      taskId('file:///c%3A/work', 'build'),
      taskId('file:///Users/me/my%20project', 'build'),
      taskId('file:///work/100%25', 'a%b'),
      taskId(A, 'test (unit) [fast]'),
      taskId(A, 'сборка "🚀" | x'),
      taskId('$workspace', 'deploy'),
      taskId('file:///Users/me/proj', 'a b~c'),
    ]) {
      it(`TB-13: keeps the id of ${JSON.stringify(id)}, which has no @, as it was`, () => {
        assert.equal(buttonItemId(PREFIX, id), `taskBar.task.${id}`);
        assert.equal(buttonFallbackId(PREFIX, id, 97), `taskBar.task.${id}@97`);
      });
    }

    it('TB-13: puts the prefix in front of the id', () => {
      assert.ok(buttonItemId('test', taskId(A, 'build')).startsWith('test.task.'));
    });
  });
});
