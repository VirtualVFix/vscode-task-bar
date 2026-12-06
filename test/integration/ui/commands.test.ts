import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { emptyView, type TaskItem, type TaskView } from '../../../src/model';
import { createCommandHandlers, resolveTaskArg, type CommandHandler } from '../../../src/ui/commands';
import { TaskList } from '../../../src/ui/quickPick';
import { ALPHA, BETA, group, item, pinnedItem, view } from './builders';
import { FakeServices, type EntryMethod, type FakeServicesOptions } from './fakeServices';
import { closeQuickOpen, delay, stubShowQuickPick, type ShowQuickPickStub } from './helpers';

const lint = pinnedItem('lint', { name: 'Lint' });
const watch = pinnedItem('watch', { name: 'Watch', pinSource: 'comment' });
const build = item('build', { name: 'Build' });
const test = item('test', { folder: BETA, name: 'Test' });
const serve = pinnedItem('serve', { folder: BETA, name: 'Serve' });

/** Buttons in an order that differs from the list, so numbers can't be resolved from the groups by accident. */
const sample = view({
  groups: [group(ALPHA, [lint, watch], [build]), group(BETA, [serve], [test])],
  buttons: [serve, lint, watch],
});

/** Information messages shown while the stub is installed. */
interface ShowInformationMessageStub {
  readonly shown: string[];
  restore(): void;
}

/** Records `showInformationMessage` calls instead of showing them, resolving each to undefined. */
function stubShowInformationMessage(): ShowInformationMessageStub {
  const target: { showInformationMessage: (...args: never[]) => unknown } = vscode.window;
  const replaced = target.showInformationMessage;
  const shown: string[] = [];
  const replacement = async (message: unknown): Promise<undefined> => {
    shown.push(String(message));
    return undefined;
  };
  target.showInformationMessage = replacement;
  assert.equal(vscode.window.showInformationMessage, replacement, 'showInformationMessage should be replaceable');
  return {
    shown,
    restore: () => {
      target.showInformationMessage = replaced;
    },
  };
}

/** Long enough for a handler that doesn't wait for `ready` to finish its work. */
const SETTLE_MS = 20;

