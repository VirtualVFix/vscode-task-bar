// The rows of the Tasks view, built from views the real `buildView` makes, so sort, scope, customOrder, pins and
// hidden tasks are the real ones.
import * as assert from 'node:assert/strict';
import { buildView } from '../../src/core/view';
import { taskId, type FolderInfo, type TaskItem, type TaskView } from '../../src/model';
import { allItems, buttonAccessibilityLabel, groupItems } from '../../src/ui/text';
import { buildTreeNodes, findTreeNode, indexTreeNodes, taskNodes, type GroupNode, type TaskNode, type TreeNode } from '../../src/ui/treeNodes';
import { FOLDER_A, FOLDER_B, makeEntries, makeEntry, makeInput, WORKSPACE, type EntryExtra, type InputOverrides } from './helpers';

const A = FOLDER_A.key;
const B = FOLDER_B.key;
const W = WORKSPACE.key;

/** The view the real core builds for `overrides`. */
function viewOf(overrides: InputOverrides = {}): TaskView {
  return buildView(makeInput(overrides));
}

/** A view of FOLDER_A with one task `label`, built from `extra` and the given input overrides. */
function oneTaskView(label: string, extra: EntryExtra = {}, overrides: InputOverrides = {}): TaskView {
  return viewOf({ entries: [makeEntry(A, label, 0, extra)], ...overrides });
}

/** The only task row of a one-task view. */
function onlyTask(view: TaskView): TaskNode {
  const tasks = taskNodes(buildTreeNodes(view));
  assert.equal(tasks.length, 1, 'expected one task row');
  const [task] = tasks;
  assert.ok(task);
  return task;
}

/** The only task item of a one-task view. */
function onlyItem(view: TaskView): TaskItem {
  const [item] = allItems(view);
  assert.ok(item, 'expected one task item');
  return item;
}

/** The group rows of `roots`, failing when a root is a task row. */
function groupsOf(roots: readonly TreeNode[]): GroupNode[] {
  return roots.map((node) => {
    if (node.kind !== 'group') {
      assert.fail(`root ${node.id} should be a group row`);
    }
    return node;
  });
}

/** Ids of task rows. */
function ids(nodes: readonly TaskNode[]): string[] {
  return nodes.map((node) => node.id);
}

/** Labels of task rows. */
function rowLabels(nodes: readonly TaskNode[]): string[] {
  return nodes.map((node) => node.label);
}

/** Two folders and the Workspace group, each with tasks, some pinned. */
function threeGroupView(overrides: InputOverrides = {}): TaskView {
  return viewOf({
    folders: [FOLDER_A, FOLDER_B, WORKSPACE],
    entries: [
      ...makeEntries(A, ['build', 'test', 'lint']),
      ...makeEntries(B, ['serve', 'deploy']),
      makeEntry(W, 'release', 0, { pinComment: { position: { line: 3, character: 6 } } }),
      makeEntry(W, 'clean', 1),
    ],
    statePins: new Set([taskId(A, 'lint'), taskId(B, 'deploy')]),
    ...overrides,
  });
}

