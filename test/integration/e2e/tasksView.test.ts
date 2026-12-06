// The Tasks view of the real extension on the two-folder fixture: the setting shows and hides it without a reload, its
// rows follow the real view, its click and buttons run the real commands, and the status bar stays the same.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, STATE_KEYS } from '../../../src/constants';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import type { TaskBarUi } from '../../../src/ui';
import {
  activeEditorOn,
  cursorOnLine,
  findLine,
  focusTasksView,
  folderNamed,
  keyOf,
  openTasksView,
  readFileText,
  sleep,
  tasksJsonUri,
  tasksViewOf,
  treeChildren,
  treeItemOf,
  treeLabel,
  treeLabels,
  uiButtonIds,
  useE2e,
  viewItem,
  viewItems,
  waitFor,
  waitForView,
  watchTask,
  type E2eContext,
} from './helpers';

const alphaId = (label: string) => taskId(keyOf(folderNamed('alpha')), label);
const betaId = (label: string) => taskId(keyOf(folderNamed('beta')), label);

/** Where the tests turn the view on: user settings, so no fixture file changes. */
const TARGET = vscode.ConfigurationTarget.Global;

/** How long a test waits to be sure VS Code did not show the view. */
const NOT_SHOWN_MS = 1000;

/** What a status bar item shows and does, in a form `deepEqual` can compare. */
function itemSnapshot(item: vscode.StatusBarItem): Record<string, unknown> {
  return {
    id: item.id,
    name: item.name,
    alignment: item.alignment,
    priority: item.priority,
    text: item.text,
    tooltip: typeof item.tooltip === 'string' ? item.tooltip : item.tooltip?.value,
    color: JSON.stringify(item.color),
    backgroundColor: JSON.stringify(item.backgroundColor),
    command: JSON.stringify(item.command),
    accessibility: item.accessibilityInformation?.label,
  };
}

/** Every item Task Bar has in the status bar: the main item, then the buttons in order. */
function statusBarSnapshot(ui: TaskBarUi): Record<string, unknown> {
  const main = ui.statusBar.mainItem;
  return {
    main: main ? itemSnapshot(main) : undefined,
    buttons: ui.statusBar.buttons.map((button) => ({ taskId: button.taskId, ...itemSnapshot(button.item) })),
  };
}

/** The id of the group row labeled `label`. Fails the test when there is none. */
async function groupRow(context: E2eContext, label: string): Promise<string> {
  const handle = tasksViewOf(context.extension.ui);
  for (const id of await treeChildren(handle)) {
    if (treeLabel(await treeItemOf(handle, id)) === label) {
      return id;
    }
  }
  return assert.fail(`the Tasks view has no group row ${label}`);
}

/** Every task row id of the Tasks view, group by group. */
async function allTaskRows(context: E2eContext): Promise<string[]> {
  const handle = tasksViewOf(context.extension.ui);
  const roots = await treeChildren(handle);
  const nested = await Promise.all(roots.map((id) => treeChildren(handle, id)));
  return nested.flat();
}

/** The contextValue of the row `id`. */
async function contextValueOf(context: E2eContext, id: string): Promise<string | undefined> {
  return (await treeItemOf(tasksViewOf(context.extension.ui), id)).contextValue;
}

/** Turns the Tasks view on and waits until VS Code shows it. */
async function enableAndOpen(context: E2eContext): Promise<void> {
  await context.settings.set('view.enabled', true, TARGET);
  await openTasksView(tasksViewOf(context.extension.ui));
}

