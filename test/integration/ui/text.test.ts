// text.ts is pure, but section A owns test/unit, so its tests live with the rest of the UI.
import * as assert from 'node:assert/strict';
import { COMMANDS } from '../../../src/constants';
import {
  buttonText,
  commandUri,
  escapeMarkdown,
  iconText,
  rowIconId,
  stripIcons,
  summaryText,
} from '../../../src/ui/text';
import { ALPHA, BETA, group, item, pinnedItem, view } from './builders';
import { MARKDOWN_SPECIALS, unescapedSpecials, unescapeMarkdown } from './helpers';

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
    it('puts the icon, a space and the name together', () => {
      assert.equal(buttonText(item('build', { name: 'Build', icon: { id: 'tools' } })), '$(tools) Build');
    });

    it('shows the spinning icon and the name while running', () => {
      assert.equal(buttonText(item('build', { name: 'Build', icon: { id: 'tools' }, running: true })), '$(tools~spin) Build');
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
      assert.ok(!escaped.includes('$('), escaped);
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

    for (const junk of ['$(not an icon)', '$(', '$(x](command:evil)', '$(UPPER_case)', '$()']) {
      it(`escapes the icon-like junk ${JSON.stringify(junk)} even when keeping icons`, () => {
        const escaped = escapeMarkdown(junk, true);
        assert.ok(!escaped.includes('$('), escaped);
        assert.ok(!escaped.includes(']('), escaped);
        assert.equal(unescapeMarkdown(escaped), junk);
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
    function decode(uri: string): { command: string; args: unknown } {
      const queryAt = uri.indexOf('?');
      assert.ok(queryAt > 0, `expected a query in ${uri}`);
      return {
        command: uri.slice(0, queryAt),
        args: JSON.parse(decodeURIComponent(uri.slice(queryAt + 1))),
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
});