describe('ui commands', () => {
  let fake = new FakeServices();
  let list: TaskList | undefined;
  let pickStub: ShowQuickPickStub | undefined;
  let infoStub: ShowInformationMessageStub | undefined;

  function handlersFor(initial: TaskView = sample, options: FakeServicesOptions = {}): Record<string, CommandHandler> {
    fake = new FakeServices(initial, options);
    list = new TaskList(fake);
    return createCommandHandlers({ services: fake, list });
  }

  function handler(handlers: Record<string, CommandHandler>, id: string): CommandHandler {
    const found = handlers[id];
    assert.ok(found, `no handler for ${id}`);
    return found;
  }

  function labelHas(name: string): (items: readonly vscode.QuickPickItem[]) => vscode.QuickPickItem | undefined {
    return (items) => items.find((i) => i.label.includes(name));
  }

  afterEach(async () => {
    pickStub?.restore();
    pickStub = undefined;
    infoStub?.restore();
    infoStub = undefined;
    list?.dispose();
    list = undefined;
    fake.dispose();
    fake = new FakeServices();
    await closeQuickOpen();
  });

  it('has a handler for every command id and nothing else', () => {
    assert.deepEqual(Object.keys(handlersFor()).sort(), Object.values(COMMANDS).sort());
  });

  describe('showTasks', () => {
    it('opens the task list', async () => {
      const handlers = handlersFor();
      await handler(handlers, COMMANDS.showTasks)();
      assert.ok(list?.quickPick, 'the list should be open');
    });
  });

  describe('refresh', () => {
    it('refreshes the services', async () => {
      await handler(handlersFor(), COMMANDS.refresh)();
      assert.deepEqual(fake.calls, [{ method: 'refresh' }]);
    });
  });

  describe('runTask', () => {
    it('runs a task by id', async () => {
      await handler(handlersFor(), COMMANDS.runTask)(build.entry.id);
      assert.deepEqual(fake.idsFor('run'), [build.entry.id]);
    });

    it('runs a task by label', async () => {
      await handler(handlersFor(), COMMANDS.runTask)('test');
      assert.deepEqual(fake.idsFor('run'), [test.entry.id]);
    });

    it('runs the first button for 1', async () => {
      await handler(handlersFor(), COMMANDS.runTask)(1);
      assert.deepEqual(fake.idsFor('run'), [serve.entry.id]);
    });

    it('runs the last button for its 1-based number', async () => {
      await handler(handlersFor(), COMMANDS.runTask)(3);
      assert.deepEqual(fake.idsFor('run'), [watch.entry.id]);
    });

    it('resolves a button number against the current view', async () => {
      const handlers = handlersFor();
      fake.setView(view({ groups: sample.groups, buttons: [lint, serve] }));
      await handler(handlers, COMMANDS.runTask)(1);
      assert.deepEqual(fake.idsFor('run'), [lint.entry.id]);
    });

    for (const bad of [0, -1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      it(`warns and runs nothing for the button number ${String(bad)}`, async () => {
        await handler(handlersFor(), COMMANDS.runTask)(bad);
        assert.equal(fake.actionCalls.length, 0);
        assert.ok(fake.log.warnings.length > 0, 'expected a warning');
      });
    }

    const wrongTypes: readonly [string, unknown][] = [
      ['an object', { id: 'file:///work/alpha|build' }],
      ['an array', ['file:///work/alpha|build']],
      ['null', null],
      ['no argument', undefined],
      ['a boolean', true],
    ];
    for (const [what, arg] of wrongTypes) {
      it(`warns and runs nothing for ${what}`, async () => {
        await handler(handlersFor(), COMMANDS.runTask)(arg);
        assert.equal(fake.actionCalls.length, 0);
        assert.ok(fake.log.warnings.length > 0, 'expected a warning');
      });
    }

    it('warns and runs nothing for an unknown id', async () => {
      await handler(handlersFor(), COMMANDS.runTask)('file:///work/alpha|nope');
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('warns and runs nothing for an empty string', async () => {
      await handler(handlersFor(), COMMANDS.runTask)('');
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('warns and runs nothing for a number when there are no buttons', async () => {
      await handler(handlersFor(view({ groups: sample.groups })), COMMANDS.runTask)(1);
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('does not warn when the task is found', async () => {
      await handler(handlersFor(), COMMANDS.runTask)(build.entry.id);
      assert.deepEqual(fake.log.warnings, []);
    });
  });

  describe('resolveTaskArg', () => {
    it('finds a task by id', () => {
      fake = new FakeServices(sample);
      assert.equal(resolveTaskArg(fake, build.entry.id)?.id, build.entry.id);
    });

    it('finds a task by label', () => {
      fake = new FakeServices(sample);
      assert.equal(resolveTaskArg(fake, 'lint')?.id, lint.entry.id);
    });

    it('finds a button by its 1-based number', () => {
      fake = new FakeServices(sample);
      assert.equal(resolveTaskArg(fake, 2)?.id, lint.entry.id);
    });

    for (const bad of [0, -1, 4, 2.5, Number.NaN, 'nope', '', null, undefined, {}, [], true]) {
      it(`finds nothing for ${JSON.stringify(bad) ?? String(bad)}`, () => {
        fake = new FakeServices(sample);
        assert.equal(resolveTaskArg(fake, bad), undefined);
      });
    }
  });

  describe('goToDefinition', () => {
    it('goes to the definition of the task with the id', async () => {
      await handler(handlersFor(), COMMANDS.goToDefinition)(test.entry.id);
      assert.deepEqual(fake.idsFor('goToDefinition'), [test.entry.id]);
    });

    it('warns and does nothing for an unknown id', async () => {
      await handler(handlersFor(), COMMANDS.goToDefinition)('file:///work/alpha|nope');
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('warns and does nothing without an argument', async () => {
      await handler(handlersFor(), COMMANDS.goToDefinition)();
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('warns and does nothing for a non-string argument', async () => {
      await handler(handlersFor(), COMMANDS.goToDefinition)({ id: test.entry.id });
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });
  });

  describe('pinItem', () => {
    it('pins the task with the id', async () => {
      await handler(handlersFor(), COMMANDS.pinItem)(build.entry.id);
      assert.deepEqual(fake.idsFor('pin'), [build.entry.id]);
    });

    it('warns and does nothing for an unknown id', async () => {
      await handler(handlersFor(), COMMANDS.pinItem)('file:///work/alpha|nope');
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });
  });

  describe('unpinItem', () => {
    it('unpins a task pinned from the UI', async () => {
      await handler(handlersFor(), COMMANDS.unpinItem)(lint.entry.id);
      assert.deepEqual(fake.idsFor('unpin'), [lint.entry.id]);
      assert.equal(fake.idsFor('revealPinComment').length, 0);
    });

    it('reveals the pin comment of a comment pin instead of unpinning', async () => {
      await handler(handlersFor(), COMMANDS.unpinItem)(watch.entry.id);
      assert.deepEqual(fake.idsFor('revealPinComment'), [watch.entry.id]);
      assert.equal(fake.idsFor('unpin').length, 0);
    });

    it('warns and does nothing for an unknown id', async () => {
      await handler(handlersFor(), COMMANDS.unpinItem)('file:///work/alpha|nope');
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });
  });

  describe('revealPinComment', () => {
    it('opens the pin comment of the task with the id', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)(watch.entry.id);
      assert.deepEqual(fake.idsFor('revealPinComment'), [watch.entry.id]);
    });

    it('opens the pin comment of the task with the label', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)('watch');
      assert.deepEqual(fake.idsFor('revealPinComment'), [watch.entry.id]);
    });

    it('never unpins or pins', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)(watch.entry.id);
      assert.deepEqual(
        fake.actionCalls.map((call) => call.method),
        ['revealPinComment'],
      );
    });

    it('does not warn when the task is found', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)(watch.entry.id);
      assert.deepEqual(fake.log.warnings, []);
    });

    it('warns and does nothing for an unknown id', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)('file:///work/alpha|nope');
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('warns and does nothing without an argument', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)();
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('warns and does nothing for a non-string argument', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)({ id: watch.entry.id });
      assert.equal(fake.actionCalls.length, 0);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning');
    });

    it('names the command in its warning', async () => {
      await handler(handlersFor(), COMMANDS.revealPinComment)('file:///work/alpha|nope');
      assert.ok(
        fake.log.warnings.some((message) => message.includes(COMMANDS.revealPinComment)),
        `warnings ${JSON.stringify(fake.log.warnings)}`,
      );
    });
  });

  describe('pinTask', () => {
    it('offers only unpinned tasks, from every group', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      await handler(handlersFor(), COMMANDS.pinTask)();
      const labels = (pickStub.shown[0] ?? []).map((i) => i.label);
      assert.ok(labels.some((l) => l.includes('Build')), labels.join(', '));
      assert.ok(labels.some((l) => l.includes('Test')), labels.join(', '));
      for (const pinned of ['Lint', 'Watch', 'Serve']) {
        assert.ok(!labels.some((l) => l.includes(pinned)), `${pinned} should not be offered: ${labels.join(', ')}`);
      }
    });

    it('pins the picked task', async () => {
      pickStub = stubShowQuickPick(labelHas('Test'));
      await handler(handlersFor(), COMMANDS.pinTask)();
      assert.deepEqual(fake.idsFor('pin'), [test.entry.id]);
    });

    it('pins nothing when the pick is cancelled', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      await handler(handlersFor(), COMMANDS.pinTask)();
      assert.equal(fake.actionCalls.length, 0);
    });

    it('describes the tasks with their folder name when groups have headers', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      await handler(handlersFor(), COMMANDS.pinTask)();
      const offered = pickStub.shown[0] ?? [];
      assert.equal(offered.find((i) => i.label.includes('Build'))?.description, 'alpha');
      assert.equal(offered.find((i) => i.label.includes('Test'))?.description, 'beta');
    });
    for (const blank of ['', '   ']) {
      it(`labels a task with its entry label when the name is ${JSON.stringify(blank)}`, async () => {
        const unnamed = item('compile', { name: blank });
        pickStub = stubShowQuickPick(() => undefined);
        await handler(handlersFor(view({ groups: [group(ALPHA, [], [unnamed])] })), COMMANDS.pinTask)();
        assert.deepEqual(
          (pickStub.shown[0] ?? []).map((i) => i.label),
          ['compile'],
        );
      });
    }

    it('pins a task picked by its entry label when the name is blank', async () => {
      const unnamed = item('compile', { name: '' });
      pickStub = stubShowQuickPick((items) => items.find((i) => i.label === 'compile'));
      await handler(handlersFor(view({ groups: [group(ALPHA, [], [unnamed])] })), COMMANDS.pinTask)();
      assert.deepEqual(fake.idsFor('pin'), [unnamed.entry.id]);
    });
  });

  describe('unpinTask', () => {
    for (const blank of ['', '   ']) {
      it(`labels a task with its entry label when the name is ${JSON.stringify(blank)}`, async () => {
        const unnamed = pinnedItem('compile', { name: blank });
        pickStub = stubShowQuickPick(() => undefined);
        await handler(handlersFor(view({ groups: [group(ALPHA, [unnamed])] })), COMMANDS.unpinTask)();
        assert.deepEqual(
          (pickStub.shown[0] ?? []).map((i) => i.label),
          ['compile'],
        );
      });
    }

    it('offers only pinned tasks, from every group', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      await handler(handlersFor(), COMMANDS.unpinTask)();
      const labels = (pickStub.shown[0] ?? []).map((i) => i.label);
      for (const pinned of ['Lint', 'Watch', 'Serve']) {
        assert.ok(labels.some((l) => l.includes(pinned)), `${pinned} should be offered: ${labels.join(', ')}`);
      }
      for (const unpinned of ['Build', 'Test']) {
        assert.ok(!labels.some((l) => l.includes(unpinned)), `${unpinned} should not be offered: ${labels.join(', ')}`);
      }
    });

    it('unpins the picked task pinned from the UI', async () => {
      pickStub = stubShowQuickPick(labelHas('Serve'));
      await handler(handlersFor(), COMMANDS.unpinTask)();
      assert.deepEqual(fake.idsFor('unpin'), [serve.entry.id]);
    });

    it('reveals the pin comment of a picked comment pin instead of unpinning', async () => {
      pickStub = stubShowQuickPick(labelHas('Watch'));
      await handler(handlersFor(), COMMANDS.unpinTask)();
      assert.deepEqual(fake.idsFor('revealPinComment'), [watch.entry.id]);
      assert.equal(fake.idsFor('unpin').length, 0);
    });

    it('unpins nothing when the pick is cancelled', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      await handler(handlersFor(), COMMANDS.unpinTask)();
      assert.equal(fake.actionCalls.length, 0);
    });
  });

  describe('before the first load ends', () => {
    /** Handlers on services whose `ready` is pending and whose view is still `emptyView()`. */
    function handlersBeforeReady(): Record<string, CommandHandler> {
      return handlersFor(emptyView(), { deferReady: true });
    }

    /** Labels of the rows the one picker shown offered. */
    function offeredLabels(stub: ShowQuickPickStub): string[] {
      assert.equal(stub.shown.length, 1, 'expected one picker');
      return (stub.shown[0] ?? []).map((i) => i.label);
    }

    const entryCommands: readonly [string, string, unknown, EntryMethod, string][] = [
      ['runTask', COMMANDS.runTask, 'test', 'run', test.entry.id],
      ['runTask', COMMANDS.runTask, build.entry.id, 'run', build.entry.id],
      ['runTask', COMMANDS.runTask, 1, 'run', serve.entry.id],
      ['pinItem', COMMANDS.pinItem, build.entry.id, 'pin', build.entry.id],
      ['unpinItem', COMMANDS.unpinItem, lint.entry.id, 'unpin', lint.entry.id],
      ['goToDefinition', COMMANDS.goToDefinition, test.entry.id, 'goToDefinition', test.entry.id],
      ['revealPinComment', COMMANDS.revealPinComment, watch.entry.id, 'revealPinComment', watch.entry.id],
    ];
    for (const [name, command, arg, method, expectedId] of entryCommands) {
      it(`TB-07: ${name} for ${JSON.stringify(arg)} waits for ready, then acts on the loaded task once`, async () => {
        const pending = handler(handlersBeforeReady(), command)(arg);
        await delay(SETTLE_MS);
        assert.deepEqual(fake.actionCalls, [], 'nothing should happen before ready');
        fake.finishLoad(sample);
        await pending;
        assert.deepEqual(fake.idsFor(method), [expectedId]);
        assert.equal(fake.actionCalls.length, 1, 'exactly one action');
      });

      it(`TB-07: ${name} for ${JSON.stringify(arg)} does not warn when it is called before ready`, async () => {
        const pending = handler(handlersBeforeReady(), command)(arg);
        await delay(SETTLE_MS);
        fake.finishLoad(sample);
        await pending;
        assert.deepEqual(fake.log.warnings, []);
      });
    }

    it('TB-07: runTask warns about a label the loaded view lacks only after ready', async () => {
      const pending = handler(handlersBeforeReady(), COMMANDS.runTask)('nope');
      await delay(SETTLE_MS);
      assert.deepEqual(fake.log.warnings, [], 'no warning before ready');
      fake.finishLoad(sample);
      await pending;
      assert.ok(fake.log.warnings.length > 0, 'expected a warning after ready');
      assert.equal(fake.actionCalls.length, 0);
    });

    it('TB-07: the pinTask picker opened before ready offers the loaded unpinned tasks', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      infoStub = stubShowInformationMessage();
      const pending = handler(handlersBeforeReady(), COMMANDS.pinTask)();
      await delay(SETTLE_MS);
      fake.finishLoad(sample);
      await pending;
      const labels = offeredLabels(pickStub);
      assert.ok(labels.some((l) => l.includes('Build')), labels.join(', '));
      assert.ok(labels.some((l) => l.includes('Test')), labels.join(', '));
      assert.deepEqual(infoStub.shown, []);
    });

    it('TB-07: the unpinTask picker opened before ready offers the loaded pinned tasks', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      infoStub = stubShowInformationMessage();
      const pending = handler(handlersBeforeReady(), COMMANDS.unpinTask)();
      await delay(SETTLE_MS);
      fake.finishLoad(sample);
      await pending;
      const labels = offeredLabels(pickStub);
      for (const pinned of ['Lint', 'Watch', 'Serve']) {
        assert.ok(labels.some((l) => l.includes(pinned)), `${pinned} should be offered: ${labels.join(', ')}`);
      }
      assert.deepEqual(infoStub.shown, []);
    });

    it('TB-07: the pinTask picker opened before ready pins the task picked from the loaded view', async () => {
      pickStub = stubShowQuickPick(labelHas('Test'));
      const pending = handler(handlersBeforeReady(), COMMANDS.pinTask)();
      await delay(SETTLE_MS);
      fake.finishLoad(sample);
      await pending;
      assert.deepEqual(fake.idsFor('pin'), [test.entry.id]);
    });

    const emptyStates: readonly [string, string, string][] = [
      ['pinTask', COMMANDS.pinTask, 'No tasks found.'],
      ['unpinTask', COMMANDS.unpinTask, 'No pinned tasks.'],
    ];
    for (const [name, command, message] of emptyStates) {
      it(`TB-07: ${name} shows "${message}" for a workspace still empty after ready, and only after ready`, async () => {
        pickStub = stubShowQuickPick(() => undefined);
        infoStub = stubShowInformationMessage();
        const pending = handler(handlersBeforeReady(), command)();
        await delay(SETTLE_MS);
        assert.deepEqual(infoStub.shown, [], 'no message before ready');
        fake.resolveReady();
        await pending;
        assert.deepEqual(infoStub.shown, [message]);
        assert.equal(pickStub.shown.length, 0, 'no picker for an empty workspace');
      });
    }
  });

  describe('a pick in the unpin picker after the view changed', () => {
    /** The sample view with `replaced` in place of the item with the same id, or without it when `replaced` is undefined. */
    function sampleWith(id: string, replaced: TaskItem | undefined): TaskView {
      const swap = (items: TaskItem[]): TaskItem[] =>
        items.flatMap((i) => (i.entry.id === id ? (replaced ? [replaced] : []) : [i]));
      return view({
        groups: sample.groups.map((g) => ({ ...g, pinned: swap(g.pinned), unpinned: swap(g.unpinned) })),
        buttons: swap(sample.buttons),
      });
    }

    /** Picks the row named `name`, after replacing the services' view with `next` while the picker is open. */
    function pickAfterChange(name: string, next: TaskView): ShowQuickPickStub {
      return stubShowQuickPick((items) => {
        fake.setView(next);
        return labelHas(name)(items);
      });
    }

    it('TB-15: reveals the new pin comment of a state-pinned task that gained one while the picker was open', async () => {
      const lintWithComment = pinnedItem('lint', {
        name: 'Lint',
        pinSource: 'comment',
        entry: { pinComment: { position: { line: 7, character: 4 } } },
      });
      const handlers = handlersFor();
      pickStub = pickAfterChange('Lint', sampleWith(lint.entry.id, lintWithComment));
      await handler(handlers, COMMANDS.unpinTask)();
      assert.deepEqual(fake.entriesFor('revealPinComment'), [lintWithComment.entry]);
    });

    it('TB-15: keeps the stored pin of a state-pinned task that gained a pin comment while the picker was open', async () => {
      const lintWithComment = pinnedItem('lint', {
        name: 'Lint',
        pinSource: 'comment',
        entry: { pinComment: { position: { line: 7, character: 4 } } },
      });
      const handlers = handlersFor();
      pickStub = pickAfterChange('Lint', sampleWith(lint.entry.id, lintWithComment));
      await handler(handlers, COMMANDS.unpinTask)();
      assert.equal(fake.idsFor('unpin').length, 0);
    });

    it('TB-15: reveals a pin comment at the place it moved to while the picker was open', async () => {
      const watchMoved = pinnedItem('watch', {
        name: 'Watch',
        pinSource: 'comment',
        entry: { pinComment: { position: { line: 9, character: 2 } } },
      });
      const handlers = handlersFor();
      pickStub = pickAfterChange('Watch', sampleWith(watch.entry.id, watchMoved));
      await handler(handlers, COMMANDS.unpinTask)();
      assert.deepEqual(fake.entriesFor('revealPinComment'), [watchMoved.entry]);
      assert.equal(fake.idsFor('unpin').length, 0);
    });

    it('TB-15: reveals and unpins nothing, without throwing, when the picked task is gone from the latest view', async () => {
      const handlers = handlersFor();
      pickStub = pickAfterChange('Lint', sampleWith(lint.entry.id, undefined));
      await assert.doesNotReject(handler(handlers, COMMANDS.unpinTask)());
      assert.deepEqual(fake.actionCalls, []);
      assert.ok(fake.log.warnings.length > 0, 'expected a warning for the vanished task');
    });
  });
});
