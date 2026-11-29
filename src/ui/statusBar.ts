import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import { DEFAULT_SETTINGS, type TaskItem, type TaskView } from '../model';
import { toBackground, toForeground } from './colors';
import { buildHoverMarkdown } from './hover';
import { buttonText, stripIcons, summaryText } from './text';

/** Options for the presenter. Tests pass their own id prefix, so their items don't clash with the extension's. */
export interface PresenterOptions {
  /** Prefix of every status bar item id. Default `taskBar`. */
  idPrefix?: string;
}

/** A task button and the task it belongs to. */
export interface TaskButton {
  readonly taskId: string;
  readonly item: vscode.StatusBarItem;
}

/** Priority of the main item. Buttons follow with one less per position, so they sit to its right. */
const MAIN_PRIORITY = 100;
const ALIGNMENT = vscode.StatusBarAlignment.Left;

/**
 * Creates a status bar item. The extension host gives an id it has seen before the priority it had the first time,
 * so a button that moved would keep its old place. Then the item is made again under an id that carries the priority.
 */
function createItem(id: string, priority: number): vscode.StatusBarItem {
  const created = vscode.window.createStatusBarItem(id, ALIGNMENT, priority);
  if (created.priority === priority) {
    return created;
  }
  created.dispose();
  return vscode.window.createStatusBarItem(`${id}@${priority}`, ALIGNMENT, priority);
}

/** A button remembers its position: priority is read-only, so a moved button is created again. */
interface PlacedButton extends TaskButton {
  readonly index: number;
}

/** Renders the main item and the task buttons, updating them in place on each view. */
export class StatusBarPresenter implements vscode.Disposable {
  private readonly prefix: string;
  private main: vscode.StatusBarItem | undefined;
  private placed: PlacedButton[] = [];

  constructor(options: PresenterOptions = {}) {
    this.prefix = options.idPrefix ?? 'taskBar';
  }

  /** The main item, undefined in `commandPalette` mode. */
  get mainItem(): vscode.StatusBarItem | undefined {
    return this.main;
  }

  /** The task buttons in status bar order. */
  get buttons(): readonly TaskButton[] {
    return this.placed;
  }

  /** Renders the view: creates, updates and disposes items as needed. */
  update(view: TaskView): void {
    this.updateMain(view);
    this.updateButtons(view.buttons);
  }

  dispose(): void {
    this.main?.dispose();
    this.main = undefined;
    this.placed.forEach((button) => button.item.dispose());
    this.placed = [];
  }

  private updateMain(view: TaskView): void {
    const { openOn, mainLabel, mainColor } = view.settings;
    if (openOn === 'commandPalette') {
      this.main?.dispose();
      this.main = undefined;
      return;
    }
    if (!this.main) {
      const created = vscode.window.createStatusBarItem(`${this.prefix}.main`, ALIGNMENT, MAIN_PRIORITY);
      created.name = 'Task Bar';
      created.command = COMMANDS.showTasks;
      this.main = created;
    }
    // An empty text would hide the item and leave no way to open the list with the mouse.
    this.main.text = mainLabel.trim() === '' ? DEFAULT_SETTINGS.mainLabel : mainLabel;
    this.main.color = toForeground(mainColor);
    this.main.tooltip = openOn === 'hover' ? buildHoverMarkdown(view) : `Task Bar: ${summaryText(view)}`;
    this.main.show();
  }

  private updateButtons(items: readonly TaskItem[]): void {
    const keep = new Map<string, PlacedButton>();
    items.forEach((item, index) => {
      const existing = this.placed.find((button) => button.taskId === item.entry.id);
      if (existing && existing.index === index) {
        keep.set(existing.taskId, existing);
      }
    });
    // Dispose first: a new item must not share its id with one that is still alive.
    this.placed.filter((button) => keep.get(button.taskId) !== button).forEach((button) => button.item.dispose());

    this.placed = items.map((item, index) => {
      const button = keep.get(item.entry.id) ?? this.createButton(item, index);
      this.render(button.item, item);
      return button;
    });
  }

  private createButton(item: TaskItem, index: number): PlacedButton {
    const taskId = item.entry.id;
    const statusItem = createItem(`${this.prefix}.task.${taskId}`, MAIN_PRIORITY - 1 - index);
    statusItem.command = { title: 'Run Task', command: COMMANDS.runTask, arguments: [taskId] };
    return { taskId, item: statusItem, index };
  }

  private render(statusItem: vscode.StatusBarItem, item: TaskItem): void {
    const name = stripIcons(item.name).trim() || item.entry.label;
    statusItem.name = `Task Bar: ${name}`;
    statusItem.text = buttonText(item);
    statusItem.color = toForeground(item.color);
    statusItem.backgroundColor = toBackground(item.backgroundColor);
    // The detail comes from a task file, so it is always a plain string, never Markdown.
    statusItem.tooltip = item.detail || undefined;
    statusItem.show();
  }
}
