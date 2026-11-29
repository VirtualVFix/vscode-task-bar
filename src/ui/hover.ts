import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskGroup, TaskItem, TaskView } from '../model';
import { COMMENT_PIN_TOOLTIP, commandUri, escapeMarkdown, groupItems, pinAction, withIconText } from './text';

/** Only our own commands may run from the hover. VS Code's Run Task stays out, the QuickPick has that row. */
const ENABLED_COMMANDS = [COMMANDS.runTask, COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem];

/** A link whose text is a codicon, with a tooltip from the title. */
function iconLink(icon: string, title: string, command: string, id: string): string {
  return `[$(${icon})](${commandUri(command, [id])} "${title}")`;
}

/** The pin toggle of a row. `unpinItem` on a comment pin opens the comment, so only the title differs. */
function pinLink(item: TaskItem): string {
  const id = item.entry.id;
  switch (pinAction(item)) {
    case 'pin':
      return iconLink('pin', 'Pin', COMMANDS.pinItem, id);
    case 'revealPinComment':
      return iconLink('pinned', COMMENT_PIN_TOOLTIP, COMMANDS.unpinItem, id);
    case 'unpin':
      return iconLink('pinned', 'Unpin', COMMANDS.unpinItem, id);
  }
}

/** One task: icon, the name as a run link, the detail, then the go to definition and pin links. */
function rowLine(item: TaskItem): string {
  const id = item.entry.id;
  const name = escapeMarkdown(item.name.trim() || item.entry.label, true);
  const detail = item.detail ? ` ${escapeMarkdown(item.detail)}` : '';
  const runLink = `[${name}](${commandUri(COMMANDS.runTask, [id])} "Run")`;
  const definitionLink = iconLink('go-to-file', 'Go to Definition', COMMANDS.goToDefinition, id);
  return `${withIconText(item, runLink)}${detail} ${definitionLink} ${pinLink(item)}`;
}

/** The lines of one group: an optional bold folder name, then its rows. */
function groupLines(group: TaskGroup, showHeader: boolean): string[] {
  const header = showHeader ? [`**${escapeMarkdown(group.folder.name)}**`] : [];
  return [...header, ...groupItems(group).map(rowLine)];
}

/** The task list as trusted Markdown for the main item's tooltip in `hover` mode. */
export function buildHoverMarkdown(view: TaskView): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: ENABLED_COMMANDS };
  const groups = view.groups.filter((g) => groupItems(g).length > 0);
  // Two trailing spaces make a hard line break, so each row stays on its own line.
  md.value = groups.length === 0 ? 'No tasks found' : groups.map((g) => groupLines(g, view.showGroupHeaders).join('  \n')).join('\n\n');
  return md;
}
