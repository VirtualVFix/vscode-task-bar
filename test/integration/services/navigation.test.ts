import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import type { TaskBarServices } from '../../../src/contracts';
import type { ServicesOptions } from '../../../src/integration';
import { taskId, WORKSPACE_FOLDER_KEY, type TaskEntry } from '../../../src/model';
import {
  alpha,
  beta,
  CHANGE_TIMEOUT_MS,
  closeAllEditors,
  Harness,
  HeldTaskFile,
  InfoMessageStub,
  keyOf,
  openFile,
  ReadFileStub,
  readText,
  revertDirtyDocuments,
  setupStep,
  sleep,
  tasksJsonUri,
  waitFor,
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

// Rows older than a saved change: the change is saved and the watcher fired, but the reload that reads it is held.

const buildId = (): string => taskId(keyOf(alpha()), 'build');

/** The 0-based line of the pin comment right above alpha build in `text`, and where the comment starts on it. */
function buildPinComment(text: string): { line: number; character: number } {
  const lines = text.split('\n');
  // The comment is on the line right above the task object, which starts the line above the label.
  const line = locate(text, '"label": "build"').line - 2;
  const character = (lines[line] ?? '').indexOf('//');
  assert.ok(line >= 0 && /^\s*\/\/\s*@tasks\.pin\s*$/.test(lines[line] ?? ''), 'alpha build should have a pin comment right above it');
  return { line, character };
}

/**
 * `text` with a plain comment line added above the pin comment of alpha build. That moves the pin comment, the task
 * object and its label one line down, and the pin comment stays on the task.
 */
function withBuildPinCommentMovedDown(text: string): string {
  const lines = text.split('\n');
  const { line, character } = buildPinComment(text);
  lines.splice(line, 0, `${' '.repeat(character)}// A note that moves the pin comment one line down.`);
  return lines.join('\n');
}

/** `text` without the pin comment above alpha build; the task stays. */
function withoutBuildPinComment(text: string): string {
  const lines = text.split('\n');
  lines.splice(buildPinComment(text).line, 1);
  return lines.join('\n');
}

/** `text` with alpha build renamed, so no task has its id. */
function withBuildRenamed(text: string): string {
  assert.ok(text.includes('"label": "build"'), 'alpha should have a task labeled build');
  return text.replace('"label": "build"', '"label": "build renamed"');
}

/** `text` with alpha build hidden. */
function withBuildHidden(text: string): string {
  assert.ok(text.includes('"label": "build",'), 'alpha should have a task labeled build');
  return text.replace('"label": "build",', '"label": "build", "hide": true,');
}

/**
 * Starts services with `pins` stored as UI pins and keeps alpha build's entry from the first load. Saves `edit` of
 * alpha's tasks.json and holds the reload the change starts at its read, so the entries are still the old ones.
 * Calls `navigate` with the old entry then, releases the read 100 ms later and resolves once the call is done.
 */
async function navigateDuringPendingReload(
  harness: Harness,
  pins: readonly string[],
  edit: (text: string) => string,
  navigate: (services: TaskBarServices, stale: TaskEntry) => Promise<void>,
): Promise<{ file: vscode.Uri; info: InfoMessageStub }> {
  await harness.memento.update(STATE_KEYS.pins, [...pins]);
  const { services } = await harness.startLoaded();
  const stale = harness.core.entry(buildId());
  assert.ok(stale?.pinComment, 'alpha build should start with a pin comment');
  const file = tasksJsonUri(alpha());
  const info = new InfoMessageStub(harness.stubs);
  const reads = new ReadFileStub(harness.stubs);
  reads.hold(file);
  await harness.files.write(file.fsPath, edit(await readText(file.fsPath)));
  await waitFor(() => reads.readsOf(file) > 0, CHANGE_TIMEOUT_MS, 'the change should start a held reload of the task file');
  // Every watcher gets the same event; this margin lets the services under test start their own held read too.
  await sleep(300);
  assert.deepEqual(harness.core.entry(buildId()), stale, 'the entries with the change should not be loaded yet');
  const pending = navigate(services, stale);
  await sleep(100);
  reads.release(file);
  await pending;
  return { file, info };
}

/** Fails when an editor shows `file`: nothing should have opened it. */
async function assertNotOpened(file: vscode.Uri): Promise<void> {
  await sleep(200);
  const shown = vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath);
  assert.ok(!shown.includes(file.fsPath), `nothing should open ${file.fsPath}: ${JSON.stringify(shown)}`);
}

