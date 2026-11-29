import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { OpenOn, TaskItem, TaskView } from '../../../src/model';
import { buildHoverMarkdown } from '../../../src/ui/hover';
import { StatusBarPresenter } from '../../../src/ui/statusBar';
import { summaryText } from '../../../src/ui/text';
import { ALPHA, BETA, group, item, pinnedItem, view } from './builders';
import { commandIdOf, trackDispose } from './helpers';

const a = pinnedItem('a', { name: 'Alpha', icon: { id: 'beaker' } });
const b = pinnedItem('b', { name: 'Bravo', icon: { id: 'tools' } });
const c = pinnedItem('c', { folder: BETA, name: 'Charlie' });

/** A view whose groups hold the buttons, like `statusBar.items: pinned`. */
function viewWith(buttons: TaskItem[], openOn: OpenOn = 'click', mainLabel?: string, mainColor?: string): TaskView {
  const alpha = buttons.filter((i) => i.entry.folderKey === ALPHA.key);
  const beta = buttons.filter((i) => i.entry.folderKey === BETA.key);
  const groups = [group(ALPHA, alpha, [item('loose')]), ...(beta.length > 0 ? [group(BETA, beta)] : [])];
  return view({
    groups,
    buttons,
    settings: { openOn, ...(mainLabel === undefined ? {} : { mainLabel }), ...(mainColor === undefined ? {} : { mainColor }) },
  });
}

describe('ui status bar', () => {
  let presenter: StatusBarPresenter | undefined;

  function create(): StatusBarPresenter {
    presenter = new StatusBarPresenter({ idPrefix: 'test' });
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

  afterEach(() => {
    presenter?.dispose();
    presenter = undefined;
  });

  describe('main item', () => {
    it('shows the main label as its text', () => {
      const p = create();
      p.update(viewWith([], 'click', '$(rocket) My tasks'));
      assert.equal(mainOf(p).text, '$(rocket) My tasks');
    });

    it('has a stable id under the prefix and the name "Task Bar"', () => {
      const p = create();
      p.update(viewWith([]));
      assert.equal(mainOf(p).id, 'test.main');
      assert.equal(mainOf(p).name, 'Task Bar');
    });

    it('opens the task list on click', () => {
      const p = create();
      p.update(viewWith([]));
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    it('opens the task list on click in hover mode too', () => {
      const p = create();
      p.update(viewWith([], 'hover'));
      assert.equal(commandIdOf(mainOf(p).command), COMMANDS.showTasks);
    });

    it('keeps a #RRGGBB main color as a string', () => {
      const p = create();
      p.update(viewWith([], 'click', undefined, '#ff8800'));
      assert.equal(mainOf(p).color, '#ff8800');
    });

    it('turns a theme color id main color into a ThemeColor', () => {
      const p = create();
      p.update(viewWith([], 'click', undefined, 'terminal.ansiRed'));
      assert.deepEqual(mainOf(p).color, new vscode.ThemeColor('terminal.ansiRed'));
    });

    it('has no color with an empty main color', () => {
      const p = create();
      p.update(viewWith([], 'click', undefined, ''));
      assert.equal(mainOf(p).color, undefined);
    });

    it('has a short plain tooltip with the counts in click mode', () => {
      const p = create();
      const v = viewWith([a, b]);
      p.update(v);
      const tooltip = mainOf(p).tooltip;
      assert.equal(typeof tooltip, 'string');
      assert.ok(typeof tooltip === 'string' && tooltip.includes(summaryText(v)), String(tooltip));
    });

    for (const openOn of ['click', 'hover'] as const) {
      it(`has a plain accessibility label with the counts in ${openOn} mode`, () => {
        const p = create();
        const v = viewWith([a], openOn, '$(rocket) My tasks');
        p.update(v);
        const label = mainOf(p).accessibilityInformation?.label ?? '';
        assert.equal(label, `Task Bar: ${summaryText(v)}`);
        assert.ok(!label.includes('$(') && !label.includes('command:'), label);
      });
    }

    it('has the task list as a Markdown tooltip in hover mode', () => {
      const p = create();
      const v = viewWith([a, b], 'hover');
      p.update(v);
      const tooltip = mainOf(p).tooltip;
      assert.ok(tooltip instanceof vscode.MarkdownString, 'tooltip should be Markdown');
      assert.equal(tooltip.value, buildHoverMarkdown(v).value);
      assert.deepEqual(tooltip.isTrusted, buildHoverMarkdown(v).isTrusted);
      assert.equal(tooltip.supportThemeIcons, true);
    });

    it('rebuilds the hover tooltip when the view changes', () => {
      const p = create();
      p.update(viewWith([a], 'hover'));
      const next = viewWith([a, c], 'hover');
      p.update(next);
      const tooltip = mainOf(p).tooltip;
      assert.ok(tooltip instanceof vscode.MarkdownString);
      assert.equal(tooltip.value, buildHoverMarkdown(next).value);
    });

    it('is absent in commandPalette mode', () => {
      const p = create();
      p.update(viewWith([], 'commandPalette'));
      assert.equal(p.mainItem, undefined);
    });

    it('still shows the task buttons in commandPalette mode', () => {
      const p = create();
      p.update(viewWith([a, b], 'commandPalette'));
      assert.deepEqual(
        p.buttons.map((btn) => btn.taskId),
        [a.entry.id, b.entry.id],
      );
    });

    it('disposes the main item when switching to commandPalette', () => {
      const p = create();
      p.update(viewWith([], 'click'));
      const tracked = trackDispose(mainOf(p));
      p.update(viewWith([], 'commandPalette'));
      assert.equal(tracked.disposed, true);
      assert.equal(p.mainItem, undefined);
    });

    it('brings the main item back when switching from commandPalette to click', () => {
      const p = create();
      p.update(viewWith([], 'commandPalette'));
      const v = viewWith([a], 'click');
      p.update(v);
      const tooltip = mainOf(p).tooltip;
      assert.ok(typeof tooltip === 'string' && tooltip.includes(summaryText(v)));
    });

    it('switches the tooltip from plain to Markdown when the mode changes to hover', () => {
      const p = create();
      p.update(viewWith([a], 'click'));
      p.update(viewWith([a], 'hover'));
      assert.ok(mainOf(p).tooltip instanceof vscode.MarkdownString);
    });

    it('switches the tooltip from Markdown to plain when the mode changes to click', () => {
      const p = create();
      p.update(viewWith([a], 'hover'));
      p.update(viewWith([a], 'click'));
      assert.equal(typeof mainOf(p).tooltip, 'string');
    });

    it('updates the label in place when only the settings change', () => {
      const p = create();
      p.update(viewWith([], 'click', 'One'));
      const first = mainOf(p);
      p.update(viewWith([], 'click', 'Two'));
      assert.equal(mainOf(p), first);
      assert.equal(first.text, 'Two');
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
