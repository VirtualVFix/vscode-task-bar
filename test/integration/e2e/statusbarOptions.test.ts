// beta/.vscode/tasks.json holds every options.statusbar shape: labels with icons, file-level and per-task colors,
// platform blocks, hidden tasks, `filePattern` and running overrides. Every look is checked on the extension's real
// status bar buttons, once with the beta tasks pinned and once with `statusBar.items: all`.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, STATE_KEYS } from '../../../src/constants';
import type { TaskBarServices } from '../../../src/contracts';
import type { TaskView } from '../../../src/model';
import { taskId } from '../../../src/model';
import {
  folderNamed,
  keyOf,
  openFixtureFile,
  openTaskList,
  platformLabel,
  taskRows,
  uiButton,
  uiButtonIds,
  useE2e,
  viewButtonIds,
  viewItem,
  viewItems,
  waitForView,
  watchTask,
  type E2eContext,
} from './helpers';

const FILE_COLOR = '#22C1D6';
const betaId = (label: string) => taskId(keyOf(folderNamed('beta')), label);

/** The beta tasks `taskBar.pinItem` can find. `hidden by statusbar` is hidden, so the command never finds it. */
const VISIBLE_BETA = ['lint', 'deploy', 'test current file', 'bad pattern', 'watch', 'platform'];
const HIDDEN = 'hidden by statusbar';

/** Pins every visible beta task with `taskBar.pinItem`, and the hidden one straight in the stored pins. */
async function pinBeta({ extension }: E2eContext): Promise<void> {
  for (const label of VISIBLE_BETA) {
    await vscode.commands.executeCommand(COMMANDS.pinItem, betaId(label));
  }
  // A stored pin of a hidden task: the view must still never show it.
  const pins = extension.memento.get<unknown>(STATE_KEYS.pins);
  const stored = Array.isArray(pins) ? pins.filter((p): p is string => typeof p === 'string') : [];
  await extension.memento.update(STATE_KEYS.pins, [...stored, betaId(HIDDEN)]);
  await extension.services.refresh();
  await waitForView(
    extension.services,
    (v) => VISIBLE_BETA.every((label) => viewItem(v, betaId(label))?.pinned === true),
    'every visible beta task should be pinned',
  );
}

/** Gives every visible task a button with `taskBar.statusBar.items: all`. */
async function showAll({ extension, settings }: E2eContext): Promise<void> {
  await settings.set('statusBar.items', 'all', vscode.ConfigurationTarget.Workspace);
  await waitForView(extension.services, (v) => v.settings.statusBarItems === 'all', 'statusBar.items should be all');
}

/** Waits for the button of a beta task in the view and returns the view. */
function withButton(services: TaskBarServices, label: string): Promise<TaskView> {
  return waitForView(services, (v) => viewButtonIds(v).includes(betaId(label)), `${label} should have a button`);
}

const MODES: readonly { readonly name: string; readonly prepare: (context: E2eContext) => Promise<void> }[] = [
  { name: 'with the beta tasks pinned', prepare: pinBeta },
  { name: 'with statusBar.items all', prepare: showAll },
];

