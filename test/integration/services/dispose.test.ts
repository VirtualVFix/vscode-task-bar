import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { STATE_KEYS } from '../../../src/constants';
import type { TaskBarServices } from '../../../src/contracts';
import { stopServices } from '../../../src/integration';
import type { TaskView } from '../../../src/model';
import { FakeServices } from '../ui/fakeServices';
import { alpha, beta, FakeLogChannel, Harness, LOAD_TIMEOUT_MS, readText, RecordingMemento, sleep, tasksJsonUri, terminateAllTasks, waitFor } from './helpers';

/** The services' drain promise (TB-31). Fails the test when the services don't offer one. */
function drainedOf(services: TaskBarServices): Promise<void> {
  const { drained } = services;
  assert.ok(drained instanceof Promise, 'the services should offer a `drained` promise for deactivate() to return');
  return drained;
}

/** Fake services whose `drained` stays pending until `finishDraining()`, and that count their `dispose()` calls. */
class DrainingServices extends FakeServices {
  override readonly drained: Promise<void>;
  disposeCalls = 0;
  private finish: () => void = () => undefined;

  constructor() {
    super();
    this.drained = new Promise<void>((resolve) => {
      this.finish = resolve;
    });
  }

  /** Resolves `drained`, as the real services do once the history writes are saved. */
  finishDraining(): void {
    this.finish();
  }

  override dispose(): void {
    this.disposeCalls += 1;
    super.dispose();
  }
}

/** How `promise` ends within `ms`: 'resolved', 'rejected', or 'pending' when it hasn't settled by then. */
function outcomeWithin(promise: Promise<unknown>, ms: number): Promise<'resolved' | 'rejected' | 'pending'> {
  return Promise.race([
    promise.then(
      () => 'resolved' as const,
      () => 'rejected' as const,
    ),
    sleep(ms).then(() => 'pending' as const),
  ]);
}

/** Collects the reasons of unhandled rejections until the harness restores its stubs. */
function recordUnhandledRejections(harness: Harness): unknown[] {
  const reasons: unknown[] = [];
  const listener = (reason: unknown): void => {
    reasons.push(reason);
  };
  process.on('unhandledRejection', listener);
  harness.stubs.onRestore(() => process.off('unhandledRejection', listener));
  return reasons;
}

/** A log channel whose `dispose` throws `failure` after recording that it was called. */
class ThrowingDisposeChannel extends FakeLogChannel {
  constructor(
    name: string,
    private readonly failure: Error,
  ) {
    super(name);
  }

  override dispose(): void {
    super.dispose();
    throw this.failure;
  }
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

  describe('TB-31: a log channel that throws while the services shut down', () => {
    /** Makes every output channel the services create throw `error` from `dispose`. */
    function stubThrowingDisposeChannel(error: Error): void {
      harness.stubs.replace(vscode.window, 'createOutputChannel', (name: string, _options?: string | { log: true }) => new ThrowingDisposeChannel(name, error));
    }

    it('TB-31: drained still resolves when disposing the log channel throws', async () => {
      stubThrowingDisposeChannel(new Error('channel dispose failed'));
      const { services } = await harness.startLoaded();
      services.dispose();
      assert.equal(await outcomeWithin(drainedOf(services), 1000), 'resolved', 'drained should resolve even though the channel threw');
    });

    it('TB-31: dispose does not throw when disposing the log channel throws', async () => {
      stubThrowingDisposeChannel(new Error('channel dispose failed'));
      const { services } = await harness.startLoaded();
      assert.doesNotThrow(() => services.dispose());
    });

    it('TB-31: a log channel whose dispose throws leaves no unhandled rejection', async () => {
      const error = new Error('channel dispose failed');
      const unhandled = recordUnhandledRejections(harness);
      stubThrowingDisposeChannel(error);
      const { services } = await harness.startLoaded();
      services.dispose();
      await Promise.race([drainedOf(services), sleep(1000)]);
      // Node reports an unhandled rejection after the microtasks of the turn it happened in.
      await sleep(100);
      assert.ok(!unhandled.includes(error), 'the channel failure should not end in an unhandled rejection');
    });
  });
});

describe('TB-31: stopServices', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('TB-31: disposes the services', () => {
    const services = new DrainingServices();
    void stopServices(services);
    services.finishDraining();
    assert.equal(services.disposeCalls, 1);
  });

  it('TB-31: its promise stays pending while the services are still draining', async () => {
    const services = new DrainingServices();
    const stopped = stopServices(services);
    try {
      assert.equal(await outcomeWithin(stopped, 200), 'pending', 'stopServices should wait for drained');
    } finally {
      services.finishDraining();
    }
  });

  it('TB-31: its promise resolves once the services have drained', async () => {
    const services = new DrainingServices();
    const stopped = stopServices(services);
    services.finishDraining();
    assert.equal(await outcomeWithin(stopped, 1000), 'resolved', 'stopServices should resolve with drained');
  });

  it('TB-31: stops real services: no view event after it, even when a task file changes', async () => {
    const { services } = harness.start();
    const events: TaskView[] = [];
    services.onDidChangeView((view) => events.push(view));
    await waitFor(() => events.length > 0, LOAD_TIMEOUT_MS, 'the first view should fire before stopServices');
    const stopped = stopServices(services);
    const count = events.length;
    const file = tasksJsonUri(alpha()).fsPath;
    await harness.files.write(file, `${await readText(file)}\n`);
    await sleep(1000);
    assert.equal(events.length, count, 'no event after stopServices');
    assert.equal(await outcomeWithin(stopped, 1000), 'resolved', 'stopServices should resolve once nothing is left to save');
  });

  it('TB-31: closes the output channel of real services', async () => {
    const { services } = await harness.startLoaded();
    await outcomeWithin(stopServices(services), 1000);
    const channel = harness.window.channels[0]?.channel;
    assert.ok(channel, 'a channel should have been created');
    assert.equal(channel.disposed, true);
  });
});
