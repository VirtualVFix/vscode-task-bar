import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import type { TaskBarServices } from '../../../src/contracts';
import type { TaskView } from '../../../src/model';
import { alpha, beta, Harness, LOAD_TIMEOUT_MS, readText, RecordingMemento, sleep, tasksJsonUri, terminateAllTasks, waitFor } from './helpers';

/** The services' drain promise (TB-31). Fails the test when the services don't offer one. */
function drainedOf(services: TaskBarServices): Promise<void> {
  const drained: unknown = 'drained' in services ? services.drained : undefined;
  assert.ok(drained instanceof Promise, 'the services should offer a `drained` promise for deactivate() to return');
  return Promise.resolve(drained).then(() => undefined);
}

describe('services: dispose', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('fires no onDidChangeView after dispose, even when a task file changes', async () => {
    const { services } = harness.start();
    const events: TaskView[] = [];
    services.onDidChangeView((view) => events.push(view));
    await waitFor(() => events.length > 0, LOAD_TIMEOUT_MS, 'the first view should fire before dispose');
    services.dispose();
    const count = events.length;
    const builds = harness.core.viewInputs.length;
    const file = tasksJsonUri(alpha()).fsPath;
    await harness.files.write(file, `${await readText(file)}\n`);
    await sleep(1000);
    assert.equal(events.length, count, 'no event after dispose');
    assert.equal(harness.core.viewInputs.length, builds, 'no rebuild after dispose');
  });

  it('TB-31: drained resolves soon after dispose when no history write is queued', async () => {
    const { services } = await harness.startLoaded();
    services.dispose();
    const outcome = await Promise.race([drainedOf(services).then(() => 'drained' as const), sleep(1000).then(() => 'pending' as const)]);
    assert.equal(outcome, 'drained');
  });

  it('TB-31: a task that starts after dispose leaves the history alone', async function () {
    this.timeout(20000);
    await terminateAllTasks();
    const memento = new RecordingMemento();
    const { services } = await harness.startLoaded(memento);
    services.dispose();
    let ended = false;
    const listener = vscode.tasks.onDidEndTask((event) => {
      if (event.execution.task.name === 'deploy' && event.execution.task.source === 'taskBarTestSource') {
        ended = true;
      }
    });
    try {
      await vscode.tasks.executeTask(new vscode.Task({ type: 'process' }, beta(), 'deploy', 'taskBarTestSource', new vscode.ProcessExecution('node', ['-e', '']), []));
      await waitFor(() => ended, 8000, 'beta deploy should start and end');
    } finally {
      listener.dispose();
    }
    await sleep(300);
    assert.deepEqual(
      memento.writes.filter((write) => write.key === STATE_KEYS.history),
      [],
      'no history write after dispose',
    );
  });

  it('does not throw when disposed twice', async () => {
    const { services } = await harness.startLoaded();
    services.dispose();
    assert.doesNotThrow(() => services.dispose());
  });

  it('disposes its output channel', async () => {
    const { services } = await harness.startLoaded();
    services.dispose();
    const channel = harness.window.channels[0]?.channel;
    assert.ok(channel, 'a channel should have been created');
    assert.equal(channel.disposed, true);
  });
});
