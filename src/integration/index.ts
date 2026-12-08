// Section B owns this file: it wires the services together. The pieces live next to it.
import * as vscode from 'vscode';
import { CONFIG_SECTION, OUTPUT_CHANNEL_NAME } from '../constants';
import type { CoreFunctions, TaskBarServices } from '../contracts';
import { parseTaskFile } from '../core/parse';
import { settleWithin, SHUTDOWN_BUDGET_MS } from '../core/shutdown';
import { buildView } from '../core/view';
import {
  emptyView,
  WORKSPACE_FOLDER_KEY,
  WORKSPACE_GROUP_NAME,
  type FolderInfo,
  type ParseResult,
  type Position,
  type TaskEntry,
  type TaskView,
  type ViewInput,
} from '../model';
import { Debouncer } from './debounce';
import { findEntryInText } from './entryPosition';
import { findEntry } from './findEntry';
import { historyIdsToKeep, isConfirmedRead } from './history';
import { createLogger } from './logger';
import { entryIdOfTask } from './matching';
import { TaskRunner } from './runner';
import { readSettings } from './settings';
import { StartBuffer } from './startBuffer';
import { addPin, readHistory, readPins, recordStart, removePin } from './storedState';
import { displayName, listTaskFiles, readTaskFile, TASKS_JSON_PATH, type TaskFileLocation } from './taskFiles';
import { isWorkspaceFileEvent, workspaceFileWatch } from './watchPattern';

/** What a caller may change about the services. */
export interface ServicesOptions {
  /** How long `drained` waits for history writes after `dispose()`. Defaults to `SHUTDOWN_BUDGET_MS`. */
  shutdownBudgetMs?: number;
  /** How many reload rounds a lookup waits for a task file that keeps changing. Defaults to `MAX_SETTLE_ROUNDS`. */
  maxSettleRounds?: number;
}

/** The most reload rounds a lookup waits for one folder before it goes on with the entries it has. */
const MAX_SETTLE_ROUNDS = 5;

