import * as assert from 'node:assert/strict';
import { STATE_KEYS } from '../../../src/constants';
import { taskId } from '../../../src/model';
import { alpha, Harness, keyOf, readText, sleep, tasksJsonUri } from './helpers';

const testId = () => taskId(keyOf(alpha()), 'test');
const buildId = () => taskId(keyOf(alpha()), 'build');

describe('services: pins', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  const storedPins = () => harness.memento.get<string[]>(STATE_KEYS.pins);

  it('stores a pinned id in workspaceState', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.deepEqual(storedPins(), [testId()]);
  });

  it('resolves pin() after a view with the new pin', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.ok(harness.core.lastInput()?.statePins.has(testId()), 'the latest input should have the pin');
    assert.equal(services.view, harness.core.lastView());
  });

  it('stores a pin once when pinned twice', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    await services.pin(entry);
    assert.deepEqual(storedPins(), [testId()]);
  });

  it('keeps a pin in a new services instance on the same memento', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    services.dispose();
    const { input } = await harness.startLoaded();
    assert.ok(input.statePins.has(testId()));
  });

  it('removes the pin on unpin() and resolves after a view without it', async () => {
    await harness.memento.update(STATE_KEYS.pins, [testId()]);
    const { services, input } = await harness.startLoaded();
    assert.ok(input.statePins.has(testId()), 'the stored pin should be loaded');
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.unpin(entry);
    assert.deepEqual(storedPins() ?? [], []);
    assert.equal(harness.core.lastInput()?.statePins.has(testId()), false);
  });

  it('keeps an unpin in a new services instance on the same memento', async () => {
    await harness.memento.update(STATE_KEYS.pins, [testId()]);
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.unpin(entry);
    services.dispose();
    const { input } = await harness.startLoaded();
    assert.equal(input.statePins.has(testId()), false);
  });

  it('keeps stored pins of unknown ids when pinning another task', async () => {
    await harness.memento.update(STATE_KEYS.pins, ['gone|task']);
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.deepEqual([...(storedPins() ?? [])].sort(), ['gone|task', testId()].sort());
  });

  it('leaves the pin comment in the file on unpin()', async () => {
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(buildId());
    assert.ok(entry?.pinComment, 'alpha build has a pin comment in the fixture');
    const file = tasksJsonUri(alpha()).fsPath;
    const before = await readText(file);
    await services.unpin(entry);
    await sleep(300);
    assert.equal(await readText(file), before);
  });
});

describe('services: stored state', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  function assertPlainHistory(history: unknown): void {
    assert.ok(typeof history === 'object' && history !== null && !Array.isArray(history), 'history should be a plain object');
    for (const [id, stamp] of Object.entries(history)) {
      assert.ok(typeof stamp === 'number' && Number.isFinite(stamp), `history of ${id} should be a finite number, got ${String(stamp)}`);
    }
  }

  it('reads a null history as a plain object', async () => {
    await harness.memento.update(STATE_KEYS.history, null);
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('reads a string history as a plain object', async () => {
    await harness.memento.update(STATE_KEYS.history, 'not a record');
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('reads an array history as a plain object', async () => {
    await harness.memento.update(STATE_KEYS.history, [1, 2, 3]);
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('keeps only finite numbers in the history', async () => {
    await harness.memento.update(STATE_KEYS.history, { [testId()]: 'yesterday', [buildId()]: null, other: { at: 1 } });
    const { input } = await harness.startLoaded();
    assertPlainHistory(input.history);
  });

  it('passes a valid history as it is', async () => {
    const history = { [testId()]: 1700000000000, [buildId()]: 1700000001000 };
    await harness.memento.update(STATE_KEYS.history, history);
    const { input } = await harness.startLoaded();
    assert.deepEqual({ ...input.history }, history);
  });

  it('reads pins that are not an array as no pins', async () => {
    await harness.memento.update(STATE_KEYS.pins, { [testId()]: true });
    const { input } = await harness.startLoaded();
    assert.deepEqual([...input.statePins], []);
  });

  it('reads a string as no pins', async () => {
    await harness.memento.update(STATE_KEYS.pins, testId());
    const { input } = await harness.startLoaded();
    assert.deepEqual([...input.statePins], []);
  });

  it('keeps only the string ids of stored pins', async () => {
    await harness.memento.update(STATE_KEYS.pins, [testId(), 7, null, { id: buildId() }, buildId()]);
    const { input } = await harness.startLoaded();
    assert.deepEqual([...input.statePins].sort(), [buildId(), testId()].sort());
  });

  it('pins a task when the stored pins were garbage', async () => {
    await harness.memento.update(STATE_KEYS.pins, 'garbage');
    const { services } = await harness.startLoaded();
    const entry = harness.core.entry(testId());
    assert.ok(entry);
    await services.pin(entry);
    assert.deepEqual(harness.memento.get<unknown>(STATE_KEYS.pins), [testId()]);
  });
});
