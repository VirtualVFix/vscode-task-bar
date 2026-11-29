import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { TaskBarServices } from '../../../src/contracts';
import type { TaskView } from '../../../src/model';
import { taskId, WORKSPACE_GROUP_NAME } from '../../../src/model';
import {
  folderNamed,
  keyOf,
  openFixtureFile,
  openTaskList,
  uiButtonIds,
  useE2e,
  viewButtonIds,
  waitForView,
} from './helpers';

/** Names of the view's groups, in list order. */
const groupNames = (view: TaskView) => view.groups.map((g) => g.folder.name);

/** Waits for the three groups of `scope: all`, the fixture's default. */
function waitForAllGroups(services: TaskBarServices): Promise<TaskView> {
  return waitForView(services, (v) => v.settings.scope === 'all' && v.groups.length === 3, 'three groups in scope all');
}

/** Waits until `scope: current` puts the folder named `name` first. */
function waitForCurrentGroup(services: TaskBarServices, name: string, message: string): Promise<TaskView> {
  return waitForView(services, (v) => v.settings.scope === 'current' && v.groups[0]?.folder.name === name, message);
}

describe('e2e: groups in a multi-folder workspace', () => {
  const e2e = useE2e();

  it('groups the list by folder, alpha then beta, then the Workspace group', async () => {
    const view = await waitForAllGroups(e2e().extension.services);
    assert.deepEqual(groupNames(view), ['alpha', 'beta', WORKSPACE_GROUP_NAME]);
    assert.equal(view.showGroupHeaders, true);
  });

  it('labels the QuickPick separators with the folder names in group order', async () => {
    const { services, ui } = e2e().extension;
    await waitForAllGroups(services);
    const quickPick = await openTaskList(ui);
    const separators = quickPick.items.filter((item) => item.type === 'separator');
    assert.deepEqual(
      separators.map((s) => s.label),
      ['alpha', 'beta', WORKSPACE_GROUP_NAME, ''],
      'one separator per group, then the unlabeled one before "Run Task..."',
    );
    const last = quickPick.items[quickPick.items.length - 1];
    assert.equal(last?.type, 'runTask');
  });

  it('keeps group headers with scope current, since the Workspace group makes two groups', async () => {
    const { extension, settings } = e2e();
    await settings.set('scope', 'current', vscode.ConfigurationTarget.Workspace);
    // With no editor the current folder falls back to alpha, so start on beta to prove the alpha editor is followed.
    await openFixtureFile('beta', 'src', 'other.txt');
    await waitForCurrentGroup(extension.services, 'beta', 'beta should be the current group first');
    await openFixtureFile('alpha', 'src', 'main.txt');
    const expected = ['alpha', WORKSPACE_GROUP_NAME].join('|');
    const view = await waitForView(
      extension.services,
      (v) => v.settings.scope === 'current' && groupNames(v).join('|') === expected,
      'scope current should show alpha and Workspace',
    );
    assert.equal(view.showGroupHeaders, true);
  });

  it('switches to beta and the Workspace group when a beta file becomes active', async () => {
    const { extension, settings } = e2e();
    await settings.set('scope', 'current', vscode.ConfigurationTarget.Workspace);
    await openFixtureFile('alpha', 'src', 'main.txt');
    await waitForCurrentGroup(extension.services, 'alpha', 'alpha should be the current group first');
    await openFixtureFile('beta', 'src', 'other.txt');
    const view = await waitForCurrentGroup(extension.services, 'beta', 'beta should become the current group');
    assert.deepEqual(groupNames(view), ['beta', WORKSPACE_GROUP_NAME]);
  });

  it('switches back to alpha and the Workspace group when an alpha file becomes active again', async () => {
    const { extension, settings } = e2e();
    await settings.set('scope', 'current', vscode.ConfigurationTarget.Workspace);
    await openFixtureFile('beta', 'src', 'other.txt');
    await waitForCurrentGroup(extension.services, 'beta', 'beta should be the current group first');
    await openFixtureFile('alpha', 'src', 'main.txt');
    const view = await waitForCurrentGroup(extension.services, 'alpha', 'alpha should become the current group again');
    assert.deepEqual(groupNames(view), ['alpha', WORKSPACE_GROUP_NAME]);
  });

  it("keeps alpha's pinned buttons while beta is the current folder", async () => {
    const { extension, settings } = e2e();
    const alpha = keyOf(folderNamed('alpha'));
    const pinnedInAlpha = [taskId(alpha, 'build'), taskId(alpha, 'Run whole test suite')];
    await settings.set('scope', 'current', vscode.ConfigurationTarget.Workspace);
    await openFixtureFile('beta', 'src', 'other.txt');
    const view = await waitForCurrentGroup(extension.services, 'beta', 'beta should be the current group');
    for (const id of pinnedInAlpha) {
      assert.ok(viewButtonIds(view).includes(id), `the view should keep a button for ${id}`);
      assert.ok(uiButtonIds(extension.ui).includes(id), `the status bar should keep a button for ${id}`);
    }
  });
});
