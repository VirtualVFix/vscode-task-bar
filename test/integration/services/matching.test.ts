import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { parseTaskFile } from '../../../src/core/parse';
import { taskId, WORKSPACE_FOLDER_KEY, type TaskEntry } from '../../../src/model';
import { alpha, beta, CHANGE_TIMEOUT_MS, fakeTask, Harness, keyOf, readText, sleep, tasksJsonUri, waitFor } from './helpers';

describe('services: running and matching tasks', () => {
  let harness: Harness;
  let executed: vscode.Task[];
  let fetches: number;

  /** Makes fetchTasks return `tasks` and counts the calls. */
  function stubFetch(tasks: () => readonly vscode.Task[] | Thenable<vscode.Task[]>): void {
    harness.stubs.replace(vscode.tasks, 'fetchTasks', (_filter?: vscode.TaskFilter) => {
      fetches++;
      return Promise.resolve(tasks()).then((list) => [...list]);
    });
  }

  /** Makes executeTask record the task instead of running it. */
  function stubExecute(): void {
    harness.stubs.replace(vscode.tasks, 'executeTask', (task: vscode.Task) => {
      executed.push(task);
      const execution: vscode.TaskExecution = { task, terminate() {} };
      return Promise.resolve(execution);
    });
  }

  /**
   * Replaces `window.showQuickPick`, which the runner uses to ask which of several tasks to run. Records the items of
   * each call and returns what `choose` picks (undefined is Escape). The harness puts the original back.
   */
  function stubPicker(choose: (items: readonly vscode.QuickPickItem[]) => vscode.QuickPickItem | undefined): { shown: vscode.QuickPickItem[][] } {
    const shown: vscode.QuickPickItem[][] = [];
    const target: { showQuickPick: (...args: never[]) => unknown } = vscode.window;
    harness.stubs.replace(target, 'showQuickPick', async (items: unknown): Promise<unknown> => {
      const resolved: unknown = await items;
      const list = (Array.isArray(resolved) ? resolved : []).flatMap((item: unknown): vscode.QuickPickItem[] =>
        typeof item === 'object' && item !== null && typeof (item as { label?: unknown }).label === 'string' ? [item as vscode.QuickPickItem] : [],
      );
      shown.push(list);
      return choose(list);
    });
    return { shown };
  }

  /** Everything a picker row shows. */
  function itemText(item: vscode.QuickPickItem): string {
    return [item.label, item.description ?? '', item.detail ?? ''].join(' ');
  }

  /** A provider task of alpha whose source and definition type differ, so a picker row can show both. */
  function providerTask(name: string, source: string, type: string): vscode.Task {
    return new vscode.Task({ type }, alpha(), name, source, new vscode.ShellExecution(`echo ${source}`), []);
  }

  async function loadedEntry(id: string): Promise<{ run: (entry: TaskEntry) => Promise<void>; entry: TaskEntry }> {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(id);
    assert.ok(entry, `the view input should have ${id}`);
    return { run: (e) => services.run(e), entry };
  }

  /**
   * Adds the task objects `added` at the start of alpha's tasks array and starts the services on the real parser, so
   * the entry carries the definition the file gives it. Returns the loaded entry `label` of alpha.
   */
  async function loadedRealEntryWith(added: readonly string[], label: string): Promise<{ run: (entry: TaskEntry) => Promise<void>; entry: TaskEntry }> {
    const file = tasksJsonUri(alpha()).fsPath;
    const text = await readText(file);
    const marker = '"tasks": [';
    const at = text.indexOf(marker);
    assert.ok(at >= 0, 'alpha tasks.json should have a "tasks": [ array');
    const insertAt = at + marker.length;
    await harness.files.write(file, `${text.slice(0, insertAt)}\n    ${added.join(',\n    ')},${text.slice(insertAt)}`);
    const id = taskId(keyOf(alpha()), label);
    const before = harness.core.viewInputs.length;
    const { services } = harness.start(harness.memento, { parseTaskFile, buildView: harness.core.buildView });
    await services.ready;
    const input = await waitFor(
      () => harness.core.viewInputs.slice(before).find((i) => i.entries.some((e) => e.id === id)),
      CHANGE_TIMEOUT_MS,
      `the services should load ${id}`,
    );
    const entry = input.entries.find((e) => e.id === id);
    assert.ok(entry?.definition, `${id} should carry its definition`);
    return { run: (e) => services.run(e), entry };
  }

  beforeEach(() => {
    harness = new Harness();
    executed = [];
    fetches = 0;
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const buildId = () => taskId(keyOf(alpha()), 'build');

  it('runs the VS Code task with the same label in the same folder', async () => {
    const own = fakeTask('build', 'Workspace', alpha());
    stubFetch(() => [fakeTask('test', 'Workspace', alpha()), own]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [own]);
  });

  it('falls back to a task from another source when no Workspace task matches', async () => {
    const npm = fakeTask('build', 'npm', alpha());
    stubFetch(() => [npm]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [npm]);
  });

  it('prefers the Workspace source over another source', async () => {
    const npm = fakeTask('build', 'npm', alpha());
    const own = fakeTask('build', 'Workspace', alpha());
    stubFetch(() => [npm, own]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, [own]);
  });

  it('TB-04 asks which task to run when several fallback candidates match', async () => {
    const first = providerTask('build', 'Provider One', 'one-kind');
    const second = providerTask('build', 'Provider Two', 'two-kind');
    stubFetch(() => [first, second]);
    stubExecute();
    const picker = stubPicker((items) => items.find((item) => itemText(item).includes('Provider Two')));
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.equal(picker.shown.length, 1, 'the user should be asked once');
    assert.deepEqual(executed, [second]);
  });

  it('TB-04 labels each choice with its source and type', async () => {
    stubFetch(() => [providerTask('build', 'Provider One', 'one-kind'), providerTask('build', 'Provider Two', 'two-kind')]);
    stubExecute();
    const picker = stubPicker(() => undefined);
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    const texts = (picker.shown[0] ?? []).map(itemText);
    assert.equal(texts.length, 2, `choices: ${texts.join(' / ')}`);
    assert.ok(texts.some((text) => text.includes('Provider One') && text.includes('one-kind')), `choices: ${texts.join(' / ')}`);
    assert.ok(texts.some((text) => text.includes('Provider Two') && text.includes('two-kind')), `choices: ${texts.join(' / ')}`);
  });

  it('TB-04 shows the command each choice runs, so same-source tasks can be told apart', async () => {
    stubFetch(() => [providerTask('build', 'Provider One', 'one-kind'), providerTask('build', 'Provider Two', 'two-kind')]);
    stubExecute();
    const picker = stubPicker(() => undefined);
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    const details = (picker.shown[0] ?? []).map((item) => item.detail ?? '');
    assert.deepEqual(details, ['echo Provider One', 'echo Provider Two']);
  });

  // VS Code reports a task that runs with no arguments as `args: []`. Such a task does not run the arguments the
  // entry asks for: when another same-name task's arguments conflict too, neither is the entry's task.
  describe('TB-04 same-command tasks whose arguments differ', () => {
    /** Two tasks added to alpha: a process and a shell task, each with explicit arguments. */
    const ADDED = [
      '{ "label": "tb04 node", "type": "process", "command": "node", "args": ["b.js"], "problemMatcher": [] }',
      '{ "label": "tb04 echo", "type": "shell", "command": "echo", "args": ["b"], "problemMatcher": [] }',
    ];

    /** A tasks.json process task of alpha named `name` that runs `node` with `args`. */
    function nodeTask(name: string, args: string[]): vscode.Task {
      return new vscode.Task({ type: 'process' }, alpha(), name, 'Workspace', new vscode.ProcessExecution('node', args), []);
    }

    /** A tasks.json shell task of alpha named `name` that runs `echo` with `args`. */
    function echoTask(name: string, args: string[]): vscode.Task {
      return new vscode.Task({ type: 'shell' }, alpha(), name, 'Workspace', new vscode.ShellExecution('echo', args), []);
    }

    /** The loaded entry `label` of alpha, with the tasks above added to its file and read by the real parser. */
    const loadedRealEntry = (label: string): Promise<{ run: (entry: TaskEntry) => Promise<void>; entry: TaskEntry }> => loadedRealEntryWith(ADDED, label);

    it('TB-04 asks between two process tasks when one runs no arguments and the other conflicting ones', async () => {
      stubFetch(() => [nodeTask('tb04 node', []), nodeTask('tb04 node', ['a.js'])]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 node');
      await run(entry);
      assert.equal(picker.shown.length, 1, `ran without asking: ${executed.map((t) => JSON.stringify(t.definition)).join(', ')}`);
    });

    it('TB-04 offers both process tasks in that choice', async () => {
      stubFetch(() => [nodeTask('tb04 node', []), nodeTask('tb04 node', ['a.js'])]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 node');
      await run(entry);
      assert.deepEqual((picker.shown[0] ?? []).map((item) => item.detail ?? '').sort(), ['node', 'node a.js']);
    });

    it('TB-04 asks the same way when VS Code lists the process tasks in reverse order', async () => {
      stubFetch(() => [nodeTask('tb04 node', ['a.js']), nodeTask('tb04 node', [])]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 node');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed.length }, { asked: 1, ran: 0 });
    });

    it('TB-04 runs nothing when the user cancels that choice', async () => {
      stubFetch(() => [nodeTask('tb04 node', []), nodeTask('tb04 node', ['a.js'])]);
      stubExecute();
      stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 node');
      await run(entry);
      assert.deepEqual(executed, []);
    });

    it('TB-04 runs the process task the user picks in that choice', async () => {
      const other = nodeTask('tb04 node', ['a.js']);
      stubFetch(() => [nodeTask('tb04 node', []), other]);
      stubExecute();
      stubPicker((items) => items.find((item) => item.detail === 'node a.js'));
      const { run, entry } = await loadedRealEntry('tb04 node');
      await run(entry);
      assert.deepEqual(executed, [other]);
    });

    it('TB-04 runs the process task whose arguments match without asking, next to one with no arguments', async () => {
      const match = nodeTask('tb04 node', ['b.js']);
      stubFetch(() => [nodeTask('tb04 node', []), match]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 node');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed }, { asked: 0, ran: [match] });
    });

    it('TB-04 asks between two shell tasks when one runs no arguments and the other conflicting ones', async () => {
      stubFetch(() => [echoTask('tb04 echo', []), echoTask('tb04 echo', ['a'])]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 echo');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed.length }, { asked: 1, ran: 0 });
    });

    it('TB-04 runs the shell task whose arguments match without asking, next to one with no arguments', async () => {
      const match = echoTask('tb04 echo', ['b']);
      stubFetch(() => [echoTask('tb04 echo', []), match]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntry('tb04 echo');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed }, { asked: 0, ran: [match] });
    });
  });

  // A provider may build its task from one command line and keep the arguments in the task's definition: the
  // execution then has no `args`, the definition does. Those are the arguments the task runs with.
  describe('TB-04 provider tasks built from a command line', () => {
    /** A tasks.json entry of the provider's type, naming the provider task by its definition's `args`. */
    const ADDED_PROVIDER = ['{ "label": "tb04 provided", "type": "tb04kind", "args": ["b"], "problemMatcher": [] }'];

    /** A provider task of alpha whose execution is the command line `commandLine` and whose definition is `definition`. */
    function commandLineTask(definition: vscode.TaskDefinition, commandLine: string): vscode.Task {
      return new vscode.Task(definition, alpha(), 'tb04 provided', 'TB04 Provider', new vscode.ShellExecution(commandLine), []);
    }

    it('TB-04 runs the provider task whose definition args match the entry without asking', async () => {
      const match = commandLineTask({ type: 'tb04kind', args: ['b'] }, 'tb04 b');
      stubFetch(() => [commandLineTask({ type: 'tb04kind', args: ['a'] }, 'tb04 a'), match]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntryWith(ADDED_PROVIDER, 'tb04 provided');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed }, { asked: 0, ran: [match] });
    });

    it('TB-04 runs the provider task whose definition args match the entry, next to the same in reverse order', async () => {
      const match = commandLineTask({ type: 'tb04kind', args: ['b'] }, 'tb04 b');
      stubFetch(() => [match, commandLineTask({ type: 'tb04kind', args: ['a'] }, 'tb04 a')]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntryWith(ADDED_PROVIDER, 'tb04 provided');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed }, { asked: 0, ran: [match] });
    });

    it('TB-04 still counts a command-line task whose definition has no args key as running no arguments', async () => {
      const match = commandLineTask({ type: 'tb04kind', args: ['b'] }, 'tb04 b');
      stubFetch(() => [commandLineTask({ type: 'tb04kind' }, 'tb04'), match]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntryWith(ADDED_PROVIDER, 'tb04 provided');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed }, { asked: 0, ran: [match] });
    });

    it('TB-04 asks when no provider task has the args the entry names in its definition', async () => {
      stubFetch(() => [commandLineTask({ type: 'tb04kind', args: ['a'] }, 'tb04 a'), commandLineTask({ type: 'tb04kind', args: ['c'] }, 'tb04 c')]);
      stubExecute();
      const picker = stubPicker(() => undefined);
      const { run, entry } = await loadedRealEntryWith(ADDED_PROVIDER, 'tb04 provided');
      await run(entry);
      assert.deepEqual({ asked: picker.shown.length, ran: executed.length }, { asked: 1, ran: 0 });
    });
  });

  it('TB-04 runs nothing when the user cancels the task choice', async () => {
    stubFetch(() => [fakeTask('build', 'npm', alpha()), fakeTask('build', 'gulp', alpha())]);
    stubExecute();
    stubPicker(() => undefined);
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, []);
  });

  it('TB-04 runs the fallback candidate with the entry type without asking', async () => {
    // alpha build is a `shell` task in tasks.json.
    const npm = fakeTask('build', 'npm', alpha());
    const shell = providerTask('build', 'Provider Shell', 'shell');
    stubFetch(() => [npm, shell]);
    stubExecute();
    const picker = stubPicker(() => undefined);
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.equal(picker.shown.length, 0, 'the user should not be asked');
    assert.deepEqual(executed, [shell]);
  });

  it('TB-04 runs the same task when the providers list their tasks in reverse order', async () => {
    const npm = fakeTask('build', 'npm', alpha());
    const shell = providerTask('build', 'Provider Shell', 'shell');
    let order = [npm, shell];
    stubFetch(() => order);
    stubExecute();
    stubPicker(() => undefined);
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry);
    await services.run(entry);
    order = [shell, npm];
    await services.refresh();
    const again = harness.core.entry(buildId());
    assert.ok(again);
    await services.run(again);
    assert.deepEqual(executed, [shell, shell]);
  });

  it('ignores a task with the same label in another folder', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', beta())]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, []);
    assert.equal(harness.window.warningMessages.length, 1, 'the user should be told the task was not found');
  });

  it('ignores a global task with the same label', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', vscode.TaskScope.Global)]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(executed, []);
  });

  it('runs a workspace-scoped task for an entry of the Workspace group', async () => {
    const hello = fakeTask('workspace hello', 'Workspace', vscode.TaskScope.Workspace);
    stubFetch(() => [fakeTask('workspace hello', 'Workspace', alpha()), hello]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
    await run(entry);
    assert.deepEqual(executed, [hello]);
  });

  /**
   * Waits until VS Code itself lists alpha build from tasks.json. A test before this one may have restored the file,
   * and VS Code reads it again on its own schedule; a run before that finds no task to start.
   */
  async function waitForFixtureBuild(): Promise<void> {
    const deadline = Date.now() + CHANGE_TIMEOUT_MS;
    for (;;) {
      const tasks = await vscode.tasks.fetchTasks();
      if (tasks.some((t) => t.name === 'build' && t.source === 'Workspace' && typeof t.scope === 'object' && t.scope.uri.toString() === keyOf(alpha()))) {
        return;
      }
      assert.ok(Date.now() < deadline, 'VS Code should list the fixture task alpha build');
      await sleep(100);
    }
  }

  it('runs the real fixture task through fetchTasks', async () => {
    stubExecute();
    await waitForFixtureBuild();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.equal(executed.length, 1);
    assert.equal(executed[0]?.name, 'build');
    const scope = executed[0]?.scope;
    assert.ok(typeof scope === 'object' && scope.uri.toString() === keyOf(alpha()), 'the task should be alpha build');
  });

  it('fetches tasks once for two runs', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha()), fakeTask('test', 'Workspace', alpha())]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    await run(entry);
    assert.equal(fetches, 1);
  });

  it('fetches again after refresh()', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    stubExecute();
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry);
    await services.run(entry);
    await services.refresh();
    const fresh = harness.core.entry(buildId());
    assert.ok(fresh);
    await services.run(fresh);
    assert.equal(fetches, 2);
  });

  it('fetches again after the folder task file changes', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    stubExecute();
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry);
    await services.run(entry);
    const file = tasksJsonUri(alpha()).fsPath;
    const parses = harness.core.parseCalls.length;
    await harness.files.write(file, `${await readText(file)}\n`);
    await waitFor(
      () => harness.core.parseCalls.slice(parses).some((c) => c.source.folderKey === keyOf(alpha())),
      CHANGE_TIMEOUT_MS,
      'alpha should be re-read after the change',
    );
    await services.run(entry);
    assert.equal(fetches, 2);
  });

  it('fetches once more before giving up on an unmatched task', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(keyOf(alpha()), 'phantom task'));
    await run(entry);
    assert.equal(fetches, 2);
    assert.deepEqual(executed, []);
  });

  it('shows a warning message naming an unmatched task', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(keyOf(alpha()), 'phantom task'));
    await run(entry);
    assert.equal(harness.window.warningMessages.length, 1);
    assert.ok(harness.window.warningMessages[0]?.includes('phantom task'), `message: ${harness.window.warningMessages[0]}`);
  });

  it('logs the warning it shows for an unmatched task', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubExecute();
    const { run, entry } = await loadedEntry(taskId(keyOf(alpha()), 'phantom task'));
    await run(entry);
    const shown = harness.window.warningMessages[0];
    assert.ok(shown, 'a warning message should be shown');
    assert.ok(harness.window.linesWith('warn', shown).length >= 1, `the log should have "${shown}"`);
  });

  it('logs entries without a VS Code task after any fetch', async () => {
    harness.core.extraTasks.set(keyOf(alpha()), [{ label: 'phantom task' }]);
    stubExecute();
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.deepEqual(
      executed.map((t) => t.name),
      ['build'],
    );
    assert.equal(harness.window.warningMessages.length, 0, 'build matched, so nothing is shown to the user');
    assert.equal(harness.window.linesWith('warn', 'phantom task').length, 1);
  });

  it('shows a warning message when executeTask fails', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    harness.stubs.replace(vscode.tasks, 'executeTask', (_task: vscode.Task) => Promise.reject(new Error('cannot start')));
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.equal(harness.window.warningMessages.length, 1);
  });

  it('logs an error when executeTask fails', async () => {
    stubFetch(() => [fakeTask('build', 'Workspace', alpha())]);
    harness.stubs.replace(vscode.tasks, 'executeTask', (_task: vscode.Task) => Promise.reject(new Error('cannot start')));
    const { run, entry } = await loadedEntry(buildId());
    await run(entry);
    assert.ok(harness.window.lines.some((l) => l.level === 'error'), 'the failure should be logged as an error');
  });
});
