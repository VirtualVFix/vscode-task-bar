import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { alpha, beta, Harness, keyOf, openFile, readText, sleep, tasksJsonUri, workspaceFileUri } from './helpers';

/** 0-based line and character of the first line of `text` that contains `needle`, at the needle. */
function locate(text: string, needle: string, after = 0): { line: number; character: number } {
  const lines = text.split('\n');
  for (let line = after; line < lines.length; line++) {
    const character = (lines[line] ?? '').indexOf(needle);
    if (character >= 0) {
      return { line, character };
    }
  }
  throw new Error(`"${needle}" should be in the file`);
}

function cursorOf(editor: vscode.TextEditor | undefined): { path: string; line: number; character: number } | undefined {
  if (!editor) {
    return undefined;
  }
  const { line, character } = editor.selection.active;
  return { path: editor.document.uri.fsPath, line, character };
}

describe('services: go to definition', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('opens tasks.json with the cursor on the label of alpha build', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry);
    const file = tasksJsonUri(alpha()).fsPath;
    const expected = locate(await readText(file), '"label": "build"');
    await services.goToDefinition(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file, ...expected });
  });

  it('opens the workspace file with the cursor on the label of a workspace task', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
    assert.ok(entry);
    const file = workspaceFileUri().fsPath;
    const expected = locate(await readText(file), '"label": "workspace hello"');
    await services.goToDefinition(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file, ...expected });
  });

  it('opens tasks.json with the cursor on the pin comment of alpha build', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry?.pinComment, 'alpha build has a pin comment');
    const file = tasksJsonUri(alpha()).fsPath;
    const text = await readText(file);
    const label = locate(text, '"label": "build"');
    // The comment is on the line right above the task object, which starts the line above the label.
    const expected = { line: label.line - 2, character: (text.split('\n')[label.line - 2] ?? '').indexOf('//') };
    assert.ok(expected.character >= 0, 'the fixture should have the pin comment above alpha build');
    await services.revealPinComment(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file, ...expected });
  });

  it('opens the workspace file on the pin comment of workspace hello', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
    assert.ok(entry?.pinComment, 'workspace hello has a pin comment');
    const file = workspaceFileUri().fsPath;
    const expected = locate(await readText(file), '// @tasks.pin=ws hello');
    await services.revealPinComment(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file, ...expected });
  });

  it('leaves the active editor alone for a task without a pin comment', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'test'));
    assert.ok(entry);
    assert.equal(entry.pinComment, undefined);
    const other = vscode.Uri.joinPath(beta().uri, 'src', 'other.txt');
    await openFile(other);
    const before = cursorOf(vscode.window.activeTextEditor);
    await services.revealPinComment(entry);
    await sleep(200);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), before);
    assert.equal(before?.path, other.fsPath);
  });
});
