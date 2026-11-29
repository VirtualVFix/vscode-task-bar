import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskBarServices } from '../contracts';
import type { TaskEntry, TaskItem, TaskView } from '../model';
import { rowIconPath, type TaskList } from './quickPick';
import { allItems, displayName, groupLabel, pinAction } from './text';

/** A command handler, as passed to `registerCommand`. */
export type CommandHandler = (...args: unknown[]) => Promise<void>;

/** What the command handlers need. */
export interface CommandDeps {
  readonly services: TaskBarServices;
  readonly list: TaskList;
}

/** A task row offered by the pin and unpin pickers. */
interface TaskChoice extends vscode.QuickPickItem {
  readonly task: TaskItem;
}

/** The task for a `taskBar.runTask` argument: a task id, a label, or a 1-based button number. Undefined when nothing matches. */
export function resolveTaskArg(services: TaskBarServices, arg: unknown): TaskEntry | undefined {
  if (typeof arg === 'number') {
    return Number.isInteger(arg) && arg >= 1 ? services.view.buttons[arg - 1]?.entry : undefined;
  }
  // A numeric string is a label: only a real number counts as a button number.
  return typeof arg === 'string' && arg !== '' ? services.findEntry(arg) : undefined;
}

/** A command argument for a log line. Falls back to `String` for values JSON can't take, like cycles. */
function describeArg(arg: unknown): string {
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

/** True when a comment in the task file pins the task, so unpinning means editing the file. */
function isCommentPin(view: TaskView, entry: TaskEntry): boolean {
  const item = allItems(view).find((i) => i.entry.id === entry.id);
  return item ? pinAction(item) === 'revealPinComment' : entry.pinComment !== undefined;
}

/** Unpins a task, or opens the comment that pins it when the pin lives in the task file. */
async function unpinOrReveal(services: TaskBarServices, entry: TaskEntry): Promise<void> {
  await (isCommentPin(services.view, entry) ? services.revealPinComment(entry) : services.unpin(entry));
}

/** Asks which task to pin or unpin. Resolves to undefined when the user cancels. */
async function pickTask(view: TaskView, pinned: boolean, placeHolder: string): Promise<TaskItem | undefined> {
  const choices: TaskChoice[] = view.groups.flatMap((group) =>
    (pinned ? group.pinned : group.unpinned).map((task) => ({
      label: displayName(task),
      ...(view.showGroupHeaders ? { description: groupLabel(group) } : {}),
      ...rowIconPath(task),
      task,
    })),
  );
  const picked = await vscode.window.showQuickPick(choices, { placeHolder, matchOnDescription: true });
  return picked?.task;
}

/**
 * Handlers for every command id in `COMMANDS`, keyed by id.
 * `pinTask` and `unpinTask` are the keyboard path to pinning, since the list's row buttons are mouse only.
 * The `...Item` and `goToDefinition` handlers take a task id or label, because hover links pass one.
 */
export function createCommandHandlers(deps: CommandDeps): Record<string, CommandHandler> {
  const { services, list } = deps;

  /** Finds a task by id or label. Unlike `resolveTaskArg`, a number is never a button number here. */
  const findByIdOrLabel = (arg: unknown): TaskEntry | undefined =>
    typeof arg === 'string' && arg !== '' ? services.findEntry(arg) : undefined;

  /** Runs `action` on the task the first argument names, or logs a warning when it names none. */
  const withTask = (
    command: string,
    action: (entry: TaskEntry) => Promise<void>,
    resolve: (arg: unknown) => TaskEntry | undefined = findByIdOrLabel,
  ): CommandHandler => {
    return async (...args) => {
      const arg = args[0];
      const entry = resolve(arg);
      if (!entry) {
        services.log.warn(`${command}: no task for ${describeArg(arg)}`);
        return;
      }
      await action(entry);
    };
  };

  return {
    [COMMANDS.showTasks]: async () => {
      list.show();
    },
    [COMMANDS.refresh]: () => services.refresh(),
    [COMMANDS.pinTask]: async () => {
      const view = services.view;
      const items = allItems(view);
      const total = items.length;
      if (total === 0 || items.every((i) => i.pinned)) {
        void vscode.window.showInformationMessage(total === 0 ? 'No tasks found.' : 'All tasks are pinned.');
        return;
      }
      const task = await pickTask(view, false, 'Select a task to pin');
      if (task) {
        await services.pin(task.entry);
      }
    },
    [COMMANDS.unpinTask]: async () => {
      const view = services.view;
      if (!allItems(view).some((i) => i.pinned)) {
        void vscode.window.showInformationMessage('No pinned tasks.');
        return;
      }
      const task = await pickTask(view, true, 'Select a task to unpin');
      if (task) {
        await unpinOrReveal(services, task.entry);
      }
    },
    [COMMANDS.runTask]: withTask(COMMANDS.runTask, (entry) => services.run(entry), (arg) => resolveTaskArg(services, arg)),
    [COMMANDS.goToDefinition]: withTask(COMMANDS.goToDefinition, (entry) => services.goToDefinition(entry)),
    [COMMANDS.pinItem]: withTask(COMMANDS.pinItem, (entry) => services.pin(entry)),
    [COMMANDS.unpinItem]: withTask(COMMANDS.unpinItem, (entry) => unpinOrReveal(services, entry)),
  };
}

/** Registers every handler under its command id and returns one disposable for all of them. */
export function registerCommands(handlers: Record<string, CommandHandler>): vscode.Disposable {
  return vscode.Disposable.from(
    ...Object.entries(handlers).map(([id, handler]) => vscode.commands.registerCommand(id, handler)),
  );
}
