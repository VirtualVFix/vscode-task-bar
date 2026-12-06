import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, EXTENSION_ID } from '../../../src/constants';

async function activated(): Promise<unknown> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} should be installed`);
  return extension.activate();
}

describe('ui extension', () => {
  it('returns the services from activate', async () => {
    const api = await activated();
    assert.ok(typeof api === 'object' && api !== null && 'services' in api, 'activate should return { services }');
    const services: unknown = api.services;
    assert.ok(typeof services === 'object' && services !== null, 'services should be an object');
    assert.ok('view' in services && 'onDidChangeView' in services && 'findEntry' in services);
  });

  it('registers every command id, taskBar.revealPinComment included', async () => {
    await activated();
    const registered = new Set(await vscode.commands.getCommands(true));
    const missing = Object.values(COMMANDS).filter((id) => !registered.has(id));
    assert.deepEqual(missing, []);
  });
});
