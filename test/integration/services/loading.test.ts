import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { emptyView, taskId, WORKSPACE_FOLDER_KEY, WORKSPACE_GROUP_NAME, type TaskView } from '../../../src/model';
import { alpha, beta, Harness, keyOf, LOAD_TIMEOUT_MS, readText, tasksJsonUri, waitFor, workspaceFileUri } from './helpers';

function expectedPlatform(): 'windows' | 'osx' | 'linux' {
  if (process.platform === 'win32') {
    return 'windows';
  }
  return process.platform === 'darwin' ? 'osx' : 'linux';
}

describe('services: loading', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('lists both folders, then the Workspace group, in order', async () => {
    const { input } = await harness.startLoaded();
    assert.deepEqual(
      input.folders.map((f) => f.key),
      [keyOf(alpha()), keyOf(beta()), WORKSPACE_FOLDER_KEY],
    );
    assert.deepEqual(
      input.folders.map((f) => f.name),
      ['alpha', 'beta', WORKSPACE_GROUP_NAME],
    );
    assert.deepEqual(
      input.folders.map((f) => f.kind),
      ['folder', 'folder', 'workspace'],
    );
  });

  it('passes the entries of every task file in folder order', async () => {
    const { input } = await harness.startLoaded();
    const order = [keyOf(alpha()), keyOf(beta()), WORKSPACE_FOLDER_KEY];
    const keys = input.entries.map((e) => e.folderKey);
    const firstSeen = order.map((key) => keys.indexOf(key));
    assert.ok(
      firstSeen.every((index) => index >= 0),
      'every file should contribute entries',
    );
    const ranks = keys.map((key) => order.indexOf(key));
    assert.deepEqual(
      ranks,
      [...ranks].sort((a, b) => a - b),
      'entries should be grouped by folder in folder order',
    );
  });

  it('gives each entry the folder key and file URI of its task file', async () => {
    const { input } = await harness.startLoaded();
    const byId = (id: string) => input.entries.find((e) => e.id === id);
    const build = byId(taskId(keyOf(alpha()), 'build'));
    const lint = byId(taskId(keyOf(beta()), 'lint'));
    const hello = byId(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
    assert.equal(build?.folderKey, keyOf(alpha()));
    assert.equal(build?.fileUri, tasksJsonUri(alpha()).toString());
    assert.equal(lint?.folderKey, keyOf(beta()));
    assert.equal(lint?.fileUri, tasksJsonUri(beta()).toString());
    assert.equal(hello?.folderKey, WORKSPACE_FOLDER_KEY);
    assert.equal(hello?.fileUri, workspaceFileUri().toString());
  });

  it('parses folder files as tasksJson and the workspace file as workspaceFile', async () => {
    await harness.startLoaded();
    const sources = harness.core.parseCalls.map((c) => c.source);
    const alphaSource = sources.find((s) => s.folderKey === keyOf(alpha()));
    const betaSource = sources.find((s) => s.folderKey === keyOf(beta()));
    const workspaceSource = sources.find((s) => s.folderKey === WORKSPACE_FOLDER_KEY);
    assert.deepEqual(alphaSource, {
      folderKey: keyOf(alpha()),
      fileUri: tasksJsonUri(alpha()).toString(),
      kind: 'tasksJson',
      platform: expectedPlatform(),
    });
    assert.deepEqual(betaSource, {
      folderKey: keyOf(beta()),
      fileUri: tasksJsonUri(beta()).toString(),
      kind: 'tasksJson',
      platform: expectedPlatform(),
    });
    assert.deepEqual(workspaceSource, {
      folderKey: WORKSPACE_FOLDER_KEY,
      fileUri: workspaceFileUri().toString(),
      kind: 'workspaceFile',
      platform: expectedPlatform(),
    });
  });

  it('passes the raw file text, comments included, to the parser', async () => {
    await harness.startLoaded();
    const call = harness.core.parseCalls.find((c) => c.source.folderKey === keyOf(alpha()));
    assert.equal(call?.text, await readText(tasksJsonUri(alpha()).fsPath));
  });

  it('strips a UTF-8 BOM before parsing', async () => {
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    await harness.files.write(file, `\uFEFF${original}`);
    await harness.startLoaded();
    const call = harness.core.parseCalls.find((c) => c.source.folderKey === keyOf(alpha()));
    assert.ok(call, 'alpha should be parsed');
    assert.notEqual(call.text.charCodeAt(0), 0xfeff, 'the text should not start with a BOM');
    assert.equal(call.text, original);
  });

  it('decodes non-ASCII text as UTF-8', async () => {
    const file = tasksJsonUri(alpha()).fsPath;
    const original = await readText(file);
    const label = 'Сборка ✓ 日本';
    await harness.files.write(file, original.replace('"label": "test"', `"label": "${label}"`));
    const { input } = await harness.startLoaded();
    assert.ok(input.entries.some((e) => e.id === taskId(keyOf(alpha()), label)));
  });

  it('starts with an empty view', () => {
    const { services } = harness.start();
    assert.deepEqual(services.view, emptyView());
  });

  it('resolves ready with the view from buildView', async () => {
    const { services } = harness.start();
    await services.ready;
    const view = harness.core.lastView();
    assert.ok(view, 'buildView should have run before ready resolved');
    assert.equal(services.view, view);
  });

  it('fires onDidChangeView with the new view', async () => {
    const { services } = harness.start();
    const events: TaskView[] = [];
    services.onDidChangeView((view) => events.push(view));
    const first = await waitFor(() => events[0], LOAD_TIMEOUT_MS, 'onDidChangeView should fire after the first load');
    assert.equal(first, services.view);
  });

  it('adds itself to the context subscriptions', async () => {
    const { services, context } = harness.start();
    await services.ready;
    assert.ok(context.subscriptions.includes(services));
  });

  it('omits the Workspace group when the workspace file has no tasks', async () => {
    harness.core.dropFileTasks.add(WORKSPACE_FOLDER_KEY);
    const { input } = await harness.startLoaded();
    assert.deepEqual(
      input.folders.map((f) => f.key),
      [keyOf(alpha()), keyOf(beta())],
    );
  });

  it('keeps hidden entries in the input', async () => {
    const { input } = await harness.startLoaded();
    const secret = input.entries.find((e) => e.id === taskId(keyOf(alpha()), 'secret'));
    assert.equal(secret?.hidden, true);
  });

  it('does not call fetchTasks while loading', async () => {
    let fetches = 0;
    const original = vscode.tasks.fetchTasks;
    harness.stubs.replace(vscode.tasks, 'fetchTasks', (filter?: vscode.TaskFilter) => {
      fetches++;
      return original(filter);
    });
    const { services } = await harness.startLoaded();
    await services.refresh();
    assert.equal(fetches, 0);
  });

  it('builds the first view when a parse throws, without that file', async () => {
    harness.core.throwOnParse.add(keyOf(beta()));
    const { input } = await harness.startLoaded();
    assert.ok(input.entries.some((e) => e.folderKey === keyOf(alpha())));
    assert.ok(!input.entries.some((e) => e.folderKey === keyOf(beta())));
    assert.ok(harness.window.lines.some((line) => line.level === 'error'), 'the failed parse should be logged as an error');
  });
});
