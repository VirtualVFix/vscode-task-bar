// Runs entries as host tasks: finds the host task of an entry, asks which one when several fit, and drops a lookup
// whose folder changed while it waited. `src/integration/runner.ts` is the VS Code adapter over it.
import type { FolderInfo, TaskEntry, TaskFileSource } from '../model';

/** What the dispatcher reads from one host task. */
export interface HostTaskInfo {
  readonly name: string;
  /** `Workspace` for tasks.json and the workspace file, the provider's name otherwise. */
  readonly source: string;
  /**
   * The task's definition as plain JSON. The adapter adds the execution's `command` and `args`, which a tasks.json
   * task's own definition doesn't carry, so duplicates that differ only in their command can be told apart. A task
   * known to run with no arguments has `args: []`; a task with no command line has no `args` at all.
   */
  readonly definition: Readonly<Record<string, unknown>>;
  /** Folder key of the task's scope. Undefined for global and other scopes, which never match an entry. */
  readonly folderKey: string | undefined;
}

/** The log lines the dispatcher writes. `Logger` from the contracts fits it. */
export interface DispatchLog {
  warn(message: string): void;
  /** Each distinct message once until the next refresh. */
  warnOnce(message: string): void;
  error(message: string, error?: unknown): void;
}

/** What the dispatcher needs from the host. The VS Code adapter wraps `vscode.tasks` and `vscode.window`. */
export interface DispatchHost<T> {
  /** The OS the host runs on. Its platform block replaces the `command` and `args` of a task, as it does when VS Code runs it. */
  readonly platform: TaskFileSource['platform'];
  /** Every task of the window, from every provider. */
  fetchTasks(): PromiseLike<readonly T[]>;
  /** Reads one task. */
  info(task: T): HostTaskInfo;
  /** Starts a task. Rejects when it can't start. */
  execute(task: T): PromiseLike<unknown>;
  /** Shows a warning message to the user. The dispatcher doesn't wait for it to be dismissed. */
  showWarning(message: string): void;
  /** Asks which of several tasks to run, labeled by source and type. Undefined when the user cancels. */
  pick(entry: TaskEntry, candidates: readonly T[]): PromiseLike<T | undefined>;
  log: DispatchLog;
}

/** What the dispatcher knows about the loaded task files. */
export interface DispatchContext {
  /** Every loaded entry, hidden ones included. */
  entries(): readonly TaskEntry[];
  /**
   * Resolves when the task file of folder `folderKey` is as current as the file events seen so far. `false` means it
   * stopped waiting at its bound with a change still on its way, so the entries may be outdated; `true` or nothing
   * means settled. A rejection counts as settled.
   */
  settle(folderKey: string): PromiseLike<boolean | void>;
  /** Display name of a folder key, for messages. */
  folderName(key: string): string;
  /** Every folder of the window. Read once per fetch to name the folders of unmatched entries. */
  folders(): readonly FolderInfo[];
}

/** The host tasks of one folder, by name. Built once per fetch. */
type FolderIndex<T> = Map<string, T[]>;

/** How one lookup ended: the tasks to choose from, or why there are none. */
type Lookup<T> = { kind: 'found'; pool: readonly T[] } | { kind: 'missing' } | { kind: 'failed' } | { kind: 'stale' };

/** Plain JSON equality by value: arrays by element, objects by key. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => key in right && sameValue(left[key], right[key]));
  }
  return false;
}

/** The type the entry's task file gives the task, if any. */
function entryType(entry: TaskEntry): string | undefined {
  const fromDefinition = entry.definition?.type;
  return entry.type ?? (typeof fromDefinition === 'string' ? fromDefinition : undefined);
}

/**
 * The definition with the `command` and `args` the platform block gives, which VS Code runs on that OS. The block's
 * `args` replace the base ones. A block that is not an object changes nothing.
 */
function effectiveDefinition(definition: Readonly<Record<string, unknown>>, platform: TaskFileSource['platform']): Readonly<Record<string, unknown>> {
  const block = definition[platform];
  if (typeof block !== 'object' || block === null || Array.isArray(block)) {
    return definition;
  }
  const { command, args } = block as Record<string, unknown>;
  return { ...definition, ...(command !== undefined && { command }), ...(args !== undefined && { args }) };
}

