import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { ClickTarget, Settings, TaskItem, TaskView } from '../../../src/model';
import { buildHoverMarkdown } from '../../../src/ui/hover';
import { hasShowHoverCommand, SHOW_HOVER_COMMAND, StatusBarPresenter, type PresenterOptions } from '../../../src/ui/statusBar';
import { summaryText } from '../../../src/ui/text';
import { ALPHA, BETA, folder, group, item, pinnedItem, view } from './builders';
import { commandIdOf, stubGetCommands, trackDispose, type GetCommandsStub } from './helpers';

const a = pinnedItem('a', { name: 'Alpha', icon: { id: 'beaker' } });
const b = pinnedItem('b', { name: 'Bravo', icon: { id: 'tools' } });
const c = pinnedItem('c', { folder: BETA, name: 'Charlie' });

const CLICK_TARGETS: readonly ClickTarget[] = ['statusBar', 'quickPick'];

/** A view whose groups hold the buttons, like `statusBar.items: pinned`. */
function viewWith(buttons: TaskItem[], settings: Partial<Settings> = {}): TaskView {
  const alpha = buttons.filter((i) => i.entry.folderKey === ALPHA.key);
  const beta = buttons.filter((i) => i.entry.folderKey === BETA.key);
  const groups = [group(ALPHA, alpha, [item('loose')]), ...(beta.length > 0 ? [group(BETA, beta)] : [])];
  return view({ groups, buttons, settings });
}

