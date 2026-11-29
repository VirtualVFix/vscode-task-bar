import * as vscode from 'vscode';
import type { Logger } from '../contracts';
import type { TaskEntry } from '../model';
import { errorMessage } from './errorMessage';
import { folderKeyOfScope, pickTask } from './matching';

/** What the runner needs to know about the loaded task files. */
export interface RunnerContext {
  /** Every loaded entry, hidden ones included. */
  entries(): readonly TaskEntry[];
  /** Display name of a folder key, for messages. */
  folderName(key: string): string;
}

/** Runs entries as VS Code tasks. `fetchTasks()` is only called from here, and only when a task runs. */
export class TaskRunner {
  private readonly cache = new Map<string, vscode.Task[]>();
  /** A fetch that started before a drop must not fill the cache: its result may be stale. */
  private clearCount = 0;
  private readonly folderDrops = new Map<string, number>();
  /** The fetch in progress, shared by concurrent runs. */
  private inflight: Promise<Map<string, vscode.Task[]> | undefined> | undefined;

  constructor(
    private readonly log: Logger,
    private readonly context: RunnerContext,
  ) {}

  /** Forgets the fetched tasks of one folder. */
  dropFolder(key: string): void {
    this.cache.delete(key);
    this.folderDrops.set(key, (this.folderDrops.get(key) ?? 0) + 1);
    this.inflight = undefined;
  }

  /** Forgets every fetched task. */
  clear(): void {
    this.cache.clear();
    this.clearCount++;
    this.inflight = undefined;
  }

  /** Runs the VS Code task of `entry`. Tells the user when there is none or it fails to start. */
  async run(entry: TaskEntry): Promise<void> {
    const where = this.context.folderName(entry.folderKey);
    let tasks = await this.tasksOf(entry, false);
    if (tasks && !pickTask(tasks, entry.label).task) {
      // The task may have been added after the last fetch.
      tasks = await this.tasksOf(entry, true);
    }
    if (!tasks) {
      this.tell(`Can't run "${entry.label}": could not get the VS Code tasks.`);
      return;
    }
    const { task, ambiguous } = pickTask(tasks, entry.label);
    if (!task) {
      this.tell(`Can't run "${entry.label}": VS Code has no task with this name in ${where}.`);
      return;
    }
    if (ambiguous.length > 0) {
      const sources = ambiguous.map((candidate) => candidate.source).join(', ');
      this.log.warnOnce(`Several VS Code tasks are named "${entry.label}" in ${where} (sources: ${sources}). Running the first.`);
    }
    try {
      await vscode.tasks.executeTask(task);
    } catch (error) {
      this.log.error(`Task "${entry.label}" in ${where} failed to start`, error);
      this.tell(`Task "${entry.label}" in ${where} failed to start: ${errorMessage(error)}`);
    }
  }

  /** The VS Code tasks of the entry's folder, from the cache unless `refetch`. Undefined when the fetch failed. */
  private async tasksOf(entry: TaskEntry, refetch: boolean): Promise<vscode.Task[] | undefined> {
    const cached = refetch ? undefined : this.cache.get(entry.folderKey);
    if (cached) {
      return cached;
    }
    const fetched = await this.fetch();
    return fetched ? (fetched.get(entry.folderKey) ?? []) : undefined;
  }

  private tell(message: string): void {
    this.log.warn(message);
    // Not awaited: the promise settles only when the user dismisses the message.
    void vscode.window.showWarningMessage(message);
  }

  /** Joins the fetch in progress, or starts one. Resolves to undefined when `fetchTasks()` fails. */
  private fetch(): Promise<Map<string, vscode.Task[]> | undefined> {
    if (this.inflight) {
      return this.inflight;
    }
    const started = this.fetchNow().finally(() => {
      if (this.inflight === started) {
        this.inflight = undefined;
      }
    });
    this.inflight = started;
    return started;
  }

  /** Fetches every task once, caches them per folder key, and logs entries that have no match. */
  private async fetchNow(): Promise<Map<string, vscode.Task[]> | undefined> {
    const byFolder = new Map<string, vscode.Task[]>();
    const entries = this.context.entries();
    const clearCount = this.clearCount;
    const drops = new Map(entries.map((entry) => [entry.folderKey, this.folderDrops.get(entry.folderKey) ?? 0]));
    for (const entry of entries) {
      byFolder.set(entry.folderKey, []);
    }
    try {
      for (const task of await vscode.tasks.fetchTasks()) {
        const key = folderKeyOfScope(task.scope);
        if (key !== undefined) {
          byFolder.get(key)?.push(task);
        }
      }
    } catch (error) {
      this.log.error('Could not fetch the VS Code tasks', error);
      return undefined;
    }
    for (const [key, tasks] of byFolder) {
      if (clearCount === this.clearCount && drops.get(key) === (this.folderDrops.get(key) ?? 0)) {
        this.cache.set(key, tasks);
      }
    }
    for (const entry of entries) {
      if (!pickTask(byFolder.get(entry.folderKey) ?? [], entry.label).task) {
        this.log.warnOnce(`No VS Code task matches "${entry.label}" in ${this.context.folderName(entry.folderKey)}`);
      }
    }
    return byFolder;
  }
}
