// Task starts seen before the first load. No `vscode` import, so the unit tests can load it.

/** A task start the services saw: the task's id and when it started, ms since epoch. */
export interface TaskStart {
  id: string;
  startedAt: number;
}

/** Holds task starts until the first load ends, so a start of a task not read yet isn't lost. */
export class StartBuffer {
  private held: TaskStart[] | undefined = [];

  /** True until `release` is called. */
  get holding(): boolean {
    return this.held !== undefined;
  }

  /** Keeps `start` until `release`. Returns false after `release`: the caller records the start itself. */
  hold(start: TaskStart): boolean {
    if (this.held === undefined) {
      return false;
    }
    this.held.push(start);
    return true;
  }

  /**
   * Stops holding. Returns the held starts of `knownIds` in arrival order, each with its own start time.
   * Starts of other ids are dropped. Later calls return an empty list.
   */
  release(knownIds: ReadonlySet<string>): TaskStart[] {
    const held = this.held ?? [];
    this.held = undefined;
    return held.filter((start) => knownIds.has(start.id));
  }
}
