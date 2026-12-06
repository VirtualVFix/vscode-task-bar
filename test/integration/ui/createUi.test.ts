import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { createUi, type TaskBarUi } from '../../../src/ui/index';
import { buildHoverMarkdown } from '../../../src/ui/hover';
import { SHOW_HOVER_COMMAND } from '../../../src/ui/statusBar';
import { ALPHA, group, item, pinnedItem, view } from './builders';
import { FakeServices } from './fakeServices';
import { closeQuickOpen, commandIdOf, delay, stubGetCommands, trackDispose, waitFor, type GetCommandsStub } from './helpers';

const lint = pinnedItem('lint', { name: 'Lint' });
const build = item('build', { name: 'Build' });
const first = view({ groups: [group(ALPHA, [lint], [build])], buttons: [lint] });

describe('ui createUi', () => {
  let fake = new FakeServices();
  let ui: TaskBarUi | undefined;
  let commandsStub: GetCommandsStub | undefined;

  function create(initial = first): TaskBarUi {
    fake = new FakeServices(initial);
    ui = createUi(fake, { idPrefix: 'test' });
    return ui;
  }

  afterEach(async () => {
    commandsStub?.restore();
    commandsStub = undefined;
    ui?.dispose();
    ui = undefined;
    fake.dispose();
    fake = new FakeServices();
    await closeQuickOpen();
  });

  it('renders the current view right away', () => {
    const created = create();
    assert.deepEqual(
      created.statusBar.buttons.map((b) => b.taskId),
      [lint.entry.id],
    );
    assert.ok(created.statusBar.mainItem);
  });

  it('uses the id prefix for its items', () => {
    const created = create();
    assert.equal(created.statusBar.mainItem?.id, 'test.main');
  });

  it('follows view changes', () => {
    const created = create();
    fake.setView(view({ groups: [group(ALPHA, [lint, { ...build, pinned: true, pinSource: 'state' }])], buttons: [lint, build] }));
    assert.deepEqual(
      created.statusBar.buttons.map((b) => b.taskId),
      [lint.entry.id, build.entry.id],
    );
  });

  it('shows the task list as the main tooltip right away', () => {
    const created = create();
    const tooltip = created.statusBar.mainItem?.tooltip;
    assert.ok(tooltip instanceof vscode.MarkdownString);
    assert.equal(tooltip.value, buildHoverMarkdown(first).value);
  });

  it('follows a switch to quickPick with the task list still as the tooltip', () => {
    const created = create();
    const quickPick = view({ groups: first.groups, buttons: first.buttons, settings: { openOnClick: 'quickPick' } });
    fake.setView(quickPick);
    const tooltip = created.statusBar.mainItem?.tooltip;
    assert.ok(tooltip instanceof vscode.MarkdownString);
    assert.equal(tooltip.value, buildHoverMarkdown(quickPick).value);
    assert.equal(commandIdOf(created.statusBar.mainItem?.command), COMMANDS.showTasks);
  });

  it('drops the main item and keeps the buttons when the view hides the main item', () => {
    const created = create();
    fake.setView(view({ groups: first.groups, buttons: first.buttons, settings: { showMainItem: false } }));
    assert.equal(created.statusBar.mainItem, undefined);
    assert.deepEqual(
      created.statusBar.buttons.map((b) => b.taskId),
      [lint.entry.id],
    );
  });

  it('has a handler for every command id', () => {
    assert.deepEqual(Object.keys(create().handlers).sort(), Object.values(COMMANDS).sort());
  });

  it('opens its own list from the showTasks handler', async () => {
    const created = create();
    const showTasks = created.handlers[COMMANDS.showTasks];
    assert.ok(showTasks);
    await showTasks();
    assert.ok(created.list.quickPick, 'the list should be open');
  });

  it('disposes its status bar items when disposed', () => {
    const created = create();
    const items = [created.statusBar.mainItem, ...created.statusBar.buttons.map((b) => b.item)];
    const tracked = items.flatMap((i) => (i ? [trackDispose(i)] : []));
    assert.equal(tracked.length, 2);
    created.dispose();
    ui = undefined;
    assert.ok(tracked.every((t) => t.disposed));
  });

  it('stops following the view once disposed', () => {
    const created = create();
    created.dispose();
    ui = undefined;
    assert.doesNotThrow(() => fake.setView(view({ groups: first.groups, buttons: [lint, build], settings: { openOnClick: 'quickPick' } })));
    assert.equal(created.statusBar.buttons.length, 0);
    assert.equal(created.statusBar.mainItem, undefined);
  });

  it('creates no Tasks view without the tasksView option', () => {
    // The real extension owns `taskBar.tasks`, so a UI on fake services must never register it a second time.
    assert.equal(create().tasksView, undefined);
  });

  describe('when the services become ready later', () => {
    function createDeferred(): TaskBarUi {
      fake = new FakeServices(view(), { deferReady: true });
      ui = createUi(fake, { idPrefix: 'test' });
      return ui;
    }

    it('renders the view again once ready resolves, without a change event', async () => {
      const created = createDeferred();
      assert.equal(created.statusBar.buttons.length, 0);
      fake.setViewSilently(first);
      fake.resolveReady();
      await waitFor(
        () => created.statusBar.buttons.map((b) => b.taskId).join() === lint.entry.id,
        'the buttons of the ready view should show',
      );
    });

    it('picks up the main item setting of the ready view', async () => {
      const created = createDeferred();
      assert.ok(created.statusBar.mainItem, 'the empty view shows the main item');
      fake.setViewSilently(view({ groups: first.groups, buttons: first.buttons, settings: { showMainItem: false } }));
      fake.resolveReady();
      await waitFor(() => created.statusBar.mainItem === undefined, 'the ready view should hide the main item');
    });

    it('does not render after it was disposed', async () => {
      const created = createDeferred();
      created.dispose();
      ui = undefined;
      fake.setViewSilently(first);
      fake.resolveReady();
      await fake.ready;
      await delay(20);
      assert.equal(created.statusBar.buttons.length, 0);
      assert.equal(created.statusBar.mainItem, undefined);
    });
  });

  describe('the startup check for the show hover command', () => {
    it('ends with the command VS Code offers for a click in statusBar mode', async () => {
      const offered = (await vscode.commands.getCommands(true)).includes(SHOW_HOVER_COMMAND);
      const expected = offered ? SHOW_HOVER_COMMAND : COMMANDS.showTasks;
      const created = create();
      await waitFor(() => commandIdOf(created.statusBar.mainItem?.command) === expected, `the main command should become ${expected}`);
      // One more round trip, so the UI's own check has answered before the last look.
      await vscode.commands.getCommands(true);
      assert.equal(commandIdOf(created.statusBar.mainItem?.command), expected);
    });

    it('keeps the QuickPick for a click in quickPick mode once the check is done', async () => {
      const created = create(view({ groups: first.groups, buttons: first.buttons, settings: { openOnClick: 'quickPick' } }));
      await vscode.commands.getCommands(true);
      await delay(20);
      assert.equal(commandIdOf(created.statusBar.mainItem?.command), COMMANDS.showTasks);
    });

    it('opens the QuickPick on a click until the check answers', () => {
      commandsStub = stubGetCommands();
      const created = create();
      assert.equal(commandIdOf(created.statusBar.mainItem?.command), COMMANDS.showTasks);
    });

    it('switches the click to the hover once the check finds the command', async () => {
      commandsStub = stubGetCommands();
      const created = create();
      commandsStub.answer(['some.other.command', SHOW_HOVER_COMMAND]);
      await waitFor(
        () => commandIdOf(created.statusBar.mainItem?.command) === SHOW_HOVER_COMMAND,
        'the main command should switch to the hover',
      );
    });

    it('keeps the QuickPick when the check does not find the command', async () => {
      commandsStub = stubGetCommands();
      const created = create();
      commandsStub.answer(['some.other.command']);
      await delay(50);
      assert.equal(commandIdOf(created.statusBar.mainItem?.command), COMMANDS.showTasks);
    });

    it('keeps the QuickPick when the check fails', async () => {
      commandsStub = stubGetCommands();
      const created = create();
      commandsStub.fail(new Error('getCommands failed'));
      await delay(50);
      assert.equal(commandIdOf(created.statusBar.mainItem?.command), COMMANDS.showTasks);
    });

    it('asks VS Code for its commands once', async () => {
      commandsStub = stubGetCommands();
      const created = create();
      commandsStub.answer([SHOW_HOVER_COMMAND]);
      await waitFor(() => commandIdOf(created.statusBar.mainItem?.command) === SHOW_HOVER_COMMAND, 'the check should answer');
      fake.setView(view({ groups: first.groups, buttons: [lint, build] }));
      fake.setView(first);
      await delay(20);
      assert.equal(commandsStub.calls, 1);
    });

    it('keeps the answer across later view changes', async () => {
      commandsStub = stubGetCommands();
      const created = create();
      commandsStub.answer([SHOW_HOVER_COMMAND]);
      await waitFor(() => commandIdOf(created.statusBar.mainItem?.command) === SHOW_HOVER_COMMAND, 'the check should answer');
      fake.setView(view({ groups: first.groups, buttons: [lint, build] }));
      assert.equal(commandIdOf(created.statusBar.mainItem?.command), SHOW_HOVER_COMMAND);
    });

    it('does not throw or bring the main item back when disposed before the check answers', async () => {
      commandsStub = stubGetCommands();
      const created = create();
      created.dispose();
      ui = undefined;
      assert.doesNotThrow(() => commandsStub?.answer([SHOW_HOVER_COMMAND]));
      await delay(50);
      assert.equal(created.statusBar.mainItem, undefined);
      assert.equal(created.statusBar.buttons.length, 0);
    });

    it('does not bring the main item back when disposed before the real check answers', async () => {
      const created = create();
      created.dispose();
      ui = undefined;
      await vscode.commands.getCommands(true);
      await delay(20);
      assert.equal(created.statusBar.mainItem, undefined);
    });
  });
});
