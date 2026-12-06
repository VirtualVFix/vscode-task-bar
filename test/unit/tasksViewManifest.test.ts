// What package.json contributes for the Tasks view in the side bar: the setting that turns it on, the activity bar
// container and its icon, the view, its welcome texts, and the title and row buttons with the `when` clauses that pick
// them for each kind of row.
import * as assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { COMMANDS, TASKS_VIEW_ID, VIEW_CONTAINER_ID } from '../../src/constants';
import { buildView } from '../../src/core/view';
import { taskId } from '../../src/model';
import { buildTreeNodes, taskNodes } from '../../src/ui/treeNodes';
import { readDoc, repoRoot } from './docText';
import { FOLDER_A, FOLDER_B, makeEntry, makeInput } from './helpers';

/** A contributed command. */
interface CommandContribution {
  command: string;
  title?: string;
  category?: string;
  icon?: unknown;
}

/** An entry of a `contributes.menus` list. */
interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}

/** A contributed setting. */
interface SettingSchema {
  type?: unknown;
  default?: unknown;
  markdownDescription?: unknown;
  description?: unknown;
}

/** A contributed view container. */
interface ContainerContribution {
  id: string;
  title?: string;
  icon?: string;
}

/** A contributed view. */
interface ViewContribution {
  id: string;
  name?: string;
  when?: string;
  icon?: string;
}

/** A contributed welcome text. */
interface WelcomeContribution {
  view: string;
  contents?: string;
  when?: string;
}

/** The parts of package.json these tests read. */
interface Manifest {
  contributes: {
    commands?: CommandContribution[];
    menus?: Record<string, MenuEntry[] | undefined>;
    configuration?: { properties?: Record<string, SettingSchema | undefined> };
    viewsContainers?: Record<string, ContainerContribution[] | undefined>;
    views?: Record<string, ViewContribution[] | undefined>;
    viewsWelcome?: WelcomeContribution[];
  };
}

/** package.json, read fresh for each caller. */
function manifest(): Manifest {
  return JSON.parse(readDoc('package.json')) as Manifest;
}

/** The setting that turns the Tasks view on. */
const VIEW_SETTING = 'taskBar.view.enabled';

/**
 * The context key the extension sets from the setting (`VIEW_ENABLED_CONTEXT_KEY` in `src/ui/viewEnabledContext.ts`).
 * Written out here because that module imports `vscode`, which unit tests can't load.
 */
const VIEW_ENABLED_CONTEXT_KEY = 'taskBar.viewEnabled';

/** The contextValue of a group row. */
const GROUP_CONTEXT = 'taskBar.group';

/** The inline buttons each kind of row gets, by contextValue. */
const EXPECTED_INLINE: Readonly<Record<string, readonly string[]>> = {
  'taskBar.task.unpinned': [COMMANDS.goToDefinition, COMMANDS.pinItem],
  'taskBar.task.pinned': [COMMANDS.goToDefinition, COMMANDS.unpinItem],
  'taskBar.task.commentPin': [COMMANDS.goToDefinition, COMMANDS.revealPinComment],
  [GROUP_CONTEXT]: [],
};

/** The codicon of each command the view shows as a button. */
const EXPECTED_ICONS: Readonly<Record<string, string>> = {
  [COMMANDS.goToDefinition]: '$(go-to-file)',
  [COMMANDS.pinItem]: '$(pin)',
  [COMMANDS.unpinItem]: '$(pinned)',
  [COMMANDS.revealPinComment]: '$(pinned)',
  [COMMANDS.refresh]: '$(refresh)',
};

/** Context keys for one `when` evaluation. A key that is missing is undefined. */
type WhenContext = Readonly<Record<string, string | undefined>>;

/** Strips one pair of single quotes from a `when` value. */
function unquote(value: string): string {
  return /^'.*'$/.test(value) ? value.slice(1, -1) : value;
}

