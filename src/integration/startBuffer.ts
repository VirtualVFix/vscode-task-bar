// Task starts seen while the task files are not loaded yet. No `vscode` import, so the unit tests can load it.

/** A task start the services saw: the task's id and when it started, ms since epoch. */
export interface TaskStart {
  id: string;
  startedAt: number;
}

/** Holds task starts until a load ends, so a start of a task not read yet isn't lost. */
export class StartBuffer {
  private held: TaskStart[] = [];
  private released = false;

  /** True until the first `release`. */
  get holding(): boolean {
    return !this.released;
  }

  /**
   * Keeps `start` until the next `release`. That is always so before the first release, and after it only while a
   * reload of the task files is outstanding. Returns false when not held: the caller records the start itself.
   */
  hold(start: TaskStart, reloadOutstanding = false): boolean {
    if (this.released && !reloadOutstanding) {
      return false;
    }
    this.held.push(start);
    return true;
  }

  /**
   * Returns the held starts of `knownIds` in arrival order, each with its own start time, and removes them. Starts
   * of other ids stay held for the next release when `keepUnknown` is set (a later reload may still find their
   * task), else they are dropped. Call it after every load.
   */
  release(knownIds: ReadonlySet<string>, keepUnknown = false): TaskStart[] {
    const known = this.held.filter((start) => knownIds.has(start.id));
    this.held = keepUnknown ? this.held.filter((start) => !knownIds.has(start.id)) : [];
    this.released = true;
    return known;
  }
}
