// Keeps docs/agents-task-bar.md honest: its Example parses cleanly with Task Bar's own parser and
// shows what the prose says, and the guide keeps the structure the style notes ask for.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { buildView } from '../../src/core/view';
import type { ParseResult, TaskEntry } from '../../src/model';
import { defined, entryByLabel, FOLDER_A, labels, makeInput, names, parse } from './helpers';

const GUIDE_FILE = path.resolve(__dirname, '../../../docs/agents-task-bar.md');

/** A fenced code block of the guide. */
interface CodeBlock {
  /** The info string after the opening fence, such as `jsonc`. */
  lang: string;
  /** The lines between the fences, joined with `\n`. */
  body: string;
  /** Text of the last `## ` heading above the block, or undefined above the first one. */
  section?: string;
}

/** A heading of the guide outside code blocks. */
interface Heading {
  level: number;
  text: string;
  /** 0-based line index in the guide. */
  line: number;
}

/** The guide's text, read fresh for each caller. */
function readGuide(): string {
  return readFileSync(GUIDE_FILE, 'utf8');
}

/** True for a line that opens or closes a fenced code block. */
function isFence(line: string): boolean {
  return line.trimStart().startsWith('```');
}

/** Every fenced code block, in order, with the `##` section it sits in. */
function codeBlocks(text: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  let section: string | undefined;
  let open: { lang: string; lines: string[]; section?: string } | undefined;
  for (const line of text.split('\n')) {
    if (open) {
      if (isFence(line)) {
        blocks.push({ lang: open.lang, body: open.lines.join('\n'), section: open.section });
        open = undefined;
      } else {
        open.lines.push(line);
      }
    } else if (isFence(line)) {
      open = { lang: line.trim().slice(3).trim(), lines: [], section };
    } else if (line.startsWith('## ')) {
      section = line.slice(3).trim();
    }
  }
  return blocks;
}

