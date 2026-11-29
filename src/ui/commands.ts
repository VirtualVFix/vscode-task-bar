import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskBarServices } from '../contracts';
import type { TaskEntry, TaskItem, TaskView } from '../model';
import type { TaskList } from './quickPick';
import { rowIconId } from './text';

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

function describeArg(arg: unknown): string {
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

function allItems(view: TaskView): TaskItem[] {
  return view.groups.flatMap((g) => [...g.pinned, ...g.unpinned]);
}

/** True when a comment in the task file pins the task, so unpinning means editing the file. */
function isCommentPin(view: TaskView, entry: TaskEntry): boolean {
  const item = allItems(view).find((i) => i.entry.id === entry.id);
  return item ? item.pinSource === 'comment' : entry.pinComment !== undefined;
}

async function unpinOrReveal(services: TaskBarServices, entry: TaskEntry): Promise<void> {
  await (isCommentPin(services.view, entry) ? services.revealPinComment(entry) : services.unpin(entry));
}

/** Asks which task to pin or unpin. Resolves to undefined when the user cancels. */
async function pickTask(view: TaskView, pinned: boolean, placeHolder: string): Promise<TaskItem | undefined> {
  const choices: TaskChoice[] = view.groups.flatMap((group) =>
    (pinned ? group.pinned : group.unpinned).map((task) => {
      const icon = rowIconId(task);
      return {
        label: task.name,
        ...(view.showGroupHeaders ? { description: group.folder.name } : {}),
        ...(icon === undefined ? {} : { iconPath: new vscode.ThemeIcon(icon) }),
        task,
      };
    }),
  );
  const picked = await vscode.window.showQuickPick(choices, { placeHolder, matchOnDescription: true });
  return picked?.task;
}

/** Handlers for every command id in `COMMANDS`, keyed by id. */
export function createCommandHandlers(deps: CommandDeps): Record<string, CommandHandler> {
  const { services, list } = deps;

  /** Runs `action` on the task a command argument names, or logs a warning when it names none. */
  const withTask = (command: string, action: (entry: TaskEntry) => Promise<void>): CommandHandler => {
    return async (...args) => {
      const arg = args[0];
      const entry = typeof arg === 'string' && arg !== '' ? services.findEntry(arg) : undefined;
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
      const total = allItems(view).length;
      if (total === 0 || allItems(view).every((i) => i.pinned)) {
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
    [COMMANDS.runTask]: async (...args) => {
      const arg = args[0];
      const entry = resolveTaskArg(services, arg);
      if (!entry) {
        services.log.warn(`${COMMANDS.runTask}: no task for ${describeArg(arg)}`);
        return;
      }
      await services.run(entry);
    },
    [COMMANDS.goToDefinition]: withTask(COMMANDS.goToDefinition, (entry) => services.goToDefinition(entry)),
    [COMMANDS.pinItem]: withTask(COMMANDS.pinItem, (entry) => services.pin(entry)),
    [COMMANDS.unpinItem]: withTask(COMMANDS.unpinItem, (entry) => unpinOrReveal(services, entry)),
  };
}

/** Registers every handler with VS Code. */
export function registerCommands(handlers: Record<string, CommandHandler>): vscode.Disposable {
  return vscode.Disposable.from(
    ...Object.entries(handlers).map(([id, handler]) => vscode.commands.registerCommand(id, handler)),
  );
}
