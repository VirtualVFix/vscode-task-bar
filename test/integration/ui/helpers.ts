// Shared helpers for the UI tests: waiting, stubbing VS Code calls, reading Markdown links.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

/** Resolves after `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls until `condition` holds, failing with `message` after `timeoutMs`. */
export async function waitFor(condition: () => boolean, message: string, timeoutMs = 3000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) {
      assert.fail(`timed out: ${message}`);
    }
    await delay(20);
  }
}

/** Closes whatever quick input is open, ours or VS Code's. */
export async function closeQuickOpen(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
}

/** The command id of a status bar item's `command`, whichever form it takes. */
export function commandIdOf(command: string | vscode.Command | undefined): string | undefined {
  return typeof command === 'string' ? command : command?.command;
}

/** Wraps `dispose` of a disposable so the test can see whether it was called. */
export function trackDispose(target: vscode.Disposable): { readonly disposed: boolean } {
  const state = { disposed: false };
  const original = target.dispose.bind(target);
  target.dispose = () => {
    state.disposed = true;
    original();
  };
  return state;
}

/** Commands run through `vscode.commands.executeCommand` while a stub is installed. */
export interface ExecuteCommandStub {
  readonly executed: string[];
  restore(): void;
}

/**
 * Records `executeCommand` calls. The commands in `swallow` don't run, so VS Code's
 * own pickers never open; every other command runs as usual.
 */
export function stubExecuteCommand(swallow: readonly string[]): ExecuteCommandStub {
  const target: { executeCommand: (...args: never[]) => unknown } = vscode.commands;
  const replaced = target.executeCommand;
  const original = vscode.commands.executeCommand;
  const executed: string[] = [];
  const replacement = (command: string, ...rest: unknown[]): Thenable<unknown> => {
    executed.push(command);
    return swallow.includes(command) ? Promise.resolve(undefined) : original(command, ...rest);
  };
  target.executeCommand = replacement;
  assert.equal(vscode.commands.executeCommand, replacement, 'executeCommand should be replaceable');
  return {
    executed,
    restore: () => {
      target.executeCommand = replaced;
    },
  };
}

/** What a stubbed `showQuickPick` saw. */
export interface ShowQuickPickStub {
  /** The items of each call, strings turned into `{ label }`. */
  readonly shown: vscode.QuickPickItem[][];
  restore(): void;
}

function isQuickPickItem(value: unknown): value is vscode.QuickPickItem {
  return typeof value === 'object' && value !== null && typeof (value as { label?: unknown }).label === 'string';
}

/** Replaces `window.showQuickPick`: records the items and returns what `choose` picks (undefined cancels). */
export function stubShowQuickPick(
  choose: (items: readonly vscode.QuickPickItem[]) => vscode.QuickPickItem | undefined,
): ShowQuickPickStub {
  const target: { showQuickPick: (...args: never[]) => unknown } = vscode.window;
  const replaced = target.showQuickPick;
  const shown: vscode.QuickPickItem[][] = [];
  const replacement = async (items: unknown): Promise<unknown> => {
    const resolved: unknown = await items;
    const list = Array.isArray(resolved) ? resolved : [];
    const asItems = list.flatMap((i: unknown) =>
      typeof i === 'string' ? [{ label: i }] : isQuickPickItem(i) ? [i] : [],
    );
    shown.push(asItems);
    return choose(asItems);
  };
  target.showQuickPick = replacement;
  assert.equal(vscode.window.showQuickPick, replacement, 'showQuickPick should be replaceable');
  return {
    shown,
    restore: () => {
      target.showQuickPick = replaced;
    },
  };
}

/** A `command:` link found in Markdown. */
export interface CommandLink {
  /** The link target as written. */
  readonly target: string;
  readonly command: string;
  /** The decoded JSON arguments, `[]` without a query. */
  readonly args: unknown;
}

/** Every `[text](command:...)` link in the Markdown source, in order. Escaped brackets don't count. */
export function commandLinks(markdown: string): CommandLink[] {
  const links: CommandLink[] = [];
  const pattern = /\]\((command:[^\s)]*)(?:\s+"[^"]*")?\)/g;
  for (const match of markdown.matchAll(pattern)) {
    const target = match[1] ?? '';
    const rest = target.slice('command:'.length);
    const queryAt = rest.indexOf('?');
    const command = queryAt < 0 ? rest : rest.slice(0, queryAt);
    const query = queryAt < 0 ? '' : rest.slice(queryAt + 1);
    const args: unknown = query === '' ? [] : JSON.parse(decodeURIComponent(query));
    links.push({ target, command, args });
  }
  return links;
}

/** Links of one command whose arguments are exactly `[taskId]`. */
export function linksTo(markdown: string, command: string, id: string): CommandLink[] {
  return commandLinks(markdown).filter(
    (link) => link.command === command && Array.isArray(link.args) && link.args.length === 1 && link.args[0] === id,
  );
}

/** Characters that must never appear unescaped from untrusted text. */
export const MARKDOWN_SPECIALS = ['\\', '*', '_', '[', ']', '(', ')', '`', '#', '<', '>', '|'];

const ESCAPE_TOKEN = /\\[\s\S]|&(?:[a-z]+|#\d+|#x[0-9a-f]+);/gi;

/** The special characters left after removing backslash escapes and HTML entities. */
export function unescapedSpecials(escaped: string): string[] {
  const bare = escaped.replace(ESCAPE_TOKEN, '');
  return MARKDOWN_SPECIALS.filter((c) => bare.includes(c));
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Reverses backslash escapes and HTML entities, to check that escaping lost nothing. */
export function unescapeMarkdown(escaped: string): string {
  return escaped.replace(ESCAPE_TOKEN, (token) => {
    if (token.startsWith('\\')) {
      return token.slice(1);
    }
    const body = token.slice(1, -1).toLowerCase();
    if (body.startsWith('#x')) {
      return String.fromCodePoint(parseInt(body.slice(2), 16));
    }
    if (body.startsWith('#')) {
      return String.fromCodePoint(parseInt(body.slice(1), 10));
    }
    return NAMED_ENTITIES[body] ?? token;
  });
}