describe('Tasks view rows (buildTreeNodes)', () => {
  describe('groups', () => {
    it('gives no rows for a view with no tasks', () => {
      assert.deepEqual(buildTreeNodes(viewOf()), []);
    });

    it('puts the task rows at the root, with no group row, when there is one folder', () => {
      const view = viewOf({ entries: makeEntries(A, ['build', 'test']) });
      assert.equal(view.showGroupHeaders, false, 'precondition: one group has no header');
      const roots = buildTreeNodes(view);
      assert.deepEqual(
        roots.map((node) => node.kind),
        ['task', 'task'],
      );
      assert.deepEqual(
        roots.map((node) => node.id),
        [taskId(A, 'build'), taskId(A, 'test')],
      );
    });

    it('gives one group row per folder, in view order, with the Workspace group last', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      assert.deepEqual(
        groups.map((group) => group.label),
        ['alpha', 'beta', 'Workspace'],
      );
    });

    it('gives each group row the folder key of its group', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      assert.deepEqual(
        groups.map((group) => group.folderKey),
        [A, B, W],
      );
    });

    it('puts the rows of each folder under its group row', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      assert.deepEqual(
        groups.map((group) => ids(group.children).sort()),
        [
          [taskId(A, 'build'), taskId(A, 'lint'), taskId(A, 'test')],
          [taskId(B, 'deploy'), taskId(B, 'serve')],
          [taskId(W, 'clean'), taskId(W, 'release')],
        ],
      );
    });

    it('labels a group with a blank folder name "Folder", like the menu', () => {
      const view = viewOf({
        folders: [{ ...FOLDER_A, name: '   ' }, FOLDER_B],
        entries: [makeEntry(A, 'build', 0), makeEntry(B, 'serve', 0)],
      });
      assert.deepEqual(
        groupsOf(buildTreeNodes(view)).map((group) => group.label),
        ['Folder', 'beta'],
      );
    });

    it('trims the folder name of a group label', () => {
      const view = viewOf({
        folders: [{ ...FOLDER_A, name: '  alpha  ' }, FOLDER_B],
        entries: [makeEntry(A, 'build', 0), makeEntry(B, 'serve', 0)],
      });
      assert.equal(groupsOf(buildTreeNodes(view))[0]?.label, 'alpha');
    });

    it('keeps a unicode folder name as the group label', () => {
      const view = viewOf({
        folders: [{ ...FOLDER_A, name: 'проект 🚀' }, FOLDER_B],
        entries: [makeEntry(A, 'build', 0), makeEntry(B, 'serve', 0)],
      });
      assert.equal(groupsOf(buildTreeNodes(view))[0]?.label, 'проект 🚀');
    });

    it('skips a group with no rows', () => {
      const base = viewOf({
        folders: [FOLDER_A, FOLDER_B],
        entries: [makeEntry(A, 'build', 0), makeEntry(B, 'serve', 0)],
      });
      const withEmpty: TaskView = { ...base, groups: [...base.groups, { folder: WORKSPACE, pinned: [], unpinned: [] }] };
      assert.deepEqual(
        groupsOf(buildTreeNodes(withEmpty)).map((group) => group.folderKey),
        [A, B],
      );
    });

    it('gives every group row an id that no other row has', () => {
      const roots = buildTreeNodes(threeGroupView());
      const all = [...roots.map((node) => node.id), ...ids(taskNodes(roots))];
      assert.equal(new Set(all).size, all.length, `duplicate ids in ${JSON.stringify(all)}`);
    });

    it('never gives a group row the id of a task', () => {
      // A task labeled like the folder key part of an id must not collide with the group row either.
      const view = viewOf({
        folders: [FOLDER_A, FOLDER_B],
        entries: [makeEntry(A, A, 0), makeEntry(A, '', 1), makeEntry(B, 'group', 0), makeEntry(B, B, 1)],
      });
      const roots = buildTreeNodes(view);
      const taskIds = new Set(allItems(view).map((item) => item.entry.id));
      const clashing = roots.filter((node) => node.kind === 'group' && taskIds.has(node.id)).map((node) => node.id);
      assert.deepEqual(clashing, []);
    });
  });

  describe('order', () => {
    it('lists the pinned rows of a group first, then the unpinned ones', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      assert.deepEqual(ids(groups[0]?.children ?? []), [taskId(A, 'lint'), taskId(A, 'build'), taskId(A, 'test')]);
      assert.deepEqual(ids(groups[1]?.children ?? []), [taskId(B, 'deploy'), taskId(B, 'serve')]);
    });

    it('lists a task pinned by a comment first in its group', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      assert.deepEqual(ids(groups[2]?.children ?? []), [taskId(W, 'release'), taskId(W, 'clean')]);
    });

    it('has the rows of every group in the order of the task list', () => {
      const view = threeGroupView();
      const groups = groupsOf(buildTreeNodes(view));
      assert.deepEqual(
        groups.map((group) => ids(group.children)),
        view.groups.map((group) => groupItems(group).map((item) => item.entry.id)),
      );
    });

    it('flattens to the task list order with taskNodes', () => {
      const view = threeGroupView();
      assert.deepEqual(
        ids(taskNodes(buildTreeNodes(view))),
        allItems(view).map((item) => item.entry.id),
      );
    });

    it('follows list.sort and pinned.sort set to alphabetical', () => {
      const view = viewOf({
        entries: makeEntries(A, ['zeta', 'beta', 'yank', 'alpha']),
        statePins: new Set([taskId(A, 'zeta'), taskId(A, 'yank')]),
        settings: { listSort: 'alphabetical', pinnedSort: 'alphabetical' },
      });
      assert.deepEqual(rowLabels(taskNodes(buildTreeNodes(view))), ['yank', 'zeta', 'alpha', 'beta']);
    });

    it('follows the custom sort with customOrder', () => {
      const view = viewOf({
        entries: makeEntries(A, ['one', 'two', 'three', 'four']),
        statePins: new Set([taskId(A, 'one'), taskId(A, 'two')]),
        settings: { listSort: 'custom', pinnedSort: 'custom', customOrder: { [A]: ['four', 'two', 'three'] } },
      });
      assert.deepEqual(rowLabels(taskNodes(buildTreeNodes(view))), ['two', 'one', 'four', 'three']);
    });

    it('follows the recent sort with the start history', () => {
      const view = viewOf({
        entries: makeEntries(A, ['one', 'two', 'three']),
        history: { [taskId(A, 'three')]: 300, [taskId(A, 'one')]: 100 },
        settings: { listSort: 'recent' },
      });
      assert.deepEqual(rowLabels(taskNodes(buildTreeNodes(view))), ['three', 'one', 'two']);
    });
  });

  describe('which tasks show', () => {
    it('leaves out hidden tasks', () => {
      const view = viewOf({
        entries: [makeEntry(A, 'build', 0), makeEntry(A, 'secret', 1, { hidden: true }), makeEntry(A, 'test', 2)],
      });
      assert.deepEqual(ids(taskNodes(buildTreeNodes(view))), [taskId(A, 'build'), taskId(A, 'test')]);
    });

    it('leaves out a pinned hidden task', () => {
      const view = viewOf({
        entries: [makeEntry(A, 'build', 0), makeEntry(A, 'secret', 1, { hidden: true, pinComment: { position: { line: 1, character: 4 } } })],
        statePins: new Set([taskId(A, 'secret')]),
      });
      assert.deepEqual(ids(taskNodes(buildTreeNodes(view))), [taskId(A, 'build')]);
    });

    it('shows only the current folder with scope current, and no group row for it alone', () => {
      const view = viewOf({
        folders: [FOLDER_A, FOLDER_B],
        entries: [makeEntry(A, 'build', 0), makeEntry(B, 'serve', 0)],
        currentFolderKey: B,
        settings: { scope: 'current' },
      });
      const roots = buildTreeNodes(view);
      assert.deepEqual(
        roots.map((node) => [node.kind, node.id]),
        [['task', taskId(B, 'serve')]],
      );
    });

    it('keeps the Workspace group with scope current', () => {
      const view = threeGroupView({ currentFolderKey: A, settings: { scope: 'current' } });
      assert.deepEqual(
        groupsOf(buildTreeNodes(view)).map((group) => group.label),
        ['alpha', 'Workspace'],
      );
    });

    it('shows tasks with the same label in two folders as two rows with their own ids', () => {
      const view = viewOf({
        folders: [FOLDER_A, FOLDER_B],
        entries: [makeEntry(A, 'build', 0), makeEntry(B, 'build', 0)],
      });
      assert.deepEqual(ids(taskNodes(buildTreeNodes(view))), [taskId(A, 'build'), taskId(B, 'build')]);
    });
  });

  describe('task rows', () => {
    it('gives a task row the task id as its id', () => {
      const node = onlyTask(oneTaskView('build'));
      assert.equal(node.id, taskId(A, 'build'));
      assert.equal(node.kind, 'task');
    });

    it('keeps the task item on its row', () => {
      const view = oneTaskView('build');
      assert.deepEqual(onlyTask(view).task, onlyItem(view));
    });

    it('labels a row with the task name', () => {
      assert.equal(onlyTask(oneTaskView('build', { statusBar: { label: 'Build it' } })).label, 'Build it');
    });

    it('labels a row with the pin name of its pin comment', () => {
      const node = onlyTask(oneTaskView('Run whole test suite', { pinComment: { name: 'all tests', position: { line: 1, character: 4 } } }));
      assert.equal(node.label, 'all tests');
    });

    it('drops $(icon) syntax from the label', () => {
      assert.equal(onlyTask(oneTaskView('lint', { statusBar: { label: '$(beaker) lint' } })).label, 'lint');
    });

    it('drops $(icon~spin) syntax and icons in the middle of the label', () => {
      const node = onlyTask(oneTaskView('watch', { statusBar: { label: '$(eye~spin) watch $(zap) fast' } }));
      assert.equal(node.label, 'watch fast');
    });

    it('labels a row with the entry label when the name is only icon syntax', () => {
      assert.equal(onlyTask(oneTaskView('rocket task', { statusBar: { label: '$(rocket)' } })).label, 'rocket task');
    });

    it('labels a row with the entry label when the name is blank', () => {
      assert.equal(onlyTask(oneTaskView('blank task', { statusBar: { label: '   ' } })).label, 'blank task');
    });

    it('keeps unicode and punctuation in the label as written', () => {
      const name = 'Сборка: «prod» & <tests> 🚀';
      assert.equal(onlyTask(oneTaskView('build', { statusBar: { label: name } })).label, name);
    });

    it('uses the running label while the task runs', () => {
      const node = onlyTask(
        oneTaskView('watch', { statusBar: { running: { label: '$(eye) watching' } } }, { running: new Set([taskId(A, 'watch')]) }),
      );
      assert.equal(node.label, 'watching');
    });

    it('shows the detail as the row description', () => {
      assert.equal(onlyTask(oneTaskView('build', { detail: 'Build alpha' })).description, 'Build alpha');
    });

    it('shows the comment-tag detail over the task detail, like the menu', () => {
      const node = onlyTask(oneTaskView('build', { detail: 'Build alpha', commentDetail: 'From the comment' }));
      assert.equal(node.description, 'From the comment');
    });

    it('drops $(icon) syntax from the description', () => {
      assert.equal(onlyTask(oneTaskView('build', { detail: '$(info) Build alpha' })).description, 'Build alpha');
    });

    it('trims the description', () => {
      assert.equal(onlyTask(oneTaskView('build', { detail: '  $(info)  Build alpha  ' })).description, 'Build alpha');
    });

    it('gives a detail that is only an icon no description', () => {
      assert.equal(onlyTask(oneTaskView('build', { detail: '$(info)' })).description, undefined);
    });

    it('drops $(icon) syntax from the detail line of the tooltip', () => {
      const tooltip = onlyTask(oneTaskView('build', { detail: '$(info) Build alpha' })).tooltip;
      assert.ok(tooltip.includes('Build alpha'), tooltip);
      assert.ok(!tooltip.includes('$('), tooltip);
    });

    it('leaves no empty detail line in the tooltip for an icon-only detail', () => {
      const tooltip = onlyTask(oneTaskView('build', { detail: '$(info)' })).tooltip;
      assert.equal(tooltip.split('\n').some((line) => line.trim() === ''), false, JSON.stringify(tooltip));
    });

    it('gives a row without a detail no description', () => {
      assert.equal(onlyTask(oneTaskView('build')).description, undefined);
    });

    it('puts the name in the tooltip', () => {
      assert.ok(onlyTask(oneTaskView('build', { statusBar: { label: 'Build it' } })).tooltip.includes('Build it'));
    });

    it('puts the name and the detail in the tooltip', () => {
      const tooltip = onlyTask(oneTaskView('build', { detail: 'Build alpha' })).tooltip;
      assert.ok(tooltip.includes('build'), tooltip);
      assert.ok(tooltip.includes('Build alpha'), tooltip);
    });

    it('puts the name in the tooltip of a running task', () => {
      const tooltip = onlyTask(oneTaskView('build', {}, { running: new Set([taskId(A, 'build')]) })).tooltip;
      assert.ok(tooltip.includes('build'), tooltip);
    });

    it('reads the name, "running" and the detail in the screen reader label, like a button', () => {
      const view = oneTaskView('lint', { statusBar: { label: '$(beaker) lint', detail: 'Lint beta' } }, { running: new Set([taskId(A, 'lint')]) });
      const node = onlyTask(view);
      assert.equal(node.accessibilityLabel, buttonAccessibilityLabel(onlyItem(view)));
      assert.equal(node.accessibilityLabel, 'lint, running, Lint beta');
    });
  });

  describe('icons', () => {
    it('gives the row the id of the task icon', () => {
      assert.equal(onlyTask(oneTaskView('build', { icon: { id: 'tools' } })).iconId, 'tools');
    });

    it('gives a task without an icon no icon id', () => {
      assert.equal(onlyTask(oneTaskView('build')).iconId, undefined);
    });

    it('takes the icon color, since tree rows draw it', () => {
      assert.equal(onlyTask(oneTaskView('build', { icon: { id: 'tools', color: 'terminal.ansiGreen' } })).iconColor, 'terminal.ansiGreen');
    });

    it('gives an icon without a color no icon color', () => {
      assert.equal(onlyTask(oneTaskView('build', { icon: { id: 'tools' } })).iconColor, undefined);
    });

    it('gives a task without an icon no icon color, even with options.statusbar.color', () => {
      assert.equal(onlyTask(oneTaskView('build', { statusBar: { color: '#FF0000' } })).iconColor, undefined);
    });

    it('spins the icon of a running task', () => {
      const node = onlyTask(oneTaskView('build', { icon: { id: 'tools' } }, { running: new Set([taskId(A, 'build')]) }));
      assert.equal(node.iconId, 'tools~spin');
    });

    it('gives a running task without an icon a spinning sync icon', () => {
      const node = onlyTask(oneTaskView('build', {}, { running: new Set([taskId(A, 'build')]) }));
      assert.equal(node.iconId, 'sync~spin');
    });

    it('spins the running icon of a running task', () => {
      const node = onlyTask(
        oneTaskView('watch', { icon: { id: 'tools' }, statusBar: { running: { icon: { id: 'eye' } } } }, { running: new Set([taskId(A, 'watch')]) }),
      );
      assert.equal(node.iconId, 'eye~spin');
    });

    it('draws the icon written in the name when the task has none of its own, like the menu', () => {
      const node = onlyTask(oneTaskView('deploy', { statusBar: { label: '$(rocket) deploy' } }));
      assert.equal(node.iconId, 'rocket');
      assert.equal(node.label, 'deploy');
    });

    it('draws the first icon of the name when it has two', () => {
      assert.equal(onlyTask(oneTaskView('deploy', { statusBar: { label: '$(rocket) deploy $(zap)' } })).iconId, 'rocket');
    });

    it('draws an icon in the middle of the name', () => {
      assert.equal(onlyTask(oneTaskView('deploy', { statusBar: { label: 'deploy $(zap) fast' } })).iconId, 'zap');
    });

    it('keeps the modifier of an icon in the name', () => {
      assert.equal(onlyTask(oneTaskView('watch', { statusBar: { label: '$(eye~spin) watch' } })).iconId, 'eye~spin');
    });

    it('gives an icon taken from the name no color', () => {
      const node = onlyTask(oneTaskView('deploy', { statusBar: { label: '$(rocket) deploy', color: '#FF0000' } }));
      assert.equal(node.iconColor, undefined);
    });

    it('prefers the task icon over an icon in the name', () => {
      const node = onlyTask(oneTaskView('deploy', { icon: { id: 'tools' }, statusBar: { label: '$(rocket) deploy' } }));
      assert.equal(node.iconId, 'tools');
    });

    it('gives a running task with an icon in its name a spinning sync icon, like the menu', () => {
      const node = onlyTask(oneTaskView('deploy', { statusBar: { label: '$(rocket) deploy' } }, { running: new Set([taskId(A, 'deploy')]) }));
      assert.equal(node.iconId, 'sync~spin');
    });

    it('draws no icon for a name with no icon syntax', () => {
      assert.equal(onlyTask(oneTaskView('deploy', { statusBar: { label: 'deploy (prod)' } })).iconId, undefined);
    });

    it('takes the comment-tag icon over the task icon, keeping the color', () => {
      const node = onlyTask(oneTaskView('build', { icon: { id: 'tools', color: 'terminal.ansiGreen' }, commentIcon: { id: 'rocket' } }));
      assert.equal(node.iconId, 'rocket');
      assert.equal(node.iconColor, 'terminal.ansiGreen');
    });
  });

  describe('pin state (contextValue)', () => {
    it('marks an unpinned task taskBar.task.unpinned', () => {
      assert.equal(onlyTask(oneTaskView('build')).contextValue, 'taskBar.task.unpinned');
    });

    it('marks a task pinned from the UI taskBar.task.pinned', () => {
      const node = onlyTask(oneTaskView('build', {}, { statePins: new Set([taskId(A, 'build')]) }));
      assert.equal(node.contextValue, 'taskBar.task.pinned');
    });

    it('marks a task pinned by a comment taskBar.task.commentPin', () => {
      const node = onlyTask(oneTaskView('build', { pinComment: { position: { line: 1, character: 4 } } }));
      assert.equal(node.contextValue, 'taskBar.task.commentPin');
    });

    it('marks a task pinned both ways taskBar.task.commentPin, since the comment wins', () => {
      const node = onlyTask(
        oneTaskView('build', { pinComment: { position: { line: 1, character: 4 } } }, { statePins: new Set([taskId(A, 'build')]) }),
      );
      assert.equal(node.contextValue, 'taskBar.task.commentPin');
    });

    it('ignores a stored pin of a task that is gone', () => {
      const node = onlyTask(oneTaskView('build', {}, { statePins: new Set([taskId(A, 'gone')]) }));
      assert.equal(node.contextValue, 'taskBar.task.unpinned');
    });
  });

  describe('lookup', () => {
    it('finds a group row by its id', () => {
      const roots = buildTreeNodes(threeGroupView());
      const [first] = groupsOf(roots);
      assert.ok(first);
      assert.equal(findTreeNode(roots, first.id), first);
    });

    it('finds a task row under a group by the task id', () => {
      const roots = buildTreeNodes(threeGroupView());
      const found = findTreeNode(roots, taskId(B, 'serve'));
      assert.equal(found?.kind, 'task');
      assert.equal(found?.id, taskId(B, 'serve'));
    });

    it('finds a task row at the root by the task id', () => {
      const roots = buildTreeNodes(viewOf({ entries: makeEntries(A, ['build', 'test']) }));
      assert.equal(findTreeNode(roots, taskId(A, 'test'))?.id, taskId(A, 'test'));
    });

    it('finds nothing for an unknown id', () => {
      const roots = buildTreeNodes(threeGroupView());
      assert.equal(findTreeNode(roots, taskId(A, 'nope')), undefined);
      assert.equal(findTreeNode(roots, ''), undefined);
    });

    it('finds nothing for a hidden task', () => {
      const view = viewOf({ entries: [makeEntry(A, 'build', 0), makeEntry(A, 'secret', 1, { hidden: true })] });
      assert.equal(findTreeNode(buildTreeNodes(view), taskId(A, 'secret')), undefined);
    });

    it('gives no task rows for no roots', () => {
      assert.deepEqual(taskNodes([]), []);
    });
  });
});

