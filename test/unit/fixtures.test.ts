import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { buildView } from '../../src/core/view';
import { taskId, WORKSPACE_FOLDER_KEY, type ParseResult, type TaskEntry, type TaskFileSource } from '../../src/model';
import { defined, entryByLabel, FOLDER_A, FOLDER_B, labels, makeInput, names, parse, warningsAt, WORKSPACE } from './helpers';

const FIXTURE_ROOT = path.resolve(__dirname, '../../../test/fixtures/workspace');
const ALPHA_FILE = path.join(FIXTURE_ROOT, 'alpha/.vscode/tasks.json');
const BETA_FILE = path.join(FIXTURE_ROOT, 'beta/.vscode/tasks.json');
const WORKSPACE_FILE = path.join(FIXTURE_ROOT, 'fixture.code-workspace');

type Platform = TaskFileSource['platform'];

function parseAlpha(): ParseResult {
  return parse(readFileSync(ALPHA_FILE, 'utf8'), { folderKey: FOLDER_A.key, fileUri: `${FOLDER_A.key}/.vscode/tasks.json` });
}

function parseBeta(platform: Platform = 'linux'): ParseResult {
  return parse(readFileSync(BETA_FILE, 'utf8'), { folderKey: FOLDER_B.key, fileUri: `${FOLDER_B.key}/.vscode/tasks.json`, platform });
}

function parseWorkspaceFixture(): ParseResult {
  return parse(readFileSync(WORKSPACE_FILE, 'utf8'), {
    folderKey: WORKSPACE_FOLDER_KEY,
    fileUri: 'file:///ws/fixture.code-workspace',
    kind: 'workspaceFile',
  });
}

/** Entries of all three fixture files, beta read for Linux. */
function allEntries(): TaskEntry[] {
  return [...parseAlpha().entries, ...parseBeta().entries, ...parseWorkspaceFixture().entries];
}

