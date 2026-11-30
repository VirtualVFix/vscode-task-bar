// "workspace hello" in fixture.code-workspace has a comment tag stack: a plain comment, `@tasks.icon=rocket`,
// `@tasks.detail=...` and `@tasks.pin=ws hello`. These tests check that its icon and detail reach the real QuickPick
// row, the main item's hover and the task's status bar button.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { commandUri } from '../../../src/ui/text';
import { openTaskList, taskRows, uiButton, useE2e, viewButtonIds, viewItem, waitFor, waitForView } from './helpers';

const wsHelloId = taskId(WORKSPACE_FOLDER_KEY, 'workspace hello');
const ICON = 'rocket';
const DETAIL = 'Says hello from the workspace file';

/** The hover line of the task with `id`: the line that holds its run link. */
function hoverLine(markdown: string, id: string): string | undefined {
  const runLink = commandUri(COMMANDS.runTask, [id]);
  return markdown.split('\n').find((line) => line.includes(runLink));
}

describe('e2e: comment tags', () => {
  const e2e = useE2e();

  it('builds ws hello with its comment icon and detail, pinned by its comment', async () => {
    const { services } = e2e().extension;
    const view = await waitForView(services, (v) => viewItem(v, wsHelloId) !== undefined, 'ws hello should be in the view');
    const item = viewItem(view, wsHelloId);
    assert.equal(item?.name, 'ws hello');
    assert.equal(item?.pinSource, 'comment');
    assert.equal(item?.icon?.id, ICON);
    assert.equal(item?.detail, DETAIL);
  });

  it('shows the comment icon and detail on the QuickPick row of ws hello', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    const row = taskRows(quickPick).find((r) => r.task.entry.id === wsHelloId);
    assert.ok(row, 'ws hello should have a row');
    assert.equal(row.label, 'ws hello');
    assert.equal(row.description, DETAIL);
    assert.ok(row.iconPath instanceof vscode.ThemeIcon, 'the row should have a codicon');
    assert.equal(row.iconPath.id, ICON);
  });

  it('shows the comment icon and detail on the hover line of ws hello', async () => {
    const { ui } = e2e().extension;
    const line = await waitFor(() => {
      const value = ui.statusBar.mainItem?.tooltip;
      return value instanceof vscode.MarkdownString ? hoverLine(value.value, wsHelloId) : undefined;
    }, 'the hover should have a line for ws hello');
    assert.ok(line.startsWith(`$(${ICON}) [ws hello](`), line);
    assert.ok(line.includes(DETAIL), line);
  });

  it('shows the comment icon on the button of ws hello and the detail as its tooltip', async () => {
    const { services, ui } = e2e().extension;
    await waitForView(services, (v) => viewButtonIds(v).includes(wsHelloId), 'ws hello should have a button');
    const button = uiButton(ui, wsHelloId);
    assert.ok(button, 'ws hello should have a status bar button');
    assert.equal(button.text, `$(${ICON}) ws hello`);
    assert.equal(button.tooltip, DETAIL);
  });
});
