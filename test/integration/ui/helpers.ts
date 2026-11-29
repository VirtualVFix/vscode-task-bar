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

/** A stubbed `commands.getCommands`: counts the calls and answers when the test says so. */
export interface GetCommandsStub {
  /** How many times `getCommands` was called while the stub was installed. */
  readonly calls: number;
  /** Answers every pending and later call with `ids`. */
  answer(ids: readonly string[]): void;
  /** Rejects every pending and later call with `error`. */
  fail(error: Error): void;
  restore(): void;
}

/**
 * Replaces `commands.getCommands`. Calls stay pending until `answer` or `fail`, so a test
 * controls when the startup check sees its result, whatever the VS Code version offers.
 */
export function stubGetCommands(): GetCommandsStub {
  const target: { getCommands: (...args: never[]) => unknown } = vscode.commands;
  const replaced = target.getCommands;
  let settle: { ok: true; ids: readonly string[] } | { ok: false; error: Error } | undefined;
  const waiting: { resolve: (ids: string[]) => void; reject: (error: Error) => void }[] = [];
  const state = { calls: 0 };
  const flush = (): void => {
    if (!settle) {
      return;
    }
    const outcome = settle;
    waiting.splice(0).forEach((call) => (outcome.ok ? call.resolve([...outcome.ids]) : call.reject(outcome.error)));
  };
  const replacement = (): Promise<string[]> => {
    state.calls += 1;
    return new Promise<string[]>((resolve, reject) => {
      waiting.push({ resolve, reject });
      flush();
    });
  };
  target.getCommands = replacement;
  assert.equal(vscode.commands.getCommands, replacement, 'getCommands should be replaceable');
  return {
    get calls() {
      return state.calls;
    },
    answer: (ids) => {
      settle = { ok: true, ids };
      flush();
    },
    fail: (error) => {
      settle = { ok: false, error };
      flush();
    },
    restore: () => {
      target.getCommands = replaced;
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
  /** The decoded JSON arguments, `[]` without a query, `undefined` when the query doesn't decode. */
  readonly args: unknown;
  /** The link title, the quoted text after the target, if any. */
  readonly title: string | undefined;
}

/**
 * Decodes a `command:` link target the way VS Code's command opener does:
 * `JSON.parse(decodeURIComponent(Uri.parse(target).query))`. `Uri.parse` decodes once,
 * then the opener decodes again, so the arguments have to be encoded twice.
 */
export function decodeCommandTarget(target: string): { command: string; args: unknown } {
  const uri = vscode.Uri.parse(target);
  if (uri.query === '') {
    return { command: uri.path, args: [] };
  }
  try {
    const args: unknown = JSON.parse(decodeURIComponent(uri.query));
    return { command: uri.path, args };
  } catch {
    return { command: uri.path, args: undefined };
  }
}

/** Every `[text](command:...)` link in the Markdown source, in order. Escaped brackets don't count. */
export function commandLinks(markdown: string): CommandLink[] {
  const links: CommandLink[] = [];
  const pattern = /\]\((command:[^\s)]*)(?:\s+"([^"]*)")?\)/g;
  for (const match of markdown.matchAll(pattern)) {
    const target = match[1] ?? '';
    const { command, args } = decodeCommandTarget(target);
    links.push({ target, command, args, title: match[2] });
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

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  dollar: '$',
  colon: ':',
  period: '.',
  commat: '@',
  sol: '/',
};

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

/** Stands for one escaped character in `bareMarkdown`. */
export const ESCAPED_MARK = '\u0000';

/**
 * The Markdown with every backslash escape and HTML entity replaced by `ESCAPED_MARK`,
 * so a check can see which characters Markdown would still read as syntax.
 */
export function bareMarkdown(escaped: string): string {
  return escaped.replace(ESCAPE_TOKEN, ESCAPED_MARK);
}

/**
 * Sequences that could still autolink: a bare `://`, `www.` or `@`.
 * Only characters left unescaped count, so either escape style passes.
 */
export function autolinkStarts(escaped: string): string[] {
  const bare = bareMarkdown(escaped);
  return ['://', 'www.', '@'].filter((sequence) => bare.toLowerCase().includes(sequence));
}

/**
 * The ids of every `$(` icon VS Code could render from the Markdown, as written after the `(`.
 * A literal `$` counts even when backslash-escaped or followed by `\(`: Markdown drops the
 * backslashes before VS Code looks for icons. Only an entity-encoded `$` is safe.
 */
export function renderableIconIds(markdown: string): string[] {
  const ids: string[] = [];
  for (const match of markdown.matchAll(/\$\\?\(((?:\\.|[^)\\])*)\\?\)/g)) {
    ids.push((match[1] ?? '').replace(/\\(.)/g, '$1'));
  }
  return ids;
}

/** An email-shaped string for autolink checks, built at runtime so no address sits in a tracked file. */
export const EMAIL_LIKE = ['a', 'b.example'].join('@');
