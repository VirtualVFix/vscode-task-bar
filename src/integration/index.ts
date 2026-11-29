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
  type TaskEntry,
  type TaskView,
  type ViewInput,
} from '../model';
import { Debouncer } from './debounce';
import { findEntry } from './findEntry';
import { createLogger } from './logger';
import { entryIdOfTask } from './matching';
import { TaskRunner } from './runner';
import { readSettings } from './settings';
import { addPin, readHistory, readPins, recordStart, removePin } from './storedState';
import { displayName, listTaskFiles, readTaskFile, TASKS_JSON_PATH, type TaskFileLocation } from './taskFiles';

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
  // What the next load must re-read. Files with no cached entries are always read.
  const dirty = new Set<string>();
  let rereadAll = true;

  const executions = new Set<vscode.TaskExecution>(vscode.tasks.taskExecutions);

  const allEntries = (): TaskEntry[] => files.flatMap((file) => entriesByKey.get(file.key) ?? []);

  function folderInfos(): FolderInfo[] {
    const folders = files.flatMap((file): FolderInfo[] => (file.folder ? [{ key: file.key, name: file.folder.name, kind: 'folder' }] : []));
    if ((entriesByKey.get(WORKSPACE_FOLDER_KEY) ?? []).length > 0) {
      folders.push({ key: WORKSPACE_FOLDER_KEY, name: WORKSPACE_GROUP_NAME, kind: 'workspace' });
    }
    return folders;
  }

  const runner = new TaskRunner(log, {
    entries: allEntries,
    folderName: (key) => folderInfos().find((folder) => folder.key === key)?.name ?? key,
  });

  /** The workspace folder of the active editor, else the first folder. */
  function currentFolderKey(): string | undefined {
    const document = vscode.window.activeTextEditor?.document;
    const folder = document ? vscode.workspace.getWorkspaceFolder(document.uri) : undefined;
    return (folder ?? vscode.workspace.workspaceFolders?.[0])?.uri.toString();
  }

  /** Reads and parses one task file. A missing, unreadable or unparsable file gives no entries. */
  async function loadFile(file: TaskFileLocation): Promise<TaskEntry[]> {
    const text = await readTaskFile(file.uri, log);
    if (text === undefined) {
      return [];
    }
    const name = displayName(file.uri);
    try {
      const result = core.parseTaskFile(text, file.source);
      for (const warning of result.warnings) {
        const where = warning.position ? `${name}:${warning.position.line + 1}` : name;
        log.warnOnce(`${where}: ${warning.message}`);
      }
      return result.entries;
    } catch (error) {
      log.error(`Could not parse ${name}`, error);
      return [];
    }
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

  /** Drops cached entries of files no longer in `files`. */
  function forgetRemovedFiles(): void {
    const live = new Set(files.map((file) => file.key));
    for (const key of [...entriesByKey.keys()]) {
      if (!live.has(key)) {
        entriesByKey.delete(key);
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
  function enqueueLoad(): Promise<void> {
    const result = queue.then(load);
    queue = result;
    return result;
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
      const onEvent = () => fileChanged(file.key);
      watchers.push(watcher, watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent), watcher.onDidDelete(onEvent));
    }
  }

  function recordHistory(execution: vscode.TaskExecution): void {
    const id = entryIdOfTask(execution.task);
    const known = new Set(allEntries().map((entry) => entry.id));
    if (id === undefined || !known.has(id)) {
      debouncer.schedule();
      return;
    }
    recordStart(memento, id, known, Date.now())
      .catch((error: unknown) => log.error('Could not save the task history', error))
      .finally(() => debouncer.schedule());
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

  async function openAt(fileUri: string, position: { line: number; character: number }): Promise<void> {
    const at = new vscode.Position(position.line, position.character);
    try {
      await vscode.window.showTextDocument(vscode.Uri.parse(fileUri), { selection: new vscode.Range(at, at) });
    } catch (error) {
      log.error(`Could not open ${fileUri}`, error);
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
    goToDefinition: (entry) => openAt(entry.fileUri, entry.labelPosition),
    async revealPinComment(entry) {
      if (entry.pinComment) {
        await openAt(entry.fileUri, entry.pinComment.position);
      }
    },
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

/** Watches one file that may lie outside every workspace folder. */
function workspaceFilePattern(file: vscode.Uri): vscode.RelativePattern {
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  return new vscode.RelativePattern(vscode.Uri.joinPath(file, '..'), name);
}
