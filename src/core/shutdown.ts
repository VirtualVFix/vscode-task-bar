/** How long deactivation waits for history writes that are still running, in milliseconds. */
export const SHUTDOWN_BUDGET_MS = 4000;

/**
 * Waits for `promise`, but not longer than `ms`. A rejection counts as settled and never throws, so a failing write
 * can't block or break shutdown.
 */
export function settleWithin(promise: Promise<unknown>, ms: number): Promise<'settled' | 'timedOut'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('timedOut'), ms);
    const done = (): void => {
      clearTimeout(timer);
      resolve('settled');
    };
    promise.then(done, done);
  });
}
