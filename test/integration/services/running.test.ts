import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import { taskId } from '../../../src/model';
import { alpha, Harness, keyOf, terminateAllTasks, waitFor } from './helpers';

// The fixture's `long` task runs `node -e "setTimeout(() => {}, 4000)"`: four seconds.
const RUN_TIMEOUT_MS = 8000;

describe('services: running state and history', function () {
  this.timeout(30000);
  let harness: Harness;

  beforeEach(async () => {
    await terminateAllTasks();
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const longId = () => taskId(keyOf(alpha()), 'long');

  it('marks alpha long as running while it runs', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(longId());
    assert.ok(entry, 'the fake parser should give alpha a long entry');
    const before = harness.core.viewInputs.length;
    await services.run(entry);
    await harness.nextInput((input) => input.running.has(longId()), 'a view input should show long as running', RUN_TIMEOUT_MS, before);
  });

  it('clears the running state when alpha long ends', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(longId());
    assert.ok(entry, 'the fake parser should give alpha a long entry');
    const before = harness.core.viewInputs.length;
    await services.run(entry);
    await harness.nextInput((input) => input.running.has(longId()), 'long should start', RUN_TIMEOUT_MS, before);
    const started = harness.core.viewInputs.length;
    await harness.nextInput((input) => !input.running.has(longId()), 'long should stop running after four seconds', 12000, started);
  });

  it('writes the start time of a task to the history', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(longId());
    assert.ok(entry, 'the fake parser should give alpha a long entry');
    const startedAt = Date.now();
    await services.run(entry);
    const stamp = await waitFor(
      () => harness.memento.get<Record<string, number>>(STATE_KEYS.history)?.[longId()],
      RUN_TIMEOUT_MS,
      'the history should get a start time for long',
    );
    assert.equal(typeof stamp, 'number');
    assert.ok(stamp >= startedAt - 1000 && stamp <= Date.now() + 1000, `start time ${stamp} should be close to now`);
  });

  it('passes the history to the next view', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(longId());
    assert.ok(entry, 'the fake parser should give alpha a long entry');
    const before = harness.core.viewInputs.length;
    await services.run(entry);
    await harness.nextInput((input) => typeof input.history[longId()] === 'number', 'a view input should carry the new history', RUN_TIMEOUT_MS, before);
  });

  it('drops history ids that no longer exist when it writes', async () => {
    await harness.memento.update(STATE_KEYS.history, { 'gone|task': 1 });
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(longId());
    assert.ok(entry, 'the fake parser should give alpha a long entry');
    await services.run(entry);
    await waitFor(() => harness.memento.get<Record<string, number>>(STATE_KEYS.history)?.[longId()], RUN_TIMEOUT_MS, 'the history should be written');
    const history = harness.memento.get<Record<string, number>>(STATE_KEYS.history) ?? {};
    assert.ok(!('gone|task' in history), 'an id with no entry should be pruned');
  });

  it('counts a task that was already running when the services start', async () => {
    const tasks = await vscode.tasks.fetchTasks();
    const long = tasks.find((t) => t.name === 'long' && typeof t.scope === 'object' && t.scope.uri.toString() === keyOf(alpha()));
    assert.ok(long, 'VS Code should know the fixture long task');
    await vscode.tasks.executeTask(long);
    await waitFor(() => vscode.tasks.taskExecutions.some((e) => e.task.name === 'long'), RUN_TIMEOUT_MS, 'long should start');
    await harness.startLoaded();
    await harness.nextInput((input) => input.running.has(longId()), 'the first views should see long running', 3000);
    const seen = harness.core.viewInputs.length;
    await harness.nextInput((input) => !input.running.has(longId()), 'long should stop running when it ends', 12000, seen);
  });

  it('counts a running task from another source with the same name and folder', async () => {
    await harness.startLoaded();
    const before = harness.core.viewInputs.length;
    const custom = new vscode.Task(
      { type: 'process' },
      alpha(),
      'long',
      'taskBarTestSource',
      new vscode.ProcessExecution('node', ['-e', 'setTimeout(() => {}, 3000)']),
      [],
    );
    await vscode.tasks.executeTask(custom);
    await harness.nextInput((input) => input.running.has(longId()), 'long from another source should count as running', RUN_TIMEOUT_MS, before);
  });
});
