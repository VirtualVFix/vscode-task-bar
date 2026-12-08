import * as assert from 'node:assert/strict';
import { buildView, unpinCandidates } from '../../src/core/view';
import { DEFAULT_SETTINGS, emptyView, WORKSPACE_FOLDER_KEY, type FolderInfo, type Settings, type SortMode, type ViewInput, type TaskEntry, type TaskGroup, type TaskItem, type TaskView } from '../../src/model';
import { defined, FOLDER_A, FOLDER_B, labels, makeEntries, makeEntry, makeInput, names, WORKSPACE, type EntryExtra, type InputOverrides } from './helpers';

const A = FOLDER_A.key;
const B = FOLDER_B.key;
const PIN = { position: { line: 0, character: 0 } };

/** The only group of the view, failing when there isn't exactly one. */
function onlyGroup(view: TaskView): TaskGroup {
  assert.equal(view.groups.length, 1, 'exactly one group');
  const group = view.groups[0];
  assert.ok(group);
  return group;
}

/** The item of `label` among the groups of the view, failing when there is none. */
function itemOf(view: TaskView, label: string): TaskItem {
  for (const group of view.groups) {
    const item = [...group.pinned, ...group.unpinned].find((i) => i.entry.label === label);
    if (item) {
      return item;
    }
  }
  throw new Error(`no item with label ${JSON.stringify(label)}`);
}

/** Builds the view of a single entry in FOLDER_A and returns its item. */
function singleItem(extra: EntryExtra, overrides: InputOverrides = {}): TaskItem {
  const entry = makeEntry(A, 'task', 0, extra);
  return itemOf(buildView(makeInput({ entries: [entry], ...overrides })), 'task');
}

/** A comment-pinned copy of `entry`. */
function pinned(entry: TaskEntry, name?: string): TaskEntry {
  return { ...entry, pinComment: name === undefined ? PIN : { ...PIN, name } };
}

/** Labels of the unpinned items of the only group for `listSort`. */
function unpinnedOrder(entries: TaskEntry[], listSort: SortMode, overrides: InputOverrides = {}): string[] {
  const view = buildView(makeInput({ entries, ...overrides, settings: { ...overrides.settings, listSort } }));
  return labels(onlyGroup(view).unpinned);
}

/** Labels of the pinned items of the only group for `pinnedSort`. Every entry gets pinned. */
function pinnedOrder(entries: TaskEntry[], pinnedSort: SortMode, overrides: InputOverrides = {}): string[] {
  const view = buildView(makeInput({ entries: entries.map((e) => pinned(e, e.pinComment?.name)), ...overrides, settings: { ...overrides.settings, pinnedSort } }));
  return labels(onlyGroup(view).pinned);
}

