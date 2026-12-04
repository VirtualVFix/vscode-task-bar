import * as assert from 'node:assert/strict';
import { COMMANDS } from '../../src/constants';
import { buildView } from '../../src/core/view';
import { emptyView, taskId, type FolderInfo, type TaskEntry, type TaskGroup, type TaskItem, type TaskView } from '../../src/model';
import { buildHoverText, HOVER_CHAR_BUDGET, HOVER_DETAIL_LIMIT, HOVER_ROW_LIMIT } from '../../src/ui/hoverText';
import { FOLDER_A, FOLDER_B, makeEntry, makeInput, parse } from './helpers';

/** VS Code cuts hover Markdown at this many characters. */
const HOST_HOVER_CUT = 100_000;

/** The codicon grammar of the curator's TB-02 decision. */
const CODICON_ID = /^[a-z0-9-]+(?:~[a-z0-9-]+)?$/;

/** A `command:` link found in the Markdown. */
interface Link {
  readonly command: string;
  /** Decoded JSON arguments, `[]` without a query, undefined when they don't decode. */
  readonly args: unknown;
}

/** Decodes a link target the way VS Code's command opener does: the URI parse decodes once, the opener once more. */
function decodeTarget(target: string): Link {
  const body = target.slice('command:'.length);
  const at = body.indexOf('?');
  if (at < 0) {
    return { command: body, args: [] };
  }
  try {
    return { command: body.slice(0, at), args: JSON.parse(decodeURIComponent(decodeURIComponent(body.slice(at + 1)))) };
  } catch {
    return { command: body.slice(0, at), args: undefined };
  }
}

