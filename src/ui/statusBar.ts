import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import { DEFAULT_SETTINGS, type TaskItem, type TaskView } from '../model';
import { toBackground, toForeground } from './colors';
import { buttonFallbackId, buttonItemId, planButtons } from './buttonPlan';
import { buildHoverMarkdown } from './hover';
import { buttonAccessibilityLabel, buttonText, displayName, mainAccessibilityLabel, stripIcons } from './text';

/** Options for the presenter. Tests pass their own id prefix, so their items don't clash with the extension's. */
export interface PresenterOptions {
  /** Prefix of every status bar item id. Default `taskBar`. */
  idPrefix?: string;
  /** Whether `SHOW_HOVER_COMMAND` exists in this VS Code. Default `false`. `createUi` sets it from its startup check. */
  canShowHover?: boolean;
  /** Gets a message for a problem in a task file the hover works around, like an icon id it leaves out. Default: ignored. */
  warn?: (message: string) => void;
}

/** VS Code's own command that shows and focuses the hover of the focused element. It is absent in VS Code 1.81.0 and present in 1.148, so `createUi` checks for it at runtime. */
export const SHOW_HOVER_COMMAND = 'workbench.action.showHover';

/** Whether this VS Code has `SHOW_HOVER_COMMAND`. Asks VS Code on every call, so it doesn't cache. */
export async function hasShowHoverCommand(): Promise<boolean> {
  const commands = await vscode.commands.getCommands(true);
  return commands.includes(SHOW_HOVER_COMMAND);
}

/** A task button and the task it belongs to. */
export interface TaskButton {
  readonly taskId: string;
  readonly item: vscode.StatusBarItem;
}

/** Priority of the main item. Buttons follow with one less per position, so they sit to its right. */
const MAIN_PRIORITY = 100;
/** Every item sits on the left, next to the main item. */
const ALIGNMENT = vscode.StatusBarAlignment.Left;

/**
 * Creates the button of a task at `priority`, falling back to `buttonFallbackId` when needed.
 * Why: the extension host caches the alignment and priority of every id it has seen for the whole session, even after
 * dispose, and priority is read-only. So a button that moved (reorder, new pin, sort change) would come back at its
 * old place under its old id. When VS Code hands back a different priority, the item is made again under an id
 * that carries the priority, which VS Code hasn't seen at that place yet.
 */
function createItem(prefix: string, taskId: string, priority: number): vscode.StatusBarItem {
  const created = vscode.window.createStatusBarItem(buttonItemId(prefix, taskId), ALIGNMENT, priority);
  if (created.priority === priority) {
    return created;
  }
  created.dispose();
  return vscode.window.createStatusBarItem(buttonFallbackId(prefix, taskId, priority), ALIGNMENT, priority);
}

/** A button and its index in the status bar. A button whose index changes is created again, see `createItem`. */
interface PlacedButton extends TaskButton {
  readonly index: number;
}

/** Renders the main item and the task buttons, updating them in place on each view. */
export class StatusBarPresenter implements vscode.Disposable {
  private readonly prefix: string;
  private readonly warn: ((message: string) => void) | undefined;
  private main: vscode.StatusBarItem | undefined;
  private placed: PlacedButton[] = [];
  private canShowHover: boolean;
  private lastView: TaskView | undefined;

  constructor(options: PresenterOptions = {}) {
    this.prefix = options.idPrefix ?? 'taskBar';
    this.canShowHover = options.canShowHover ?? false;
    this.warn = options.warn;
  }

  /** The main item, undefined when `statusBar.showMainItem` is off. */
  get mainItem(): vscode.StatusBarItem | undefined {
    return this.main;
  }

  /** The task buttons in status bar order. */
  get buttons(): readonly TaskButton[] {
    return this.placed;
  }

  /** Renders the view: creates, updates and disposes items as needed. */
  update(view: TaskView): void {
    this.lastView = view;
    this.updateMain(view);
    this.updateButtons(view.buttons);
  }

  /** Stores whether the hover command exists and renders the main item again with the last view. No-op before the first `update`. */
  setCanShowHover(available: boolean): void {
    this.canShowHover = available;
    if (this.lastView) {
      this.updateMain(this.lastView);
    }
  }

  /** Disposes the main item and every button. */
  dispose(): void {
    this.main?.dispose();
    this.main = undefined;
    this.placed.forEach((button) => button.item.dispose());
    this.placed = [];
    // Without the view, a later `setCanShowHover` can't recreate an item nobody owns.
    this.lastView = undefined;
  }

  /** Creates, updates or removes the main item for `showMainItem` and `openOnClick`. */
  private updateMain(view: TaskView): void {
    const { openOnClick, showMainItem, mainLabel, mainColor } = view.settings;
    if (!showMainItem) {
      this.main?.dispose();
      this.main = undefined;
      return;
    }
    if (!this.main) {
      const created = vscode.window.createStatusBarItem(`${this.prefix}.main`, ALIGNMENT, MAIN_PRIORITY);
      created.name = 'Task Bar';
      this.main = created;
    }
    // Showing the hover is the click target only when this VS Code has the command, else the QuickPick opens.
    this.main.command = openOnClick === 'statusBar' && this.canShowHover ? SHOW_HOVER_COMMAND : COMMANDS.showTasks;
    // An empty text would hide the item and leave no way to open the list with the mouse.
    this.main.text = mainLabel.trim() === '' ? DEFAULT_SETTINGS.mainLabel : mainLabel;
    this.main.color = toForeground(mainColor);
    // A lazy tooltip is proposed API only, so the hover is rebuilt on every view.
    this.main.tooltip = buildHoverMarkdown(view, this.warn);
    this.main.accessibilityInformation = { label: mainAccessibilityLabel(view), role: 'button' };
    this.main.show();
  }

  /** Keeps buttons whose task stayed at the same index and recreates the rest. */
  private updateButtons(items: readonly TaskItem[]): void {
    const plan = planButtons(
      this.placed,
      items.map((item) => item.entry.id),
    );
    // Dispose first: a new item must not share its id with one that is still alive.
    plan.dispose.forEach((button) => button.item.dispose());

    this.placed = items.map((item, index) => {
      const button = plan.keep[index] ?? this.createButton(item, index);
      this.render(button.item, item);
      return button;
    });
  }

  /** Makes the button of a task at its place. Priority is `MAIN_PRIORITY - 1 - index`. The id stays the same for a task. */
  private createButton(item: TaskItem, index: number): PlacedButton {
    const taskId = item.entry.id;
    const statusItem = createItem(this.prefix, taskId, MAIN_PRIORITY - 1 - index);
    statusItem.command = { title: 'Run Task', command: COMMANDS.runTask, arguments: [taskId] };
    return { taskId, item: statusItem, index };
  }

  /** Copies a task's text, colors and tooltip onto its button. */
  private render(statusItem: vscode.StatusBarItem, item: TaskItem): void {
    // The name is the label in VS Code's status bar menu, where the user can hide a single button.
    const name = stripIcons(displayName(item)).trim() || item.entry.label;
    statusItem.name = `Task Bar: ${name}`;
    statusItem.text = buttonText(item);
    // With a background set, VS Code replaces this color with the matching error or warning foreground.
    statusItem.color = toForeground(item.color);
    statusItem.backgroundColor = toBackground(item.backgroundColor);
    // The detail comes from a task file, so it is always a plain string, never Markdown.
    statusItem.tooltip = item.detail || undefined;
    statusItem.accessibilityInformation = { label: buttonAccessibilityLabel(item), role: 'button' };
    statusItem.show();
  }
}
