import * as assert from 'node:assert/strict';
import { COMMANDS, VSCODE_RUN_TASK_COMMAND } from '../../../src/constants';
import { buildHoverMarkdown } from '../../../src/ui/hover';
import { escapeMarkdown } from '../../../src/ui/text';
import { ALPHA, BETA, folder, group, item, listOrder, pinnedItem, view } from './builders';
import { autolinkStarts, commandLinks, linksTo, renderableIconIds, unescapeMarkdown } from './helpers';

/** The one tooltip of a comment pin, in the hover and in the list. */
const COMMENT_PIN_TOOLTIP = 'Pinned by a comment in the task file: open it';

const OUR_LINK_COMMANDS = [COMMANDS.runTask, COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem];

const twoGroups = view({
  groups: [
    group(ALPHA, [pinnedItem('lint', { name: 'Lint' })], [item('build', { name: 'Build', detail: 'Compiles it' })]),
    group(BETA, [], [item('test', { folder: BETA, name: 'Test' }), item('serve', { folder: BETA, name: 'Serve' })]),
  ],
});

describe('ui hover', () => {
  describe('trust', () => {
    it('enables exactly our four row commands', () => {
      const trusted = buildHoverMarkdown(twoGroups).isTrusted;
      assert.ok(typeof trusted === 'object', 'isTrusted should list the enabled commands');
      assert.deepEqual([...trusted.enabledCommands].sort(), [...OUR_LINK_COMMANDS].sort());
    });

    it('does not trust VS Code commands like Run Task', () => {
      const trusted = buildHoverMarkdown(twoGroups).isTrusted;
      assert.ok(typeof trusted === 'object');
      assert.ok(!trusted.enabledCommands.includes(VSCODE_RUN_TASK_COMMAND));
    });

    it('supports theme icons', () => {
      assert.equal(buildHoverMarkdown(twoGroups).supportThemeIcons, true);
    });

    it('does not support HTML', () => {
      assert.ok(!buildHoverMarkdown(twoGroups).supportHtml);
    });

    it('links only to trusted commands', () => {
      const links = commandLinks(buildHoverMarkdown(twoGroups).value);
      assert.ok(links.length > 0);
      for (const link of links) {
        assert.ok((OUR_LINK_COMMANDS as string[]).includes(link.command), link.target);
      }
    });
  });

  describe('rows', () => {
    it('links every task name to running it by id', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      for (const row of listOrder(twoGroups)) {
        assert.equal(linksTo(md, COMMANDS.runTask, row.entry.id).length >= 1, true, `run link for ${row.entry.id}`);
      }
    });

    it('lists the rows per group, pinned first, in view order', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      const runIds = commandLinks(md)
        .filter((link) => link.command === COMMANDS.runTask)
        .map((link) => (Array.isArray(link.args) ? link.args[0] : undefined));
      const unique = runIds.filter((id, i) => runIds.indexOf(id) === i);
      assert.deepEqual(
        unique,
        listOrder(twoGroups).map((row) => row.entry.id),
      );
    });

    it('gives every row a go to definition link', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      for (const row of listOrder(twoGroups)) {
        assert.equal(linksTo(md, COMMANDS.goToDefinition, row.entry.id).length, 1, row.entry.id);
      }
    });

    it('gives an unpinned row a pin link and no unpin link', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      const id = 'file:///work/alpha|build';
      assert.equal(linksTo(md, COMMANDS.pinItem, id).length, 1);
      assert.equal(linksTo(md, COMMANDS.unpinItem, id).length, 0);
    });

    it('gives a pinned row an unpin link and no pin link', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      const id = 'file:///work/alpha|lint';
      assert.equal(linksTo(md, COMMANDS.unpinItem, id).length, 1);
      assert.equal(linksTo(md, COMMANDS.pinItem, id).length, 0);
    });

    it('gives a comment-pinned row an unpin link, which reveals the comment', () => {
      const commentPinned = pinnedItem('watch', { pinSource: 'comment', name: 'Watch' });
      const md = buildHoverMarkdown(view({ groups: [group(ALPHA, [commentPinned])] })).value;
      assert.equal(linksTo(md, COMMANDS.unpinItem, commentPinned.entry.id).length, 1);
      assert.equal(linksTo(md, COMMANDS.pinItem, commentPinned.entry.id).length, 0);
    });

    it('titles the comment-pin link like the list button', () => {
      const commentPinned = pinnedItem('watch', { pinSource: 'comment', name: 'Watch' });
      const md = buildHoverMarkdown(view({ groups: [group(ALPHA, [commentPinned])] })).value;
      const [link] = linksTo(md, COMMANDS.unpinItem, commentPinned.entry.id);
      assert.ok(link, md);
      assert.equal(link.title, COMMENT_PIN_TOOLTIP);
    });

    it('titles a UI pin link Unpin, not with the comment-pin text', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      const [link] = linksTo(md, COMMANDS.unpinItem, 'file:///work/alpha|lint');
      assert.ok(link, md);
      assert.notEqual(link.title, COMMENT_PIN_TOOLTIP);
    });

    it('treats an item with pinned false as unpinned even with a comment pin source', () => {
      const stale = { ...pinnedItem('watch', { pinSource: 'comment', name: 'Watch' }), pinned: false };
      const md = buildHoverMarkdown(view({ groups: [group(ALPHA, [], [stale])] })).value;
      assert.equal(linksTo(md, COMMANDS.pinItem, stale.entry.id).length, 1, md);
      assert.equal(linksTo(md, COMMANDS.unpinItem, stale.entry.id).length, 0, md);
    });

    it('shows the task names and details', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      for (const text of ['Lint', 'Build', 'Test', 'Serve', 'Compiles it']) {
        assert.ok(md.includes(text), text);
      }
    });

    it('shows the task icon', () => {
      const v = view({ groups: [group(ALPHA, [], [item('build', { icon: { id: 'beaker' } })])] });
      assert.ok(buildHoverMarkdown(v).value.includes('$(beaker)'));
    });

    it('spins the icon of a running task', () => {
      const v = view({ groups: [group(ALPHA, [], [item('build', { icon: { id: 'beaker' }, running: true })])] });
      assert.ok(buildHoverMarkdown(v).value.includes('$(beaker~spin)'));
    });

    it('shows a sync spinner for a running task without an icon', () => {
      const v = view({ groups: [group(ALPHA, [], [item('build', { running: true })])] });
      assert.ok(buildHoverMarkdown(v).value.includes('$(sync~spin)'));
    });

    it('has no Run Task link', () => {
      const md = buildHoverMarkdown(twoGroups).value;
      assert.ok(!md.includes(VSCODE_RUN_TASK_COMMAND));
    });

    it('says there are no tasks for an empty view', () => {
      const md = buildHoverMarkdown(view()).value;
      assert.match(md, /no tasks/i);
      assert.equal(commandLinks(md).length, 0);
    });
  });

  describe('group headers', () => {
    it('shows each folder name with showGroupHeaders', () => {
      const v = view({
        groups: [group(folder('FolderZeta'), [], [item('a')]), group(folder('FolderOmega'), [], [item('b')])],
        showGroupHeaders: true,
      });
      const md = buildHoverMarkdown(v).value;
      assert.ok(md.includes('FolderZeta'));
      assert.ok(md.includes('FolderOmega'));
      assert.ok(md.indexOf('FolderZeta') < md.indexOf('FolderOmega'));
    });

    it('shows no folder name without showGroupHeaders', () => {
      const v = view({ groups: [group(folder('FolderZeta'), [], [item('a')])], showGroupHeaders: false });
      assert.ok(!buildHoverMarkdown(v).value.includes('FolderZeta'));
    });
  });

  describe('arguments', () => {
    it('encodes parentheses in ids so links do not break', () => {
      const parens = folder('proj (2)', 'file:///work/proj%20(2)');
      const row = item('test (unit) [fast]', { folder: parens });
      const md = buildHoverMarkdown(view({ groups: [group(parens, [], [row])] })).value;
      const links = commandLinks(md);
      assert.ok(links.length >= 3, `expected run, definition and pin links in ${md}`);
      for (const link of links) {
        assert.ok(!/[()]/.test(link.target), link.target);
      }
      assert.equal(linksTo(md, COMMANDS.runTask, row.entry.id).length >= 1, true);
      assert.equal(linksTo(md, COMMANDS.goToDefinition, row.entry.id).length, 1);
      assert.equal(linksTo(md, COMMANDS.pinItem, row.entry.id).length, 1);
    });

    /** Every link of the row's own, decoded like VS Code's command opener, carries exactly its id. */
    function assertRowLinksCarry(rowId: string, md: string): void {
      const links = commandLinks(md);
      assert.ok(links.length >= 3, `expected run, definition and pin links in ${md}`);
      for (const link of links) {
        assert.deepEqual(link.args, [rowId], link.target);
      }
    }

    it('round-trips unicode and quotes in ids', () => {
      const odd = folder('проект', 'file:///work/%D0%BF%D1%80%D0%BE%D0%B5%D0%BA%D1%82');
      const row = item('сборка "🚀" | x', { folder: odd });
      const md = buildHoverMarkdown(view({ groups: [group(odd, [], [row])] })).value;
      assertRowLinksCarry(row.entry.id, md);
      assert.equal(linksTo(md, COMMANDS.runTask, row.entry.id).length >= 1, true, md);
    });

    it('keeps %20 in a folder key, so the decoded id is exact', () => {
      const spaced = folder('my project', 'file:///Users/me/my%20project');
      const row = item('build', { folder: spaced });
      const md = buildHoverMarkdown(view({ groups: [group(spaced, [], [row])] })).value;
      assert.equal(row.entry.id, 'file:///Users/me/my%20project|build');
      assertRowLinksCarry(row.entry.id, md);
    });

    it('keeps %3A in a folder key, so the decoded id is exact', () => {
      const drive = folder('work', 'file:///c%3A/work');
      const row = item('build', { folder: drive });
      const md = buildHoverMarkdown(view({ groups: [group(drive, [], [row])] })).value;
      assert.equal(row.entry.id, 'file:///c%3A/work|build');
      assertRowLinksCarry(row.entry.id, md);
    });

    it('keeps a literal %25 and a stray % in an id exact', () => {
      const percent = folder('100%', 'file:///work/100%25');
      const row = item('a%b', { folder: percent });
      const md = buildHoverMarkdown(view({ groups: [group(percent, [], [row])] })).value;
      assertRowLinksCarry(row.entry.id, md);
    });

    it('gives the pin link of a pinned row the exact id too', () => {
      const spaced = folder('my project', 'file:///Users/me/my%20project');
      const row = pinnedItem('build', { folder: spaced });
      const md = buildHoverMarkdown(view({ groups: [group(spaced, [row])] })).value;
      assert.equal(linksTo(md, COMMANDS.unpinItem, row.entry.id).length, 1, md);
    });
  });

  describe('escaping', () => {
    function hoverFor(name: string, detail?: string, folderName = 'alpha'): string {
      const owner = folder(folderName, 'file:///work/x');
      const row = item('task', { folder: owner, name, ...(detail === undefined ? {} : { detail }) });
      const other = item('other', { folder: BETA });
      return buildHoverMarkdown(view({ groups: [group(owner, [], [row]), group(BETA, [], [other])] })).value;
    }

    it('does not turn a fake link in a name into a link', () => {
      const md = hoverFor('[x](command:evil)');
      assert.ok(!md.includes('command:evil)'), md);
      assert.ok(commandLinks(md).every((link) => link.command !== 'evil'));
      assert.ok(md.includes(escapeMarkdown('[x](command:evil)', true)));
    });

    it('does not turn a fake link in a detail into a link', () => {
      const md = hoverFor('Build', '[x](command:evil "t")');
      assert.ok(!md.includes('](command:evil'), md);
      assert.ok(commandLinks(md).every((link) => link.command !== 'evil'));
    });

    it('does not turn a fake link in a folder name into a link', () => {
      const md = hoverFor('Build', undefined, '[x](command:evil)');
      assert.ok(!md.includes('](command:evil'), md);
      assert.ok(commandLinks(md).every((link) => link.command !== 'evil'));
    });

    it('does not let a fake link name a trusted command', () => {
      const md = hoverFor(`[x](command:${COMMANDS.unpinItem}?%5B%22evil%22%5D)`);
      assert.ok(commandLinks(md).every((link) => !(Array.isArray(link.args) && link.args[0] === 'evil')), md);
    });

    it('escapes Markdown characters in names', () => {
      const name = '*bold* _it_ `code` # | <b>';
      const md = hoverFor(name);
      assert.ok(md.includes(escapeMarkdown(name, true)), md);
      assert.ok(!md.includes('*bold*'), md);
      assert.ok(!md.includes('`code`'), md);
    });

    it('escapes Markdown characters in details', () => {
      const detail = '*bold* _it_ `code` | <b>';
      const md = hoverFor('Build', detail);
      assert.ok(!md.includes('*bold*'), md);
      assert.ok(!md.includes('`code`'), md);
      assert.ok(!md.includes('<b>'), md);
    });

    it('escapes Markdown characters in folder names', () => {
      const md = hoverFor('Build', undefined, '*Zeta* `x`');
      assert.ok(!md.includes('*Zeta*'), md);
      assert.ok(!md.includes('`x`'), md);
    });

    it('does not let HTML through from a name', () => {
      const md = hoverFor('<img src=x onerror=alert(1)>');
      assert.ok(!md.includes('<img'), md);
    });

    it('keeps a detail with a newline from starting a heading', () => {
      const md = hoverFor('Build', 'first\n# Injected heading');
      assert.ok(!md.split('\n').some((line) => line.trimStart().startsWith('# Injected')), md);
    });

    it('keeps a name with a newline from starting a table or a list', () => {
      const md = hoverFor('Build\n| a | b |\n|---|---|\n- item');
      const lines = md.split('\n').map((line) => line.trimStart());
      assert.ok(!lines.some((line) => line.startsWith('| a |') || line.startsWith('- item')), md);
    });

    it('keeps a valid icon in a name', () => {
      assert.ok(hoverFor('$(rocket) Deploy').includes('$(rocket)'));
    });

    it('escapes icon-like junk in a name', () => {
      const md = hoverFor('$(not an icon) Deploy');
      assert.ok(!md.includes('$(not an icon)'), md);
      assert.ok(!renderableIconIds(md).includes('not an icon'), md);
    });

    it('escapes an icon with an unknown modifier in a name', () => {
      const md = hoverFor('$(x~foo) Deploy');
      assert.ok(!renderableIconIds(md).includes('x~foo'), md);
      assert.ok(unescapeMarkdown(md).includes('$(x~foo) Deploy'), md);
    });

    it('keeps a valid spinning icon in a name', () => {
      assert.ok(renderableIconIds(hoverFor('$(sync~spin) Deploy')).includes('sync~spin'));
    });

    it('keeps a valid icon and escapes junk next to it in a name', () => {
      const ids = renderableIconIds(hoverFor('$(rocket) $(x~foo) Deploy'));
      assert.ok(ids.includes('rocket'), ids.join());
      assert.ok(!ids.includes('x~foo'), ids.join());
    });

    for (const icon of ['$(rocket)', '$(x~foo)', '$(sync~spin)']) {
      it(`does not render ${icon} in a detail as an icon`, () => {
        const md = hoverFor('Build', `ship ${icon} now`);
        assert.ok(!md.includes(icon), md);
        assert.ok(!renderableIconIds(md).includes(icon.slice(2, -1)), md);
        assert.ok(unescapeMarkdown(md).includes(`ship ${icon} now`), md);
      });

      it(`does not render ${icon} in a folder name as an icon`, () => {
        const md = hoverFor('Build', undefined, `${icon} Zeta`);
        assert.ok(!md.includes(icon), md);
        assert.ok(!renderableIconIds(md).includes(icon.slice(2, -1)), md);
        assert.ok(unescapeMarkdown(md).includes(`${icon} Zeta`), md);
      });
    }

    it('entity-encodes the dollar sign of icon syntax in a detail', () => {
      const md = hoverFor('Build', '$(rocket)');
      assert.match(md, /&(?:#36|#x24|dollar);/i, md);
    });

    for (const link of ['https://evil.example', 'www.evil.example', 'a@b.example']) {
      it(`does not autolink ${link} in a detail`, () => {
        const md = hoverFor('Build', `see ${link} now`);
        assert.deepEqual(autolinkStarts(md), [], md);
        assert.ok(unescapeMarkdown(md).includes(`see ${link} now`), md);
      });

      it(`does not autolink ${link} in a folder name`, () => {
        const md = hoverFor('Build', undefined, link);
        assert.deepEqual(autolinkStarts(md), [], md);
        assert.ok(unescapeMarkdown(md).includes(link), md);
      });

      it(`does not autolink ${link} in a name`, () => {
        const md = hoverFor(`$(globe) ${link}`);
        assert.deepEqual(autolinkStarts(md), [], md);
        assert.ok(renderableIconIds(md).includes('globe'), md);
      });
    }
  });
});
