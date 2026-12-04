// Status item ids and the keep/recreate plan of the task buttons. No `vscode` import, so unit tests can check it.

/**
 * The status bar item id of a task's button at the place VS Code remembers for it.
 * Every `@` of the task id is doubled, so the `@` before a priority in a fallback id is always the last, odd one:
 * `build@98` can't be taken for the fallback of `build`. An id without `@` stays as it was, so a button the user
 * hid in the status bar menu stays hidden. `%` is kept, because folder URIs carry it.
 */
export function buttonItemId(prefix: string, taskId: string): string {
  // After doubling, every run of `@` in a primary id has even length. A fallback id appends `@<priority>` to a
  // primary id, so the run of `@` right before its digits is odd. No primary id can equal a fallback id, and an
  // id without `@` is unchanged, so the buttons users hid stay hidden.
  return `${prefix}.task.${taskId.replaceAll('@', '@@')}`;
}

/** The id a button gets when VS Code hands back another priority for `buttonItemId`: that id, `@`, the priority. */
export function buttonFallbackId(prefix: string, taskId: string, priority: number): string {
  return `${buttonItemId(prefix, taskId)}@${priority}`;
}

/** What the plan needs of a button on screen: its task and its index in the status bar. */
export interface PlacedTask {
  readonly taskId: string;
  readonly index: number;
}

/** Which buttons stay and which go. */
export interface ButtonPlan<T extends PlacedTask> {
  /** Per new index: the old button to keep there, or undefined to create one. */
  readonly keep: readonly (T | undefined)[];
  /** Old buttons not kept, in their old order. Dispose them before creating new ones. */
  readonly dispose: readonly T[];
}

/** Keeps a button whose task stays at the same index and recreates the rest. One pass over each list. */
export function planButtons<T extends PlacedTask>(placed: readonly T[], next: readonly string[]): ButtonPlan<T> {
  // The first button of a task wins, like a scan from the front would.
  const byTask = new Map<string, T>();
  for (const button of placed) {
    if (!byTask.has(button.taskId)) {
      byTask.set(button.taskId, button);
    }
  }
  const kept = new Set<T>();
  const keep = next.map((taskId, index) => {
    const existing = byTask.get(taskId);
    if (existing?.index !== index) {
      return undefined;
    }
    kept.add(existing);
    return existing;
  });
  return { keep, dispose: placed.filter((button) => !kept.has(button)) };
}