describe('buildView', () => {
  describe('basics', () => {
    it('returns no groups, no buttons and no headers for no entries', () => {
      const view = buildView(makeInput());
      assert.deepEqual(view.groups, []);
      assert.deepEqual(view.buttons, []);
      assert.equal(view.showGroupHeaders, false);
    });

    it('returns the input settings object as view settings', () => {
      const input = makeInput({ entries: makeEntries(A, ['a']) });
      assert.equal(buildView(input).settings, input.settings);
    });

    it('has no warnings for a valid input', () => {
      const view = buildView(makeInput({ entries: makeEntries(A, ['a', 'b']) }));
      assert.deepEqual(view.warnings, []);
    });

    it('does not throw on a malformed entry', () => {
      const broken = { ...makeEntry(A, 'a', 0), statusBar: null } as unknown as TaskEntry;
      assert.doesNotThrow(() => buildView(makeInput({ entries: [broken], statePins: new Set([broken.id]) })));
    });

    for (const [name, value] of [
      ['undefined', undefined],
      ['null', null],
    ] as const) {
      it(`returns an empty view with default settings and one warning for ${name} input`, () => {
        let view: ReturnType<typeof buildView> | undefined;
        assert.doesNotThrow(() => {
          view = buildView(value as unknown as ViewInput);
        });
        assert.ok(view);
        assert.deepEqual(view.groups, []);
        assert.deepEqual(view.buttons, []);
        assert.equal(view.showGroupHeaders, false);
        assert.deepEqual(view.settings, DEFAULT_SETTINGS);
        assert.equal(view.warnings.length, 1);
      });
    }

    it('links each item to its entry', () => {
      const entry = makeEntry(A, 'a', 0);
      assert.equal(itemOf(buildView(makeInput({ entries: [entry] })), 'a').entry.id, entry.id);
    });
  });

  describe('visibility', () => {
    it('drops hidden entries from the list', () => {
      const entries = [makeEntry(A, 'a', 0), makeEntry(A, 'secret', 1, { hidden: true })];
      const group = onlyGroup(buildView(makeInput({ entries })));
      assert.deepEqual(labels([...group.pinned, ...group.unpinned]), ['a']);
    });

    it('shows a hidden task neither in the list nor as a button when it is pinned', () => {
      const secret = pinned(makeEntry(A, 'secret', 0, { hidden: true }));
      const other = makeEntry(A, 'other', 1, { hidden: true });
      const view = buildView(makeInput({ entries: [secret, other], statePins: new Set([other.id]) }));
      assert.deepEqual(view.groups, []);
      assert.deepEqual(view.buttons, []);
    });

    it('ignores entries whose folder is not in folders', () => {
      const entries = [makeEntry(A, 'a', 0), pinned(makeEntry('file:///gone', 'ghost', 0))];
      const view = buildView(makeInput({ entries }));
      assert.deepEqual(labels(onlyGroup(view).unpinned), ['a']);
      assert.deepEqual(view.buttons, []);
    });

    it('ignores state pins without a matching entry', () => {
      const view = buildView(makeInput({ entries: makeEntries(A, ['a']), statePins: new Set([`${A}|missing`]) }));
      assert.deepEqual(onlyGroup(view).pinned, []);
      assert.deepEqual(view.buttons, []);
    });
  });

  describe('pinning', () => {
    it('pins a task with a pin comment, with pinSource comment', () => {
      const item = singleItem({ pinComment: PIN });
      assert.equal(item.pinned, true);
      assert.equal(item.pinSource, 'comment');
    });

    it('pins a task whose id is in statePins, with pinSource state', () => {
      const entry = makeEntry(A, 'task', 0);
      const item = itemOf(buildView(makeInput({ entries: [entry], statePins: new Set([entry.id]) })), 'task');
      assert.equal(item.pinned, true);
      assert.equal(item.pinSource, 'state');
    });

    it('uses pinSource comment when a task is pinned both ways', () => {
      const entry = pinned(makeEntry(A, 'task', 0));
      const item = itemOf(buildView(makeInput({ entries: [entry], statePins: new Set([entry.id]) })), 'task');
      assert.equal(item.pinned, true);
      assert.equal(item.pinSource, 'comment');
    });

    it('leaves pinSource unset on an unpinned task', () => {
      const item = singleItem({});
      assert.equal(item.pinned, false);
      assert.equal(item.pinSource, undefined);
    });

    it('puts pinned tasks in pinned and the rest in unpinned', () => {
      const [a, b, c] = makeEntries(A, ['a', 'b', 'c']);
      assert.ok(a && b && c);
      const view = buildView(makeInput({ entries: [a, pinned(b), c], statePins: new Set([c.id]) }));
      const group = onlyGroup(view);
      assert.deepEqual(labels(group.pinned), ['b', 'c']);
      assert.deepEqual(labels(group.unpinned), ['a']);
    });

    it('matches state pins by id, so the same label in another folder stays unpinned', () => {
      const a = makeEntry(A, 'build', 0);
      const b = makeEntry(B, 'build', 0);
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries: [a, b], statePins: new Set([a.id]) }));
      assert.deepEqual(labels(view.groups[0]?.pinned ?? []), ['build']);
      assert.deepEqual(view.groups[1]?.pinned, []);
    });
  });

  describe('name', () => {
    it('uses the label when nothing else is set', () => {
      assert.equal(singleItem({}).name, 'task');
    });

    it('uses options.statusbar.label over the label', () => {
      assert.equal(singleItem({ statusBar: { label: '$(beaker) lint' } }).name, '$(beaker) lint');
    });

    it('uses the pin name over options.statusbar.label', () => {
      assert.equal(singleItem({ statusBar: { label: 'bar label' }, pinComment: { ...PIN, name: 'pin name' } }).name, 'pin name');
    });

    it('falls back to options.statusbar.label for a pin comment without a name', () => {
      assert.equal(singleItem({ statusBar: { label: 'bar label' }, pinComment: PIN }).name, 'bar label');
    });

    it('uses running.label while the task runs, over the pin name', () => {
      const entry = makeEntry(A, 'task', 0, { statusBar: { label: 'bar', running: { label: 'watching' } }, pinComment: { ...PIN, name: 'pin' } });
      const item = itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task');
      assert.equal(item.name, 'watching');
    });

    it('ignores running.label while the task is not running', () => {
      assert.equal(singleItem({ statusBar: { running: { label: 'watching' } } }).name, 'task');
    });

    it('keeps the usual name while running when running.label is unset', () => {
      const entry = makeEntry(A, 'task', 0, { statusBar: { running: { color: '#00FF00' } }, pinComment: { ...PIN, name: 'pin' } });
      const item = itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task');
      assert.equal(item.name, 'pin');
    });
  });

  describe('running', () => {
    it('marks a task whose id is in running as running', () => {
      const entry = makeEntry(A, 'task', 0);
      assert.equal(itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task').running, true);
    });

    it('marks other tasks as not running', () => {
      assert.equal(singleItem({}, { running: new Set([`${A}|other`]) }).running, false);
    });
  });

  describe('icon and detail', () => {
    it('uses the task icon when options.statusbar.icon is unset', () => {
      assert.deepEqual(defined(singleItem({ icon: { id: 'tools', color: 'charts.green' } }).icon), { id: 'tools', color: 'charts.green' });
    });

    it('uses options.statusbar.icon over the task icon', () => {
      assert.deepEqual(defined(singleItem({ icon: { id: 'tools' }, statusBar: { icon: { id: 'beaker' } } }).icon), { id: 'beaker' });
    });

    it('has no icon when neither is set', () => {
      assert.equal(singleItem({}).icon, undefined);
    });

    it('uses running.icon while the task runs', () => {
      const entry = makeEntry(A, 'task', 0, { icon: { id: 'tools' }, statusBar: { icon: { id: 'beaker' }, running: { icon: { id: 'eye' } } } });
      const item = itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task');
      assert.deepEqual(defined(item.icon), { id: 'eye' });
    });

    it('ignores running.icon while the task is not running', () => {
      assert.deepEqual(defined(singleItem({ statusBar: { icon: { id: 'beaker' }, running: { icon: { id: 'eye' } } } }).icon), { id: 'beaker' });
    });

    it('keeps the usual icon while running when running.icon is unset', () => {
      const entry = makeEntry(A, 'task', 0, { icon: { id: 'tools' }, statusBar: { running: { label: 'x' } } });
      const item = itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task');
      assert.deepEqual(defined(item.icon), { id: 'tools' });
    });

    it('uses options.statusbar.detail over the task detail', () => {
      assert.equal(singleItem({ detail: 'task detail', statusBar: { detail: 'bar detail' } }).detail, 'bar detail');
    });

    it('uses the task detail when options.statusbar.detail is unset', () => {
      assert.equal(singleItem({ detail: 'task detail' }).detail, 'task detail');
    });

    it('has no detail when neither is set', () => {
      assert.equal(singleItem({}).detail, undefined);
    });
  });

  describe('comment icon and detail', () => {
    const COMMENT_ICON = { id: 'rocket' };

    /** The item of a single entry while it runs. */
    function runningItem(extra: EntryExtra, overrides: InputOverrides = {}): TaskItem {
      const entry = makeEntry(A, 'task', 0, extra);
      return itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]), ...overrides })), 'task');
    }

    it('uses the comment icon over options.statusbar.icon and the task icon', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools' }, statusBar: { icon: { id: 'beaker' } } });
      assert.equal(item.icon?.id, 'rocket');
    });

    it('uses the comment icon over the task icon', () => {
      assert.equal(singleItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools' } }).icon?.id, 'rocket');
    });

    it('uses the comment icon when no other icon is set', () => {
      assert.deepEqual(defined(singleItem({ commentIcon: COMMENT_ICON }).icon), { id: 'rocket' });
    });

    it('keeps a ~spin comment icon id as it is', () => {
      assert.equal(singleItem({ commentIcon: { id: 'sync~spin' } }).icon?.id, 'sync~spin');
    });

    it('uses running.icon over the comment icon while the task runs, with its own color', () => {
      const item = runningItem({
        commentIcon: COMMENT_ICON,
        icon: { id: 'tools', color: 'task.icon' },
        statusBar: { icon: { id: 'beaker', color: 'bar.icon' }, running: { icon: { id: 'eye', color: 'running.icon' } } },
      });
      assert.deepEqual(defined(item.icon), { id: 'eye', color: 'running.icon' });
    });

    it('colors a running task with the running icon color over the comment icon', () => {
      const item = runningItem(
        { commentIcon: COMMENT_ICON, statusBar: { icon: { id: 'beaker', color: 'bar.icon' }, running: { icon: { id: 'eye', color: 'running.icon' } } } },
        { settings: { defaultColor: '#DEFA17' } },
      );
      assert.equal(item.color, 'running.icon');
    });

    it('ignores running.icon while the task is not running and uses the comment icon', () => {
      assert.equal(singleItem({ commentIcon: COMMENT_ICON, statusBar: { running: { icon: { id: 'eye' } } } }).icon?.id, 'rocket');
    });

    it('keeps the comment icon while running when running.icon is unset', () => {
      const item = runningItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools', color: 'task.icon' }, statusBar: { running: { label: 'x' } } });
      assert.deepEqual(defined(item.icon), { id: 'rocket', color: 'task.icon' });
    });

    it('gives the comment icon the color of options.statusbar.icon', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, statusBar: { icon: { id: 'beaker', color: 'bar.icon' } } });
      assert.deepEqual(defined(item.icon), { id: 'rocket', color: 'bar.icon' });
    });

    it('gives the comment icon the color of the task icon when options.statusbar.icon is unset', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools', color: 'task.icon' } });
      assert.deepEqual(defined(item.icon), { id: 'rocket', color: 'task.icon' });
    });

    it('prefers the color of options.statusbar.icon over the task icon color for the comment icon', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools', color: 'task.icon' }, statusBar: { icon: { id: 'beaker', color: 'bar.icon' } } });
      assert.deepEqual(defined(item.icon), { id: 'rocket', color: 'bar.icon' });
    });

    it('gives the comment icon no color when the options.statusbar.icon it replaces has none, even if the task icon has one', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools', color: 'task.icon' }, statusBar: { icon: { id: 'beaker' } } });
      assert.deepEqual(defined(item.icon), { id: 'rocket' });
    });

    it('gives the comment icon no color when neither replaced icon has one', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, icon: { id: 'tools' }, statusBar: { icon: { id: 'beaker' } } });
      assert.deepEqual(defined(item.icon), { id: 'rocket' });
    });

    it('gives the same item color with and without the comment icon', () => {
      const cases: [string, EntryExtra, Partial<Settings>][] = [
        ['statusbar icon color', { icon: { id: 'tools', color: 'task.icon' }, statusBar: { icon: { id: 'beaker', color: 'bar.icon' } } }, { defaultColor: '#DEFA17' }],
        ['task icon color', { icon: { id: 'tools', color: 'task.icon' } }, { defaultColor: '#DEFA17' }],
        ['statusbar icon without a color over a colored task icon', { icon: { id: 'tools', color: 'task.icon' }, statusBar: { icon: { id: 'beaker' } } }, { defaultColor: '#DEFA17' }],
        ['statusbar color', { icon: { id: 'tools', color: 'task.icon' }, statusBar: { color: '#FF0000' } }, { defaultColor: '#DEFA17' }],
        ['default color only', {}, { defaultColor: '#DEFA17' }],
        ['no color at all', {}, { defaultColor: '' }],
      ];
      for (const [what, extra, settings] of cases) {
        const without = singleItem(extra, { settings });
        const withTag = singleItem({ ...extra, commentIcon: COMMENT_ICON }, { settings });
        assert.equal(withTag.color, without.color, what);
      }
    });

    it('gives the same item color with and without the comment icon while running', () => {
      const extra: EntryExtra = { icon: { id: 'tools', color: 'task.icon' }, statusBar: { running: { label: 'x' } } };
      const settings = { defaultColor: '#DEFA17' };
      assert.equal(runningItem({ ...extra, commentIcon: COMMENT_ICON }, { settings }).color, runningItem(extra, { settings }).color);
    });

    it('uses the comment detail over options.statusbar.detail and the task detail', () => {
      assert.equal(singleItem({ commentDetail: 'comment detail', detail: 'task detail', statusBar: { detail: 'bar detail' } }).detail, 'comment detail');
    });

    it('uses the comment detail over the task detail', () => {
      assert.equal(singleItem({ commentDetail: 'comment detail', detail: 'task detail' }).detail, 'comment detail');
    });

    it('uses the comment detail when no other detail is set', () => {
      assert.equal(singleItem({ commentDetail: 'comment detail' }).detail, 'comment detail');
    });

    it('keeps the comment detail while the task runs', () => {
      assert.equal(runningItem({ commentDetail: 'comment detail', statusBar: { detail: 'bar detail' } }).detail, 'comment detail');
    });

    it('leaves the name to options.statusbar.label when the task has a comment icon and detail', () => {
      assert.equal(singleItem({ commentIcon: COMMENT_ICON, commentDetail: 'comment detail', statusBar: { label: 'bar label' } }).name, 'bar label');
    });

    it('leaves the name to the pin name when the task has a comment icon and detail', () => {
      const item = singleItem({ commentIcon: COMMENT_ICON, commentDetail: 'comment detail', statusBar: { label: 'bar label' }, pinComment: { ...PIN, name: 'pin name' } });
      assert.equal(item.name, 'pin name');
    });

    it('does not pin a task that has only a comment icon and detail', () => {
      assert.equal(singleItem({ commentIcon: COMMENT_ICON, commentDetail: 'comment detail' }).pinned, false);
    });

    it('shows the comment icon and detail on the task button', () => {
      const entry = makeEntry(A, 'task', 0, { pinComment: PIN, commentIcon: COMMENT_ICON, commentDetail: 'comment detail', detail: 'task detail' });
      const [button] = buildView(makeInput({ entries: [entry] })).buttons;
      assert.equal(button?.icon?.id, 'rocket');
      assert.equal(button?.detail, 'comment detail');
    });
  });

  describe('colors', () => {
    it('uses options.statusbar.color first', () => {
      assert.equal(singleItem({ icon: { id: 'tools', color: 'icon.color' }, statusBar: { color: '#FF0000' } }, { settings: { defaultColor: '#DEFA17' } }).color, '#FF0000');
    });

    it('uses the icon color when options.statusbar.color is unset', () => {
      assert.equal(singleItem({ icon: { id: 'tools', color: 'terminal.ansiGreen' } }, { settings: { defaultColor: '#DEFA17' } }).color, 'terminal.ansiGreen');
    });

    it('uses the color of the effective icon, not of the task icon it replaced', () => {
      const item = singleItem({ icon: { id: 'tools', color: 'task.icon' }, statusBar: { icon: { id: 'beaker' } } }, { settings: { defaultColor: '#DEFA17' } });
      assert.equal(item.color, '#DEFA17');
    });

    it('uses the color of options.statusbar.icon', () => {
      assert.equal(singleItem({ icon: { id: 'tools', color: 'task.icon' }, statusBar: { icon: { id: 'beaker', color: 'bar.icon' } } }).color, 'bar.icon');
    });

    it('uses defaultColor when no color and no icon color is set', () => {
      assert.equal(singleItem({ icon: { id: 'tools' } }, { settings: { defaultColor: '#DEFA17' } }).color, '#DEFA17');
    });

    it('leaves the color unset when every source is empty', () => {
      assert.equal(singleItem({}, { settings: { defaultColor: '' } }).color, undefined);
    });

    it('uses running.color while the task runs', () => {
      const entry = makeEntry(A, 'task', 0, { statusBar: { color: '#FF0000', running: { color: '#00FF00' } } });
      assert.equal(itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task').color, '#00FF00');
    });

    it('ignores running.color while the task is not running', () => {
      assert.equal(singleItem({ statusBar: { color: '#FF0000', running: { color: '#00FF00' } } }).color, '#FF0000');
    });

    it('falls back to options.statusbar.color while running when running.color is unset', () => {
      const entry = makeEntry(A, 'task', 0, { statusBar: { color: '#FF0000', running: { label: 'x' } } });
      assert.equal(itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task').color, '#FF0000');
    });

    it('uses the running icon color while running when no color is set', () => {
      const entry = makeEntry(A, 'task', 0, { icon: { id: 'tools', color: 'task.icon' }, statusBar: { running: { icon: { id: 'eye', color: 'running.icon' } } } });
      const input = makeInput({ entries: [entry], running: new Set([entry.id]), settings: { defaultColor: '#DEFA17' } });
      assert.equal(itemOf(buildView(input), 'task').color, 'running.icon');
    });

    it('uses options.statusbar.backgroundColor', () => {
      assert.equal(singleItem({ statusBar: { backgroundColor: 'statusBarItem.warningBackground' } }).backgroundColor, 'statusBarItem.warningBackground');
    });

    it('leaves the background unset when none is set', () => {
      assert.equal(singleItem({}, { settings: { defaultColor: '#DEFA17' } }).backgroundColor, undefined);
    });

    it('uses running.backgroundColor while the task runs', () => {
      const entry = makeEntry(A, 'task', 0, {
        statusBar: { backgroundColor: 'statusBarItem.warningBackground', running: { backgroundColor: 'statusBarItem.errorBackground' } },
      });
      const item = itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task');
      assert.equal(item.backgroundColor, 'statusBarItem.errorBackground');
    });

    it('ignores running.backgroundColor while the task is not running', () => {
      const item = singleItem({ statusBar: { backgroundColor: 'statusBarItem.warningBackground', running: { backgroundColor: 'statusBarItem.errorBackground' } } });
      assert.equal(item.backgroundColor, 'statusBarItem.warningBackground');
    });

    it('falls back to options.statusbar.backgroundColor while running when running.backgroundColor is unset', () => {
      const entry = makeEntry(A, 'task', 0, { statusBar: { backgroundColor: 'statusBarItem.warningBackground', running: { label: 'x' } } });
      const item = itemOf(buildView(makeInput({ entries: [entry], running: new Set([entry.id]) })), 'task');
      assert.equal(item.backgroundColor, 'statusBarItem.warningBackground');
    });
  });

  describe('groups', () => {
    it('orders groups by folders, not by entry order', () => {
      const entries = [makeEntry(B, 'b', 0), makeEntry(A, 'a', 0)];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.name),
        ['alpha', 'beta'],
      );
    });

    it('puts the Workspace group where folders puts it', () => {
      const entries = [makeEntry(WORKSPACE_FOLDER_KEY, 'w', 0), makeEntry(B, 'b', 0), makeEntry(A, 'a', 0)];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B, WORKSPACE], entries }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [A, B, WORKSPACE_FOLDER_KEY],
      );
    });

    it('gives each group its folder info', () => {
      const view = buildView(makeInput({ folders: [FOLDER_A, WORKSPACE], entries: [makeEntry(A, 'a', 0), makeEntry(WORKSPACE_FOLDER_KEY, 'w', 0)] }));
      assert.deepEqual(view.groups[0]?.folder, FOLDER_A);
      assert.deepEqual(view.groups[1]?.folder, WORKSPACE);
    });

    it('puts each task in the group of its folder', () => {
      const entries = [makeEntry(A, 'a1', 0), makeEntry(B, 'b1', 0), makeEntry(A, 'a2', 1)];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries }));
      assert.deepEqual(labels(view.groups[0]?.unpinned ?? []), ['a1', 'a2']);
      assert.deepEqual(labels(view.groups[1]?.unpinned ?? []), ['b1']);
    });

    it('drops a folder without tasks', () => {
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries: [makeEntry(B, 'b', 0)] }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [B],
      );
    });

    it('drops a folder whose tasks are all hidden', () => {
      const entries = [makeEntry(A, 'a', 0, { hidden: true }), makeEntry(B, 'b', 0)];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [B],
      );
    });

    it('hides group headers with one group', () => {
      assert.equal(buildView(makeInput({ entries: makeEntries(A, ['a', 'b']) })).showGroupHeaders, false);
    });

    it('shows group headers with two groups', () => {
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries: [makeEntry(A, 'a', 0), makeEntry(B, 'b', 0)] }));
      assert.equal(view.showGroupHeaders, true);
    });

    it('hides group headers when only one of two folders has visible tasks', () => {
      const entries = [makeEntry(A, 'a', 0), makeEntry(B, 'b', 0, { hidden: true })];
      assert.equal(buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries })).showGroupHeaders, false);
    });

    it('shows group headers with one folder and the Workspace group', () => {
      const view = buildView(makeInput({ folders: [FOLDER_A, WORKSPACE], entries: [makeEntry(A, 'a', 0), makeEntry(WORKSPACE_FOLDER_KEY, 'w', 0)] }));
      assert.equal(view.showGroupHeaders, true);
    });
  });

  describe('current scope', () => {
    const entries = [makeEntry(A, 'a', 0), makeEntry(B, 'b', 0), makeEntry(WORKSPACE_FOLDER_KEY, 'w', 0)];
    const folders = [FOLDER_A, FOLDER_B, WORKSPACE];

    it('keeps the current folder and the Workspace group', () => {
      const view = buildView(makeInput({ folders, entries, currentFolderKey: B, settings: { scope: 'current' } }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [B, WORKSPACE_FOLDER_KEY],
      );
      assert.equal(view.showGroupHeaders, true);
    });

    it('keeps every folder with scope all, whatever the current folder', () => {
      const view = buildView(makeInput({ folders, entries, currentFolderKey: B, settings: { scope: 'all' } }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [A, B, WORKSPACE_FOLDER_KEY],
      );
    });

    it('hides group headers when only the current folder is left', () => {
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries, currentFolderKey: A, settings: { scope: 'current' } }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [A],
      );
      assert.equal(view.showGroupHeaders, false);
    });

    it('keeps only the Workspace group when there is no current folder', () => {
      const view = buildView(makeInput({ folders, entries, settings: { scope: 'current' } }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [WORKSPACE_FOLDER_KEY],
      );
    });

    it('drops pinned tasks of other folders from the list', () => {
      const view = buildView(makeInput({ folders, entries: [pinned(makeEntry(A, 'a', 0)), makeEntry(B, 'b', 0)], currentFolderKey: B, settings: { scope: 'current' } }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [B],
      );
    });
  });

  describe('sorting', () => {
    const modes: SortMode[] = ['tasksJson', 'alphabetical', 'recent', 'custom'];

    describe('tasksJson', () => {
      const entries = [makeEntry(A, 'c', 2), makeEntry(A, 'a', 0), makeEntry(A, 'b', 1)];

      it('orders unpinned tasks by index', () => {
        assert.deepEqual(unpinnedOrder(entries, 'tasksJson'), ['a', 'b', 'c']);
      });

      it('orders pinned tasks by index', () => {
        assert.deepEqual(pinnedOrder(entries, 'tasksJson'), ['a', 'b', 'c']);
      });
    });

    describe('alphabetical', () => {
      const entries = makeEntries(A, ['b', 'C', 'a']);

      it('orders unpinned tasks by name, ignoring case', () => {
        assert.deepEqual(unpinnedOrder(entries, 'alphabetical'), ['a', 'b', 'C']);
      });

      it('orders pinned tasks by name, ignoring case', () => {
        assert.deepEqual(pinnedOrder(entries, 'alphabetical'), ['a', 'b', 'C']);
      });

      it('sorts by the shown name, not the label', () => {
        const list = [makeEntry(A, 'x', 0, { statusBar: { label: 'zeta' } }), makeEntry(A, 'y', 1, { statusBar: { label: 'alpha' } })];
        assert.deepEqual(unpinnedOrder(list, 'alphabetical'), ['y', 'x']);
      });

      it('sorts pinned tasks by their pin name', () => {
        const list = [pinned(makeEntry(A, 'a', 0), 'zulu'), pinned(makeEntry(A, 'b', 1), 'echo')];
        assert.deepEqual(pinnedOrder(list, 'alphabetical'), ['b', 'a']);
      });

      it('ignores leading $(icon) parts', () => {
        const list = [makeEntry(A, '$(gear) zeta', 0), makeEntry(A, '$(beaker) $(eye) beta', 1), makeEntry(A, 'gamma', 2)];
        assert.deepEqual(unpinnedOrder(list, 'alphabetical'), ['$(beaker) $(eye) beta', 'gamma', '$(gear) zeta']);
      });

      it('sorts accented letters next to their base letter', () => {
        const list = makeEntries(A, ['fox', 'éclair', 'dog']);
        assert.deepEqual(unpinnedOrder(list, 'alphabetical'), ['dog', 'éclair', 'fox']);
      });

      it('keeps index order for names that differ only in case', () => {
        assert.deepEqual(unpinnedOrder(makeEntries(A, ['b', 'A', 'a']), 'alphabetical'), ['A', 'a', 'b']);
        assert.deepEqual(unpinnedOrder(makeEntries(A, ['b', 'a', 'A']), 'alphabetical'), ['a', 'A', 'b']);
      });

      it('keeps index order for equal shown names', () => {
        const list = [makeEntry(A, 'x', 0, { statusBar: { label: 'same' } }), makeEntry(A, 'y', 1, { statusBar: { label: 'same' } })];
        assert.deepEqual(unpinnedOrder(list, 'alphabetical'), ['x', 'y']);
      });

      it('sorts by the name without the running label, so a running task keeps its place', () => {
        const list = [makeEntry(A, 'a', 0), makeEntry(A, 'b', 1, { statusBar: { running: { label: '0 first' } } })];
        assert.deepEqual(unpinnedOrder(list, 'alphabetical', { running: new Set([`${A}|b`]) }), ['a', 'b']);
      });
    });

    describe('recent', () => {
      const entries = makeEntries(A, ['never1', 'old', 'never2', 'new']);
      const history = { [`${A}|old`]: 1000, [`${A}|new`]: 5000 };

      it('orders unpinned tasks newest first, never-run tasks after in index order', () => {
        assert.deepEqual(unpinnedOrder(entries, 'recent', { history }), ['new', 'old', 'never1', 'never2']);
      });

      it('orders pinned tasks newest first, never-run tasks after in index order', () => {
        assert.deepEqual(pinnedOrder(entries, 'recent', { history }), ['new', 'old', 'never1', 'never2']);
      });

      it('keeps index order for equal start times', () => {
        const same = { [`${A}|old`]: 1000, [`${A}|new`]: 1000 };
        assert.deepEqual(unpinnedOrder(entries, 'recent', { history: same }), ['old', 'new', 'never1', 'never2']);
      });

      it('keeps index order with no history at all', () => {
        assert.deepEqual(unpinnedOrder(entries, 'recent'), ['never1', 'old', 'never2', 'new']);
      });

      it('ignores history of the same label in another folder', () => {
        const view = buildView(
          makeInput({ entries: makeEntries(A, ['a', 'b']), history: { [`${B}|b`]: 9000 }, settings: { listSort: 'recent' } }),
        );
        assert.deepEqual(labels(onlyGroup(view).unpinned), ['a', 'b']);
      });
    });

    describe('custom', () => {
      const entries = makeEntries(A, ['u1', 'x', 'u2', 'y', 'z']);
      const customOrder = { [A]: ['z', 'x', 'y'] };

      it('orders unpinned tasks by customOrder, unlisted ones after in index order', () => {
        assert.deepEqual(unpinnedOrder(entries, 'custom', { settings: { customOrder } }), ['z', 'x', 'y', 'u1', 'u2']);
      });

      it('orders pinned tasks by customOrder, unlisted ones after in index order', () => {
        assert.deepEqual(pinnedOrder(entries, 'custom', { settings: { customOrder } }), ['z', 'x', 'y', 'u1', 'u2']);
      });

      it('falls back to index order when the folder has no customOrder', () => {
        assert.deepEqual(unpinnedOrder(entries, 'custom', { settings: { customOrder: { [B]: ['z'] } } }), ['u1', 'x', 'u2', 'y', 'z']);
      });

      it('matches customOrder by the real label, not the shown name', () => {
        const list = [makeEntry(A, 'a', 0, { statusBar: { label: 'second' } }), makeEntry(A, 'b', 1, { statusBar: { label: 'first' } })];
        assert.deepEqual(unpinnedOrder(list, 'custom', { settings: { customOrder: { [A]: ['b', 'a'] } } }), ['b', 'a']);
        assert.deepEqual(unpinnedOrder(list, 'custom', { settings: { customOrder: { [A]: ['first', 'second'] } } }), ['a', 'b']);
      });

      it('uses the first position of a label listed twice', () => {
        assert.deepEqual(unpinnedOrder(makeEntries(A, ['a', 'b', 'c']), 'custom', { settings: { customOrder: { [A]: ['c', 'a', 'b', 'c'] } } }), ['c', 'a', 'b']);
      });

      it('ignores labels in customOrder that match no task', () => {
        assert.deepEqual(unpinnedOrder(makeEntries(A, ['a', 'b']), 'custom', { settings: { customOrder: { [A]: ['missing', 'b'] } } }), ['b', 'a']);
      });

      it('uses the customOrder of each folder for its own group', () => {
        const view = buildView(
          makeInput({
            folders: [FOLDER_A, FOLDER_B],
            entries: [...makeEntries(A, ['a1', 'a2']), ...makeEntries(B, ['b1', 'b2'])],
            settings: { listSort: 'custom', customOrder: { [A]: ['a2', 'a1'], [B]: ['b1', 'b2'] } },
          }),
        );
        assert.deepEqual(labels(view.groups[0]?.unpinned ?? []), ['a2', 'a1']);
        assert.deepEqual(labels(view.groups[1]?.unpinned ?? []), ['b1', 'b2']);
      });

      it('does not apply the customOrder of one folder to another', () => {
        const view = buildView(
          makeInput({
            folders: [FOLDER_A, FOLDER_B],
            entries: [...makeEntries(A, ['x', 'y']), ...makeEntries(B, ['x', 'y'])],
            settings: { listSort: 'custom', customOrder: { [A]: ['y', 'x'] } },
          }),
        );
        assert.deepEqual(labels(view.groups[0]?.unpinned ?? []), ['y', 'x']);
        assert.deepEqual(labels(view.groups[1]?.unpinned ?? []), ['x', 'y']);
      });

      describe('malformed customOrder', () => {
        /** A customOrder whose value for FOLDER_A is `value`, whatever its type. */
        const malformed = (value: unknown): Settings['customOrder'] => ({ [A]: value }) as unknown as Settings['customOrder'];
        const badValues: [string, unknown][] = [
          ['a string', 'b'],
          ['a number', 3],
          ['an array with non-string items', [3, null, { label: 'b' }, ['b']]],
        ];
        const otherModes: SortMode[] = ['tasksJson', 'alphabetical', 'recent'];

        for (const [what, value] of badValues) {
          for (const mode of otherModes) {
            it(`builds the normal ${mode} view without warnings when customOrder is ${what}`, () => {
              const list = makeEntries(A, ['c', 'a', 'b']);
              const history = { [`${A}|b`]: 100 };
              const expected = buildView(makeInput({ entries: list, history, settings: { listSort: mode, pinnedSort: mode } }));
              const view = buildView(makeInput({ entries: list, history, settings: { listSort: mode, pinnedSort: mode, customOrder: malformed(value) } }));
              assert.deepEqual(view.warnings, []);
              assert.deepEqual(labels(onlyGroup(view).unpinned), labels(onlyGroup(expected).unpinned));
            });
          }
        }

        it('sorts custom by index when the folder customOrder is a string', () => {
          assert.deepEqual(unpinnedOrder(makeEntries(A, ['a', 'b', 'c']), 'custom', { settings: { customOrder: malformed('c') } }), ['a', 'b', 'c']);
        });

        it('sorts custom by index when the folder customOrder is a number', () => {
          assert.deepEqual(unpinnedOrder(makeEntries(A, ['a', 'b', 'c']), 'custom', { settings: { customOrder: malformed(2) } }), ['a', 'b', 'c']);
        });

        it('skips non-string items of the folder customOrder', () => {
          const order = unpinnedOrder(makeEntries(A, ['a', 'b', 'c']), 'custom', { settings: { customOrder: malformed([null, 'c', 7, { label: 'b' }, 'b']) } });
          assert.deepEqual(order, ['c', 'b', 'a']);
        });

        it('does not match a number item to a task labeled with that number', () => {
          assert.deepEqual(unpinnedOrder(makeEntries(A, ['x', '1']), 'custom', { settings: { customOrder: malformed([1]) } }), ['x', '1']);
        });

        it('sorts pinned tasks by index with pinnedSort custom when the folder customOrder is a string', () => {
          assert.deepEqual(pinnedOrder(makeEntries(A, ['a', 'b', 'c']), 'custom', { settings: { customOrder: malformed('c') } }), ['a', 'b', 'c']);
        });
      });

      it('uses the Workspace customOrder for the Workspace group', () => {
        const view = buildView(
          makeInput({
            folders: [WORKSPACE],
            entries: makeEntries(WORKSPACE_FOLDER_KEY, ['w1', 'w2']),
            settings: { listSort: 'custom', customOrder: { [WORKSPACE_FOLDER_KEY]: ['w2'] } },
          }),
        );
        assert.deepEqual(labels(onlyGroup(view).unpinned), ['w2', 'w1']);
      });
    });

    describe('pinned and unpinned parts sort separately', () => {
      for (const listSort of modes) {
        it(`keeps pinned tasks in tasksJson order when listSort is ${listSort}`, () => {
          const entries = [pinned(makeEntry(A, 'zz', 0)), pinned(makeEntry(A, 'aa', 1)), makeEntry(A, 'b', 2), makeEntry(A, 'a', 3)];
          const view = buildView(
            makeInput({ entries, history: { [`${A}|aa`]: 9 }, settings: { listSort, pinnedSort: 'tasksJson', customOrder: { [A]: ['aa'] } } }),
          );
          assert.deepEqual(labels(onlyGroup(view).pinned), ['zz', 'aa']);
        });
      }

      it('sorts the two parts by their own settings at the same time', () => {
        const entries = [pinned(makeEntry(A, 'p-b', 0)), pinned(makeEntry(A, 'p-a', 1)), makeEntry(A, 'u-x', 2), makeEntry(A, 'u-y', 3)];
        const view = buildView(
          makeInput({ entries, history: { [`${A}|u-y`]: 10 }, settings: { pinnedSort: 'alphabetical', listSort: 'recent' } }),
        );
        const group = onlyGroup(view);
        assert.deepEqual(labels(group.pinned), ['p-a', 'p-b']);
        assert.deepEqual(labels(group.unpinned), ['u-y', 'u-x']);
      });
    });
  });

  describe('buttons', () => {
    it('makes a button for each pinned task with statusBar.items pinned', () => {
      const entries = [pinned(makeEntry(A, 'a', 0)), makeEntry(A, 'b', 1), makeEntry(A, 'c', 2)];
      const view = buildView(makeInput({ entries, statePins: new Set([`${A}|c`]) }));
      assert.deepEqual(labels(view.buttons), ['a', 'c']);
    });

    it('makes no buttons when nothing is pinned with statusBar.items pinned', () => {
      assert.deepEqual(buildView(makeInput({ entries: makeEntries(A, ['a', 'b']) })).buttons, []);
    });

    it('makes a button for every visible task with statusBar.items all', () => {
      const entries = [makeEntry(A, 'a', 0), pinned(makeEntry(A, 'b', 1)), makeEntry(A, 'hidden', 2, { hidden: true })];
      const view = buildView(makeInput({ entries, settings: { statusBarItems: 'all' } }));
      assert.deepEqual(labels(view.buttons), ['b', 'a']);
    });

    it('orders buttons by folder, then pinned before unpinned', () => {
      const entries = [makeEntry(B, 'b-u', 0), pinned(makeEntry(B, 'b-p', 1)), makeEntry(A, 'a-u', 0), pinned(makeEntry(A, 'a-p', 1))];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries, settings: { statusBarItems: 'all' } }));
      assert.deepEqual(labels(view.buttons), ['a-p', 'a-u', 'b-p', 'b-u']);
    });

    it('orders pinned buttons by pinnedSort inside each folder', () => {
      const entries = [pinned(makeEntry(A, 'a-z', 0)), pinned(makeEntry(A, 'a-b', 1)), pinned(makeEntry(B, 'b-y', 0)), pinned(makeEntry(B, 'b-c', 1))];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries, settings: { pinnedSort: 'alphabetical' } }));
      assert.deepEqual(labels(view.buttons), ['a-b', 'a-z', 'b-c', 'b-y']);
    });

    it('orders unpinned buttons by listSort with statusBar.items all', () => {
      const entries = makeEntries(A, ['c', 'a', 'b']);
      const view = buildView(makeInput({ entries, settings: { statusBarItems: 'all', listSort: 'alphabetical' } }));
      assert.deepEqual(labels(view.buttons), ['a', 'b', 'c']);
    });

    it('keeps pinned buttons of other folders in current scope', () => {
      const entries = [pinned(makeEntry(A, 'a', 0)), makeEntry(B, 'b', 0), pinned(makeEntry(WORKSPACE_FOLDER_KEY, 'w', 0))];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B, WORKSPACE], entries, currentFolderKey: B, settings: { scope: 'current' } }));
      assert.deepEqual(labels(view.buttons), ['a', 'w']);
    });

    it('keeps state-pinned buttons of other folders in current scope', () => {
      const entries = [makeEntry(A, 'a', 0), makeEntry(B, 'b', 0)];
      const view = buildView(
        makeInput({ folders: [FOLDER_A, FOLDER_B], entries, statePins: new Set([`${A}|a`]), currentFolderKey: B, settings: { scope: 'current' } }),
      );
      assert.deepEqual(labels(view.buttons), ['a']);
    });

    it('adds unpinned buttons only from folders in scope with statusBar.items all', () => {
      const entries = [pinned(makeEntry(A, 'a-p', 0)), makeEntry(A, 'a-u', 1), makeEntry(B, 'b-u', 0), makeEntry(WORKSPACE_FOLDER_KEY, 'w-u', 0)];
      const view = buildView(
        makeInput({ folders: [FOLDER_A, FOLDER_B, WORKSPACE], entries, currentFolderKey: B, settings: { scope: 'current', statusBarItems: 'all' } }),
      );
      assert.deepEqual(labels(view.buttons), ['a-p', 'b-u', 'w-u']);
    });

    it('gives buttons the same names, icons and colors as the list items', () => {
      const entry = pinned(makeEntry(A, 'a', 0, { statusBar: { label: 'shown', color: '#FF0000', icon: { id: 'gear' } } }), 'pin name');
      const view = buildView(makeInput({ entries: [entry] }));
      const button = view.buttons[0];
      assert.ok(button);
      assert.deepEqual(defined(button), defined(itemOf(view, 'a')));
      assert.equal(button.name, 'pin name');
    });

    it('applies running overrides to buttons', () => {
      const entry = pinned(makeEntry(A, 'a', 0, { statusBar: { running: { label: 'watching', color: '#00FF00' } } }));
      const view = buildView(makeInput({ entries: [entry], running: new Set([entry.id]) }));
      assert.deepEqual(names(view.buttons), ['watching']);
      assert.equal(view.buttons[0]?.color, '#00FF00');
      assert.equal(view.buttons[0]?.running, true);
    });
  });

  describe('filePattern', () => {
    /** A pinned entry in FOLDER_A with `filePattern`. */
    function withPattern(label: string, index: number, filePattern: string): TaskEntry {
      return pinned(makeEntry(A, label, index, { statusBar: { filePattern } }));
    }

    it('shows the button while the active file matches', () => {
      const view = buildView(makeInput({ entries: [withPattern('t', 0, 'test_.*\\.txt$')], activeFilePath: '/ws/beta/src/test_sample.txt' }));
      assert.deepEqual(labels(view.buttons), ['t']);
    });

    it('hides the button while the active file does not match', () => {
      const view = buildView(makeInput({ entries: [withPattern('t', 0, 'test_.*\\.txt$')], activeFilePath: '/ws/beta/src/other.txt' }));
      assert.deepEqual(view.buttons, []);
    });

    it('matches anywhere in the path, not only the whole path', () => {
      const view = buildView(makeInput({ entries: [withPattern('t', 0, 'src')], activeFilePath: '/ws/beta/src/other.txt' }));
      assert.deepEqual(labels(view.buttons), ['t']);
    });

    it('hides the button when there is no active file', () => {
      const view = buildView(makeInput({ entries: [withPattern('t', 0, '.*')] }));
      assert.deepEqual(view.buttons, []);
    });

    it('shows buttons without filePattern when there is no active file', () => {
      const view = buildView(makeInput({ entries: [pinned(makeEntry(A, 'plain', 0)), withPattern('t', 1, '.*')] }));
      assert.deepEqual(labels(view.buttons), ['plain']);
    });

    it('keeps a task hidden by filePattern in the list', () => {
      const view = buildView(makeInput({ entries: [withPattern('t', 0, 'nomatch')], activeFilePath: '/ws/a.txt' }));
      assert.deepEqual(labels(onlyGroup(view).pinned), ['t']);
    });

    it('applies filePattern to unpinned buttons with statusBar.items all', () => {
      const entries = [makeEntry(A, 'u', 0, { statusBar: { filePattern: 'nomatch' } }), makeEntry(A, 'v', 1)];
      const view = buildView(makeInput({ entries, activeFilePath: '/ws/a.txt', settings: { statusBarItems: 'all' } }));
      assert.deepEqual(labels(view.buttons), ['v']);
    });

    it('hides the button of an invalid pattern', () => {
      const view = buildView(makeInput({ entries: [withPattern('bad pattern', 0, '([')], activeFilePath: '/ws/a.txt' }));
      assert.deepEqual(view.buttons, []);
    });

    it('adds one warning for an invalid pattern naming the task, the folder and the error', () => {
      const view = buildView(makeInput({ entries: [withPattern('bad pattern', 0, '([')], activeFilePath: '/ws/a.txt' }));
      assert.equal(view.warnings.length, 1);
      const warning = view.warnings[0] ?? '';
      assert.ok(warning.includes('bad pattern'), 'names the task');
      assert.ok(warning.includes(FOLDER_A.name), 'names the folder');
      assert.match(warning, /invalid|unterminated|regular expression/i);
    });

    it('adds one warning per task with an invalid pattern', () => {
      const view = buildView(makeInput({ entries: [withPattern('bad1', 0, '(['), withPattern('bad2', 1, '*')], activeFilePath: '/ws/a.txt' }));
      assert.equal(view.warnings.length, 2);
    });

    it('hides the button of an invalid pattern and warns once when there is no active file', () => {
      const view = buildView(makeInput({ entries: [withPattern('bad pattern', 0, '([')] }));
      assert.deepEqual(view.buttons, []);
      assert.equal(view.warnings.length, 1);
      assert.ok(view.warnings[0]?.includes('bad pattern'));
    });

    it('does not warn about an invalid pattern of an unpinned task with statusBar.items pinned', () => {
      const entries = [makeEntry(A, 'bad', 0, { statusBar: { filePattern: '([' } })];
      const view = buildView(makeInput({ entries, activeFilePath: '/ws/a.txt', settings: { statusBarItems: 'pinned' } }));
      assert.deepEqual(view.warnings, []);
    });

    it('does not warn about an invalid pattern of an unpinned task outside the current scope', () => {
      const entries = [makeEntry(A, 'bad', 0, { statusBar: { filePattern: '([' } }), makeEntry(B, 'b', 0)];
      const view = buildView(
        makeInput({ folders: [FOLDER_A, FOLDER_B], entries, currentFolderKey: B, activeFilePath: '/ws/a.txt', settings: { scope: 'current', statusBarItems: 'all' } }),
      );
      assert.deepEqual(view.warnings, []);
    });

    it('does not warn about an invalid pattern of a hidden task', () => {
      const entries = [pinned(makeEntry(A, 'bad', 0, { hidden: true, statusBar: { filePattern: '([' } }))];
      const view = buildView(makeInput({ entries, activeFilePath: '/ws/a.txt', settings: { statusBarItems: 'all' } }));
      assert.deepEqual(view.warnings, []);
    });

    it('warns about an invalid pattern of a pinned task outside the current scope', () => {
      const entries = [withPattern('bad', 0, '(['), makeEntry(B, 'b', 0)];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries, currentFolderKey: B, activeFilePath: '/ws/a.txt', settings: { scope: 'current' } }));
      assert.deepEqual(view.buttons, []);
      assert.equal(view.warnings.length, 1);
    });

    it('keeps a task with an invalid pattern in the list', () => {
      const view = buildView(makeInput({ entries: [withPattern('bad', 0, '([')], activeFilePath: '/ws/a.txt' }));
      assert.deepEqual(labels(onlyGroup(view).pinned), ['bad']);
    });
  });

  describe('statusBarLimit', () => {
    const entries = [pinned(makeEntry(A, 'a', 0)), pinned(makeEntry(A, 'b', 1)), pinned(makeEntry(A, 'c', 2))];

    it('shows every button with a null limit', () => {
      assert.deepEqual(labels(buildView(makeInput({ entries, settings: { statusBarLimit: null } })).buttons), ['a', 'b', 'c']);
    });

    it('shows no buttons with a limit of 0', () => {
      const view = buildView(makeInput({ entries, settings: { statusBarLimit: 0 } }));
      assert.deepEqual(view.buttons, []);
    });

    it('keeps the list when the limit is 0', () => {
      const view = buildView(makeInput({ entries, settings: { statusBarLimit: 0 } }));
      assert.deepEqual(labels(onlyGroup(view).pinned), ['a', 'b', 'c']);
    });

    it('keeps the first N buttons with a limit of N', () => {
      assert.deepEqual(labels(buildView(makeInput({ entries, settings: { statusBarLimit: 2 } })).buttons), ['a', 'b']);
    });

    it('shows every button when the limit is above the count', () => {
      assert.deepEqual(labels(buildView(makeInput({ entries, settings: { statusBarLimit: 10 } })).buttons), ['a', 'b', 'c']);
    });

    it('applies the limit across folders in button order', () => {
      const two = [pinned(makeEntry(B, 'b', 0)), pinned(makeEntry(A, 'a', 0)), pinned(makeEntry(A, 'a2', 1))];
      const view = buildView(makeInput({ folders: [FOLDER_A, FOLDER_B], entries: two, settings: { statusBarLimit: 2 } }));
      assert.deepEqual(labels(view.buttons), ['a', 'a2']);
    });

    it('does not count buttons hidden by filePattern toward the limit', () => {
      const list = [
        pinned(makeEntry(A, 'a', 0, { statusBar: { filePattern: 'nomatch' } })),
        pinned(makeEntry(A, 'b', 1)),
        pinned(makeEntry(A, 'c', 2)),
      ];
      const view = buildView(makeInput({ entries: list, activeFilePath: '/ws/a.txt', settings: { statusBarLimit: 1 } }));
      assert.deepEqual(labels(view.buttons), ['b']);
    });

    it('rounds a fractional limit down', () => {
      assert.deepEqual(labels(buildView(makeInput({ entries, settings: { statusBarLimit: 1.7 } })).buttons), ['a']);
    });

    for (const [what, value] of [
      ['NaN', Number.NaN],
      ['undefined', undefined],
      ['a string', '2'],
    ] as const) {
      it(`shows every button when the limit is ${what}`, () => {
        const statusBarLimit = value as unknown as Settings['statusBarLimit'];
        assert.deepEqual(labels(buildView(makeInput({ entries, settings: { statusBarLimit } })).buttons), ['a', 'b', 'c']);
      });
    }

    it('treats a negative limit as 0', () => {
      assert.deepEqual(buildView(makeInput({ entries, settings: { statusBarLimit: -1 } })).buttons, []);
    });
  });
});

