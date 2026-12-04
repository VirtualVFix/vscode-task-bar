// Keeps docs/agents-task-bar.md honest: its Example parses cleanly with Task Bar's own parser and
// shows what the prose says, and the guide keeps the structure the style notes ask for.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { buildView } from '../../src/core/view';
import type { ParseResult, TaskEntry } from '../../src/model';
import { defined, entryByLabel, FOLDER_A, labels, makeInput, names, parse } from './helpers';
import { bannedWords, emDashLines, otherProducts, sentences } from './docText';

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
      assert.equal(entryByLabel(exampleEntries(), 'dev server').commentDetail, 'Dev server on port 5173');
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

  describe('pins in Rules and the Checklist (TB-19)', () => {
    /** Says the user asked, as the new-task scenario does: "only when the user asks". */
    const ON_REQUEST = /\b(asks?|asked|request(s|ed)?)\b/i;
    /** Tells the agent to have a number of pins, or to keep the ones there are. */
    const PIN_QUOTA = /\b(\d|two|three|four|five)\s+to\s+(\d|two|three|four|five)\s+(tasks?|pins?)\b|\bkeep\b[^.]*\bpins?\b/i;

    /** The text of numbered rule `n` under `## Rules`. */
    function rule(n: number): string {
      const line = sectionLines(readGuide(), 'Rules').find((l) => l.startsWith(`${n}. `));
      if (line === undefined) {
        throw new Error(`the guide has no Rule ${n}`);
      }
      return line;
    }

    /** The `- ` items of `## Checklist`. */
    function checklistItems(): string[] {
      return sectionLines(readGuide(), 'Checklist').filter((line) => line.startsWith('- '));
    }

    it('TB-19: Rule 5 adds a pin only when the user asks for one', () => {
      assert.match(rule(5), ON_REQUEST, `Rule 5 must make a new pin depend on the user's request: ${rule(5)}`);
    });

    it('TB-19: no rule or checklist item asks for a number of pins, or to keep pins, without the user\'s request', () => {
      const lines = [...sectionLines(readGuide(), 'Rules').filter((l) => /^\d+\. /.test(l)), ...checklistItems()];
      const unconditional = lines.filter((line) => PIN_QUOTA.test(line) && /\bpin/i.test(line) && !ON_REQUEST.test(line));
      assert.deepEqual(unconditional, [], 'these lines tell the agent to pin without a request from the user');
    });

    it('TB-19: the checklist has a pin item that depends on the user\'s request', () => {
      const items = checklistItems().filter((item) => /\bpin/i.test(item) && ON_REQUEST.test(item));
      assert.ok(items.length > 0, `no checklist item limits pins to the user's request: ${JSON.stringify(checklistItems())}`);
    });

    it('TB-19: says how to remove a task\'s comment pin', () => {
      const removal = sentences(readGuide()).filter(
        (s) => /\b(remov|delet)\w*/i.test(s) && /@tasks\.pin/.test(s) && /\b(line|comment|tag)\b/i.test(s),
      );
      assert.ok(removal.length > 0, 'no sentence says to remove or delete the // @tasks.pin line of a task');
    });
  });

  describe('npm script runner setting (TB-22)', () => {
    /** Sentences of the guide that name `setting` in backticks. */
    function naming(setting: string): string[] {
      return sentences(readGuide()).filter((s) => s.includes(`\`${setting}\``));
    }

    it('TB-22: names npm.scriptRunner as the setting that runs npm scripts on current VS Code', () => {
      const found = naming('npm.scriptRunner').filter((s) => /\bscripts?\b/i.test(s));
      assert.ok(found.length > 0, 'no sentence names `npm.scriptRunner` as what runs the scripts');
    });

    it('TB-22: names npm.packageManager as the script runner on VS Code 1.81', () => {
      const found = naming('npm.packageManager').filter((s) => /\b1\.81\b/.test(s));
      assert.ok(found.length > 0, `no sentence ties \`npm.packageManager\` to VS Code 1.81: ${JSON.stringify(naming('npm.packageManager'))}`);
    });

    it('TB-22: never says npm.packageManager runs the scripts without naming 1.81', () => {
      const wrong = naming('npm.packageManager').filter(
        (s) => /\b(runs?|scripts?)\b/i.test(s) && !/\b1\.81\b/.test(s) && !/\binstall/i.test(s),
      );
      assert.deepEqual(wrong, [], 'these sentences give `npm.packageManager` as the runner on every VS Code');
    });

    it('TB-22: resolves the runner setting for the task\'s folder', () => {
      const found = [...naming('npm.scriptRunner'), ...naming('npm.packageManager')].filter((s) => /\bfolder/i.test(s));
      assert.ok(found.length > 0, 'no sentence that names the npm setting says it is read for the task\'s folder');
    });
  });

  describe('writing style', () => {
    it('has no em dash', () => {
      assert.deepEqual(emDashLines(readGuide()), []);
    });

    it('uses none of the banned words', () => {
      assert.deepEqual(bannedWords(readGuide()), []);
    });

    it('names no other extension or product', () => {
      assert.deepEqual(otherProducts(readGuide()), []);
    });
  });
});
