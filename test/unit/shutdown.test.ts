import * as assert from 'node:assert/strict';
import { settleWithin, SHUTDOWN_BUDGET_MS } from '../../src/core/shutdown';

/** Resolves after `ms` milliseconds. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('settleWithin', () => {
  it('TB-31: gives settled for a promise that resolves within the budget', async () => {
    assert.equal(await settleWithin(sleep(10), 1000), 'settled');
  });

  it('TB-31: gives settled for a promise that has already resolved', async () => {
    assert.equal(await settleWithin(Promise.resolve('done'), 50), 'settled');
  });

  it('TB-31: gives timedOut for a promise that never resolves', async () => {
    assert.equal(await settleWithin(new Promise<never>(() => undefined), 20), 'timedOut');
  });

  it('TB-31: gives timedOut no earlier than the budget', async () => {
    const started = Date.now();
    await settleWithin(new Promise<never>(() => undefined), 50);
    assert.ok(Date.now() - started >= 45, `timed out after ${Date.now() - started} ms`);
  });

  it('TB-31: gives timedOut for a promise that resolves only after the budget', async () => {
    assert.equal(await settleWithin(sleep(200), 20), 'timedOut');
  });

  it('TB-31: gives settled, without rejecting, for a promise that rejects', async () => {
    const failed = Promise.reject(new Error('storage is full'));
    assert.equal(await settleWithin(failed, 1000), 'settled');
  });

  it('TB-31: gives settled for a promise that rejects within the budget after a while', async () => {
    const failing = sleep(10).then(() => {
      throw new Error('storage is full');
    });
    assert.equal(await settleWithin(failing, 1000), 'settled');
  });

  it('TB-31: has a shutdown budget of 4000 ms', () => {
    assert.equal(SHUTDOWN_BUDGET_MS, 4000);
  });
});
