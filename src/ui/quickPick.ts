import * as vscode from 'vscode';
import { VSCODE_RUN_TASK_COMMAND } from '../constants';
import type { TaskBarServices } from '../contracts';
import type { TaskItem, TaskView } from '../model';
import { COMMENT_PIN_TOOLTIP, displayName, groupItems, groupLabel, pinAction, rowIconId } from './text';

/** What a row button does. */
export type RowAction = 'goToDefinition' | 'pin' | 'unpin' | 'revealPinComment';

/** A QuickPick button that knows its action. */
export interface RowButton extends vscode.QuickInputButton {
  readonly action: RowAction;
}

/** A QuickPick entry: a group separator, a task row, the "Run Task..." row, or the inert "Loading tasks" row. */
export type TaskPickItem =
  | (vscode.QuickPickItem & { readonly type: 'separator' })
  | (Omit<vscode.QuickPickItem, 'buttons'> & { readonly type: 'task'; readonly task: TaskItem; readonly buttons: readonly RowButton[] })
  | (vscode.QuickPickItem & { readonly type: 'runTask' })
  | (vscode.QuickPickItem & { readonly type: 'loading' });

const PLACEHOLDER = 'Select a task to run';

/**
 * The `iconPath` of a task row, spread into a QuickPick item. Empty when the task shows no icon.
 * VS Code drops the color of a ThemeIcon in a QuickPick, so the icon is plain.
 */
export function rowIconPath(task: TaskItem): { iconPath?: vscode.ThemeIcon } {
  const icon = rowIconId(task);
  return icon === undefined ? {} : { iconPath: new vscode.ThemeIcon(icon) };
}

/** A row button with a codicon. It has no color: VS Code drops it in a QuickPick. */
function rowButton(action: RowAction, icon: string, tooltip: string): RowButton {
  return { action, iconPath: new vscode.ThemeIcon(icon), tooltip };
}

/** The row buttons: go to definition, then the pin toggle. */
function buttonsFor(task: TaskItem): RowButton[] {
  const definition = rowButton('goToDefinition', 'go-to-file', 'Go to Definition');
  switch (pinAction(task)) {
    case 'pin':
      return [definition, rowButton('pin', 'pin', 'Pin')];
    // A comment pin lives in the file, so the only thing to do is to open it.
    case 'revealPinComment':
      return [definition, rowButton('revealPinComment', 'pinned', COMMENT_PIN_TOOLTIP)];
    case 'unpin':
      return [definition, rowButton('unpin', 'pinned', 'Unpin')];
  }
}

function taskRow(task: TaskItem): TaskPickItem {
  return {
    type: 'task',
    task,
    label: displayName(task),
    ...(task.detail ? { description: task.detail } : {}),
    ...rowIconPath(task),
    buttons: buttonsFor(task),
  };
}

function separator(label: string): TaskPickItem {
  return { type: 'separator', kind: vscode.QuickPickItemKind.Separator, label };
}

/** Builds the QuickPick entries for a view: separators, pinned then unpinned rows, then the "Run Task..." row. */
export function buildPickItems(view: TaskView): TaskPickItem[] {
  const items: TaskPickItem[] = [];
  for (const group of view.groups) {
    const rows = groupItems(group);
    if (rows.length === 0) {
      continue;
    }
    if (view.showGroupHeaders) {
      items.push(separator(groupLabel(group)));
    }
    items.push(...rows.map(taskRow));
  }
  // An unlabeled separator is a plain line above the "Run Task..." row.
  items.push(separator(''));
  items.push({ type: 'runTask', label: 'Run Task...', iconPath: new vscode.ThemeIcon('play'), alwaysShow: true });
  return items;
}

/**
 * The entries shown until the first load ends: one row that does nothing when accepted. The "Run Task..." row waits
 * for the load, so an early Enter can't leave for VS Code's own picker in a workspace that has tasks.
 */
export function buildLoadingItems(): TaskPickItem[] {
  return [{ type: 'loading', label: 'Loading tasks...', iconPath: new vscode.ThemeIcon('loading~spin'), alwaysShow: true }];
}

/** True for the buttons this list made, which carry their action. */
function isRowButton(button: vscode.QuickInputButton): button is RowButton {
  return 'action' in button;
}

/**
 * The task list QuickPick. At most one is open at a time.
 * Row buttons show only on the hovered row and can't be reached with the keyboard, so `Pin Task...` and
 * `Unpin Task...` are the keyboard path.
 */
export class TaskList implements vscode.Disposable {
  private open: { readonly quickPick: vscode.QuickPick<TaskPickItem>; readonly listeners: vscode.Disposable } | undefined;
  /** True while the open list shows "Loading tasks" instead of the view. */
  private loading = false;

