import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskGroup, TaskItem, TaskView } from '../model';
import { commandUri, escapeMarkdown, iconText } from './text';

/** Only our own commands may run from the hover. VS Code's Run Task stays out, the QuickPick has that row. */
const ENABLED_COMMANDS = [COMMANDS.runTask, COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem];

/** A link whose text is a codicon, with a tooltip from the title. */
function iconLink(icon: string, title: string, command: string, id: string): string {
  return `[$(${icon})](${commandUri(command, [id])} "${title}")`;
}

function rowLine(item: TaskItem): string {
  const id = item.entry.id;
  const icon = iconText(item);
  const name = escapeMarkdown(item.name.trim() || item.entry.label, true);
  const detail = item.detail ? ` ${escapeMarkdown(item.detail)}` : '';
  const pin =
    item.pinSource === 'comment'
      ? iconLink('pinned', 'Pinned by a comment: open it', COMMANDS.unpinItem, id)
      : item.pinned
        ? iconLink('pinned', 'Unpin', COMMANDS.unpinItem, id)
        : iconLink('pin', 'Pin', COMMANDS.pinItem, id);
  const link = `[${name}](${commandUri(COMMANDS.runTask, [id])} "Run")`;
  return `${icon === '' ? '' : `${icon} `}${link}${detail} ${iconLink('go-to-file', 'Go to Definition', COMMANDS.goToDefinition, id)} ${pin}`;
}

function groupLines(group: TaskGroup, showHeader: boolean): string[] {
  const header = showHeader ? [`**${escapeMarkdown(group.folder.name)}**`] : [];
  return [...header, ...[...group.pinned, ...group.unpinned].map(rowLine)];
}

/** The task list as trusted Markdown for the main item's tooltip in `hover` mode. */
export function buildHoverMarkdown(view: TaskView): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: ENABLED_COMMANDS };
  const groups = view.groups.filter((g) => g.pinned.length + g.unpinned.length > 0);
  // Two trailing spaces make a hard line break, so each row stays on its own line.
  md.value = groups.length === 0 ? 'No tasks found' : groups.map((g) => groupLines(g, view.showGroupHeaders).join('  \n')).join('\n\n');
  return md;
}