/** True when every field present in both definitions has the same value in each. */
function sharedFieldsEqual(entry: Readonly<Record<string, unknown>>, task: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(entry).every((key) => !(key in task) || sameValue(entry[key], task[key]));
}

/** Runs entries as host tasks. Fetches tasks only when a task runs, caches them per folder key. */
export class TaskDispatcher<T> {
  private readonly cache = new Map<string, FolderIndex<T>>();
  /** Bumped by `clear`. With `folderDrops` it makes the generation of a folder. */
  private clearCount = 0;
  private readonly folderDrops = new Map<string, number>();
  /** The fetch in progress, shared by concurrent runs. */
  private inflight: Promise<Map<string, FolderIndex<T>> | undefined> | undefined;

  constructor(
    private readonly host: DispatchHost<T>,
    private readonly context: DispatchContext,
  ) {}

  /** Forgets the fetched tasks of one folder: its task file changed. */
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

  /**
   * The generation of a folder: it changes whenever the folder's fetched tasks stop being trustworthy. A caller that
   * resolves an entry takes it right then and passes it to `run`, so a change after that is not missed.
   */
  generationOf(key: string): number {
    return this.generation(key);
  }

  /**
   * Runs the host task of `entry`. Tells the user when there is none or it fails to start. When the entry's folder
   * changes while the run waits, it looks again once with the entry as it is now, then gives up. `generation` is the
   * folder's generation when the caller resolved `entry`: a change since then makes the first look stale. Without it
   * the run takes the generation itself, at its start.
   */
  async run(entry: TaskEntry, generation?: number): Promise<void> {
    let current = entry;
    for (let retried = false; ; retried = true) {
      if ((await this.attempt(current, retried, retried ? undefined : generation)) === 'done') {
        return;
      }
      if (retried) {
        this.tell(`Can't run "${current.label}": its task file changed again while the task was starting. Run it again.`);
        return;
      }
      // The folder was dropped on a file event, but the entries reload after a delay: wait for them.
      const settled = await Promise.resolve(this.context.settle(current.folderKey)).catch(() => undefined);
      // Stopped at its bound: the entries may be older than a change still on its way, so don't act on them.
      if (settled === false) {
        this.tell(`Didn't run "${current.label}": its task file kept changing. Run it again.`);
        return;
      }
      const reloaded = this.context.entries().find((candidate) => candidate.id === current.id);
      if (!reloaded) {
        this.tell(`Can't run "${current.label}": it is no longer in the task files.`);
        return;
      }
      // Ordinary lookup never runs a hidden task, and a retry is no way around that.
      if (reloaded.hidden) {
        this.tell(`Can't run "${current.label}": it is hidden in the task files now.`);
        return;
      }
      current = reloaded;
    }
  }

  /** The generation of a folder: it changes whenever the folder's fetched tasks stop being trustworthy. */
  private generation(key: string): number {
    return this.clearCount + (this.folderDrops.get(key) ?? 0);
  }

  /** One look for the task and one start. `stale` when the folder changed while this waited, nothing ran then. */
  private async attempt(entry: TaskEntry, retried: boolean, given?: number): Promise<'done' | 'stale'> {
    const generation = given ?? this.generation(entry.folderKey);
    // A generation the caller took earlier may be outdated already, whatever the cache holds now.
    if (this.generation(entry.folderKey) !== generation) {
      return 'stale';
    }
    const where = this.context.folderName(entry.folderKey);
    const lookup = await this.lookup(entry, generation, retried);
    if (lookup.kind === 'stale') {
      return 'stale';
    }
    if (lookup.kind === 'failed') {
      this.tell(`Can't run "${entry.label}": could not get the VS Code tasks.`);
      return 'done';
    }
    if (lookup.kind === 'missing') {
      this.tell(`Can't run "${entry.label}": VS Code has no task with this name in ${where}.`);
      return 'done';
    }
    const task = await this.choose(entry, lookup.pool);
    if (!task) {
      return 'done';
    }
    // The picker waits for the user: the folder may have changed since the tasks were read.
    if (this.generation(entry.folderKey) !== generation) {
      return 'stale';
    }
    try {
      await this.host.execute(task);
    } catch (error) {
      this.host.log.error(`Task "${entry.label}" in ${where} failed to start`, error);
      this.tell(`Task "${entry.label}" in ${where} failed to start: ${error instanceof Error ? error.message : String(error)}`);
    }
    return 'done';
  }

