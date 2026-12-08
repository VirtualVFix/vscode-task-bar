// The tree data of the Tasks view on fake services. The real `taskBar.tasks` view belongs to the activated extension,
// so these tests build the provider directly and never register a second tree view.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, TASKS_VIEW_ID } from '../../../src/constants';
import { emptyView, type TaskItem, type TaskView } from '../../../src/model';
import { createCommandHandlers, type CommandHandler } from '../../../src/ui/commands';
import { TaskList } from '../../../src/ui/quickPick';
import { TasksTreeProvider } from '../../../src/ui/tasksView';
import { buildTreeNodes } from '../../../src/ui/treeNodes';
import { ALPHA, BETA, group, item, pinnedItem, view } from './builders';
import { FakeServices, type FakeServicesOptions } from './fakeServices';
import { closeQuickOpen, delay } from './helpers';

const lint = pinnedItem('lint', { name: '$(beaker) Lint', detail: 'Lint alpha' });
const build = item('build', { name: 'Build', detail: 'Build alpha', icon: { id: 'tools', color: 'terminal.ansiGreen' } });
const watch = pinnedItem('watch', { folder: BETA, name: 'Watch', pinSource: 'comment', icon: { id: 'eye' } });
const test = item('test', { folder: BETA, name: 'Test' });

/** Two groups: alpha with a state pin, beta with a comment pin. */
const sample = view({ groups: [group(ALPHA, [lint], [build]), group(BETA, [watch], [test])], buttons: [lint, watch] });

/** One group, so no group rows. */
const single = view({ groups: [group(ALPHA, [lint], [build])], buttons: [lint] });

/** Long enough for a promise that isn't waiting on anything to settle. */
const SETTLE_MS = 50;

/** The ids of the group rows of `taskView`, in order. */
function groupIds(taskView: TaskView): string[] {
  return buildTreeNodes(taskView).flatMap((node) => (node.kind === 'group' ? [node.id] : []));
}

/** The id of the group row of `taskView` at `index`. Fails the test when there is none. */
function groupId(taskView: TaskView, index: number): string {
  const id = groupIds(taskView)[index];
  assert.ok(id, `the view should have a group row at ${index}`);
  return id;
}

/** The text of a tree item label, whichever form it takes. */
function labelText(treeItem: vscode.TreeItem): string | undefined {
  const label = treeItem.label;
  return typeof label === 'string' ? label : label?.label;
}

/** The text of a tree item tooltip, whichever form it takes. */
function tooltipText(treeItem: vscode.TreeItem): string {
  const tooltip = treeItem.tooltip;
  return typeof tooltip === 'string' ? tooltip : (tooltip?.value ?? '');
}

/** The ThemeIcon of a tree item. Fails the test when the icon is missing or of another kind. */
function themeIcon(treeItem: vscode.TreeItem): vscode.ThemeIcon {
  const icon = treeItem.iconPath;
  assert.ok(icon instanceof vscode.ThemeIcon, `expected a ThemeIcon, got ${JSON.stringify(icon)}`);
  return icon;
}

/** `item` running, as the core shows it. */
function running(task: TaskItem): TaskItem {
  return { ...task, running: true };
}

