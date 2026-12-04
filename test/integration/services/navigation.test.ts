import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import {
  alpha,
  beta,
  Harness,
  InfoMessageStub,
  keyOf,
  openFile,
  readText,
  revertDirtyDocuments,
  sleep,
  tasksJsonUri,
  workspaceFileUri,
} from './helpers';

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

describe('services: navigation in an unsaved task file', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    // Revert first: closing a dirty editor would ask to save.
    await revertDirtyDocuments();
    await harness.teardown();
  });

  /** Lines a user types above the first task without saving. */
  const INSERTED = '    { "label": "typed above", "type": "shell", "command": "echo typed" },\n    // a note\n    // another note\n';

  /** Opens `uri` and inserts INSERTED after the first line with `"tasks": [`, without saving. */
  async function openWithLinesAbove(uri: vscode.Uri): Promise<vscode.TextEditor> {
    const editor = await vscode.window.showTextDocument(uri);
    const line = locate(editor.document.getText(), '"tasks": [').line;
    assert.ok(await editor.edit((edit) => edit.insert(new vscode.Position(line + 1, 0), INSERTED)), 'the edit should apply');
    assert.ok(editor.document.isDirty, 'the document should have unsaved changes');
    return editor;
  }

  /** Replaces the first `needle` in the editor's text with `replacement`, without saving. */
  async function replaceInEditor(editor: vscode.TextEditor, needle: string, replacement: string): Promise<void> {
    const text = editor.document.getText();
    const offset = text.indexOf(needle);
    assert.ok(offset >= 0, `"${needle}" should be in the editor`);
    const range = new vscode.Range(editor.document.positionAt(offset), editor.document.positionAt(offset + needle.length));
    assert.ok(await editor.edit((edit) => edit.replace(range, replacement)), 'the edit should apply');
  }

  it('TB-10: go to definition selects the label line of the unsaved text and keeps that text', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry);
    const file = tasksJsonUri(alpha());
    const editor = await openWithLinesAbove(file);
    const unsaved = editor.document.getText();
    const expected = locate(unsaved, '"label": "build"');
    await services.goToDefinition(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file.fsPath, ...expected });
    assert.equal(editor.document.getText(), unsaved, 'the unsaved text should stay');
    assert.equal(editor.document.isDirty, true, 'the document should still have unsaved changes');
  });

  it('TB-10: reveal pin comment selects the pin comment line of the unsaved text', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry?.pinComment, 'alpha build has a pin comment');
    const file = tasksJsonUri(alpha());
    const editor = await openWithLinesAbove(file);
    const unsaved = editor.document.getText();
    const expected = locate(unsaved, '// @tasks.pin');
    await services.revealPinComment(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file.fsPath, ...expected });
    assert.equal(editor.document.getText(), unsaved, 'the unsaved text should stay');
  });

  it('TB-10: go to definition selects the label line of an unsaved workspace file', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(WORKSPACE_FOLDER_KEY, 'workspace other'));
    assert.ok(entry);
    const file = workspaceFileUri();
    const editor = await openWithLinesAbove(file);
    const expected = locate(editor.document.getText(), '"label": "workspace other"');
    await services.goToDefinition(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file.fsPath, ...expected });
  });

  it('TB-10: go to definition of a task removed from the unsaved text shows a message and keeps the cursor', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry);
    const info = new InfoMessageStub(harness.stubs);
    const editor = await openWithLinesAbove(tasksJsonUri(alpha()));
    await replaceInEditor(editor, '"label": "build"', '"label": "renamed"');
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    const before = cursorOf(vscode.window.activeTextEditor);
    await services.goToDefinition(entry);
    await sleep(200);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), before, 'the cursor should not move to unrelated text');
    assert.equal(info.messages.length, 1, 'one information message should say the task is gone');
    assert.ok(info.messages[0]?.includes('build'), `the message should name the task: ${info.messages[0] ?? ''}`);
  });

  it('TB-10: reveal of a pin comment removed from the unsaved text shows a message and keeps the cursor', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry?.pinComment, 'alpha build has a pin comment');
    const info = new InfoMessageStub(harness.stubs);
    const editor = await openWithLinesAbove(tasksJsonUri(alpha()));
    // The first pin comment in the file is the one above build.
    await replaceInEditor(editor, '// @tasks.pin\n', '');
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    const before = cursorOf(vscode.window.activeTextEditor);
    await services.revealPinComment(entry);
    await sleep(200);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), before, 'the cursor should not move to unrelated text');
    assert.equal(info.messages.length, 1, 'one information message should say the pin comment is gone');
    assert.ok(info.messages[0]?.includes('build'), `the message should name the task: ${info.messages[0] ?? ''}`);
  });

  it('goes to the saved label position when the open file has no unsaved changes', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'build'));
    assert.ok(entry);
    const file = tasksJsonUri(alpha());
    await openFile(file);
    const expected = locate(await readText(file.fsPath), '"label": "build"');
    await services.goToDefinition(entry);
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file.fsPath, ...expected });
  });
});
