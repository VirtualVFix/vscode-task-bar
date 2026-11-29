import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { createUi, type TaskBarUi } from '../../../src/ui/index';
import { buildHoverMarkdown } from '../../../src/ui/hover';
import { ALPHA, group, item, pinnedItem, view } from './builders';
import { FakeServices } from './fakeServices';
import { closeQuickOpen, delay, trackDispose, waitFor } from './helpers';

const lint = pinnedItem('lint', { name: 'Lint' });
const build = item('build', { name: 'Build' });
const first = view({ groups: [group(ALPHA, [lint], [build])], buttons: [lint] });

describe('ui createUi', () => {
  let fake = new FakeServices();
  let ui: TaskBarUi | undefined;

  function create(initial = first): TaskBarUi {
    fake = new FakeServices(initial);
    ui = createUi(fake, { idPrefix: 'test' });
    return ui;
  }

  afterEach(async () => {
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

  it('follows a switch to hover mode with a Markdown tooltip', () => {
    const created = create();
    const hover = view({ groups: first.groups, buttons: first.buttons, settings: { openOn: 'hover' } });
    fake.setView(hover);
    const tooltip = created.statusBar.mainItem?.tooltip;
    assert.ok(tooltip instanceof vscode.MarkdownString);
    assert.equal(tooltip.value, buildHoverMarkdown(hover).value);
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
    assert.doesNotThrow(() => fake.setView(view({ groups: first.groups, buttons: [lint, build], settings: { openOn: 'click' } })));
    assert.equal(created.statusBar.buttons.length, 0);
    assert.equal(created.statusBar.mainItem, undefined);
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

    it('picks up the main item mode of the ready view', async () => {
      const created = createDeferred();
      fake.setViewSilently(view({ groups: first.groups, buttons: first.buttons, settings: { openOn: 'hover' } }));
      fake.resolveReady();
      await waitFor(
        () => created.statusBar.mainItem?.tooltip instanceof vscode.MarkdownString,
        'the main item should switch to the hover tooltip',
      );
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
});