// Under current-folder scope the status bar keeps the pins of other folders. Unpin Task must offer them too, or a
// visible button could only be unpinned after switching folders.
describe('TB-32 unpin candidates (unpinCandidates)', () => {
  /** Each candidate as `[task id, folder key, folder name]`, in order. */
  function described(view: TaskView): [string, string, string][] {
    return unpinCandidates(view).map((candidate) => [candidate.task.entry.id, candidate.folder.key, candidate.folder.name]);
  }

  /** The two-folder case of the buttons tests: alpha `a` pinned from the UI, beta current, current scope. */
  function twoFolderCase(overrides: InputOverrides = {}): TaskView {
    return buildView(
      makeInput({
        folders: [FOLDER_A, FOLDER_B],
        entries: [makeEntry(A, 'a', 0), makeEntry(B, 'b', 0)],
        statePins: new Set([`${A}|a`]),
        currentFolderKey: B,
        ...overrides,
        settings: { scope: 'current', ...overrides.settings },
      }),
    );
  }

  it('TB-32 offers the visible pin of another folder under current scope, with that folder', () => {
    const view = twoFolderCase();
    assert.deepEqual(labels(view.buttons), ['a'], 'precondition: the pin of alpha is a button');
    assert.deepEqual(described(view), [[`${A}|a`, A, 'alpha']]);
  });

  it('TB-32 offers the pins of the scope first, then the visible pins of other folders in button order', () => {
    const view = buildView(
      makeInput({
        folders: [FOLDER_A, FOLDER_B, WORKSPACE],
        entries: [makeEntry(A, 'a1', 0), pinned(makeEntry(A, 'a2', 1)), pinned(makeEntry(B, 'b', 0)), pinned(makeEntry(WORKSPACE_FOLDER_KEY, 'w', 0))],
        statePins: new Set([`${A}|a1`]),
        currentFolderKey: B,
        settings: { scope: 'current' },
      }),
    );
    assert.deepEqual(
      unpinCandidates(view).map((candidate) => [candidate.task.entry.id, candidate.folder.key]),
      [
        [`${B}|b`, B],
        [`${WORKSPACE_FOLDER_KEY}|w`, WORKSPACE_FOLDER_KEY],
        [`${A}|a1`, A],
        [`${A}|a2`, A],
      ],
    );
  });

  it('TB-32 offers the visible pins of every folder when no folder is current', () => {
    const view = buildView(
      makeInput({
        folders: [FOLDER_A, FOLDER_B],
        entries: [pinned(makeEntry(A, 'a', 0)), pinned(makeEntry(B, 'b', 0))],
        settings: { scope: 'current' },
      }),
    );
    assert.deepEqual(described(view), [
      [`${A}|a`, A, 'alpha'],
      [`${B}|b`, B, 'beta'],
    ]);
  });

  it('TB-32 offers the pinned tasks of every group under all scope, as before', () => {
    const view = buildView(
      makeInput({
        folders: [FOLDER_A, FOLDER_B],
        entries: [pinned(makeEntry(A, 'a', 0)), makeEntry(A, 'a-free', 1), makeEntry(B, 'b', 0)],
        statePins: new Set([`${B}|b`]),
      }),
    );
    const fromGroups = view.groups.flatMap((group) => group.pinned.map((item): [string, string, string] => [item.entry.id, group.folder.key, group.folder.name]));
    assert.deepEqual(described(view), fromGroups);
  });

  it('TB-32 lists a pin of the scope once although it is also a button', () => {
    const view = twoFolderCase({ statePins: new Set([`${A}|a`, `${B}|b`]) });
    assert.deepEqual(labels(view.buttons), ['a', 'b'], 'precondition: both pins are buttons');
    assert.deepEqual(
      unpinCandidates(view).map((candidate) => candidate.task.entry.id),
      [`${B}|b`, `${A}|a`],
    );
  });

  it('TB-32 leaves out a pin of another folder whose button a filePattern hides', () => {
    const view = twoFolderCase({
      entries: [makeEntry(A, 'a', 0, { statusBar: { filePattern: 'nomatch' } }), makeEntry(B, 'b', 0)],
      activeFilePath: '/ws/beta/src/main.ts',
    });
    assert.deepEqual(view.buttons, [], 'precondition: the pin of alpha has no button');
    assert.deepEqual(unpinCandidates(view), []);
  });

  it('TB-32 leaves out a pin of another folder that statusBarLimit keeps off the status bar', () => {
    const view = twoFolderCase({ statePins: new Set([`${A}|a`, `${A}|a2`]), entries: [makeEntry(A, 'a', 0), makeEntry(A, 'a2', 1), makeEntry(B, 'b', 0)], settings: { statusBarLimit: 1 } });
    assert.deepEqual(labels(view.buttons), ['a'], 'precondition: only the first pin is a button');
    assert.deepEqual(
      unpinCandidates(view).map((candidate) => candidate.task.entry.id),
      [`${A}|a`],
    );
  });

  it('TB-32 still offers a pin of the scope whose button a filePattern hides', () => {
    const view = twoFolderCase({
      entries: [makeEntry(A, 'a', 0), makeEntry(B, 'b', 0, { statusBar: { filePattern: 'nomatch' } })],
      statePins: new Set([`${B}|b`]),
      activeFilePath: '/ws/beta/src/main.ts',
    });
    assert.deepEqual(view.buttons, [], 'precondition: the pin of beta has no button');
    assert.deepEqual(described(view), [[`${B}|b`, B, 'beta']]);
  });

  it('TB-32 leaves out unpinned tasks, even those with a button under statusBar.items all', () => {
    const view = twoFolderCase({ settings: { statusBarItems: 'all' } });
    assert.deepEqual(labels(view.buttons).sort(), ['a', 'b'], 'precondition: beta b is an unpinned button');
    assert.deepEqual(
      unpinCandidates(view).map((candidate) => candidate.task.entry.id),
      [`${A}|a`],
    );
  });

  it('TB-32 leaves out a hidden pinned task of another folder', () => {
    const view = twoFolderCase({ entries: [makeEntry(A, 'a', 0, { hidden: true }), makeEntry(B, 'b', 0)] });
    assert.deepEqual(unpinCandidates(view), []);
  });

  it('TB-32 keeps the comment pin source of a pin of another folder', () => {
    const view = twoFolderCase({ entries: [pinned(makeEntry(A, 'a', 0)), makeEntry(B, 'b', 0)], statePins: new Set<string>() });
    const [candidate] = unpinCandidates(view);
    assert.equal(candidate?.task.pinSource, 'comment');
  });

  it('TB-32 gives a pin of another folder the item its button shows', () => {
    const view = twoFolderCase({ running: new Set([`${A}|a`]) });
    const [candidate] = unpinCandidates(view);
    assert.ok(candidate);
    assert.deepEqual(defined(candidate.task), defined(view.buttons[0]));
  });

  it('TB-32 keeps a unicode folder name for a pin of another folder', () => {
    const named: FolderInfo = { ...FOLDER_A, name: 'проект 🚀' };
    const view = twoFolderCase({ folders: [named, FOLDER_B] });
    assert.deepEqual(described(view), [[`${A}|a`, A, 'проект 🚀']]);
  });

  it('TB-32 offers nothing when nothing is pinned', () => {
    assert.deepEqual(unpinCandidates(twoFolderCase({ statePins: new Set<string>() })), []);
  });

  it('TB-32 offers nothing for the empty view shown before the first load', () => {
    assert.deepEqual(unpinCandidates(emptyView()), []);
  });
});