describe('ui status bar', () => {
  let presenter: StatusBarPresenter | undefined;

  function create(options: Omit<PresenterOptions, 'idPrefix'> = {}): StatusBarPresenter {
    presenter = new StatusBarPresenter({ idPrefix: 'test', ...options });
    return presenter;
  }

  function onlyButton(p: StatusBarPresenter): vscode.StatusBarItem {
    assert.equal(p.buttons.length, 1);
    const first = p.buttons[0];
    assert.ok(first);
    return first.item;
  }

  function mainOf(p: StatusBarPresenter): vscode.StatusBarItem {
    const main = p.mainItem;
    assert.ok(main, 'the main item should exist');
    return main;
  }

  /** Checks that the main item's tooltip is the hover Markdown of `v`. */
  function assertListTooltip(p: StatusBarPresenter, v: TaskView): void {
    const tooltip = mainOf(p).tooltip;
    assert.ok(tooltip instanceof vscode.MarkdownString, `tooltip should be Markdown, got ${String(tooltip)}`);
    const expected = buildHoverMarkdown(v);
    assert.equal(tooltip.value, expected.value);
    assert.deepEqual(tooltip.isTrusted, expected.isTrusted);
    assert.equal(tooltip.supportThemeIcons, true);
  }

  afterEach(() => {
    presenter?.dispose();
    presenter = undefined;
  });

  describe('main item', () => {
    it('shows the main label as its text', () => {
      const p = create();
      p.update(viewWith([], { mainLabel: '$(rocket) My tasks' }));
      assert.equal(mainOf(p).text, '$(rocket) My tasks');
    });

    it('has a stable id under the prefix and the name "Task Bar"', () => {
      const p = create();
      p.update(viewWith([]));
      assert.equal(mainOf(p).id, 'test.main');
      assert.equal(mainOf(p).name, 'Task Bar');
    });

    it('keeps a #RRGGBB main color as a string', () => {
      const p = create();
      p.update(viewWith([], { mainColor: '#ff8800' }));
      assert.equal(mainOf(p).color, '#ff8800');
    });

    it('turns a theme color id main color into a ThemeColor', () => {
      const p = create();
      p.update(viewWith([], { mainColor: 'terminal.ansiRed' }));
      assert.deepEqual(mainOf(p).color, new vscode.ThemeColor('terminal.ansiRed'));
    });

    it('has no color with an empty main color', () => {
      const p = create();
      p.update(viewWith([], { mainColor: '' }));
      assert.equal(mainOf(p).color, undefined);
    });

    it('updates the label in place when only the settings change', () => {
      const p = create();
      p.update(viewWith([], { mainLabel: 'One' }));
      const first = mainOf(p);
      p.update(viewWith([], { mainLabel: 'Two' }));
      assert.equal(mainOf(p), first);
      assert.equal(first.text, 'Two');
    });
  });

  describe('main item command', () => {
    it('shows the hover on click in statusBar mode when the hover command is available', () => {
      const p = create({ canShowHover: true });
      p.update(viewWith([], { openOnClick: 'statusBar' }));
      assert.equal(commandIdOf(mainOf(p).command), SHOW_HOVER_COMMAND);
    });

    it('names the VS Code show hover command', () => {
      assert.equal(SHOW_HOVER_COMMAND, 'workbench.action.showHover');
    });

    it('opens the QuickPick in statusBar mode when the hover command is not available', () => {
      const p = create({ canShowHover: false });
      p.update(viewWith([], { openOnClick: 'statusBar' }));
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    it('opens the QuickPick in statusBar mode when canShowHover is not given', () => {
      const p = create();
      p.update(viewWith([], { openOnClick: 'statusBar' }));
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    for (const canShowHover of [true, false] as const) {
      it(`opens the QuickPick in quickPick mode with canShowHover ${String(canShowHover)}`, () => {
        const p = create({ canShowHover });
        p.update(viewWith([], { openOnClick: 'quickPick' }));
        assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
      });
    }

    it('follows a change of openOnClick from statusBar to quickPick', () => {
      const p = create({ canShowHover: true });
      p.update(viewWith([], { openOnClick: 'statusBar' }));
      p.update(viewWith([], { openOnClick: 'quickPick' }));
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    it('follows a change of openOnClick from quickPick to statusBar', () => {
      const p = create({ canShowHover: true });
      p.update(viewWith([], { openOnClick: 'quickPick' }));
      p.update(viewWith([], { openOnClick: 'statusBar' }));
      assert.equal(commandIdOf(mainOf(p).command), SHOW_HOVER_COMMAND);
    });

    it('switches to the hover command on setCanShowHover(true) without another update', () => {
      const p = create();
      p.update(viewWith([a], { openOnClick: 'statusBar' }));
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
      p.setCanShowHover(true);
      assert.equal(commandIdOf(mainOf(p).command), SHOW_HOVER_COMMAND);
    });

    it('switches back to the QuickPick on setCanShowHover(false)', () => {
      const p = create({ canShowHover: true });
      p.update(viewWith([a], { openOnClick: 'statusBar' }));
      p.setCanShowHover(false);
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    it('keeps the QuickPick in quickPick mode on setCanShowHover(true)', () => {
      const p = create();
      p.update(viewWith([a], { openOnClick: 'quickPick' }));
      p.setCanShowHover(true);
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    it('keeps the main item object and its tooltip on setCanShowHover', () => {
      const p = create();
      const v = viewWith([a, b], { openOnClick: 'statusBar' });
      p.update(v);
      const before = mainOf(p);
      p.setCanShowHover(true);
      assert.equal(mainOf(p), before);
      assertListTooltip(p, v);
    });

    it('does nothing on setCanShowHover before the first update', () => {
      const p = create();
      assert.doesNotThrow(() => p.setCanShowHover(true));
      assert.equal(p.mainItem, undefined);
      assert.equal(p.buttons.length, 0);
    });

    it('uses a setCanShowHover answer given before the first update', () => {
      const p = create();
      p.setCanShowHover(true);
      p.update(viewWith([], { openOnClick: 'statusBar' }));
      assert.equal(commandIdOf(mainOf(p).command), SHOW_HOVER_COMMAND);
    });

    it('does not bring back a hidden main item on setCanShowHover', () => {
      const p = create();
      p.update(viewWith([a], { showMainItem: false }));
      p.setCanShowHover(true);
      assert.equal(p.mainItem, undefined);
    });

    it('creates no main item on setCanShowHover(true) after dispose', () => {
      const p = create();
      p.update(viewWith([a]));
      p.dispose();
      p.setCanShowHover(true);
      assert.equal(p.mainItem, undefined);
    });
  });

  describe('main item tooltip', () => {
    for (const openOnClick of CLICK_TARGETS) {
      for (const canShowHover of [true, false] as const) {
        it(`is the task list Markdown in ${openOnClick} mode with canShowHover ${String(canShowHover)}`, () => {
          const p = create({ canShowHover });
          const v = viewWith([a, b], { openOnClick });
          p.update(v);
          assertListTooltip(p, v);
        });
      }

      it(`has a plain accessibility label with the counts in ${openOnClick} mode`, () => {
        const p = create({ canShowHover: true });
        const v = viewWith([a], { openOnClick, mainLabel: '$(rocket) My tasks' });
        p.update(v);
        const label = mainOf(p).accessibilityInformation?.label ?? '';
        assert.equal(label, `Task Bar: ${summaryText(v)}`);
        assert.ok(!label.includes('$(') && !label.includes('command:'), label);
      });
    }

    it('rebuilds the tooltip when the view changes', () => {
      const p = create();
      p.update(viewWith([a]));
      const next = viewWith([a, c]);
      p.update(next);
      assertListTooltip(p, next);
    });

    it('keeps the Markdown tooltip when openOnClick changes', () => {
      const p = create({ canShowHover: true });
      p.update(viewWith([a], { openOnClick: 'statusBar' }));
      const next = viewWith([a], { openOnClick: 'quickPick' });
      p.update(next);
      assertListTooltip(p, next);
    });
  });

  describe('showMainItem', () => {
    for (const openOnClick of CLICK_TARGETS) {
      it(`has no main item when showMainItem is false in ${openOnClick} mode`, () => {
        const p = create({ canShowHover: true });
        p.update(viewWith([a], { showMainItem: false, openOnClick }));
        assert.equal(p.mainItem, undefined);
      });
    }

    it('still shows the task buttons when showMainItem is false', () => {
      const p = create();
      p.update(viewWith([a, b], { showMainItem: false }));
      assert.deepEqual(
        p.buttons.map((btn) => btn.taskId),
        [a.entry.id, b.entry.id],
      );
    });

    it('disposes the main item when showMainItem turns false', () => {
      const p = create();
      p.update(viewWith([]));
      const tracked = trackDispose(mainOf(p));
      p.update(viewWith([], { showMainItem: false }));
      assert.equal(tracked.disposed, true);
      assert.equal(p.mainItem, undefined);
    });

    it('keeps the task buttons when showMainItem turns false', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const before = p.buttons.map((btn) => btn.item);
      p.update(viewWith([a, b], { showMainItem: false }));
      assert.equal(p.buttons.length, 2);
      p.buttons.forEach((btn, i) => assert.equal(btn.item, before[i]));
    });

    it('brings the main item back with the list tooltip and command when showMainItem turns true', () => {
      const p = create({ canShowHover: true });
      p.update(viewWith([a], { showMainItem: false }));
      const v = viewWith([a], { showMainItem: true, openOnClick: 'statusBar' });
      p.update(v);
      assertListTooltip(p, v);
      assert.equal(commandIdOf(mainOf(p).command), SHOW_HOVER_COMMAND);
      assert.equal(mainOf(p).id, 'test.main');
    });
  });

  describe('task buttons', () => {
    it('creates one button per view button in view order', () => {
      const p = create();
      p.update(viewWith([b, c, a]));
      assert.deepEqual(
        p.buttons.map((btn) => btn.taskId),
        [b.entry.id, c.entry.id, a.entry.id],
      );
    });

    it('has no buttons for a view without buttons', () => {
      const p = create();
      p.update(viewWith([]));
      assert.equal(p.buttons.length, 0);
    });

    it('places the buttons after the main item, on the same side, in order', () => {
      const p = create();
      p.update(viewWith([a, b, c]));
      const main = mainOf(p);
      const priorities = [main.priority, ...p.buttons.map((btn) => btn.item.priority)].map((x) => x ?? 0);
      for (let i = 1; i < priorities.length; i++) {
        assert.ok((priorities[i - 1] ?? 0) > (priorities[i] ?? 0), `priorities should descend: ${priorities.join(', ')}`);
      }
      for (const btn of p.buttons) {
        assert.equal(btn.item.alignment, main.alignment);
      }
    });

    it('shows the icon and the name', () => {
      const p = create();
      p.update(viewWith([a]));
      assert.equal(onlyButton(p).text, '$(beaker) Alpha');
    });

    it('spins the icon while the task runs', () => {
      const p = create();
      p.update(viewWith([{ ...a, running: true }]));
      assert.equal(onlyButton(p).text, '$(beaker~spin) Alpha');
    });

    it('shows a sync spinner while a task without an icon runs', () => {
      const p = create();
      p.update(viewWith([{ ...c, running: true }]));
      assert.equal(onlyButton(p).text, '$(sync~spin) Charlie');
    });

    it('shows only the name for a task without an icon that is not running', () => {
      const p = create();
      p.update(viewWith([c]));
      assert.equal(onlyButton(p).text, 'Charlie');
    });

    it('keeps a #RRGGBB color as a string', () => {
      const p = create();
      p.update(viewWith([{ ...a, color: '#00ff00' }]));
      assert.equal(onlyButton(p).color, '#00ff00');
    });

    it('turns a theme color id into a ThemeColor', () => {
      const p = create();
      p.update(viewWith([{ ...a, color: 'terminal.ansiGreen' }]));
      assert.deepEqual(onlyButton(p).color, new vscode.ThemeColor('terminal.ansiGreen'));
    });

    it('has no color when the item has none', () => {
      const p = create();
      p.update(viewWith([a]));
      assert.equal(onlyButton(p).color, undefined);
    });

    it('sets a supported background as a ThemeColor', () => {
      const p = create();
      p.update(viewWith([{ ...a, backgroundColor: 'statusBarItem.warningBackground' }]));
      assert.deepEqual(onlyButton(p).backgroundColor, new vscode.ThemeColor('statusBarItem.warningBackground'));
    });

    it('has no background when the item has none', () => {
      const p = create();
      p.update(viewWith([a]));
      assert.equal(onlyButton(p).backgroundColor, undefined);
    });

    it('clears the background when the task loses it', () => {
      const p = create();
      p.update(viewWith([{ ...a, backgroundColor: 'statusBarItem.errorBackground' }]));
      p.update(viewWith([a]));
      assert.equal(onlyButton(p).backgroundColor, undefined);
    });

    it('uses the detail as a plain-string tooltip', () => {
      const p = create();
      p.update(viewWith([{ ...a, detail: 'Builds *everything*' }]));
      assert.equal(onlyButton(p).tooltip, 'Builds *everything*');
    });

    it('never makes a Markdown tooltip, even for Markdown-looking details', () => {
      const p = create();
      p.update(viewWith([{ ...a, detail: '[x](command:evil)' }, b]));
      for (const btn of p.buttons) {
        assert.ok(!(btn.item.tooltip instanceof vscode.MarkdownString), `tooltip of ${btn.taskId}`);
      }
      assert.equal(p.buttons[0]?.item.tooltip, '[x](command:evil)');
    });

    it('gives a button an accessibility label without icon ids, with running state and detail', () => {
      const p = create();
      p.update(viewWith([{ ...a, name: '$(beaker) Alpha', running: true, detail: 'Builds it' }]));
      assert.equal(onlyButton(p).accessibilityInformation?.label, 'Alpha, running, Builds it');
    });

    it('runs the task by id on click', () => {
      const p = create();
      p.update(viewWith([a, b]));
      for (const btn of p.buttons) {
        const command = btn.item.command;
        assert.ok(typeof command === 'object', 'command should carry arguments');
        assert.equal(command.command, COMMANDS.runTask);
        assert.deepEqual(command.arguments, [btn.taskId]);
      }
    });

    it('gives each button an id under the prefix that contains the task id', () => {
      const p = create();
      p.update(viewWith([a, b, c]));
      const ids = p.buttons.map((btn) => btn.item.id);
      assert.equal(new Set(ids).size, 3);
      p.buttons.forEach((btn) => {
        assert.ok(btn.item.id.startsWith('test.'), btn.item.id);
        assert.ok(btn.item.id.includes(btn.taskId), btn.item.id);
      });
    });

    // VS Code keeps the first priority of an item id for the whole session, so a moved
    // button may get another id (see .work/api-findings.md). Same place, same id.
    it('gives the same task the same id in a new presenter', () => {
      const first = create();
      first.update(viewWith([a, b]));
      const firstId = first.buttons[0]?.item.id;
      first.dispose();
      const second = create();
      second.update(viewWith([a, b]));
      assert.equal(second.buttons[0]?.item.id, firstId);
    });

    it('names the button after the task without icon syntax', () => {
      const p = create();
      p.update(viewWith([{ ...a, name: '$(rocket) Deploy' }]));
      const name = onlyButton(p).name ?? '';
      assert.ok(name.includes('Deploy'), name);
      assert.ok(!name.includes('$('), name);
    });

    it('keeps the same item objects when the view is unchanged', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const before = p.buttons.map((btn) => btn.item);
      p.update(viewWith([a, b]));
      assert.equal(p.buttons.length, 2);
      p.buttons.forEach((btn, i) => assert.equal(btn.item, before[i]));
    });

    it('updates a button in place when its task starts running', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const before = p.buttons.map((btn) => btn.item);
      p.update(viewWith([{ ...a, running: true }, b]));
      assert.equal(p.buttons[0]?.item, before[0]);
      assert.equal(p.buttons[1]?.item, before[1]);
      assert.equal(p.buttons[0]?.item.text, '$(beaker~spin) Alpha');
    });

    it('updates the name, colors and tooltip in place', () => {
      const p = create();
      p.update(viewWith([a]));
      const before = onlyButton(p);
      p.update(
        viewWith([{ ...a, name: 'Renamed', color: '#123456', detail: 'new detail', backgroundColor: 'statusBarItem.errorBackground' }]),
      );
      const after = onlyButton(p);
      assert.equal(after, before);
      assert.equal(after.text, '$(beaker) Renamed');
      assert.equal(after.tooltip, 'new detail');
      assert.deepEqual(after.backgroundColor, new vscode.ThemeColor('statusBarItem.errorBackground'));
    });

    it('keeps the existing buttons when a button is added at the end', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const before = p.buttons.map((btn) => btn.item);
      p.update(viewWith([a, b, c]));
      assert.equal(p.buttons.length, 3);
      assert.equal(p.buttons[0]?.item, before[0]);
      assert.equal(p.buttons[1]?.item, before[1]);
    });

    it('disposes the button of a removed task', () => {
      const p = create();
      p.update(viewWith([a, b, c]));
      const removed = p.buttons[2];
      assert.ok(removed);
      const tracked = trackDispose(removed.item);
      p.update(viewWith([a, b]));
      assert.equal(tracked.disposed, true);
      assert.deepEqual(
        p.buttons.map((btn) => btn.taskId),
        [a.entry.id, b.entry.id],
      );
    });

    it('keeps the buttons before a removed one', () => {
      const p = create();
      p.update(viewWith([a, b, c]));
      const before = p.buttons.map((btn) => btn.item);
      p.update(viewWith([a, b]));
      assert.equal(p.buttons[0]?.item, before[0]);
      assert.equal(p.buttons[1]?.item, before[1]);
    });

    it('disposes the first button when its task goes away and shows the rest in order', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const first = p.buttons[0];
      assert.ok(first);
      const tracked = trackDispose(first.item);
      p.update(viewWith([b]));
      assert.equal(tracked.disposed, true);
      assert.equal(onlyButton(p).text, '$(tools) Bravo');
      assert.deepEqual(
        p.buttons.map((btn) => btn.taskId),
        [b.entry.id],
      );
    });

    it('disposes every button when the view has none left', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const tracked = p.buttons.map((btn) => trackDispose(btn.item));
      p.update(viewWith([]));
      assert.equal(p.buttons.length, 0);
      assert.ok(tracked.every((t) => t.disposed));
    });

    it('follows a reorder with the buttons in the new order', () => {
      const p = create();
      p.update(viewWith([a, b, c]));
      p.update(viewWith([c, a, b]));
      assert.deepEqual(
        p.buttons.map((btn) => btn.taskId),
        [c.entry.id, a.entry.id, b.entry.id],
      );
      assert.deepEqual(
        p.buttons.map((btn) => btn.item.text),
        ['Charlie', '$(beaker) Alpha', '$(tools) Bravo'],
      );
      const priorities = p.buttons.map((btn) => btn.item.priority ?? 0);
      assert.ok(priorities.every((x, i) => i === 0 || (priorities[i - 1] ?? 0) > x), priorities.join(', '));
    });

    it('keeps tasks with the same label in different folders apart', () => {
      const p = create();
      const alphaBuild = pinnedItem('build', { name: 'Build A' });
      const betaBuild = pinnedItem('build', { folder: BETA, name: 'Build B' });
      p.update(viewWith([alphaBuild, betaBuild]));
      assert.equal(p.buttons.length, 2);
      assert.notEqual(p.buttons[0]?.item.id, p.buttons[1]?.item.id);
    });
  });

  describe('button ids across a reorder', () => {
    // Own prefix and folder, so no other test has created these ids. VS Code 1.81 and 1.149 in the test host accept the
    // new priority of a recreated id here, so fallback ids may not show up: the unit tests in buttonPlan.test.ts prove
    // that primary and fallback ids never collide.
    const owner = folder('tb13-reorder');
    const build = pinnedItem('build', { folder: owner, name: 'Build' });
    const build98 = pinnedItem('build@98', { folder: owner, name: 'Build 98' });

    it('TB-13: keeps the host ids of build and build@98 in one folder apart, with the right priorities and click targets', () => {
      const p = new StatusBarPresenter({ idPrefix: 'test-tb13' });
      presenter = p;
      const idsOf = new Map<string, Set<string>>([
        [build.entry.id, new Set<string>()],
        [build98.entry.id, new Set<string>()],
      ]);
      const rounds: TaskItem[][] = [
        [build, build98],
        [build98, build],
        [build, build98],
      ];
      const hostIds: string[][] = [];
      for (const order of rounds) {
        p.update(view({ groups: [group(owner, order)], buttons: order }));
        const where = order.map((i) => i.entry.label).join(', ');
        assert.deepEqual(
          p.buttons.map((btn) => btn.taskId),
          order.map((i) => i.entry.id),
          where,
        );
        const ids = p.buttons.map((btn) => btn.item.id);
        hostIds.push(ids);
        assert.notEqual(ids[0], ids[1], `host ids after ${where}`);
        assert.deepEqual(
          p.buttons.map((btn) => btn.item.priority),
          [99, 98],
          `priorities after ${where}`,
        );
        for (const btn of p.buttons) {
          const command = btn.item.command;
          assert.ok(typeof command === 'object', 'command should carry arguments');
          assert.equal(command.command, COMMANDS.runTask);
          assert.deepEqual(command.arguments, [btn.taskId], `click target of ${btn.item.id}`);
          idsOf.get(btn.taskId)?.add(btn.item.id);
        }
      }
      const buildIds = [...(idsOf.get(build.entry.id) ?? [])];
      const build98Ids = idsOf.get(build98.entry.id) ?? new Set<string>();
      const shared = buildIds.filter((id) => build98Ids.has(id));
      assert.deepEqual(shared, [], `ids used by both tasks: ${JSON.stringify(hostIds)}`);
    });
  });

  describe('hasShowHoverCommand', () => {
    let commandsStub: GetCommandsStub | undefined;

    afterEach(() => {
      commandsStub?.restore();
      commandsStub = undefined;
    });

    it('matches what VS Code lists among its commands', async () => {
      const offered = (await vscode.commands.getCommands(true)).includes(SHOW_HOVER_COMMAND);
      assert.equal(await hasShowHoverCommand(), offered);
    });

    it('is true when the command list has the show hover command', async () => {
      commandsStub = stubGetCommands();
      commandsStub.answer(['a.command', SHOW_HOVER_COMMAND]);
      assert.equal(await hasShowHoverCommand(), true);
    });

    it('is false when the command list lacks the show hover command', async () => {
      commandsStub = stubGetCommands();
      commandsStub.answer(['a.command', 'workbench.action.showHoverX']);
      assert.equal(await hasShowHoverCommand(), false);
    });
  });

  describe('dispose', () => {
    it('disposes the main item and every button', () => {
      const p = create();
      p.update(viewWith([a, b]));
      const tracked = [mainOf(p), ...p.buttons.map((btn) => btn.item)].map((i) => trackDispose(i));
      p.dispose();
      presenter = undefined;
      assert.ok(tracked.every((t) => t.disposed));
    });
  });
});
