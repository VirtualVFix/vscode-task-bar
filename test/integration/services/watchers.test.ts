import * as assert from 'node:assert/strict';
import { promises as fs, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { CHANGE_TIMEOUT_MS, Harness, readText, sleep, waitFor, withAddedTask, workspaceFileUri } from './helpers';

const FOLDER_TIMEOUT_MS = 8000;

describe('services: workspace file watcher', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('shows a task added to the .code-workspace file on disk', async () => {
    await harness.startLoaded();
    const file = workspaceFileUri().fsPath;
    const before = harness.core.viewInputs.length;
    await harness.files.write(file, withAddedTask(await readText(file), 'added to workspace'));
    const addedId = taskId(WORKSPACE_FOLDER_KEY, 'added to workspace');
    await harness.nextInput((input) => input.entries.some((e) => e.id === addedId), 'the workspace task should reach a new view', CHANGE_TIMEOUT_MS, before);
  });

  it('TB-08: leaves the workspace tasks alone when a similar sibling file is saved', async () => {
    await harness.startLoaded();
    const file = workspaceFileUri().fsPath;
    const sibling = path.join(path.dirname(file), `${path.basename(file, '.code-workspace')}-copy.code-workspace`);
    const workspaceReads = () => harness.core.parseCalls.filter((call) => call.source.folderKey === WORKSPACE_FOLDER_KEY).length;
    const before = workspaceReads();
    await harness.files.write(sibling, withAddedTask(await readText(file), 'only in the sibling'));
    // Long enough for a watcher event and the debounce.
    await sleep(1500);
    assert.equal(workspaceReads(), before, 'a save of a sibling file should not re-read the workspace file');
    assert.ok(!harness.core.lastInput()?.entries.some((e) => e.label === 'only in the sibling'), 'the sibling task should not show');
  });
});

describe('services: workspace folders', function () {
  this.timeout(40000);
  let harness: Harness;
  let tempDir: string | undefined;

  /** The folder paths the window had before the test. */
  let originalFolders: string[];

  const folderPaths = () => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);

  beforeEach(async () => {
    harness = new Harness();
    tempDir = undefined;
    originalFolders = folderPaths();
    // Adding a folder writes its path into the .code-workspace file.
    await harness.files.save(workspaceFileUri().fsPath);
  });

  afterEach(async () => {
    // A failed restore must fail here: later suites in this window would run with three folders.
    let restoreError: unknown;
    try {
      const folders = vscode.workspace.workspaceFolders ?? [];
      const added = folders.findIndex((f) => !originalFolders.includes(f.uri.fsPath));
      if (added >= 0) {
        vscode.workspace.updateWorkspaceFolders(added, folders.length - added);
        await waitFor(
          () => folderPaths().join('\n') === originalFolders.join('\n'),
          FOLDER_TIMEOUT_MS,
          'the workspace should be back to alpha and beta',
        );
      }
      if (tempDir) {
        // VS Code writes the folder list to the .code-workspace file after the folders change.
        // Wait for that write, or FileGuard's restore below races it and loses.
        const tempName = path.basename(tempDir);
        const workspaceFile = workspaceFileUri().fsPath;
        await waitFor(
          () => !readFileSync(workspaceFile, 'utf8').includes(tempName),
          FOLDER_TIMEOUT_MS,
          'VS Code should write the restored folder list to the .code-workspace file',
        );
      }
    } catch (error) {
      restoreError = error;
    }
    await harness.teardown();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
    if (restoreError !== undefined) {
      throw restoreError;
    }
  });

  /** Creates a folder next to alpha and beta with one task in its tasks.json. */
  async function makeTempFolder(label: string): Promise<{ uri: vscode.Uri; tasksJson: string }> {
    const dir = path.join(path.dirname(workspaceFileUri().fsPath), `gamma-${Date.now()}`);
    tempDir = dir;
    const tasksJson = path.join(dir, '.vscode', 'tasks.json');
    await fs.mkdir(path.dirname(tasksJson), { recursive: true });
    const text = `{\n  "version": "2.0.0",\n  "tasks": [\n    { "label": "${label}", "type": "shell", "command": "echo gamma", "problemMatcher": [] }\n  ]\n}\n`;
    await fs.writeFile(tasksJson, text, 'utf8');
    return { uri: vscode.Uri.file(dir), tasksJson };
  }

  async function appendFolder(uri: vscode.Uri): Promise<string> {
    const count = vscode.workspace.workspaceFolders?.length ?? 0;
    assert.ok(vscode.workspace.updateWorkspaceFolders(count, 0, { uri }), 'VS Code should accept the new folder');
    const folder = await waitFor(
      () => vscode.workspace.workspaceFolders?.find((f) => f.uri.fsPath === uri.fsPath),
      FOLDER_TIMEOUT_MS,
      'the new folder should be added',
    );
    return folder.uri.toString();
  }

  it('reads the task file of an added folder', async () => {
    await harness.startLoaded();
    const { uri } = await makeTempFolder('gamma task');
    const before = harness.core.viewInputs.length;
    const key = await appendFolder(uri);
    const input = await harness.nextInput(
      (i) => i.folders.some((f) => f.key === key) && i.entries.some((e) => e.id === taskId(key, 'gamma task')),
      'the added folder and its task should reach a new view',
      CHANGE_TIMEOUT_MS,
      before,
    );
    assert.equal(input.folders[input.folders.length - 1]?.key, WORKSPACE_FOLDER_KEY, 'the Workspace group stays last');
  });

  it('watches the task file of an added folder', async () => {
    await harness.startLoaded();
    const { uri, tasksJson } = await makeTempFolder('gamma task');
    let before = harness.core.viewInputs.length;
    const key = await appendFolder(uri);
    await harness.nextInput((i) => i.entries.some((e) => e.id === taskId(key, 'gamma task')), 'the added folder should be read first', CHANGE_TIMEOUT_MS, before);
    before = harness.core.viewInputs.length;
    await fs.writeFile(tasksJson, withAddedTask(await readText(tasksJson), 'gamma added'), 'utf8');
    await harness.nextInput(
      (i) => i.entries.some((e) => e.id === taskId(key, 'gamma added')),
      'an edit of the added folder tasks.json should reach a new view',
      CHANGE_TIMEOUT_MS,
      before,
    );
  });

  it('drops the tasks of a removed folder', async () => {
    await harness.startLoaded();
    const { uri } = await makeTempFolder('gamma task');
    let before = harness.core.viewInputs.length;
    const key = await appendFolder(uri);
    await harness.nextInput((i) => i.entries.some((e) => e.id === taskId(key, 'gamma task')), 'the added folder should be read first', CHANGE_TIMEOUT_MS, before);
    before = harness.core.viewInputs.length;
    const index = (vscode.workspace.workspaceFolders ?? []).findIndex((f) => f.uri.toString() === key);
    assert.ok(vscode.workspace.updateWorkspaceFolders(index, 1), 'VS Code should accept the removal');
    await harness.nextInput(
      (i) => !i.folders.some((f) => f.key === key) && !i.entries.some((e) => e.folderKey === key),
      'the removed folder and its tasks should leave the view',
      CHANGE_TIMEOUT_MS,
      before,
    );
  });
});
