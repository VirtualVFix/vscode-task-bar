// Keeps README.md honest about what the code does: the Output channel table lists every message the
// source logs, with its level and how often it repeats, and the Keybindings and Limits sections say
// what the extension can't see or interrupt. Also keeps the family's top of the README: More extensions
// right after Links, then a Contents list of every other section.
import * as assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { parseTaskFile } from '../../src/core/parse';
import { buildView } from '../../src/core/view';
import { makeInput, parse as parseTasks, tasksJson } from './helpers';
import type { ParseResult, ParseWarning, TaskFileSource } from '../../src/model';
import { bannedWords, docCodeBlocks, docHeadings, emDashLines, otherProducts, proseBlocks, readDoc, repoRoot, sectionText, sentences } from './docText';

/** The README's text, read fresh for each caller. */
function readme(): string {
  return readDoc('README.md');
}

/** How a message reaches the Output channel. */
type Level = 'info' | 'warning' | 'error';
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
 * notification) log one every time; `log.error` logs an error every time; `log.info` logs an info line every
 * time. Parser warnings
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
    const calls = /(?<![\w$])((?:[A-Za-z_$][\w$]*\??\.)*)(warnOnce|warn|error|info|tell)\s*(?:\?\.)?\(/g;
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
      } else if (method === 'info' && viaLog) {
        // Only the logger's own `log.info`, not a host or console call that happens to share the name.
        add(readLiteral(source, argStart), match.index, 'info', 'every time');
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
  /** The When cell, or '' when the table has no such column. */
  when: string;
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
    const when = names.findIndex((n) => /when/i.test(n));
    if (message < 0 || level < 0 || repeat < 0) {
      continue;
    }
    const rows: OutputRow[] = [];
    for (const line of lines.slice(i + 2)) {
      if (!line.trim().startsWith('|')) {
        break;
      }
      const row = cells(line);
      rows.push({ message: row[message] ?? '', level: row[level] ?? '', repeat: row[repeat] ?? '', when: when < 0 ? '' : (row[when] ?? '') });
    }
    return rows;
  }
  return [];
}

/** True when the row's Level cell names `level` and neither of the other two. */
function levelMatches(cell: string, level: Level): boolean {
  const info = /\binfo\b/i.test(cell);
  const warning = /\bwarning\b/i.test(cell);
  const error = /\berror\b/i.test(cell);
  if (level === 'info') {
    return info && !warning && !error;
  }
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

/** Labels of the tasks in the text `partWayFailure` parses. */
const PART_WAY_LABELS = ['first', 'second', 'third'] as const;

/**
 * A tasks.json source whose `fileUri` throws from its second read on. The parser reads it once per task it builds,
 * so the read fails part-way: after the first task, while building the second.
 */
function sourceFailingAfterFirstRead(): TaskFileSource {
  let reads = 0;
  return {
    folderKey: 'file:///ws/alpha',
    kind: 'tasksJson',
    platform: 'linux',
    get fileUri(): string {
      reads++;
      if (reads > 1) {
        throw new Error('the source went away');
      }
      return 'file:///ws/alpha/.vscode/tasks.json';
    },
  };
}

/** What the parser gives for a valid three-task file whose read fails part-way. */
function partWayFailure(): ParseResult {
  const text = JSON.stringify({ version: '2.0.0', tasks: PART_WAY_LABELS.map((label) => ({ label, type: 'shell', command: 'true' })) }, null, 2);
  return parseTaskFile(text, sourceFailingAfterFirstRead());
}

/** The parser-failure warning of `result`, failing the test when there is none. */
function parserFailureWarning(result: ParseResult): ParseWarning {
  const warning = result.warnings.find((w) => w.message.startsWith('Could not read the task file'));
  assert.ok(warning, `no parser-failure warning in ${JSON.stringify(result.warnings)}`);
  return warning;
}

/** The literal text of a README code span up to its first `<placeholder>`. */
function literalPrefix(span: string): string {
  return span.replace(/<[^>]*>[\s\S]*$/, '');
}

/** The Output channel rows whose message, up to its first placeholder, starts `message`. */
function rowsFor(message: string): OutputRow[] {
  return outputTable().filter((row) =>
    codeSpans(row.message).some((span) => {
      const prefix = literalPrefix(span);
      return prefix.trim() !== '' && message.startsWith(prefix);
    }),
  );
}

/** Says a log line has the file name and no line number. */
const NO_LINE = /\b(no|without( a)?) line( number)?\b|\bfile name only\b|\bonly the file name\b|\bjust the file name\b|\bbut the first\b|\bexcept (for )?the first\b/i;

/** Prose blocks of `## Output channel` outside its tables. */
function outputProse(): string[] {
  return proseBlocks(sectionText(readme(), 'Output channel')).filter((block) => !block.startsWith('|'));
}

/** The `##` headings of the README outside code blocks, in order. */
function h2Texts(): string[] {
  return docHeadings(readme())
    .filter((h) => h.level === 2)
    .map((h) => h.text);
}

/** The sections the Contents list leaves out: the ones above it and itself. */
const NOT_IN_CONTENTS: readonly string[] = ['Links', 'More extensions', 'Contents'];

/** An entry of the Contents list: its nesting, link text and anchor. */
interface ContentsEntry {
  depth: number;
  text: string;
  anchor: string;
}

/** The list items of `## Contents`. A line that isn't a `- [text](#anchor)` item fails the test. */
function contentsEntries(): ContentsEntry[] {
  return sectionText(readme(), 'Contents')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const match = /^( *)- \[(.+)\]\(#([^)]+)\)$/.exec(line);
      if (!match) {
        throw new Error(`not a Contents item: ${line}`);
      }
      return { depth: (match[1] ?? '').length / 2, text: match[2] ?? '', anchor: match[3] ?? '' };
    });
}