/**
 * Evaluates one `when` clause: `key == value`, `key != value`, `key =~ /re/flags`, `!key` or `key`.
 * Anything else fails the test, so the menus keep to `when` clauses this check can read.
 */
function evalClause(clause: string, context: WhenContext): boolean {
  const comparison = /^([\w.]+)\s*(==|!=)\s*(\S+)$/.exec(clause);
  if (comparison) {
    const [, key = '', operator, raw = ''] = comparison;
    const equal = context[key] === unquote(raw);
    return operator === '==' ? equal : !equal;
  }
  const regex = /^([\w.]+)\s*=~\s*\/(.*)\/([a-z]*)$/.exec(clause);
  if (regex) {
    const [, key = '', source = '', flags = ''] = regex;
    const value = context[key];
    return value !== undefined && new RegExp(source, flags).test(value);
  }
  const negated = /^!\s*([\w.]+)$/.exec(clause);
  if (negated) {
    return !context[negated[1] ?? ''];
  }
  if (/^[\w.]+$/.test(clause)) {
    return Boolean(context[clause]);
  }
  return assert.fail(`unsupported when clause: ${JSON.stringify(clause)}`);
}

/** Evaluates a `when` expression made of `||` and `&&` over the clauses `evalClause` reads. No `when` is true. */
function whenMatches(when: string | undefined, context: WhenContext): boolean {
  if (when === undefined || when.trim() === '') {
    return true;
  }
  return when.split('||').some((part) => part.split('&&').every((clause) => evalClause(clause.trim(), context)));
}

/** Entries of one menu. */
function menu(name: string): MenuEntry[] {
  return manifest().contributes.menus?.[name] ?? [];
}

/** True for an inline group: `inline` or `inline@<n>`. */
function isInline(entry: MenuEntry): boolean {
  return /^inline(@\d+)?$/.test(entry.group ?? '');
}

/** The commands whose inline row buttons show on a row of `view` with `viewItem`, sorted. */
function inlineCommandsFor(viewItem: string, view: string = TASKS_VIEW_ID): string[] {
  return menu('view/item/context')
    .filter((entry) => isInline(entry) && whenMatches(entry.when, { view, viewItem }))
    .map((entry) => entry.command)
    .sort();
}

/** The commands of the context menu (right click, Shift+F10) of a row of `view` with `viewItem`, sorted. */
function contextMenuCommandsFor(viewItem: string, view: string = TASKS_VIEW_ID): string[] {
  return menu('view/item/context')
    .filter((entry) => !isInline(entry) && whenMatches(entry.when, { view, viewItem }))
    .map((entry) => entry.command)
    .sort();
}

/** The contributed command with `id`. Fails the test when there is none. */
function contributedCommand(id: string): CommandContribution {
  const found = (manifest().contributes.commands ?? []).find((c) => c.command === id);
  assert.ok(found, `package.json contributes no command ${id}`);
  return found;
}

/** The schema of the view setting. Fails the test when it is missing. */
function viewSetting(): SettingSchema {
  const schema = manifest().contributes.configuration?.properties?.[VIEW_SETTING];
  assert.ok(schema, `package.json contributes no setting ${VIEW_SETTING}`);
  return schema;
}

/** The welcome texts of the Tasks view. */
function welcomes(): WelcomeContribution[] {
  return (manifest().contributes.viewsWelcome ?? []).filter((w) => w.view === TASKS_VIEW_ID);
}

/** The contextValue of every row a view with every kind of task gives. */
function producedContextValues(): string[] {
  const A = FOLDER_A.key;
  const B = FOLDER_B.key;
  const view = buildView(
    makeInput({
      folders: [FOLDER_A, FOLDER_B],
      entries: [
        makeEntry(A, 'plain', 0),
        makeEntry(A, 'state pin', 1),
        makeEntry(A, 'comment pin', 2, { pinComment: { position: { line: 1, character: 4 } } }),
        makeEntry(B, 'both pins', 0, { pinComment: { position: { line: 1, character: 4 } } }),
      ],
      statePins: new Set([taskId(A, 'state pin'), taskId(B, 'both pins')]),
    }),
  );
  return [...new Set(taskNodes(buildTreeNodes(view)).map((node) => node.contextValue))].sort();
}

