// Keeps README.md honest about what the code does: the Output channel table lists every message the
// source logs, with its level and how often it repeats, and the Keybindings and Limits sections say
// what the extension can't see or interrupt.
import * as assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { bannedWords, docCodeBlocks, emDashLines, otherProducts, proseBlocks, readDoc, repoRoot, sectionText, sentences } from './docText';

/** The README's text, read fresh for each caller. */
function readme(): string {
  return readDoc('README.md');
}

/** How a message reaches the Output channel. */
type Level = 'warning' | 'error';
type Repeat = 'once' | 'every time';

/** A message template found in the source. */
interface Template {
  /** The text with each `${...}` as `<...>`, for failure messages. */
  text: string;
  /** Matches the template inside a README code span, where a placeholder is any non-empty text. */
  pattern: RegExp;
  level: Level;
  repeat: Repeat;
  /** Comment-tag messages are covered by their own table under Comment tags > Warnings. */
  commentTag: boolean;
  /** Where it was found, as `src/<file>:<line>`. */
  where: string;
}

/** Every `.ts` file under `dir`. */
function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return tsFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

/** A string literal read from the source: literal parts, split where a `${...}` placeholder was. */
interface Literal {
  parts: string[];
}

/** Reads the string literal at `start` (after whitespace), or undefined when the argument isn't one. */
function readLiteral(source: string, start: number): Literal | undefined {
  let i = start;
  while (i < source.length && /\s/.test(source.charAt(i))) {
    i++;
  }
  const quote = source.charAt(i);
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return undefined;
  }
  const parts: string[] = [];
  let current = '';
  i++;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === '\\') {
      current += source.charAt(i + 1);
      i += 2;
      continue;
    }
    if (ch === quote) {
      parts.push(current);
      return { parts };
    }
    if (quote === '`' && ch === '$' && source.charAt(i + 1) === '{') {
      parts.push(current);
      current = '';
      let depth = 1;
      i += 2;
      while (i < source.length && depth > 0) {
        const inner = source.charAt(i);
        if (inner === '{') {
          depth++;
        } else if (inner === '}') {
          depth--;
        }
        i++;
      }
      continue;
    }
    current += ch;
    i++;
  }
  return undefined;
}

/** Escapes `text` for a RegExp. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when the literal has enough fixed text to be a message, not a pass-through like `${where}: ${message}`. */
function hasText(literal: Literal): boolean {
  return (literal.parts.join('').match(/[A-Za-z]/g) ?? []).length >= 3;
}

/** The 1-based line of `index` in `source`. */
function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

/**
 * Every message template in `src/**`, with the level and repeat behavior its call gives it:
 * `log.warnOnce` and any `warn` callback outside the logger (the presenter's `warn` is `log.warnOnce`)
 * log a warning once until Refresh Tasks; `log.warn` and the runner's `tell` (a warning plus a
 * notification) log one every time; `log.error` logs an error every time. Parser warnings
 * (`warnings.push({ message })`, comment-tag `problem:` strings) and view warnings (`warnings.push(...)`,
 * `warnings: [...]`) reach the channel through `log.warnOnce`.
 */