  /**
   * The host tasks named like the entry in its folder, from the cache or a fetch. A name the cache doesn't have may
   * be a task added since, so it fetches; a name a fresh fetch doesn't have gets one more fetch on the first attempt.
   */
  private async lookup(entry: TaskEntry, generation: number, retried: boolean): Promise<Lookup<T>> {
    const key = entry.folderKey;
    const cached = this.cache.get(key);
    let found = cached?.get(entry.label);
    const allowed = (cached ? 0 : 1) + (retried ? 0 : 1);
    for (let fetched = 0; !found && fetched < allowed; fetched++) {
      const all = await this.fetch();
      if (this.generation(key) !== generation) {
        return { kind: 'stale' };
      }
      if (!all) {
        return { kind: 'failed' };
      }
      found = all.get(key)?.get(entry.label);
    }
    return found && found.length > 0 ? { kind: 'found', pool: found } : { kind: 'missing' };
  }

  /**
   * Picks the task to run among those with the entry's name. `tasks.json` tasks beat provider tasks. Several left:
   * the entry's type, then the fields its definition shares with the task's, narrow them. Still not one, or a definition
   * that fits none of the type matches: ask.
   */
  private async choose(entry: TaskEntry, named: readonly T[]): Promise<T | undefined> {
    const infos = new Map(named.map((task) => [task, this.host.info(task)]));
    const own = named.filter((task) => infos.get(task)?.source === 'Workspace');
    const pool = own.length > 0 ? own : named;
    if (pool.length === 1) {
      return pool[0];
    }
    const type = entryType(entry);
    const byType = type === undefined ? pool : pool.filter((task) => infos.get(task)?.definition.type === type);
    if (byType.length === 0) {
      return this.host.pick(entry, pool);
    }
    const definition = entry.definition && effectiveDefinition(entry.definition, this.host.platform);
    const byFields = definition ? byType.filter((task) => sharedFieldsEqual(definition, infos.get(task)?.definition ?? {})) : byType;
    // A definition that agrees with none of the type matches doesn't name one of them: ask rather than guess.
    if (byFields.length === 0) {
      return this.host.pick(entry, byType);
    }
    return byFields.length === 1 ? byFields[0] : this.host.pick(entry, byFields);
  }

  /** Logs a warning and shows it to the user. */
  private tell(message: string): void {
    this.host.log.warn(message);
    this.host.showWarning(message);
  }

  /** Joins the fetch in progress, or starts one. Resolves to undefined when the host fails to fetch. */
  private fetch(): Promise<Map<string, FolderIndex<T>> | undefined> {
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

  /** Fetches every task once, indexes them by folder and name, caches the folders that didn't change, and logs entries with no match. */
  private async fetchNow(): Promise<Map<string, FolderIndex<T>> | undefined> {
    const byFolder = new Map<string, FolderIndex<T>>();
    const entries = this.context.entries();
    const generations = new Map(entries.map((entry) => [entry.folderKey, this.generation(entry.folderKey)]));
    for (const entry of entries) {
      byFolder.set(entry.folderKey, new Map());
    }
    try {
      for (const task of await this.host.fetchTasks()) {
        const { folderKey, name } = this.host.info(task);
        const folder = folderKey === undefined ? undefined : byFolder.get(folderKey);
        if (folder) {
          const named = folder.get(name);
          if (named) {
            named.push(task);
          } else {
            folder.set(name, [task]);
          }
        }
      }
    } catch (error) {
      this.host.log.error('Could not fetch the VS Code tasks', error);
      return undefined;
    }
    const unchanged = new Set<string>();
    for (const [key, folder] of byFolder) {
      if (generations.get(key) === this.generation(key)) {
        this.cache.set(key, folder);
        unchanged.add(key);
      }
    }
    // One folder list per fetch, read on the first warning: asking the context per entry would rescan it every time.
    let names: Map<string, string> | undefined;
    for (const entry of entries) {
      if (unchanged.has(entry.folderKey) && !byFolder.get(entry.folderKey)?.has(entry.label)) {
        names ??= new Map(this.context.folders().map((folder) => [folder.key, folder.name]));
        this.host.log.warnOnce(`No VS Code task matches "${entry.label}" in ${names.get(entry.folderKey) ?? entry.folderKey}`);
      }
    }
    return byFolder;
  }
}
