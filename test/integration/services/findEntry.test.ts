import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { TaskBarServices } from '../../../src/contracts';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { alpha, beta, closeAllEditors, Harness, keyOf, openFile } from './helpers';

describe('services: findEntry', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** Opens a file of `folder` and waits until the services see it as the current project. */
  async function makeCurrent(folder: vscode.WorkspaceFolder, file: string): Promise<void> {
    const before = harness.core.viewInputs.length;
    await openFile(vscode.Uri.joinPath(folder.uri, 'src', file));
    await harness.nextInput((input) => input.currentFolderKey === keyOf(folder), `${folder.name} should become the current project`, 3000, before);
  }

  async function loadedWithCurrent(folder: vscode.WorkspaceFolder, file: string): Promise<TaskBarServices> {
    await closeAllEditors();
    const { services } = await harness.startLoaded();
    await makeCurrent(folder, file);
    return services;
  }

  it('finds an entry by its exact id', async () => {
    const { services } = await harness.startLoaded();
    assert.equal(services.findEntry(taskId(keyOf(beta()), 'lint'))?.id, taskId(keyOf(beta()), 'lint'));
  });

  it('finds an entry by label in the current project first', async () => {
    harness.core.extraTasks.set(keyOf(beta()), [{ label: 'build' }]);
    const services = await loadedWithCurrent(beta(), 'other.txt');
    assert.equal(services.findEntry('build')?.id, taskId(keyOf(beta()), 'build'));
  });

  it('follows the current project when it changes', async () => {
    harness.core.extraTasks.set(keyOf(beta()), [{ label: 'build' }]);
    const services = await loadedWithCurrent(beta(), 'other.txt');
    await makeCurrent(alpha(), 'main.txt');
    assert.equal(services.findEntry('build')?.id, taskId(keyOf(alpha()), 'build'));
  });

  it('finds a label in another folder when the current project lacks it', async () => {
    const services = await loadedWithCurrent(alpha(), 'main.txt');
    assert.equal(services.findEntry('lint')?.id, taskId(keyOf(beta()), 'lint'));
  });

  it('prefers folder order over the Workspace group for the other projects', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'workspace other' }]);
    const services = await loadedWithCurrent(beta(), 'other.txt');
    assert.equal(services.findEntry('workspace other')?.id, taskId(keyOf(alpha()), 'workspace other'));
  });

  it('prefers the earlier of two other folders', async () => {
    harness.core.extraTasks.set(WORKSPACE_FOLDER_KEY, [{ label: 'lint' }]);
    const services = await loadedWithCurrent(alpha(), 'main.txt');
    assert.equal(services.findEntry('lint')?.id, taskId(keyOf(beta()), 'lint'));
  });

  it('finds a label of the Workspace group last', async () => {
    const services = await loadedWithCurrent(beta(), 'other.txt');
    assert.equal(services.findEntry('workspace hello')?.id, taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
  });

  it('never finds a hidden task by id', async () => {
    const { services } = await harness.startLoaded();
    assert.ok(harness.core.entry(taskId(keyOf(alpha()), 'secret'))?.hidden, 'alpha secret is hidden');
    assert.equal(services.findEntry(taskId(keyOf(alpha()), 'secret')), undefined);
  });

  it('never finds a hidden task by label', async () => {
    const { services } = await harness.startLoaded();
    assert.equal(services.findEntry('secret'), undefined);
    assert.equal(services.findEntry('hidden by statusbar'), undefined);
  });

  it('skips a hidden task of the current project for a visible one elsewhere', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'deploy', hidden: true }]);
    const services = await loadedWithCurrent(alpha(), 'main.txt');
    assert.equal(services.findEntry('deploy')?.id, taskId(keyOf(beta()), 'deploy'));
  });

  it('returns undefined for an unknown id or label', async () => {
    const { services } = await harness.startLoaded();
    assert.equal(services.findEntry('no such task'), undefined);
    assert.equal(services.findEntry(taskId(keyOf(alpha()), 'no such task')), undefined);
    assert.equal(services.findEntry(''), undefined);
  });

  it('matches labels exactly, case and unicode included', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'Сборка ✓' }]);
    const { services } = await harness.startLoaded();
    assert.equal(services.findEntry('Сборка ✓')?.id, taskId(keyOf(alpha()), 'Сборка ✓'));
    assert.equal(services.findEntry('BUILD'), undefined);
    assert.equal(services.findEntry('build '), undefined);
  });
});