/** Creates the services and starts the first load. `core` defaults to section A's functions. */
export function createServices(
  context: Pick<vscode.ExtensionContext, 'workspaceState' | 'subscriptions'>,
  core: CoreFunctions = { parseTaskFile, buildView },
  options: ServicesOptions = {},
): TaskBarServices {
  const shutdownBudgetMs = options.shutdownBudgetMs ?? SHUTDOWN_BUDGET_MS;
  const maxSettleRounds = options.maxSettleRounds ?? MAX_SETTLE_ROUNDS;
  const memento = context.workspaceState;
  const log = createLogger(vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true }));
  const emitter = new vscode.EventEmitter<TaskView>();
  let view: TaskView = emptyView();
  let disposed = false;

  // Task files in listing order, and the entries of each by file key.
  let files: TaskFileLocation[] = [];
  const entriesByKey = new Map<string, TaskEntry[]>();
  // Whether the last read of each file gave its full task list. Only then may a missing task's history go.
  const confirmedByKey = new Map<string, boolean>();
  // What the next load must re-read. Files with no cached entries are always read.
  const dirty = new Set<string>();
  let rereadAll = true;
  // The file keys the load that is reading right now covers. `dirty` is cleared when a load starts, so only this
  // tells that a change is still on its way to the entries.
  let reading = new Set<string>();

  const executions = new Set<vscode.TaskExecution>(vscode.tasks.taskExecutions);

  const allEntries = (): TaskEntry[] => files.flatMap((file) => entriesByKey.get(file.key) ?? []);
  const loadedIds = (): Set<string> => new Set(allEntries().map((entry) => entry.id));

  function folderInfos(): FolderInfo[] {
    const folders = files.flatMap((file): FolderInfo[] => (file.folder ? [{ key: file.key, name: file.folder.name, kind: 'folder' }] : []));
    if ((entriesByKey.get(WORKSPACE_FOLDER_KEY) ?? []).length > 0) {
      folders.push({ key: WORKSPACE_FOLDER_KEY, name: WORKSPACE_GROUP_NAME, kind: 'workspace' });
    }
    return folders;
  }

  /** True while a change observed so far is on its way to the entries of folder `key`. */
  function folderPending(key: string): boolean {
    return dirty.has(key) || rereadAll || reading.has(key);
  }

  /**
   * Resolves when no change observed so far is still on its way to the entries of folder `key`. A change waiting for
   * its debounce is loaded now; one already being read is awaited. A folder no change touches doesn't wait at all.
   * A change saved during the read being awaited needs another round, so it looks again, at most `maxSettleRounds`
   * times: a file that never stops changing must not hold the caller up. It then returns false, so a caller that
   * acts on the entries (run, unpin) can refuse, and one that only opens a file can go on with the latest entries.
   * `generation` is the folder's freshness token, taken in the same synchronous block as the check that ends the
   * wait, so the token and the entries read right after it describe the same moment.
   */
  async function settleFolder(key: string): Promise<{ settled: boolean; generation: number }> {
    // A disposed service loads nothing more, so its pending marks never clear.
    for (let rounds = 0; !disposed && folderPending(key); rounds++) {
      if (rounds >= maxSettleRounds) {
        log.info(`The task file of ${key} kept changing after ${rounds} settle rounds.`);
        return { settled: false, generation: runner.generationOf(key) };
      }
      await (dirty.has(key) || rereadAll ? loadNow() : queue);
    }
    return { settled: true, generation: runner.generationOf(key) };
  }

  /**
   * The entry with the id of `entry` as the task files have it now, after the observed changes of its folder have
   * landed. `current` is undefined when the task is gone or hidden. `settled` is false when the wait stopped at its
   * bound: `current` may then be older than a change on its way, and the caller must not act on it. `generation` is
   * the folder's token from the settled moment.
   */
  async function currentEntry(
    entry: TaskEntry,
  ): Promise<{ settled: boolean; generation: number; current: TaskEntry | undefined }> {
    const { settled, generation } = await settleFolder(entry.folderKey);
    const current = loadedEntry(entry.id);
    return { settled, generation, current: current?.hidden ? undefined : current };
  }

  /**
   * Like `currentEntry`, for opening a file instead of running. No command hands over a hidden entry (the view and
   * `findEntry` leave hidden tasks out), so a task hidden from the start reaches this only from a direct caller,
   * which still opens it. A task hidden since the row was drawn counts as gone. Undefined when the task is gone, or
   * became hidden.
   */
  async function currentEntryToOpen(entry: TaskEntry): Promise<TaskEntry | undefined> {
    await settleFolder(entry.folderKey);
    const current = loadedEntry(entry.id);
    return current?.hidden && !entry.hidden ? undefined : current;
  }

  /** The loaded entry with `id`, hidden or not. */
  function loadedEntry(id: string): TaskEntry | undefined {
    return allEntries().find((candidate) => candidate.id === id);
  }

  /** Why a task from a stale row can't be used: it is hidden in the task files now, or gone from them. */
  function missingReason(entry: TaskEntry): string {
    return loadedEntry(entry.id)?.hidden ? 'it is hidden in the task files now' : 'it is no longer in the task files';
  }

  const runner = new TaskRunner(log, {
    entries: allEntries,
    folderName: (key) => folderInfos().find((folder) => folder.key === key)?.name ?? key,
    folders: folderInfos,
    // The run's retry settles its folder like the first lookup: same loop, bound and log line.
    settle: async (key) => (await settleFolder(key)).settled,
  });

  /** The workspace folder of the active editor, else the first folder. */
  function currentFolderKey(): string | undefined {
    const document = vscode.window.activeTextEditor?.document;
    const folder = document ? vscode.workspace.getWorkspaceFolder(document.uri) : undefined;
    return (folder ?? vscode.workspace.workspaceFolders?.[0])?.uri.toString();
  }

  /**
   * Reads and parses one task file. A missing, unreadable or unparsable file gives no entries.
   * Notes in `confirmedByKey` whether the read can be trusted to list every task.
   */
  async function loadFile(file: TaskFileLocation): Promise<TaskEntry[]> {
    const text = await readTaskFile(file.uri, log);
    if (text === undefined) {
      confirmedByKey.set(file.key, false);
      return [];
    }
    const name = displayName(file.uri);
    let result: ParseResult | undefined;
    try {
      result = core.parseTaskFile(text, file.source);
      for (const warning of result.warnings) {
        const where = warning.position ? `${name}:${warning.position.line + 1}` : name;
        log.warnOnce(`${where}: ${warning.message}`);
      }
    } catch (error) {
      log.error(`Could not parse ${name}`, error);
    }
    confirmedByKey.set(file.key, isConfirmedRead(text, result));
    return result?.entries ?? [];
  }

  /** Keys of the listed files whose last read can't be trusted, so their history stays. */
  function unconfirmedKeys(): string[] {
    return files.filter((file) => confirmedByKey.get(file.key) !== true).map((file) => file.key);
  }

  /** Ids of the loaded entries that have a running execution. */
  function runningIds(entries: readonly TaskEntry[]): Set<string> {
    const ids = new Set(entries.map((entry) => entry.id));
    const running = new Set<string>();
    for (const execution of executions) {
      const id = entryIdOfTask(execution.task);
      if (id !== undefined && ids.has(id)) {
        running.add(id);
      }
    }
    return running;
  }

  /** Builds the view from the cached entries and the current window state, then fires it. */
  function rebuild(): void {
    const entries = allEntries();
    const input: ViewInput = {
      folders: folderInfos(),
      entries,
      statePins: new Set(readPins(memento)),
      running: runningIds(entries),
      history: readHistory(memento),
      settings: readSettings(vscode.workspace.workspaceFolders ?? []),
    };
    const currentKey = currentFolderKey();
    if (currentKey !== undefined) {
      input.currentFolderKey = currentKey;
    }
    const document = vscode.window.activeTextEditor?.document;
    if (document && document.uri.scheme !== 'untitled') {
      input.activeFilePath = document.uri.fsPath;
    }
    view = core.buildView(input);
    for (const warning of view.warnings) {
      log.warnOnce(warning);
    }
    emitter.fire(view);
  }

  /** Drops what is cached about files no longer in `files`. */
  function forgetRemovedFiles(): void {
    const live = new Set(files.map((file) => file.key));
    for (const cache of [entriesByKey, confirmedByKey]) {
      for (const key of [...cache.keys()]) {
        if (!live.has(key)) {
          cache.delete(key);
        }
      }
    }
  }

  /** Re-reads what is marked dirty, then rebuilds. Never rejects, so the queue never stalls. */
  async function load(): Promise<void> {
    if (disposed) {
      return;
    }
    const readAll = rereadAll;
    const marked = new Set(dirty);
    rereadAll = false;
    dirty.clear();
    try {
      files = listTaskFiles();
      forgetRemovedFiles();
      const toRead = files.filter((file) => readAll || marked.has(file.key) || !entriesByKey.has(file.key));
      reading = new Set(toRead.map((file) => file.key));
      await Promise.all(
        toRead.map(async (file) => {
          entriesByKey.set(file.key, await loadFile(file));
        }),
      );
      if (!disposed) {
        rebuild();
      }
    } catch (error) {
      log.error('Could not build the task view', error);
    } finally {
      reading = new Set();
    }
  }

  // Every load runs on this chain, so two reads never interleave.
  let queue: Promise<void> = Promise.resolve();
  // Loads queued or running. `dirty` is cleared when a load starts, so it can't tell that one is still reading.
  let pendingLoads = 0;
  /**
   * Queues a load. Once it ends, the held starts of tasks it found are replayed. The returned promise also waits
   * for those writes, the chain doesn't.
   */
  function enqueueLoad(): Promise<void> {
    pendingLoads++;
    let replay: Promise<void> = Promise.resolve();
    const loaded = queue.then(load).then(() => {
      pendingLoads--;
      replay = replayHeldStarts();
    });
    queue = loaded;
    return loaded.then(() => replay);
  }

  /** True while the task files are about to be, or are being, read again. */
  function reloadOutstanding(): boolean {
    return dirty.size > 0 || rereadAll || pendingLoads > 0;
  }

  const debouncer = new Debouncer(() => {
    void enqueueLoad();
  });

  /** Loads now instead of after the debounce delay. */
  function loadNow(): Promise<void> {
    debouncer.cancel();
    return enqueueLoad();
  }

  /** A task file changed on disk. Its VS Code tasks may have changed too. */
  function fileChanged(key: string): void {
    if (disposed) {
      return;
    }
    runner.dropFolder(key);
    dirty.add(key);
    debouncer.schedule();
  }

  let watchers: vscode.Disposable[] = [];
  function watchTaskFiles(): void {
    for (const watcher of watchers) {
      watcher.dispose();
    }
    watchers = [];
    for (const file of listTaskFiles()) {
      const pattern = file.folder ? new vscode.RelativePattern(file.folder, TASKS_JSON_PATH) : workspaceFilePattern(file.uri);
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      // The workspace file's watcher sees its whole folder, so only the file itself counts.
      const onEvent = (uri: vscode.Uri) => {
        if (file.folder || isWorkspaceFileEvent(uri.toString(), file.uri.toString())) {
          fileChanged(file.key);
        }
      };
      watchers.push(watcher, watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent), watcher.onDidDelete(onEvent));
    }
  }

  // Every history write runs on this chain, so two writes never interleave their read and write.
  let historyQueue: Promise<void> = Promise.resolve();
  // Writes accepted and not finished yet, for the shutdown log line.
  let pendingWrites = 0;
  /**
   * Records a start of task `id`. Keeps the history of loaded tasks and of files whose last read can't be trusted.
   * A `replayed` start was held first, so it never overwrites a newer stored time. A write accepted before
   * `dispose()` still runs: `drained` waits for it.
   */
  function enqueueHistoryWrite(id: string, startedAt: number, replayed = false): Promise<void> {
    pendingWrites++;
    const result = historyQueue.then(async () => {
      try {
        const known = loadedIds();
        const keep = historyIdsToKeep(Object.keys(readHistory(memento)), known, unconfirmedKeys());
        await recordStart(memento, id, new Set([...known, ...keep]), startedAt, replayed);
      } catch (error) {
        // The chain must never reject, or every later write would wait behind it for nothing.
        log.error('Could not save the task history', error);
      } finally {
        pendingWrites--;
      }
    });
    historyQueue = result;
    return result;
  }

  // Starts that arrive before a load ends: the task may not be read yet.
  const startBuffer = new StartBuffer();

  /** A task started. Records it in the history when it is one of ours, then rebuilds the view. */
  function recordHistory(execution: vscode.TaskExecution): void {
    if (disposed) {
      return;
    }
    const id = entryIdOfTask(execution.task);
    if (id === undefined) {
      debouncer.schedule();
      return;
    }
    const startedAt = Date.now();
    // Before the first load every start waits for it. After it, a known task is recorded now, also during a reload:
    // replaying it later would record it twice. An unknown one waits while a reload may still find it.
    if (startBuffer.holding || !loadedIds().has(id)) {
      if (!startBuffer.hold({ id, startedAt }, reloadOutstanding())) {
        // No load found the task and none is coming: it isn't one of ours.
        debouncer.schedule();
      }
      return;
    }
    void enqueueHistoryWrite(id, startedAt).finally(() => debouncer.schedule());
  }

  /**
   * Records the held starts of tasks the loads found, each with the time it started. A start of a task not found yet
   * stays held while a reload is outstanding, since that reload may know it; otherwise it isn't one of ours.
   */
  async function replayHeldStarts(): Promise<void> {
    if (disposed) {
      return;
    }
    const starts = startBuffer.release(loadedIds(), reloadOutstanding());
    if (starts.length === 0) {
      return;
    }
    await Promise.all(starts.map((start) => enqueueHistoryWrite(start.id, start.startedAt, true)));
    debouncer.schedule();
  }

  watchTaskFiles();
  const listeners: vscode.Disposable[] = [
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      runner.clear();
      rereadAll = true;
      watchTaskFiles();
      debouncer.schedule();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(CONFIG_SECTION)) {
        debouncer.schedule();
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(() => debouncer.schedule()),
    vscode.tasks.onDidStartTask((event) => {
      executions.add(event.execution);
      recordHistory(event.execution);
    }),
    vscode.tasks.onDidEndTask((event) => {
      executions.delete(event.execution);
      debouncer.schedule();
    }),
  ];

  async function openAt(fileUri: string, position: Position): Promise<void> {
    const at = new vscode.Position(position.line, position.character);
    try {
      await vscode.window.showTextDocument(vscode.Uri.parse(fileUri), { selection: new vscode.Range(at, at) });
    } catch (error) {
      log.error(`Could not open ${fileUri}`, error);
    }
  }

  /**
   * Opens `entry`'s file at its label or its pin comment. A file that is open with unsaved changes is parsed as
   * the editor shows it, since the positions read from disk no longer match. When the task, or its pin comment,
   * isn't in that text, an information message says so and the cursor stays.
   */
  async function openEntry(entry: TaskEntry, target: 'label' | 'pinComment'): Promise<void> {
    const document = vscode.workspace.textDocuments.find((open) => open.uri.toString() === entry.fileUri);
    const source = files.find((file) => file.key === entry.folderKey)?.source;
    let current: TaskEntry | undefined = entry;
    let unsaved = false;
    if (document?.isDirty && source) {
      try {
        current = findEntryInText(document.getText(), source, entry.id, core.parseTaskFile);
        unsaved = true;
      } catch (error) {
        log.error(`Could not parse the unsaved ${displayName(document.uri)}`, error);
      }
    }
    const name = document ? displayName(document.uri) : entry.fileUri;
    if (!current) {
      void vscode.window.showInformationMessage(`Task "${entry.label}" is not in the unsaved ${name}.`);
      return;
    }
    const position = target === 'label' ? current.labelPosition : current.pinComment?.position;
    if (position) {
      await openAt(entry.fileUri, position);
    } else if (unsaved) {
      void vscode.window.showInformationMessage(`Task "${entry.label}" has no pin comment in the unsaved ${name}.`);
    }
  }

  // Resolves once `dispose()` has let the accepted history writes finish, or given up on them.
  let markDrained: () => void = () => undefined;
  const drained = new Promise<void>((resolve) => {
    markDrained = resolve;
  });

  /**
   * Waits for the history writes accepted before `dispose()`, for at most the shutdown budget, then closes the log.
   * The log stays open until then so a write that fails, or the budget line, still reaches the channel.
   */
  async function shutDown(): Promise<void> {
    try {
      if (pendingWrites > 0 && (await settleWithin(historyQueue, shutdownBudgetMs)) === 'timedOut') {
        log.warn(`Stopped waiting for history writes after ${shutdownBudgetMs} ms: ${pendingWrites} left unsaved`);
      }
      log.dispose();
    } catch {
      // A log channel that throws must not keep `drained` from resolving, and nobody awaits this call.
    } finally {
      markDrained();
    }
  }

  const services: TaskBarServices = {
    get view() {
      return view;
    },
    onDidChangeView: emitter.event,
    log,
    ready: enqueueLoad(),
    async refresh() {
      runner.clear();
      log.resetOnce();
      rereadAll = true;
      await loadNow();
    },
    findEntry(idOrLabel) {
      return findEntry(
        allEntries(),
        idOrLabel,
        files.map((file) => file.key),
        currentFolderKey(),
      );
    },
    async run(entry) {
      const { settled, generation, current } = await currentEntry(entry);
      // A service disposed during the wait leaves a change maybe pending: act on nothing, say nothing.
      if (disposed) {
        return;
      }
      // At the bound the loaded entries may be older than a change on its way, hidden or gone included: run nothing.
      // The bound line is in the log already.
      if (!settled) {
        void vscode.window.showInformationMessage(`Didn't run "${entry.label}": its task file kept changing. Run it again.`);
        return;
      }
      if (!current) {
        const message = `Can't run "${entry.label}": ${missingReason(entry)}.`;
        log.warn(message);
        void vscode.window.showWarningMessage(message);
        return;
      }
      // `generation` was taken in the settle's last check, the moment `current` was read. Entries change only in a
      // load, and a load of this folder needs a mark set by a file event or a refresh, which also bumps the
      // generation: a change from then on makes the run look the entry up again instead of running this one.
      await runner.run(current, generation);
    },
    async goToDefinition(entry) {
      // The row may be older than a saved change: open the label where it is now, or say the task is gone.
      const current = await currentEntryToOpen(entry);
      if (!current) {
        void vscode.window.showInformationMessage(`Can't go to the definition of "${entry.label}": ${missingReason(entry)}.`);
        return;
      }
      await openEntry(current, 'label');
    },
    async revealPinComment(entry) {
      // The row may be older than a saved change: open the comment where it is now, or say the task or the comment
      // is gone. A row that never had a pin comment opens nothing, without a message.
      const current = await currentEntryToOpen(entry);
      if (!current) {
        void vscode.window.showInformationMessage(`Can't open the pin comment of "${entry.label}": ${missingReason(entry)}.`);
        return;
      }
      if (entry.pinComment && !current.pinComment) {
        void vscode.window.showInformationMessage(`Can't open the pin comment of "${entry.label}": it has no pin comment now.`);
        return;
      }
      await openEntry(current, 'pinComment');
    },
    async pin(entry) {
      await addPin(memento, entry.id);
      await loadNow();
    },
    async unpin(entry) {
      // The row may be older than a saved change: look at the pin source the task has now. A comment pin is
      // removed by editing the file, so open the comment and leave the stored pin alone. A task gone or hidden keeps
      // its stored pin too: the pin does nothing while the task is gone or hidden, and pins a task with the same
      // label when one is back in that folder, where Unpin removes it. The user is told why nothing was unpinned.
      const { settled, current } = await currentEntry(entry);
      // A service disposed during the wait leaves a change maybe pending: change nothing, say nothing.
      if (disposed) {
        return;
      }
      // At the bound the pin source may be older than a change on its way: change nothing.
      if (!settled) {
        void vscode.window.showInformationMessage(`Didn't unpin "${entry.label}": its task file kept changing. Unpin it again.`);
        return;
      }
      if (!current) {
        void vscode.window.showInformationMessage(`Can't unpin "${entry.label}": ${missingReason(entry)}.`);
        return;
      }
      if (current.pinComment) {
        await openEntry(current, 'pinComment');
        return;
      }
      await removePin(memento, entry.id);
      await loadNow();
    },
    drained,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      debouncer.dispose();
      for (const disposable of [...watchers, ...listeners]) {
        disposable.dispose();
      }
      watchers = [];
      emitter.dispose();
      void shutDown();
    },
  };
  context.subscriptions.push(services);
  return services;
}

/** Disposes the services and returns the promise that ends once their accepted history writes are saved. */
export function stopServices(services: TaskBarServices): Promise<void> {
  services.dispose();
  return services.drained;
}

/** Watches the folder of the workspace file, which may lie outside every workspace folder. */
function workspaceFilePattern(file: vscode.Uri): vscode.RelativePattern {
  const watch = workspaceFileWatch(file.path);
  return new vscode.RelativePattern(file.with({ path: watch.folderPath }), watch.glob);
}
