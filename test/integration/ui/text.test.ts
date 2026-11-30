// text.ts is pure, but section A owns test/unit, so its tests live with the rest of the UI.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import {
  buttonText,
  commandUri,
  displayName,
  escapeMarkdown,
  iconText,
  pinAction,
  rowIconId,
  stripIcons,
  summaryText,
} from '../../../src/ui/text';
import { ALPHA, BETA, group, item, pinnedItem, view } from './builders';
import { autolinkStarts, EMAIL_LIKE, MARKDOWN_SPECIALS, renderableIconIds, unescapedSpecials, unescapeMarkdown } from './helpers';

describe('ui text', () => {
  describe('iconText', () => {
    it('shows the icon of a task that is not running', () => {
      assert.equal(iconText(item('build', { icon: { id: 'beaker' } })), '$(beaker)');
    });

    it('spins the icon of a running task', () => {
      assert.equal(iconText(item('build', { icon: { id: 'beaker' }, running: true })), '$(beaker~spin)');
    });

    it('shows a sync spinner for a running task without an icon', () => {
      assert.equal(iconText(item('build', { running: true })), '$(sync~spin)');
    });

    it('is empty for a task without an icon that is not running', () => {
      assert.equal(iconText(item('build')), '');
    });

    it('ignores the icon color', () => {
      assert.equal(iconText(item('build', { icon: { id: 'beaker', color: 'terminal.ansiRed' } })), '$(beaker)');
    });
  });

  describe('buttonText', () => {
    it('falls back to the task label when the name is blank, so the button never goes empty', () => {
      assert.equal(buttonText(item('build', { name: '   ' })), 'build');
      assert.equal(buttonText(item('build', { name: '', icon: { id: 'tools' } })), '$(tools) build');
    });

    it('puts the icon, a space and the name together', () => {
      assert.equal(buttonText(item('build', { name: 'Build', icon: { id: 'tools' } })), '$(tools) Build');
    });

    it('shows the spinning icon and the name while running', () => {
      assert.equal(buttonText(item('build', { name: 'Build', icon: { id: 'tools' }, running: true })), '$(tools~spin) Build');
    });

    it('shows a spinning icon once while running, when the icon id already ends with ~spin', () => {
      assert.equal(buttonText(item('build', { name: 'Build', icon: { id: 'tools~spin' }, running: true })), '$(tools~spin) Build');
    });

    it('shows the sync spinner and the name while running without an icon', () => {
      assert.equal(buttonText(item('build', { name: 'Build', running: true })), '$(sync~spin) Build');
    });

    it('shows only the name without an icon when not running', () => {
      assert.equal(buttonText(item('build', { name: 'Build' })), 'Build');
    });

    it('keeps icon syntax that is part of the name', () => {
      assert.equal(buttonText(item('deploy', { name: '$(rocket) Deploy' })), '$(rocket) Deploy');
    });
  });

  describe('rowIconId', () => {
    it('is the icon id of a task that is not running', () => {
      assert.equal(rowIconId(item('build', { icon: { id: 'beaker' } })), 'beaker');
    });

    it('adds ~spin to the icon id while running', () => {
      assert.equal(rowIconId(item('build', { icon: { id: 'beaker' }, running: true })), 'beaker~spin');
    });

    it('is sync~spin for a running task without an icon', () => {
      assert.equal(rowIconId(item('build', { running: true })), 'sync~spin');
    });

    it('is undefined for a task without an icon that is not running', () => {
      assert.equal(rowIconId(item('build')), undefined);
    });

    it('does not add a second ~spin to a running task whose icon already spins, as from "icon": { "id": "sync~spin" }', () => {
      assert.equal(rowIconId(item('build', { icon: { id: 'sync~spin' }, running: true })), 'sync~spin');
    });

    it('does not add a second ~spin to a running task tagged // @tasks.icon=tools~spin', () => {
      assert.equal(rowIconId(item('build', { icon: { id: 'tools~spin' }, running: true })), 'tools~spin');
    });

    it('keeps the ~spin of an icon that spins while the task is idle', () => {
      assert.equal(rowIconId(item('build', { icon: { id: 'tools~spin' } })), 'tools~spin');
    });
  });

  describe('displayName', () => {
    it('returns the name', () => {
      assert.equal(displayName(item('build', { name: 'Build' })), 'Build');
    });

    it('trims the name', () => {
      assert.equal(displayName(item('build', { name: '  Build  ' })), 'Build');
    });

    it('returns the entry label for an empty name', () => {
      assert.equal(displayName(item('build', { name: '' })), 'build');
    });

    it('returns the entry label for a name of only spaces', () => {
      assert.equal(displayName(item('build', { name: '   ' })), 'build');
    });

    it('returns the entry label for a name of only tabs and newlines', () => {
      assert.equal(displayName(item('build', { name: '\t\n ' })), 'build');
    });

    it('keeps icon syntax in the name', () => {
      assert.equal(displayName(item('deploy', { name: '$(rocket) Deploy' })), '$(rocket) Deploy');
    });

    it('keeps unicode in the name and the label', () => {
      assert.equal(displayName(item('сборка', { name: ' 🚀 Сборка ' })), '🚀 Сборка');
      assert.equal(displayName(item('сборка 🚀', { name: '' })), 'сборка 🚀');
    });

    it('returns the label as is, even when it has spaces around it', () => {
      assert.equal(displayName(item(' spaced ', { name: '' })), ' spaced ');
    });
  });

  describe('stripIcons', () => {
    it('removes a leading icon', () => {
      assert.equal(stripIcons('$(rocket) Deploy').trim(), 'Deploy');
    });

    it('removes spinning icons and icons in the middle', () => {
      const stripped = stripIcons('$(sync~spin) Run $(beaker) tests');
      assert.ok(!stripped.includes('$('), stripped);
      assert.match(stripped, /Run\s+tests/);
    });

    it('leaves text without icons alone', () => {
      assert.equal(stripIcons('Build (debug) [fast]'), 'Build (debug) [fast]');
    });

    it('returns an empty string for an empty string', () => {
      assert.equal(stripIcons(''), '');
    });
  });

  describe('escapeMarkdown', () => {
    for (const special of MARKDOWN_SPECIALS) {
      it(`escapes ${JSON.stringify(special)} so it renders literally`, () => {
        const text = `a${special}b`;
        const escaped = escapeMarkdown(text);
        assert.deepEqual(unescapedSpecials(escaped), [], escaped);
        assert.equal(unescapeMarkdown(escaped), text);
      });
    }

    it('turns a fake command link into plain text', () => {
      const text = '[x](command:evil)';
      const escaped = escapeMarkdown(text);
      assert.ok(!escaped.includes(']('), escaped);
      assert.deepEqual(unescapedSpecials(escaped), [], escaped);
      assert.equal(unescapeMarkdown(escaped), text);
    });

    it('escapes an HTML tag', () => {
      const escaped = escapeMarkdown('<img src=x onerror=alert(1)>');
      assert.ok(!escaped.includes('<img'), escaped);
      assert.equal(unescapeMarkdown(escaped), '<img src=x onerror=alert(1)>');
    });

    it('keeps a literal entity like &lt; as text', () => {
      assert.equal(unescapeMarkdown(escapeMarkdown('a &lt; b &amp; c')), 'a &lt; b &amp; c');
    });

    it('does not let a backslash in the text cancel the next escape', () => {
      const escaped = escapeMarkdown('a\\*b*');
      assert.deepEqual(unescapedSpecials(escaped), [], escaped);
      assert.equal(unescapeMarkdown(escaped), 'a\\*b*');
    });

    it('escapes every special character in one string', () => {
      const text = '*_[]()`#<>|\\ all at once';
      const escaped = escapeMarkdown(text);
      assert.deepEqual(unescapedSpecials(escaped), [], escaped);
      assert.equal(unescapeMarkdown(escaped), text);
    });

    it('collapses newlines so the text stays on one line', () => {
      const escaped = escapeMarkdown('first\n# Heading\r\nthird');
      assert.ok(!/[\r\n]/.test(escaped), JSON.stringify(escaped));
      assert.match(unescapeMarkdown(escaped), /first\s+# Heading\s+third/);
    });

    it('leaves plain text unchanged', () => {
      assert.equal(escapeMarkdown('build 42'), 'build 42');
    });

    it('leaves unicode text unchanged', () => {
      assert.equal(escapeMarkdown('Сборка 🚀 ünïcode 构建'), 'Сборка 🚀 ünïcode 构建');
    });

    it('returns an empty string for an empty string', () => {
      assert.equal(escapeMarkdown(''), '');
    });

    it('escapes icon syntax unless asked to keep icons', () => {
      const escaped = escapeMarkdown('$(rocket) Deploy');
      assert.deepEqual(renderableIconIds(escaped), [], escaped);
      assert.equal(unescapeMarkdown(escaped), '$(rocket) Deploy');
    });

    it('keeps a valid icon when keeping icons', () => {
      assert.ok(escapeMarkdown('$(rocket) Deploy', true).includes('$(rocket)'));
    });

    it('keeps a valid spinning icon when keeping icons', () => {
      assert.ok(escapeMarkdown('$(sync~spin) Deploy', true).includes('$(sync~spin)'));
    });

    it('keeps several icons with dashes and digits when keeping icons', () => {
      const escaped = escapeMarkdown('$(debug-alt) a $(github2) b', true);
      assert.ok(escaped.includes('$(debug-alt)'), escaped);
      assert.ok(escaped.includes('$(github2)'), escaped);
    });

    for (const junk of ['$(not an icon)', '$(', '$(x](command:evil)', '$(UPPER_case)', '$()', '$(x~foo)', '$(sync~spin~spin)']) {
      it(`escapes the icon-like junk ${JSON.stringify(junk)} even when keeping icons`, () => {
        const escaped = escapeMarkdown(junk, true);
        assert.deepEqual(renderableIconIds(escaped), [], escaped);
        assert.ok(!escaped.includes(']('), escaped);
        assert.equal(unescapeMarkdown(escaped), junk);
      });
    }

    it('keeps only the valid icon when junk follows it', () => {
      const escaped = escapeMarkdown('$(rocket) $(x~foo)', true);
      assert.deepEqual(renderableIconIds(escaped), ['rocket'], escaped);
      assert.equal(unescapeMarkdown(escaped), '$(rocket) $(x~foo)');
    });

    it('escapes a lone dollar sign so it cannot start an icon', () => {
      const escaped = escapeMarkdown('costs $5 (approx)');
      assert.deepEqual(renderableIconIds(escaped), [], escaped);
      assert.equal(unescapeMarkdown(escaped), 'costs $5 (approx)');
    });

    for (const text of ['https://evil.example', 'www.evil.example', EMAIL_LIKE, 'see HTTP://EVIL.example/x?y=1']) {
      it(`keeps ${JSON.stringify(text)} from autolinking`, () => {
        const escaped = escapeMarkdown(text);
        assert.deepEqual(autolinkStarts(escaped), [], escaped);
        assert.equal(unescapeMarkdown(escaped), text);
      });

      it(`keeps ${JSON.stringify(text)} from autolinking when keeping icons`, () => {
        const escaped = escapeMarkdown(`$(globe) ${text}`, true);
        assert.deepEqual(autolinkStarts(escaped), [], escaped);
        assert.equal(unescapeMarkdown(escaped), `$(globe) ${text}`);
      });
    }

    it('escapes the text around a kept icon', () => {
      const escaped = escapeMarkdown('$(rocket) *bold* [x](command:evil)', true);
      const withoutIcon = escaped.replace('$(rocket)', '');
      assert.deepEqual(unescapedSpecials(withoutIcon), [], escaped);
      assert.ok(!escaped.includes(']('), escaped);
    });
  });

  describe('commandUri', () => {
    /** Decodes like VS Code's command opener: `Uri.parse` decodes the query once, then `decodeURIComponent` again. */
    function decode(uri: string): { command: string; args: unknown } {
      const parsed = vscode.Uri.parse(uri);
      assert.equal(parsed.scheme, 'command', uri);
      assert.ok(parsed.query !== '', `expected a query in ${uri}`);
      return {
        command: `command:${parsed.path}`,
        args: JSON.parse(decodeURIComponent(parsed.query)),
      };
    }

    it('builds a command: URI whose query decodes to the arguments', () => {
      const id = 'file:///work/alpha|build';
      assert.deepEqual(decode(commandUri(COMMANDS.runTask, [id])), { command: `command:${COMMANDS.runTask}`, args: [id] });
    });

    it('encodes parentheses so the Markdown link does not end early', () => {
      const id = 'file:///work/my%20proj%20(2)|test (unit)';
      const uri = commandUri(COMMANDS.runTask, [id]);
      assert.ok(!/[()]/.test(uri), uri);
      assert.deepEqual(decode(uri).args, [id]);
    });

    it('encodes spaces, brackets, quotes and pipes', () => {
      const id = 'file:///work/a b|say "hi" [x] | y';
      const uri = commandUri(COMMANDS.pinItem, [id]);
      assert.ok(!/[\s[\]"|]/.test(uri), uri);
      assert.deepEqual(decode(uri).args, [id]);
    });

    it('round-trips unicode arguments', () => {
      const id = 'file:///work/проект|сборка 🚀';
      assert.deepEqual(decode(commandUri(COMMANDS.goToDefinition, [id])).args, [id]);
    });

    for (const id of ['file:///Users/me/my%20project|build', 'file:///c%3A/work|build', 'file:///work/100%25|a%b']) {
      it(`round-trips the percent-encoded id ${JSON.stringify(id)} exactly`, () => {
        assert.deepEqual(decode(commandUri(COMMANDS.runTask, [id])).args, [id]);
      });
    }

    it('round-trips several arguments of different types', () => {
      assert.deepEqual(decode(commandUri(COMMANDS.runTask, ['a', 2, true])).args, ['a', 2, true]);
    });
  });

  describe('summaryText', () => {
    it('counts the tasks of every group', () => {
      const v = view({
        groups: [group(ALPHA, [pinnedItem('a')], [item('b')]), group(BETA, [], [item('c', { folder: BETA })])],
      });
      assert.match(summaryText(v), /\b3\b/);
    });

    it('counts the running tasks', () => {
      const v = view({
        groups: [group(ALPHA, [], [item('a', { running: true }), item('b'), item('c'), item('d')])],
      });
      const text = summaryText(v);
      assert.match(text, /\b4\b/);
      assert.match(text, /\b1\b/);
    });

    it('says there are no tasks for an empty view', () => {
      assert.match(summaryText(view()), /no tasks/i);
    });
  });

  describe('pinAction', () => {
    it('pins an unpinned task', () => {
      assert.equal(pinAction(item('build')), 'pin');
    });

    it('unpins a task pinned from the UI', () => {
      assert.equal(pinAction(pinnedItem('build')), 'unpin');
    });

    it('reveals the comment of a task pinned by a comment', () => {
      assert.equal(pinAction(pinnedItem('build', { pinSource: 'comment' })), 'revealPinComment');
    });

    it('pins a task that is not pinned even if its pin source says comment', () => {
      const stale = { ...pinnedItem('build', { pinSource: 'comment' }), pinned: false };
      assert.equal(pinAction(stale), 'pin');
    });

    it('pins a task that is not pinned even if its pin source says state', () => {
      const stale = { ...pinnedItem('build'), pinned: false };
      assert.equal(pinAction(stale), 'pin');
    });
  });
});
