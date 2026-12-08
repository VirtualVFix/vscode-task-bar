import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS, VSCODE_RUN_TASK_COMMAND } from '../../../src/constants';
import type { CoreFunctions } from '../../../src/contracts';
import { parseTaskFile } from '../../../src/core/parse';
import { buildView } from '../../../src/core/view';
import { taskId, type TaskView } from '../../../src/model';
import { buildPickItems, TaskList, type RowAction, type RowButton, type TaskPickItem } from '../../../src/ui/quickPick';
import {
  alpha,
  closeAllEditors,
  Harness,
  HeldTaskFile,
  InfoMessageStub,
  keyOf,
  ReadFileStub,
  readText,
  tasksJsonUri,
  withTaskHidden,
  withTaskObjectReplaced,
} from '../services/helpers';
import { ALPHA, BETA, folder, group, item, listOrder, pinnedItem, view } from './builders';
import { FAKE_FAILURE, FakeServices, type FakeServicesOptions } from './fakeServices';
import { closeQuickOpen, delay, stubExecuteCommand, waitFor, type ExecuteCommandStub } from './helpers';

type TaskRow = Extract<TaskPickItem, { type: 'task' }>;

function taskRows(items: readonly TaskPickItem[]): TaskRow[] {
  return items.flatMap((i) => (i.type === 'task' ? [i] : []));
}

function rowFor(items: readonly TaskPickItem[], id: string): TaskRow {
  const row = taskRows(items).find((r) => r.task.entry.id === id);
  assert.ok(row, `no row for ${id}`);
  return row;
}

/** The row's buttons typed as `RowButton`. `QuickPickItem.buttons` intersects with them and hides `action`. */
function buttonsOf(row: TaskRow): readonly RowButton[] {
  const buttons: readonly RowButton[] = row.buttons;
  return buttons;
}

function actionsOf(row: TaskRow): RowAction[] {
  return buttonsOf(row).map((b) => b.action);
}

function buttonFor(row: TaskRow, action: RowAction): RowButton {
  const button = buttonsOf(row).find((b) => b.action === action);
  assert.ok(button, `no ${action} button on ${row.task.entry.id}`);
  return button;
}

function themeIconId(icon: TaskPickItem['iconPath']): string | undefined {
  assert.ok(icon === undefined || icon instanceof vscode.ThemeIcon, 'row icons should be ThemeIcons');
  return icon?.id;
}

const lint = pinnedItem('lint', { name: 'Lint', icon: { id: 'checklist' } });
const build = item('build', { name: 'Build', detail: 'Compiles it', icon: { id: 'tools', color: 'terminal.ansiRed' } });
const watch = pinnedItem('watch', { name: 'Watch', pinSource: 'comment' });
const test = item('test', { folder: BETA, name: 'Test' });
const serve = pinnedItem('serve', { folder: BETA, name: 'Serve' });

const twoGroups = view({
  groups: [group(ALPHA, [lint, watch], [build]), group(BETA, [serve], [test])],
});

const oneGroup = view({ groups: [group(ALPHA, [lint], [build])] });

