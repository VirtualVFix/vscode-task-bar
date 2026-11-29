import * as assert from 'node:assert/strict';
import type { TaskView } from '../../../src/model';
import { alpha, Harness, LOAD_TIMEOUT_MS, readText, sleep, tasksJsonUri, waitFor } from './helpers';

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
