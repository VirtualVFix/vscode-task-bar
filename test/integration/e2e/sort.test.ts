// Every sort value for both parts of a group. alpha's tasks.json order is: build (pinned by comment), test,
// Run whole test suite (pinned as "all tests"), long, secret (hidden), misplaced pin.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, STATE_KEYS } from '../../../src/constants';
import type { SortMode, TaskGroup, TaskView } from '../../../src/model';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { folderNamed, keyOf, uiButtonIds, useE2e, viewButtonIds, waitForView, type E2eContext } from './helpers';

const alphaKey = () => keyOf(folderNamed('alpha'));
const alphaId = (label: string) => taskId(alphaKey(), label);
const wsHelloId = taskId(WORKSPACE_FOLDER_KEY, 'workspace hello');

/** How one sort value is set up and what it must give. */
interface SortCase {
  readonly mode: SortMode;
  /** Labels in the run history, most recent first. */
  readonly history?: readonly string[];
  /** `taskBar.customOrder` on alpha's folder. */
  readonly customOrder?: readonly string[];
  /** Labels of the part in the expected order. */
  readonly expected: readonly string[];
}

/** Unpinned part: test, long, misplaced pin. */
const LIST_CASES: readonly SortCase[] = [
  { mode: 'tasksJson', expected: ['test', 'long', 'misplaced pin'] },
  { mode: 'alphabetical', expected: ['long', 'misplaced pin', 'test'] },
  { mode: 'recent', history: ['misplaced pin', 'test'], expected: ['misplaced pin', 'test', 'long'] },
  { mode: 'custom', customOrder: ['misplaced pin', 'long'], expected: ['misplaced pin', 'long', 'test'] },
];

/** Pinned part, with long pinned from the UI too: build, all tests, long. Alphabetical goes by the shown name. */
const PINNED_CASES: readonly SortCase[] = [
  { mode: 'tasksJson', expected: ['build', 'Run whole test suite', 'long'] },
  { mode: 'alphabetical', expected: ['Run whole test suite', 'build', 'long'] },
  { mode: 'recent', history: ['long', 'build'], expected: ['long', 'build', 'Run whole test suite'] },
  { mode: 'custom', customOrder: ['long', 'Run whole test suite'], expected: ['long', 'Run whole test suite', 'build'] },
];

/** Writes the run history for `labels`, the first one the most recent, and refreshes. */
async function writeHistory({ extension }: E2eContext, labels: readonly string[]): Promise<void> {
  const now = Date.now();
  const history: Record<string, number> = {};
  labels.forEach((label, i) => {
    history[alphaId(label)] = now - 1000 * (i + 1);
  });
  await extension.memento.update(STATE_KEYS.history, history);
  await extension.services.refresh();
}

/** Applies the history and custom order of a case, then sets `key` to its mode and waits for the view. */
async function applyCase(context: E2eContext, key: 'list.sort' | 'pinned.sort', sortCase: SortCase): Promise<TaskView> {
  const { extension, settings } = context;
  if (sortCase.history) {
    await writeHistory(context, sortCase.history);
  }
  const customOrder = sortCase.customOrder;
  if (customOrder) {
    await settings.set('customOrder', customOrder, vscode.ConfigurationTarget.WorkspaceFolder, folderNamed('alpha'));
  }
  await settings.set(key, sortCase.mode, vscode.ConfigurationTarget.Workspace);
  return waitForView(
    extension.services,
    (v) =>
      (key === 'list.sort' ? v.settings.listSort : v.settings.pinnedSort) === sortCase.mode &&
      (!customOrder || (v.settings.customOrder[alphaKey()] ?? []).join('|') === customOrder.join('|')),
    `${key} should become ${sortCase.mode}`,
  );
}

/** alpha's group of the view. */
function alphaGroup(view: TaskView): TaskGroup {
  const group = view.groups.find((g) => g.folder.key === alphaKey());
  assert.ok(group, 'the view should have an alpha group');
  return group;
}

describe('e2e: sorting', () => {
  const e2e = useE2e();

  describe('taskBar.list.sort', () => {
    for (const sortCase of LIST_CASES) {
      it(`orders alpha's unpinned rows by ${sortCase.mode}`, async () => {
        const view = await applyCase(e2e(), 'list.sort', sortCase);
        assert.deepEqual(
          alphaGroup(view).unpinned.map((item) => item.entry.label),
          sortCase.expected,
        );
      });
    }
  });

  describe('taskBar.pinned.sort', () => {
    beforeEach(async () => {
      const { services } = e2e().extension;
      await vscode.commands.executeCommand(COMMANDS.pinItem, alphaId('long'));
      await waitForView(services, (v) => alphaGroup(v).pinned.length === 3, 'alpha should have three pinned tasks');
    });

    for (const sortCase of PINNED_CASES) {
      it(`orders alpha's pinned rows by ${sortCase.mode}`, async () => {
        const view = await applyCase(e2e(), 'pinned.sort', sortCase);
        assert.deepEqual(
          alphaGroup(view).pinned.map((item) => item.entry.label),
          sortCase.expected,
        );
      });

      it(`orders the pinned buttons by ${sortCase.mode}`, async () => {
        const { ui } = e2e().extension;
        const view = await applyCase(e2e(), 'pinned.sort', sortCase);
        const expected = [...sortCase.expected.map(alphaId), wsHelloId];
        assert.deepEqual(viewButtonIds(view), expected, 'the view buttons');
        assert.deepEqual(uiButtonIds(ui), expected, 'the status bar buttons');
      });
    }
  });
});