/** GitHub's anchor for a heading: lowercase, punctuation dropped (letters, digits, `_`, `-` and spaces stay), spaces to hyphens. */
function githubSlug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
    .replace(/ /g, '-');
}

/** Every heading outside code blocks with its GitHub anchor: a repeated slug gets `-1`, `-2` and so on. */
function headingsWithSlugs(): { level: number; text: string; slug: string }[] {
  const seen = new Map<string, number>();
  return docHeadings(readme()).map((h) => {
    const base = githubSlug(h.text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { level: h.level, text: h.text, slug: count === 0 ? base : `${base}-${count}` };
  });
}

describe('README (README.md)', () => {
  describe('outline', () => {
    it('puts ## More extensions right after ## Links', () => {
      const h2s = h2Texts();
      assert.ok(h2s.includes('Links'), 'no ## Links');
      assert.equal(h2s[h2s.indexOf('Links') + 1], 'More extensions');
    });

    it('puts ## Contents right after ## More extensions', () => {
      const h2s = h2Texts();
      assert.ok(h2s.includes('More extensions'), 'no ## More extensions');
      assert.equal(h2s[h2s.indexOf('More extensions') + 1], 'Contents');
    });

    it('has ## More extensions once', () => {
      assert.equal(h2Texts().filter((text) => text === 'More extensions').length, 1);
    });
  });

  describe('Contents', () => {
    it('leaves More extensions out of the Contents list', () => {
      const linked = contentsEntries().filter((e) => e.text === 'More extensions' || e.anchor === 'more-extensions');
      assert.deepEqual(linked, []);
    });

    it('leaves Links and Contents out of the Contents list', () => {
      const linked = contentsEntries().filter((e) => ['Links', 'Contents'].includes(e.text) || ['links', 'contents'].includes(e.anchor));
      assert.deepEqual(linked, []);
    });

    it('lists every ## and ### heading except Links, More extensions and Contents, in order, with ### nested two spaces', () => {
      const expected = headingsWithSlugs()
        .filter((h) => (h.level === 2 || h.level === 3) && !NOT_IN_CONTENTS.includes(h.text))
        .map((h) => [h.level - 2, h.text]);
      assert.deepEqual(
        contentsEntries().map((e) => [e.depth, e.text]),
        expected,
      );
    });

    it("links each Contents entry to GitHub's slug of its heading", () => {
      // Matched by text in document order, so a repeated heading takes its own `-1` anchor.
      const slugsByText = new Map<string, string[]>();
      for (const h of headingsWithSlugs()) {
        slugsByText.set(h.text, [...(slugsByText.get(h.text) ?? []), h.slug]);
      }
      const wrong = contentsEntries().flatMap((entry) => {
        const slug = slugsByText.get(entry.text)?.shift();
        return entry.anchor === slug ? [] : [`${entry.text}: #${entry.anchor}, expected #${slug ?? '(no heading)'}`];
      });
      assert.deepEqual(wrong, []);
    });
  });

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

  describe('parser failure row (TB-25)', () => {
    it('TB-25: a parser failure part-way gives a warning without a line position', () => {
      assert.equal(parserFailureWarning(partWayFailure()).position, undefined);
    });

    it('TB-25: a parser failure part-way keeps the tasks read before it', () => {
      assert.deepEqual(
        partWayFailure().entries.map((e) => e.label),
        [PART_WAY_LABELS[0]],
        'the test source fails on its second fileUri read, so only the first task should be built',
      );
    });

    it('TB-25: a parser failure part-way marks the read as incomplete', () => {
      assert.equal(partWayFailure().complete, false);
    });

    it('TB-25: the Output channel table has a row for the parser-failure message', () => {
      const message = parserFailureWarning(partWayFailure()).message;
      assert.ok(rowsFor(message).length > 0, `no row of the Output channel table has a code span that starts ${JSON.stringify(message)}`);
    });

    it('TB-25: the parser-failure row says the tasks read before the failure are kept', () => {
      const result = partWayFailure();
      assert.ok(result.entries.length > 0, 'precondition: the parser keeps the tasks read before the failure');
      const whens = rowsFor(parserFailureWarning(result).message).map((row) => row.when);
      assert.ok(
        whens.some((when) => /\bbefore\b/i.test(when) && /\b(kept|keeps?)\b/i.test(when) && /\btasks?\b/i.test(when)),
        `the When cell must say the tasks read before the failure are kept, it says ${JSON.stringify(whens)}`,
      );
    });

    it('TB-25: the parser-failure row does not say no tasks are read', () => {
      const whens = rowsFor(parserFailureWarning(partWayFailure()).message).map((row) => row.when);
      assert.deepEqual(
        whens.filter((when) => /\bno tasks (are|were) read\b/i.test(when)),
        [],
        'the parser keeps the tasks read before the failure',
      );
    });

    it('TB-25: no Output channel rule promises a line number for the parser-failure row', () => {
      assert.equal(parserFailureWarning(partWayFailure()).position, undefined, 'precondition: the parser failure has no position');
      const promising = outputProse().filter((block) => /\bfile name\b/i.test(block) && /\bline\b/i.test(block) && !NO_LINE.test(block));
      assert.deepEqual(promising, [], 'these say a parser line starts with the file name and the line, with no exception for the parser failure');
    });

    it('TB-25: the README says the parser-failure line has the file name and no line number', () => {
      const message = parserFailureWarning(partWayFailure()).message;
      const inRow = rowsFor(message).some((row) => NO_LINE.test(row.when));
      const inRule = outputProse().some(
        (block) => NO_LINE.test(block) && /Could not read the task file|\bparser\b|\bfirst row\b|\bbut the first\b|\bexcept (for )?the first\b/i.test(block),
      );
      assert.ok(inRow || inRule, 'neither the parser-failure row nor an Output channel rule says that line has no line number');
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

  describe('icon colors (TB-33)', () => {
    /** Sentences about icon colors that limit them to buttons. */
    const BUTTONS_ONLY = /\bbuttons? only\b|\bonly (on|in) (the )?buttons?\b|\bonly (the )?buttons?\b/i;

    it('TB-33: never says icon colors show on buttons only', () => {
      const wrong = sentences(readme()).filter((s) => /\bcolou?rs?\b/i.test(s) && /\bicons?\b/i.test(s) && BUTTONS_ONLY.test(s));
      assert.deepEqual(wrong, [], 'Tasks view rows draw the icon color too');
    });

    it('TB-33: the Colors section says icon colors show on the buttons and on the Tasks view rows', () => {
      const found = sentences(sectionText(readme(), 'Colors')).filter(
        (s) => /\bicon\b/i.test(s) && /\bcolou?rs?\b/i.test(s) && /\bbuttons?\b/i.test(s) && /\bTasks view\b/i.test(s),
      );
      assert.ok(found.length > 0, 'the Colors section does not name both surfaces that draw icon colors');
    });
  });

  describe('invalid filePattern warnings and inheritance (TB-34)', () => {
    /** The view of one unpinned task with an invalid pattern, for `items`. */
    function invalidPatternView(items: 'pinned' | 'all'): string[] {
      const result = parseTasks(tasksJson({ label: 'odd', type: 'shell', command: 'make', options: { statusbar: { filePattern: '(' } } }));
      return buildView(makeInput({ entries: result.entries, activeFilePath: '/ws/alpha/a.ts', settings: { statusBarItems: items } })).warnings;
    }

    /** The README's section on buttons that follow the active file. */
    function filePatternSection(): string {
      return sectionText(readme(), 'Buttons that follow the active file');
    }

    it('TB-34: with items pinned, an unpinned task\'s invalid pattern writes no warning', () => {
      assert.deepEqual(invalidPatternView('pinned'), []);
    });

    it('TB-34: with items all, an unpinned task\'s invalid pattern writes a warning', () => {
      const warnings = invalidPatternView('all');
      assert.equal(warnings.length, 1, JSON.stringify(warnings));
      assert.match(warnings[0] ?? '', /filePattern/);
    });

    it('TB-34: never says an unpinned task\'s invalid pattern logs nothing without naming the pinned mode', () => {
      const unqualified = sentences(filePatternSection()).filter(
        (s) =>
          /\bunpinned\b/i.test(s) &&
          /\b(logs? nothing|no warning|nothing is logged|isn'?t checked|is not checked|never warns?)\b/i.test(s) &&
          !/`(taskBar\.statusBar\.items:?\s*)?pinned`|`items: pinned`|\bby default\b|\bthe default\b/i.test(s),
      );
      assert.deepEqual(unqualified, [], 'with `items: all` an unpinned task gets a button, so its invalid pattern is checked and warns');
    });

    it('TB-34: says an invalid pattern warns for every task that could get a button, naming items all', () => {
      const found = sentences(filePatternSection()).filter(
        (s) => /\b(invalid|bad)\b/i.test(s) && /\bwarn/i.test(s) && /`(taskBar\.statusBar\.)?items:?\s*all`|`all`/.test(s),
      );
      assert.ok(found.length > 0, 'the section does not tie the invalid-pattern warning to `items: all`');
    });

    it('TB-34: says a task with no filePattern of its own takes the file-level or platform pattern', () => {
      const found = sentences(filePatternSection()).filter(
        (s) => /\b(file[- ]level|platform)\b/i.test(s) && /\b(inherit\w*|takes?|uses?|comes? from)\b/i.test(s),
      );
      assert.ok(found.length > 0, 'the section does not say the pattern is inherited from the file level or a platform block');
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
