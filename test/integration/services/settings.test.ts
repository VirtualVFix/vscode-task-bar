import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { DEFAULT_SETTINGS, WORKSPACE_FOLDER_KEY, type Settings, type ViewInput } from '../../../src/model';
import { alpha, beta, CHANGE_TIMEOUT_MS, Harness, keyOf } from './helpers';

const { Workspace, WorkspaceFolder } = vscode.ConfigurationTarget;

/** Settings without `customOrder`, which depends on the folders. */
function withoutCustomOrder(settings: Settings): Omit<Settings, 'customOrder'> {
  return {
    scope: settings.scope,
    openOnClick: settings.openOnClick,
    showMainItem: settings.showMainItem,
    listSort: settings.listSort,
    pinnedSort: settings.pinnedSort,
    statusBarItems: settings.statusBarItems,
    statusBarLimit: settings.statusBarLimit,
    mainLabel: settings.mainLabel,
    mainColor: settings.mainColor,
    defaultColor: settings.defaultColor,
  };
}

describe('services: settings', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = new Harness();
  });

  afterEach(async () => {
    await harness.teardown();
  });

  /** Sets a setting after the first view and waits for an input that passes `predicate`. */
  async function changeAndWait(
    key: string,
    value: unknown,
    target: vscode.ConfigurationTarget,
    predicate: (input: ViewInput) => boolean,
    message: string,
    folder?: vscode.WorkspaceFolder,
  ): Promise<ViewInput> {
    await harness.startLoaded();
    const before = harness.core.viewInputs.length;
    await harness.settings.set(key, value, target, folder);
    return harness.nextInput(predicate, message, CHANGE_TIMEOUT_MS, before);
  }

  it('reads the defaults when nothing is set', async () => {
    const { input } = await harness.startLoaded();
    assert.deepEqual(withoutCustomOrder(input.settings), withoutCustomOrder(DEFAULT_SETTINGS));
    for (const order of Object.values(input.settings.customOrder)) {
      assert.deepEqual(order, []);
    }
  });

  it('rebuilds with the new value when a taskBar setting changes', async () => {
    await changeAndWait('list.sort', 'alphabetical', Workspace, (i) => i.settings.listSort === 'alphabetical', 'listSort should become alphabetical');
  });

  it('goes back to the default when the setting is removed', async () => {
    await changeAndWait('list.sort', 'alphabetical', Workspace, (i) => i.settings.listSort === 'alphabetical', 'listSort should become alphabetical');
    const before = harness.core.viewInputs.length;
    await harness.settings.restoreAll();
    await harness.nextInput((i) => i.settings.listSort === 'tasksJson', 'listSort should go back to tasksJson', CHANGE_TIMEOUT_MS, before);
  });

  it('reads every taskBar setting', async () => {
    await harness.startLoaded();
    const before = harness.core.viewInputs.length;
    await harness.settings.set('scope', 'current', Workspace);
    await harness.settings.set('list.openOnClick', 'quickPick', Workspace);
    await harness.settings.set('statusBar.showMainItem', false, Workspace);
    await harness.settings.set('pinned.sort', 'recent', Workspace);
    await harness.settings.set('statusBar.items', 'all', Workspace);
    await harness.settings.set('statusBar.limit', 2, Workspace);
    await harness.settings.set('statusBar.label', '$(rocket) Run', Workspace);
    await harness.settings.set('statusBar.color', '#112233', Workspace);
    await harness.settings.set('statusBar.defaultColor', 'terminal.ansiRed', Workspace);
    const input = await harness.nextInput((i) => i.settings.defaultColor === 'terminal.ansiRed', 'the last setting should arrive', CHANGE_TIMEOUT_MS, before);
    assert.deepEqual(withoutCustomOrder(input.settings), {
      scope: 'current',
      openOnClick: 'quickPick',
      showMainItem: false,
      listSort: 'tasksJson',
      pinnedSort: 'recent',
      statusBarItems: 'all',
      statusBarLimit: 2,
      mainLabel: '$(rocket) Run',
      mainColor: '#112233',
      defaultColor: 'terminal.ansiRed',
    });
  });

  it('falls back to the default for a negative limit', async () => {
    await changeAndWait('statusBar.limit', 3, Workspace, (i) => i.settings.statusBarLimit === 3, 'a valid limit should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('statusBar.limit', -3, Workspace);
    await harness.nextInput((i) => i.settings.statusBarLimit === null, 'a negative limit should fall back to null', CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to the default for a fractional limit', async () => {
    await changeAndWait('statusBar.limit', 3, Workspace, (i) => i.settings.statusBarLimit === 3, 'a valid limit should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('statusBar.limit', 2.5, Workspace);
    await harness.nextInput((i) => i.settings.statusBarLimit === null, 'a fractional limit should fall back to null', CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to the default for a value outside the enum', async () => {
    await changeAndWait('scope', 'current', Workspace, (i) => i.settings.scope === 'current', 'a valid scope should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('scope', 'nope', Workspace);
    await harness.nextInput((i) => i.settings.scope === 'all', 'an unknown scope should fall back to all', CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to the default for a value of the wrong type', async () => {
    await changeAndWait('statusBar.label', 'custom', Workspace, (i) => i.settings.mainLabel === 'custom', 'a valid label should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('statusBar.label', 42, Workspace);
    await harness.nextInput((i) => i.settings.mainLabel === DEFAULT_SETTINGS.mainLabel, 'a number label should fall back to the default', CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to statusBar for an openOnClick value outside the enum', async () => {
    await changeAndWait('list.openOnClick', 'quickPick', Workspace, (i) => i.settings.openOnClick === 'quickPick', 'a valid openOnClick should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('list.openOnClick', 'hover', Workspace);
    await harness.nextInput((i) => i.settings.openOnClick === 'statusBar', 'openOnClick hover should fall back to statusBar', CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to statusBar for an openOnClick value of the wrong type', async () => {
    await changeAndWait('list.openOnClick', 'quickPick', Workspace, (i) => i.settings.openOnClick === 'quickPick', 'a valid openOnClick should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('list.openOnClick', 3, Workspace);
    await harness.nextInput((i) => i.settings.openOnClick === 'statusBar', 'a number openOnClick should fall back to statusBar', CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to true for a showMainItem string', async () => {
    await changeAndWait('statusBar.showMainItem', false, Workspace, (i) => !i.settings.showMainItem, 'showMainItem false should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('statusBar.showMainItem', 'false', Workspace);
    await harness.nextInput((i) => i.settings.showMainItem, "showMainItem 'false' should fall back to true", CHANGE_TIMEOUT_MS, before);
  });

  it('falls back to true for a showMainItem number', async () => {
    await changeAndWait('statusBar.showMainItem', false, Workspace, (i) => !i.settings.showMainItem, 'showMainItem false should arrive first');
    const before = harness.core.viewInputs.length;
    await harness.settings.set('statusBar.showMainItem', 0, Workspace);
    await harness.nextInput((i) => i.settings.showMainItem, 'showMainItem 0 should fall back to true', CHANGE_TIMEOUT_MS, before);
  });

  it('reads customOrder per folder', async () => {
    const input = await changeAndWait(
      'customOrder',
      ['deploy', 'lint'],
      WorkspaceFolder,
      (i) => (i.settings.customOrder[keyOf(beta())] ?? []).length > 0,
      'beta customOrder should arrive',
      beta(),
    );
    assert.deepEqual(input.settings.customOrder[keyOf(beta())], ['deploy', 'lint']);
    assert.deepEqual(input.settings.customOrder[keyOf(alpha())] ?? [], []);
  });

  it('keeps only the string items of customOrder', async () => {
    const input = await changeAndWait(
      'customOrder',
      ['deploy', 5, null, 'lint'],
      WorkspaceFolder,
      (i) => (i.settings.customOrder[keyOf(beta())] ?? []).length > 0,
      'beta customOrder should arrive',
      beta(),
    );
    assert.deepEqual(input.settings.customOrder[keyOf(beta())], ['deploy', 'lint']);
  });

  it('gives the Workspace group the workspace-level customOrder', async () => {
    const input = await changeAndWait(
      'customOrder',
      ['workspace other', 'workspace hello'],
      Workspace,
      (i) => (i.settings.customOrder[WORKSPACE_FOLDER_KEY] ?? []).length > 0,
      'the workspace customOrder should arrive',
    );
    assert.deepEqual(input.settings.customOrder[WORKSPACE_FOLDER_KEY], ['workspace other', 'workspace hello']);
  });

  it('rebuilds without re-reading task files on a setting change', async () => {
    await harness.startLoaded();
    const parses = harness.core.parseCalls.length;
    const before = harness.core.viewInputs.length;
    // A folder-level setting, so the .code-workspace file (a task file) isn't written.
    await harness.settings.set('customOrder', ['test'], WorkspaceFolder, alpha());
    await harness.nextInput((i) => (i.settings.customOrder[keyOf(alpha())] ?? []).length > 0, 'alpha customOrder should arrive', CHANGE_TIMEOUT_MS, before);
    assert.equal(harness.core.parseCalls.length, parses);
  });
});
