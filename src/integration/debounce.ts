/** Delay before a burst of triggers (file events, editor switches, task events) becomes one rebuild. */
export const DEBOUNCE_MS = 150;

/** Runs `action` once, `delayMs` after the last `schedule()`. */
export class Debouncer {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(
    private readonly action: () => void,
    private readonly delayMs: number = DEBOUNCE_MS,
  ) {}

  /** Starts the wait again. Does nothing after `dispose()`. */
  schedule(): void {
    if (this.disposed) {
      return;
    }
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.action();
    }, this.delayMs);
  }

  /** Drops the pending run, if any. */
  cancel(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /** Cancels the pending run and ignores later `schedule()` calls. */
  dispose(): void {
    this.disposed = true;
    this.cancel();
  }
}
