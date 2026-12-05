// Section B owns this file: it wires the services together. The pieces live next to it.
import * as vscode from 'vscode';
import { CONFIG_SECTION, OUTPUT_CHANNEL_NAME } from '../constants';
import type { CoreFunctions, TaskBarServices } from '../contracts';
import { parseTaskFile } from '../core/parse';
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

/** Creates the services and starts the first load. `core` defaults to section A's functions. */
export function createServices(
  context: Pick<vscode.ExtensionContext, 'workspaceState' | 'subscriptions'>,
  core: CoreFunctions = { parseTaskFile, buildView },
): TaskBarServices {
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

  /**
   * Resolves when the entries are current. A file change waits for the debounce to load it: load it now. Otherwise
   * wait for the load in progress, if any. `queue` never rejects, since `load` doesn't.
   */
  function settleEntries(): Promise<void> {
    return dirty.size > 0 || rereadAll ? loadNow() : queue;
  }

  const runner = new TaskRunner(log, {
    entries: allEntries,
    folderName: (key) => folderInfos().find((folder) => folder.key === key)?.name ?? key,
    settle: settleEntries,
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
  /**
   * Records a start of task `id`. Keeps the history of loaded tasks and of files whose last read can't be trusted.
   * A `replayed` start was held first, so it never overwrites a newer stored time.
   */
  function enqueueHistoryWrite(id: string, startedAt: number, replayed = false): Promise<void> {
    const result = historyQueue.then(async () => {
      if (disposed) {
        return;
      }
      try {
        const known = loadedIds();
        const keep = historyIdsToKeep(Object.keys(readHistory(memento)), known, unconfirmedKeys());
        await recordStart(memento, id, new Set([...known, ...keep]), startedAt, replayed);
      } catch (error) {
        // The chain must never reject, or every later write would wait behind it for nothing.
        log.error('Could not save the task history', error);
      }
    });
    historyQueue = result;
    return result;
  }

  // Starts that arrive before a load ends: the task may not be read yet.
  const startBuffer = new StartBuffer();

  /** A task started. Records it in the history when it is one of ours, then rebuilds the view. */
  function recordHistory(execution: vscode.TaskExecution): void {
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
    run: (entry) => runner.run(entry),
    goToDefinition: (entry) => openEntry(entry, 'label'),
    revealPinComment: (entry) => openEntry(entry, 'pinComment'),
    async pin(entry) {
      await addPin(memento, entry.id);
      await loadNow();
    },
    async unpin(entry) {
      await removePin(memento, entry.id);
      await loadNow();
    },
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
      log.dispose();
    },
  };
  context.subscriptions.push(services);
  return services;
}

/** Watches the folder of the workspace file, which may lie outside every workspace folder. */
function workspaceFilePattern(file: vscode.Uri): vscode.RelativePattern {
  const watch = workspaceFileWatch(file.path);
  return new vscode.RelativePattern(file.with({ path: watch.folderPath }), watch.glob);
}
