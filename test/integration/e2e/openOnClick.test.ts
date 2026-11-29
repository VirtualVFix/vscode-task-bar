import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { ClickTarget } from '../../../src/model';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { folderNamed, keyOf, openTaskList, uiButtonIds, useE2e, waitFor, waitForView, type E2eContext } from './helpers';

/** VS Code's own command that shows and focuses the hover of the focused element. */
const SHOW_HOVER = 'workbench.action.showHover';

/** Sets `taskBar.list.openOnClick` and waits until the view is built with it. */
async function setOpenOnClick({ extension, settings }: E2eContext, target: ClickTarget): Promise<void> {
  await settings.set('list.openOnClick', target, vscode.ConfigurationTarget.Workspace);
  await waitForView(extension.services, (v) => v.settings.openOnClick === target, `openOnClick should become ${target}`);
}

/** Sets `taskBar.statusBar.showMainItem` and waits until the view is built with it. */
async function setShowMainItem({ extension, settings }: E2eContext, show: boolean): Promise<void> {
  await settings.set('statusBar.showMainItem', show, vscode.ConfigurationTarget.Workspace);
  await waitForView(extension.services, (v) => v.settings.showMainItem === show, `showMainItem should become ${String(show)}`);
}

/** The command id a status bar item runs on a click. */
function clickCommand(item: vscode.StatusBarItem | undefined): string | undefined {
  const command = item?.command;
  return typeof command === 'string' ? command : command?.command;
}

/** The task ids passed to every `command:taskBar.runTask` link, decoded the way VS Code's command opener does. */
function runTaskLinkIds(markdown: string): unknown[] {
  const ids: unknown[] = [];
  for (const match of markdown.matchAll(/\(command:taskBar\.runTask\?([^\s)]+)/g)) {
    const query = vscode.Uri.parse(`command:taskBar.runTask?${match[1] ?? ''}`).query;
    const args: unknown = JSON.parse(decodeURIComponent(query));
    if (Array.isArray(args)) {
      ids.push(...args);
    }
  }
  return ids;
}

/** Checks that the main item's tooltip is the trusted Markdown task list with a run link for alpha's build. */
function assertListTooltip(main: vscode.StatusBarItem): void {
  const tooltip = main.tooltip;
  assert.ok(tooltip instanceof vscode.MarkdownString, 'the tooltip should be a MarkdownString');
  const trusted = tooltip.isTrusted;
  assert.ok(typeof trusted === 'object', 'isTrusted should list the enabled commands');
  assert.ok(trusted.enabledCommands.includes(COMMANDS.runTask), 'taskBar.runTask should be enabled');
  assert.ok(runTaskLinkIds(tooltip.value).includes(taskId(keyOf(folderNamed('alpha')), 'build')), 'alpha build should have a run link');
}

describe('e2e: openOnClick and showMainItem', () => {
  const e2e = useE2e();

  it('shows the hover on a click in statusBar mode when VS Code has the command, else opens the QuickPick', async () => {
    const context = e2e();
    await setOpenOnClick(context, 'statusBar');
    const offered = (await vscode.commands.getCommands(true)).includes(SHOW_HOVER);
    const expected = offered ? SHOW_HOVER : COMMANDS.showTasks;
    await waitFor(() => clickCommand(context.extension.ui.statusBar.mainItem) === expected, `the main item should run ${expected}`);
  });

  it('gives the main item the trusted Markdown task list as its tooltip in statusBar mode', async () => {
    const context = e2e();
    await setOpenOnClick(context, 'statusBar');
    const main = await waitFor(() => context.extension.ui.statusBar.mainItem, 'statusBar mode should have a main item');
    assertListTooltip(main);
  });

  it('opens the QuickPick on a click in quickPick mode', async () => {
    const context = e2e();
    await setOpenOnClick(context, 'quickPick');
    const main = await waitFor(() => context.extension.ui.statusBar.mainItem, 'quickPick mode should have a main item');
    assert.equal(clickCommand(main), COMMANDS.showTasks);
  });

  it('keeps the trusted Markdown task list as the tooltip in quickPick mode', async () => {
    const context = e2e();
    await setOpenOnClick(context, 'quickPick');
    const main = await waitFor(() => context.extension.ui.statusBar.mainItem, 'quickPick mode should have a main item');
    assertListTooltip(main);
  });

  it('has no main item with showMainItem false', async () => {
    const context = e2e();
    await setShowMainItem(context, false);
    await waitFor(() => context.extension.ui.statusBar.mainItem === undefined, 'showMainItem false should drop the main item');
  });

  it('keeps the task buttons with showMainItem false', async () => {
    const context = e2e();
    await setShowMainItem(context, false);
    await waitFor(() => context.extension.ui.statusBar.mainItem === undefined, 'showMainItem false should drop the main item');
    const buttons = uiButtonIds(context.extension.ui);
    for (const id of [taskId(keyOf(folderNamed('alpha')), 'build'), taskId(WORKSPACE_FOLDER_KEY, 'workspace hello')]) {
      assert.ok(buttons.includes(id), `the status bar should keep a button for ${id}`);
    }
  });

  it('still opens the QuickPick with taskBar.showTasks when showMainItem is false', async () => {
    const context = e2e();
    await setShowMainItem(context, false);
    const quickPick = await openTaskList(context.extension.ui);
    assert.ok(quickPick.items.some((item) => item.type === 'task'), 'the list should have task rows');
  });

  it('still opens the QuickPick with taskBar.showTasks in statusBar mode', async () => {
    const context = e2e();
    await setOpenOnClick(context, 'statusBar');
    const quickPick = await openTaskList(context.extension.ui);
    assert.ok(quickPick.items.some((item) => item.type === 'task'), 'the list should have task rows');
  });
});