/** The activity bar icon as text. */
function activityBarSvg(): string {
  return readDoc('images/activitybar.svg');
}

describe('Tasks view manifest (package.json)', () => {
  describe('the taskBar.view.enabled setting', () => {
    it('contributes taskBar.view.enabled as a boolean', () => {
      assert.equal(viewSetting().type, 'boolean');
    });

    it('defaults taskBar.view.enabled to false, so the view is off until the user turns it on', () => {
      assert.equal(viewSetting().default, false);
    });

    it('describes taskBar.view.enabled with a markdownDescription', () => {
      const description = viewSetting().markdownDescription;
      assert.ok(typeof description === 'string' && description.trim() !== '', 'expected a non-empty markdownDescription');
    });
  });

  describe('the activity bar container', () => {
    /** The extension's activity bar containers. */
    function containers(): ContainerContribution[] {
      return manifest().contributes.viewsContainers?.activitybar ?? [];
    }

    it('contributes one activity bar container, taskBar, titled "Task Bar"', () => {
      assert.deepEqual(
        containers().map((c) => [c.id, c.title]),
        [[VIEW_CONTAINER_ID, 'Task Bar']],
      );
    });

    it('gives the container the icon images/activitybar.svg', () => {
      assert.equal(containers()[0]?.icon, 'images/activitybar.svg');
    });

    it('contributes no panel container', () => {
      assert.equal(manifest().contributes.viewsContainers?.panel, undefined);
    });
  });

  describe('the Tasks view', () => {
    /** Every view the extension contributes, by container. */
    function views(): Record<string, ViewContribution[] | undefined> {
      return manifest().contributes.views ?? {};
    }

    it('contributes views only to its own container', () => {
      assert.deepEqual(Object.keys(views()), [VIEW_CONTAINER_ID]);
    });

    it('puts exactly one view, taskBar.tasks named "Tasks", in the container', () => {
      assert.deepEqual(
        (views()[VIEW_CONTAINER_ID] ?? []).map((v) => [v.id, v.name]),
        [[TASKS_VIEW_ID, 'Tasks']],
      );
    });

    // Two keys on purpose: `config.<setting>` shows the view from startup on current builds, before the extension
    // activates. VS Code 1.81 doesn't show a view gated only by it when the setting turns on at run time, so the
    // extension mirrors the setting into its own context key.
    it('shows the view while taskBar.view.enabled is on, through the config key or the extension context key', () => {
      assert.equal(views()[VIEW_CONTAINER_ID]?.[0]?.when, `config.${VIEW_SETTING} || ${VIEW_ENABLED_CONTEXT_KEY}`);
    });

    it('gives the view the activity bar icon when it sets one', () => {
      const icon = views()[VIEW_CONTAINER_ID]?.[0]?.icon;
      assert.ok(icon === undefined || icon === 'images/activitybar.svg', `unexpected view icon ${String(icon)}`);
    });
  });

  describe('welcome texts', () => {
    it('has exactly one welcome text for the Tasks view', () => {
      assert.equal(welcomes().length, 1);
      assert.ok((welcomes()[0]?.contents ?? '').trim() !== '', 'the welcome text should not be empty');
    });

    // VS Code 1.81 doesn't follow `config.` keys at run time, so a welcome text must not switch on one.
    it('has no `config.` key in the `when` of a welcome text', () => {
      const keyed = (manifest().contributes.viewsWelcome ?? []).filter((w) => /\bconfig\./.test(w.when ?? ''));
      assert.deepEqual(keyed, []);
    });

    it('words the one welcome text for both scopes and offers Configure Tasks', () => {
      const contents = welcomes()[0]?.contents ?? '';
      assert.match(contents, /No tasks found/);
      assert.match(contents, /current/);
      assert.match(contents, /\[Configure Tasks\]\(command:workbench\.action\.tasks\.configureTaskRunner\)/);
    });

    it('has no welcome text keyed to workspace trust, since the extension is off in Restricted Mode', () => {
      const trust = (manifest().contributes.viewsWelcome ?? []).filter((w) => /isWorkspaceTrusted/.test(w.when ?? ''));
      assert.deepEqual(trust, []);
    });

    it('adds welcome texts to no other view', () => {
      const others = (manifest().contributes.viewsWelcome ?? []).filter((w) => w.view !== TASKS_VIEW_ID).map((w) => w.view);
      assert.deepEqual(others, []);
    });
  });

  describe('title button', () => {
    it('puts Refresh Tasks in the navigation group of the Tasks view title', () => {
      const entries = menu('view/title').filter((e) => e.command === COMMANDS.refresh);
      assert.equal(entries.length, 1, 'expected one view/title entry for taskBar.refresh');
      assert.match(entries[0]?.group ?? '', /^navigation(@\d+)?$/);
      assert.equal(entries[0]?.when, `view == ${TASKS_VIEW_ID}`);
    });

    it('adds no title button to another view', () => {
      const leaking = menu('view/title').filter((e) => whenMatches(e.when, { view: 'workbench.explorer.fileView' }));
      assert.deepEqual(leaking, []);
    });
  });

  describe('row buttons', () => {
    for (const [viewItem, expected] of Object.entries(EXPECTED_INLINE)) {
      it(`gives a ${viewItem} row exactly the inline buttons ${expected.length === 0 ? '(none)' : expected.join(', ')}`, () => {
        assert.deepEqual(inlineCommandsFor(viewItem), [...expected].sort());
      });
    }

    it('gives every row command one inline button and one context menu entry', () => {
      const rowCommands: readonly string[] = [COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem, COMMANDS.revealPinComment];
      for (const command of rowCommands) {
        const entries = menu('view/item/context').filter((e) => e.command === command);
        assert.equal(entries.filter(isInline).length, 1, `${command} should have one inline entry`);
        assert.equal(entries.filter((e) => !isInline(e)).length, 1, `${command} should have one context menu entry`);
      }
    });

    it('puts the context menu entries in a non-inline group of their own', () => {
      const groups = menu('view/item/context')
        .filter((e) => !isInline(e))
        .map((e) => e.group ?? '');
      assert.equal(groups.length, 4);
      for (const group of groups) {
        assert.match(group, /^\d+_\w+(@\d+)?$/, `unexpected group ${group}`);
      }
    });

    for (const [viewItem, expected] of Object.entries(EXPECTED_INLINE)) {
      it(`gives a ${viewItem} row the same commands in its context menu as inline, so the keyboard reaches them`, () => {
        assert.deepEqual(contextMenuCommandsFor(viewItem), [...expected].sort());
      });
    }

    it('adds no context menu entry to a row of another view', () => {
      for (const viewItem of Object.keys(EXPECTED_INLINE)) {
        assert.deepEqual(contextMenuCommandsFor(viewItem, 'workbench.explorer.fileView'), []);
      }
    });

    it('keys every row button to the Tasks view', () => {
      const unscoped = menu('view/item/context')
        .filter((e) => !(e.when ?? '').includes(`view == ${TASKS_VIEW_ID}`))
        .map((e) => e.command);
      assert.deepEqual(unscoped, []);
    });

    for (const viewItem of Object.keys(EXPECTED_INLINE)) {
      it(`adds no row button to a ${viewItem} row of another view`, () => {
        assert.deepEqual(inlineCommandsFor(viewItem, 'workbench.explorer.fileView'), []);
      });
    }

    it('knows every contextValue the rows of the view get', () => {
      const produced = producedContextValues();
      assert.deepEqual(produced, ['taskBar.task.commentPin', 'taskBar.task.pinned', 'taskBar.task.unpinned']);
      const unknown = produced.filter((value) => EXPECTED_INLINE[value] === undefined);
      assert.deepEqual(unknown, []);
    });

    it('gives every row the view makes a go-to-definition button and one pin button', () => {
      for (const value of producedContextValues()) {
        const commands = inlineCommandsFor(value);
        assert.ok(commands.includes(COMMANDS.goToDefinition), `${value} rows lack go to definition`);
        const pinButtons = commands.filter((c) => c !== COMMANDS.goToDefinition);
        assert.equal(pinButtons.length, 1, `${value} rows have the pin buttons ${JSON.stringify(pinButtons)}`);
      }
    });
  });

  describe('button icons', () => {
    for (const [command, icon] of Object.entries(EXPECTED_ICONS)) {
      it(`gives ${command} the icon ${icon}`, () => {
        assert.equal(contributedCommand(command).icon, icon);
      });
    }

    it('gives every command of a view button a codicon', () => {
      const used = [...menu('view/title'), ...menu('view/item/context').filter(isInline)].map((e) => e.command);
      const missing = [...new Set(used)].filter((id) => {
        const icon = contributedCommand(id).icon;
        return typeof icon !== 'string' || !/^\$\([a-z0-9-]+\)$/.test(icon);
      });
      assert.deepEqual(missing, []);
    });
  });

  describe('the taskBar.revealPinComment command', () => {
    it('contributes taskBar.revealPinComment titled "Open Pin Comment" in the Task Bar category', () => {
      const command = contributedCommand(COMMANDS.revealPinComment);
      assert.deepEqual([command.title, command.category], ['Open Pin Comment', 'Task Bar']);
    });

    it('hides taskBar.revealPinComment from the command palette', () => {
      const entries = menu('commandPalette').filter((e) => e.command === COMMANDS.revealPinComment);
      assert.deepEqual(
        entries.map((e) => e.when),
        ['false'],
      );
    });

    it('keeps the other row commands hidden from the command palette', () => {
      const hidden = menu('commandPalette')
        .filter((e) => e.when === 'false')
        .map((e) => e.command);
      const shown = [COMMANDS.runTask, COMMANDS.goToDefinition, COMMANDS.pinItem, COMMANDS.unpinItem].filter((id) => !hidden.includes(id));
      assert.deepEqual(shown, []);
    });

    it('contributes every command id the extension registers, and no other', () => {
      const contributed = (manifest().contributes.commands ?? []).map((c) => c.command).sort();
      assert.deepEqual(contributed, Object.values(COMMANDS).sort());
    });
  });

  describe('the activity bar icon (images/activitybar.svg)', () => {
    it('exists', () => {
      assert.ok(existsSync(path.join(repoRoot(), 'images', 'activitybar.svg')), 'images/activitybar.svg is missing');
    });

    it('is an SVG with a 24 by 24 viewBox', () => {
      const svg = activityBarSvg();
      assert.match(svg, /^\s*(<\?xml[^>]*>\s*)?<svg\b/);
      assert.match(svg, /<svg\b[^>]*\bviewBox="0 0 24 24"/);
    });

    it('draws in currentColor, so VS Code can tint it', () => {
      assert.match(activityBarSvg(), /currentColor/);
    });

    it('uses no color but currentColor', () => {
      const svg = activityBarSvg();
      const paints = [...svg.matchAll(/\b(fill|stroke|stop-color|color)\s*[=:]\s*"?([^";\s>]+)/g)].map((m) => m[2] ?? '');
      const others = paints.filter((value) => value !== 'none' && value !== 'currentColor');
      assert.deepEqual(others, []);
      assert.deepEqual(svg.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/gi) ?? [], []);
    });

    it('has no script and no embedded image', () => {
      assert.doesNotMatch(activityBarSvg(), /<script\b|<image\b|<foreignObject\b/i);
    });
  });
});