describe('ui quick pick', () => {
  describe('buildPickItems', () => {
    it('puts a separator named after each folder before its rows with showGroupHeaders', () => {
      const items = buildPickItems(twoGroups);
      const first = items[0];
      assert.ok(first);
      assert.equal(first.type, 'separator');
      assert.equal(first.kind, vscode.QuickPickItemKind.Separator);
      assert.equal(first.label, 'alpha');
      const betaAt = items.findIndex((i) => i.type === 'separator' && i.label === 'beta');
      assert.ok(betaAt > 0, 'beta separator');
      assert.equal(items.indexOf(rowFor(items, serve.entry.id)), betaAt + 1);
    });

    it('trims the folder name of a separator and falls back to "Folder" when it is blank', () => {
      const blank = folder('   ', 'file:///work/blank');
      const spaced = folder('  gamma  ', 'file:///work/gamma');
      const v = view({ groups: [group(blank, [], [item('x', { folder: blank })]), group(spaced, [], [item('y', { folder: spaced })])] });
      const labels = buildPickItems(v).flatMap((i) => (i.type === 'separator' ? [i.label] : []));
      assert.deepEqual(labels, ['Folder', 'gamma', '']);
    });

    it('has no folder separators without showGroupHeaders', () => {
      const items = buildPickItems(oneGroup);
      const separatorAt = items.flatMap((i, index) => (i.type === 'separator' ? [index] : []));
      assert.deepEqual(separatorAt, [items.length - 2], 'only the separator before Run Task...');
      assert.equal(items[0]?.type, 'task');
    });

    it('lists pinned rows before unpinned ones, per group, in view order', () => {
      const rows = taskRows(buildPickItems(twoGroups));
      assert.deepEqual(
        rows.map((r) => r.task.entry.id),
        listOrder(twoGroups).map((i) => i.entry.id),
      );
    });

    it('marks separators with the separator kind', () => {
      for (const i of buildPickItems(twoGroups)) {
        assert.equal(i.kind === vscode.QuickPickItemKind.Separator, i.type === 'separator', i.label);
      }
    });

    it('labels a row with the task name', () => {
      assert.equal(rowFor(buildPickItems(oneGroup), build.entry.id).label, 'Build');
    });

    it('keeps icon syntax in a row label', () => {
      const deploy = item('deploy', { name: '$(rocket) Deploy' });
      const items = buildPickItems(view({ groups: [group(ALPHA, [], [deploy])] }));
      assert.equal(rowFor(items, deploy.entry.id).label, '$(rocket) Deploy');
    });

    for (const blank of ['', '   ']) {
      it(`labels a row with the entry label when the name is ${JSON.stringify(blank)}`, () => {
        const unnamed = item('compile', { name: blank });
        const items = buildPickItems(view({ groups: [group(ALPHA, [], [unnamed])] }));
        assert.equal(rowFor(items, unnamed.entry.id).label, 'compile');
      });
    }

    it('trims the name in a row label', () => {
      const spaced = item('compile', { name: '  Build it  ' });
      const items = buildPickItems(view({ groups: [group(ALPHA, [], [spaced])] }));
      assert.equal(rowFor(items, spaced.entry.id).label, 'Build it');
    });

    it('describes a row with the task detail', () => {
      assert.equal(rowFor(buildPickItems(oneGroup), build.entry.id).description, 'Compiles it');
    });

    it('has no description without a detail', () => {
      assert.equal(rowFor(buildPickItems(oneGroup), lint.entry.id).description ?? '', '');
    });

    it('shows the task icon as a ThemeIcon', () => {
      assert.equal(themeIconId(rowFor(buildPickItems(oneGroup), lint.entry.id).iconPath), 'checklist');
    });

    it('shows the icon without its color', () => {
      const icon = rowFor(buildPickItems(oneGroup), build.entry.id).iconPath;
      assert.ok(icon instanceof vscode.ThemeIcon);
      assert.equal(icon.id, 'tools');
      assert.equal(icon.color, undefined);
    });

    it('spins the icon of a running task', () => {
      const running = { ...build, running: true };
      const items = buildPickItems(view({ groups: [group(ALPHA, [], [running])] }));
      assert.equal(themeIconId(rowFor(items, build.entry.id).iconPath), 'tools~spin');
    });

    it('shows a sync spinner for a running task without an icon', () => {
      const running = item('x', { running: true });
      const items = buildPickItems(view({ groups: [group(ALPHA, [], [running])] }));
      assert.equal(themeIconId(rowFor(items, running.entry.id).iconPath), 'sync~spin');
    });

    it('has no icon for a task without one that is not running', () => {
      const plain = item('x');
      const items = buildPickItems(view({ groups: [group(ALPHA, [], [plain])] }));
      assert.equal(rowFor(items, plain.entry.id).iconPath, undefined);
    });

    it('gives an unpinned row go to definition and pin buttons', () => {
      const row = rowFor(buildPickItems(twoGroups), build.entry.id);
      assert.deepEqual(
        actionsOf(row),
        ['goToDefinition', 'pin'],
      );
    });

    it('gives a row pinned from the UI go to definition and unpin buttons', () => {
      const row = rowFor(buildPickItems(twoGroups), lint.entry.id);
      assert.deepEqual(
        actionsOf(row),
        ['goToDefinition', 'unpin'],
      );
    });

    it('gives a comment-pinned row a button that reveals the comment instead of unpinning', () => {
      const row = rowFor(buildPickItems(twoGroups), watch.entry.id);
      assert.deepEqual(
        actionsOf(row),
        ['goToDefinition', 'revealPinComment'],
      );
    });

    it('gives the comment-pin button a tooltip that differs from a plain unpin', () => {
      const items = buildPickItems(twoGroups);
      const reveal = buttonFor(rowFor(items, watch.entry.id), 'revealPinComment');
      const unpin = buttonFor(rowFor(items, lint.entry.id), 'unpin');
      assert.ok(reveal.tooltip, 'reveal tooltip');
      assert.ok(unpin.tooltip, 'unpin tooltip');
      assert.notEqual(reveal.tooltip, unpin.tooltip);
    });

    it('tells the user the comment-pin button opens the pin comment', () => {
      const reveal = buttonFor(rowFor(buildPickItems(twoGroups), watch.entry.id), 'revealPinComment');
      assert.equal(reveal.tooltip, 'Pinned by a comment in the task file: open it to unpin');
    });

    it('gives an item with pinned false a pin button even with a comment pin source', () => {
      const stale = { ...watch, pinned: false };
      const row = rowFor(buildPickItems(view({ groups: [group(ALPHA, [], [stale])] })), stale.entry.id);
      assert.deepEqual(actionsOf(row), ['goToDefinition', 'pin']);
    });

    it('gives every row button a codicon and a tooltip', () => {
      for (const row of taskRows(buildPickItems(twoGroups))) {
        for (const button of buttonsOf(row)) {
          assert.ok(button.iconPath instanceof vscode.ThemeIcon, `${row.task.entry.id} ${button.action}`);
          assert.ok(button.tooltip, `${row.task.entry.id} ${button.action}`);
        }
      }
    });

    it('keeps the task item on its row', () => {
      assert.equal(rowFor(buildPickItems(oneGroup), build.entry.id).task, build);
    });

    it('ends with a separator and the Run Task... row', () => {
      const items = buildPickItems(twoGroups);
      const last = items[items.length - 1];
      const beforeLast = items[items.length - 2];
      assert.equal(beforeLast?.type, 'separator');
      assert.equal(last?.type, 'runTask');
      assert.match(last?.label ?? '', /Run Task/);
    });

    it('always shows the Run Task... row while filtering', () => {
      const items = buildPickItems(oneGroup);
      assert.equal(items[items.length - 1]?.alwaysShow, true);
    });

    it('offers only the Run Task... row for an empty view', () => {
      const items = buildPickItems(view());
      assert.equal(taskRows(items).length, 0);
      assert.equal(items[items.length - 1]?.type, 'runTask');
      assert.equal(items.filter((i) => i.type === 'runTask').length, 1);
    });

    it('keeps tasks with the same label in different folders as separate rows', () => {
      const alphaBuild = item('build', { name: 'Build' });
      const betaBuild = item('build', { folder: BETA, name: 'Build' });
      const items = buildPickItems(view({ groups: [group(ALPHA, [], [alphaBuild]), group(BETA, [], [betaBuild])] }));
      assert.deepEqual(
        taskRows(items).map((r) => r.task.entry.id),
        [alphaBuild.entry.id, betaBuild.entry.id],
      );
    });
  });

  describe('TaskList', () => {
    let fake = new FakeServices();
    let list: TaskList | undefined;
    let commandStub: ExecuteCommandStub | undefined;

    function open(
      initial: TaskView = twoGroups,
      options: FakeServicesOptions = {},
    ): { list: TaskList; quickPick: vscode.QuickPick<TaskPickItem> } {
      fake = new FakeServices(initial, options);
      list = new TaskList(fake);
      list.show();
      const quickPick = list.quickPick;
      assert.ok(quickPick, 'the list should be open');
      return { list, quickPick };
    }

    function activeTaskId(quickPick: vscode.QuickPick<TaskPickItem>): string | undefined {
      const active = quickPick.activeItems[0];
      return active?.type === 'task' ? active.task.entry.id : undefined;
    }

    afterEach(async () => {
      commandStub?.restore();
      commandStub = undefined;
      list?.dispose();
      list = undefined;
      fake.dispose();
      fake = new FakeServices();
      await closeQuickOpen();
    });

    it('is closed before show', () => {
      fake = new FakeServices(twoGroups);
      list = new TaskList(fake);
      assert.equal(list.quickPick, undefined);
    });

    it('opens with the items of the current view', () => {
      const { quickPick } = open();
      assert.deepEqual(
        quickPick.items.map((i) => (i.type === 'task' ? i.task.entry.id : i.type)),
        buildPickItems(twoGroups).map((i) => (i.type === 'task' ? i.task.entry.id : i.type)),
      );
    });

    it('has a placeholder and matches on the description', () => {
      const { quickPick } = open();
      assert.ok(quickPick.placeholder, 'placeholder');
      assert.equal(quickPick.matchOnDescription, true);
    });

    it('reuses the open QuickPick when shown again', () => {
      const { list: opened, quickPick } = open();
      opened.show();
      assert.equal(opened.quickPick, quickPick);
    });

    it('runs the accepted task and closes', async () => {
      const { list: opened, quickPick } = open();
      await opened.accept(rowFor(quickPick.items, build.entry.id));
      assert.deepEqual(fake.idsFor('run'), [build.entry.id]);
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });

    it('runs VS Code Run Task for the Run Task... row and closes without running a task', async () => {
      commandStub = stubExecuteCommand([VSCODE_RUN_TASK_COMMAND]);
      const { list: opened, quickPick } = open();
      const runTaskRow = quickPick.items.find((i) => i.type === 'runTask');
      assert.ok(runTaskRow);
      await opened.accept(runTaskRow);
      assert.ok(commandStub.executed.includes(VSCODE_RUN_TASK_COMMAND), commandStub.executed.join(', '));
      assert.equal(fake.idsFor('run').length, 0);
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });

    it('does nothing when a separator is accepted', async () => {
      commandStub = stubExecuteCommand([VSCODE_RUN_TASK_COMMAND]);
      const { list: opened, quickPick } = open();
      const separator = quickPick.items.find((i) => i.type === 'separator');
      assert.ok(separator);
      await opened.accept(separator);
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(!commandStub.executed.includes(VSCODE_RUN_TASK_COMMAND));
    });

    it('runs the active row on Enter', async () => {
      const { list: opened, quickPick } = open();
      const firstId = listOrder(twoGroups)[0]?.entry.id;
      await waitFor(() => activeTaskId(quickPick) === firstId, 'the first row should become active');
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      await waitFor(() => fake.idsFor('run').length === 1, 'a task should run');
      assert.deepEqual(fake.idsFor('run'), [firstId]);
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });

    /** Opens a list whose `run` rejects and accepts the first row with Enter. */
    async function acceptFirstRowWithFailingRun(): Promise<TaskList> {
      const { list: opened, quickPick } = open(twoGroups, { failing: ['run', 'goToDefinition'] });
      const firstId = listOrder(twoGroups)[0]?.entry.id;
      await waitFor(() => activeTaskId(quickPick) === firstId, 'the first row should become active');
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      await waitFor(() => fake.idsFor('run').length === 1, 'the task should be run');
      return opened;
    }

    it('logs a failure to run the task picked with Enter', async () => {
      await acceptFirstRowWithFailingRun();
      await waitFor(() => fake.log.errors.includes('Task list action failed'), 'the failure should be logged');
    });

    it('passes the error of a failed run to the log', async () => {
      await acceptFirstRowWithFailingRun();
      await waitFor(() => fake.log.errors.length > 0, 'the failure should be logged');
      assert.deepEqual(fake.log.errorCauses, [FAKE_FAILURE]);
    });

    it('logs a failed run once', async () => {
      await acceptFirstRowWithFailingRun();
      await waitFor(() => fake.log.errors.length > 0, 'the failure should be logged');
      await delay(100);
      assert.deepEqual(fake.log.errors, ['Task list action failed']);
    });

    it('closes the list even when running the task fails', async () => {
      const opened = await acceptFirstRowWithFailingRun();
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });

    it('leaves no unhandled rejection when running the task fails', async () => {
      const unhandled: unknown[] = [];
      const listener = (reason: unknown): void => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', listener);
      try {
        await acceptFirstRowWithFailingRun();
        await waitFor(() => fake.log.errors.length > 0, 'the failure should be logged');
        await delay(100);
        assert.ok(!unhandled.includes(FAKE_FAILURE), 'the failed run should not reject unhandled');
      } finally {
        process.off('unhandledRejection', listener);
      }
    });

    it('logs nothing when running the task works', async () => {
      const { quickPick } = open();
      const firstId = listOrder(twoGroups)[0]?.entry.id;
      await waitFor(() => activeTaskId(quickPick) === firstId, 'the first row should become active');
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      await waitFor(() => fake.idsFor('run').length === 1, 'a task should run');
      await delay(100);
      assert.deepEqual(fake.log.errors, []);
    });

    it('pins from the pin button and stays open', async () => {
      const { list: opened, quickPick } = open();
      const row = rowFor(quickPick.items, build.entry.id);
      await opened.triggerButton(row, buttonFor(row, 'pin'));
      assert.deepEqual(fake.idsFor('pin'), [build.entry.id]);
      await delay(200);
      assert.equal(opened.quickPick, quickPick);
    });

    it('unpins from the unpin button and stays open', async () => {
      const { list: opened, quickPick } = open();
      const row = rowFor(quickPick.items, lint.entry.id);
      await opened.triggerButton(row, buttonFor(row, 'unpin'));
      assert.deepEqual(fake.idsFor('unpin'), [lint.entry.id]);
      await delay(200);
      assert.equal(opened.quickPick, quickPick);
    });

    // The row may be older than a saved change, so the services look up the pin source when the unpin runs and
    // open the comment when there still is one. Opening it from the row would open a comment that may be gone.
    it('TB-15: hands a comment pin to the services to unpin from its pin button, which open the comment if it is still there', async () => {
      const { list: opened, quickPick } = open();
      const row = rowFor(quickPick.items, watch.entry.id);
      await opened.triggerButton(row, buttonFor(row, 'revealPinComment'));
      assert.deepEqual(fake.idsFor('unpin'), [watch.entry.id]);
    });

    it('TB-15: does not open the pin comment of a comment pin from the row its pin button is on', async () => {
      const { list: opened, quickPick } = open();
      const row = rowFor(quickPick.items, watch.entry.id);
      await opened.triggerButton(row, buttonFor(row, 'revealPinComment'));
      assert.equal(fake.idsFor('revealPinComment').length, 0);
    });

    describe('the Unpin button while the reload of a saved pin comment is still pending (real services)', function () {
      this.timeout(30000);
      /** Section A's real parser and view builder, so the pin source comes out as in the extension. */
      const realCore: CoreFunctions = { parseTaskFile, buildView };
      const timeoutMs = 5000;
      const alphaTestId = (): string => taskId(keyOf(alpha()), 'test');
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      function storedPins(): string[] {
        return harness.memento.get<string[]>(STATE_KEYS.pins) ?? [];
      }

      /**
       * Real services with alpha `test` pinned in workspace state and the list open on them. A `// @tasks.pin` comment
       * is saved above alpha `test`, then the row's Unpin button, built before the save, is pressed after the watcher
       * fired but before the reload that reads the comment publishes. Resolves with the file and where the comment is.
       */
      async function pressUnpinDuringPendingReload(): Promise<{ file: vscode.Uri; comment: vscode.Position }> {
        await harness.memento.update(STATE_KEYS.pins, [alphaTestId()]);
        const { services } = harness.start(harness.memento, realCore);
        await services.ready;
        const opened = new TaskList(services);
        list = opened;
        opened.show();
        const quickPick = opened.quickPick;
        assert.ok(quickPick, 'the list should be open');
        const row = rowFor(quickPick.items, alphaTestId());
        const unpin = buttonFor(row, 'unpin');

        const file = tasksJsonUri(alpha());
        const lines = (await readText(file.fsPath)).split('\n');
        const objectLine = lines.findIndex((line) => line.includes('"label": "test"')) - 1;
        assert.ok(objectLine >= 0, 'alpha tasks.json should have a task labeled test');
        const indent = /^[ \t]*/.exec(lines[objectLine] ?? '')?.[0] ?? '';
        lines.splice(objectLine, 0, `${indent}// @tasks.pin`);

        const reads = new ReadFileStub(harness.stubs);
        reads.hold(file);
        await harness.files.write(file.fsPath, lines.join('\n'));
        await waitFor(() => reads.readsOf(file) > 0, 'the change should start a held reload of alpha tasks.json', timeoutMs);
        // Every watcher gets the same event; this margin lets the services under test start their own held read too.
        await delay(300);
        const pending = opened.triggerButton(row, unpin);
        await delay(100);
        reads.release(file);
        await pending;
        return { file, comment: new vscode.Position(objectLine, indent.length) };
      }

      it('TB-15: the Unpin button pressed during a pending reload keeps the stored pin of a task that gained a pin comment', async () => {
        await pressUnpinDuringPendingReload();
        assert.ok(storedPins().includes(alphaTestId()), `stored pins: ${JSON.stringify(storedPins())}`);
      });

      it('TB-15: the Unpin button pressed during a pending reload opens the new pin comment at its current place', async () => {
        const { file, comment } = await pressUnpinDuringPendingReload();
        await waitFor(
          () => {
            const editor = vscode.window.activeTextEditor;
            return editor !== undefined && editor.document.uri.fsPath === file.fsPath && editor.selection.active.isEqual(comment);
          },
          `the cursor should be on the pin comment at line ${comment.line + 1}`,
          timeoutMs,
        );
      });
    });

    describe('the pin comment button while the reload of a deleted or moved pin comment is still pending (real services)', function () {
      this.timeout(30000);
      /** Section A's real parser and view builder, so the pin source comes out as in the extension. */
      const realCore: CoreFunctions = { parseTaskFile, buildView };
      const timeoutMs = 5000;
      const alphaBuildId = (): string => taskId(keyOf(alpha()), 'build');
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      function storedPins(): string[] {
        return harness.memento.get<string[]>(STATE_KEYS.pins) ?? [];
      }

      /** The `// @tasks.pin` line right above alpha `build`, and its indent. */
      function buildPinCommentLine(lines: readonly string[]): { line: number; indent: string } {
        const line = lines.findIndex((text) => text.includes('"label": "build"')) - 2;
        assert.ok(line >= 0 && /^\s*\/\/\s*@tasks\.pin\b/.test(lines[line] ?? ''), 'alpha build should have a pin comment right above it');
        return { line, indent: /^[ \t]*/.exec(lines[line] ?? '')?.[0] ?? '' };
      }

      /** Alpha's tasks.json without the pin comment of `build`. */
      function deleteBuildPinComment(text: string): { text: string; comment: vscode.Position } {
        const lines = text.split('\n');
        const { line, indent } = buildPinCommentLine(lines);
        lines.splice(line, 1);
        return { text: lines.join('\n'), comment: new vscode.Position(line, indent.length) };
      }

      /** Alpha's tasks.json with a plain comment line above the pin comment of `build`, and where that comment is now. */
      function moveBuildPinCommentDown(text: string): { text: string; comment: vscode.Position } {
        const lines = text.split('\n');
        const { line, indent } = buildPinCommentLine(lines);
        lines.splice(line, 0, `${indent}// A note that moves the pin comment one line down.`);
        return { text: lines.join('\n'), comment: new vscode.Position(line + 1, indent.length) };
      }

      /**
       * Real services with `pins` stored as UI pins and the list open on them; alpha `build` is pinned by its comment,
       * so its row has the pin comment button. `edit` is saved to alpha's tasks.json, then that button, built before the
       * save, is pressed after the watcher fired but before the reload that reads the change publishes. Resolves with
       * the file and where `edit` says the pin comment is.
       */
      async function pressPinCommentButtonDuringPendingReload(
        pins: readonly string[],
        edit: (text: string) => { text: string; comment: vscode.Position },
      ): Promise<{ file: vscode.Uri; comment: vscode.Position }> {
        await harness.memento.update(STATE_KEYS.pins, [...pins]);
        const { services } = harness.start(harness.memento, realCore);
        await services.ready;
        const opened = new TaskList(services);
        list = opened;
        opened.show();
        const quickPick = opened.quickPick;
        assert.ok(quickPick, 'the list should be open');
        const row = rowFor(quickPick.items, alphaBuildId());
        const button = buttonFor(row, 'revealPinComment');

        const file = tasksJsonUri(alpha());
        const { text, comment } = edit(await readText(file.fsPath));
        const reads = new ReadFileStub(harness.stubs);
        reads.hold(file);
        await harness.files.write(file.fsPath, text);
        await waitFor(() => reads.readsOf(file) > 0, 'the change should start a held reload of alpha tasks.json', timeoutMs);
        // Every watcher gets the same event; this margin lets the services under test start their own held read too.
        await delay(300);
        const pending = opened.triggerButton(row, button);
        await delay(100);
        reads.release(file);
        await pending;
        return { file, comment };
      }

      /** Fails when an editor shows `file`: nothing should have opened it. */
      async function assertNotOpened(file: vscode.Uri): Promise<void> {
        await delay(200);
        const shown = vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath);
        assert.ok(!shown.includes(file.fsPath), `nothing should open ${file.fsPath}: ${JSON.stringify(shown)}`);
      }

      it('TB-15: the pin comment button pressed during a pending reload removes the UI pin of a task whose pin comment was deleted', async () => {
        await pressPinCommentButtonDuringPendingReload([alphaBuildId()], deleteBuildPinComment);
        assert.ok(!storedPins().includes(alphaBuildId()), `stored pins: ${JSON.stringify(storedPins())}`);
      });

      it('TB-15: the pin comment button pressed during a pending reload does not open a deleted pin comment of a task with a UI pin', async () => {
        const { file } = await pressPinCommentButtonDuringPendingReload([alphaBuildId()], deleteBuildPinComment);
        await assertNotOpened(file);
      });

      it('TB-15: the pin comment button pressed during a pending reload opens nothing when the pin comment was deleted', async () => {
        const { file } = await pressPinCommentButtonDuringPendingReload([], deleteBuildPinComment);
        await assertNotOpened(file);
      });

      it('TB-15: the pin comment button pressed during a pending reload opens a moved pin comment at its current place', async () => {
        const { file, comment } = await pressPinCommentButtonDuringPendingReload([], moveBuildPinCommentDown);
        await waitFor(
          () => {
            const editor = vscode.window.activeTextEditor;
            return editor !== undefined && editor.document.uri.fsPath === file.fsPath && editor.selection.active.isEqual(comment);
          },
          `the cursor should be on the pin comment at line ${comment.line + 1}`,
          timeoutMs,
        );
      });
    });

    // A row captured before a saved change, whose task the change hides or removes. Its button is pressed while the
    // reload is held; the services settle first, find nothing to unpin, keep the stored pin and say why.
    describe('a captured row whose task is hidden or removed while the reload is pending (real services)', function () {
      this.timeout(30000);
      /** Section A's real parser and view builder, so the rows come out as in the extension. */
      const realCore: CoreFunctions = { parseTaskFile, buildView };
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      function storedPins(): string[] {
        return harness.memento.get<string[]>(STATE_KEYS.pins) ?? [];
      }

      /**
       * Real services with `pins` stored as UI pins and the list open on them. Captures the row of `id` and its
       * `action` button, saves `edit` of alpha's tasks.json and holds its reload, presses the button, then lets the
       * read go on. Resolves with the file and the information messages once the press is handled.
       */
      async function pressDuringPendingReload(
        pins: readonly string[],
        id: string,
        action: RowAction,
        edit: (text: string) => string,
      ): Promise<{ file: vscode.Uri; info: InfoMessageStub }> {
        await harness.memento.update(STATE_KEYS.pins, [...pins]);
        const { services } = harness.start(harness.memento, realCore);
        await services.ready;
        const opened = new TaskList(services);
        list = opened;
        opened.show();
        const quickPick = opened.quickPick;
        assert.ok(quickPick, 'the list should be open');
        const row = rowFor(quickPick.items, id);
        const button = buttonFor(row, action);
        const info = new InfoMessageStub(harness.stubs);
        const file = tasksJsonUri(alpha());
        const reads = new ReadFileStub(harness.stubs);
        reads.hold(file);
        await harness.files.write(file.fsPath, edit(await readText(file.fsPath)));
        await waitFor(() => reads.readsOf(file) > 0, 'the change should start a held reload of alpha tasks.json', 5000);
        // Every watcher gets the same event; this margin lets the services under test start their own held read too.
        await delay(300);
        const pending = opened.triggerButton(row, button);
        await delay(100);
        reads.release(file);
        await pending;
        return { file, info };
      }

      /** Fails when an editor shows `file`: nothing should have opened it. */
      async function assertNotOpened(file: vscode.Uri): Promise<void> {
        await delay(200);
        const shown = vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath);
        assert.ok(!shown.includes(file.fsPath), `nothing should open ${file.fsPath}: ${JSON.stringify(shown)}`);
      }

      const edits = (label: string): { what: string; edit: (text: string) => string }[] => [
        { what: 'hidden in the saved file', edit: (text) => withTaskHidden(text, label) },
        { what: 'removed from the saved file, which lost its task object', edit: (text) => withTaskObjectReplaced(text, label) },
      ];

      // The Unpin button of a row pinned from the UI.
      const alphaLongId = (): string => taskId(keyOf(alpha()), 'long');
      for (const { what, edit } of edits('long')) {
        const press = () => pressDuringPendingReload([alphaLongId()], alphaLongId(), 'unpin', edit);

        it(`TB-15: the Unpin button of a captured row keeps the stored pin of a task ${what} during the wait`, async () => {
          await press();
          assert.deepEqual(storedPins(), [alphaLongId()]);
        });

        it(`TB-15: the Unpin button of a captured row of a task ${what} during the wait says it can't unpin it, naming the task`, async () => {
          const { info } = await press();
          assert.equal(info.messages.length, 1, `one information message: ${JSON.stringify(info.messages)}`);
          assert.ok(info.messages[0]?.startsWith(`Can't unpin "long": `), `the message should name the task: ${info.messages[0] ?? ''}`);
        });

        it(`TB-15: the Unpin button of a captured row of a task ${what} during the wait opens no editor`, async () => {
          const { file } = await press();
          await assertNotOpened(file);
        });
      }

      // The pin comment button routes through Unpin. Alpha build is pinned by its comment and from the UI.
      const alphaBuildId = (): string => taskId(keyOf(alpha()), 'build');
      for (const { what, edit } of edits('build')) {
        const press = () => pressDuringPendingReload([alphaBuildId()], alphaBuildId(), 'revealPinComment', edit);

        it(`TB-10: the pin comment button of a captured row keeps the stored pin of a task ${what} during the wait`, async () => {
          await press();
          assert.deepEqual(storedPins(), [alphaBuildId()]);
        });

        it(`TB-10: the pin comment button of a captured row of a task ${what} during the wait says it can't unpin it, naming the task`, async () => {
          const { info } = await press();
          assert.equal(info.messages.length, 1, `one information message: ${JSON.stringify(info.messages)}`);
          assert.ok(info.messages[0]?.startsWith(`Can't unpin "build": `), `the message should name the task: ${info.messages[0] ?? ''}`);
        });

        it(`TB-10: the pin comment button of a captured row of a task ${what} during the wait opens no editor`, async () => {
          const { file } = await press();
          await assertNotOpened(file);
        });
      }
    });

    // A first change is held at its read when the Unpin button of a captured row is pressed; a second change, saved
    // and observed while that read is still held, adds a pin comment. The newest pin source decides.
    describe('the Unpin button of a captured row when a second change adds a pin comment (real services)', function () {
      this.timeout(30000);
      const realCore: CoreFunctions = { parseTaskFile, buildView };
      const alphaTestId = (): string => taskId(keyOf(alpha()), 'test');
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      function storedPins(): string[] {
        return harness.memento.get<string[]>(STATE_KEYS.pins) ?? [];
      }

      /**
       * Real services with alpha `test` pinned in workspace state and the list open on them. Captures the row's Unpin
       * button, saves a first change that leaves `test` as it is and holds its reload, presses the button, saves a
       * second change that adds a `// @tasks.pin` comment above `test`, then lets the reads go on.
       */
      async function pressBetweenTwoChanges(): Promise<{ file: vscode.Uri; comment: vscode.Position }> {
        await harness.memento.update(STATE_KEYS.pins, [alphaTestId()]);
        const { services } = harness.start(harness.memento, realCore);
        await services.ready;
        const opened = new TaskList(services);
        list = opened;
        opened.show();
        const quickPick = opened.quickPick;
        assert.ok(quickPick, 'the list should be open');
        const row = rowFor(quickPick.items, alphaTestId());
        const unpin = buttonFor(row, 'unpin');

        const held = new HeldTaskFile(harness, alpha());
        const firstText = `${await held.text()}\n`;
        const lines = firstText.split('\n');
        const objectLine = lines.findIndex((line) => line.includes('"label": "test"')) - 1;
        assert.ok(objectLine >= 0, 'alpha tasks.json should have a task labeled test');
        const indent = /^[ \t]*/.exec(lines[objectLine] ?? '')?.[0] ?? '';
        lines.splice(objectLine, 0, `${indent}// @tasks.pin`);

        await held.saveAndHoldReload(firstText);
        const pending = opened.triggerButton(row, unpin);
        await delay(100);
        await held.saveAndObserve(lines.join('\n'));
        held.release();
        await pending;
        return { file: held.uri, comment: new vscode.Position(objectLine, indent.length) };
      }

      it('TB-15: the Unpin button of a captured row keeps the stored pin of a task that a second change, saved during the held reload of the first, gave a pin comment', async () => {
        await pressBetweenTwoChanges();
        assert.ok(storedPins().includes(alphaTestId()), `stored pins: ${JSON.stringify(storedPins())}`);
      });

      it('TB-15: the Unpin button of a captured row opens the pin comment a second change, saved during the held reload of the first, added', async () => {
        const { file, comment } = await pressBetweenTwoChanges();
        await waitFor(
          () => {
            const editor = vscode.window.activeTextEditor;
            return editor !== undefined && editor.document.uri.fsPath === file.fsPath && editor.selection.active.isEqual(comment);
          },
          `the cursor should be on the pin comment at line ${comment.line + 1}`,
          5000,
        );
      });
    });

    describe('the Go to Definition button while the reload of a saved change is still pending (real services)', function () {
      this.timeout(30000);
      /** Section A's real parser and view builder, so the rows come out as in the extension. */
      const realCore: CoreFunctions = { parseTaskFile, buildView };
      const timeoutMs = 5000;
      const alphaBuildId = (): string => taskId(keyOf(alpha()), 'build');
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        // The task file is closed, so no unsaved editor text can hand over the new position.
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      /** Where `"label": "build"` starts in `text`. */
      function buildLabel(text: string): vscode.Position {
        const lines = text.split('\n');
        const needle = '"label": "build"';
        const line = lines.findIndex((candidate) => candidate.includes(needle));
        assert.ok(line >= 0, 'alpha tasks.json should have a task labeled build');
        return new vscode.Position(line, (lines[line] ?? '').indexOf(needle));
      }

      /** Alpha's tasks.json with a plain comment line right below `"tasks": [`, which moves every task one line down. */
      function withLineAboveTheTasks(text: string): string {
        const lines = text.split('\n');
        const arrayLine = lines.findIndex((line) => line.includes('"tasks": ['));
        assert.ok(arrayLine >= 0, 'alpha tasks.json should have a tasks array');
        lines.splice(arrayLine + 1, 0, '    // A note that moves every task one line down.');
        return lines.join('\n');
      }

      /** Alpha's tasks.json with `build` renamed, so no task has its id. */
      function withBuildRenamed(text: string): string {
        assert.ok(text.includes('"label": "build"'), 'alpha tasks.json should have a task labeled build');
        return text.replace('"label": "build"', '"label": "build renamed"');
      }

      /**
       * Real services with the list open on them. `edit` is saved to alpha's tasks.json, then the Go to Definition
       * button of alpha `build`'s row, built before the save, is pressed after the watcher fired but before the reload
       * that reads the change publishes. Resolves with the file, the text saved and the information messages.
       */
      async function pressGoToDefinitionDuringPendingReload(
        edit: (text: string) => string,
      ): Promise<{ file: vscode.Uri; saved: string; info: InfoMessageStub }> {
        const { services } = harness.start(harness.memento, realCore);
        await services.ready;
        const opened = new TaskList(services);
        list = opened;
        opened.show();
        const quickPick = opened.quickPick;
        assert.ok(quickPick, 'the list should be open');
        const row = rowFor(quickPick.items, alphaBuildId());
        const button = buttonFor(row, 'goToDefinition');

        const file = tasksJsonUri(alpha());
        const saved = edit(await readText(file.fsPath));
        const info = new InfoMessageStub(harness.stubs);
        const reads = new ReadFileStub(harness.stubs);
        reads.hold(file);
        await harness.files.write(file.fsPath, saved);
        await waitFor(() => reads.readsOf(file) > 0, 'the change should start a held reload of alpha tasks.json', timeoutMs);
        // Every watcher gets the same event; this margin lets the services under test start their own held read too.
        await delay(300);
        const pending = opened.triggerButton(row, button);
        await delay(100);
        reads.release(file);
        await pending;
        return { file, saved, info };
      }

      it('TB-10: the Go to Definition button pressed during a pending reload puts the cursor on the line the task label moved to', async () => {
        const { file, saved } = await pressGoToDefinitionDuringPendingReload(withLineAboveTheTasks);
        const label = buildLabel(saved);
        await waitFor(
          () => {
            const editor = vscode.window.activeTextEditor;
            return editor !== undefined && editor.document.uri.fsPath === file.fsPath && editor.selection.active.isEqual(label);
          },
          `the cursor should be on the label of build at line ${label.line + 1}`,
          timeoutMs,
        );
      });

      it('TB-10: the Go to Definition button pressed during a pending reload of a task renamed away names the task and opens no editor', async () => {
        const { file, info } = await pressGoToDefinitionDuringPendingReload(withBuildRenamed);
        await delay(200);
        const shown = vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath);
        assert.ok(!shown.includes(file.fsPath), `nothing should open ${file.fsPath}: ${JSON.stringify(shown)}`);
        assert.equal(info.messages.length, 1, `one information message should say the task is gone: ${JSON.stringify(info.messages)}`);
        assert.ok(
          info.messages[0]?.startsWith(`Can't go to the definition of "build"`),
          `the message should name the task: ${info.messages[0] ?? ''}`,
        );
      });
    });

    it('goes to the definition from its button and closes', async () => {
      const { list: opened, quickPick } = open();
      const row = rowFor(quickPick.items, build.entry.id);
      await opened.triggerButton(row, buttonFor(row, 'goToDefinition'));
      assert.deepEqual(fake.idsFor('goToDefinition'), [build.entry.id]);
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });

    it('does not run the task when a row button is pressed', async () => {
      const { list: opened, quickPick } = open();
      const row = rowFor(quickPick.items, build.entry.id);
      await opened.triggerButton(row, buttonFor(row, 'pin'));
      assert.equal(fake.idsFor('run').length, 0);
    });

    it('shows the new view when it changes while open', async () => {
      const { quickPick } = open();
      const pinnedBuild = pinnedItem('build', { name: 'Build', detail: 'Compiles it' });
      const next = view({ groups: [group(ALPHA, [lint, pinnedBuild], []), group(BETA, [serve], [test])] });
      fake.setView(next);
      await waitFor(
        () => quickPick.items.some((i) => i.type === 'task' && i.task.entry.id === build.entry.id && i.task.pinned),
        'the list should show the new view',
      );
      assert.deepEqual(
        taskRows(quickPick.items).map((r) => r.task.entry.id),
        listOrder(next).map((i) => i.entry.id),
      );
      assert.deepEqual(
        actionsOf(rowFor(quickPick.items, build.entry.id)),
        ['goToDefinition', 'unpin'],
      );
    });

    it('keeps the active row on the same task when the view changes', async () => {
      const { quickPick } = open();
      const order = listOrder(twoGroups).map((i) => i.entry.id);
      await waitFor(() => activeTaskId(quickPick) === order[0], 'the first row should become active');
      await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
      await waitFor(() => activeTaskId(quickPick) === order[1], 'the second row should become active');
      const target = order[1];
      const added = pinnedItem('aaa', { name: 'Added first' });
      const next = view({
        groups: [group(ALPHA, [added, lint, watch], [build]), group(BETA, [serve], [test])],
      });
      fake.setView(next);
      await waitFor(
        () => quickPick.items.some((i) => i.type === 'task' && i.task.entry.id === added.entry.id),
        'the list should show the new view',
      );
      await waitFor(() => activeTaskId(quickPick) === target, `the active row should stay on ${target}`);
    });

    it('stops following the view once closed', async () => {
      const { list: opened, quickPick: closed } = open();
      const labelsBefore = closed.items.map((i) => i.label);
      opened.hide();
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
      fake.setView(oneGroup);
      await delay(50);
      assert.equal(opened.quickPick, undefined);
      assert.deepEqual(
        closed.items.map((i) => i.label),
        labelsBefore,
      );
    });

    it('is closed after the user presses Escape', async () => {
      const { list: opened } = open();
      await closeQuickOpen();
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });

    it('opens again after it was closed', async () => {
      const { list: opened, quickPick } = open();
      opened.hide();
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
      opened.show();
      assert.ok(opened.quickPick);
      assert.notEqual(opened.quickPick, quickPick);
    });

    it('closes when disposed', async () => {
      const { list: opened } = open();
      opened.dispose();
      list = undefined;
      await waitFor(() => opened.quickPick === undefined, 'the list should close');
    });
  });
});
