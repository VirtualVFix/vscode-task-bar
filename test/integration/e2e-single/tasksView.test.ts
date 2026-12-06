// The Tasks view in the `single` config: one project, so the task rows sit at the root with no group rows.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { taskId } from '../../../src/model';
import { folderNamed, keyOf, openTasksView, tasksViewOf, treeChildren, treeItemOf, treeLabels, useE2e, waitFor } from '../e2e/helpers';

/** Where the tests turn the view on: user settings, so no fixture file changes. */
const TARGET = vscode.ConfigurationTarget.Global;

describe('e2e single folder: the Tasks view', () => {
  const e2e = useE2e();

  it('lists the task rows at the root, in the order of the task list', async () => {
    const { services, ui } = e2e().extension;
    const group = services.view.groups[0];
    assert.ok(group, 'precondition: the view has a group');
    assert.deepEqual(
      await treeChildren(tasksViewOf(ui)),
      [...group.pinned, ...group.unpinned].map((item) => item.entry.id),
    );
  });

  it('has no group rows', async () => {
    const handle = tasksViewOf(e2e().extension.ui);
    const contextValues = await Promise.all((await treeChildren(handle)).map(async (id) => (await treeItemOf(handle, id)).contextValue));
    assert.deepEqual(
      contextValues.filter((value) => !(value ?? '').startsWith('taskBar.task.')),
      [],
    );
  });

  it('labels the rows like the task list: build, all tests, test, long, misplaced pin', async () => {
    const handle = tasksViewOf(e2e().extension.ui);
    assert.deepEqual(await treeLabels(handle, await treeChildren(handle)), ['build', 'all tests', 'test', 'long', 'misplaced pin']);
  });

  it('gives a root row no parent', async () => {
    const handle = tasksViewOf(e2e().extension.ui);
    assert.equal(await handle.provider.getParent(taskId(keyOf(folderNamed('alpha')), 'test')), undefined);
  });

  it('shows the Tasks view once taskBar.view.enabled is on, and hides it once it is off', async () => {
    const context = e2e();
    const handle = tasksViewOf(context.extension.ui);
    await context.settings.set('view.enabled', true, TARGET);
    await openTasksView(handle);
    await context.settings.set('view.enabled', false, TARGET);
    await waitFor(() => !handle.treeView.visible, 'the Tasks view should hide once the setting is off');
  });
});
