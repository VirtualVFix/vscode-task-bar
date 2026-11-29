import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { alpha, beta, closeAllEditors, Harness, keyOf, openFile, workspaceFileUri } from './helpers';

describe('services: current project and active file', () => {
  let harness: Harness;

  beforeEach(async () => {
    await closeAllEditors();
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('uses the folder of the active editor as the current project', async () => {
    const file = vscode.Uri.joinPath(beta().uri, 'src', 'other.txt');
    await openFile(file);
    const { input } = await harness.startLoaded();
    assert.equal(input.currentFolderKey, keyOf(beta()));
  });

  it('passes the fsPath of the active editor', async () => {
    const file = vscode.Uri.joinPath(beta().uri, 'src', 'other.txt');
    await openFile(file);
    const { input } = await harness.startLoaded();
    assert.equal(input.activeFilePath, file.fsPath);
  });

  it('uses the first folder without an editor', async () => {
    const { input } = await harness.startLoaded();
    assert.equal(input.currentFolderKey, keyOf(alpha()));
    assert.equal(input.activeFilePath, undefined);
  });

  it('rebuilds when the active editor changes', async () => {
    await harness.startLoaded();
    const before = harness.core.viewInputs.length;
    const file = vscode.Uri.joinPath(beta().uri, 'src', 'test_sample.txt');
    await openFile(file);
    await harness.nextInput(
      (i) => i.currentFolderKey === keyOf(beta()) && i.activeFilePath === file.fsPath,
      'a new input should follow the beta editor',
      3000,
      before,
    );
  });

  it('goes back to the first folder when every editor closes', async () => {
    await openFile(vscode.Uri.joinPath(beta().uri, 'src', 'other.txt'));
    const { input } = await harness.startLoaded();
    assert.equal(input.currentFolderKey, keyOf(beta()), 'beta should be current first');
    const before = harness.core.viewInputs.length;
    await closeAllEditors();
    await harness.nextInput(
      (i) => i.currentFolderKey === keyOf(alpha()) && i.activeFilePath === undefined,
      'closing every editor should make alpha current again',
      3000,
      before,
    );
  });

  it('has no active file path for an untitled document', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'plaintext' });
    await vscode.window.showTextDocument(document);
    const { input } = await harness.startLoaded();
    assert.equal(input.activeFilePath, undefined);
    assert.equal(input.currentFolderKey, keyOf(alpha()));
  });

  it('uses the first folder for a file outside every folder', async () => {
    const file = workspaceFileUri();
    await openFile(file);
    const { input } = await harness.startLoaded();
    assert.equal(input.currentFolderKey, keyOf(alpha()));
    assert.equal(input.activeFilePath, file.fsPath);
  });
});