  constructor(private readonly services: TaskBarServices) {}

  /** Starts an async action from an event handler and logs a failure, so it never becomes an unhandled rejection. */
  private runSafely(promise: Promise<void>): void {
    promise.catch((error: unknown) => {
      this.services.log.error('Task list action failed', error);
    });
  }

  /** The open QuickPick, undefined when the list is closed. */
  get quickPick(): vscode.QuickPick<TaskPickItem> | undefined {
    return this.open?.quickPick;
  }

  /**
   * Opens the list, or focuses the one already open. With `loading` it opens on the "Loading tasks" row and keeps it
   * until `finishLoading()`, since the view isn't known yet.
   */
  show(options: { readonly loading?: boolean } = {}): void {
    if (this.open) {
      this.open.quickPick.show();
      return;
    }
    this.loading = options.loading === true;
    const quickPick = vscode.window.createQuickPick<TaskPickItem>();
    quickPick.placeholder = PLACEHOLDER;
    quickPick.matchOnDescription = true;
    this.render(quickPick, this.services.view);
    const listeners = vscode.Disposable.from(
      quickPick.onDidAccept(() => {
        const picked = quickPick.selectedItems[0] ?? quickPick.activeItems[0];
        if (picked) {
          this.runSafely(this.accept(picked));
        }
      }),
      quickPick.onDidTriggerItemButton((event) => {
        this.runSafely(this.triggerButton(event.item, event.button));
      }),
      quickPick.onDidHide(() => this.close()),
      // Followed only while open: the subscription goes away with the list.
      this.services.onDidChangeView((view) => this.render(quickPick, view)),
    );
    this.open = { quickPick, listeners };
    quickPick.show();
  }

  /** Ends the "Loading tasks" state: the open list, if any, shows the view from now on. */
  finishLoading(): void {
    this.loading = false;
    this.renderOpen();
  }

  /** Handles accepting an entry: closes the list, then runs the task or opens VS Code's Run Task picker. "Loading tasks" does nothing. */
  async accept(item: TaskPickItem): Promise<void> {
    if (item.type === 'task') {
      this.hide();
      await this.services.run(item.task.entry);
    } else if (item.type === 'runTask') {
      this.hide();
      await vscode.commands.executeCommand(VSCODE_RUN_TASK_COMMAND);
    }
  }

  /** Handles a row button. Pin actions keep the list open, go to definition closes it. */
  async triggerButton(item: TaskPickItem, button: vscode.QuickInputButton): Promise<void> {
    if (item.type !== 'task' || !isRowButton(button)) {
      return;
    }
    const { entry } = item.task;
    switch (button.action) {
      case 'goToDefinition':
        this.hide();
        await this.services.goToDefinition(entry);
        break;
      case 'revealPinComment':
        // The row may be older than a saved change, so the services look again: they open the comment when there
        // still is one, else unpin. When the row's task is gone or hidden by then, the pin stays and a message says
        // why. Opening an editor usually follows, so the list closes first.
        this.hide();
        await this.services.unpin(entry);
        break;
      case 'pin':
      case 'unpin': {
        await (button.action === 'pin' ? this.services.pin(entry) : this.services.unpin(entry));
        // The view event usually arrives on its own. Rendering again is harmless and covers a service that waits for the debounce.
        this.renderOpen();
        break;
      }
    }
  }

  /** Closes the list if it is open. */
  hide(): void {
    this.close();
  }

  /** Closes the list if it is open. */
  dispose(): void {
    this.close();
  }

  /** Renders the services' latest view into the open list, if any. */
  private renderOpen(): void {
    const quickPick = this.open?.quickPick;
    if (quickPick) {
      this.render(quickPick, this.services.view);
    }
  }

  /** Replaces the items and puts the cursor back on the row of the same task. */
  private render(quickPick: vscode.QuickPick<TaskPickItem>, view: TaskView): void {
    const active = quickPick.activeItems[0];
    const activeId = active?.type === 'task' ? active.task.entry.id : undefined;
    const items = this.loading ? buildLoadingItems() : buildPickItems(view);
    quickPick.busy = this.loading;
    quickPick.items = items;
    const same = activeId === undefined ? undefined : items.find((i) => i.type === 'task' && i.task.entry.id === activeId);
    if (same) {
      quickPick.activeItems = [same];
    }
  }

  /** Tears the list down once, whether it was closed by us or by the user. */
  private close(): void {
    const open = this.open;
    if (!open) {
      return;
    }
    this.open = undefined;
    this.loading = false;
    open.listeners.dispose();
    open.quickPick.dispose();
  }
}
