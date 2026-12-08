import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, STATE_KEYS, VSCODE_RUN_TASK_COMMAND } from '../../../src/constants';
import type { CoreFunctions, TaskBarServices } from '../../../src/contracts';
import { parseTaskFile } from '../../../src/core/parse';
import { buildView, unpinCandidates } from '../../../src/core/view';
import { emptyView, taskId, type TaskItem, type TaskView } from '../../../src/model';
import { createCommandHandlers, resolveTaskArg, type CommandHandler } from '../../../src/ui/commands';
import { TaskList, type TaskPickItem } from '../../../src/ui/quickPick';
import {
  alpha,
  beta,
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
import { ALPHA, BETA, group, item, pinnedItem, view } from './builders';
import { FakeServices, type EntryMethod, type FakeServicesOptions } from './fakeServices';
import {
  closeQuickOpen,
  delay,
  stubExecuteCommand,
  stubShowQuickPick,
  waitFor,
  type ExecuteCommandStub,
  type ShowQuickPickStub,
} from './helpers';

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

// Real services on the fixture workspace, for the cases a fake can't stage: a file reload still pending, and the
// scope the real view builder applies.

/** Section A's real parser and view builder, so pin sources and scope come out as in the extension. */
const REAL_CORE: CoreFunctions = { parseTaskFile, buildView };

/** How long a real-services test waits for a watcher, a reload or an editor. */
const REAL_TIMEOUT_MS = 5000;

const alphaTestId = (): string => taskId(keyOf(alpha()), 'test');
const alphaBuildId = (): string => taskId(keyOf(alpha()), 'build');
const betaLintId = (): string => taskId(keyOf(beta()), 'lint');

/** The ids pinned in workspace state. */
function storedPins(memento: vscode.Memento): string[] {
  return memento.get<string[]>(STATE_KEYS.pins) ?? [];
}

/** The row of task `id` in the view's groups, if it shows there. */
function viewItemOf(taskView: TaskView, id: string): TaskItem | undefined {
  return taskView.groups.flatMap((g) => [...g.pinned, ...g.unpinned]).find((i) => i.entry.id === id);
}

/** Real services on the harness memento with `pins` stored as UI pins, after their first load. */
async function startRealServices(harness: Harness, pins: readonly string[]): Promise<TaskBarServices> {
  await harness.memento.update(STATE_KEYS.pins, [...pins]);
  const { services } = harness.start(harness.memento, REAL_CORE);
  await services.ready;
  return services;
}

/** `text` with a `// @tasks.pin` line right above the task object labeled `label`, and where that comment starts. */
function withPinCommentAbove(text: string, label: string): { text: string; comment: vscode.Position } {
  const lines = text.split('\n');
  const labelLine = lines.findIndex((line) => line.includes(`"label": "${label}"`));
  assert.ok(labelLine > 0, `the task file should have a task labeled ${label}`);
  const objectLine = labelLine - 1;
  const indent = /^[ \t]*/.exec(lines[objectLine] ?? '')?.[0] ?? '';
  lines.splice(objectLine, 0, `${indent}// @tasks.pin`);
  return { text: lines.join('\n'), comment: new vscode.Position(objectLine, indent.length) };
}

/** The line of the `// @tasks.pin` comment right above the task object labeled `label`, and its indent. */
function pinCommentLineAbove(lines: readonly string[], label: string): { line: number; indent: string } {
  const labelLine = lines.findIndex((line) => line.includes(`"label": "${label}"`));
  const line = labelLine - 2;
  assert.ok(line >= 0 && /^\s*\/\/\s*@tasks\.pin\b/.test(lines[line] ?? ''), `the task labeled ${label} should have a pin comment right above it`);
  return { line, indent: /^[ \t]*/.exec(lines[line] ?? '')?.[0] ?? '' };
}

/** `text` without the pin comment above the task labeled `label`, and where that comment was. */
function withoutPinCommentAbove(text: string, label: string): { text: string; comment: vscode.Position } {
  const lines = text.split('\n');
  const { line, indent } = pinCommentLineAbove(lines, label);
  lines.splice(line, 1);
  return { text: lines.join('\n'), comment: new vscode.Position(line, indent.length) };
}

/** `text` with a plain comment line added above the pin comment of the task labeled `label`, and where the pin comment is now. */
function withPinCommentMovedDown(text: string, label: string): { text: string; comment: vscode.Position } {
  const lines = text.split('\n');
  const { line, indent } = pinCommentLineAbove(lines, label);
  lines.splice(line, 0, `${indent}// A note that moves the pin comment one line down.`);
  return { text: lines.join('\n'), comment: new vscode.Position(line + 1, indent.length) };
}

/**
 * Holds reads of `file`, saves `text` to it and resolves once the reload the change starts is held at its read: the
 * watcher has fired, but the new view isn't published.
 */
async function holdReloadAfterWrite(harness: Harness, file: vscode.Uri, text: string): Promise<{ release: () => void }> {
  const reads = new ReadFileStub(harness.stubs);
  reads.hold(file);
  await harness.files.write(file.fsPath, text);
  await waitFor(() => reads.readsOf(file) > 0, 'the change should start a held reload of the task file', REAL_TIMEOUT_MS);
  // Every watcher gets the same event; this margin lets the services under test start their own held read too.
  await delay(300);
  return { release: () => reads.release(file) };
}

/** Waits until the active editor shows `file` with the cursor at `at`, which is on `what`. */
async function cursorAt(file: vscode.Uri, at: vscode.Position, what = 'the pin comment'): Promise<void> {
  await waitFor(
    () => {
      const editor = vscode.window.activeTextEditor;
      return editor !== undefined && editor.document.uri.fsPath === file.fsPath && editor.selection.active.isEqual(at);
    },
    `the cursor should be on ${what} at line ${at.line + 1}, column ${at.character + 1}`,
    REAL_TIMEOUT_MS,
  );
}

/** Where `"label": "<label>"` starts in `text`. */
function labelAt(text: string, label: string): vscode.Position {
  const lines = text.split('\n');
  const needle = `"label": "${label}"`;
  const line = lines.findIndex((candidate) => candidate.includes(needle));
  assert.ok(line >= 0, `the task file should have a task labeled ${label}`);
  return new vscode.Position(line, (lines[line] ?? '').indexOf(needle));
}

/** `text` with the task labeled `label` renamed, so no task has its id. */
function withRenamed(text: string, label: string): string {
  const needle = `"label": "${label}"`;
  assert.ok(text.includes(needle), `the task file should have a task labeled ${label}`);
  return text.replace(needle, `"label": "${label} renamed"`);
}

/** True for an object with a string `label`, as a picker row has. */
function isPickItem(value: unknown): value is vscode.QuickPickItem {
  return typeof value === 'object' && value !== null && 'label' in value && typeof value.label === 'string';
}

/** Fails when an editor shows `file`: nothing should have opened it. */
async function assertFileNotOpened(file: vscode.Uri): Promise<void> {
  await delay(200);
  const shown = vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath);
  assert.ok(!shown.includes(file.fsPath), `nothing should open ${file.fsPath}: ${JSON.stringify(shown)}`);
}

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

  describe('navigation while the reload of a saved change is still pending (real services)', function () {
    this.timeout(30000);
    let harness: Harness;

    beforeEach(async () => {
      harness = new Harness();
      // The task file is closed, so no unsaved editor text can hand over the new position.
      await closeAllEditors();
    });

    afterEach(async () => {
      await harness.teardown();
    });

    /**
     * Real services after their first load. `edit` of alpha's tasks.json is saved, and `navigate` runs after the
     * watcher fired but before the reload that reads the change publishes. Resolves with the file, the text saved and
     * the information messages once `navigate` is done.
     */
    async function navigateDuringPendingReload(
      edit: (text: string) => string,
      navigate: (handlers: Record<string, CommandHandler>) => Promise<void>,
    ): Promise<{ file: vscode.Uri; saved: string; info: InfoMessageStub }> {
      const services = await startRealServices(harness, []);
      list = new TaskList(services);
      const handlers = createCommandHandlers({ services, list });
      const file = tasksJsonUri(alpha());
      const before = labelAt(await readText(file.fsPath), 'build');
      const saved = edit(await readText(file.fsPath));
      const info = new InfoMessageStub(harness.stubs);
      const reload = await holdReloadAfterWrite(harness, file, saved);
      assert.deepEqual(
        services.findEntry(alphaBuildId())?.labelPosition,
        { line: before.line, character: before.character },
        'the entries with the change should not be loaded yet',
      );
      const pending = navigate(handlers);
      await delay(100);
      reload.release();
      await pending;
      return { file, saved, info };
    }

    const goToBuild = (handlers: Record<string, CommandHandler>): Promise<void> => handler(handlers, COMMANDS.goToDefinition)(alphaBuildId());
    const revealBuildPinComment = (handlers: Record<string, CommandHandler>): Promise<void> =>
      handler(handlers, COMMANDS.revealPinComment)(alphaBuildId());

    it('TB-10: taskBar.goToDefinition during a pending reload puts the cursor on the line the task label moved to', async () => {
      const { file, saved } = await navigateDuringPendingReload((text) => withPinCommentMovedDown(text, 'build').text, goToBuild);
      await cursorAt(file, labelAt(saved, 'build'), 'the label of build');
    });

    it('TB-10: taskBar.goToDefinition during a pending reload of a task renamed away names the task and opens no editor', async () => {
      const { file, info } = await navigateDuringPendingReload((text) => withRenamed(text, 'build'), goToBuild);
      await assertFileNotOpened(file);
      assert.equal(info.messages.length, 1, `one information message should say the task is gone: ${JSON.stringify(info.messages)}`);
      assert.ok(
        info.messages[0]?.startsWith(`Can't go to the definition of "build"`),
        `the message should name the task: ${info.messages[0] ?? ''}`,
      );
    });

    it('TB-10: taskBar.revealPinComment during a pending reload opens a moved pin comment at its current place', async () => {
      const { file, saved } = await navigateDuringPendingReload((text) => withPinCommentMovedDown(text, 'build').text, revealBuildPinComment);
      const { line, indent } = pinCommentLineAbove(saved.split('\n'), 'build');
      await cursorAt(file, new vscode.Position(line, indent.length));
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

    // The row may be older than a saved change, so the services look up the pin source when the unpin runs and
    // open the comment when there still is one. Opening it from the row would open a comment that may be gone.
    it('TB-15: hands a comment pin to the services to unpin, which open the comment if it is still there', async () => {
      await handler(handlersFor(), COMMANDS.unpinItem)(watch.entry.id);
      assert.deepEqual(fake.idsFor('unpin'), [watch.entry.id]);
    });

    it('TB-15: does not open the pin comment of a comment pin from the row it was given', async () => {
      await handler(handlersFor(), COMMANDS.unpinItem)(watch.entry.id);
      assert.equal(fake.idsFor('revealPinComment').length, 0);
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

    it('TB-15: hands a picked comment pin to the services to unpin, which open the comment if it is still there', async () => {
      pickStub = stubShowQuickPick(labelHas('Watch'));
      await handler(handlersFor(), COMMANDS.unpinTask)();
      assert.deepEqual(fake.idsFor('unpin'), [watch.entry.id]);
    });

    it('TB-15: does not open the pin comment of a picked comment pin from the picked row', async () => {
      pickStub = stubShowQuickPick(labelHas('Watch'));
      await handler(handlersFor(), COMMANDS.unpinTask)();
      assert.equal(fake.idsFor('revealPinComment').length, 0);
    });

    it('unpins nothing when the pick is cancelled', async () => {
      pickStub = stubShowQuickPick(() => undefined);
      await handler(handlersFor(), COMMANDS.unpinTask)();
      assert.equal(fake.actionCalls.length, 0);
    });

    describe('with scope current and a UI pin in another folder (real services)', function () {
      this.timeout(30000);
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        // No active editor: the first folder, alpha, is the current one.
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      /** Real services with scope current, alpha `test` and beta `lint` pinned from the UI, and their command handlers. */
      async function startScoped(): Promise<{ services: TaskBarServices; handlers: Record<string, CommandHandler> }> {
        await harness.settings.set('scope', 'current', vscode.ConfigurationTarget.Workspace);
        const services = await startRealServices(harness, [alphaTestId(), betaLintId()]);
        await waitFor(
          () => {
            const current = services.view;
            return (
              current.settings.scope === 'current' &&
              current.buttons.some((b) => b.entry.id === betaLintId()) &&
              viewItemOf(current, betaLintId()) === undefined &&
              viewItemOf(current, alphaTestId())?.pinSource === 'state'
            );
          },
          'beta lint should be a pinned button outside the current scope, alpha test a pinned row',
          REAL_TIMEOUT_MS,
        );
        list = new TaskList(services);
        return { services, handlers: createCommandHandlers({ services, list }) };
      }

      const isBetaLintRow = (row: vscode.QuickPickItem): boolean => row.label.includes('lint');

      it('TB-32: Unpin Task offers the pinned button of another folder, described with its folder name', async () => {
        const { handlers } = await startScoped();
        pickStub = stubShowQuickPick(() => undefined);
        await handler(handlers, COMMANDS.unpinTask)();
        const offered = pickStub.shown[0] ?? [];
        const lintRow = offered.find(isBetaLintRow);
        assert.ok(lintRow, `beta lint should be offered: ${offered.map((i) => i.label).join(', ')}`);
        assert.ok((lintRow.description ?? '').includes('beta'), `its description should name its folder: ${String(lintRow.description)}`);
      });

      it("TB-32: unpinning the other folder's pin from Unpin Task removes only that stored pin", async () => {
        const { handlers } = await startScoped();
        pickStub = stubShowQuickPick((items) => items.find(isBetaLintRow));
        await handler(handlers, COMMANDS.unpinTask)();
        assert.deepEqual(storedPins(harness.memento), [alphaTestId()]);
      });

      it("TB-32: after Unpin Task on the other folder's pin its button is gone and the current folder keeps its pin", async () => {
        const { services, handlers } = await startScoped();
        pickStub = stubShowQuickPick((items) => items.find(isBetaLintRow));
        await handler(handlers, COMMANDS.unpinTask)();
        await waitFor(
          () => !services.view.buttons.some((b) => b.entry.id === betaLintId()),
          'the button of beta lint should go',
          REAL_TIMEOUT_MS,
        );
        const alphaTest = viewItemOf(services.view, alphaTestId());
        assert.equal(alphaTest?.pinned, true, 'alpha test should stay pinned');
        assert.equal(alphaTest?.pinSource, 'state');
      });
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

    describe('showTasks', () => {
      let commandStub: ExecuteCommandStub | undefined;

      afterEach(() => {
        commandStub?.restore();
        commandStub = undefined;
      });

      /** Runs Show Tasks on services that are not ready yet and resolves with the list once it is open. */
      async function showBeforeReady(): Promise<{ opened: TaskList; quickPick: vscode.QuickPick<TaskPickItem>; pending: Promise<void> }> {
        const pending = handler(handlersBeforeReady(), COMMANDS.showTasks)();
        await waitFor(() => list?.quickPick !== undefined, 'Show Tasks should open the list before ready');
        const opened = list;
        const quickPick = opened?.quickPick;
        assert.ok(opened && quickPick, 'the list should be open');
        return { opened, quickPick, pending };
      }

      const isLoadingRow = (row: TaskPickItem): boolean => /loading tasks/i.test(row.label);

      /** Waits a short while for the QuickPick to put its cursor on a row. A list with no active row is fine too. */
      async function settleCursor(quickPick: vscode.QuickPick<TaskPickItem>): Promise<void> {
        const end = Date.now() + 500;
        while (quickPick.activeItems.length === 0 && Date.now() < end) {
          await delay(20);
        }
      }

      it('TB-07: Show Tasks before ready opens the list at once with a "Loading tasks" row', async () => {
        const { quickPick } = await showBeforeReady();
        assert.ok(quickPick.items.some(isLoadingRow), `rows: ${quickPick.items.map((i) => i.label).join(', ')}`);
      });

      it('TB-07: Show Tasks before ready offers no Run Task... row', async () => {
        const { quickPick } = await showBeforeReady();
        assert.deepEqual(
          quickPick.items.filter((i) => i.type === 'runTask').map((i) => i.label),
          [],
          'the fallback to VS Code Run Task should wait for the tasks to load',
        );
      });

      it('TB-07: accepting the "Loading tasks" row runs nothing and opens nothing', async () => {
        commandStub = stubExecuteCommand([VSCODE_RUN_TASK_COMMAND]);
        const { opened, quickPick } = await showBeforeReady();
        const loading = quickPick.items.find(isLoadingRow);
        assert.ok(loading, 'the list should have a "Loading tasks" row');
        await opened.accept(loading);
        await delay(SETTLE_MS);
        assert.deepEqual(fake.actionCalls, [], 'no task action');
        assert.ok(!commandStub.executed.includes(VSCODE_RUN_TASK_COMMAND), commandStub.executed.join(', '));
      });

      it("TB-07: Enter in Show Tasks before ready never opens VS Code's Run Task in a workspace that has tasks", async () => {
        commandStub = stubExecuteCommand([VSCODE_RUN_TASK_COMMAND]);
        const { quickPick, pending } = await showBeforeReady();
        await settleCursor(quickPick);
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
        await delay(100);
        fake.finishLoad(sample);
        await pending;
        await delay(100);
        assert.ok(!commandStub.executed.includes(VSCODE_RUN_TASK_COMMAND), `executed: ${commandStub.executed.join(', ')}`);
        assert.deepEqual(fake.idsFor('run'), [], 'an early Enter should not run a task either');
      });

      it('TB-07: Show Tasks opened before ready replaces the "Loading tasks" row with the loaded rows', async () => {
        const { opened, quickPick, pending } = await showBeforeReady();
        assert.ok(quickPick.items.some(isLoadingRow), 'the list should show "Loading tasks" first');
        fake.finishLoad(sample);
        await pending;
        // The rows of the list that is open now, whether the same QuickPick or a new one.
        const rows = (): readonly TaskPickItem[] => opened.quickPick?.items ?? [];
        const expected = sample.groups.flatMap((g) => [...g.pinned, ...g.unpinned]).map((i) => i.entry.id);
        await waitFor(
          () => rows().filter((i) => i.type === 'task').length === expected.length,
          'the open list should fill in with the loaded tasks',
        );
        assert.deepEqual(
          rows().flatMap((i) => (i.type === 'task' ? [i.task.entry.id] : [])),
          expected,
        );
        assert.ok(!rows().some(isLoadingRow), 'the "Loading tasks" row should be gone');
        assert.ok(rows().some((i) => i.type === 'runTask'), 'the Run Task... row should be back');
      });

      it("TB-07: the Run Task... row opens VS Code's Run Task once ready in a workspace with no tasks", async () => {
        commandStub = stubExecuteCommand([VSCODE_RUN_TASK_COMMAND]);
        const { opened, pending } = await showBeforeReady();
        fake.finishLoad(emptyView());
        await pending;
        const rows = (): readonly TaskPickItem[] => opened.quickPick?.items ?? [];
        await waitFor(
          () => rows().some((i) => i.type === 'runTask') && !rows().some(isLoadingRow),
          'an empty workspace should get the Run Task... row in the open list once ready',
        );
        const runTaskRow = rows().find((i) => i.type === 'runTask');
        assert.ok(runTaskRow);
        await opened.accept(runTaskRow);
        assert.ok(commandStub.executed.includes(VSCODE_RUN_TASK_COMMAND), commandStub.executed.join(', '));
      });
    });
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

    // Whether the pick ends in an unpin or in opening a pin comment is the services' call: they look at the task
    // files when the unpin runs. These check that the picker hands them the task as the latest view has it.
    it('TB-15: hands unpin the latest entry of a state-pinned task that gained a pin comment while the picker was open', async () => {
      const lintWithComment = pinnedItem('lint', {
        name: 'Lint',
        pinSource: 'comment',
        entry: { pinComment: { position: { line: 7, character: 4 } } },
      });
      const handlers = handlersFor();
      pickStub = pickAfterChange('Lint', sampleWith(lint.entry.id, lintWithComment));
      await handler(handlers, COMMANDS.unpinTask)();
      assert.deepEqual(fake.entriesFor('unpin'), [lintWithComment.entry]);
    });

    it('TB-15: does not open a pin comment from the picked row of a task that gained one while the picker was open', async () => {
      const lintWithComment = pinnedItem('lint', {
        name: 'Lint',
        pinSource: 'comment',
        entry: { pinComment: { position: { line: 7, character: 4 } } },
      });
      const handlers = handlersFor();
      pickStub = pickAfterChange('Lint', sampleWith(lint.entry.id, lintWithComment));
      await handler(handlers, COMMANDS.unpinTask)();
      assert.equal(fake.idsFor('revealPinComment').length, 0);
    });

    it('TB-15: hands unpin the latest entry of a comment pin that moved while the picker was open', async () => {
      const watchMoved = pinnedItem('watch', {
        name: 'Watch',
        pinSource: 'comment',
        entry: { pinComment: { position: { line: 9, character: 2 } } },
      });
      const handlers = handlersFor();
      pickStub = pickAfterChange('Watch', sampleWith(watch.entry.id, watchMoved));
      await handler(handlers, COMMANDS.unpinTask)();
      assert.deepEqual(fake.entriesFor('unpin'), [watchMoved.entry]);
      assert.equal(fake.idsFor('revealPinComment').length, 0);
    });

    // The services settle and look the task up by id, so they tell the user why a task the reload dropped can't be
    // unpinned and keep its pin. The command hands them the picked entry instead of guessing.
    it('TB-15: hands unpin the picked entry, and reveals nothing, when the picked task is gone from the latest view', async () => {
      const handlers = handlersFor();
      pickStub = pickAfterChange('Lint', sampleWith(lint.entry.id, undefined));
      await assert.doesNotReject(handler(handlers, COMMANDS.unpinTask)());
      assert.deepEqual(fake.entriesFor('unpin'), [lint.entry]);
      assert.equal(fake.actionCalls.length, 1, 'only the unpin call');
      assert.equal(fake.idsFor('revealPinComment').length, 0);
    });

    describe('while the reload of a saved pin comment is still pending (real services)', function () {
      this.timeout(30000);
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      /**
       * Real services with alpha `test` pinned in workspace state. A `// @tasks.pin` comment is saved above alpha
       * `test`; `unpin` runs after the watcher fired but before the reload that reads the comment publishes its view.
       * Resolves with the file and where the comment is once `unpin` is done.
       */
      async function unpinDuringPendingReload(
        unpin: (handlers: Record<string, CommandHandler>) => Promise<void>,
      ): Promise<{ file: vscode.Uri; comment: vscode.Position }> {
        const services = await startRealServices(harness, [alphaTestId()]);
        assert.equal(viewItemOf(services.view, alphaTestId())?.pinSource, 'state', 'alpha test should start pinned from the UI');
        list = new TaskList(services);
        const handlers = createCommandHandlers({ services, list });
        const file = tasksJsonUri(alpha());
        const { text, comment } = withPinCommentAbove(await readText(file.fsPath), 'test');
        const reload = await holdReloadAfterWrite(harness, file, text);
        assert.equal(viewItemOf(services.view, alphaTestId())?.pinSource, 'state', 'the view with the comment should not be published yet');
        const pending = unpin(handlers);
        await delay(100);
        reload.release();
        await pending;
        return { file, comment };
      }

      const unpinTaskPickingTest = (handlers: Record<string, CommandHandler>): Promise<void> => {
        pickStub = stubShowQuickPick((items) => items.find((i) => i.label === 'test'));
        return handler(handlers, COMMANDS.unpinTask)();
      };

      const unpinItemOnTest = (handlers: Record<string, CommandHandler>): Promise<void> => handler(handlers, COMMANDS.unpinItem)(alphaTestId());

      it('TB-15: Unpin Task during a pending reload keeps the stored pin of a task that gained a pin comment', async () => {
        await unpinDuringPendingReload(unpinTaskPickingTest);
        assert.ok(storedPins(harness.memento).includes(alphaTestId()), `stored pins: ${JSON.stringify(storedPins(harness.memento))}`);
      });

      it('TB-15: Unpin Task during a pending reload opens the new pin comment at its current place', async () => {
        const { file, comment } = await unpinDuringPendingReload(unpinTaskPickingTest);
        await cursorAt(file, comment);
      });

      it('TB-15: taskBar.unpinItem during a pending reload keeps the stored pin of a task that gained a pin comment', async () => {
        await unpinDuringPendingReload(unpinItemOnTest);
        assert.ok(storedPins(harness.memento).includes(alphaTestId()), `stored pins: ${JSON.stringify(storedPins(harness.memento))}`);
      });

      it('TB-15: taskBar.unpinItem during a pending reload opens the new pin comment at its current place', async () => {
        const { file, comment } = await unpinDuringPendingReload(unpinItemOnTest);
        await cursorAt(file, comment);
      });
    });

    describe('while the reload of a deleted or moved pin comment is still pending (real services)', function () {
      this.timeout(30000);
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      /**
       * Real services with `pins` stored as UI pins and alpha `build` pinned by its comment. `edit` is saved to alpha's
       * tasks.json; `unpin` runs after the watcher fired but before the reload that reads the change publishes its view.
       * Resolves with the file and where `edit` says the pin comment is once `unpin` is done.
       */
      async function unpinBuildDuringPendingReload(
        pins: readonly string[],
        edit: (text: string, label: string) => { text: string; comment: vscode.Position },
        unpin: (handlers: Record<string, CommandHandler>) => Promise<void>,
      ): Promise<{ file: vscode.Uri; comment: vscode.Position }> {
        const services = await startRealServices(harness, pins);
        assert.equal(viewItemOf(services.view, alphaBuildId())?.pinSource, 'comment', 'alpha build should start pinned by its comment');
        list = new TaskList(services);
        const handlers = createCommandHandlers({ services, list });
        const file = tasksJsonUri(alpha());
        const { text, comment } = edit(await readText(file.fsPath), 'build');
        const reload = await holdReloadAfterWrite(harness, file, text);
        assert.equal(viewItemOf(services.view, alphaBuildId())?.pinSource, 'comment', 'the view without the change should still be the published one');
        const pending = unpin(handlers);
        await delay(100);
        reload.release();
        await pending;
        return { file, comment };
      }

      const unpinTaskPickingBuild = (handlers: Record<string, CommandHandler>): Promise<void> => {
        pickStub = stubShowQuickPick((items) => items.find((i) => i.label.includes('build')));
        return handler(handlers, COMMANDS.unpinTask)();
      };

      const unpinItemOnBuild = (handlers: Record<string, CommandHandler>): Promise<void> => handler(handlers, COMMANDS.unpinItem)(alphaBuildId());

      /** Fails when an editor shows `file`: nothing should have opened it. */
      async function assertNotOpened(file: vscode.Uri): Promise<void> {
        await delay(200);
        const shown = vscode.window.visibleTextEditors.map((editor) => editor.document.uri.fsPath);
        assert.ok(!shown.includes(file.fsPath), `nothing should open ${file.fsPath}: ${JSON.stringify(shown)}`);
      }

      it('TB-15: Unpin Task during a pending reload removes the UI pin of a task whose pin comment was deleted', async () => {
        await unpinBuildDuringPendingReload([alphaBuildId()], withoutPinCommentAbove, unpinTaskPickingBuild);
        assert.ok(!storedPins(harness.memento).includes(alphaBuildId()), `stored pins: ${JSON.stringify(storedPins(harness.memento))}`);
      });

      it('TB-15: Unpin Task during a pending reload does not open the deleted pin comment', async () => {
        const { file } = await unpinBuildDuringPendingReload([alphaBuildId()], withoutPinCommentAbove, unpinTaskPickingBuild);
        await assertNotOpened(file);
      });

      it('TB-15: taskBar.unpinItem during a pending reload removes the UI pin of a task whose pin comment was deleted', async () => {
        await unpinBuildDuringPendingReload([alphaBuildId()], withoutPinCommentAbove, unpinItemOnBuild);
        assert.ok(!storedPins(harness.memento).includes(alphaBuildId()), `stored pins: ${JSON.stringify(storedPins(harness.memento))}`);
      });

      it('TB-15: taskBar.unpinItem during a pending reload does not open the deleted pin comment', async () => {
        const { file } = await unpinBuildDuringPendingReload([alphaBuildId()], withoutPinCommentAbove, unpinItemOnBuild);
        await assertNotOpened(file);
      });

      it('TB-15: Unpin Task during a pending reload opens a moved pin comment at its current place', async () => {
        const { file, comment } = await unpinBuildDuringPendingReload([], withPinCommentMovedDown, unpinTaskPickingBuild);
        await cursorAt(file, comment);
      });

      it('TB-15: taskBar.unpinItem during a pending reload opens a moved pin comment at its current place', async () => {
        const { file, comment } = await unpinBuildDuringPendingReload([], withPinCommentMovedDown, unpinItemOnBuild);
        await cursorAt(file, comment);
      });
    });

    // A first change is held at its read when the unpin comes; a second change, saved and observed while that read is
    // still held, adds a pin comment. The read the unpin waits for has the first change only.
    describe('a pin comment added by a second change saved while the reload of the first is held (real services)', function () {
      this.timeout(30000);
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      /**
       * Real services with alpha `test` pinned in workspace state. Saves a first change that leaves `test` as it is and
       * holds its reload, calls `unpin`, saves a second change that adds a `// @tasks.pin` comment above `test` while
       * the reload is still held, then lets the reads go on. Resolves with the file and where the comment is.
       */
      async function unpinBetweenTwoChanges(
        unpin: (handlers: Record<string, CommandHandler>) => Promise<void>,
      ): Promise<{ file: vscode.Uri; comment: vscode.Position }> {
        const services = await startRealServices(harness, [alphaTestId()]);
        assert.equal(viewItemOf(services.view, alphaTestId())?.pinSource, 'state', 'alpha test should start pinned from the UI');
        list = new TaskList(services);
        const handlers = createCommandHandlers({ services, list });
        const held = new HeldTaskFile(harness, alpha());
        const firstText = `${await held.text()}\n`;
        const { text: secondText, comment } = withPinCommentAbove(firstText, 'test');
        await held.saveAndHoldReload(firstText);
        const pending = unpin(handlers);
        await delay(100);
        await held.saveAndObserve(secondText);
        held.release();
        await pending;
        return { file: held.uri, comment };
      }

      const unpinTaskPickingTest = (handlers: Record<string, CommandHandler>): Promise<void> => {
        pickStub = stubShowQuickPick((items) => items.find((i) => i.label === 'test'));
        return handler(handlers, COMMANDS.unpinTask)();
      };

      const unpinItemOnTest = (handlers: Record<string, CommandHandler>): Promise<void> => handler(handlers, COMMANDS.unpinItem)(alphaTestId());

      it('TB-15: taskBar.unpinItem keeps the stored pin of a task that a second change, saved during the held reload of the first, gave a pin comment', async () => {
        await unpinBetweenTwoChanges(unpinItemOnTest);
        assert.ok(storedPins(harness.memento).includes(alphaTestId()), `stored pins: ${JSON.stringify(storedPins(harness.memento))}`);
      });

      it('TB-15: taskBar.unpinItem opens the pin comment a second change, saved during the held reload of the first, added', async () => {
        const { file, comment } = await unpinBetweenTwoChanges(unpinItemOnTest);
        await cursorAt(file, comment);
      });

      it('TB-15: Unpin Task keeps the stored pin of a task that a second change, saved during the held reload of the first, gave a pin comment', async () => {
        await unpinBetweenTwoChanges(unpinTaskPickingTest);
        assert.ok(storedPins(harness.memento).includes(alphaTestId()), `stored pins: ${JSON.stringify(storedPins(harness.memento))}`);
      });

      it('TB-15: Unpin Task opens the pin comment a second change, saved during the held reload of the first, added', async () => {
        const { file, comment } = await unpinBetweenTwoChanges(unpinTaskPickingTest);
        await cursorAt(file, comment);
      });
    });

    // The services settle first and find the task hidden or gone, so there is nothing they may unpin: they keep the
    // stored pin and say why.
    describe('a task hidden or removed while the reload of a saved change is pending (real services)', function () {
      this.timeout(30000);
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      const alphaLongId = (): string => taskId(keyOf(alpha()), 'long');

      /**
       * Real services with alpha `long` pinned in workspace state. Saves `edit` of alpha's tasks.json and holds its
       * reload; `unpin` runs then, with the view from before the save, and the read goes on 100 ms later.
       */
      async function unpinLongDuringPendingReload(
        edit: (text: string) => string,
        unpin: (handlers: Record<string, CommandHandler>) => Promise<void>,
      ): Promise<{ file: vscode.Uri; info: InfoMessageStub }> {
        const services = await startRealServices(harness, [alphaLongId()]);
        assert.equal(viewItemOf(services.view, alphaLongId())?.pinSource, 'state', 'alpha long should start pinned from the UI');
        list = new TaskList(services);
        const handlers = createCommandHandlers({ services, list });
        const info = new InfoMessageStub(harness.stubs);
        const file = tasksJsonUri(alpha());
        const reload = await holdReloadAfterWrite(harness, file, edit(await readText(file.fsPath)));
        assert.equal(viewItemOf(services.view, alphaLongId())?.pinSource, 'state', 'the view without the change should still be the published one');
        const pending = unpin(handlers);
        await delay(100);
        reload.release();
        await pending;
        return { file, info };
      }

      const paths: { name: string; unpin: (handlers: Record<string, CommandHandler>) => Promise<void> }[] = [
        { name: 'taskBar.unpinItem', unpin: (handlers) => handler(handlers, COMMANDS.unpinItem)(alphaLongId()) },
        {
          name: 'Unpin Task',
          unpin: (handlers) => {
            pickStub = stubShowQuickPick((items) => items.find((i) => i.label.includes('long')));
            return handler(handlers, COMMANDS.unpinTask)();
          },
        },
      ];

      const edits: { what: string; edit: (text: string) => string }[] = [
        { what: 'hidden in the saved file', edit: (text) => withTaskHidden(text, 'long') },
        { what: 'removed from the saved file, which lost its task object', edit: (text) => withTaskObjectReplaced(text, 'long') },
      ];

      for (const { name, unpin } of paths) {
        for (const { what, edit } of edits) {
          it(`TB-15: ${name} during a pending reload keeps the stored pin of a task ${what}`, async () => {
            await unpinLongDuringPendingReload(edit, unpin);
            assert.deepEqual(storedPins(harness.memento), [alphaLongId()]);
          });

          it(`TB-15: ${name} during a pending reload of a task ${what} says it can't unpin it, naming the task`, async () => {
            const { info } = await unpinLongDuringPendingReload(edit, unpin);
            assert.equal(info.messages.length, 1, `one information message: ${JSON.stringify(info.messages)}`);
            assert.ok(info.messages[0]?.startsWith(`Can't unpin "long": `), `the message should name the task: ${info.messages[0] ?? ''}`);
          });

          it(`TB-15: ${name} during a pending reload of a task ${what} opens no editor`, async () => {
            const { file } = await unpinLongDuringPendingReload(edit, unpin);
            await assertFileNotOpened(file);
          });
        }
      }
    });

    // Unlike the describe above, nothing is pending when the pick comes: the reload of the saved change has already
    // ended and dropped the picked task from the view. The user still learns why nothing was unpinned.
    describe('a task the reload hid or removed while the Unpin Task picker was open (real services)', function () {
      this.timeout(30000);
      let harness: Harness;

      beforeEach(async () => {
        harness = new Harness();
        await closeAllEditors();
      });

      afterEach(async () => {
        await harness.teardown();
      });

      const alphaLongId = (): string => taskId(keyOf(alpha()), 'long');

      /** True when the view offers task `id` neither as a row nor as a pin to unpin. */
      const dropped = (taskView: TaskView, id: string): boolean =>
        viewItemOf(taskView, id) === undefined && !unpinCandidates(taskView).some((candidate) => candidate.task.entry.id === id);

      /**
       * Real services with alpha `long` pinned in workspace state. Opens Unpin Task; while the picker is open, saves
       * `edit` of alpha's tasks.json and waits until the reload has published a view without `long`, then picks `long`
       * from the rows the picker was opened with. Resolves once the command is done.
       */
      async function pickLongAfterReload(edit: (text: string) => string): Promise<{ file: vscode.Uri; info: InfoMessageStub }> {
        const services = await startRealServices(harness, [alphaLongId()]);
        assert.equal(viewItemOf(services.view, alphaLongId())?.pinSource, 'state', 'alpha long should start pinned from the UI');
        list = new TaskList(services);
        const handlers = createCommandHandlers({ services, list });
        const info = new InfoMessageStub(harness.stubs);
        const file = tasksJsonUri(alpha());
        const edited = edit(await readText(file.fsPath));
        const target: { showQuickPick: (...args: never[]) => unknown } = vscode.window;
        const replaced = target.showQuickPick;
        target.showQuickPick = async (items: unknown): Promise<unknown> => {
          const resolved: unknown = await items;
          const offered = Array.isArray(resolved) ? resolved.filter(isPickItem) : [];
          const picked = offered.find((i) => i.label.includes('long'));
          assert.ok(picked, 'the picker should offer alpha long');
          await harness.files.write(file.fsPath, edited);
          await waitFor(() => dropped(services.view, alphaLongId()), 'the reload should drop alpha long from the view', REAL_TIMEOUT_MS);
          return picked;
        };
        harness.stubs.onRestore(() => {
          target.showQuickPick = replaced;
        });
        await handler(handlers, COMMANDS.unpinTask)();
        return { file, info };
      }

      const edits: { what: string; edit: (text: string) => string; reason: string }[] = [
        { what: 'hid', edit: (text) => withTaskHidden(text, 'long'), reason: 'it is hidden in the task files now' },
        { what: 'removed', edit: (text) => withRenamed(text, 'long'), reason: 'it is no longer in the task files' },
      ];

      for (const { what, edit, reason } of edits) {
        it(`TB-15: Unpin Task keeps the stored pin of a task the reload ${what} while the picker was open`, async () => {
          await pickLongAfterReload(edit);
          assert.deepEqual(storedPins(harness.memento), [alphaLongId()]);
        });

        it(`TB-15: Unpin Task says why it can't unpin a task the reload ${what} while the picker was open`, async () => {
          const { info } = await pickLongAfterReload(edit);
          assert.deepEqual(info.messages, [`Can't unpin "long": ${reason}.`]);
        });
      }
    });
  });
});