describe('services: reveal pin comment of a row older than a saved change', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    harness = new Harness();
    await closeAllEditors();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** Reveals the pin comment of alpha build from its entry before `edit` was saved, during the reload of `edit`. */
  function revealDuringPendingReload(
    pins: readonly string[],
    edit: (text: string) => string,
  ): Promise<{ file: vscode.Uri; info: InfoMessageStub }> {
    return navigateDuringPendingReload(harness, pins, edit, (services, stale) => services.revealPinComment(stale));
  }

  it('TB-15: reveal pin comment during a pending reload puts the cursor on the line the pin comment moved to', async () => {
    const { file } = await revealDuringPendingReload([], withBuildPinCommentMovedDown);
    const expected = buildPinComment(await readText(file.fsPath));
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file.fsPath, ...expected });
  });

  it('TB-15: reveal pin comment during a pending reload of a task gone from the file names the task and opens no editor', async () => {
    const { file, info } = await revealDuringPendingReload([], withBuildRenamed);
    await assertNotOpened(file);
    assert.equal(info.messages.length, 1, `one information message should say the task is gone: ${JSON.stringify(info.messages)}`);
    assert.ok(
      info.messages[0]?.startsWith(`Can't open the pin comment of "build"`),
      `the message should name the task: ${info.messages[0] ?? ''}`,
    );
  });

  it('TB-15: reveal pin comment during a pending reload of a task hidden in the file names the task and opens no editor', async () => {
    const { file, info } = await revealDuringPendingReload([], withBuildHidden);
    await assertNotOpened(file);
    assert.equal(info.messages.length, 1, `one information message should say the task is hidden: ${JSON.stringify(info.messages)}`);
    assert.ok(
      info.messages[0]?.startsWith(`Can't open the pin comment of "build"`),
      `the message should name the task: ${info.messages[0] ?? ''}`,
    );
  });

  it('TB-15: reveal pin comment of a UI-pinned task whose pin comment was deleted and saved says it has none now and opens no editor', async () => {
    const { file, info } = await revealDuringPendingReload([buildId()], withoutBuildPinComment);
    await assertNotOpened(file);
    assert.deepEqual(info.messages, [`Can't open the pin comment of "build": it has no pin comment now.`]);
  });

  it('TB-15: reveal pin comment of a task without a UI pin whose pin comment was deleted and saved says it has none now and opens no editor', async () => {
    const { file, info } = await revealDuringPendingReload([], withoutBuildPinComment);
    await assertNotOpened(file);
    assert.deepEqual(info.messages, [`Can't open the pin comment of "build": it has no pin comment now.`]);
  });
});

describe('services: go to definition of a row older than a saved change', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    harness = new Harness();
    // The task file is closed, so no unsaved editor text can hand over the new position.
    await closeAllEditors();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** Goes to the definition of alpha build from its entry before `edit` was saved, during the reload of `edit`. */
  function goToDefinitionDuringPendingReload(edit: (text: string) => string): Promise<{ file: vscode.Uri; info: InfoMessageStub }> {
    return navigateDuringPendingReload(harness, [], edit, (services, stale) => services.goToDefinition(stale));
  }

  it('TB-10: go to definition during a pending reload puts the cursor on the line the task label moved to', async () => {
    const { file } = await goToDefinitionDuringPendingReload(withBuildPinCommentMovedDown);
    const expected = locate(await readText(file.fsPath), '"label": "build"');
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: file.fsPath, ...expected });
  });

  it('TB-10: go to definition during a pending reload of a task with a new line above it shows no message', async () => {
    const { info } = await goToDefinitionDuringPendingReload(withBuildPinCommentMovedDown);
    await sleep(200);
    assert.deepEqual(info.messages, []);
  });

  it('TB-10: go to definition during a pending reload of a task gone from the file names the task and opens no editor', async () => {
    const { file, info } = await goToDefinitionDuringPendingReload(withBuildRenamed);
    await assertNotOpened(file);
    assert.equal(info.messages.length, 1, `one information message should say the task is gone: ${JSON.stringify(info.messages)}`);
    assert.ok(
      info.messages[0]?.startsWith(`Can't go to the definition of "build"`),
      `the message should name the task: ${info.messages[0] ?? ''}`,
    );
  });

  it('TB-10: go to definition during a pending reload of a task hidden in the file names the task and opens no editor', async () => {
    const { file, info } = await goToDefinitionDuringPendingReload(withBuildHidden);
    await assertNotOpened(file);
    assert.equal(info.messages.length, 1, `one information message should say the task is hidden: ${JSON.stringify(info.messages)}`);
    assert.ok(
      info.messages[0]?.startsWith(`Can't go to the definition of "build"`),
      `the message should name the task: ${info.messages[0] ?? ''}`,
    );
  });

  // A first change is held at its read when the call comes; a second change is saved and observed while that read is
  // still held, so the read the call waits for has the first change only.
  it('TB-10: go to definition puts the cursor on the label line of a second change saved during the held reload of the first', async () => {
    const { services } = await harness.startLoaded();
    const stale = harness.core.entry(buildId());
    assert.ok(stale, 'the first load should have alpha build');
    const held = new HeldTaskFile(harness, alpha());
    const firstText = withBuildPinCommentMovedDown(await held.text());
    const secondText = withBuildPinCommentMovedDown(firstText);
    await held.saveAndHoldReload(firstText);
    const pending = services.goToDefinition(stale);
    await sleep(100);
    await held.saveAndObserve(secondText);
    held.release();
    await pending;
    const expected = locate(secondText, '"label": "build"');
    assert.notDeepEqual(expected, locate(firstText, '"label": "build"'), 'the second change should move the label again');
    assert.deepEqual(cursorOf(vscode.window.activeTextEditor), { path: held.uri.fsPath, ...expected });
  });
});

