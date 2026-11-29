// Interfaces between section B (integration) and section C (UI). Owned by the manager.
import type * as vscode from 'vscode';
import type { ParseResult, TaskEntry, TaskFileSource, TaskView, ViewInput } from './model';
import type { TaskBarUi } from './ui';

/** The output channel. */
export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  /** Like `warn`, but each distinct message is written once until the next `refresh()`. */
  warnOnce(message: string): void;
  error(message: string, error?: unknown): void;
}

/** The pure functions from section A. Section B takes them as a parameter so its tests can pass fakes. */
export interface CoreFunctions {
  parseTaskFile(text: string, source: TaskFileSource): ParseResult;
  buildView(input: ViewInput): TaskView;
}

/** What the UI uses. Section B implements it, section C consumes it. */
export interface TaskBarServices extends vscode.Disposable {
  /** The latest view. `emptyView()` until the first load ends. */
  readonly view: TaskView;
  /** Fires after each debounced rebuild, with the new view. */
  readonly onDidChangeView: vscode.Event<TaskView>;
  readonly log: Logger;
  /** Resolves after the first view is built. */
  readonly ready: Promise<void>;
  /** Re-reads every task file, drops the `fetchTasks()` cache and rebuilds now, without the debounce. */
  refresh(): Promise<void>;
  /** By id first, else by label: current project, then folder order, then the workspace file. Hidden tasks are never found. */
  findEntry(idOrLabel: string): TaskEntry | undefined;
  /** Runs the task with `vscode.tasks.executeTask`. Shows a warning when it can't be matched or fails. */
  run(entry: TaskEntry): Promise<void>;
  /** Opens the task's file with the cursor on its `label`. */
  goToDefinition(entry: TaskEntry): Promise<void>;
  /** Opens the task's file with the cursor on its pin comment. No-op without one. */
  revealPinComment(entry: TaskEntry): Promise<void>;
  /** Adds a pin in `workspaceState` and rebuilds. */
  pin(entry: TaskEntry): Promise<void>;
  /** Removes the `workspaceState` pin and rebuilds. Comment pins are untouched. */
  unpin(entry: TaskEntry): Promise<void>;
}

/** What `activate` returns, for the integration tests. */
export interface TaskBarExtensionApi {
  readonly services: TaskBarServices;
  /** Only present when VS Code runs the extension in test mode (ExtensionMode.Test). For the integration tests. */
  readonly test?: { readonly workspaceState: vscode.Memento; readonly ui: TaskBarUi };
}
