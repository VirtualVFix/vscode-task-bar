import * as vscode from 'vscode';
import type { Logger } from '../contracts';
import { TaskDispatcher, type DispatchContext, type DispatchHost, type HostTaskInfo } from '../core/dispatch';
import type { TaskEntry } from '../model';
import { folderKeyOfScope } from './matching';
import { platformOf } from './platform';

/** What the runner needs to know about the loaded task files. */
export type RunnerContext = DispatchContext;

/** A picker row that remembers its task. */
interface TaskChoice extends vscode.QuickPickItem {
  task: vscode.Task;
}

/** The text of a command or an argument, quoted or not. */
function plainText(value: string | vscode.ShellQuotedString): string {
  return typeof value === 'string' ? value : value.value;
}

/**
 * The task's definition plus what it runs. VS Code gives a tasks.json task only `{type, _key, id}`, so without the
 * command and its arguments two tasks with the same label can't be told apart.
 */
function definitionOf(task: vscode.Task): Record<string, unknown> {
  const definition: Record<string, unknown> = { ...task.definition };
  const execution = task.execution;
  if (execution instanceof vscode.ShellExecution) {
    definition.command = plainText(execution.commandLine ?? execution.command ?? '');
    definition.args = argsOf(definition, execution.args.map(plainText));
  } else if (execution instanceof vscode.ProcessExecution) {
    definition.command = execution.process;
    definition.args = argsOf(definition, [...execution.args]);
  }
  return definition;
}

/**
 * The arguments to compare. An empty list is evidence too: the task runs no arguments, so it doesn't match an entry
 * that asks for some. But a provider task built from a command line has no separate arguments, and its definition
 * keeps its own, so those stay when the definition has them.
 */
function argsOf(definition: Record<string, unknown>, fromExecution: unknown[]): unknown {
  return fromExecution.length === 0 && 'args' in definition ? definition.args : fromExecution;
}

function infoOf(task: vscode.Task): HostTaskInfo {
  return {
    name: task.name,
    source: task.source,
    // Read only for the few tasks that share a name.
    get definition() {
      return definitionOf(task);
    },
    folderKey: folderKeyOfScope(task.scope),
  };
}

/** What a picker row says the task runs: its command and arguments, or its name when it has no command. */
function commandText(task: vscode.Task): string {
  const { command, args } = definitionOf(task);
  if (typeof command !== 'string' || command === '') {
    return task.name;
  }
  return Array.isArray(args) ? [command, ...args.map(argText)].join(' ') : command;
}

/** One argument as text. Definitions of other execution kinds may hold quoted strings (`{ value, quoting }`). */
function argText(arg: unknown): string {
  if (typeof arg === 'string') {
    return arg;
  }
  if (typeof arg === 'object' && arg !== null && 'value' in arg && typeof arg.value === 'string') {
    return arg.value;
  }
  return JSON.stringify(arg) ?? String(arg);
}

/** Asks which of several tasks to run, one row per task with its source, type and command. Undefined on Escape. */
async function pickTask(entry: TaskEntry, candidates: readonly vscode.Task[]): Promise<vscode.Task | undefined> {
  const items: TaskChoice[] = candidates.map((task) => ({
    label: task.source,
    description: task.definition.type,
    detail: commandText(task),
    task,
  }));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: `Which task should run for "${entry.label}"?`, matchOnDescription: true });
  return picked?.task;
}

/** Runs entries as VS Code tasks. `fetchTasks()` is only called from here, and only when a task runs. */
export class TaskRunner {
  private readonly dispatcher: TaskDispatcher<vscode.Task>;

  constructor(log: Logger, context: RunnerContext) {
    const host: DispatchHost<vscode.Task> = {
      platform: platformOf(process.platform),
      fetchTasks: () => Promise.resolve(vscode.tasks.fetchTasks()),
      info: infoOf,
      execute: (task) => Promise.resolve(vscode.tasks.executeTask(task)),
      // Not awaited: the promise settles only when the user dismisses the message.
      showWarning: (message) => void vscode.window.showWarningMessage(message),
      pick: pickTask,
      log,
    };
    this.dispatcher = new TaskDispatcher(host, context);
  }

  /** Forgets the fetched tasks of one folder. */
  dropFolder(key: string): void {
    this.dispatcher.dropFolder(key);
  }

  /** Forgets every fetched task. */
  clear(): void {
    this.dispatcher.clear();
  }

  /** The generation of a folder's fetched tasks. Take it when an entry is resolved and pass it to `run`. */
  generationOf(key: string): number {
    return this.dispatcher.generationOf(key);
  }

  /**
   * Runs the VS Code task of `entry`. Tells the user when there is none or it fails to start. A `generation` taken
   * when the entry was resolved makes a change since then count: the entry is looked up again, not run.
   */
  run(entry: TaskEntry, generation?: number): Promise<void> {
    return this.dispatcher.run(entry, generation);
  }
}