describe('e2e: the beta tasks.json with every options.statusbar shape', () => {
  const e2e = useE2e();

  it('lists lint as "$(beaker) lint" with the detail "Lint beta"', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    const row = taskRows(quickPick).find((r) => r.task.entry.id === betaId('lint'));
    assert.equal(row?.label, '$(beaker) lint');
    assert.equal(row?.description, 'Lint beta');
  });

  it(`lists the platform task under its ${process.platform} label`, async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    const row = taskRows(quickPick).find((r) => r.task.entry.id === betaId('platform'));
    assert.equal(row?.label, platformLabel());
  });

  it('never lists the task hidden by options.statusbar.hide', async () => {
    const quickPick = await openTaskList(e2e().extension.ui);
    assert.ok(!taskRows(quickPick).some((r) => r.task.entry.label === HIDDEN), `${HIDDEN} should not be a row`);
    assert.equal(viewItem(e2e().extension.services.view, betaId(HIDDEN)), undefined);
  });

  for (const mode of MODES) {
    describe(mode.name, () => {
      beforeEach(async () => {
        await mode.prepare(e2e());
      });

      it('shows lint\'s button as "$(beaker) lint" with the tooltip "Lint beta"', async () => {
        const { services, ui } = e2e().extension;
        await withButton(services, 'lint');
        const button = uiButton(ui, betaId('lint'));
        assert.equal(button?.text, '$(beaker) lint');
        assert.equal(button?.tooltip, 'Lint beta');
      });

      it(`shows the platform button under its ${process.platform} label`, async () => {
        const { services, ui } = e2e().extension;
        await withButton(services, 'platform');
        assert.equal(uiButton(ui, betaId('platform'))?.text, platformLabel());
      });

      it(`colors the tasks without their own color with the file-level ${FILE_COLOR}`, async () => {
        const { services, ui } = e2e().extension;
        const view = await withButton(services, 'platform');
        for (const label of ['lint', 'watch', 'platform']) {
          assert.equal(viewItem(view, betaId(label))?.color, FILE_COLOR, `${label} in the view`);
          assert.equal(uiButton(ui, betaId(label))?.color, FILE_COLOR, `${label} on its button`);
        }
      });

      it("shows deploy's own red and the warning background on its button", async () => {
        const { services, ui } = e2e().extension;
        const view = await withButton(services, 'deploy');
        const item = viewItem(view, betaId('deploy'));
        assert.equal(item?.color, '#FF0000');
        assert.equal(item?.backgroundColor, 'statusBarItem.warningBackground');
        const button = uiButton(ui, betaId('deploy'));
        assert.ok(button?.backgroundColor instanceof vscode.ThemeColor, 'the background should be a ThemeColor');
        // `ThemeColor` has no public `id` in the 1.81 typings, so compare against a new instance.
        assert.deepEqual(button.backgroundColor, new vscode.ThemeColor('statusBarItem.warningBackground'));
      });

      it('never gives the task hidden by options.statusbar.hide a button', async () => {
        const { services, ui } = e2e().extension;
        const view = await withButton(services, 'lint');
        assert.ok(!viewButtonIds(view).includes(betaId(HIDDEN)), 'no button in the view');
        assert.ok(!uiButtonIds(ui).includes(betaId(HIDDEN)), 'no button in the status bar');
        assert.ok(!viewItems(view).some((i) => i.entry.label === HIDDEN), 'no row in the list');
      });

      it('shows the "test current file" button while beta/src/test_sample.txt is the active editor', async () => {
        const { services, ui } = e2e().extension;
        await openFixtureFile('beta', 'src', 'test_sample.txt');
        await withButton(services, 'test current file');
        assert.ok(uiButtonIds(ui).includes(betaId('test current file')));
      });

      it('drops the "test current file" button when beta/src/other.txt is the active editor', async () => {
        const { services, ui } = e2e().extension;
        await openFixtureFile('beta', 'src', 'test_sample.txt');
        await withButton(services, 'test current file');
        await openFixtureFile('beta', 'src', 'other.txt');
        const view = await waitForView(
          services,
          (v) => !viewButtonIds(v).includes(betaId('test current file')) && viewButtonIds(v).includes(betaId('lint')),
          'test current file should lose its button',
        );
        assert.ok(!viewButtonIds(view).includes(betaId('test current file')));
        assert.ok(!uiButtonIds(ui).includes(betaId('test current file')));
      });

      it('never gives "bad pattern" a button, with or without a matching file open', async () => {
        const { services, ui } = e2e().extension;
        await withButton(services, 'lint');
        assert.ok(!uiButtonIds(ui).includes(betaId('bad pattern')), 'no button with no editor');
        await openFixtureFile('beta', 'src', 'test_sample.txt');
        const view = await withButton(services, 'test current file');
        assert.ok(!viewButtonIds(view).includes(betaId('bad pattern')), 'no button in the view');
        assert.ok(!uiButtonIds(ui).includes(betaId('bad pattern')), 'no button in the status bar');
      });

      it('reports the invalid pattern of "bad pattern" in view.warnings', async () => {
        const { services } = e2e().extension;
        const view = await waitForView(
          services,
          (v) => v.warnings.some((w) => w.includes('"bad pattern"')),
          'the view should warn about bad pattern',
        );
        const warning = view.warnings.find((w) => w.includes('"bad pattern"'));
        assert.match(warning ?? '', /invalid filePattern/);
      });

      it('logs the "bad pattern" warning through warnOnce with the same message on every rebuild', async () => {
        const { extension, stubs } = e2e();
        const { services } = extension;
        const logged: string[] = [];
        const original = services.log.warnOnce.bind(services.log);
        stubs.replace(services.log, 'warnOnce', (message: string) => {
          logged.push(message);
          original(message);
        });
        await services.refresh();
        await services.refresh();
        const expected = services.view.warnings.find((w) => w.includes('"bad pattern"'));
        assert.ok(expected, 'the view should carry the warning');
        const forBadPattern = logged.filter((m) => m.includes('"bad pattern"'));
        assert.ok(forBadPattern.length >= 2, `warnOnce should get the warning on each rebuild, got ${forBadPattern.length}`);
        assert.ok(
          forBadPattern.every((m) => m === expected),
          'every rebuild should log the identical message, so warnOnce writes it once',
        );
      });
    });
  }

  describe('running overrides of watch', () => {
    beforeEach(async () => {
      await vscode.commands.executeCommand(COMMANDS.pinItem, betaId('watch'));
      await withButton(e2e().extension.services, 'watch');
    });

    it('shows "$(eye~spin) watching", #00FF00 and the error background while watch runs', async () => {
      const { services, ui } = e2e().extension;
      const watch = watchTask('watch');
      try {
        await vscode.commands.executeCommand(COMMANDS.runTask, betaId('watch'));
        await watch.started;
        const view = await waitForView(services, (v) => viewItem(v, betaId('watch'))?.running === true, 'watch should be running');
        const item = viewItem(view, betaId('watch'));
        assert.equal(item?.running, true);
        assert.equal(item?.color, '#00FF00');
        const button = uiButton(ui, betaId('watch'));
        assert.ok(button, 'watch should have a button');
        assert.ok(button.text.includes('watching'), `button text ${button.text}`);
        assert.ok(button.text.includes('$(eye~spin)'), `button text ${button.text}`);
        assert.deepEqual(button.backgroundColor, new vscode.ThemeColor('statusBarItem.errorBackground'));
        await watch.ended;
      } finally {
        watch.dispose();
      }
    });

    it('puts the normal look back on watch after it ends', async () => {
      const { services, ui } = e2e().extension;
      const watch = watchTask('watch');
      try {
        await vscode.commands.executeCommand(COMMANDS.runTask, betaId('watch'));
        await watch.started;
        await waitForView(services, (v) => viewItem(v, betaId('watch'))?.running === true, 'watch should be running');
        await watch.ended;
        const view = await waitForView(services, (v) => viewItem(v, betaId('watch'))?.running === false, 'watch should stop running');
        const item = viewItem(view, betaId('watch'));
        assert.equal(item?.color, FILE_COLOR);
        assert.equal(item?.name, 'watch');
        assert.equal(item?.backgroundColor, undefined);
        const button = uiButton(ui, betaId('watch'));
        assert.equal(button?.text, 'watch');
        assert.equal(button?.color, FILE_COLOR);
        assert.equal(button?.backgroundColor, undefined);
      } finally {
        watch.dispose();
      }
    });
  });
});
