// The `single` config opens only the alpha folder: one project, so the list is flat.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { taskId } from '../../../src/model';
import type { TaskPickItem } from '../../../src/ui/quickPick';
import {
  activeApi,
  cursorOnLine,
  findLine,
  folderNamed,
  keyOf,
  openTaskList,
  readFileText,
  tasksJsonUri,
  taskRows,
  useE2e,
  waitFor,
  watchTask,
} from '../e2e/helpers';

/** What a row is, whatever object holds it: the list puts new item objects in on every view change. */
function rowKey(item: TaskPickItem): string {
  return item.type === 'task' ? `task:${item.task.entry.id}` : `${item.type}:${item.label}`;
}

/** The QuickPick's active row, once there is one that is a different row than `previous`. */
async function nextActive(quickPick: vscode.QuickPick<TaskPickItem>, previous: TaskPickItem | undefined): Promise<TaskPickItem> {
  return waitFor(() => {
    const active = quickPick.activeItems[0];
    return active && (previous === undefined || rowKey(active) !== rowKey(previous)) ? active : undefined;
  }, 'the QuickPick should move its active row');
}

describe('e2e single folder: the task list', () => {
  const e2e = useE2e();

  it('exposes the test hooks under @vscode/test-cli', async () => {
    // activeApi fails the test when `activate` returns no test hooks.
    await activeApi();
  });

  it('opens only the alpha folder', () => {
    assert.deepEqual(
      (vscode.workspace.workspaceFolders ?? []).map((f) => f.name),
      ['alpha'],
    );
    assert.equal(vscode.workspace.workspaceFile, undefined);
  });

  it('builds one group without group headers', () => {
    const view = e2e().extension.services.view;
    assert.equal(view.groups.length, 1);
    assert.equal(view.showGroupHeaders, false);
  });

  it('has no separator except the unlabeled one right before "Run Task..."', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    const types = quickPick.items.map((item) => item.type);
    assert.equal(types.filter((type) => type === 'separator').length, 1, 'one separator only');
    assert.deepEqual(types.slice(-2), ['separator', 'runTask']);
    assert.equal(quickPick.items[quickPick.items.length - 2]?.label, '');
  });

  it('lists the pinned rows first, then the unpinned ones, each in tasks.json order', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    const rows = taskRows(quickPick);
    assert.deepEqual(
      rows.map((row) => row.label),
      ['build', 'all tests', 'test', 'long', 'misplaced pin'],
    );
    assert.deepEqual(
      rows.map((row) => row.task.pinned),
      [true, true, false, false, false],
    );
  });

  it('never lists the hidden task "secret"', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    assert.ok(!taskRows(quickPick).some((row) => row.task.entry.label === 'secret'));
  });

  it('keeps the first "test" and drops the duplicate label', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    const tests = taskRows(quickPick).filter((row) => row.task.entry.label === 'test');
    assert.equal(tests.length, 1);
    assert.equal(tests[0]?.task.entry.index, 1, 'the first "test" in the file');
  });

  it('runs the active row when the QuickPick accepts it', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    let active = await nextActive(quickPick, undefined);
    for (let step = 0; step < 2; step++) {
      await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
      active = await nextActive(quickPick, active);
    }
    assert.equal(active.type, 'task', 'the active row should be a task');
    const label = active.type === 'task' ? active.task.entry.label : '';
    assert.equal(label, 'test', 'two steps down from the first row is "test"');
    const watch = watchTask(label);
    try {
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      const execution = await watch.started;
      assert.equal(execution.task.name, label);
      await watch.ended;
    } finally {
      watch.dispose();
    }
  });

  it('opens tasks.json on the "label" line of the task with taskBar.goToDefinition', async () => {
    const alpha = folderNamed('alpha');
    const file = tasksJsonUri(alpha);
    const expected = findLine(await readFileText(file), (line) => /"label":\s*"long"/.test(line), '"label"');
    await vscode.commands.executeCommand(COMMANDS.goToDefinition, taskId(keyOf(alpha), 'long'));
    const cursor = await cursorOnLine(file, expected.line, 'the cursor should move to the label line');
    assert.deepEqual({ line: cursor.line, character: cursor.character }, { line: expected.line, character: expected.character });
  });
});
