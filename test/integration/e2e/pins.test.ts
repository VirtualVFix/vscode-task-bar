// A window reload can't happen inside a test. Pins made from the UI live in `workspaceState`, which VS Code keeps
// across reloads, so these tests prove persistence through the stored state only. The reload itself is a hand check.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { COMMANDS, STATE_KEYS } from '../../../src/constants';
import { taskId, WORKSPACE_FOLDER_KEY, type TaskView } from '../../../src/model';
import {
  activeEditorOn,
  cursorOnLine,
  findLine,
  folderNamed,
  keyOf,
  openTaskList,
  readFileText,
  tasksJsonUri,
  taskRows,
  uiButton,
  uiButtonIds,
  useE2e,
  viewButtonIds,
  viewItem,
  waitForView,
} from './helpers';

const alphaId = (label: string) => taskId(keyOf(folderNamed('alpha')), label);
const allTestsId = () => alphaId('Run whole test suite');
const wsHelloId = taskId(WORKSPACE_FOLDER_KEY, 'workspace hello');

/** The stored pins, as the extension wrote them. */
function storedPins(memento: vscode.Memento): unknown {
  return memento.get<unknown>(STATE_KEYS.pins);
}

describe('e2e: pins', () => {
  const e2e = useE2e();

  it("stores a pin made with taskBar.pinItem in workspaceState under the pins key", async () => {
    const { memento } = e2e().extension;
    const id = alphaId('test');
    await vscode.commands.executeCommand(COMMANDS.pinItem, id);
    const pins = storedPins(memento);
    assert.ok(Array.isArray(pins) && pins.includes(id), `${STATE_KEYS.pins} should contain ${id}`);
  });

  it('shows a task pinned with taskBar.pinItem as pinned in the list and as a button', async () => {
    const { services, ui } = e2e().extension;
    const id = alphaId('test');
    await vscode.commands.executeCommand(COMMANDS.pinItem, id);
    const view = await waitForView(services, (v) => viewItem(v, id)?.pinned === true, 'alpha test should be pinned');
    assert.equal(viewItem(view, id)?.pinSource, 'state');
    assert.ok(view.groups[0]?.pinned.some((item) => item.entry.id === id), 'alpha test should be in the pinned part');
    assert.ok(viewButtonIds(view).includes(id), 'the view should have a button for alpha test');
    assert.ok(uiButtonIds(ui).includes(id), 'the status bar should have a button for alpha test');
  });

  it('removes the stored pin, the pinned row and the button with taskBar.unpinItem', async () => {
    const { services, ui, memento } = e2e().extension;
    const id = alphaId('test');
    await vscode.commands.executeCommand(COMMANDS.pinItem, id);
    await waitForView(services, (v) => viewButtonIds(v).includes(id), 'alpha test should get a button');
    await vscode.commands.executeCommand(COMMANDS.unpinItem, id);
    const view = await waitForView(services, (v) => viewItem(v, id)?.pinned === false, 'alpha test should be unpinned');
    const pins = storedPins(memento);
    assert.ok(!Array.isArray(pins) || !pins.includes(id), `${STATE_KEYS.pins} should no longer contain ${id}`);
    assert.ok(!viewButtonIds(view).includes(id), 'the view should drop the button');
    assert.ok(!uiButtonIds(ui).includes(id), 'the status bar should drop the button');
  });

  describe('a pin tag added, then removed, on a task already pinned from the UI (TB-35)', () => {
    const alphaFile = () => tasksJsonUri(folderNamed('alpha'));
    const NOTE = 'neighbor note';
    let original: string | undefined;

    // Runs before the shared hooks' refresh, so the next test reads the fixture file again.
    afterEach(async () => {
      if (original !== undefined) {
        await vscode.workspace.fs.writeFile(alphaFile(), new TextEncoder().encode(original));
        original = undefined;
      }
    });

    /** Saves `text` as alpha's tasks.json, the way an agent's edit lands on disk. */
    async function save(text: string): Promise<void> {
      await vscode.workspace.fs.writeFile(alphaFile(), new TextEncoder().encode(text));
    }

    /** `text` with `tags` as comment lines right above the task object labeled `label`. */
    function withTagsAbove(text: string, label: string, tags: readonly string[]): string {
      const lines = text.split('\n');
      const objectLine = lines.findIndex((line) => line.includes(`"label": "${label}"`)) - 1;
      assert.ok(objectLine >= 0, `alpha tasks.json should have a task labeled ${label}`);
      const indent = /^[ \t]*/.exec(lines[objectLine] ?? '')?.[0] ?? '';
      lines.splice(objectLine, 0, ...tags.map((tag) => `${indent}// ${tag}`));
      return lines.join('\n');
    }

    /**
     * Pins alpha `test` from the UI, gives it a `@tasks.detail` tag, then saves a `@tasks.pin` tag below that one and
     * saves the file again without just the pin tag. Resolves with the view once the comment pin is gone.
     */
    async function addThenRemovePinTag(): Promise<TaskView> {
      const { services } = e2e().extension;
      const id = alphaId('test');
      await vscode.commands.executeCommand(COMMANDS.pinItem, id);
      await waitForView(services, (v) => viewItem(v, id)?.pinSource === 'state', 'alpha test should be pinned from the UI');
      original = await readFileText(alphaFile());
      const withNote = withTagsAbove(original, 'test', [`@tasks.detail=${NOTE}`]);
      await save(withNote);
      await waitForView(services, (v) => viewItem(v, id)?.detail === NOTE, 'alpha test should get the detail tag');
      await save(withTagsAbove(original, 'test', [`@tasks.detail=${NOTE}`, '@tasks.pin']));
      await waitForView(services, (v) => viewItem(v, id)?.pinSource === 'comment', 'the pin tag should pin alpha test by its comment');
      await save(withNote);
      return waitForView(services, (v) => viewItem(v, id)?.pinSource !== 'comment', 'removing the pin tag should end the comment pin');
    }

    it('TB-35: the UI pin is effective again once the file without the added pin tag is saved', async () => {
      const { ui, memento } = e2e().extension;
      const id = alphaId('test');
      const view = await addThenRemovePinTag();
      assert.equal(viewItem(view, id)?.pinned, true, 'alpha test should stay pinned');
      assert.equal(viewItem(view, id)?.pinSource, 'state', 'by its UI pin');
      const pins = storedPins(memento);
      assert.ok(Array.isArray(pins) && pins.includes(id), `${STATE_KEYS.pins} should still contain ${id}`);
      assert.ok(uiButtonIds(ui).includes(id), 'the button should stay');
    });

    it('TB-35: removing just the pin tag keeps the neighboring tag of the task', async () => {
      const view = await addThenRemovePinTag();
      assert.equal(viewItem(view, alphaId('test'))?.detail, NOTE);
    });
  });

  it('shows the comment pin names "all tests" and "ws hello" on the QuickPick rows', async () => {
    const { ui } = e2e().extension;
    const quickPick = await openTaskList(ui);
    const rows = taskRows(quickPick);
    assert.equal(rows.find((row) => row.task.entry.id === allTestsId())?.label, 'all tests');
    assert.equal(rows.find((row) => row.task.entry.id === wsHelloId)?.label, 'ws hello');
  });

  it('shows the comment pin names "all tests" and "ws hello" on their buttons', async () => {
    const { services, ui } = e2e().extension;
    await waitForView(services, (v) => viewButtonIds(v).includes(wsHelloId), 'ws hello should have a button');
    assert.equal(uiButton(ui, allTestsId())?.text, 'all tests');
    // ws hello also has `// @tasks.icon=rocket` in its stack, so its button starts with that icon.
    assert.equal(uiButton(ui, wsHelloId)?.text, '$(rocket) ws hello');
  });

  it("opens alpha's tasks.json at the pin comment when taskBar.unpinItem runs on a comment pin", async () => {
    const file = tasksJsonUri(folderNamed('alpha'));
    const expected = findLine(await readFileText(file), (line) => line.includes('// @tasks.pin=all tests'), '//');
    await vscode.commands.executeCommand(COMMANDS.unpinItem, allTestsId());
    const cursor = await cursorOnLine(file, expected.line, 'the cursor should move to the pin comment');
    assert.deepEqual({ line: cursor.line, character: cursor.character }, { line: expected.line, character: expected.character });
  });

  it('leaves a comment pin pinned after taskBar.unpinItem', async () => {
    const { services, ui, memento } = e2e().extension;
    const before = storedPins(memento);
    await vscode.commands.executeCommand(COMMANDS.unpinItem, allTestsId());
    await activeEditorOn(tasksJsonUri(folderNamed('alpha')));
    const item = viewItem(services.view, allTestsId());
    assert.equal(item?.pinned, true);
    assert.equal(item?.pinSource, 'comment');
    assert.ok(uiButtonIds(ui).includes(allTestsId()), 'the button should stay');
    assert.deepEqual(storedPins(memento), before, 'the stored pins should not change');
  });

  it('opens the .code-workspace file at the "ws hello" pin comment with taskBar.unpinItem', async () => {
    const file = vscode.workspace.workspaceFile;
    assert.ok(file, 'the multi config should open a .code-workspace');
    const expected = findLine(await readFileText(file), (line) => line.includes('// @tasks.pin=ws hello'), '//');
    await vscode.commands.executeCommand(COMMANDS.unpinItem, wsHelloId);
    const cursor = await cursorOnLine(file, expected.line, 'the cursor should move to the pin comment');
    assert.equal(cursor.character, expected.character);
    assert.equal(viewItem(e2e().extension.services.view, wsHelloId)?.pinSource, 'comment', 'ws hello should stay pinned');
  });
});
