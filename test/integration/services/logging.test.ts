import * as assert from 'node:assert/strict';
import { OUTPUT_CHANNEL_NAME } from '../../../src/constants';
import { taskId } from '../../../src/model';
import { alpha, beta, Harness, keyOf, sleep, waitFor } from './helpers';

describe('services: output channel', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  it('creates a log output channel named Task Bar', async () => {
    const { services } = harness.start();
    await services.ready;
    assert.equal(harness.window.channels.length, 1);
    assert.equal(harness.window.channels[0]?.name, OUTPUT_CHANNEL_NAME);
    assert.deepEqual(harness.window.channels[0]?.options, { log: true });
  });

  it('logs a parse warning with the file name and the 1-based line', async () => {
    harness.core.extraWarnings.set(keyOf(alpha()), [{ message: 'fake problem here', position: { line: 4, character: 2 } }]);
    await harness.startLoaded();
    const lines = await waitFor(() => {
      const found = harness.window.linesWith('warn', 'fake problem here');
      return found.length > 0 ? found : undefined;
    }, 2000, 'the parse warning should be logged');
    assert.ok(lines[0]?.message.includes('tasks.json:5: fake problem here'), `line: ${lines[0]?.message}`);
    assert.ok(lines[0]?.message.includes('alpha'), 'the folder should be part of the file name');
  });

  it('logs a parse warning without a position with the file name only', async () => {
    harness.core.extraWarnings.set(keyOf(beta()), [{ message: 'no position problem' }]);
    await harness.startLoaded();
    const lines = await waitFor(() => {
      const found = harness.window.linesWith('warn', 'no position problem');
      return found.length > 0 ? found : undefined;
    }, 2000, 'the parse warning should be logged');
    const message = lines[0]?.message ?? '';
    assert.ok(message.includes('tasks.json: no position problem'), `line: ${message}`);
    assert.ok(message.includes('beta'), 'the folder should be part of the file name');
  });

  it('logs no warnings for the fixture without injected ones', async () => {
    await harness.startLoaded();
    await sleep(200);
    assert.deepEqual(
      harness.window.lines.filter((l) => l.level === 'warn'),
      [],
    );
  });

  it('logs each warning of the view as it is', async () => {
    harness.core.viewWarnings = ['Invalid filePattern "([" in task "bad pattern" (beta)', 'second view warning'];
    await harness.startLoaded();
    await waitFor(() => harness.window.lines.some((l) => l.message === 'second view warning'), 2000, 'the view warnings should be logged');
    const warns = harness.window.lines.filter((l) => l.level === 'warn').map((l) => l.message);
    assert.ok(warns.includes('Invalid filePattern "([" in task "bad pattern" (beta)'), `warn lines: ${JSON.stringify(warns)}`);
    assert.ok(warns.includes('second view warning'), `warn lines: ${JSON.stringify(warns)}`);
  });

  it('logs a warning of the view once across rebuilds', async () => {
    harness.core.viewWarnings = ['bad filePattern in view'];
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(taskId(keyOf(alpha()), 'test'));
    assert.ok(entry);
    await services.pin(entry);
    await services.unpin(entry);
    assert.equal(harness.window.linesWith('warn', 'bad filePattern in view').length, 1);
  });

  it('logs a warning of the view again after refresh()', async () => {
    harness.core.viewWarnings = ['bad filePattern in view'];
    const { services } = await harness.startLoaded();
    await waitFor(() => harness.window.linesWith('warn', 'bad filePattern in view').length === 1, 2000, 'the view warning should be logged');
    await services.refresh();
    assert.equal(harness.window.linesWith('warn', 'bad filePattern in view').length, 2);
  });

  it('keeps the old view and logs an error when buildView throws', async () => {
    const { services } = await harness.startLoaded();
    const oldView = services.view;
    assert.equal(oldView, harness.core.lastView());
    harness.core.throwOnBuild = true;
    await services.refresh();
    assert.equal(services.view, oldView);
    assert.ok(harness.window.lines.some((l) => l.level === 'error'), 'the failure should be logged as an error');
  });
});
