import * as assert from 'node:assert/strict';
import { WORKSPACE_FOLDER_KEY, type ParseResult, type PinComment } from '../../src/model';
import { defined, entryByLabel, lines, parse, warningsAt } from './helpers';

/**
 * A tasks.json with `commentLine` on line 2, task `a` starting on line 3 and task `b` on line 6.
 * `commentLine` is the full line, indentation included.
 */
function withCommentAboveA(commentLine: string): string {
  return lines(
    '{',
    '  "tasks": [',
    commentLine,
    '    {',
    '      "label": "a"',
    '    },',
    '    { "label": "b" }',
    '  ]',
    '}',
  );
}

/** The pin comment of task `a`. */
function pinOfA(result: ParseResult): PinComment | undefined {
  return entryByLabel(result.entries, 'a').pinComment;
}

/** Asserts that no entry has a pin comment. */
function assertNoPins(result: ParseResult): void {
  for (const entry of result.entries) {
    assert.equal(entry.pinComment, undefined, `${entry.label} has no pin comment`);
  }
}

describe('pin comments', () => {
  describe('valid pins', () => {
    it('pins the task below a bare // @tasks.pin', () => {
      const result = parse(withCommentAboveA('    // @tasks.pin'));
      assert.deepEqual(defined(pinOfA(result)), { position: { line: 2, character: 4 } });
    });

    it('leaves the name undefined for a bare pin', () => {
      const pin = pinOfA(parse(withCommentAboveA('    // @tasks.pin')));
      assert.ok(pin);
      assert.equal(pin.name, undefined);
    });

    it('adds no warning for a valid pin', () => {
      assert.deepEqual(parse(withCommentAboveA('    // @tasks.pin')).warnings, []);
    });

    it('pins only the task right below the comment', () => {
      const result = parse(withCommentAboveA('    // @tasks.pin'));
      assert.equal(entryByLabel(result.entries, 'b').pinComment, undefined);
    });

    it('reads the name of // @tasks.pin=<name>', () => {
      assert.equal(pinOfA(parse(withCommentAboveA('    // @tasks.pin=all tests')))?.name, 'all tests');
    });

    it('allows spaces around = and trims the name', () => {
      assert.equal(pinOfA(parse(withCommentAboveA('    // @tasks.pin  =   all tests   ')))?.name, 'all tests');
    });

    it('treats an empty name as no name', () => {
      for (const comment of ['    // @tasks.pin=', '    // @tasks.pin =   ']) {
        const pin = pinOfA(parse(withCommentAboveA(comment)));
        assert.ok(pin, `${comment} pins the task`);
        assert.equal(pin.name, undefined, comment);
      }
    });

    it('accepts a pin comment without a space after //', () => {
      assert.ok(pinOfA(parse(withCommentAboveA('    //@tasks.pin'))));
    });

    it('accepts trailing whitespace after a bare pin', () => {
      const pin = pinOfA(parse(withCommentAboveA('    // @tasks.pin   ')));
      assert.ok(pin);
      assert.equal(pin.name, undefined);
    });

    it('keeps an = inside the name', () => {
      assert.equal(pinOfA(parse(withCommentAboveA('    // @tasks.pin=a = b')))?.name, 'a = b');
    });

    it('keeps a unicode name as written', () => {
      assert.equal(pinOfA(parse(withCommentAboveA('    // @tasks.pin=Тесты 🚀')))?.name, 'Тесты 🚀');
    });

    it('puts the position at the start of the // with tab indentation', () => {
      assert.deepEqual(pinOfA(parse(withCommentAboveA('\t\t// @tasks.pin')))?.position, { line: 2, character: 2 });
    });

    it('reads pins and their names with CRLF line endings', () => {
      const text = ['{', '  "tasks": [', '    // @tasks.pin=crlf', '    {', '      "label": "a"', '    }', '  ]', '}'].join('\r\n');
      const result = parse(text);
      assert.deepEqual(defined(pinOfA(result)), { name: 'crlf', position: { line: 2, character: 4 } });
      assert.deepEqual(result.warnings, []);
    });

    it('pins a task whose opening brace shares the line with its label', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" },', '    // @tasks.pin', '    { "label": "b" }', '  ]', '}');
      assert.deepEqual(entryByLabel(parse(text).entries, 'b').pinComment?.position, { line: 3, character: 4 });
    });

    it('keeps the pin comment of a hidden task', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin', '    { "label": "a", "hide": true }', '  ]', '}');
      const entry = entryByLabel(parse(text).entries, 'a');
      assert.equal(entry.hidden, true);
      assert.ok(entry.pinComment);
    });

    it('pins a task in the tasks.tasks array of a .code-workspace file', () => {
      const text = lines(
        '{',
        '  "folders": [{ "path": "alpha" }],',
        '  "tasks": {',
        '    "tasks": [',
        '      // @tasks.pin=ws',
        '      {',
        '        "label": "a"',
        '      }',
        '    ]',
        '  }',
        '}',
      );
      const result = parse(text, { folderKey: WORKSPACE_FOLDER_KEY, kind: 'workspaceFile' });
      assert.deepEqual(defined(pinOfA(result)), { name: 'ws', position: { line: 4, character: 6 } });
      assert.deepEqual(result.warnings, []);
    });
  });

  describe('text that is not a pin comment', () => {
    it('does not treat // @tasks.pinned as a pin, and does not warn', () => {
      const result = parse(withCommentAboveA('    // @tasks.pinned'));
      assertNoPins(result);
      assert.deepEqual(result.warnings, []);
    });

    it('does not treat // @tasks.pin followed by a word as a pin, and does not warn', () => {
      const result = parse(withCommentAboveA('    // @tasks.pin foo'));
      assertNoPins(result);
      assert.deepEqual(result.warnings, []);
    });

    it('does not treat @tasks.pin inside a string as a comment', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    {',
        '      "label": "a",',
        '      "detail": "// @tasks.pin"',
        '    },',
        '    { "label": "b" }',
        '  ]',
        '}',
      );
      const result = parse(text);
      assertNoPins(result);
      assert.deepEqual(result.warnings, []);
    });
  });

  describe('misplaced pins', () => {
    it('ignores a pin with a blank line before the task, with a warning at the comment', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin', '', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
    });

    it('ignores a pin with another comment before the task, with a warning at the pin', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin', '    // a note', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
    });

    it('warns about the upper of two stacked pins and applies the lower one', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin=upper', '    // @tasks.pin=lower', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assert.equal(pinOfA(result)?.name, 'lower');
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
    });

    it('ignores a pin trailing after a task on the same line, with a warning at the comment', () => {
      const line = '    { "label": "a" }, // @tasks.pin';
      const text = lines('{', '  "tasks": [', line, '    { "label": "b" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: line.indexOf('//') }).length, 1);
    });

    it('ignores a pin trailing after the opening bracket of the tasks array', () => {
      const line = '  "tasks": [ // @tasks.pin';
      const text = lines('{', line, '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 1, character: line.indexOf('//') }).length, 1);
    });

    it('ignores a pin above the tasks property, with a warning at the comment', () => {
      const text = lines('{', '  "version": "2.0.0",', '  // @tasks.pin', '  "tasks": [', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 2 }).length, 1);
    });

    it('ignores a pin outside the tasks array even when a task starts on the next line', () => {
      const text = lines('{', '  "version": "2.0.0",', '  // @tasks.pin', '  "tasks": [{ "label": "a" }]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 2 }).length, 1);
    });

    it('ignores a pin after the tasks array', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" }', '  ],', '  // @tasks.pin', '  "version": "2.0.0"', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 4, character: 2 }).length, 1);
    });

    it('ignores a pin after the end of the root object', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" }', '  ]', '}', '// @tasks.pin');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 5, character: 0 }).length, 1);
    });

    it('ignores a pin inside a task object, with a warning at the comment', () => {
      const text = lines('{', '  "tasks": [', '    {', '      // @tasks.pin', '      "label": "a"', '    }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 3, character: 6 }).length, 1);
    });

    it('ignores a pin inside a task object above a nested object', () => {
      const text = lines(
        '{',
        '  "tasks": [',
        '    {',
        '      "label": "a",',
        '      "options":',
        '      // @tasks.pin',
        '      { "statusbar": { "color": "#FF0000" } }',
        '    }',
        '  ]',
        '}',
      );
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 5, character: 6 }).length, 1);
    });

    it('ignores a pin in the folders array of a .code-workspace file', () => {
      const text = lines(
        '{',
        '  "folders": [',
        '    // @tasks.pin',
        '    { "path": "alpha" }',
        '  ],',
        '  "tasks": { "tasks": [{ "label": "a" }] }',
        '}',
      );
      const result = parse(text, { folderKey: WORKSPACE_FOLDER_KEY, kind: 'workspaceFile' });
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
    });

    it('ignores a pin in the root tasks array of a .code-workspace file, warning about both the pin and the array', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin', '    { "label": "a" }', '  ]', '}');
      const result = parse(text, { folderKey: WORKSPACE_FOLDER_KEY, kind: 'workspaceFile' });
      assert.deepEqual(result.entries, []);
      assert.equal(result.warnings.length, 2);
      assert.equal(warningsAt(result.warnings, { line: 1, character: 2 }).length, 1, 'warning at the tasks property');
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1, 'warning at the pin comment');
    });
  });

  describe('block comments', () => {
    it('ignores a /* @tasks.pin */ block comment, with a warning at the comment', () => {
      const result = parse(withCommentAboveA('    /* @tasks.pin */'));
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
    });

    it('ignores a named /* @tasks.pin=name */ block comment, with a warning', () => {
      const result = parse(withCommentAboveA('    /* @tasks.pin=name */'));
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
    });

    it('does not warn about a block comment with @tasks.pinned', () => {
      const result = parse(withCommentAboveA('    /* @tasks.pinned */'));
      assertNoPins(result);
      assert.deepEqual(result.warnings, []);
    });
  });

  describe('pins above skipped elements', () => {
    it('drops a pin above a duplicate label and warns only about the duplicate', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" },', '    // @tasks.pin', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 4, character: 4 }).length, 1);
    });

    it('drops a pin above a task without a label and warns only about the task', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin', '    { "type": "shell" },', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 3, character: 4 }).length, 1);
    });

    it('drops a pin above an element that is not an object and warns only about the element', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin', '    42,', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 3, character: 4 }).length, 1);
    });
  });
});
