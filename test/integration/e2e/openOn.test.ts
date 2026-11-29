import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { OpenOn } from '../../../src/model';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { folderNamed, keyOf, openTaskList, uiButtonIds, useE2e, waitFor, waitForView, type E2eContext } from './helpers';

/** Sets `taskBar.list.openOn` and waits until the view is built with it. */
async function setOpenOn({ extension, settings }: E2eContext, mode: OpenOn): Promise<void> {
  await settings.set('list.openOn', mode, vscode.ConfigurationTarget.Workspace);
  await waitForView(extension.services, (v) => v.settings.openOn === mode, `openOn should become ${mode}`);
}

/** The command id a status bar item runs on a click. */
function clickCommand(item: vscode.StatusBarItem): string | undefined {
  const command = item.command;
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

describe('e2e: openOn modes', () => {
  const e2e = useE2e();

  it('gives the main item a plain string tooltip and the showTasks command in click mode', async () => {
    const context = e2e();
    await setOpenOn(context, 'click');
    const main = await waitFor(() => context.extension.ui.statusBar.mainItem, 'click mode should have a main item');
    assert.equal(typeof main.tooltip, 'string');
    assert.equal(clickCommand(main), COMMANDS.showTasks);
  });

  it('gives the main item a trusted Markdown tooltip with taskBar.runTask links in hover mode', async () => {
    const context = e2e();
    await setOpenOn(context, 'hover');
    const main = await waitFor(() => context.extension.ui.statusBar.mainItem, 'hover mode should have a main item');
    const tooltip = main.tooltip;
    assert.ok(tooltip instanceof vscode.MarkdownString, 'the tooltip should be a MarkdownString');
    const trusted = tooltip.isTrusted;
    assert.ok(typeof trusted === 'object', 'isTrusted should list the enabled commands');
    assert.ok(trusted.enabledCommands.includes(COMMANDS.runTask), 'taskBar.runTask should be enabled');
    assert.ok(runTaskLinkIds(tooltip.value).includes(taskId(keyOf(folderNamed('alpha')), 'build')), 'alpha build should have a run link');
  });

  it('opens the task list on a click in hover mode', async () => {
    const context = e2e();
    await setOpenOn(context, 'hover');
    const main = await waitFor(() => context.extension.ui.statusBar.mainItem, 'hover mode should have a main item');
    assert.equal(clickCommand(main), COMMANDS.showTasks);
  });

  it('has no main item in commandPalette mode', async () => {
    const context = e2e();
    await setOpenOn(context, 'commandPalette');
    await waitFor(() => context.extension.ui.statusBar.mainItem === undefined, 'commandPalette mode should drop the main item');
  });

  it('keeps the task buttons in commandPalette mode', async () => {
    const context = e2e();
    await setOpenOn(context, 'commandPalette');
    await waitFor(() => context.extension.ui.statusBar.mainItem === undefined, 'commandPalette mode should drop the main item');
    const buttons = uiButtonIds(context.extension.ui);
    for (const id of [taskId(keyOf(folderNamed('alpha')), 'build'), taskId(WORKSPACE_FOLDER_KEY, 'workspace hello')]) {
      assert.ok(buttons.includes(id), `the status bar should keep a button for ${id}`);
    }
  });

  it('still opens the task list with taskBar.showTasks in commandPalette mode', async () => {
    const context = e2e();
    await setOpenOn(context, 'commandPalette');
    const quickPick = await openTaskList(context.extension.ui);
    assert.ok(quickPick.items.some((item) => item.type === 'task'), 'the list should have task rows');
  });
});
