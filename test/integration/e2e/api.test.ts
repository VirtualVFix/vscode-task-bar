import * as assert from 'node:assert/strict';
import { STATE_KEYS } from '../../../src/constants';
import { activeApi } from './helpers';

describe('e2e: test hooks', () => {
  it('exposes the test hooks under @vscode/test-cli', async () => {
    // activeApi fails the test when `activate` returns no test hooks.
    const api = await activeApi();
    assert.ok(api.test.ui.statusBar, 'the hooks should carry the real UI');
    // The memento is the real workspaceState: reading a key must not throw and gives a stored value or undefined.
    const pins: unknown = api.test.workspaceState.get(STATE_KEYS.pins);
    assert.ok(pins === undefined || Array.isArray(pins), 'stored pins should be absent or a list');
  });
});
