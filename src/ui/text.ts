// Pure text helpers for the UI. No `vscode` import, so unit tests can use them too.
import { ICON_ID_PATTERN, type TaskGroup, type TaskItem, type TaskView } from '../model';

/** Codicon syntax in a label: `$(id)` or `$(id~spin)`. */
const ICON_SYNTAX = new RegExp(`\\$\\(${ICON_ID_PATTERN}\\)`, 'g');

/** Any `$(...)` icon VS Code would render, including other modifiers. Used to strip names. */
const ANY_ICON_SYNTAX = /\$\([a-z0-9-]+(?:~[a-z0-9-]+)?\)\s*/g;

/**
 * Characters written as HTML entities. `$` is here because VS Code swaps `$(icon)` for an icon after rendering Markdown,
 * so a backslash before the parenthesis would not stop it.
 */
const HTML_ENTITIES: Readonly<Record<string, string>> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', $: '&#36;' };

/** Every ASCII punctuation character. CommonMark allows a backslash before each of them. */
const PUNCTUATION = /[!-/:-@[-`{-~]/g;

/** The tooltip of a pin that a comment in the task file makes. The only way to change it is to open the file. */
export const COMMENT_PIN_TOOLTIP = 'Pinned by a comment in the task file: open it to unpin';

/**
 * The codicon id of a task: its icon, spinning while it runs. A running task without an icon gets `sync~spin`.
 * An id that has a modifier already, like `sync~spin`, is drawn as written: a second `~spin` would stop VS Code from drawing it.
 */
export function rowIconId(item: TaskItem): string | undefined {
  if (item.icon) {
    return item.running && !item.icon.id.includes('~') ? `${item.icon.id}~spin` : item.icon.id;
  }
  return item.running ? 'sync~spin' : undefined;
}

/** The `$(...)` part of a button or row: the icon, spinning while running. Empty when there's nothing to show. */
export function iconText(item: TaskItem): string {
  const id = rowIconId(item);
  return id === undefined ? '' : `$(${id})`;
}

/** `text` after the task's icon part and a space, or `text` alone when the task shows no icon. */
export function withIconText(item: TaskItem, text: string): string {
  const icon = iconText(item);
  return icon === '' ? text : `${icon} ${text}`;
}

/** Status bar text of a task button: icon part, a space, then the display name. A blank name would hide the button. */
export function buttonText(item: TaskItem): string {
  return withIconText(item, displayName(item));
}

/** The rows of a group in list order: pinned first, then unpinned. */
export function groupItems(group: TaskGroup): TaskItem[] {
  return [...group.pinned, ...group.unpinned];
}

/** Every task of the view in list order, across all groups. */
export function allItems(view: TaskView): TaskItem[] {
  return view.groups.flatMap(groupItems);
}

/** What a task is called in lists and tooltips: its name, or the entry label when the name is blank. */
export function displayName(item: TaskItem): string {
  return item.name.trim() || item.entry.label;
}

/** The name of a group in list headers: the trimmed folder name, or "Folder" when it is blank. */
export function groupLabel(group: TaskGroup): string {
  return group.folder.name.trim() || 'Folder';
}

/** Removes `$(icon)` syntax, for the `name` of a status bar item, which shows as plain text in VS Code's status bar menu. */
export function stripIcons(text: string): string {
  return text.replace(ANY_ICON_SYNTAX, '');
}

/**
 * Escapes Markdown and HTML specials in text that has no icons to keep.
 * Escaping all punctuation also stops bare URLs and emails from turning into links.
 */
function escapePlain(text: string): string {
  return text.replace(PUNCTUATION, (c) => HTML_ENTITIES[c] ?? `\\${c}`);
}

/**
 * Escapes untrusted text so it renders literally in Markdown. Keeps `$(icon)` and `$(icon~spin)` when `keepIcons` is true.
 * Newlines collapse to one space, so the text can't start a heading, list or table on its own line.
 */
export function escapeMarkdown(text: string, keepIcons = false): string {
  const oneLine = text.replace(/\s*[\r\n]+\s*/g, ' ');
  if (!keepIcons) {
    return escapePlain(oneLine);
  }
  let result = '';
  let last = 0;
  for (const match of oneLine.matchAll(ICON_SYNTAX)) {
    const at = match.index ?? 0;
    result += escapePlain(oneLine.slice(last, at)) + match[0];
    last = at + match[0].length;
  }
  return result + escapePlain(oneLine.slice(last));
}

/** Percent-encodes a character `encodeURIComponent` leaves alone. */
function percentEncode(char: string): string {
  return `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * A `command:` URI with JSON-encoded arguments that is safe inside a Markdown link.
 * The arguments are encoded twice: VS Code's command opener parses the link as a URI, which decodes the query once,
 * and then runs `decodeURIComponent` on the query. One layer would break on a `%` in a path.
 * The outer layer also encodes `!'()*`, which `encodeURIComponent` leaves alone: parentheses would end the link early.
 */
export function commandUri(command: string, args: readonly unknown[]): string {
  if (args.length === 0) {
    return `command:${command}`;
  }
  const query = encodeURIComponent(encodeURIComponent(JSON.stringify(args))).replace(/[!'()*]/g, percentEncode);
  return `command:${command}?${query}`;
}

/** What the pin button of a row does: pin, unpin, or open the comment that pins the task. */
export function pinAction(item: TaskItem): 'pin' | 'unpin' | 'revealPinComment' {
  if (!item.pinned) {
    return 'pin';
  }
  return item.pinSource === 'comment' ? 'revealPinComment' : 'unpin';
}

/** The task counts for the main item's screen reader label: "No tasks", "5 tasks" or "5 tasks, 1 running". */
export function summaryText(view: TaskView): string {
  const items = allItems(view);
  if (items.length === 0) {
    return 'No tasks';
  }
  const running = items.filter((i) => i.running).length;
  const total = `${items.length} ${items.length === 1 ? 'task' : 'tasks'}`;
  return running > 0 ? `${total}, ${running} running` : total;
}

/**
 * What a screen reader says for the main item. Without it VS Code reads the icon ids and the whole tooltip,
 * which is the raw Markdown with its command links.
 */
export function mainAccessibilityLabel(view: TaskView): string {
  return `Task Bar: ${summaryText(view)}`;
}

/** What a screen reader says for a task button: the name without icon ids, whether it runs, and the detail. */
export function buttonAccessibilityLabel(item: TaskItem): string {
  const name = stripIcons(displayName(item)).trim() || item.entry.label;
  const running = item.running ? ', running' : '';
  const detail = item.detail?.trim() ? `, ${item.detail.trim()}` : '';
  return `${name}${running}${detail}`;
}