// The Tasks view asks for every row and its parent by id. Each lookup must not scan the rows again.
describe('TB-30 Tasks view row index (indexTreeNodes)', () => {
  /** `count` labels `task 0`, `task 1`, ... */
  function numbered(count: number, prefix = 'task'): string[] {
    return Array.from({ length: count }, (_, i) => `${prefix} ${i}`);
  }

  /** One folder with `rows` tasks, so the rows sit at the root. */
  function flatView(rows: number): TaskView {
    return viewOf({ entries: makeEntries(A, numbered(rows)) });
  }

  /** `folders` folders with `perFolder` tasks each, so every folder gets a group row. */
  function groupedView(folders: number, perFolder: number): TaskView {
    const infos: FolderInfo[] = Array.from({ length: folders }, (_, i) => ({ key: `file:///ws/f${i}`, name: `folder ${i}`, kind: 'folder' }));
    return viewOf({ folders: infos, entries: infos.flatMap((folder) => makeEntries(folder.key, numbered(perFolder))) });
  }

  /** Every row id the view shows, each group row followed by its task rows, in view order. */
  function expectedRowIds(view: TaskView): string[] {
    return buildTreeNodes(view).flatMap((node) => (node.kind === 'group' ? [node.id, ...ids(node.children)] : [node.id]));
  }

  /** How many identity reads a full enumeration made. */
  interface Reads {
    count: number;
  }

  /** Makes `property` of `target` a getter that counts each read. */
  function countReads<T extends object>(target: T, property: keyof T & string, reads: Reads): T {
    const value: unknown = target[property];
    return Object.defineProperty(target, property, {
      get: () => {
        reads.count++;
        return value;
      },
      enumerable: true,
    });
  }

  /** A copy of a task row whose id, and the id of its entry, count their reads. */
  function countedTask(node: TaskNode, reads: Reads): TaskNode {
    const entry = countReads({ ...node.task.entry }, 'id', reads);
    return countReads({ ...node, task: { ...node.task, entry } }, 'id', reads);
  }

  /** A copy of the rows whose ids, entry ids and group children count their reads. */
  function countedRoots(roots: readonly TreeNode[], reads: Reads): TreeNode[] {
    return roots.map((node): TreeNode => {
      if (node.kind === 'task') {
        return countedTask(node, reads);
      }
      const group: GroupNode = { ...node, children: node.children.map((child) => countedTask(child, reads)) };
      return countReads(countReads(group, 'id', reads), 'children', reads);
    });
  }

  /**
   * Indexes the rows of `view` and looks up every row and its parent once, as the tree does on a full render.
   * Returns the identity reads the index and its lookups made.
   */
  function fullEnumerationReads(view: TaskView): number {
    const plain = buildTreeNodes(view);
    const rowIds = expectedRowIds(view);
    const reads: Reads = { count: 0 };
    const index = indexTreeNodes(countedRoots(plain, reads));
    for (const id of rowIds) {
      assert.ok(index.find(id), `the index should find ${id}`);
      index.parentOf(id);
    }
    return reads.count;
  }

  /** Fails unless doubling the rows less than triples the reads. */
  function assertLinear(small: number, large: number): void {
    const ratio = large / small;
    assert.ok(ratio < 3, `identity reads went from ${small} to ${large} (x${ratio.toFixed(2)})`);
  }

  describe('lookup', () => {
    it('TB-30 finds every task row of a flat view by its id', () => {
      const roots = buildTreeNodes(flatView(5));
      const index = indexTreeNodes(roots);
      for (const node of roots) {
        assert.equal(index.find(node.id), node, node.id);
      }
    });

    it('TB-30 finds every group row of a grouped view by its id', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      const index = indexTreeNodes(groups);
      for (const group of groups) {
        assert.equal(index.find(group.id), group, group.id);
      }
    });

    it('TB-30 finds every task row under a group by the task id', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      const index = indexTreeNodes(groups);
      for (const child of groups.flatMap((group) => group.children)) {
        assert.equal(index.find(child.id), child, child.id);
      }
    });

    it('TB-30 finds a row whose label has unicode and a bar', () => {
      const label = 'Сборка | 🚀 「ビルド」';
      const roots = buildTreeNodes(viewOf({ folders: [FOLDER_A, FOLDER_B], entries: [makeEntry(A, label, 0), makeEntry(B, 'serve', 0)] }));
      assert.equal(indexTreeNodes(roots).find(taskId(A, label))?.id, taskId(A, label));
    });

    it('TB-30 finds nothing for a row the view no longer has', () => {
      const index = indexTreeNodes(buildTreeNodes(threeGroupView()));
      assert.equal(index.find(taskId(A, 'gone')), undefined);
    });

    it('TB-30 finds nothing for the group row of a folder the view no longer shows', () => {
      const before = groupsOf(buildTreeNodes(threeGroupView()));
      const workspaceGroup = before.find((group) => group.folderKey === W);
      assert.ok(workspaceGroup);
      const after = viewOf({ folders: [FOLDER_A, FOLDER_B], entries: [makeEntry(A, 'build', 0), makeEntry(B, 'serve', 0)] });
      assert.equal(indexTreeNodes(buildTreeNodes(after)).find(workspaceGroup.id), undefined);
    });

    it('TB-30 finds nothing for a hidden task', () => {
      const view = viewOf({ entries: [makeEntry(A, 'build', 0), makeEntry(A, 'secret', 1, { hidden: true })] });
      assert.equal(indexTreeNodes(buildTreeNodes(view)).find(taskId(A, 'secret')), undefined);
    });

    it('TB-30 finds nothing for the empty id', () => {
      assert.equal(indexTreeNodes(buildTreeNodes(threeGroupView())).find(''), undefined);
    });

    it('TB-30 finds nothing in a view with no rows', () => {
      const index = indexTreeNodes([]);
      assert.deepEqual([index.find(taskId(A, 'build')), index.parentOf(taskId(A, 'build'))], [undefined, undefined]);
    });
  });

  describe('parents', () => {
    it('TB-30 gives each task row of a grouped view the id of its group row', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      const index = indexTreeNodes(groups);
      for (const group of groups) {
        assert.deepEqual(
          group.children.map((child) => index.parentOf(child.id)),
          group.children.map(() => group.id),
        );
      }
    });

    it('TB-30 gives a group row no parent', () => {
      const groups = groupsOf(buildTreeNodes(threeGroupView()));
      const index = indexTreeNodes(groups);
      assert.deepEqual(
        groups.map((group) => index.parentOf(group.id)),
        groups.map(() => undefined),
      );
    });

    it('TB-30 gives a task row at the root of a flat view no parent', () => {
      const roots = buildTreeNodes(flatView(3));
      const index = indexTreeNodes(roots);
      assert.deepEqual(
        roots.map((node) => index.parentOf(node.id)),
        [undefined, undefined, undefined],
      );
    });

    it('TB-30 gives a row the view no longer has no parent', () => {
      const index = indexTreeNodes(buildTreeNodes(threeGroupView()));
      assert.equal(index.parentOf(taskId(B, 'gone')), undefined);
    });
  });

  describe('order', () => {
    it('TB-30 keeps the row order of the task list when the tree is walked through the index', () => {
      const view = threeGroupView();
      const roots = buildTreeNodes(view);
      const index = indexTreeNodes(roots);
      // A group row stands for its folder key here, so the expected list comes from the view alone.
      const walked = roots.flatMap((root) => {
        const found = index.find(root.id);
        return found?.kind === 'group' ? [found.folderKey, ...ids(found.children)] : [found?.id ?? '(missing)'];
      });
      const fromView = view.groups.flatMap((group) => [group.folder.key, ...groupItems(group).map((item) => item.entry.id)]);
      assert.deepEqual(walked, fromView);
    });

    it('TB-30 keeps the row order of a flat view when the tree is walked through the index', () => {
      const view = flatView(6);
      const roots = buildTreeNodes(view);
      const index = indexTreeNodes(roots);
      assert.deepEqual(
        roots.map((root) => index.find(root.id)?.id),
        allItems(view).map((item) => item.entry.id),
      );
    });
  });

  describe('work per full render', () => {
    it('TB-30 reads row ids about twice as often when a flat view doubles its rows', () => {
      assertLinear(fullEnumerationReads(flatView(500)), fullEnumerationReads(flatView(1000)));
    });

    it('TB-30 reads row ids about twice as often when a grouped view doubles its folders', () => {
      assertLinear(fullEnumerationReads(groupedView(40, 12)), fullEnumerationReads(groupedView(80, 12)));
    });

    it('TB-30 reads row ids about twice as often when a grouped view doubles the tasks of each folder', () => {
      assertLinear(fullEnumerationReads(groupedView(4, 150)), fullEnumerationReads(groupedView(4, 300)));
    });

    it('TB-30 counts the same reads for the same view', () => {
      assert.equal(fullEnumerationReads(groupedView(5, 20)), fullEnumerationReads(groupedView(5, 20)));
    });
  });
});