describe('services: go to definition while the task file keeps changing', function () {
  this.timeout(90000);
  let harness: Harness;

  beforeEach(async () => {
    harness = new Harness();
    await closeAllEditors();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** The bound under test. `ServicesOptions` has no `maxSettleRounds` before the fix, so the option is ignored then. */
  const TWO_ROUNDS: ServicesOptions & { maxSettleRounds: number } = { maxSettleRounds: 2 };
  /** Changes saved at most before the test gives up on the call: more than the default bound of 5 rounds needs. */
  const MAX_CHANGES = 9;
  /** How long the call may take after the last change before it counts as hanging. */
  const HANG_MS = 5000;

  /** What a go to definition saw that a change landed during every read it could wait for. */
  interface KeptChanging {
    /** Whether the call resolved while changes still came. */
    readonly resolvedWhileChanging: boolean;
    /** Changes saved before the call resolved, the first one included. */
    readonly changesBeforeResolve: number;
    /** Alpha reads the services under test parsed after the call began and before it resolved. */
    readonly readsWaitedFor: number;
    /** The alpha text the services under test had parsed last when the call resolved. */
    readonly latestLoaded: string | undefined;
    /** The cursor when the call resolved. */
    readonly cursor: ReturnType<typeof cursorOf>;
    /** The text of the active editor's document when the call resolved. */
    readonly openText: string | undefined;
    readonly info: InfoMessageStub;
  }

  /**
   * Services with at most two settle rounds. Saves a change that moves alpha build's label down a line and holds its
   * reload, calls go to definition with the entry from before it, then while the call waits saves another such change
   * during each held read before letting that read go on, until the call resolves or MAX_CHANGES are saved.
   */
  async function goToDefinitionWhileChanging(): Promise<KeptChanging> {
    const { services } = await harness.startLoaded(harness.memento, harness.core, TWO_ROUNDS);
    const stale = harness.core.entry(buildId());
    assert.ok(stale, 'the first load should have alpha build');
    const info = new InfoMessageStub(harness.stubs);
    const held = new HeldTaskFile(harness, alpha());
    const alphaParses = () => harness.core.parseCalls.filter((call) => call.source.folderKey === keyOf(alpha()));
    let text = withBuildPinCommentMovedDown(await held.text());
    await held.saveAndHoldReload(text);
    let changes = 1;
    const parsesAtCall = alphaParses().length;
    // Filled in when the call resolves, before any later change can reach an open editor.
    const at: { resolve?: Omit<KeptChanging, 'resolvedWhileChanging' | 'info'> } = {};
    const pending = services.goToDefinition(stale).then(() => {
      const parses = alphaParses();
      at.resolve = {
        changesBeforeResolve: changes,
        readsWaitedFor: parses.length - parsesAtCall,
        latestLoaded: parses[parses.length - 1]?.text,
        cursor: cursorOf(vscode.window.activeTextEditor),
        openText: vscode.window.activeTextEditor?.document.getText(),
      };
    });
    while (!at.resolve && changes < MAX_CHANGES) {
      text = withBuildPinCommentMovedDown(text);
      // Waits until the read the call waits for has its copy, so this change lands after it.
      await held.saveAndObserve(text);
      changes++;
      const parsesBefore = alphaParses().length;
      held.releaseAndHoldNext();
      // Paced by the services under test, not by any reader: once they have parsed the released read, the call has
      // either resolved or begun its next read in the same turn, and that read is held.
      await setupStep(
        `go to definition, change ${changes}: the call resolves or the services under test load the released read`,
        () => at.resolve !== undefined || alphaParses().length > parsesBefore,
      );
    }
    const resolvedWhileChanging = at.resolve !== undefined || (await Promise.race([pending.then(() => true), sleep(HANG_MS).then(() => false)]));
    held.release();
    await pending;
    const resolved = at.resolve;
    assert.ok(resolved, 'the call should resolve once the reads stop being held');
    return { ...resolved, resolvedWhileChanging, info };
  }

  it('TB-10: with maxSettleRounds 2, go to definition resolves while a change lands during every read it waits for', async () => {
    const outcome = await goToDefinitionWhileChanging();
    assert.ok(outcome.resolvedWhileChanging, `the call should not wait for the changes to stop (${outcome.changesBeforeResolve} changes saved)`);
  });

  it('TB-10: with maxSettleRounds 2, go to definition waits for a second read when a change lands during the first', async () => {
    const outcome = await goToDefinitionWhileChanging();
    assert.ok(outcome.readsWaitedFor >= 2, `the call should wait for a read begun after the change during the first: ${outcome.readsWaitedFor} read(s)`);
    assert.ok(outcome.changesBeforeResolve >= 3, `a third change should land during the second read: ${outcome.changesBeforeResolve} change(s)`);
  });

  it('TB-10: with maxSettleRounds 2, go to definition stops after two rounds, not the default bound', async () => {
    const outcome = await goToDefinitionWhileChanging();
    assert.ok(outcome.resolvedWhileChanging, 'the call should resolve while changes still come');
    // The bound counts the loads the services under test waited for, not the changes the test saved meanwhile: those
    // depend on how fast the runner is. A round waits for the load in progress and, when a change is marked again by
    // then, one more it starts itself: at most two loads a round, fewer than the default bound's five rounds need.
    const most = 2 * TWO_ROUNDS.maxSettleRounds;
    assert.ok(
      outcome.readsWaitedFor <= most,
      `the call should wait for at most ${most} loads of alpha tasks.json in ${TWO_ROUNDS.maxSettleRounds} rounds: ${outcome.readsWaitedFor} load(s)`,
    );
  });

  it('TB-10: with maxSettleRounds 2, go to definition puts the cursor on the label of the latest loaded read', async () => {
    const outcome = await goToDefinitionWhileChanging();
    assert.ok(outcome.latestLoaded, 'the services should have read alpha tasks.json');
    const expected = locate(outcome.latestLoaded, '"label": "build"');
    const openLine = outcome.openText?.split(/\r?\n/)[expected.line];
    assert.ok(openLine !== undefined, `the opened document should have line ${expected.line}`);
    // The file on disk may already hold a newer change than the latest loaded read, and VS Code clamps the cursor to that line.
    const character = Math.min(expected.character, openLine.length);
    assert.deepEqual(outcome.cursor, { path: tasksJsonUri(alpha()).fsPath, line: expected.line, character });
  });

  it('TB-10: with maxSettleRounds 2, a go to definition that hits the bound writes one info line naming the folder and the rounds', async () => {
    await goToDefinitionWhileChanging();
    const key = keyOf(alpha());
    const lines = harness.window.linesWith('info', key);
    assert.equal(lines.length, 1, `one info line should name ${key}: ${JSON.stringify(harness.window.lines)}`);
    const rest = (lines[0]?.message ?? '').split(key).join('');
    assert.match(rest, /\b2\b/, `the line should say how many rounds it waited: ${lines[0]?.message ?? ''}`);
  });

  it('TB-10: with maxSettleRounds 2, a go to definition that hits the bound shows no information or warning message', async () => {
    const outcome = await goToDefinitionWhileChanging();
    assert.deepEqual(outcome.info.messages, [], 'no information message');
    assert.deepEqual(harness.window.warningMessages, [], 'no warning message');
  });
});
