import * as assert from 'node:assert/strict';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { alpha, beta, CHANGE_TIMEOUT_MS, Harness, keyOf, readText, sleep, tasksJsonUri, waitFor, withAddedTask } from './helpers';

describe('services: refresh triggers', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('shows a task added to tasks.json on disk after the debounce', async () => {
    await harness.startLoaded();
    const file = tasksJsonUri(alpha()).fsPath;
    const before = harness.core.viewInputs.length;
    await harness.files.write(file, withAddedTask(await readText(file), 'added on disk'));
    const addedId = taskId(keyOf(alpha()), 'added on disk');
    await harness.nextInput((input) => input.entries.some((e) => e.id === addedId), 'the added task should reach a new view', CHANGE_TIMEOUT_MS, before);
  });

  it('re-reads only the task file that changed', async () => {
    await harness.startLoaded();
    const file = tasksJsonUri(alpha()).fsPath;
    const before = harness.core.parseCalls.length;
    const inputsBefore = harness.core.viewInputs.length;
    await harness.files.write(file, withAddedTask(await readText(file), 'only alpha'));
    const addedId = taskId(keyOf(alpha()), 'only alpha');
    await harness.nextInput((input) => input.entries.some((e) => e.id === addedId), 'the alpha change should reach a new view', CHANGE_TIMEOUT_MS, inputsBefore);
    const reread = harness.core.parseCalls.slice(before).map((c) => c.source.folderKey);
    assert.ok(reread.includes(keyOf(alpha())), 'alpha should be re-read');
    assert.ok(!reread.includes(keyOf(beta())), 'beta did not change and should not be re-read');
  });

  it('drops the tasks of a deleted tasks.json without a warning', async () => {
    await harness.startLoaded();
    const linesBefore = harness.window.lines.length;
    const inputsBefore = harness.core.viewInputs.length;
    await harness.files.remove(tasksJsonUri(beta()).fsPath);
    const input = await harness.nextInput(
      (i) => !i.entries.some((e) => e.folderKey === keyOf(beta())),
      'beta entries should disappear once its tasks.json is deleted',
      CHANGE_TIMEOUT_MS,
      inputsBefore,
    );
    assert.ok(
      input.folders.some((f) => f.key === keyOf(beta())),
      'beta stays a folder of the workspace without its tasks.json',
    );
    const newLines = harness.window.lines.slice(linesBefore);
    assert.deepEqual(
      newLines.filter((l) => l.level === 'warn' || l.level === 'error'),
      [],
      'a missing tasks.json is not a problem',
    );
  });

  it('reads a tasks.json again when it comes back', async () => {
    await harness.startLoaded();
    const file = tasksJsonUri(beta()).fsPath;
    const original = await readText(file);
    let inputsBefore = harness.core.viewInputs.length;
    await harness.files.remove(file);
    await harness.nextInput((i) => !i.entries.some((e) => e.folderKey === keyOf(beta())), 'beta entries should go away first', CHANGE_TIMEOUT_MS, inputsBefore);
    inputsBefore = harness.core.viewInputs.length;
    await harness.files.write(file, original);
    await harness.nextInput(
      (i) => i.entries.some((e) => e.id === taskId(keyOf(beta()), 'lint')),
      'beta entries should come back with the recreated file',
      CHANGE_TIMEOUT_MS,
      inputsBefore,
    );
  });

  it('refresh() re-reads every task file before it resolves', async () => {
    const { services } = await harness.startLoaded();
    const before = harness.core.parseCalls.length;
    await services.refresh();
    const reread = harness.core.parseCalls.slice(before).map((c) => c.source.folderKey);
    assert.ok(reread.includes(keyOf(alpha())), 'alpha should be re-read');
    assert.ok(reread.includes(keyOf(beta())), 'beta should be re-read');
    assert.ok(reread.includes(WORKSPACE_FOLDER_KEY), 'the workspace file should be re-read');
  });

  it('refresh() builds a new view before it resolves', async () => {
    const { services } = await harness.startLoaded();
    const before = harness.core.viewInputs.length;
    await services.refresh();
    assert.ok(harness.core.viewInputs.length > before, 'buildView should run during refresh');
    assert.equal(services.view, harness.core.lastView());
  });

  it('refresh() picks up a file change without waiting for the watcher', async () => {
    const { services } = await harness.startLoaded();
    const file = tasksJsonUri(alpha()).fsPath;
    await harness.files.write(file, withAddedTask(await readText(file), 'seen by refresh'));
    await services.refresh();
    assert.ok(harness.core.lastInput()?.entries.some((e) => e.id === taskId(keyOf(alpha()), 'seen by refresh')));
  });

  it('refresh() logs a repeated warning again', async () => {
    harness.core.extraWarnings.set(keyOf(alpha()), [{ message: 'warned once per refresh', position: { line: 1, character: 0 } }]);
    const { services } = await harness.startLoaded();
    await waitFor(() => harness.window.anyLinesWith('warned once per refresh').length === 1, 2000, 'the parse warning should be logged once');
    await services.refresh();
    await waitFor(() => harness.window.anyLinesWith('warned once per refresh').length === 2, 2000, 'refresh should clear the warnOnce memory');
  });

  it('logs a repeated parse warning once between refreshes', async () => {
    harness.core.extraWarnings.set(keyOf(alpha()), [{ message: 'same warning on re-read' }]);
    await harness.startLoaded();
    const file = tasksJsonUri(alpha()).fsPath;
    const parsesBefore = harness.core.parseCalls.length;
    await harness.files.write(file, withAddedTask(await readText(file), 'triggers a re-read'));
    await waitFor(
      () => harness.core.parseCalls.slice(parsesBefore).some((c) => c.source.folderKey === keyOf(alpha())),
      CHANGE_TIMEOUT_MS,
      'alpha should be re-read after the change',
    );
    await sleep(200);
    assert.equal(harness.window.anyLinesWith('same warning on re-read').length, 1);
  });
});
