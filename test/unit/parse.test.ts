import * as assert from 'node:assert/strict';
import { parseTaskFile } from '../../src/core/parse';
import { taskId, WORKSPACE_FOLDER_KEY, type TaskFileSource } from '../../src/model';
import { defined, entryByLabel, lines, parse, source, tasksJson, warningsAt } from './helpers';

/** A `.code-workspace` text with `tasksSection` as its `tasks` value. */
function workspaceFile(tasksSection: unknown, extraRoot: Record<string, unknown> = {}): string {
  return JSON.stringify({ folders: [{ path: 'alpha' }], settings: {}, ...extraRoot, tasks: tasksSection }, null, 2);
}

/** Parses a `.code-workspace` text from the workspace pseudo-folder. */
function parseWorkspace(text: string, platform: 'windows' | 'osx' | 'linux' = 'linux') {
  return parse(text, { folderKey: WORKSPACE_FOLDER_KEY, fileUri: 'file:///ws/fixture.code-workspace', kind: 'workspaceFile', platform });
}

describe('parseTaskFile', () => {
  describe('empty and broken input', () => {
    it('returns no entries and no warnings for empty text', () => {
      const result = parse('');
      assert.deepEqual(result.entries, []);
      assert.deepEqual(result.warnings, []);
    });

    it('returns no entries and no warnings for whitespace-only text', () => {
      const result = parse('  \n\t\r\n  ');
      assert.deepEqual(result.entries, []);
      assert.deepEqual(result.warnings, []);
    });

    it('does not throw and returns no entries when the text is missing', () => {
      const result = parseTaskFile(undefined as unknown as string, source());
      assert.deepEqual(result.entries, []);
    });

    it('turns a parse error into a warning with the position of the error', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    { "label": "a" }',
        '    { "label": "b" }',
        '  ]',
        '}',
      );
      const result = parse(text);
      assert.ok(result.warnings.length >= 1);
      assert.ok(result.warnings.every((w) => w.position !== undefined), 'every parse warning has a position');
      assert.ok(result.warnings.some((w) => w.position?.line === 3), 'a warning points at the line with the missing comma');
    });

    it('still returns the tasks around a parse error', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    { "label": "a" }',
        '    { "label": "b" }',
        '  ]',
        '}',
      );
      assert.deepEqual(
        parse(text).entries.map((e) => e.label),
        ['a', 'b'],
      );
    });

    it('returns the tasks read before the text ends early', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" },', '    { "label": "b"');
      const result = parse(text);
      assert.ok(result.entries.some((e) => e.label === 'a'));
      assert.ok(result.warnings.length >= 1);
    });

    it('returns no entries and a warning for text that is not JSON', () => {
      const result = parse('this is not json');
      assert.deepEqual(result.entries, []);
      assert.ok(result.warnings.length >= 1);
    });

    it('returns no entries and no warnings when the root is not an object', () => {
      for (const text of ['[]', '[{ "label": "a" }]', '42', '"tasks"', 'null']) {
        const result = parse(text);
        assert.deepEqual(result.entries, [], text);
        assert.deepEqual(result.warnings, [], text);
      }
    });

    it('returns no entries and no warnings when the tasks array is missing', () => {
      const result = parse('{ "version": "2.0.0" }');
      assert.deepEqual(result.entries, []);
      assert.deepEqual(result.warnings, []);
    });

    it('returns no entries and one warning when tasks is not an array', () => {
      const result = parse('{ "version": "2.0.0", "tasks": { "label": "a" } }');
      assert.deepEqual(result.entries, []);
      assert.equal(result.warnings.length, 1);
    });

    it('accepts comments and trailing commas without warnings', () => {
      const text = lines(
        '{',
        '  /* block */',
        '  "tasks": [',
        '    // a line comment',
        '    { "label": "a", "type": "shell", },',
        '  ],',
        '}',
      );
      const result = parse(text);
      assert.deepEqual(result.warnings, []);
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['a'],
      );
    });
  });

  describe('entries', () => {
    it('returns one entry per task in file order', () => {
      const result = parse(tasksJson({ label: 'b' }, { label: 'a' }, { label: 'c' }));
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['b', 'a', 'c'],
      );
    });

    it('numbers entries by their index in the task array', () => {
      const result = parse(tasksJson({ label: 'a' }, { label: 'b' }));
      assert.deepEqual(
        result.entries.map((e) => e.index),
        [0, 1],
      );
    });

    it('builds the id from the folder key and the label', () => {
      const result = parse(tasksJson({ label: 'build' }), { folderKey: 'file:///p' });
      assert.equal(entryByLabel(result.entries, 'build').id, taskId('file:///p', 'build'));
    });

    it('copies the folder key and file uri from the source', () => {
      const result = parse(tasksJson({ label: 'build' }), { folderKey: 'file:///p', fileUri: 'file:///p/.vscode/tasks.json' });
      const entry = entryByLabel(result.entries, 'build');
      assert.equal(entry.folderKey, 'file:///p');
      assert.equal(entry.fileUri, 'file:///p/.vscode/tasks.json');
    });

    it('keeps unicode labels as written', () => {
      const result = parse(tasksJson({ label: 'сборка 🚀' }, { label: '构建' }));
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['сборка 🚀', '构建'],
      );
      assert.equal(result.entries[0]?.id, taskId(source().folderKey, 'сборка 🚀'));
    });

    it('reads type and detail from the task', () => {
      const entry = entryByLabel(parse(tasksJson({ label: 'a', type: 'shell', detail: 'Does a' })).entries, 'a');
      assert.equal(entry.type, 'shell');
      assert.equal(entry.detail, 'Does a');
    });

    it('leaves type and detail unset when they are missing, empty or not strings', () => {
      const result = parse(tasksJson({ label: 'a' }, { label: 'b', type: '', detail: '' }, { label: 'c', type: 3, detail: { x: 1 } }));
      for (const entry of result.entries) {
        assert.equal(entry.type, undefined, entry.label);
        assert.equal(entry.detail, undefined, entry.label);
      }
    });

    it('reads the task icon with its color', () => {
      const entry = entryByLabel(parse(tasksJson({ label: 'a', icon: { id: 'tools', color: 'terminal.ansiGreen' } })).entries, 'a');
      assert.deepEqual(defined(entry.icon), { id: 'tools', color: 'terminal.ansiGreen' });
    });

    it('reads a task icon without a color', () => {
      const entry = entryByLabel(parse(tasksJson({ label: 'a', icon: { id: 'tools' } })).entries, 'a');
      assert.deepEqual(defined(entry.icon), { id: 'tools' });
    });

    it('drops an icon color that is empty or not a string', () => {
      const result = parse(tasksJson({ label: 'a', icon: { id: 'tools', color: '' } }, { label: 'b', icon: { id: 'tools', color: 7 } }));
      for (const entry of result.entries) {
        assert.deepEqual(defined(entry.icon), { id: 'tools' }, entry.label);
      }
    });

    it('drops an icon without a non-empty string id', () => {
      const result = parse(
        tasksJson(
          { label: 'a', icon: 'tools' },
          { label: 'b', icon: { color: 'red' } },
          { label: 'c', icon: { id: '' } },
          { label: 'd', icon: { id: 5 } },
          { label: 'e', icon: null },
        ),
      );
      for (const entry of result.entries) {
        assert.equal(entry.icon, undefined, entry.label);
      }
    });

    it('gives a task without options an empty statusBar', () => {
      const entry = entryByLabel(parse(tasksJson({ label: 'a' })).entries, 'a');
      assert.deepEqual(defined(entry.statusBar), {});
    });
  });

  describe('label position', () => {
    it('points at the start of the "label" property name in a tasks.json', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    {',
        '      "type": "shell",',
        '      "label": "build"',
        '    }',
        '  ]',
        '}',
      );
      assert.deepEqual(entryByLabel(parse(text).entries, 'build').labelPosition, { line: 4, character: 6 });
    });

    it('points at the start of the "label" property name in a .code-workspace file', () => {
      const text = lines(
        '{',
        '  "folders": [{ "path": "alpha" }],',
        '  "tasks": {',
        '    "version": "2.0.0",',
        '    "tasks": [',
        '      {',
        '        "label": "hello"',
        '      }',
        '    ]',
        '  }',
        '}',
      );
      assert.deepEqual(entryByLabel(parseWorkspace(text).entries, 'hello').labelPosition, { line: 6, character: 8 });
    });

    it('finds the label when the task sits on one line', () => {
      const text = lines('{', '  "tasks": [', '    { "type": "shell", "label": "a" }', '  ]', '}');
      assert.deepEqual(entryByLabel(parse(text).entries, 'a').labelPosition, { line: 2, character: 23 });
    });

    it('counts lines correctly with CRLF line endings', () => {
      const text = ['{', '  "tasks": [', '    {', '      "label": "a"', '    }', '  ]', '}'].join('\r\n');
      assert.deepEqual(entryByLabel(parse(text).entries, 'a').labelPosition, { line: 3, character: 6 });
    });

    it('counts characters in UTF-16 code units, like VS Code', () => {
      const line = '    { "detail": "🚀 ünï", "label": "a" }';
      const text = lines('{', '  "tasks": [', line, '  ]', '}');
      assert.deepEqual(entryByLabel(parse(text).entries, 'a').labelPosition, { line: 2, character: line.indexOf('"label"') });
    });
  });

  describe('skipped elements', () => {
    it('skips elements that are not objects, with a warning at each element', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    42,',
        '    "build",',
        '    null,',
        '    [],',
        '    { "label": "a" }',
        '  ]',
        '}',
      );
      const result = parse(text);
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['a'],
      );
      assert.equal(result.warnings.length, 4);
      for (const line of [2, 3, 4, 5]) {
        assert.equal(warningsAt(result.warnings, { line, character: 4 }).length, 1, `warning at line ${line}`);
      }
    });

    // A non-object member may be a task an external edit is halfway through: the history of its task must not be pruned.
    describe('TB-05 a member that is not an object leaves the inventory incomplete', () => {
      for (const member of ['42', '"build"', 'null', '[]', '[{ "label": "b" }]', 'true', 'false']) {
        it(`TB-05 marks the file incomplete when a task member is ${member}`, () => {
          const text = lines('{', '  "tasks": [', '    { "label": "a" },', `    ${member},`, '    { "label": "c" }', '  ]', '}');
          assert.equal(parse(text).complete, false);
        });
      }

      it('TB-05 still reads the valid tasks next to a member that is not an object', () => {
        const result = parse(tasksJson({ label: 'a' }, 42, { label: 'c', type: 'shell' }));
        assert.deepEqual(
          result.entries.map((e) => [e.label, e.index]),
          [
            ['a', 0],
            ['c', 2],
          ],
        );
      });

      it('TB-05 still warns once at a member that is not an object', () => {
        const text = lines('{', '  "tasks": [', '    { "label": "a" },', '    "build"', '  ]', '}');
        const result = parse(text);
        assert.equal(result.warnings.length, 1);
        assert.equal(warningsAt(result.warnings, { line: 3, character: 4 }).length, 1);
      });

      it('TB-05 marks the file incomplete when the only task member is not an object', () => {
        const result = parse(tasksJson(null));
        assert.deepEqual({ entries: result.entries, complete: result.complete }, { entries: [], complete: false });
      });

      it('TB-05 marks the file incomplete when the non-object member comes first', () => {
        assert.equal(parse(tasksJson('build', { label: 'a' })).complete, false);
      });

      it('TB-05 marks the file incomplete when a non-object member sits among unlabeled and duplicate tasks', () => {
        assert.equal(parse(tasksJson({ type: 'shell' }, { label: 'a' }, { label: 'a' }, 7)).complete, false);
      });

      it('TB-05 marks a workspace file incomplete when a task member is not an object', () => {
        const result = parseWorkspace(workspaceFile({ version: '2.0.0', tasks: [{ label: 'a' }, 'oops'] }));
        assert.deepEqual(
          { labels: result.entries.map((e) => e.label), complete: result.complete },
          { labels: ['a'], complete: false },
        );
      });

      it('TB-05 keeps the file complete when every member is an object, labeled or not', () => {
        assert.equal(parse(tasksJson({ label: 'a' }, { type: 'shell' }, {}, { label: 'Сборка 🚀' })).complete, true);
      });
    });

    it('numbers skipped tasks from 1 in warnings', () => {
      const result = parse(tasksJson(42, { label: 'a' }));
      assert.equal(result.warnings.length, 1);
      const message = result.warnings[0]?.message ?? '';
      assert.match(message, /\b1\b/);
      assert.doesNotMatch(message, /\b0\b/);
    });

    it('counts skipped elements in the index of later tasks', () => {
      const result = parse(tasksJson(1, { type: 'shell' }, { label: 'a' }, { label: 'a' }, { label: 'b' }));
      assert.equal(entryByLabel(result.entries, 'a').index, 2);
      assert.equal(entryByLabel(result.entries, 'b').index, 4);
    });

    it('skips a task without a label, with a warning at the task', () => {
      const text = lines('{', '  "tasks": [', '    { "type": "shell" },', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['a'],
      );
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
      assert.match(result.warnings[0]?.message ?? '', /label/i);
    });

    it('skips a task whose label is not a string', () => {
      const result = parse(tasksJson({ label: 42 }, { label: { text: 'a' } }, { label: null }, { label: ['a'] }));
      assert.deepEqual(result.entries, []);
      assert.equal(result.warnings.length, 4);
    });

    it('skips a task whose label is an empty string', () => {
      const result = parse(tasksJson({ label: '' }));
      assert.deepEqual(result.entries, []);
      assert.equal(result.warnings.length, 1);
    });

    it('keeps the first of two tasks with the same label and warns at the second', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    { "label": "test", "detail": "first" },',
        '    { "label": "other" },',
        '    { "label": "test", "detail": "second" }',
        '  ]',
        '}',
      );
      const result = parse(text);
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['test', 'other'],
      );
      assert.equal(entryByLabel(result.entries, 'test').detail, 'first');
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 4, character: 4 }).length, 1);
      assert.ok(result.warnings[0]?.message.includes('test'), 'the warning names the label');
    });

    it('keeps the first of two tasks with the same label even when the first is hidden', () => {
      const result = parse(tasksJson({ label: 'a', hide: true }, { label: 'a' }));
      assert.equal(result.entries.length, 1);
      assert.equal(result.entries[0]?.index, 0);
      assert.equal(result.entries[0]?.hidden, true);
    });

    it('warns once for each later duplicate of a label', () => {
      const result = parse(tasksJson({ label: 'a' }, { label: 'a' }, { label: 'a' }));
      assert.equal(result.entries.length, 1);
      assert.equal(result.warnings.length, 2);
    });

    it('treats labels that differ only in case as different tasks', () => {
      const result = parse(tasksJson({ label: 'Build' }, { label: 'build' }));
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['Build', 'build'],
      );
      assert.deepEqual(result.warnings, []);
    });
  });

  describe('hidden', () => {
    it('marks a task with hide: true as hidden and keeps it', () => {
      const result = parse(tasksJson({ label: 'a', hide: true }, { label: 'b' }));
      assert.equal(entryByLabel(result.entries, 'a').hidden, true);
      assert.equal(entryByLabel(result.entries, 'b').hidden, false);
    });

    it('marks a task with options.statusbar.hide: true as hidden and keeps it', () => {
      const result = parse(tasksJson({ label: 'a', options: { statusbar: { hide: true } } }));
      assert.equal(entryByLabel(result.entries, 'a').hidden, true);
      assert.equal(entryByLabel(result.entries, 'a').statusBar.hide, true);
    });

    it('does not hide a task when hide is not the boolean true', () => {
      const result = parse(
        tasksJson({ label: 'a', hide: 'true' }, { label: 'b', hide: false }, { label: 'c', options: { statusbar: { hide: 1 } } }),
      );
      for (const entry of result.entries) {
        assert.equal(entry.hidden, false, entry.label);
      }
    });

    it('hides every task when the file-level options.statusbar.hide is true', () => {
      const text = JSON.stringify({ options: { statusbar: { hide: true } }, tasks: [{ label: 'a' }] });
      assert.equal(entryByLabel(parse(text).entries, 'a').hidden, true);
    });

    it('shows a task whose own statusbar.hide: false overrides a file-level hide: true', () => {
      const text = JSON.stringify({ options: { statusbar: { hide: true } }, tasks: [{ label: 'a', options: { statusbar: { hide: false } } }] });
      assert.equal(entryByLabel(parse(text).entries, 'a').hidden, false);
    });
  });

  describe('options.statusbar', () => {
    it('reads every known field of the task level', () => {
      const statusbar = {
        label: '$(beaker) lint',
        icon: { id: 'beaker', color: 'charts.red' },
        color: '#FF0000',
        backgroundColor: 'statusBarItem.warningBackground',
        hide: false,
        detail: 'Lint it',
        filePattern: 'test_.*\\.txt$',
        running: {
          label: 'linting',
          icon: { id: 'eye', color: 'charts.green' },
          color: '#00FF00',
          backgroundColor: 'statusBarItem.errorBackground',
        },
      };
      const entry = entryByLabel(parse(tasksJson({ label: 'a', options: { statusbar } })).entries, 'a');
      assert.deepEqual(defined(entry.statusBar), statusbar);
    });

    it('drops unknown keys', () => {
      const entry = entryByLabel(parse(tasksJson({ label: 'a', options: { statusbar: { color: '#111111', foo: 1, running: { bar: 2 } } } })).entries, 'a');
      const statusBar = defined(entry.statusBar) as Record<string, unknown>;
      assert.equal(statusBar.foo, undefined);
      assert.equal(statusBar.color, '#111111');
      assert.equal((statusBar.running as Record<string, unknown> | undefined)?.bar, undefined);
    });

    it('ignores an options.statusbar that is not an object', () => {
      const result = parse(tasksJson({ label: 'a', options: { statusbar: 'red' } }, { label: 'b', options: 'x' }));
      for (const entry of result.entries) {
        assert.deepEqual(defined(entry.statusBar), {}, entry.label);
      }
    });

    it('ignores fields of the wrong type', () => {
      const statusbar = { label: 5, icon: 'gear', color: 1, backgroundColor: true, hide: 'yes', detail: [], filePattern: {}, running: 'x' };
      const entry = entryByLabel(parse(tasksJson({ label: 'a', options: { statusbar } })).entries, 'a');
      assert.deepEqual(defined(entry.statusBar), {});
    });

    it('treats empty strings as unset', () => {
      const statusbar = { label: '', color: '', backgroundColor: '', detail: '', filePattern: '' };
      const entry = entryByLabel(parse(tasksJson({ label: 'a', options: { statusbar } })).entries, 'a');
      assert.deepEqual(defined(entry.statusBar), {});
    });

    it('applies the file-level options.statusbar to every task', () => {
      const text = JSON.stringify({ options: { statusbar: { color: '#22C1D6' } }, tasks: [{ label: 'a' }, { label: 'b' }] });
      for (const entry of parse(text).entries) {
        assert.equal(entry.statusBar.color, '#22C1D6', entry.label);
      }
    });

    it('lets the task level override the file level', () => {
      const text = JSON.stringify({
        options: { statusbar: { color: '#22C1D6', label: 'file' } },
        tasks: [{ label: 'a', options: { statusbar: { color: '#FF0000' } } }],
      });
      const entry = entryByLabel(parse(text).entries, 'a');
      assert.equal(entry.statusBar.color, '#FF0000');
      assert.equal(entry.statusBar.label, 'file');
    });

    it('applies the file-level platform block of the source platform', () => {
      const text = JSON.stringify({
        options: { statusbar: { color: '#000000' } },
        osx: { options: { statusbar: { color: '#0000FF' } } },
        linux: { options: { statusbar: { color: '#00FF00' } } },
        windows: { options: { statusbar: { color: '#FF0000' } } },
        tasks: [{ label: 'a' }],
      });
      assert.equal(entryByLabel(parse(text, { platform: 'osx' }).entries, 'a').statusBar.color, '#0000FF');
      assert.equal(entryByLabel(parse(text, { platform: 'linux' }).entries, 'a').statusBar.color, '#00FF00');
      assert.equal(entryByLabel(parse(text, { platform: 'windows' }).entries, 'a').statusBar.color, '#FF0000');
    });

    it('ignores the file-level platform block of other platforms', () => {
      const text = JSON.stringify({
        options: { statusbar: { color: '#000000' } },
        windows: { options: { statusbar: { color: '#FF0000' } } },
        tasks: [{ label: 'a' }],
      });
      assert.equal(entryByLabel(parse(text, { platform: 'linux' }).entries, 'a').statusBar.color, '#000000');
    });

    it('lets the task level override the file-level platform block', () => {
      const text = JSON.stringify({
        linux: { options: { statusbar: { color: '#00FF00', detail: 'platform' } } },
        tasks: [{ label: 'a', options: { statusbar: { color: '#FF0000' } } }],
      });
      const entry = entryByLabel(parse(text, { platform: 'linux' }).entries, 'a');
      assert.equal(entry.statusBar.color, '#FF0000');
      assert.equal(entry.statusBar.detail, 'platform');
    });

    it('lets the task platform block override the task level', () => {
      const text = tasksJson({
        label: 'a',
        options: { statusbar: { label: 'any', color: '#111111' } },
        windows: { options: { statusbar: { label: 'windows label' } } },
        osx: { options: { statusbar: { label: 'mac label' } } },
        linux: { options: { statusbar: { label: 'linux label' } } },
      });
      assert.equal(entryByLabel(parse(text, { platform: 'windows' }).entries, 'a').statusBar.label, 'windows label');
      assert.equal(entryByLabel(parse(text, { platform: 'osx' }).entries, 'a').statusBar.label, 'mac label');
      const linux = entryByLabel(parse(text, { platform: 'linux' }).entries, 'a');
      assert.equal(linux.statusBar.label, 'linux label');
      assert.equal(linux.statusBar.color, '#111111');
    });

    it('merges all four levels with the later one winning per field', () => {
      const text = JSON.stringify({
        options: { statusbar: { label: 'L1', color: 'C1', backgroundColor: 'B1', detail: 'D1' } },
        osx: { options: { statusbar: { label: 'L2', color: 'C2', backgroundColor: 'B2' } } },
        tasks: [
          {
            label: 'a',
            options: { statusbar: { label: 'L3', color: 'C3' } },
            osx: { options: { statusbar: { label: 'L4' } } },
          },
        ],
      });
      const entry = entryByLabel(parse(text, { platform: 'osx' }).entries, 'a');
      assert.deepEqual(defined(entry.statusBar), { label: 'L4', color: 'C3', backgroundColor: 'B2', detail: 'D1' });
    });

    it('keeps an earlier value when a later level has the wrong type', () => {
      const text = JSON.stringify({
        options: { statusbar: { color: '#22C1D6', hide: true } },
        tasks: [{ label: 'a', options: { statusbar: { color: 5, hide: 'no' } } }],
      });
      const entry = entryByLabel(parse(text).entries, 'a');
      assert.equal(entry.statusBar.color, '#22C1D6');
      assert.equal(entry.statusBar.hide, true);
    });

    it('keeps an earlier value when a later level sets an empty string', () => {
      const text = JSON.stringify({
        options: { statusbar: { label: 'file label' } },
        tasks: [{ label: 'a', options: { statusbar: { label: '' } } }],
      });
      assert.equal(entryByLabel(parse(text).entries, 'a').statusBar.label, 'file label');
    });

    it('merges icon fields across levels', () => {
      const text = JSON.stringify({
        options: { statusbar: { icon: { id: 'gear' } } },
        tasks: [{ label: 'a', options: { statusbar: { icon: { color: 'charts.red' } } } }],
      });
      assert.deepEqual(defined(entryByLabel(parse(text).entries, 'a').statusBar.icon), { id: 'gear', color: 'charts.red' });
    });

    it('drops a merged icon that has no id', () => {
      const entry = entryByLabel(parse(tasksJson({ label: 'a', options: { statusbar: { icon: { color: 'charts.red' } } } })).entries, 'a');
      assert.equal(entry.statusBar.icon, undefined);
    });

    it('merges running fields across levels', () => {
      const text = JSON.stringify({
        options: { statusbar: { running: { color: '#00FF00', backgroundColor: 'statusBarItem.errorBackground' } } },
        tasks: [{ label: 'a', options: { statusbar: { running: { label: 'watching', color: '#0000FF' } } } }],
      });
      assert.deepEqual(defined(entryByLabel(parse(text).entries, 'a').statusBar.running), {
        label: 'watching',
        color: '#0000FF',
        backgroundColor: 'statusBarItem.errorBackground',
      });
    });

    it('merges running icon fields across levels', () => {
      const text = JSON.stringify({
        options: { statusbar: { running: { icon: { id: 'eye' } } } },
        tasks: [{ label: 'a', options: { statusbar: { running: { icon: { color: 'charts.green' } } } } }],
      });
      assert.deepEqual(defined(entryByLabel(parse(text).entries, 'a').statusBar.running?.icon), { id: 'eye', color: 'charts.green' });
    });

    it('uses the root tasks object as the file level of a .code-workspace file', () => {
      const text = workspaceFile(
        {
          version: '2.0.0',
          options: { statusbar: { color: '#22C1D6' } },
          linux: { options: { statusbar: { detail: 'ws linux' } } },
          tasks: [{ label: 'a' }],
        },
        { options: { statusbar: { label: 'root level, not used' } } },
      );
      const entry = entryByLabel(parseWorkspace(text, 'linux').entries, 'a');
      assert.deepEqual(defined(entry.statusBar), { color: '#22C1D6', detail: 'ws linux' });
    });
  });

  describe('.code-workspace files', () => {
    it('reads tasks from tasks.tasks', () => {
      const result = parseWorkspace(workspaceFile({ version: '2.0.0', tasks: [{ label: 'a' }, { label: 'b' }] }));
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['a', 'b'],
      );
      assert.deepEqual(result.warnings, []);
    });

    it('copies the workspace folder key into each entry and its id', () => {
      const entry = entryByLabel(parseWorkspace(workspaceFile({ tasks: [{ label: 'a' }] })).entries, 'a');
      assert.equal(entry.folderKey, WORKSPACE_FOLDER_KEY);
      assert.equal(entry.id, taskId(WORKSPACE_FOLDER_KEY, 'a'));
    });

    it('returns no entries and no warnings when the file has no tasks section', () => {
      const result = parseWorkspace(JSON.stringify({ folders: [{ path: 'alpha' }], settings: {} }));
      assert.deepEqual(result.entries, []);
      assert.deepEqual(result.warnings, []);
    });

    it('returns no entries and no warnings when the tasks section has no tasks array', () => {
      const result = parseWorkspace(workspaceFile({ version: '2.0.0' }));
      assert.deepEqual(result.entries, []);
      assert.deepEqual(result.warnings, []);
    });

    it('returns no entries and one warning when tasks.tasks is not an array', () => {
      const result = parseWorkspace(workspaceFile({ version: '2.0.0', tasks: { label: 'a' } }));
      assert.deepEqual(result.entries, []);
      assert.equal(result.warnings.length, 1);
    });

    it('does not read a root tasks array as workspace tasks, with one warning at the tasks property', () => {
      const text = lines('{', '  "folders": [],', '  "tasks": [', '    { "label": "a" }', '  ]', '}');
      const result = parseWorkspace(text);
      assert.deepEqual(result.entries, []);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 2 }).length, 1);
    });

    it('returns no entries and one warning at the tasks property when tasks is not an object', () => {
      for (const value of ['"tasks"', '42', 'true', 'null']) {
        const text = lines('{', '  "folders": [],', `  "tasks": ${value}`, '}');
        const result = parseWorkspace(text);
        assert.deepEqual(result.entries, [], value);
        assert.equal(result.warnings.length, 1, value);
        assert.equal(warningsAt(result.warnings, { line: 2, character: 2 }).length, 1, value);
      }
    });

    it('does not read tasks.tasks from a tasks.json', () => {
      const result = parse(JSON.stringify({ tasks: { tasks: [{ label: 'a' }] } }));
      assert.deepEqual(result.entries, []);
    });
  });

  describe('complete', () => {
    it('is true for a clean tasks.json', () => {
      assert.equal(parse(tasksJson({ label: 'a' }, { label: 'b' })).complete, true);
    });

    it('is true for empty and whitespace-only text', () => {
      assert.equal(parse('').complete, true);
      assert.equal(parse('  \n\t\r\n  ').complete, true);
    });

    it('is true for a tasks.json without tasks', () => {
      assert.equal(parse('{ "version": "2.0.0" }').complete, true);
    });

    it('is true for an empty tasks array', () => {
      assert.equal(parse('{ "tasks": [] }').complete, true);
    });

    it('is true for a tasks.json with comments and trailing commas', () => {
      const text = lines('{', '  /* block */', '  "tasks": [', '    // a line comment', '    { "label": "a", },', '  ],', '}');
      assert.equal(parse(text).complete, true);
    });

    it('is true when the file only has duplicate labels', () => {
      const result = parse(tasksJson({ label: 'a' }, { label: 'a' }));
      assert.equal(result.warnings.length, 1, 'the duplicate warns');
      assert.equal(result.complete, true);
    });

    it('is true when the file only has tasks without a label', () => {
      const result = parse(tasksJson({ label: 'a' }, { type: 'shell' }, { label: '' }));
      assert.equal(result.warnings.length, 2, 'each unlabeled task warns');
      assert.equal(result.complete, true);
    });

    it('is true when the file only has misplaced, unknown or invalid comment tags', () => {
      const text = lines(
        '{',
        '  // @tasks.pin',
        '  "tasks": [',
        '    { "label": "a" }, // @tasks.pin',
        '    // @tasks.color=red',
        '    // @tasks.icon=Not Valid',
        '    /* @tasks.pin */',
        '    { "label": "b" }',
        '  ]',
        '}',
      );
      const result = parse(text);
      assert.ok(result.warnings.length >= 4, 'each tag problem warns');
      assert.deepEqual(
        result.entries.map((e) => e.label),
        ['a', 'b'],
      );
      assert.equal(result.complete, true);
    });

    it('is false when the text has a JSON syntax error', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" }', '    { "label": "b" }', '  ]', '}');
      assert.equal(parse(text).complete, false);
    });

    it('is false when the text ends early', () => {
      assert.equal(parse(lines('{', '  "tasks": [', '    { "label": "a" },', '    { "label": "b"')).complete, false);
    });

    it('is false for text that is not JSON', () => {
      assert.equal(parse('this is not json').complete, false);
    });

    it('is false when tasks in a tasks.json is not an array', () => {
      for (const value of ['{ "label": "a" }', '"build"', '42', 'true', 'null']) {
        assert.equal(parse(`{ "version": "2.0.0", "tasks": ${value} }`).complete, false, value);
      }
    });

    it('is false when tasks.tasks in a workspace file is not an array', () => {
      for (const value of [{ label: 'a' }, 'build', 42, true, null]) {
        assert.equal(parseWorkspace(workspaceFile({ version: '2.0.0', tasks: value })).complete, false, JSON.stringify(value));
      }
    });

    it('is false when tasks in a workspace file is not an object', () => {
      for (const value of ['"tasks"', '42', 'true', 'null', '[{ "label": "a" }]']) {
        const text = lines('{', '  "folders": [],', `  "tasks": ${value}`, '}');
        assert.equal(parseWorkspace(text).complete, false, value);
      }
    });

    // A save in progress or a hand edit can leave valid JSON that isn't a task file: its tasks may only look gone.
    it('TB-05 is false when a tasks.json root is an empty array', () => {
      assert.equal(parse('[]').complete, false);
    });

    it('TB-05 is false when a tasks.json root is an array of tasks', () => {
      assert.equal(parse('[{ "label": "a" }]').complete, false);
    });

    it('TB-05 is false when a tasks.json root is a string', () => {
      assert.equal(parse('"tasks"').complete, false);
    });

    it('TB-05 is false when a tasks.json root is a number', () => {
      assert.equal(parse('42').complete, false);
    });

    it('TB-05 is false when a tasks.json root is null', () => {
      assert.equal(parse('null').complete, false);
    });

    it('TB-05 is false when a tasks.json root is a boolean', () => {
      for (const text of ['true', 'false']) {
        assert.equal(parse(text).complete, false, text);
      }
    });

    it('TB-05 is false when a non-object tasks.json root has comments around it', () => {
      assert.equal(parse(lines('// tasks moved', '[', '  /* none yet */', ']', '')).complete, false);
    });

    it('TB-05 is false when a workspace file root is an array', () => {
      assert.equal(parseWorkspace('[]').complete, false);
      assert.equal(parseWorkspace('[{ "folders": [] }]').complete, false);
    });

    it('TB-05 is false when a workspace file root is a string, a number, a boolean or null', () => {
      for (const text of ['"fixture"', '42', 'true', 'null']) {
        assert.equal(parseWorkspace(text).complete, false, text);
      }
    });

    it('TB-05 is true for an empty object root in a tasks.json and a workspace file', () => {
      assert.equal(parse('{}').complete, true);
      assert.equal(parseWorkspace('{}').complete, true);
    });

    it('is true for a clean workspace file', () => {
      assert.equal(parseWorkspace(workspaceFile({ version: '2.0.0', tasks: [{ label: 'a' }] })).complete, true);
    });

    it('is true for a workspace file without a tasks section or without a tasks array', () => {
      assert.equal(parseWorkspace(JSON.stringify({ folders: [{ path: 'alpha' }], settings: {} })).complete, true);
      assert.equal(parseWorkspace(workspaceFile({ version: '2.0.0' })).complete, true);
    });

    it('is false when reading the file throws', () => {
      const throwing = {
        ...source(),
        get kind(): TaskFileSource['kind'] {
          throw new Error('read failed');
        },
      } as TaskFileSource;
      const result = parseTaskFile('{ "tasks": [{ "label": "a" }] }', throwing);
      assert.ok(
        result.warnings.some((w) => w.message.includes('read failed')),
        'the failure warns',
      );
      assert.equal(result.complete, false);
    });
  });

  describe('definition', () => {
    it('holds the task object of a tasks.json entry as plain JSON', () => {
      const task = {
        label: 'build',
        type: 'shell',
        command: 'make',
        args: ['-j', 4, true, null],
        options: { cwd: '/src', statusbar: { label: 'B', hide: false } },
        windows: { command: 'nmake' },
        problemMatcher: [],
      };
      assert.deepEqual(entryByLabel(parse(tasksJson(task)).entries, 'build').definition, task);
    });

    it('gives each entry the object of its own task', () => {
      const first = { label: 'a', type: 'npm', script: 'build' };
      const second = { label: 'b', type: 'npm', script: 'test' };
      const { entries } = parse(tasksJson(first, second));
      assert.deepEqual(entryByLabel(entries, 'a').definition, first);
      assert.deepEqual(entryByLabel(entries, 'b').definition, second);
    });

    it('leaves comments and comment tags out of the definition', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    // @tasks.pin',
        '    {',
        '      // a note about the task',
        '      "label": "a", /* inline */',
        '      "type": "shell",',
        '      "command": "echo // not a comment",',
        '    },',
        '  ]',
        '}',
      );
      const definition = entryByLabel(parse(text).entries, 'a').definition;
      assert.deepEqual(definition, { label: 'a', type: 'shell', command: 'echo // not a comment' });
    });

    it('does not mix the file-level options into the definition', () => {
      const text = JSON.stringify({ version: '2.0.0', options: { statusbar: { color: '#ff0000' } }, tasks: [{ label: 'a', type: 'shell' }] });
      assert.deepEqual(entryByLabel(parse(text).entries, 'a').definition, { label: 'a', type: 'shell' });
    });

    it('keeps unicode keys and values as written', () => {
      const task = { label: 'Сборка 🚀', type: 'shell', command: 'echo 日本語', 'ключ': 'значение' };
      assert.deepEqual(entryByLabel(parse(tasksJson(task)).entries, 'Сборка 🚀').definition, task);
    });

    it('holds the task object of a workspace-file entry as plain JSON', () => {
      const task = { label: 'a', type: 'shell', command: 'make', options: { env: { A: '1' } } };
      const text = workspaceFile({ version: '2.0.0', options: { statusbar: { hide: true } }, tasks: [task] });
      assert.deepEqual(entryByLabel(parseWorkspace(text).entries, 'a').definition, task);
    });

    it('leaves comments out of the definition of a workspace-file entry', () => {
      const text = lines(
        '{',
        '  "folders": [],',
        '  "tasks": {',
        '    "tasks": [',
        '      { /* why */ "label": "a", // note',
        '        "type": "shell" }',
        '    ]',
        '  }',
        '}',
      );
      assert.deepEqual(entryByLabel(parseWorkspace(text).entries, 'a').definition, { label: 'a', type: 'shell' });
    });
  });
});