describe('ui tasks view (TasksTreeProvider)', () => {
  let fake = new FakeServices();
  let provider: TasksTreeProvider | undefined;
  let list: TaskList | undefined;

  /** A provider on fresh fake services that start with `initial`. */
  function create(initial: TaskView = sample, options: FakeServicesOptions = {}): TasksTreeProvider {
    fake = new FakeServices(initial, options);
    provider = new TasksTreeProvider(fake);
    return provider;
  }

  /** The command handlers the real extension registers, on the same fake services. */
  function handlers(): Record<string, CommandHandler> {
    list = new TaskList(fake);
    return createCommandHandlers({ services: fake, list });
  }

  /** Runs the handler of `command` with `args`, as VS Code would for a click or an inline button. */
  async function execute(command: string, args: readonly unknown[]): Promise<void> {
    const handler = handlers()[command];
    assert.ok(handler, `no handler for ${command}`);
    await handler(...args);
  }

  /** The tree item of `id`, awaited. */
  async function treeItem(target: TasksTreeProvider, id: string): Promise<vscode.TreeItem> {
    return target.getTreeItem(id);
  }

  /** The children of `id` (the roots for undefined), never null. */
  async function children(target: TasksTreeProvider, id?: string): Promise<string[]> {
    return (await target.getChildren(id)) ?? [];
  }

  afterEach(async () => {
    provider?.dispose();
    provider = undefined;
    list?.dispose();
    list = undefined;
    fake.dispose();
    fake = new FakeServices();
    await closeQuickOpen();
  });

  it('uses the view id taskBar.tasks', () => {
    assert.equal(TASKS_VIEW_ID, 'taskBar.tasks');
  });

  describe('rows', () => {
    it('lists one root row per group when the view has group headers', async () => {
      const target = create();
      assert.deepEqual(await children(target), groupIds(sample));
      assert.equal(groupIds(sample).length, 2);
    });

    it('labels the group rows with the folder names, in view order', async () => {
      const target = create();
      const labels = await Promise.all((await children(target)).map(async (id) => labelText(await treeItem(target, id))));
      assert.deepEqual(labels, ['alpha', 'beta']);
    });

    it('lists the task rows of a group under its row, pinned first', async () => {
      const target = create();
      assert.deepEqual(await children(target, groupId(sample, 0)), [lint.entry.id, build.entry.id]);
      assert.deepEqual(await children(target, groupId(sample, 1)), [watch.entry.id, test.entry.id]);
    });

    it('lists the task rows at the root when there is one group', async () => {
      const target = create(single);
      assert.deepEqual(await children(target), [lint.entry.id, build.entry.id]);
    });

    it('lists no rows for a view with no tasks', async () => {
      const target = create(emptyView());
      assert.deepEqual(await children(target), []);
    });

    it('gives a task row no children', async () => {
      const target = create();
      assert.deepEqual(await children(target, build.entry.id), []);
    });

    it('gives an unknown id no children', async () => {
      const target = create();
      assert.deepEqual(await children(target, 'file:///work/alpha|nope'), []);
    });

    it('gives a task row its group row as parent', async () => {
      const target = create();
      assert.equal(await target.getParent(test.entry.id), groupId(sample, 1));
    });

    it('gives a group row no parent', async () => {
      const target = create();
      assert.equal(await target.getParent(groupId(sample, 0)), undefined);
    });

    it('gives a root task row no parent when there is one group', async () => {
      const target = create(single);
      assert.equal(await target.getParent(build.entry.id), undefined);
    });
  });

  describe('row lookup across view changes (TB-30)', () => {
    /** `count` unpinned tasks in `owner`, named so their order is easy to read. */
    function manyItems(owner: typeof ALPHA, count: number): TaskItem[] {
      return Array.from({ length: count }, (_, i) => item(`${owner.name} task ${String(i).padStart(4, '0')}`, { folder: owner }));
    }

    const bigAlpha = manyItems(ALPHA, 400);
    const bigBeta = manyItems(BETA, 400);
    const big = view({ groups: [group(ALPHA, [], bigAlpha), group(BETA, [], bigBeta)] });

    /** `taskView` with every group's unpinned rows in reverse order. */
    function reversed(taskView: TaskView): TaskView {
      return view({ groups: taskView.groups.map((g) => group(g.folder, g.pinned, [...g.unpinned].reverse())) });
    }

    it('TB-30: lists every row of two large groups in view order', async () => {
      const target = create(big);
      assert.deepEqual(await children(target), groupIds(big));
      assert.deepEqual(await children(target, groupId(big, 0)), bigAlpha.map((i) => i.entry.id));
      assert.deepEqual(await children(target, groupId(big, 1)), bigBeta.map((i) => i.entry.id));
    });

    it('TB-30: gives every row of two large groups its own group row as parent', async () => {
      const target = create(big);
      const parents = await Promise.all([...bigAlpha, ...bigBeta].map(async (i) => target.getParent(i.entry.id)));
      assert.deepEqual(parents, [...bigAlpha.map(() => groupId(big, 0)), ...bigBeta.map(() => groupId(big, 1))]);
    });

    it('TB-30: lists the rows in the new order after a view change reorders them', async () => {
      const target = create(big);
      await children(target, groupId(big, 0));
      const next = reversed(big);
      fake.setView(next);
      assert.deepEqual(await children(target, groupId(next, 0)), [...bigAlpha].reverse().map((i) => i.entry.id));
    });

    it('TB-30: gives a row the new view dropped a bare item with no command, no menu and no parent', async () => {
      const target = create();
      // Looks the row up first, so whatever the provider keeps for the old view exists.
      await treeItem(target, build.entry.id);
      await target.getParent(build.entry.id);
      fake.setView(view({ groups: [group(ALPHA, [lint], []), group(BETA, [watch], [test])] }));
      const row = await treeItem(target, build.entry.id);
      assert.equal(row.command, undefined);
      assert.equal(row.contextValue, undefined);
      assert.equal(await target.getParent(build.entry.id), undefined);
      assert.deepEqual(await children(target, build.entry.id), []);
    });

    it('TB-30: gives a group row the new view dropped no children', async () => {
      const target = create();
      const gone = groupId(sample, 1);
      await children(target, gone);
      fake.setView(single);
      assert.deepEqual(await children(target, gone), []);
    });

    it('TB-30: gives a task row that moved to the root no parent after the view change', async () => {
      const target = create();
      assert.equal(await target.getParent(build.entry.id), groupId(sample, 0));
      fake.setView(single);
      assert.equal(await target.getParent(build.entry.id), undefined);
    });

    it('TB-30: gives a row the new view still has its new item, not the old one', async () => {
      const target = create();
      await treeItem(target, build.entry.id);
      const pinnedBuild: TaskItem = { ...build, pinned: true, pinSource: 'state' };
      fake.setView(view({ groups: [group(ALPHA, [lint, pinnedBuild], []), group(BETA, [watch], [test])] }));
      const row = await treeItem(target, build.entry.id);
      assert.equal(row.contextValue, 'taskBar.task.pinned');
      assert.deepEqual(row.command?.arguments, [build.entry.id]);
    });
  });

  describe('group row', () => {
    it('shows the folder name, expanded, with the taskBar.group contextValue and its id', async () => {
      const target = create();
      const id = groupId(sample, 0);
      const row = await treeItem(target, id);
      assert.equal(labelText(row), 'alpha');
      assert.equal(row.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
      assert.equal(row.contextValue, 'taskBar.group');
      assert.equal(row.id, id);
    });
  });

  describe('task row', () => {
    it('shows the task name as its label', async () => {
      assert.equal(labelText(await treeItem(create(), build.entry.id)), 'Build');
    });

    it('drops $(icon) syntax from the label', async () => {
      assert.equal(labelText(await treeItem(create(), lint.entry.id)), 'Lint');
    });

    it('shows the detail as its description', async () => {
      assert.equal((await treeItem(create(), build.entry.id)).description, 'Build alpha');
    });

    it('has no description without a detail', async () => {
      const description = (await treeItem(create(), test.entry.id)).description;
      assert.ok(description === undefined || description === false || description === '', `description ${String(description)}`);
    });

    it('puts the name and the detail in the tooltip', async () => {
      const tooltip = tooltipText(await treeItem(create(), build.entry.id));
      assert.ok(tooltip.includes('Build'), tooltip);
      assert.ok(tooltip.includes('Build alpha'), tooltip);
    });

    it('draws the task icon in its color', async () => {
      const icon = themeIcon(await treeItem(create(), build.entry.id));
      assert.equal(icon.id, 'tools');
      assert.deepEqual(icon.color, new vscode.ThemeColor('terminal.ansiGreen'));
    });

    it('draws an icon without a color in the theme color', async () => {
      const icon = themeIcon(await treeItem(create(), watch.entry.id));
      assert.equal(icon.id, 'eye');
      assert.equal(icon.color, undefined);
    });

    it('draws no icon for a task without one', async () => {
      assert.equal((await treeItem(create(), test.entry.id)).iconPath, undefined);
    });

    it('has no children to expand', async () => {
      assert.equal((await treeItem(create(), build.entry.id)).collapsibleState ?? vscode.TreeItemCollapsibleState.None, vscode.TreeItemCollapsibleState.None);
    });

    it('uses the task id as the row id', async () => {
      assert.equal((await treeItem(create(), test.entry.id)).id, test.entry.id);
    });

    it('marks an unpinned row taskBar.task.unpinned', async () => {
      assert.equal((await treeItem(create(), build.entry.id)).contextValue, 'taskBar.task.unpinned');
    });

    it('marks a row pinned from the UI taskBar.task.pinned', async () => {
      assert.equal((await treeItem(create(), lint.entry.id)).contextValue, 'taskBar.task.pinned');
    });

    it('marks a row pinned by a comment taskBar.task.commentPin', async () => {
      assert.equal((await treeItem(create(), watch.entry.id)).contextValue, 'taskBar.task.commentPin');
    });

    it('gives screen readers the name without icon ids and the detail', async () => {
      assert.equal((await treeItem(create(), lint.entry.id)).accessibilityInformation?.label, 'Lint, Lint alpha');
    });
  });

  describe('click and row buttons', () => {
    it('runs taskBar.runTask with the task id on a click', async () => {
      const command = (await treeItem(create(), build.entry.id)).command;
      assert.equal(command?.command, COMMANDS.runTask);
      assert.deepEqual(command?.arguments, [build.entry.id]);
      assert.ok((command?.title ?? '').trim() !== '', 'the click command should have a title');
    });

    it('runs the clicked task through the same handler as the menu', async () => {
      const command = (await treeItem(create(), test.entry.id)).command;
      assert.ok(command, 'the row should have a click command');
      await execute(command.command, command.arguments ?? []);
      assert.deepEqual(fake.idsFor('run'), [test.entry.id]);
    });

    it('runs nothing on a click of a group row', async () => {
      const row = await treeItem(create(), groupId(sample, 0));
      assert.equal(row.command, undefined);
    });

    it('goes to the definition of a row with the row id, as its inline button passes it', async () => {
      create();
      await execute(COMMANDS.goToDefinition, [test.entry.id]);
      assert.deepEqual(fake.idsFor('goToDefinition'), [test.entry.id]);
    });

    it('pins an unpinned row with the row id', async () => {
      create();
      await execute(COMMANDS.pinItem, [build.entry.id]);
      assert.deepEqual(fake.idsFor('pin'), [build.entry.id]);
    });

    it('unpins a row pinned from the UI with the row id', async () => {
      create();
      await execute(COMMANDS.unpinItem, [lint.entry.id]);
      assert.deepEqual(fake.idsFor('unpin'), [lint.entry.id]);
    });

    it('opens the pin comment of a comment-pinned row with the row id', async () => {
      create();
      await execute(COMMANDS.revealPinComment, [watch.entry.id]);
      assert.deepEqual(fake.idsFor('revealPinComment'), [watch.entry.id]);
      assert.deepEqual(fake.idsFor('unpin'), []);
    });

    it('refreshes the services with the title button', async () => {
      create();
      await execute(COMMANDS.refresh, []);
      assert.deepEqual(fake.calls, [{ method: 'refresh' }]);
    });
  });

  describe('a row the view no longer has', () => {
    it('gets a bare item with its id and the task label after the first |, and no command', async () => {
      const row = await treeItem(create(), 'file:///work/alpha|old|task');
      assert.equal(row.id, 'file:///work/alpha|old|task');
      assert.equal(labelText(row), 'old|task');
      assert.equal(row.command, undefined);
      assert.equal(row.contextValue, undefined);
    });

    it('gets an empty label for a group id', async () => {
      // `single` has no group rows, so the group row of `sample` is gone.
      const gone = groupId(sample, 0);
      const row = await treeItem(create(single), gone);
      assert.equal(row.id, gone);
      assert.equal(labelText(row), '');
      assert.equal(row.command, undefined);
      assert.equal(row.contextValue, undefined);
    });
  });

  describe('updates', () => {
    it('fires a change of the whole tree when the view changes', async () => {
      const target = create();
      const fired: unknown[] = [];
      target.onDidChangeTreeData((element) => fired.push(element));
      fake.setView(single);
      assert.deepEqual(fired, [undefined]);
    });

    it('fires once for each view change', () => {
      const target = create();
      let count = 0;
      target.onDidChangeTreeData(() => (count += 1));
      fake.setView(single);
      fake.setView(sample);
      assert.equal(count, 2);
    });

    it('shows the new rows after a view change', async () => {
      const target = create();
      fake.setView(single);
      assert.deepEqual(await children(target), [lint.entry.id, build.entry.id]);
    });

    it('drops a row the new view no longer has', async () => {
      const target = create();
      fake.setView(view({ groups: [group(ALPHA, [lint], []), group(BETA, [watch], [test])] }));
      assert.deepEqual(await children(target, groupId(sample, 0)), [lint.entry.id]);
    });

    it('spins the icon of a task once the view says it runs', async () => {
      const target = create();
      fake.setView(view({ groups: [group(ALPHA, [lint], [running(build)]), group(BETA, [watch], [test])] }));
      assert.equal(themeIcon(await treeItem(target, build.entry.id)).id, 'tools~spin');
    });

    it('gives a running task without an icon a spinning sync icon', async () => {
      const target = create();
      fake.setView(view({ groups: [group(ALPHA, [lint], [build]), group(BETA, [watch], [running(test)])] }));
      assert.equal(themeIcon(await treeItem(target, test.entry.id)).id, 'sync~spin');
    });

    it('stops the spin once the view says the task ended', async () => {
      const target = create(view({ groups: [group(ALPHA, [lint], [running(build)]), group(BETA, [watch], [test])] }));
      fake.setView(sample);
      assert.equal(themeIcon(await treeItem(target, build.entry.id)).id, 'tools');
    });

    it('changes the pin buttons of a row once the view says it is pinned', async () => {
      const target = create();
      const pinnedBuild: TaskItem = { ...build, pinned: true, pinSource: 'state' };
      fake.setView(view({ groups: [group(ALPHA, [lint, pinnedBuild], []), group(BETA, [watch], [test])] }));
      assert.equal((await treeItem(target, build.entry.id)).contextValue, 'taskBar.task.pinned');
    });

    it('stops firing after dispose', () => {
      const target = create();
      let count = 0;
      target.onDidChangeTreeData(() => (count += 1));
      target.dispose();
      fake.setView(single);
      assert.equal(count, 0);
    });

    it('leaves the services working after dispose', () => {
      const target = create();
      target.dispose();
      let views = 0;
      fake.onDidChangeView(() => (views += 1));
      fake.setView(single);
      assert.equal(views, 1);
    });
  });

  describe('before the first load ends', () => {
    it('waits for ready before it gives the root rows', async () => {
      const target = create(emptyView(), { deferReady: true });
      let settled = false;
      const pending = target.getChildren(undefined);
      void Promise.resolve(pending).then(
        () => (settled = true),
        () => (settled = true),
      );
      await delay(SETTLE_MS);
      assert.equal(settled, false, 'the root rows should wait for ready');
      fake.finishLoad(sample);
      assert.deepEqual((await pending) ?? [], groupIds(sample));
    });

    it('gives the rows of the loaded view, not the empty one it started with', async () => {
      const target = create(emptyView(), { deferReady: true });
      const pending = target.getChildren(undefined);
      fake.setViewSilently(single);
      fake.resolveReady();
      assert.deepEqual((await pending) ?? [], [lint.entry.id, build.entry.id]);
    });

    it('still gives the current rows when the first load failed', async () => {
      const target = create(single, { rejectReady: new Error('load failed') });
      assert.deepEqual(await children(target), [lint.entry.id, build.entry.id]);
    });
  });
});
