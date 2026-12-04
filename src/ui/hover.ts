import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskView } from '../model';
import { buildHoverText, HOVER_ROW_LIMIT } from './hoverText';

export { HOVER_ROW_LIMIT };

/** Only our own commands may run from a hover link. VS Code's Run Task stays out, the QuickPick has that row. Show Tasks is the "more tasks" link. */
const ENABLED_COMMANDS = [COMMANDS.showTasks, COMMANDS.runTask, COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem];

/**
 * The task list as Markdown for the main item's tooltip, with links that run only our own commands.
 * In `statusBar` mode, when VS Code has `workbench.action.showHover`, a click or Enter on the item focuses the hover,
 * so Tab reaches the links.
 * A plain mouse hover still hides on a key press. `warn` gets a message for each icon id the hover leaves out.
 */
export function buildHoverMarkdown(view: TaskView, warn?: (message: string) => void): vscode.MarkdownString {
  // The second argument turns on `$(icon)` rendering.
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: ENABLED_COMMANDS };
  md.value = buildHoverText(view, warn);
  return md;
}