describe('e2e: the Tasks view', () => {
  const e2e = useE2e();

  describe('the setting', () => {
    it('exposes the Tasks view of the real UI as ui.tasksView', () => {
      const handle = tasksViewOf(e2e().extension.ui);
      assert.ok(handle.treeView, 'the UI should hold the tree view it registered');
    });

    it('keeps the Tasks view hidden while taskBar.view.enabled is off', async () => {
      const context = e2e();
      await context.settings.set('view.enabled', false, TARGET);
      await focusTasksView();
      await sleep(NOT_SHOWN_MS);
      assert.equal(tasksViewOf(context.extension.ui).treeView.visible, false);
    });

    it('shows the Tasks view once taskBar.view.enabled is on, without a reload', async () => {
      const context = e2e();
      await enableAndOpen(context);
      assert.equal(tasksViewOf(context.extension.ui).treeView.visible, true);
    });

    it('hides the Tasks view once taskBar.view.enabled is off again, without a reload', async () => {
      const context = e2e();
      await enableAndOpen(context);
      await context.settings.set('view.enabled', false, TARGET);
      const handle = tasksViewOf(context.extension.ui);
      await waitFor(() => !handle.treeView.visible, 'the Tasks view should hide once the setting is off');
    });
  });

  describe('rows', () => {
    it('lists the groups alpha, beta and Workspace, with Workspace last', async () => {
      const handle = tasksViewOf(e2e().extension.ui);
      assert.deepEqual(await treeLabels(handle, await treeChildren(handle)), ['alpha', 'beta', 'Workspace']);
    });

    it('lists the rows of each group in the order of the task list', async () => {
      const context = e2e();
      const handle = tasksViewOf(context.extension.ui);
      const roots = await treeChildren(handle);
      const shown = await Promise.all(roots.map((id) => treeChildren(handle, id)));
      const expected = context.extension.services.view.groups.map((group) => [...group.pinned, ...group.unpinned].map((item) => item.entry.id));
      assert.deepEqual(shown, expected);
    });

    it('lists every task of the task list and no other', async () => {
      const context = e2e();
      const rows = await allTaskRows(context);
      assert.deepEqual([...rows].sort(), viewItems(context.extension.services.view).map((item) => item.entry.id).sort());
    });

    it('never lists the hidden tasks', async () => {
      const rows = await allTaskRows(e2e());
      const hidden = [alphaId('secret'), betaId('hidden by statusbar')].filter((id) => rows.includes(id));
      assert.deepEqual(hidden, []);
    });

    it('lists the comment-pinned tasks first in alpha, with their pin names', async () => {
      const context = e2e();
      const handle = tasksViewOf(context.extension.ui);
      const rows = await treeChildren(handle, await groupRow(context, 'alpha'));
      assert.deepEqual(await treeLabels(handle, rows.slice(0, 2)), ['build', 'all tests']);
    });

    it('shows beta lint without the $(beaker) syntax, with its icon and detail', async () => {
      const row = await treeItemOf(tasksViewOf(e2e().extension.ui), betaId('lint'));
      assert.equal(treeLabel(row), 'lint');
      assert.equal(row.description, 'Lint beta');
      const icon = row.iconPath;
      assert.ok(icon instanceof vscode.ThemeIcon, 'lint should draw the icon written in its name');
      assert.equal(icon.id, 'beaker');
    });

    it('draws the tools icon of alpha build in terminal.ansiGreen', async () => {
      const icon = (await treeItemOf(tasksViewOf(e2e().extension.ui), alphaId('build'))).iconPath;
      assert.ok(icon instanceof vscode.ThemeIcon, 'build should have a ThemeIcon');
      assert.equal(icon.id, 'tools');
      assert.deepEqual(icon.color, new vscode.ThemeColor('terminal.ansiGreen'));
    });

    it('marks the comment pin of ws hello as a comment pin', async () => {
      assert.equal(await contextValueOf(e2e(), taskId(WORKSPACE_FOLDER_KEY, 'workspace hello')), 'taskBar.task.commentPin');
    });
  });

  describe('click and buttons', () => {
    it('runs the task of a clicked row', async () => {
      const row = await treeItemOf(tasksViewOf(e2e().extension.ui), alphaId('test'));
      const command = row.command;
      assert.ok(command, 'the row should have a click command');
      assert.equal(command.command, COMMANDS.runTask);
      const watch = watchTask('test');
      try {
        await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
        const execution = await watch.started;
        assert.equal(execution.task.name, 'test');
        await watch.ended;
      } finally {
        watch.dispose();
      }
    });

    it('pins a row with its pin button: the row turns pinned and a status bar button appears', async () => {
      const context = e2e();
      const { services, ui } = context.extension;
      const id = alphaId('test');
      assert.equal(await contextValueOf(context, id), 'taskBar.task.unpinned', 'precondition: alpha test is unpinned');
      await vscode.commands.executeCommand(COMMANDS.pinItem, id);
      await waitForView(services, (v) => viewItem(v, id)?.pinned === true, 'alpha test should be pinned');
      assert.equal(await contextValueOf(context, id), 'taskBar.task.pinned');
      assert.ok(uiButtonIds(ui).includes(id), 'the status bar should have a button for alpha test');
    });

    it('unpins a row with its unpin button: the row turns unpinned and its button goes', async () => {
      const context = e2e();
      const { services, ui } = context.extension;
      const id = alphaId('test');
      await vscode.commands.executeCommand(COMMANDS.pinItem, id);
      await waitForView(services, (v) => viewItem(v, id)?.pinned === true, 'alpha test should be pinned');
      await vscode.commands.executeCommand(COMMANDS.unpinItem, id);
      await waitForView(services, (v) => viewItem(v, id)?.pinned === false, 'alpha test should be unpinned');
      assert.equal(await contextValueOf(context, id), 'taskBar.task.unpinned');
      assert.ok(!uiButtonIds(ui).includes(id), 'the status bar should drop the button');
    });

    it('opens tasks.json at the label line with the go-to-definition button of a row', async () => {
      const file = tasksJsonUri(folderNamed('alpha'));
      const expected = findLine(await readFileText(file), (line) => /"label":\s*"long"/.test(line), '"label"');
      await vscode.commands.executeCommand(COMMANDS.goToDefinition, alphaId('long'));
      const cursor = await cursorOnLine(file, expected.line, 'the cursor should move to the label line');
      assert.deepEqual({ line: cursor.line, character: cursor.character }, { line: expected.line, character: expected.character });
    });

    it('opens the pin comment with the pin button of a comment-pinned row', async () => {
      const file = tasksJsonUri(folderNamed('alpha'));
      const expected = findLine(await readFileText(file), (line) => line.includes('// @tasks.pin=all tests'), '//');
      await vscode.commands.executeCommand(COMMANDS.revealPinComment, alphaId('Run whole test suite'));
      const cursor = await cursorOnLine(file, expected.line, 'the cursor should move to the pin comment');
      assert.deepEqual({ line: cursor.line, character: cursor.character }, { line: expected.line, character: expected.character });
    });

    it('leaves a comment-pinned row pinned after its pin button', async () => {
      const context = e2e();
      const id = alphaId('Run whole test suite');
      await vscode.commands.executeCommand(COMMANDS.revealPinComment, id);
      await activeEditorOn(tasksJsonUri(folderNamed('alpha')));
      assert.equal(viewItem(context.extension.services.view, id)?.pinSource, 'comment');
      assert.equal(await contextValueOf(context, id), 'taskBar.task.commentPin');
    });

    it('rebuilds the rows with the refresh title button', async () => {
      const context = e2e();
      const id = alphaId('long');
      assert.equal(await contextValueOf(context, id), 'taskBar.task.unpinned', 'precondition: alpha long is unpinned');
      // A pin written to the stored state behind the extension's back shows only after a rebuild.
      const stored = context.extension.memento.get<unknown>(STATE_KEYS.pins);
      const pins = Array.isArray(stored) ? stored.filter((pin): pin is string => typeof pin === 'string') : [];
      await context.extension.memento.update(STATE_KEYS.pins, [...pins, id]);
      await vscode.commands.executeCommand(COMMANDS.refresh);
      assert.equal(await contextValueOf(context, id), 'taskBar.task.pinned');
    });

    it('fires a tree change when the refresh title button rebuilds', async () => {
      const handle = tasksViewOf(e2e().extension.ui);
      let fired = 0;
      const listener = handle.provider.onDidChangeTreeData(() => (fired += 1));
      try {
        await vscode.commands.executeCommand(COMMANDS.refresh);
        await waitFor(() => fired > 0, 'the tree should change after a refresh');
      } finally {
        listener.dispose();
      }
    });
  });

  describe('running state', () => {
    it('spins the icon of a row while its task runs, and stops after it ends', async () => {
      const context = e2e();
      const { services } = context.extension;
      const handle = tasksViewOf(context.extension.ui);
      const id = alphaId('long');
      const watch = watchTask('long');
      try {
        await vscode.commands.executeCommand(COMMANDS.runTask, id);
        await watch.started;
        await waitForView(services, (v) => viewItem(v, id)?.running === true, 'long should be running');
        const icon = (await treeItemOf(handle, id)).iconPath;
        assert.ok(icon instanceof vscode.ThemeIcon, 'a running row should have a ThemeIcon');
        assert.ok(icon.id.endsWith('~spin'), `icon ${icon.id} should spin`);
        await watch.ended;
        await waitForView(services, (v) => viewItem(v, id)?.running === false, 'long should stop running');
        assert.equal((await treeItemOf(handle, id)).iconPath, undefined, 'long has no icon of its own');
      } finally {
        watch.dispose();
      }
    });
  });

  describe('the status bar', () => {
    it('keeps the status bar items the same when the view is turned on and opened', async () => {
      const context = e2e();
      const { services, ui } = context.extension;
      await context.settings.set('view.enabled', false, TARGET);
      await services.refresh();
      const before = statusBarSnapshot(ui);
      assert.ok(ui.statusBar.buttons.length > 0, 'precondition: the fixture has pinned buttons');
      await enableAndOpen(context);
      await services.refresh();
      assert.deepEqual(statusBarSnapshot(ui), before);
    });

    it('keeps the status bar items the same when the view is turned off again', async () => {
      const context = e2e();
      const { services, ui } = context.extension;
      await enableAndOpen(context);
      await services.refresh();
      const before = statusBarSnapshot(ui);
      await context.settings.set('view.enabled', false, TARGET);
      const handle = tasksViewOf(ui);
      await waitFor(() => !handle.treeView.visible, 'the Tasks view should hide once the setting is off');
      await services.refresh();
      assert.deepEqual(statusBarSnapshot(ui), before);
    });
  });
});
