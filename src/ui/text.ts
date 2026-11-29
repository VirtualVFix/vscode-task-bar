// Pure text helpers for the UI. No `vscode` import, so unit tests can use them too.
import type { TaskGroup, TaskItem, TaskView } from '../model';

/** Codicon syntax in a label: `$(id)` or `$(id~spin)`. Lowercase only, like VS Code's own labels. */
const ICON_SYNTAX = /\$\([a-z0-9-]+(?:~spin)?\)/g;

/** Any `$(...)` icon VS Code would render, including other modifiers. Used to strip names. */
const ANY_ICON_SYNTAX = /\$\([a-z0-9-]+(?:~[a-z0-9-]+)?\)\s*/g;

/** Characters Markdown gives a meaning to, escaped with a backslash. */
const BACKSLASH_ESCAPED = /[\\*_[\]()`#|]/g;

const HTML_ENTITIES: Readonly<Record<string, string>> = { '<': '&lt;', '>': '&gt;', '&': '&amp;' };

/** The codicon id of a task: its icon, spinning while it runs. A running task without an icon gets `sync~spin`. */
export function rowIconId(item: TaskItem): string | undefined {
  if (item.icon) {
    return item.running ? `${item.icon.id}~spin` : item.icon.id;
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

/** Status bar text of a task button: icon part, a space, then the name. */
export function buttonText(item: TaskItem): string {
  return withIconText(item, item.name);
}

/** The rows of a group in list order: pinned first, then unpinned. */
export function groupItems(group: TaskGroup): TaskItem[] {
  return [...group.pinned, ...group.unpinned];
}

/** Every task of the view in list order, across all groups. */
export function allItems(view: TaskView): TaskItem[] {
  return view.groups.flatMap(groupItems);
}

/** Removes `$(icon)` syntax, for names in accessibility labels and status bar menu entries. */
export function stripIcons(text: string): string {
  return text.replace(ANY_ICON_SYNTAX, '');
}

/** Escapes Markdown and HTML specials in text that has no icons to keep. */
function escapePlain(text: string): string {
  return text
    .replace(BACKSLASH_ESCAPED, (c) => `\\${c}`)
    .replace(/[<>&]/g, (c) => HTML_ENTITIES[c] ?? c);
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
 * Parentheses are encoded too: file URIs contain them and they would end the link early.
 */
export function commandUri(command: string, args: readonly unknown[]): string {
  if (args.length === 0) {
    return `command:${command}`;
  }
  const query = encodeURIComponent(JSON.stringify(args)).replace(/[!'()*]/g, percentEncode);
  return `command:${command}?${query}`;
}

/** Short tooltip of the main item in `click` mode, for example "5 tasks, 1 running". */
export function summaryText(view: TaskView): string {
  const items = allItems(view);
  if (items.length === 0) {
    return 'No tasks';
  }
  const running = items.filter((i) => i.running).length;
  const total = `${items.length} ${items.length === 1 ? 'task' : 'tasks'}`;
  return running > 0 ? `${total}, ${running} running` : total;
}