function sourceTemplates(): Template[] {
  const srcDir = path.join(repoRoot(), 'src');
  const found: Template[] = [];
  for (const file of tsFiles(srcDir)) {
    const source = readFileSync(file, 'utf8');
    const relative = path.relative(repoRoot(), file).split(path.sep).join('/');
    const commentTag = relative === 'src/core/commentTags.ts';
    const add = (literal: Literal | undefined, index: number, level: Level, repeat: Repeat): void => {
      if (!literal || !hasText(literal)) {
        return;
      }
      const text = literal.parts.join('<...>');
      const where = `${relative}:${lineOf(source, index)}`;
      // The same message from two places (a stub and its adapter, say) needs one row, so it gets one test.
      const same = found.find((t) => t.text === text && t.level === level && t.repeat === repeat);
      if (same) {
        same.where = `${same.where}, ${where}`;
        return;
      }
      found.push({ text, pattern: new RegExp(literal.parts.map(escapeRegExp).join('.+?')), level, repeat, commentTag, where });
    };
    const calls = /(?<![\w$])((?:[A-Za-z_$][\w$]*\??\.)*)(warnOnce|warn|error|tell)\s*(?:\?\.)?\(/g;
    for (const match of source.matchAll(calls)) {
      const receiver = match[1] ?? '';
      const method = match[2] ?? '';
      const argStart = match.index + match[0].length;
      const viaLog = /(^|\.)log\??\.$/.test(receiver);
      if (method === 'tell') {
        add(readLiteral(source, argStart), match.index, 'warning', 'every time');
      } else if (method === 'warnOnce') {
        add(readLiteral(source, argStart), match.index, 'warning', 'once');
      } else if (method === 'warn' && viaLog) {
        add(readLiteral(source, argStart), match.index, 'warning', 'every time');
      } else if (method === 'warn' && !/^(console|channel)\./.test(receiver)) {
        add(readLiteral(source, argStart), match.index, 'warning', 'once');
      } else if (method === 'error' && viaLog) {
        add(readLiteral(source, argStart), match.index, 'error', 'every time');
      }
    }
    const pushes = /warnings\.push\(\s*(\{\s*message:)?/g;
    for (const match of source.matchAll(pushes)) {
      add(readLiteral(source, match.index + match[0].length), match.index, 'warning', 'once');
    }
    for (const match of source.matchAll(/warnings:\s*\[/g)) {
      add(readLiteral(source, match.index + match[0].length), match.index, 'warning', 'once');
    }
    for (const match of source.matchAll(/\bproblem:\s*/g)) {
      add(readLiteral(source, match.index + match[0].length), match.index, 'warning', 'once');
    }
  }
  return found;
}

/** The `reason:` strings of the comment-tag scanner, which fill `@tasks.<tag> ignored: <reason>.` */
function placementReasons(): string[] {
  const source = readFileSync(path.join(repoRoot(), 'src/core/commentTags.ts'), 'utf8');
  return [...source.matchAll(/\breason:\s*/g)].flatMap((match) => {
    const literal = readLiteral(source, match.index + match[0].length);
    return literal && literal.parts.length === 1 && literal.parts[0] ? [literal.parts[0]] : [];
  });
}

/** Cells of a Markdown table row, split at unescaped pipes. */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/** The inline code spans of `text`, with `\|` unescaped. */
function codeSpans(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((match) => (match[1] ?? '').replace(/\\\|/g, '|'));
}

/** A row of the Output channel table. */
interface OutputRow {
  message: string;
  level: string;
  repeat: string;
}

/** The rows of the table in `## Output channel` whose header has Message, Level and Repeat columns. */
function outputTable(): OutputRow[] {
  const lines = sectionText(readme(), 'Output channel').split('\n');
  for (let i = 0; i + 1 < lines.length; i++) {
    const header = lines[i] ?? '';
    if (!header.trim().startsWith('|') || !/^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      continue;
    }
    const names = cells(header);
    const message = names.findIndex((n) => /message/i.test(n));
    const level = names.findIndex((n) => /level/i.test(n));
    const repeat = names.findIndex((n) => /repeat/i.test(n));
    if (message < 0 || level < 0 || repeat < 0) {
      continue;
    }
    const rows: OutputRow[] = [];
    for (const line of lines.slice(i + 2)) {
      if (!line.trim().startsWith('|')) {
        break;
      }
      const row = cells(line);
      rows.push({ message: row[message] ?? '', level: row[level] ?? '', repeat: row[repeat] ?? '' });
    }
    return rows;
  }
  return [];
}

/** True when the row's Level cell names `level` and not the other one. */
function levelMatches(cell: string, level: Level): boolean {
  const warning = /\bwarning\b/i.test(cell);
  const error = /\berror\b/i.test(cell);
  return level === 'warning' ? warning && !error : error && !warning;
}

/** True when the row's Repeat cell says `repeat`: "once" (until Refresh Tasks) or "every time". */
function repeatMatches(cell: string, repeat: Repeat): boolean {
  const once = /\bonce\b/i.test(cell);
  const every = /\bevery time\b/i.test(cell);
  return repeat === 'once' ? once && !every : every && !once;
}

/** Text of `### Warnings` under `## Comment tags`. */
function commentTagWarnings(): string {
  return sectionText(sectionText(readme(), 'Comment tags'), 'Warnings');
}

describe('README (README.md)', () => {
  describe('Output channel messages (TB-25)', () => {
    // Read at load time, so each template gets a test of its own.
    const templates = sourceTemplates();

    it('TB-25: finds the message templates in the source', () => {
      const texts = templates.map((t) => t.text);
      for (const known of ['No VS Code task matches', 'has an invalid filePattern', 'Unknown comment tag']) {
        assert.ok(
          texts.some((text) => text.includes(known)),
          `the scan of src/ missed "${known}", so the table check would pass without it`,
        );
      }
    });

    it('TB-25: the Output channel section has a table with Message, Level and Repeat columns', () => {
      assert.ok(outputTable().length > 0, 'no such table under ## Output channel');
    });

    for (const template of templates.filter((t) => !t.commentTag)) {
      it(`TB-25: lists "${template.text}" (${template.where}) as ${template.level}, ${template.repeat === 'once' ? 'once until refresh' : 'every time'}`, () => {
        const rows = outputTable().filter((row) => codeSpans(row.message).some((span) => template.pattern.test(span)));
        assert.ok(rows.length > 0, `no row of the Output channel table has this message in a code span`);
        assert.ok(
          rows.some((row) => levelMatches(row.level, template.level) && repeatMatches(row.repeat, template.repeat)),
          `the rows for it say ${JSON.stringify(rows.map((r) => [r.level, r.repeat]))}, expected ${template.level} and ${template.repeat}`,
        );
      });
    }

    it('TB-25: every row of the Output channel table matches a message in the source', () => {
      const stale = outputTable()
        .filter((row) => !codeSpans(row.message).some((span) => templates.some((t) => t.pattern.test(span))))
        .map((row) => row.message);
      assert.deepEqual(stale, [], 'these rows match no message the source logs');
    });

    it('lists every comment-tag message in the Comment tags warning table', () => {
      const spans = codeSpans(commentTagWarnings());
      const missing = templates.filter((t) => t.commentTag && !spans.some((span) => t.pattern.test(span))).map((t) => `${t.text} (${t.where})`);
      assert.deepEqual(missing, []);
    });

    it('lists every misplaced-tag reason in the Comment tags warning table', () => {
      const text = commentTagWarnings();
      const reasons = placementReasons();
      assert.ok(reasons.length > 0, 'no reason strings found in src/core/commentTags.ts');
      assert.deepEqual(reasons.filter((reason) => !text.includes(reason)), []);
    });

    it('says the comment-tag warnings show once until Refresh Tasks', () => {
      assert.ok(
        sentences(commentTagWarnings()).some((s) => /\bonce\b/i.test(s) && /Refresh Tasks/.test(s)),
        'the Warnings section must say the comment-tag warnings show once until Task Bar: Refresh Tasks',
      );
    });
  });

  describe('Keybindings (TB-14)', () => {
    /** Text of `### Keybindings`. */
    function keybindings(): string {
      return sectionText(readme(), 'Keybindings');
    }

    /** Prose blocks of Keybindings that talk about the status bar menu where buttons are hidden. */
    function menuBlocks(): string[] {
      return proseBlocks(keybindings()).filter((block) => /status bar('s)? (context )?menu|\bmenu\b/i.test(block));
    }

    it('TB-14: says button numbers count a button the user hid from the status bar menu', () => {
      const found = sentences(menuBlocks().join('\n\n')).filter((s) => /\bcount/i.test(s) || /\bnumber/i.test(s));
      assert.ok(found.length > 0, 'no sentence in Keybindings says how a button hidden from the status bar menu affects the numbers');
    });

    it('TB-14: points to binding by label next to the note on hidden buttons', () => {
      assert.ok(
        menuBlocks().some((block) => /\blabel\b/i.test(block)),
        'the Keybindings note on hidden buttons must point to binding the task by its label',
      );
    });

    it('TB-14: the keybindings example binds a task by its label', () => {
      const bindings = docCodeBlocks(keybindings())
        .filter((block) => block.lang === 'jsonc' || block.lang === 'json')
        .flatMap((block) => {
          const parsed: unknown = parseJsonc(block.body);
          return Array.isArray(parsed) ? (parsed as { command?: unknown; args?: unknown }[]) : [];
        });
      assert.ok(
        bindings.some((b) => b.command === 'taskBar.runTask' && typeof b.args === 'string' && b.args !== ''),
        'no keybinding runs taskBar.runTask with a label as args',
      );
    });
  });

  describe('Limits (TB-09)', () => {
    it('TB-09: says a slow filePattern can stall the extension host', () => {
      const items = proseBlocks(sectionText(readme(), 'Limits')).filter(
        (block) => block.includes('filePattern') && /extension host/i.test(block) && /\b(stall|block|freez|hang|slow)\w*/i.test(block),
      );
      assert.ok(items.length > 0, 'Limits has no item about a slow filePattern stalling the extension host');
    });
  });

  describe('writing style', () => {
    it('has no em dash', () => {
      assert.deepEqual(emDashLines(readme()), []);
    });

    it('uses none of the banned words', () => {
      assert.deepEqual(bannedWords(readme()), []);
    });

    it('names no other extension or product', () => {
      assert.deepEqual(otherProducts(readme()), []);
    });
  });
});
