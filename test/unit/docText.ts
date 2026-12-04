// Text helpers for the doc tests: sections, prose blocks and sentences of a Markdown file, and the
// style checks every doc shares. No `vscode` import, so the integration tests can use it too.
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/** The repository root, from `out/test/unit` or `out/test/integration/<area>`. */
export function repoRoot(): string {
  let dir = __dirname;
  while (path.basename(dir) !== 'out') {
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`no out/ folder above ${__dirname}`);
    }
    dir = parent;
  }
  return path.dirname(dir);
}

/** The text of a file, by its path from the repository root. */
export function readDoc(relativePath: string): string {
  return readFileSync(path.join(repoRoot(), relativePath), 'utf8');
}

/** True for a line that opens or closes a fenced code block. */
function isFence(line: string): boolean {
  return line.trimStart().startsWith('```');
}

/** A heading outside code blocks. */
export interface DocHeading {
  level: number;
  text: string;
  /** 0-based line index. */
  line: number;
}

/** Every Markdown heading outside fenced code blocks. */
export function docHeadings(text: string): DocHeading[] {
  const found: DocHeading[] = [];
  let inFence = false;
  text.split('\n').forEach((line, index) => {
    if (isFence(line)) {
      inFence = !inFence;
      return;
    }
    const match = /^(#{1,6}) (.+)$/.exec(line);
    if (!inFence && match?.[1] && match[2]) {
      found.push({ level: match[1].length, text: match[2].trim(), line: index });
    }
  });
  return found;
}

/** The text under the first heading `name` (any level) up to the next heading of the same or a higher level. */
export function sectionText(text: string, name: string | RegExp): string {
  const all = docHeadings(text);
  const start = all.find((h) => (typeof name === 'string' ? h.text === name : name.test(h.text)));
  if (!start) {
    throw new Error(`no heading ${String(name)}`);
  }
  const end = all.find((h) => h.line > start.line && h.level <= start.level);
  return text.split('\n').slice(start.line + 1, end?.line).join('\n');
}

/** A fenced code block. */
export interface DocCodeBlock {
  /** The info string after the opening fence, such as `jsonc`. */
  lang: string;
  /** The lines between the fences, joined with `\n`. */
  body: string;
}

/** Every fenced code block of `text`, in order. */
export function docCodeBlocks(text: string): DocCodeBlock[] {
  const blocks: DocCodeBlock[] = [];
  let open: { lang: string; lines: string[] } | undefined;
  for (const line of text.split('\n')) {
    if (open) {
      if (isFence(line)) {
        blocks.push({ lang: open.lang, body: open.lines.join('\n') });
        open = undefined;
      } else {
        open.lines.push(line);
      }
    } else if (isFence(line)) {
      open = { lang: line.trim().slice(3).trim(), lines: [] };
    }
  }
  return blocks;
}

/**
 * The prose blocks of `text` outside code blocks: paragraphs, list items and table rows, each joined
 * into one line. Headings are left out. A list item keeps its continuation lines.
 */
export function proseBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  const flush = (): void => {
    if (current.length > 0) {
      blocks.push(current.join(' ').trim());
      current = [];
    }
  };
  let inFence = false;
  for (const line of text.split('\n')) {
    if (isFence(line)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === '' || /^#{1,6} /.test(trimmed)) {
      flush();
      continue;
    }
    if (/^([-*] |\d+\. |\||> )/.test(trimmed)) {
      flush();
    }
    current.push(trimmed);
  }
  flush();
  return blocks;
}

/** The sentences of every prose block of `text`. A period inside a number such as 1.81 doesn't end one. */
export function sentences(text: string): string[] {
  return proseBlocks(text).flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z`"([*])/));
}

/** `text` without fenced code blocks and inline code spans, for checks that apply to prose only. */
export function proseOnly(text: string): string {
  const lines: string[] = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (isFence(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      lines.push(line.replace(/`[^`]*`/g, ''));
    }
  }
  return lines.join('\n');
}

/** The words the user's writing rules ban, with their usual forms. */
const BANNED_WORDS =
  /\b(delv(?:e|es|ed|ing)|tapestr(?:y|ies)|landscapes?|realms?|embark\w*|vibrant\w*|beacons?|symphon\w*|testaments?|treasure troves?|game[- ]changers?|groundbreaking|revolutioni[sz]\w*|supercharg\w*|captivat\w*|seamless\w*|elevat\w*|embrac\w*|navigat\w*|leverag\w*|pivotal|crucial\w*|foster\w*|underscor\w*|showcas\w*|bolster\w*|ever-evolving|multifaceted|holistic\w*|synerg\w*|nuanced|robust\w*|comprehensive\w*)\b/gi;

/**
 * Names of other extensions and products a plugin doc must not use: the extensions our plugins
 * replace, and coding tools and agents. Plain platforms the docs need (VS Code, GitHub, npm and its
 * package managers, the Marketplace) are fine. File names that tools read, like `CLAUDE.md`, are fine.
 * The patterns are kept base64-encoded on purpose: the repo names no other extension or product, so
 * the names must not be readable or found by a text search here either. Each entry is the encoded
 * regex source and its flags.
 */
const OTHER_PRODUCTS: readonly RegExp[] = (
  [
    ['YWN0Ym95MTY4', 'gi'],
    ['XGJ2c2NvZGUtdGFza3NcYg==', 'g'],
    ['XGJUYXNrcyBleHRlbnNpb25cYg==', 'gi'],
    ['YWxlZnJhZ25hbmk=', 'gi'],
    ['eHl6XC5sb2NhbC1oaXN0b3J5', 'gi'],
    ['XGJMb2NhbCBIaXN0b3J5XGI=', 'g'],
    ['XGJDbGF1ZGVcYg==', 'g'],
    ['XGJDb2RleFxi', 'g'],
    ['XGJDb3BpbG90XGI=', 'g'],
    ['XGJDaGF0R1BUXGI=', 'g'],
    ['XGJHZW1pbmlcYg==', 'g'],
    ['XGJXaW5kc3VyZlxi', 'g'],
    ['XGJWaXRlc3RcYg==', 'g'],
    ['XGJWaXRlXGI=', 'g'],
    ['XGJlc2J1aWxkXGI=', 'g'],
    ['XGJ3ZWJwYWNrXGI=', 'gi'],
    ['XGJKZXN0XGI=', 'g'],
  ] as const
).map(([source, flags]) => new RegExp(Buffer.from(source, 'base64').toString('utf8'), flags));

/** Lines of `text` (1-based number and text) that hold an em dash. */
export function emDashLines(text: string): string[] {
  return text.split('\n').flatMap((line, index) => (line.includes('—') ? [`${index + 1}: ${line}`] : []));
}

/** Banned words in the prose of `text`, outside code. */
export function bannedWords(text: string): string[] {
  return [...proseOnly(text).matchAll(BANNED_WORDS)].map((match) => match[0]);
}

/** Names of other extensions or products anywhere in `text`, code included. */
export function otherProducts(text: string): string[] {
  return OTHER_PRODUCTS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0]));
}