/** Every Markdown heading outside fenced code blocks. */
function headings(text: string): Heading[] {
  const found: Heading[] = [];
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

/** Lines of the `## <name>` section, up to the next `#` or `##` heading, without the heading itself. */
function sectionLines(text: string, name: string): string[] {
  const all = headings(text);
  const start = all.find((h) => h.level === 2 && h.text === name);
  if (!start) {
    throw new Error(`the guide has no "## ${name}" section`);
  }
  const end = all.find((h) => h.line > start.line && h.level <= 2);
  return text.split('\n').slice(start.line + 1, end?.line);
}

/** The first `jsonc` block under `## Example`, failing the test when there is none. */
function exampleBlock(): CodeBlock {
  const block = codeBlocks(readGuide()).find((b) => b.section === 'Example' && b.lang === 'jsonc');
  if (!block) {
    throw new Error('the guide has no jsonc code block under "## Example"');
  }
  return block;
}

/** The Example parsed as FOLDER_A's `.vscode/tasks.json`. */
function parseExample(): ParseResult {
  return parse(exampleBlock().body);
}

/** Entries of the Example, parsed as FOLDER_A's `.vscode/tasks.json`. */
function exampleEntries(): TaskEntry[] {
  return parseExample().entries;
}

/** The backticked ids in the second column of the table under `## Icons`. */
function iconTableIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const line of sectionLines(text, 'Icons')) {
    const cells = line.split('|').map((cell) => cell.trim());
    // A row `| Task | `id` |` splits into ['', 'Task', '`id`', ''].
    const match = /^`([^`]+)`$/.exec(cells[2] ?? '');
    if (line.trimStart().startsWith('|') && match?.[1]) {
      ids.add(match[1]);
    }
  }
  return ids;
}

/** Paths for the `filePattern` checks, inside FOLDER_A like the parsed entries. */
const TEST_FILE_PATH = '/ws/alpha/src/app.test.ts';
const OTHER_FILE_PATH = '/ws/alpha/src/app.ts';

describe('agents guide (docs/agents-task-bar.md)', () => {
  describe('Example block', () => {
    it('parses with Task Bar\'s own parser without any warning', () => {
      assert.deepEqual(parseExample().warnings, []);
    });

    it('has the tasks in file order', () => {
      assert.deepEqual(
        exampleEntries().map((e) => e.label),
        ['dev server', 'build', 'test unit', 'lint', 'test current file', 'deploy staging', 'generate types'],
      );
    });

    it('pins dev server as dev, build with no name and test unit as tests, and nothing else', () => {
      const pins = exampleEntries()
        .filter((e) => e.pinComment !== undefined)
        .map((e) => [e.label, e.pinComment?.name]);
      assert.deepEqual(pins, [
        ['dev server', 'dev'],
        ['build', undefined],
        ['test unit', 'tests'],
      ]);
    });

    it('gives a comment icon to every visible task except dev server', () => {
      const withoutIcon = exampleEntries()
        .filter((e) => !e.hidden && e.commentIcon === undefined)
        .map((e) => e.label);
      assert.deepEqual(withoutIcon, ['dev server']);
    });

    it('uses only comment icon ids from the Icons table', () => {
      const tableIds = iconTableIds(readGuide());
      assert.ok(tableIds.size > 0, 'the Icons table has no ids');
      for (const entry of exampleEntries()) {
        if (entry.commentIcon) {
          assert.ok(tableIds.has(entry.commentIcon.id), `${entry.label}: icon ${entry.commentIcon.id} is not in the Icons table`);
        }
      }
    });

    it('takes the detail of dev server from its tag', () => {
      assert.equal(entryByLabel(exampleEntries(), 'dev server').commentDetail, 'Vite dev server on port 5173');
    });

    it('gives every visible task a detail that follows Rule 3', () => {
      for (const entry of exampleEntries().filter((e) => !e.hidden)) {
        const detail = entry.commentDetail ?? entry.detail ?? '';
        assert.ok(detail.trim().length > 0, `${entry.label} has no detail`);
        assert.ok(detail.length <= 50, `${entry.label}: detail is longer than 50 characters: ${JSON.stringify(detail)}`);
        assert.ok(!detail.endsWith('.'), `${entry.label}: detail ends with a period: ${JSON.stringify(detail)}`);
      }
    });

    it('keeps the colored icon property of dev server', () => {
      const dev = entryByLabel(exampleEntries(), 'dev server');
      assert.deepEqual(defined(dev.icon), { id: 'server-process', color: 'terminal.ansiGreen' });
      assert.equal(dev.commentIcon, undefined);
    });

    it('hides generate types and nothing else', () => {
      const hidden = exampleEntries()
        .filter((e) => e.hidden)
        .map((e) => e.label);
      assert.deepEqual(hidden, ['generate types']);
    });

    it('gives test current file the filePattern for .test.ts files', () => {
      assert.equal(entryByLabel(exampleEntries(), 'test current file').statusBar.filePattern, '\\.test\\.ts$');
    });

    it('gives deploy staging the warning background', () => {
      assert.equal(entryByLabel(exampleEntries(), 'deploy staging').statusBar.backgroundColor, 'statusBarItem.warningBackground');
    });
  });

  describe('claims after the Example', () => {
    it('gives buttons to dev, build and tests, in that order, with default settings', () => {
      const view = buildView(makeInput({ entries: exampleEntries() }));
      assert.deepEqual(names(view.buttons), ['dev', 'build', 'tests']);
    });

    it('gives test current file a button with statusBar.items set to all while a .test.ts file is open', () => {
      const view = buildView(
        makeInput({ entries: exampleEntries(), activeFilePath: TEST_FILE_PATH, settings: { statusBarItems: 'all' } }),
      );
      assert.ok(labels(view.buttons).includes('test current file'));
    });

    it('gives test current file no button with statusBar.items set to all while another file is open', () => {
      const view = buildView(
        makeInput({ entries: exampleEntries(), activeFilePath: OTHER_FILE_PATH, settings: { statusBarItems: 'all' } }),
      );
      assert.ok(!labels(view.buttons).includes('test current file'));
    });

    it('gives test current file no button with default settings even while a .test.ts file is open', () => {
      const view = buildView(makeInput({ entries: exampleEntries(), activeFilePath: TEST_FILE_PATH }));
      assert.ok(!labels(view.buttons).includes('test current file'));
    });

    it('lists test current file among the unpinned tasks', () => {
      const [group] = buildView(makeInput({ entries: exampleEntries() })).groups;
      assert.ok(group);
      assert.equal(group.folder.key, FOLDER_A.key);
      assert.ok(labels(group.unpinned).includes('test current file'));
    });

    it('never gives generate types a button, even with statusBar.items set to all', () => {
      const view = buildView(
        makeInput({ entries: exampleEntries(), activeFilePath: TEST_FILE_PATH, settings: { statusBarItems: 'all' } }),
      );
      assert.ok(!labels(view.buttons).includes('generate types'));
    });

    it('builds the view without warnings with statusBar.items set to all and a .test.ts file open', () => {
      const view = buildView(
        makeInput({ entries: exampleEntries(), activeFilePath: TEST_FILE_PATH, settings: { statusBarItems: 'all' } }),
      );
      assert.deepEqual(view.warnings, []);
    });

    it('leaves generate types out of the task list', () => {
      const view = buildView(makeInput({ entries: exampleEntries() }));
      const listed = view.groups.flatMap((g) => [...labels(g.pinned), ...labels(g.unpinned)]);
      assert.ok(!listed.includes('generate types'));
    });
  });

  describe('structure', () => {
    it('has the sections Links, Scenarios, Rules, Icons, Example and Checklist, in that order', () => {
      const sections = headings(readGuide())
        .filter((h) => h.level === 2)
        .map((h) => h.text);
      assert.deepEqual(sections, ['Links', 'Scenarios', 'Rules', 'Icons', 'Example', 'Checklist']);
    });

    it('has exactly four scenarios under Scenarios', () => {
      const scenarios = sectionLines(readGuide(), 'Scenarios').filter((line) => line.startsWith('### '));
      assert.equal(scenarios.length, 4, `found: ${JSON.stringify(scenarios)}`);
    });

    it('gives every scenario numbered steps', () => {
      const lines = sectionLines(readGuide(), 'Scenarios');
      const starts = lines.flatMap((line, index) => (line.startsWith('### ') ? [index] : []));
      assert.ok(starts.length > 0, 'the Scenarios section has no ### headings');
      starts.forEach((start, i) => {
        const body = lines.slice(start + 1, starts[i + 1]);
        assert.ok(
          body.some((line) => line.startsWith('1. ')),
          `scenario "${lines[start]?.slice(4) ?? ''}" has no numbered steps`,
        );
      });
    });

    it('has no code block besides the Example, so every command it gives has a test', () => {
      const blocks = codeBlocks(readGuide()).map((b) => `${b.lang || '(no language)'} under ${b.section ?? '(no section)'}`);
      assert.deepEqual(
        blocks,
        ['jsonc under Example'],
        'the guide may only hold the Example block: a new code block needs a test that runs its command',
      );
    });
  });
});
