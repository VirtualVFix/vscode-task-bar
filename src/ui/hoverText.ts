// The hover's Markdown as plain text. No `vscode` import, so unit tests can check it; `hover.ts` wraps it.
import { COMMANDS } from '../constants';
import type { TaskGroup, TaskItem, TaskView } from '../model';
import { COMMENT_PIN_TOOLTIP, commandUri, displayName, escapeMarkdown, groupItems, groupLabel, pinAction, withIconText } from './text';

/** Most task rows the hover shows. */
export const HOVER_ROW_LIMIT = 50;

/** Most characters of hover Markdown. VS Code cuts hover Markdown at 100000 characters. */
export const HOVER_CHAR_BUDGET = 90_000;

/** Most characters of a detail in a hover row, the ellipsis of a cut detail included. */
export const HOVER_DETAIL_LIMIT = 200;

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

/** The codicon grammar: lowercase letters, digits and hyphens, with at most one `~modifier`. Nothing else may reach `$(...)`. */
const CODICON_ID = /^[a-z0-9-]+(?:~[a-z0-9-]+)?$/;

/** The longest piece of an icon id a warning quotes. */
const WARNED_ID_LENGTH = 40;

/** `text` cut to `limit` characters, the ellipsis included, without splitting a surrogate pair. */
function cutText(text: string, limit: number): string {
  const chars = Array.from(text);
  return chars.length <= limit ? text : `${chars.slice(0, limit - 1).join('')}…`;
}

/** The item without an icon id that can't go into Markdown. `warn` gets one message for it. */
function withSafeIcon(item: TaskItem, warn: (message: string) => void): TaskItem {
  if (!item.icon || CODICON_ID.test(item.icon.id)) {
    return item;
  }
  const quoted = JSON.stringify(Array.from(item.icon.id).slice(0, WARNED_ID_LENGTH).join(''));
  warn(`Task "${displayName(item)}" has an icon id ${quoted} that is not a codicon id. The hover leaves it out.`);
  return { ...item, icon: undefined };
}

/** One task: icon, the name as a run link, the detail, then the go to definition and pin links. */
function rowLine(item: TaskItem, warn: (message: string) => void): string {
  const id = item.entry.id;
  const name = escapeMarkdown(displayName(item), true);
  const detail = item.detail ? ` ${escapeMarkdown(cutText(item.detail, HOVER_DETAIL_LIMIT))}` : '';
  const runLink = `[${name}](${commandUri(COMMANDS.runTask, [id])} "Run")`;
  const definitionLink = iconLink('go-to-file', 'Go to Definition', COMMANDS.goToDefinition, id);
  return `${withIconText(withSafeIcon(item, warn), runLink)}${detail} ${definitionLink} ${pinLink(item)}`;
}

/** The bold folder name of a group header. A blank name falls back to "Folder". */
function groupHeader(group: TaskGroup): string {
  return `**${escapeMarkdown(groupLabel(group))}**`;
}

/** The text after the last row when rows were cut. */
function moreLine(hidden: number): string {
  const link = `[Show all tasks](${commandUri(COMMANDS.showTasks, [])} "Open the task list")`;
  return `${hidden} more ${hidden === 1 ? 'task' : 'tasks'}. ${link}`;
}

/** Joins the rows of a group. Two trailing spaces make a hard line break, so each row stays on its own line. */
const ROW_BREAK = '  \n';

/** Joins the blocks of the text: the groups, then the more line. */
const BLOCK_BREAK = '\n\n';

/**
 * The task list as hover Markdown, with links that run only our own commands.
 * Rows are added in list order while they fit `HOVER_CHAR_BUDGET` and `HOVER_ROW_LIMIT`, then the more line names the rest.
 * `warn` gets one message per shown row whose icon id can't go into Markdown.
 */
export function buildHoverText(view: TaskView, warn: (message: string) => void = () => undefined): string {
  const total = view.groups.reduce((count, group) => count + groupItems(group).length, 0);
  if (total === 0) {
    return 'No tasks found';
  }
  // Room for the more line at its longest, so it fits after any row that leaves others out.
  const reserve = BLOCK_BREAK.length + moreLine(total).length;
  const blocks: string[] = [];
  let used = 0;
  let shown = 0;
  let full = false;
  for (const group of view.groups) {
    const lines: string[] = [];
    for (const item of groupItems(group)) {
      // The warnings wait until the row is known to fit, so a row left out warns about nothing.
      const warnings: string[] = [];
      const row = rowLine(item, (message) => warnings.push(message));
      const header = lines.length === 0 && view.showGroupHeaders ? groupHeader(group) : undefined;
      const lead = lines.length > 0 ? ROW_BREAK : blocks.length > 0 ? BLOCK_BREAK : '';
      const cost = lead.length + (header === undefined ? 0 : header.length + ROW_BREAK.length) + row.length;
      const room = shown + 1 === total ? HOVER_CHAR_BUDGET : HOVER_CHAR_BUDGET - reserve;
      if (shown >= HOVER_ROW_LIMIT || used + cost > room) {
        full = true;
        break;
      }
      if (header !== undefined) {
        lines.push(header);
      }
      lines.push(row);
      used += cost;
      shown += 1;
      warnings.forEach(warn);
    }
    // A group with no row shown adds nothing, not even its header.
    if (lines.length > 0) {
      blocks.push(lines.join(ROW_BREAK));
    }
    if (full) {
      break;
    }
  }
  if (shown < total) {
    blocks.push(moreLine(total - shown));
  }
  return blocks.join(BLOCK_BREAK);
}