describe('fixture files', () => {
  describe('alpha/.vscode/tasks.json', () => {
    it('reads the tasks in file order without the duplicate', () => {
      assert.deepEqual(
        parseAlpha().entries.map((e) => e.label),
        ['build', 'test', 'Run whole test suite', 'long', 'secret', 'misplaced pin'],
      );
    });

    it('numbers the tasks by their index in the array', () => {
      assert.deepEqual(
        parseAlpha().entries.map((e) => e.index),
        [0, 1, 2, 3, 4, 5],
      );
    });

    it('builds ids and copies the source into each entry', () => {
      for (const entry of parseAlpha().entries) {
        assert.equal(entry.id, taskId(FOLDER_A.key, entry.label));
        assert.equal(entry.folderKey, FOLDER_A.key);
        assert.equal(entry.fileUri, `${FOLDER_A.key}/.vscode/tasks.json`);
      }
    });

    it('puts each label position on the "label" property', () => {
      const positions = Object.fromEntries(parseAlpha().entries.map((e) => [e.label, e.labelPosition]));
      assert.deepEqual(positions, {
        build: { line: 6, character: 6 },
        test: { line: 14, character: 6 },
        'Run whole test suite': { line: 21, character: 6 },
        long: { line: 27, character: 6 },
        secret: { line: 35, character: 6 },
        'misplaced pin': { line: 44, character: 6 },
      });
    });

    it('reads the bare pin of build', () => {
      assert.deepEqual(defined(entryByLabel(parseAlpha().entries, 'build').pinComment), { position: { line: 4, character: 4 } });
    });

    it('reads the named pin of Run whole test suite', () => {
      assert.deepEqual(defined(entryByLabel(parseAlpha().entries, 'Run whole test suite').pinComment), {
        name: 'all tests',
        position: { line: 19, character: 4 },
      });
    });

    it('pins nothing else', () => {
      const pinnedLabels = parseAlpha()
        .entries.filter((e) => e.pinComment !== undefined)
        .map((e) => e.label);
      assert.deepEqual(pinnedLabels, ['build', 'Run whole test suite']);
    });

    it('reads type, detail and icon of build', () => {
      const build = entryByLabel(parseAlpha().entries, 'build');
      assert.equal(build.type, 'shell');
      assert.equal(build.detail, 'Build alpha');
      assert.deepEqual(defined(build.icon), { id: 'tools', color: 'terminal.ansiGreen' });
    });

    it('reads type and detail of long', () => {
      const long = entryByLabel(parseAlpha().entries, 'long');
      assert.equal(long.type, 'process');
      assert.equal(long.detail, 'Runs for four seconds');
      assert.equal(long.icon, undefined);
    });

    it('marks only secret as hidden', () => {
      const hidden = parseAlpha()
        .entries.filter((e) => e.hidden)
        .map((e) => e.label);
      assert.deepEqual(hidden, ['secret']);
    });

    it('gives every task an empty statusBar', () => {
      for (const entry of parseAlpha().entries) {
        assert.deepEqual(defined(entry.statusBar), {}, entry.label);
      }
    });

    it('has exactly two warnings', () => {
      assert.equal(parseAlpha().warnings.length, 2);
    });

    it('warns about the misplaced pin at its comment', () => {
      assert.equal(warningsAt(parseAlpha().warnings, { line: 41, character: 4 }).length, 1);
    });

    it('warns about the duplicate test task at its element', () => {
      const warnings = warningsAt(parseAlpha().warnings, { line: 49, character: 4 });
      assert.equal(warnings.length, 1);
      assert.ok(warnings[0]?.message.includes('test'), 'the warning names the label');
    });
  });

  describe('beta/.vscode/tasks.json', () => {
    it('reads every task in file order', () => {
      assert.deepEqual(
        parseBeta().entries.map((e) => e.label),
        ['lint', 'deploy', 'hidden by statusbar', 'test current file', 'bad pattern', 'watch', 'platform'],
      );
      assert.deepEqual(
        parseBeta().entries.map((e) => e.index),
        [0, 1, 2, 3, 4, 5, 6],
      );
    });

    it('has no warnings and no pins', () => {
      const result = parseBeta();
      assert.deepEqual(result.warnings, []);
      assert.ok(result.entries.every((e) => e.pinComment === undefined));
    });

    it('applies the file-level color to every task that sets none', () => {
      for (const entry of parseBeta().entries) {
        if (entry.label !== 'deploy') {
          assert.equal(entry.statusBar.color, '#22C1D6', entry.label);
        }
      }
    });

    it('reads label and detail of lint', () => {
      assert.deepEqual(defined(entryByLabel(parseBeta().entries, 'lint').statusBar), {
        color: '#22C1D6',
        label: '$(beaker) lint',
        detail: 'Lint beta',
      });
    });

    it('reads the colors of deploy, its own color winning', () => {
      assert.deepEqual(defined(entryByLabel(parseBeta().entries, 'deploy').statusBar), {
        color: '#FF0000',
        backgroundColor: 'statusBarItem.warningBackground',
      });
    });

    it('marks hidden by statusbar as hidden', () => {
      const entry = entryByLabel(parseBeta().entries, 'hidden by statusbar');
      assert.equal(entry.hidden, true);
      assert.equal(entry.statusBar.hide, true);
      assert.deepEqual(
        parseBeta()
          .entries.filter((e) => e.hidden)
          .map((e) => e.label),
        ['hidden by statusbar'],
      );
    });

    it('reads the filePattern values as written', () => {
      assert.equal(entryByLabel(parseBeta().entries, 'test current file').statusBar.filePattern, 'test_.*\\.txt$');
      assert.equal(entryByLabel(parseBeta().entries, 'bad pattern').statusBar.filePattern, '([');
    });

    it('reads the running overrides of watch', () => {
      assert.deepEqual(defined(entryByLabel(parseBeta().entries, 'watch').statusBar.running), {
        label: 'watching',
        icon: { id: 'eye' },
        color: '#00FF00',
        backgroundColor: 'statusBarItem.errorBackground',
      });
    });

    const platformLabels: [Platform, string][] = [
      ['windows', 'windows label'],
      ['osx', 'mac label'],
      ['linux', 'linux label'],
    ];
    for (const [platform, label] of platformLabels) {
      it(`uses the ${platform} block of platform on ${platform}`, () => {
        const entry = entryByLabel(parseBeta(platform).entries, 'platform');
        assert.equal(entry.statusBar.label, label);
        assert.equal(entry.statusBar.color, '#22C1D6');
      });
    }

    it('gives the same entries apart from platform on every platform', () => {
      const strip = (result: ParseResult) => defined(result.entries.filter((e) => e.label !== 'platform'));
      assert.deepEqual(strip(parseBeta('windows')), strip(parseBeta('linux')));
      assert.deepEqual(strip(parseBeta('osx')), strip(parseBeta('linux')));
    });
  });

  describe('fixture.code-workspace', () => {
    it('reads the workspace tasks in file order', () => {
      const result = parseWorkspaceFixture();
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['workspace hello', 'workspace other'],
      );
      assert.deepEqual(
        result.entries.map((e) => e.index),
        [0, 1],
      );
      assert.deepEqual(result.warnings, []);
    });

    it('uses the workspace folder key', () => {
      for (const entry of parseWorkspaceFixture().entries) {
        assert.equal(entry.folderKey, WORKSPACE_FOLDER_KEY);
        assert.equal(entry.id, taskId(WORKSPACE_FOLDER_KEY, entry.label));
      }
    });

    it('puts each label position on the "label" property', () => {
      const result = parseWorkspaceFixture();
      assert.deepEqual(entryByLabel(result.entries, 'workspace hello').labelPosition, { line: 14, character: 8 });
      assert.deepEqual(entryByLabel(result.entries, 'workspace other').labelPosition, { line: 20, character: 8 });
    });

    it('reads the named pin of workspace hello', () => {
      assert.deepEqual(defined(entryByLabel(parseWorkspaceFixture().entries, 'workspace hello').pinComment), {
        name: 'ws hello',
        position: { line: 12, character: 6 },
      });
    });

    it('reads the comment icon and detail stacked above the pin of workspace hello', () => {
      const entry = entryByLabel(parseWorkspaceFixture().entries, 'workspace hello');
      assert.deepEqual(defined(entry.commentIcon), { id: 'rocket' });
      assert.equal(entry.commentDetail, 'Says hello from the workspace file');
    });

    it('gives workspace other no comment icon and no comment detail', () => {
      const entry = entryByLabel(parseWorkspaceFixture().entries, 'workspace other');
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.commentDetail, undefined);
    });

    it('reads workspace other without a pin and with its detail', () => {
      const entry = entryByLabel(parseWorkspaceFixture().entries, 'workspace other');
      assert.equal(entry.pinComment, undefined);
      assert.equal(entry.detail, 'A workspace task without a pin');
      assert.equal(entry.hidden, false);
    });
  });

  describe('view of the whole fixture workspace', () => {
    const folders = [FOLDER_A, FOLDER_B, WORKSPACE];

    it('groups the tasks by folder with the Workspace group last', () => {
      const view = buildView(makeInput({ folders, entries: allEntries() }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [FOLDER_A.key, FOLDER_B.key, WORKSPACE_FOLDER_KEY],
      );
      assert.equal(view.showGroupHeaders, true);
    });

    it('splits each group into pinned and unpinned tasks without hidden ones', () => {
      const [alpha, beta, ws] = buildView(makeInput({ folders, entries: allEntries() })).groups;
      assert.ok(alpha && beta && ws);
      assert.deepEqual(names(alpha.pinned), ['build', 'all tests']);
      assert.deepEqual(names(alpha.unpinned), ['test', 'long', 'misplaced pin']);
      assert.deepEqual(names(beta.pinned), []);
      assert.deepEqual(names(beta.unpinned), ['$(beaker) lint', 'deploy', 'test current file', 'bad pattern', 'watch', 'linux label']);
      assert.deepEqual(names(ws.pinned), ['ws hello']);
      assert.deepEqual(names(ws.unpinned), ['workspace other']);
    });

    it('makes buttons for the comment pins only by default', () => {
      const view = buildView(makeInput({ folders, entries: allEntries() }));
      assert.deepEqual(names(view.buttons), ['build', 'all tests', 'ws hello']);
    });

    it('colors build with its icon color and beta tasks with the file-level color', () => {
      const view = buildView(makeInput({ folders, entries: allEntries(), settings: { statusBarItems: 'all' } }));
      const byLabel = new Map(view.groups.flatMap((g) => [...g.pinned, ...g.unpinned]).map((i) => [i.entry.label, i]));
      assert.equal(byLabel.get('build')?.color, 'terminal.ansiGreen');
      assert.equal(byLabel.get('lint')?.color, '#22C1D6');
      assert.equal(byLabel.get('deploy')?.color, '#FF0000');
      assert.equal(byLabel.get('deploy')?.backgroundColor, 'statusBarItem.warningBackground');
    });

    it('shows ws hello with its comment icon and detail, in the list and on its button', () => {
      const view = buildView(makeInput({ folders, entries: allEntries() }));
      const row = view.groups[2]?.pinned.find((i) => i.entry.label === 'workspace hello');
      const button = view.buttons.find((i) => i.entry.label === 'workspace hello');
      for (const item of [row, button]) {
        assert.ok(item);
        assert.equal(item.name, 'ws hello');
        assert.deepEqual(defined(item.icon), { id: 'rocket' });
        assert.equal(item.detail, 'Says hello from the workspace file');
      }
    });

    it('applies the running overrides of watch', () => {
      const view = buildView(makeInput({ folders, entries: allEntries(), running: new Set([taskId(FOLDER_B.key, 'watch')]) }));
      const watch = view.groups[1]?.unpinned.find((i) => i.entry.label === 'watch');
      assert.ok(watch);
      assert.equal(watch.running, true);
      assert.equal(watch.name, 'watching');
      assert.deepEqual(defined(watch.icon), { id: 'eye' });
      assert.equal(watch.color, '#00FF00');
      assert.equal(watch.backgroundColor, 'statusBarItem.errorBackground');
    });

    it('shows test current file only while a test_ file is active, and warns about bad pattern', () => {
      const input = makeInput({
        folders,
        entries: allEntries(),
        activeFilePath: path.join(FIXTURE_ROOT, 'beta/src/test_sample.txt'),
        settings: { statusBarItems: 'all' },
      });
      const view = buildView(input);
      assert.deepEqual(labels(view.buttons), [
        'build',
        'Run whole test suite',
        'test',
        'long',
        'misplaced pin',
        'lint',
        'deploy',
        'test current file',
        'watch',
        'platform',
        'workspace hello',
        'workspace other',
      ]);
      assert.equal(view.warnings.length, 1);
      assert.ok(view.warnings[0]?.includes('bad pattern'));
      assert.ok(view.warnings[0]?.includes(FOLDER_B.name));
    });

    it('hides test current file while another file is active', () => {
      const input = makeInput({
        folders,
        entries: allEntries(),
        activeFilePath: path.join(FIXTURE_ROOT, 'beta/src/other.txt'),
        settings: { statusBarItems: 'all' },
      });
      assert.ok(!labels(buildView(input).buttons).includes('test current file'));
    });

    it('keeps the alpha pins as buttons in current scope on beta', () => {
      const view = buildView(makeInput({ folders, entries: allEntries(), currentFolderKey: FOLDER_B.key, settings: { scope: 'current' } }));
      assert.deepEqual(
        view.groups.map((g) => g.folder.key),
        [FOLDER_B.key, WORKSPACE_FOLDER_KEY],
      );
      assert.deepEqual(names(view.buttons), ['build', 'all tests', 'ws hello']);
    });
  });
});
