import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskBarServices } from '../contracts';
import { unpinCandidates } from '../core/view';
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

/** The task row with this id in the latest view, or undefined when it is gone. Pins the scope hides count too. */
function findItem(view: TaskView, id: string): TaskItem | undefined {
  return allItems(view).find((item) => item.entry.id === id) ?? unpinCandidates(view).find((candidate) => candidate.task.entry.id === id)?.task;
}

/**
 * True when a comment in the task file pins the task, so unpinning means editing the file. The services look again
 * when the unpin runs, in case a saved change is still loading.
 */
function isCommentPin(view: TaskView, entry: TaskEntry): boolean {
  const item = findItem(view, entry.id);
  return item ? pinAction(item) === 'revealPinComment' : entry.pinComment !== undefined;
}

/** Unpins a task, or opens the comment that pins it when the pin lives in the task file. */
async function unpinOrReveal(services: TaskBarServices, entry: TaskEntry): Promise<void> {
  await (isCommentPin(services.view, entry) ? services.revealPinComment(entry) : services.unpin(entry));
}

/** Asks which unpinned task to pin. Resolves to undefined when the user cancels. */
async function pickToPin(view: TaskView, placeHolder: string): Promise<TaskItem | undefined> {
  const choices: TaskChoice[] = view.groups.flatMap((group) =>
    group.unpinned.map((task) => ({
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
 * Asks which pinned task to unpin: the pins of the scope, then the visible pins of other folders, which carry their
 * folder name. Resolves to undefined when the user cancels.
 */
async function pickToUnpin(view: TaskView, placeHolder: string): Promise<TaskItem | undefined> {
  const inScope = new Set(allItems(view).map((item) => item.entry.id));
  const choices: TaskChoice[] = unpinCandidates(view).map(({ task, folder }) => ({
    label: displayName(task),
    // A pin outside the scope always says its folder: nothing else in the list does.
    ...(view.showGroupHeaders || !inScope.has(task.entry.id) ? { description: folder.name.trim() || 'Folder' } : {}),
    ...rowIconPath(task),
    task,
  }));
  const picked = await vscode.window.showQuickPick(choices, { placeHolder, matchOnDescription: true });
  return picked?.task;
}

/** True for a settled `ready`, false when it is still pending after a turn of the event loop. A rejection counts as settled. */
async function isSettled(ready: Promise<void>): Promise<boolean> {
  const pending = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 0));
  return Promise.race([ready.then(() => true, () => true), pending]);
}

/**
 * Handlers for every command id in `COMMANDS`, keyed by id.
 * `pinTask` and `unpinTask` are the keyboard path to pinning, since the list's row buttons are mouse only.
 * The `...Item`, `revealPinComment` and `goToDefinition` handlers take a task id or label, because hover links pass one.
 */
export function createCommandHandlers(deps: CommandDeps): Record<string, CommandHandler> {
  const { services, list } = deps;

  /** Finds a task by id or label. Unlike `resolveTaskArg`, a number is never a button number here. */
  const findByIdOrLabel = (arg: unknown): TaskEntry | undefined =>
    typeof arg === 'string' && arg !== '' ? services.findEntry(arg) : undefined;

  /** Waits for the first load. A failed load counts as settled: the commands still work on what is there. */
  const settled = async (): Promise<void> => {
    try {
      await services.ready;
    } catch {
      // The load failure is logged where it happened.
    }
  };

  /** The row picked earlier, as the latest view has it. Logs a warning and returns undefined when it is gone. */
  const latestPicked = (command: string, picked: TaskItem): TaskItem | undefined => {
    const latest = findItem(services.view, picked.entry.id);
    if (!latest) {
      services.log.warn(`${command}: no task for ${describeArg(picked.entry.id)}`);
    }
    return latest;
  };

  /** Runs `action` on the task the first argument names, or logs a warning when it names none. */
  const withTask = (
    command: string,
    action: (entry: TaskEntry) => Promise<void>,
    resolve: (arg: unknown) => TaskEntry | undefined = findByIdOrLabel,
  ): CommandHandler => {
    return async (...args) => {
      await settled();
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
      // Opens at once. Before the first load ends the list says so and does nothing, then fills in.
      if (await isSettled(services.ready)) {
        list.show();
        return;
      }
      list.show({ loading: true });
      await settled();
      list.finishLoading();
    },
    [COMMANDS.refresh]: () => services.refresh(),
    [COMMANDS.pinTask]: async () => {
      await settled();
      const view = services.view;
      const items = allItems(view);
      const total = items.length;
      if (total === 0 || items.every((i) => i.pinned)) {
        void vscode.window.showInformationMessage(total === 0 ? 'No tasks found.' : 'All tasks are pinned.');
        return;
      }
      const task = await pickToPin(view, 'Select a task to pin');
      const latest = task && latestPicked(COMMANDS.pinTask, task);
      if (latest) {
        await services.pin(latest.entry);
      }
    },
    [COMMANDS.unpinTask]: async () => {
      await settled();
      const view = services.view;
      if (unpinCandidates(view).length === 0) {
        void vscode.window.showInformationMessage('No pinned tasks.');
        return;
      }
      const task = await pickToUnpin(view, 'Select a task to unpin');
      const latest = task && latestPicked(COMMANDS.unpinTask, task);
      if (latest) {
        await unpinOrReveal(services, latest.entry);
      }
    },
    [COMMANDS.runTask]: withTask(COMMANDS.runTask, (entry) => services.run(entry), (arg) => resolveTaskArg(services, arg)),
    [COMMANDS.goToDefinition]: withTask(COMMANDS.goToDefinition, (entry) => services.goToDefinition(entry)),
    [COMMANDS.revealPinComment]: withTask(COMMANDS.revealPinComment, (entry) => services.revealPinComment(entry)),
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