/** Every `[text](command:...)` link in the Markdown, in order. */
function commandLinks(md: string): Link[] {
  return [...md.matchAll(/\]\((command:[^\s)]*)(?:\s+"[^"]*")?\)/g)].map((match) => decodeTarget(match[1] ?? ''));
}

/** Backslash escapes and HTML entities, which Markdown never reads as syntax. */
const ESCAPE_TOKEN = /\\[\s\S]|&(?:[a-z]+|#\d+|#x[0-9a-f]+);/gi;

/** How many links of any kind Markdown would make: every `](` left unescaped. */
function linkCount(md: string): number {
  return md.replace(ESCAPE_TOKEN, '\u0000').split('](').length - 1;
}

/** Ids of every `$(...)` VS Code could draw as an icon. Backslashes don't stop it, Markdown drops them first. */
function renderableIconIds(md: string): string[] {
  return [...md.matchAll(/\$\\?\(((?:\\.|[^)\\])*)\\?\)/g)].map((match) => (match[1] ?? '').replace(/\\(.)/g, '$1'));
}

/** Task ids of the run links, in order. */
function runIds(md: string): unknown[] {
  return commandLinks(md)
    .filter((link) => link.command === COMMANDS.runTask)
    .map((link) => (Array.isArray(link.args) ? link.args[0] : undefined));
}

/** Links of one command whose arguments are exactly `[id]`. */
function linksTo(md: string, command: string, id: string): Link[] {
  return commandLinks(md).filter(
    (link) => link.command === command && Array.isArray(link.args) && link.args.length === 1 && link.args[0] === id,
  );
}

/** The line after the last row when `hidden` rows were left out. */
function moreLine(hidden: number): string {
  return `${hidden} more ${hidden === 1 ? 'task' : 'tasks'}. [Show all tasks](command:taskBar.showTasks "Open the task list")`;
}

/** An unpinned, idle item named after its label. */
function makeItem(label: string, fields: Partial<Omit<TaskItem, 'entry'>> = {}, owner: FolderInfo = FOLDER_A, index = 0): TaskItem {
  return { entry: makeEntry(owner.key, label, index), name: label, pinned: false, running: false, ...fields };
}

/** A view of the given groups, with headers for two or more. */
function viewOf(groups: TaskGroup[], showGroupHeaders = groups.length >= 2): TaskView {
  return { ...emptyView(), groups, showGroupHeaders };
}

/** A view with one FOLDER_A group of unpinned items. */
function viewOfItems(items: TaskItem[]): TaskView {
  return viewOf([{ folder: FOLDER_A, pinned: [], unpinned: items }]);
}

/** The hover text and the warnings it raised. */
function render(view: TaskView): { md: string; warnings: string[] } {
  const warnings: string[] = [];
  const md = buildHoverText(view, (message) => warnings.push(message));
  return { md, warnings };
}

/** The longest run of `char` in `text`. */
function longestRun(text: string, char: string): number {
  let best = 0;
  let current = 0;
  for (const c of text) {
    current = c === char ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return best;
}

/** Fails unless every row that has a run link also has its go to definition and pin links, all with its exact id. */
function assertRowsWhole(md: string): void {
  for (const id of runIds(md)) {
    assert.equal(typeof id, 'string', md.slice(0, 2000));
    const rowId = String(id);
    assert.equal(linksTo(md, COMMANDS.runTask, rowId).length, 1, `run link of ${rowId.slice(0, 80)}`);
    assert.equal(linksTo(md, COMMANDS.goToDefinition, rowId).length, 1, `definition link of ${rowId.slice(0, 80)}`);
    assert.equal(linksTo(md, COMMANDS.pinItem, rowId).length, 1, `pin link of ${rowId.slice(0, 80)}`);
  }
}

describe('hover text', () => {
  describe('TB-02 icon ids', () => {
    const ROW = 'deploy-prod';
    const VICTIM = 'victim';
    const ROW_ID = taskId(FOLDER_A.key, ROW);
    const VICTIM_ID = taskId(FOLDER_A.key, VICTIM);

    /** Arguments encoded the way the hover's own links are, so an injected link would decode. */
    function encodedArgs(args: unknown[]): string {
      return encodeURIComponent(encodeURIComponent(JSON.stringify(args)));
    }

    /** Ids that try to close `$(` and add a link of their own. */
    const INJECTIONS: Readonly<Record<string, string>> = {
      'a run link for another task': `x)[run](command:${COMMANDS.runTask}?${encodedArgs([VICTIM_ID])}`,
      'a second pin action': `x) [$(pin)](command:${COMMANDS.pinItem}?${encodedArgs([VICTIM_ID])} "Pin") $(y`,
      'a web link': 'x)[site](https://example.invalid/run',
    };

    /** Other ids that break the grammar. */
    const MALFORMED: Readonly<Record<string, string>> = {
      'a space': 'has space',
      brackets: '[tools]',
      'a double quote': 'a"b',
      'a single quote': "a'b",
      'a newline': 'line\nbreak',
      'a carriage return': 'line\rbreak',
      uppercase: 'Beaker',
      'an empty modifier': 'tools~',
      'a modifier without a name': '~spin',
      'two modifiers': 'tools~spin~spin',
      'icon syntax around it': '$(tools)',
      'a closing parenthesis': 'rocket)',
      'non-ASCII letters': 'café',
      'an empty id': '',
    };

    /** One way an icon reaches a row: entries for the row and the victim, and which tasks run. */
    interface IconSource {
      entries(id: string): TaskEntry[];
      running?: string[];
    }

    /** The victim row always has a valid icon of its own, so only the first row's icon is under test. */
    const victimEntry = (): TaskEntry => makeEntry(FOLDER_A.key, VICTIM, 1, { statusBar: { icon: { id: 'tools' } } });

    const SOURCES: Readonly<Record<string, IconSource>> = {
      'options.statusbar.icon': {
        entries: (id) => [makeEntry(FOLDER_A.key, ROW, 0, { statusBar: { icon: { id } } }), victimEntry()],
      },
      'the task icon': {
        entries: (id) => [makeEntry(FOLDER_A.key, ROW, 0, { icon: { id } }), victimEntry()],
      },
      'the inherited file-level icon': {
        entries: (id) =>
          parse(
            JSON.stringify({
              version: '2.0.0',
              options: { statusbar: { icon: { id } } },
              tasks: [
                { label: ROW, type: 'shell', command: 'echo' },
                { label: VICTIM, type: 'shell', command: 'echo', options: { statusbar: { icon: { id: 'tools' } } } },
              ],
            }),
          ).entries,
      },
      'the running.icon override': {
        entries: (id) => [makeEntry(FOLDER_A.key, ROW, 0, { statusBar: { icon: { id: 'tools' }, running: { icon: { id } } } }), victimEntry()],
        running: [ROW_ID],
      },
      'the comment icon': {
        entries: (id) => [makeEntry(FOLDER_A.key, ROW, 0, { commentIcon: { id } }), victimEntry()],
      },
    };

    /** Builds the view the way the extension does and renders it. */
    function renderSource(source: IconSource, id: string): { md: string; warnings: string[]; view: TaskView } {
      const view = buildView(makeInput({ entries: source.entries(id), running: new Set(source.running ?? []) }));
      return { ...render(view), view };
    }

    /** The links the two rows should have: run, go to definition and pin, first row then victim. */
    const EXPECTED_LINKS: Link[] = [ROW_ID, VICTIM_ID].flatMap((id) => [
      { command: COMMANDS.runTask, args: [id] },
      { command: COMMANDS.goToDefinition, args: [id] },
      { command: COMMANDS.pinItem, args: [id] },
    ]);

    /** Fails unless the Markdown has exactly the intended links, no icon from `badId`, and only grammar-valid icons. */
    function assertOnlyIntendedLinks(md: string, badId: string): void {
      assert.deepEqual(commandLinks(md), EXPECTED_LINKS, md);
      assert.equal(linkCount(md), EXPECTED_LINKS.length, md);
      const icons = renderableIconIds(md);
      assert.ok(
        icons.every((icon) => CODICON_ID.test(icon)),
        `every drawn icon should be a codicon id: ${JSON.stringify(icons)}\n${md}`,
      );
      if (badId !== '') {
        assert.ok(!md.includes(`$(${badId}`), md);
      }
    }

    for (const [sourceName, source] of Object.entries(SOURCES)) {
      it(`TB-02: precondition: ${sourceName} reaches the item`, () => {
        const { view } = renderSource(source, 'beaker');
        const row = view.groups.flatMap((g) => [...g.pinned, ...g.unpinned]).find((i) => i.entry.label === ROW);
        assert.equal(row?.icon?.id, 'beaker');
      });

      for (const [injectionName, badId] of Object.entries(INJECTIONS)) {
        it(`TB-02: drops ${sourceName} that injects ${injectionName}, leaving only the intended links`, () => {
          assertOnlyIntendedLinks(renderSource(source, badId).md, badId);
        });

        it(`TB-02: warns once, naming the task, for ${sourceName} that injects ${injectionName}`, () => {
          const { warnings } = renderSource(source, badId);
          assert.equal(warnings.length, 1, JSON.stringify(warnings));
          assert.ok(warnings[0]?.includes(ROW), warnings[0]);
        });
      }
    }

    for (const [problem, badId] of Object.entries(MALFORMED)) {
      it(`TB-02: drops an options.statusbar.icon id with ${problem} and keeps the row`, () => {
        const source = SOURCES['options.statusbar.icon'];
        assert.ok(source);
        assertOnlyIntendedLinks(renderSource(source, badId).md, badId);
      });

      it(`TB-02: warns once, naming the task, for an icon id with ${problem}`, () => {
        const source = SOURCES['options.statusbar.icon'];
        assert.ok(source);
        const { warnings } = renderSource(source, badId);
        assert.equal(warnings.length, 1, JSON.stringify(warnings));
        assert.ok(warnings[0]?.includes(ROW), warnings[0]);
      });
    }

    it('TB-02: shows sync~spin for a running row whose malformed icon was dropped', () => {
      const row = makeItem(ROW, { icon: { id: 'Beaker' }, running: true });
      const { md } = render(viewOfItems([row]));
      assert.ok(md.startsWith('$(sync~spin) ['), md);
      assert.ok(!renderableIconIds(md).some((icon) => icon.toLowerCase().startsWith('beaker')), md);
    });

    it('TB-02: shows sync~spin for a running row whose malformed running.icon was dropped', () => {
      const source = SOURCES['the running.icon override'];
      assert.ok(source);
      const { md } = renderSource(source, 'x)[a](command:taskBar.runTask');
      assert.ok(md.startsWith('$(sync~spin) ['), md);
    });

    it('TB-02: shows no icon for an idle row whose malformed icon was dropped', () => {
      const row = makeItem(ROW, { icon: { id: 'has space' } });
      const { md } = render(viewOfItems([row]));
      assert.ok(md.startsWith('['), md);
      assert.deepEqual(renderableIconIds(md), ['go-to-file', 'pin'], md);
    });

    it('TB-02: warns once per row for two rows with malformed icons', () => {
      const first = makeItem('first-task', { icon: { id: 'a b' } }, FOLDER_A, 0);
      const second = makeItem('second-task', { icon: { id: 'C' } }, FOLDER_A, 1);
      const { warnings } = render(viewOfItems([first, second]));
      assert.equal(warnings.length, 2, JSON.stringify(warnings));
      assert.ok(warnings.some((w) => w.includes('first-task')), JSON.stringify(warnings));
      assert.ok(warnings.some((w) => w.includes('second-task')), JSON.stringify(warnings));
    });

    it('TB-02: builds the text without a warn callback when an icon is malformed', () => {
      const row = makeItem(ROW, { icon: { id: 'x)[a](command:taskBar.runTask)' } });
      const md = buildHoverText(viewOfItems([row]));
      assert.equal(runIds(md).length, 1, md);
    });

    describe('valid icons stay as before', () => {
      const VALID: readonly { readonly name: string; readonly item: TaskItem; readonly drawn: string }[] = [
        { name: 'tools', item: makeItem(ROW, { icon: { id: 'tools' } }), drawn: 'tools' },
        { name: 'sync~spin', item: makeItem(ROW, { icon: { id: 'sync~spin' } }), drawn: 'sync~spin' },
        { name: 'digits and hyphens', item: makeItem(ROW, { icon: { id: 'debug-alt-2' } }), drawn: 'debug-alt-2' },
        { name: 'running beaker as beaker~spin', item: makeItem(ROW, { icon: { id: 'beaker' }, running: true }), drawn: 'beaker~spin' },
        { name: 'running tools~spin once', item: makeItem(ROW, { icon: { id: 'tools~spin' }, running: true }), drawn: 'tools~spin' },
        { name: 'running sync~spin as written', item: makeItem(ROW, { icon: { id: 'sync~spin' }, running: true }), drawn: 'sync~spin' },
        { name: 'running x~foo as written, without ~spin', item: makeItem(ROW, { icon: { id: 'x~foo' }, running: true }), drawn: 'x~foo' },
        { name: 'an idle icon with a modifier other than spin', item: makeItem(ROW, { icon: { id: 'x~foo' } }), drawn: 'x~foo' },
        { name: 'a running task without an icon as sync~spin', item: makeItem(ROW, { running: true }), drawn: 'sync~spin' },
      ];

      for (const { name, item, drawn } of VALID) {
        it(`TB-02: keeps ${name} without a warning`, () => {
          const { md, warnings } = render(viewOfItems([item]));
          assert.ok(md.startsWith(`$(${drawn}) [`), md);
          assert.deepEqual(warnings, []);
        });
      }

      for (const [sourceName, source] of Object.entries(SOURCES)) {
        it(`TB-02: keeps a valid icon from ${sourceName}`, () => {
          const { md, warnings } = renderSource(source, 'beaker');
          const drawn = source.running ? 'beaker~spin' : 'beaker';
          assert.ok(renderableIconIds(md).includes(drawn), md);
          assert.deepEqual(warnings, []);
        });
      }
    });
  });

  describe('TB-11 character budget', () => {
    /** `count` items in `owner`, labelled by `labelOf`, with the given fields. */
    function makeItems(count: number, labelOf: (i: number) => string, fields: Partial<Omit<TaskItem, 'entry'>> = {}, owner = FOLDER_A): TaskItem[] {
      return Array.from({ length: count }, (_, i) => makeItem(labelOf(i), fields, owner, i));
    }

    /** Two-digit index, so labels sort and stay unique. */
    const nn = (i: number): string => String(i).padStart(2, '0');

    /** Fails unless the text ends with the exact more line for `hidden` rows. */
    function assertEndsWithMoreLine(md: string, hidden: number): void {
      assert.ok(md.endsWith(moreLine(hidden)), `should end with ${JSON.stringify(moreLine(hidden))}, ends with ${JSON.stringify(md.slice(-200))}`);
      const last = commandLinks(md).at(-1);
      assert.deepEqual(last, { command: COMMANDS.showTasks, args: [] });
    }

    it('TB-11: keeps the budget below the 100,000 character cut of VS Code', () => {
      assert.ok(HOVER_CHAR_BUDGET > 0 && HOVER_CHAR_BUDGET < HOST_HOVER_CUT, String(HOVER_CHAR_BUDGET));
    });

    it('TB-11: keeps the detail cap far below the budget', () => {
      assert.ok(HOVER_DETAIL_LIMIT > 1 && HOVER_DETAIL_LIMIT * HOVER_ROW_LIMIT < HOVER_CHAR_BUDGET, String(HOVER_DETAIL_LIMIT));
    });

    it('TB-11: stays within the budget with 50 very long details, showing every row', () => {
      const items = makeItems(HOVER_ROW_LIMIT, (i) => `task${nn(i)}`, { detail: 'q'.repeat(20_000) });
      const { md } = render(viewOfItems(items));
      assert.ok(md.length <= HOVER_CHAR_BUDGET, `length ${md.length}`);
      assert.equal(runIds(md).length, HOVER_ROW_LIMIT);
    });

    it('TB-11: cuts a detail one character over the cap to the cap, ending in an ellipsis', () => {
      const row = makeItem('build', { detail: 'q'.repeat(HOVER_DETAIL_LIMIT + 1) });
      const { md } = render(viewOfItems([row]));
      assert.equal(longestRun(md, 'q'), HOVER_DETAIL_LIMIT - 1, md);
      assert.ok(md.includes(`${'q'.repeat(HOVER_DETAIL_LIMIT - 1)}…`), md);
    });

    it('TB-11: keeps a detail of exactly the cap whole, without an ellipsis', () => {
      const row = makeItem('build', { detail: 'q'.repeat(HOVER_DETAIL_LIMIT) });
      const { md } = render(viewOfItems([row]));
      assert.equal(longestRun(md, 'q'), HOVER_DETAIL_LIMIT, md);
      assert.ok(!md.includes('…'), md);
    });

    it('TB-11: does not split a surrogate pair when it cuts a detail of emoji', () => {
      const row = makeItem('build', { detail: '\u{1F680}'.repeat(HOVER_DETAIL_LIMIT + 1) });
      const { md } = render(viewOfItems([row]));
      assert.ok(md.includes('…'), 'the detail should be cut');
      assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(md), 'lone surrogate in the text');
    });

    it('TB-11: stays within the budget with long labels and a long folder URI', () => {
      // Cyrillic grows ten times in a double-encoded link, and each row repeats its id in three links.
      const owner: FolderInfo = { key: `file:///work/${'п'.repeat(500)}`, name: 'deep', kind: 'folder' };
      const items = makeItems(HOVER_ROW_LIMIT, (i) => `${nn(i)}-${'с'.repeat(600)}`, {}, owner);
      const { md } = render(viewOf([{ folder: owner, pinned: [], unpinned: items }]));
      assert.ok(md.length <= HOVER_CHAR_BUDGET, `length ${md.length}`);
      assertRowsWhole(md);
    });

    it('TB-11: adds rows in list order while they fit and says how many were left out', () => {
      // Each row repeats its id in three links and shows its name, so a row is about a fifth of the budget.
      const size = Math.ceil(HOVER_CHAR_BUDGET / 20);
      const items = makeItems(HOVER_ROW_LIMIT, (i) => `${nn(i)}-${'a'.repeat(size)}`);
      const { md } = render(viewOfItems(items));
      const shown = runIds(md);
      assert.ok(shown.length > 0 && shown.length < HOVER_ROW_LIMIT, `rows shown: ${shown.length}`);
      assert.deepEqual(
        shown,
        items.slice(0, shown.length).map((i) => i.entry.id),
      );
      assertEndsWithMoreLine(md, HOVER_ROW_LIMIT - shown.length);
      assert.ok(md.length <= HOVER_CHAR_BUDGET, `length ${md.length}`);
    });

    it('TB-11: keeps every shown row whole when the budget leaves rows out', () => {
      const size = Math.ceil(HOVER_CHAR_BUDGET / 20);
      const items = makeItems(HOVER_ROW_LIMIT, (i) => `${nn(i)}-${'a'.repeat(size)}`);
      const { md } = render(viewOfItems(items));
      assert.ok(runIds(md).length < HOVER_ROW_LIMIT, 'the budget should leave rows out');
      assertRowsWhole(md);
    });

    it('TB-11: shows only the complete Show all tasks line when not even one row fits', () => {
      const row = makeItem('a'.repeat(HOVER_CHAR_BUDGET));
      const { md } = render(viewOfItems([row]));
      assert.equal(md, moreLine(1), `got ${md.length} characters: ${md.slice(0, 300)}`);
    });

    it('TB-11: counts rows cut by the row limit and by the budget together', () => {
      const size = Math.ceil(HOVER_CHAR_BUDGET / 20);
      const items = makeItems(HOVER_ROW_LIMIT + 10, (i) => `${nn(i)}-${'a'.repeat(size)}`);
      const { md } = render(viewOfItems(items));
      assertEndsWithMoreLine(md, items.length - runIds(md).length);
    });

    it('TB-11: stays within the budget with very long folder names in the group headers', () => {
      const groups: TaskGroup[] = Array.from({ length: HOVER_ROW_LIMIT }, (_, i) => {
        const owner: FolderInfo = { key: `file:///work/g${nn(i)}`, name: '*'.repeat(5_000), kind: 'folder' };
        return { folder: owner, pinned: [], unpinned: [makeItem('build', {}, owner)] };
      });
      const { md } = render(viewOf(groups, true));
      assert.ok(md.length <= HOVER_CHAR_BUDGET, `length ${md.length}`);
      const shown = runIds(md).length;
      if (shown < HOVER_ROW_LIMIT) {
        assertEndsWithMoreLine(md, HOVER_ROW_LIMIT - shown);
      }
    });

    it('TB-11: shows no group header when the budget leaves its rows out', () => {
      const small = makeItem('build', {}, FOLDER_A);
      const huge = makeItem('a'.repeat(HOVER_CHAR_BUDGET), {}, FOLDER_B);
      const view = viewOf([
        { folder: FOLDER_A, pinned: [], unpinned: [small] },
        { folder: FOLDER_B, pinned: [], unpinned: [huge] },
      ]);
      const { md } = render(view);
      const shown = runIds(md);
      assert.deepEqual(shown, [small.entry.id], `run links: ${shown.map((id) => String(id).slice(0, 60)).join(', ')}`);
      assert.ok(!md.includes(`**${FOLDER_B.name}**`), md.slice(0, 500));
      assertEndsWithMoreLine(md, 1);
    });

    it('TB-11: still cuts at 50 rows and names the rest when every row is short', () => {
      const items = makeItems(HOVER_ROW_LIMIT + 10, (i) => `task${nn(i)}`);
      const { md } = render(viewOfItems(items));
      assert.equal(runIds(md).length, HOVER_ROW_LIMIT);
      assertEndsWithMoreLine(md, 10);
    });

    it('TB-11: has no Show all tasks link when every row fits', () => {
      const items = makeItems(3, (i) => `task${nn(i)}`, { detail: 'short' });
      const { md } = render(viewOfItems(items));
      assert.equal(runIds(md).length, 3);
      assert.ok(commandLinks(md).every((link) => link.command !== COMMANDS.showTasks), md);
    });
  });
});
