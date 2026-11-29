import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskGroup, TaskItem, TaskView } from '../model';
import { COMMENT_PIN_TOOLTIP, commandUri, displayName, escapeMarkdown, groupItems, pinAction, withIconText } from './text';

/** Only our own commands may run from a hover link. VS Code's Run Task stays out, the QuickPick has that row. */
const ENABLED_COMMANDS = [COMMANDS.runTask, COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem];

/**
 * Most task rows the hover shows. VS Code cuts hover Markdown at 100000 characters, and a row carries three
 * double-encoded links (run, go to definition, pin), so the cap keeps the text well under the cut.
 */
export const HOVER_ROW_LIMIT = 50;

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
  const name = escapeMarkdown(displayName(item), true);
  const detail = item.detail ? ` ${escapeMarkdown(item.detail)}` : '';
  const runLink = `[${name}](${commandUri(COMMANDS.runTask, [id])} "Run")`;
  const definitionLink = iconLink('go-to-file', 'Go to Definition', COMMANDS.goToDefinition, id);
  return `${withIconText(item, runLink)}${detail} ${definitionLink} ${pinLink(item)}`;
}

/** The bold folder name of a group header. A blank name falls back to "Folder". */
function groupHeader(group: TaskGroup): string {
  return `**${escapeMarkdown(group.folder.name.trim() || 'Folder')}**`;
}

/** The text after the last row when rows were cut. */
function moreLine(hidden: number): string {
  return `${hidden} more ${hidden === 1 ? 'task' : 'tasks'}. Click to open the task list.`;
}

/**
 * The task list as Markdown for the main item's tooltip in `hover` mode, with links that run only our own commands.
 * Mouse only: VS Code hides a hover on any key press, so keyboard users open the QuickPick instead.
 */
export function buildHoverMarkdown(view: TaskView): vscode.MarkdownString {
  // The second argument turns on `$(icon)` rendering.
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: ENABLED_COMMANDS };
  const blocks: string[] = [];
  let shown = 0;
  let hidden = 0;
  for (const group of view.groups) {
    const items = groupItems(group);
    const visible = items.slice(0, Math.max(0, HOVER_ROW_LIMIT - shown));
    shown += visible.length;
    hidden += items.length - visible.length;
    if (visible.length > 0) {
      const header = view.showGroupHeaders ? [groupHeader(group)] : [];
      // Two trailing spaces make a hard line break, so each row stays on its own line.
      blocks.push([...header, ...visible.map(rowLine)].join('  \n'));
    }
  }
  if (blocks.length === 0) {
    md.value = 'No tasks found';
    return md;
  }
  if (hidden > 0) {
    blocks.push(moreLine(hidden));
  }
  md.value = blocks.join('\n\n');
  return md;
}
