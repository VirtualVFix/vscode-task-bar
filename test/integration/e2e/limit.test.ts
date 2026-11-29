// `taskBar.statusBar.limit` with `items: all`, so there are more candidates than the limit. No editor is open, so the
// candidates are every listed task without a `filePattern` ("test current file" and "bad pattern" have one).
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { TaskView } from '../../../src/model';
import { uiButtonIds, useE2e, viewButtonIds, viewItems, waitForView, type E2eContext } from './helpers';

/** Sets `items: all` and the limit, then waits for a view built with both. */
async function withLimit({ extension, settings }: E2eContext, limit: number | null): Promise<TaskView> {
  await settings.set('statusBar.items', 'all', vscode.ConfigurationTarget.Workspace);
  await settings.set('statusBar.limit', limit, vscode.ConfigurationTarget.Workspace);
  return waitForView(
    extension.services,
    (v) => v.settings.statusBarItems === 'all' && v.settings.statusBarLimit === limit,
    `statusBar.limit should become ${String(limit)}`,
  );
}

/** Ids of every task that gets a button when nothing limits them, in list order. */
function unlimitedIds(view: TaskView): string[] {
  return viewItems(view)
    .filter((item) => !item.entry.statusBar.filePattern)
    .map((item) => item.entry.id);
}

describe('e2e: statusBar.limit', () => {
  const e2e = useE2e();

  it('shows no task buttons with limit 0', async () => {
    const view = await withLimit(e2e(), 0);
    assert.deepEqual(viewButtonIds(view), []);
    assert.deepEqual(uiButtonIds(e2e().extension.ui), []);
  });

  it('shows the first two task buttons with limit 2', async () => {
    const view = await withLimit(e2e(), 2);
    const expected = unlimitedIds(view).slice(0, 2);
    assert.equal(expected.length, 2, 'the fixture should have more than two candidates');
    assert.deepEqual(viewButtonIds(view), expected);
    assert.deepEqual(uiButtonIds(e2e().extension.ui), expected);
  });

  it('shows a button for every candidate with limit null', async () => {
    const view = await withLimit(e2e(), null);
    const expected = unlimitedIds(view);
    assert.ok(expected.length > 2, 'the fixture should have more than two candidates');
    assert.deepEqual(viewButtonIds(view), expected);
    assert.deepEqual(uiButtonIds(e2e().extension.ui), expected);
  });
});
