import * as assert from 'node:assert/strict';
import { parseTree, type Node } from 'jsonc-parser';
import { scanCommentTags, type CommentTagScan } from '../../src/core/commentTags';
import { createLineIndex, type LineIndex } from '../../src/core/text';
import { WORKSPACE_FOLDER_KEY, type ParseResult, type ParseWarning, type PinComment, type Position, type TaskEntry } from '../../src/model';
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
    it('does not treat // @tasks.pinned as a pin, and warns about it as an unknown tag', () => {
      const result = parse(withCommentAboveA('    // @tasks.pinned'));
      assertNoPins(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 2, character: 4 }).length, 1);
    });

    it('does not treat // @tasks.pin followed by a word as a pin, and warns about the missing =', () => {
      const result = parse(withCommentAboveA('    // @tasks.pin foo'));
      assertNoPins(result);
      assert.deepEqual(result.warnings, [{ message: '@tasks.pin ignored: write it with =, like // @tasks.pin=build.', position: { line: 2, character: 4 } }]);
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

    it('applies the upper of two stacked pins and warns about the lower one', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.pin=upper', '    // @tasks.pin=lower', '    { "label": "a" }', '  ]', '}');
      const result = parse(text);
      assert.equal(pinOfA(result)?.name, 'upper');
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, { line: 3, character: 4 }).length, 1);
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

/** The three known comment tags. */
type TagName = 'pin' | 'icon' | 'detail';

const TAGS: readonly TagName[] = ['pin', 'icon', 'detail'];

/** A valid tag of each kind, without the `// `. */
const SAMPLE: Readonly<Record<TagName, string>> = {
  pin: '@tasks.pin=build',
  icon: '@tasks.icon=tools',
  detail: '@tasks.detail=Compiles the app',
};

/** The placement reasons, as the warnings word them. */
const REASON = {
  afterText: 'it comes after other text on its line',
  outside: 'it is outside the tasks array',
  inside: 'it is inside a task',
  notAbove: 'it must be on the line directly above a task',
} as const;

const BLOCK_MESSAGE = 'Comment tags must be line comments, like // @tasks.pin. This block comment is ignored.';
const EMPTY_ICON_MESSAGE = '@tasks.icon ignored: the icon id is empty.';
const EMPTY_DETAIL_MESSAGE = '@tasks.detail ignored: the detail text is empty.';

/** The warning of a tag line that breaks a placement rule. */
function placementMessage(tag: TagName, reason: string): string {
  return `@tasks.${tag} ignored: ${reason}.`;
}

/** The warning of a later repeat of a tag in the same stack. */
function duplicateMessage(tag: TagName): string {
  return `Duplicate @tasks.${tag} ignored. The first valid one in the stack is used.`;
}

/** The warning of `// @tasks.icon <text>` or `// @tasks.detail <text>` written without `=`. */
function missingEqualsMessage(tag: TagName): string {
  const example = { pin: 'build', icon: 'tools', detail: 'Builds the app' }[tag];
  return `@tasks.${tag} ignored: write it with =, like // @tasks.${tag}=${example}.`;
}

/** The warning of an icon value that is not a codicon id. */
function badIconMessage(value: string): string {
  return `@tasks.icon ignored: "${value}" is not a codicon id. Write an id like tools, $(tools) or sync~spin.`;
}

/** The warning of a `@tasks.<word>` line whose word is not a known tag. */
function unknownMessage(word: string): string {
  return `Unknown comment tag @tasks.${word} ignored. Known tags: @tasks.pin, @tasks.icon, @tasks.detail.`;
}

/** A position, at character 4 (the `//` of a four-space indented comment) unless given. */
function at(line: number, character = 4): Position {
  return { line, character };
}

/** A warning with `message` at `position`. */
function warning(message: string, position: Position): ParseWarning {
  return { message, position };
}

/**
 * A tasks.json with `commentLines` from line 2 on, task `a` starting right below them and task `b` after `a`.
 * Each comment line is the full line, indentation included.
 */
function withLinesAboveA(...commentLines: string[]): string {
  return lines('{', '  "tasks": [', ...commentLines, '    {', '      "label": "a"', '    },', '    { "label": "b" }', '  ]', '}');
}

/** The entry of task `a`. */
function entryA(result: ParseResult): TaskEntry {
  return entryByLabel(result.entries, 'a');
}

/** What `tag` set on `entry`, or undefined. */
function tagOf(entry: TaskEntry, tag: TagName): unknown {
  switch (tag) {
    case 'pin':
      return entry.pinComment;
    case 'icon':
      return entry.commentIcon;
    case 'detail':
      return entry.commentDetail;
  }
}

/** Asserts that no entry got any comment tag. */
function assertNoTags(result: ParseResult): void {
  for (const entry of result.entries) {
    for (const tag of TAGS) {
      assert.equal(tagOf(entry, tag), undefined, `${entry.label} has no ${tag} tag`);
    }
  }
}

/** Asserts the warnings exactly: count, order, positions and messages. */
function assertWarnings(result: ParseResult, expected: readonly ParseWarning[]): void {
  assert.deepEqual(defined(result.warnings), expected);
}

/** The icon task `a` gets from `// @tasks.icon=<value>` right above it. */
function iconFrom(value: string): ParseResult {
  return parse(withLinesAboveA(`    // @tasks.icon=${value}`));
}

/** Every order of `items`. */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) {
    return [[...items]];
  }
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

describe('comment tags', () => {
  describe('each tag alone', () => {
    it('reads the icon of // @tasks.icon=<id>', () => {
      assert.deepEqual(defined(entryA(iconFrom('tools')).commentIcon), { id: 'tools' });
    });

    it('adds no warning for a valid icon tag', () => {
      assertWarnings(iconFrom('tools'), []);
    });

    it('does not pin a task that has only an icon tag', () => {
      assert.equal(entryA(iconFrom('tools')).pinComment, undefined);
    });

    it('sets no detail from an icon tag', () => {
      assert.equal(entryA(iconFrom('tools')).commentDetail, undefined);
    });

    it('reads the detail of // @tasks.detail=<text>', () => {
      assert.equal(entryA(parse(withLinesAboveA('    // @tasks.detail=Compiles the app with esbuild'))).commentDetail, 'Compiles the app with esbuild');
    });

    it('adds no warning for a valid detail tag', () => {
      assertWarnings(parse(withLinesAboveA('    // @tasks.detail=Compiles the app')), []);
    });

    it('does not pin a task that has only a detail tag', () => {
      assert.equal(entryA(parse(withLinesAboveA('    // @tasks.detail=Compiles the app'))).pinComment, undefined);
    });

    it('sets no icon from a detail tag', () => {
      assert.equal(entryA(parse(withLinesAboveA('    // @tasks.detail=Compiles the app'))).commentIcon, undefined);
    });

    it('sets neither icon nor detail from a pin alone', () => {
      const entry = entryA(parse(withLinesAboveA('    // @tasks.pin=build')));
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.commentDetail, undefined);
    });

    it('gives the tags to the task right below them only', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin', '    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app'));
      const b = entryByLabel(result.entries, 'b');
      for (const tag of TAGS) {
        assert.equal(tagOf(b, tag), undefined, `b has no ${tag} tag`);
      }
    });

    it('allows the same tag above two different tasks', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.icon=tools', '    { "label": "a" },', '    // @tasks.icon=beaker', '    { "label": "b" }', '  ]', '}');
      const result = parse(text);
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assert.deepEqual(defined(entryByLabel(result.entries, 'b').commentIcon), { id: 'beaker' });
      assertWarnings(result, []);
    });

    it('reads the tags of a hidden task', () => {
      const text = lines('{', '  "tasks": [', '    // @tasks.icon=tools', '    // @tasks.detail=Secret', '    { "label": "a", "hide": true }', '  ]', '}');
      const entry = entryA(parse(text));
      assert.equal(entry.hidden, true);
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assert.equal(entry.commentDetail, 'Secret');
    });
  });

  describe('stacks', () => {
    for (const order of permutations(TAGS)) {
      it(`applies a stack of pin, icon and detail written in the order ${order.join(', ')}`, () => {
        const result = parse(withLinesAboveA(...order.map((tag) => `    // ${SAMPLE[tag]}`)));
        const entry = entryA(result);
        assert.deepEqual(defined(entry.pinComment), { name: 'build', position: at(2 + order.indexOf('pin')) });
        assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
        assert.equal(entry.commentDetail, 'Compiles the app');
        assertWarnings(result, []);
      });
    }

    for (const order of permutations<TagName>(['icon', 'detail'])) {
      it(`applies a stack of icon and detail without a pin, in the order ${order.join(', ')}`, () => {
        const result = parse(withLinesAboveA(...order.map((tag) => `    // ${SAMPLE[tag]}`)));
        const entry = entryA(result);
        assert.equal(entry.pinComment, undefined);
        assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
        assert.equal(entry.commentDetail, 'Compiles the app');
        assertWarnings(result, []);
      });
    }

    it('applies a bare pin in a stack, with no name', () => {
      const entry = entryA(parse(withLinesAboveA('    // @tasks.pin', '    // @tasks.icon=tools')));
      assert.deepEqual(defined(entry.pinComment), { position: at(2) });
    });

    it('gives a stack above two tasks on one line to the first of them', () => {
      const result = parse(lines('{', '  "tasks": [', '    // @tasks.icon=tools', '    { "label": "a" }, { "label": "b" }', '  ]', '}'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assert.equal(entryByLabel(result.entries, 'b').commentIcon, undefined);
      assertWarnings(result, []);
    });

    it('accepts a plain comment above the whole stack', () => {
      const result = parse(withLinesAboveA('    // Builds the app.', '    // @tasks.pin=build', '    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.pinComment?.name, 'build');
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, []);
    });

    it('accepts a block comment above the whole stack', () => {
      const result = parse(withLinesAboveA('    /* Builds the app. */', '    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, []);
    });

    it('accepts tag lines with different indentation in one stack', () => {
      const result = parse(withLinesAboveA('  // @tasks.icon=tools', '\t// @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, []);
    });

    it('accepts tag lines without a space after //', () => {
      const result = parse(withLinesAboveA('    //@tasks.icon=tools', '    //@tasks.detail=Compiles the app'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assert.equal(entryA(result).commentDetail, 'Compiles the app');
    });

    it('keeps applying the other tags of a stack when one icon value is invalid', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // @tasks.icon=Bad', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.pinComment?.name, 'build');
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, [warning(badIconMessage('Bad'), at(3))]);
    });

    it('keeps applying the other tags of a stack when the detail is empty', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=', '    // @tasks.icon=tools'));
      const entry = entryA(result);
      assert.equal(entry.commentDetail, undefined);
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assertWarnings(result, [warning(EMPTY_DETAIL_MESSAGE, at(2))]);
    });
  });

  describe('broken stacks', () => {
    it('warns about the tag above a blank line in the stack and applies the tag below it', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '', '    // @tasks.pin=build'));
      const entry = entryA(result);
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.pinComment?.name, 'build');
      assertWarnings(result, [warning(placementMessage('icon', REASON.notAbove), at(2))]);
    });

    it('warns about the tag above a plain comment in the stack and applies the tag below it', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // a note', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.pinComment, undefined);
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, [warning(placementMessage('pin', REASON.notAbove), at(2))]);
    });

    it('warns about the tag above a block comment in the stack and applies the tag below it', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=Compiles the app', '    /* a note */', '    // @tasks.icon=tools'));
      const entry = entryA(result);
      assert.equal(entry.commentDetail, undefined);
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assertWarnings(result, [warning(placementMessage('detail', REASON.notAbove), at(2))]);
    });

    it('warns about every tag above the break, each at its own comment', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin', '    // @tasks.icon=tools', '', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.pinComment, undefined);
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, [warning(placementMessage('pin', REASON.notAbove), at(2)), warning(placementMessage('icon', REASON.notAbove), at(3))]);
    });

    it('ignores the whole stack when a blank line separates it from the task', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app', ''));
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('icon', REASON.notAbove), at(2)), warning(placementMessage('detail', REASON.notAbove), at(3))]);
    });

    it('ignores the whole stack when a plain comment separates it from the task', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin', '    // @tasks.icon=tools', '    // a note'));
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('pin', REASON.notAbove), at(2)), warning(placementMessage('icon', REASON.notAbove), at(3))]);
    });

    it('ignores the whole stack when a block comment separates it from the task', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=Compiles the app', '    /* a note */'));
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('detail', REASON.notAbove), at(2))]);
    });

    it('does not break a stack with // @tasks.pin followed by a word, and warns about the missing =', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.pin foo'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assert.equal(entryA(result).pinComment, undefined);
      assertWarnings(result, [warning(missingEqualsMessage('pin'), at(3))]);
    });

    it('does not break a stack with an unknown tag followed by a word, and warns about the unknown tag', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // @tasks.icn tools'));
      assert.equal(entryA(result).pinComment?.name, 'build');
      assertWarnings(result, [warning(unknownMessage('icn'), at(3))]);
    });

    it('does not break a stack with // @tasks.icon:tools, and warns about the missing =', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // @tasks.icon:tools'));
      assert.equal(entryA(result).pinComment?.name, 'build');
      assert.equal(entryA(result).commentIcon, undefined);
      assertWarnings(result, [warning(missingEqualsMessage('icon'), at(3))]);
    });

    it('gives placement warnings, not duplicate warnings, to repeated tags above a break', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.icon=beaker', ''));
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('icon', REASON.notAbove), at(2)), warning(placementMessage('icon', REASON.notAbove), at(3))]);
    });

    it('warns about a stack after the last task, above the closing bracket', () => {
      const text = lines('{', '  "tasks": [', '    { "label": "a" }', '    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app', '  ]', '}');
      const result = parse(text);
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('icon', REASON.notAbove), at(3)), warning(placementMessage('detail', REASON.notAbove), at(4))]);
    });
  });

  describe('placement rules for every tag', () => {
    for (const tag of TAGS) {
      describe(`@tasks.${tag}`, () => {
        it('ignores it after a task on the same line, with the text-before warning', () => {
          const line = `    { "label": "a" }, // ${SAMPLE[tag]}`;
          const result = parse(lines('{', '  "tasks": [', line, '    { "label": "b" }', '  ]', '}'));
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.afterText), at(2, line.indexOf('//')))]);
        });

        it('ignores it after the opening bracket of the tasks array, with the text-before warning', () => {
          const line = `  "tasks": [ // ${SAMPLE[tag]}`;
          const result = parse(lines('{', line, '    { "label": "a" }', '  ]', '}'));
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.afterText), at(1, line.indexOf('//')))]);
        });

        it('ignores it above the tasks property, with the outside warning', () => {
          const result = parse(lines('{', '  "version": "2.0.0",', `  // ${SAMPLE[tag]}`, '  "tasks": [', '    { "label": "a" }', '  ]', '}'));
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.outside), at(2, 2))]);
        });

        it('ignores it after the end of the root object, with the outside warning', () => {
          const result = parse(lines('{', '  "tasks": [', '    { "label": "a" }', '  ]', '}', `// ${SAMPLE[tag]}`));
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.outside), at(5, 0))]);
        });

        it('ignores it in the folders array of a .code-workspace file, with the outside warning', () => {
          const text = lines('{', '  "folders": [', `    // ${SAMPLE[tag]}`, '    { "path": "alpha" }', '  ],', '  "tasks": { "tasks": [{ "label": "a" }] }', '}');
          const result = parse(text, { folderKey: WORKSPACE_FOLDER_KEY, kind: 'workspaceFile' });
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.outside), at(2))]);
        });

        it('ignores it inside a task object, with the inside warning', () => {
          const result = parse(lines('{', '  "tasks": [', '    {', `      // ${SAMPLE[tag]}`, '      "label": "a"', '    }', '  ]', '}'));
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.inside), at(3, 6))]);
        });

        it('ignores it with a blank line before the task, with the directly-above warning', () => {
          const result = parse(withLinesAboveA(`    // ${SAMPLE[tag]}`, ''));
          assertNoTags(result);
          assertWarnings(result, [warning(placementMessage(tag, REASON.notAbove), at(2))]);
        });

        it('ignores it as a block comment, with the line-comment warning', () => {
          const result = parse(withLinesAboveA(`    /* ${SAMPLE[tag]} */`));
          assertNoTags(result);
          assertWarnings(result, [warning(BLOCK_MESSAGE, at(2))]);
        });
      });
    }
  });

  describe('block comments', () => {
    it('warns about a multi-line block comment that holds a detail tag', () => {
      const result = parse(withLinesAboveA('    /*', '     * @tasks.detail=Compiles the app', '     */'));
      assertNoTags(result);
      assertWarnings(result, [warning(BLOCK_MESSAGE, at(2))]);
    });

    it('warns once about a block comment that holds several tags', () => {
      const result = parse(withLinesAboveA('    /* @tasks.pin @tasks.icon=tools @tasks.detail=x */'));
      assertNoTags(result);
      assertWarnings(result, [warning(BLOCK_MESSAGE, at(2))]);
    });

    it('warns about a bare /* @tasks.icon */ block comment', () => {
      assertWarnings(parse(withLinesAboveA('    /* @tasks.icon */')), [warning(BLOCK_MESSAGE, at(2))]);
    });

    it('does not warn about a block comment with @tasks.iconic or @tasks.details', () => {
      assertWarnings(parse(withLinesAboveA('    /* @tasks.iconic @tasks.details */')), []);
    });

    it('does not warn about a block comment with an unknown tag', () => {
      assertWarnings(parse(withLinesAboveA('    /* @tasks.icn=tools */')), []);
    });

    it('warns about a block comment inside a stack and about the tag it cuts off', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin', '    /* @tasks.icon=tools */', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.pinComment, undefined);
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, [warning(placementMessage('pin', REASON.notAbove), at(2)), warning(BLOCK_MESSAGE, at(3))]);
    });

    it('words the block comment warning of a pin like the other tags', () => {
      assertWarnings(parse(withLinesAboveA('    /* @tasks.pin */')), [warning(BLOCK_MESSAGE, at(2))]);
    });
  });

  describe('duplicates', () => {
    it('keeps the first of two pins and warns about the second', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=upper', '    // @tasks.pin=lower'));
      assert.deepEqual(defined(entryA(result).pinComment), { name: 'upper', position: at(2) });
      assertWarnings(result, [warning(duplicateMessage('pin'), at(3))]);
    });

    it('keeps a bare first pin over a named second one', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin', '    // @tasks.pin=lower'));
      assert.deepEqual(defined(entryA(result).pinComment), { position: at(2) });
      assertWarnings(result, [warning(duplicateMessage('pin'), at(3))]);
    });

    it('keeps the first of two icons and warns about the second', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.icon=beaker'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assertWarnings(result, [warning(duplicateMessage('icon'), at(3))]);
    });

    it('keeps the first of two details and warns about the second', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=first', '    // @tasks.detail=second'));
      assert.equal(entryA(result).commentDetail, 'first');
      assertWarnings(result, [warning(duplicateMessage('detail'), at(3))]);
    });

    it('finds a duplicate with another tag between the two', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.pin', '    // @tasks.icon=beaker'));
      const entry = entryA(result);
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assert.ok(entry.pinComment);
      assertWarnings(result, [warning(duplicateMessage('icon'), at(4))]);
    });

    it('warns about every later repeat of a tag', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=first', '    // @tasks.detail=second', '    // @tasks.detail=third'));
      assert.equal(entryA(result).commentDetail, 'first');
      assertWarnings(result, [warning(duplicateMessage('detail'), at(3)), warning(duplicateMessage('detail'), at(4))]);
    });

    it('uses a valid second icon after an invalid first one, warning only about the first', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=Bad', '    // @tasks.icon=tools'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assertWarnings(result, [warning(badIconMessage('Bad'), at(2))]);
    });

    it('uses a valid second detail after an empty first one, warning only about the first', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=', '    // @tasks.detail=second'));
      assert.equal(entryA(result).commentDetail, 'second');
      assertWarnings(result, [warning(EMPTY_DETAIL_MESSAGE, at(2))]);
    });

    it('gives an invalid later icon its value warning and keeps the first icon', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.icon=Bad'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assertWarnings(result, [warning(badIconMessage('Bad'), at(3))]);
    });
  });

  describe('unknown tags', () => {
    it('warns about // @tasks.icn, naming the known tags', () => {
      const result = parse(withLinesAboveA('    // @tasks.icn=tools'));
      assertNoTags(result);
      assertWarnings(result, [warning(unknownMessage('icn'), at(2))]);
    });

    it('warns about // @tasks.pinned, naming the known tags', () => {
      const result = parse(withLinesAboveA('    // @tasks.pinned'));
      assertNoTags(result);
      assertWarnings(result, [warning(unknownMessage('pinned'), at(2))]);
    });

    it('treats a tag name in another case, like @tasks.Icon, as unknown', () => {
      const result = parse(withLinesAboveA('    // @tasks.Icon=tools'));
      assertNoTags(result);
      assertWarnings(result, [warning(unknownMessage('Icon'), at(2))]);
    });

    it('does not break the stack with an unknown tag in the middle', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // @tasks.icn=tools', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.pinComment?.name, 'build');
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, [warning(unknownMessage('icn'), at(3))]);
    });

    it('does not break the stack with an unknown tag right above the task', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=tools', '    // @tasks.pinned'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assertWarnings(result, [warning(unknownMessage('pinned'), at(3))]);
    });

    it('gives an unknown tag outside the tasks array only the unknown-tag warning', () => {
      const result = parse(lines('{', '  "version": "2.0.0",', '  // @tasks.icn=tools', '  "tasks": [', '    { "label": "a" }', '  ]', '}'));
      assertWarnings(result, [warning(unknownMessage('icn'), at(2, 2))]);
    });

    it('gives an unknown tag after text on its line only the unknown-tag warning', () => {
      const line = '    { "label": "a" }, // @tasks.icn=tools';
      const result = parse(lines('{', '  "tasks": [', line, '    { "label": "b" }', '  ]', '}'));
      assertWarnings(result, [warning(unknownMessage('icn'), at(2, line.indexOf('//')))]);
    });

    it('gives an unknown tag inside a task only the unknown-tag warning', () => {
      const result = parse(lines('{', '  "tasks": [', '    {', '      // @tasks.icn=tools', '      "label": "a"', '    }', '  ]', '}'));
      assertWarnings(result, [warning(unknownMessage('icn'), at(3, 6))]);
    });

    it('gives an unknown tag above a blank line only the unknown-tag warning', () => {
      assertWarnings(parse(withLinesAboveA('    // @tasks.icn=tools', '')), [warning(unknownMessage('icn'), at(2))]);
    });

    it('does not treat a bare // @tasks. as a tag', () => {
      assertWarnings(parse(withLinesAboveA('    // @tasks.')), []);
    });
  });

  describe('icon values', () => {
    it('accepts a bare id', () => {
      assert.deepEqual(defined(entryA(iconFrom('tools')).commentIcon), { id: 'tools' });
    });

    it('accepts an id wrapped in $( ) and stores it without the wrapper', () => {
      const result = iconFrom('$(tools)');
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assertWarnings(result, []);
    });

    it('accepts a ~spin suffix and keeps it in the id', () => {
      const result = iconFrom('tools~spin');
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools~spin' });
      assertWarnings(result, []);
    });

    it('accepts a wrapped id with a ~spin suffix', () => {
      const result = iconFrom('$(tools~spin)');
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools~spin' });
      assertWarnings(result, []);
    });

    it('accepts ids with hyphens and digits', () => {
      for (const id of ['git-pull-request', 'debug-step-into', 'layers-dot', 'chevron-up', 'h2']) {
        assert.deepEqual(defined(entryA(iconFrom(id)).commentIcon), { id }, id);
      }
    });

    it('does not check the id against a list of codicons', () => {
      const result = iconFrom('not-a-real-icon-123');
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'not-a-real-icon-123' });
      assertWarnings(result, []);
    });

    it('stores the icon without a color', () => {
      const icon = entryA(iconFrom('tools')).commentIcon;
      assert.ok(icon);
      assert.equal('color' in icon, false);
    });

    it('allows spaces around = and trims the id', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon  =   tools   '));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools' });
      assertWarnings(result, []);
    });

    it('allows spaces around a wrapped id', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon = $(tools~spin) '));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'tools~spin' });
      assertWarnings(result, []);
    });

    it('rejects an empty id, with the empty-id warning', () => {
      const result = iconFrom('');
      assert.equal(entryA(result).commentIcon, undefined);
      assertWarnings(result, [warning(EMPTY_ICON_MESSAGE, at(2))]);
    });

    it('rejects a blank id, with the empty-id warning', () => {
      const result = iconFrom('   ');
      assert.equal(entryA(result).commentIcon, undefined);
      assertWarnings(result, [warning(EMPTY_ICON_MESSAGE, at(2))]);
    });

    it('rejects // @tasks.icon without =, with the empty-id warning', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon'));
      assert.equal(entryA(result).commentIcon, undefined);
      assertWarnings(result, [warning(EMPTY_ICON_MESSAGE, at(2))]);
    });

    it('gives // @tasks.icon with only trailing spaces the empty-id warning, not the missing-= warning', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon   '));
      assert.equal(entryA(result).commentIcon, undefined);
      assertWarnings(result, [warning(EMPTY_ICON_MESSAGE, at(2))]);
    });

    it('uses a valid second icon after a first // @tasks.icon tools, warning only about the missing =', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon tools', '    // @tasks.icon=beaker'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'beaker' });
      assertWarnings(result, [warning(missingEqualsMessage('icon'), at(2))]);
    });

    it('ignores // @tasks.icon followed by a word without =, with the missing-= warning', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon tools'));
      assertNoTags(result);
      assertWarnings(result, [warning(missingEqualsMessage('icon'), at(2))]);
    });

    it('does not break a stack with // @tasks.icon tools, and the pin above still applies', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // @tasks.icon tools'));
      assert.equal(entryA(result).pinComment?.name, 'build');
      assert.equal(entryA(result).commentIcon, undefined);
      assertWarnings(result, [warning(missingEqualsMessage('icon'), at(3))]);
    });

    it('gives a misplaced // @tasks.icon tools the placement warning, not the missing-= warning', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon tools', ''));
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('icon', REASON.notAbove), at(2))]);
    });

    it('warns about the missing = of // @tasks.icon tools after a valid icon, keeping the valid one', () => {
      const result = parse(withLinesAboveA('    // @tasks.icon=beaker', '    // @tasks.icon tools'));
      assert.deepEqual(defined(entryA(result).commentIcon), { id: 'beaker' });
      assertWarnings(result, [warning(missingEqualsMessage('icon'), at(3))]);
    });

    it('warns about // @tasks.icn foo as an unknown tag and about // @tasks.pin foo as a missing =', () => {
      assertWarnings(parse(withLinesAboveA('    // @tasks.icn foo')), [warning(unknownMessage('icn'), at(2))]);
      const pinFoo = parse(withLinesAboveA('    // @tasks.pin foo'));
      assert.equal(entryA(pinFoo).pinComment, undefined);
      assertWarnings(pinFoo, [warning(missingEqualsMessage('pin'), at(2))]);
    });

    const badIds: readonly [string, string][] = [
      ['an id with a space', 'tools icon'],
      ['an uppercase id', 'Tools'],
      ['an id with an underscore', 'my_tools'],
      ['an id with a dot', 'tools.dark'],
      ['an id with punctuation', 'tools!'],
      ['an id with non-ASCII letters', 'tööls'],
      ['an emoji', '🚀'],
      ['a modifier other than ~spin', 'tools~pulse'],
      ['a doubled ~spin', 'tools~spin~spin'],
      ['a ~spin with no id', '~spin'],
      ['an unclosed $( wrapper', '$(tools'],
      ['a wrapper with no $', '(tools)'],
      ['a codicon label with text after it', '$(tools) build'],
      ['an empty $() wrapper', '$()'],
      ['an uppercase wrapped id', '$(Tools)'],
      ['a wrapped id with a space', '$(tools icon)'],
      ['a wrapper inside a wrapper', '$($(tools))'],
    ];
    for (const [what, value] of badIds) {
      it(`rejects ${what}, with the not-a-codicon warning`, () => {
        const result = iconFrom(value);
        assert.equal(entryA(result).commentIcon, undefined);
        assertWarnings(result, [warning(badIconMessage(value), at(2))]);
      });
    }
  });

  describe('detail values', () => {
    /** The detail task `a` gets from `commentLine` right above it. */
    function detailFrom(commentLine: string): ParseResult {
      return parse(withLinesAboveA(commentLine));
    }

    it('takes the rest of the line', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail=Compiles the app with esbuild')).commentDetail, 'Compiles the app with esbuild');
    });

    it('allows spaces around = and trims the text', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail  =   Compiles the app   ')).commentDetail, 'Compiles the app');
    });

    it('keeps the spaces inside the text', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail=a  b   c')).commentDetail, 'a  b   c');
    });

    it('keeps an = inside the text', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail=mode = release')).commentDetail, 'mode = release');
    });

    it('keeps an = at the start of the text', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail==x')).commentDetail, '=x');
    });

    it('keeps // and @tasks. inside the text as written', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail=see https://example.test // @tasks.pin')).commentDetail, 'see https://example.test // @tasks.pin');
    });

    it('keeps $(icon) syntax inside the text as written', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail=Builds $(tools) fast')).commentDetail, 'Builds $(tools) fast');
    });

    it('keeps a unicode text as written', () => {
      assert.equal(entryA(detailFrom('    // @tasks.detail=Собирает проект 🚀')).commentDetail, 'Собирает проект 🚀');
    });

    it('rejects an empty text, with the empty-detail warning', () => {
      const result = detailFrom('    // @tasks.detail=');
      assert.equal(entryA(result).commentDetail, undefined);
      assertWarnings(result, [warning(EMPTY_DETAIL_MESSAGE, at(2))]);
    });

    it('rejects a blank text, with the empty-detail warning', () => {
      const result = detailFrom('    // @tasks.detail =    ');
      assert.equal(entryA(result).commentDetail, undefined);
      assertWarnings(result, [warning(EMPTY_DETAIL_MESSAGE, at(2))]);
    });

    it('rejects // @tasks.detail without =, with the empty-detail warning', () => {
      const result = detailFrom('    // @tasks.detail');
      assert.equal(entryA(result).commentDetail, undefined);
      assertWarnings(result, [warning(EMPTY_DETAIL_MESSAGE, at(2))]);
    });

    it('gives // @tasks.detail with only trailing spaces the empty-detail warning, not the missing-= warning', () => {
      const result = detailFrom('    // @tasks.detail   ');
      assert.equal(entryA(result).commentDetail, undefined);
      assertWarnings(result, [warning(EMPTY_DETAIL_MESSAGE, at(2))]);
    });

    it('uses a valid second detail after a first // @tasks.detail Builds the app, warning only about the missing =', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail Builds the app', '    // @tasks.detail=second'));
      assert.equal(entryA(result).commentDetail, 'second');
      assertWarnings(result, [warning(missingEqualsMessage('detail'), at(2))]);
    });

    it('ignores // @tasks.detail followed by a word without =, with the missing-= warning', () => {
      const result = detailFrom('    // @tasks.detail Builds the app');
      assertNoTags(result);
      assertWarnings(result, [warning(missingEqualsMessage('detail'), at(2))]);
    });

    it('does not break a stack with // @tasks.detail Builds the app, and the pin above still applies', () => {
      const result = parse(withLinesAboveA('    // @tasks.pin=build', '    // @tasks.detail Builds the app'));
      assert.equal(entryA(result).pinComment?.name, 'build');
      assert.equal(entryA(result).commentDetail, undefined);
      assertWarnings(result, [warning(missingEqualsMessage('detail'), at(3))]);
    });

    it('gives a misplaced // @tasks.detail Builds the app the placement warning, not the missing-= warning', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail Builds the app', ''));
      assertNoTags(result);
      assertWarnings(result, [warning(placementMessage('detail', REASON.notAbove), at(2))]);
    });

    it('warns about the missing = of // @tasks.detail Builds the app after a valid detail, keeping the valid one', () => {
      const result = parse(withLinesAboveA('    // @tasks.detail=Compiles', '    // @tasks.detail Builds the app'));
      assert.equal(entryA(result).commentDetail, 'Compiles');
      assertWarnings(result, [warning(missingEqualsMessage('detail'), at(3))]);
    });
  });

  describe('tags above skipped elements', () => {
    const STACK = ['    // @tasks.pin=build', '    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app'];

    it('drops a stack above a duplicate label and warns only about the duplicate', () => {
      const result = parse(lines('{', '  "tasks": [', '    { "label": "a" },', ...STACK, '    { "label": "a" }', '  ]', '}'));
      assertNoTags(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, at(6)).length, 1);
    });

    it('drops a stack above a task without a label and warns only about the task', () => {
      const result = parse(lines('{', '  "tasks": [', ...STACK, '    { "type": "shell" },', '    { "label": "a" }', '  ]', '}'));
      assertNoTags(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, at(5)).length, 1);
    });

    it('drops a stack above an element that is not an object and warns only about the element', () => {
      const result = parse(lines('{', '  "tasks": [', ...STACK, '    42,', '    { "label": "a" }', '  ]', '}'));
      assertNoTags(result);
      assert.equal(result.warnings.length, 1);
      assert.equal(warningsAt(result.warnings, at(5)).length, 1);
    });
  });

  describe('line endings and file kinds', () => {
    /** The full stack above task `a`, lines joined with `\r\n`. */
    function crlfText(...commentLines: string[]): string {
      return ['{', '  "tasks": [', ...commentLines, '    {', '      "label": "a"', '    }', '  ]', '}'].join('\r\n');
    }

    it('reads a full stack with CRLF line endings, without a trailing \\r in the values', () => {
      const result = parse(crlfText('    // @tasks.pin=build', '    // @tasks.icon=tools', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.deepEqual(defined(entry.pinComment), { name: 'build', position: at(2) });
      assert.deepEqual(defined(entry.commentIcon), { id: 'tools' });
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, []);
    });

    it('finds a blank line in a stack with CRLF line endings', () => {
      const result = parse(crlfText('    // @tasks.icon=tools', '', '    // @tasks.detail=Compiles the app'));
      const entry = entryA(result);
      assert.equal(entry.commentIcon, undefined);
      assert.equal(entry.commentDetail, 'Compiles the app');
      assertWarnings(result, [warning(placementMessage('icon', REASON.notAbove), at(2))]);
    });

    it('warns at the right position about a bad icon with CRLF line endings', () => {
      const result = parse(crlfText('    // @tasks.detail=Compiles the app', '    // @tasks.icon=Bad'));
      assertWarnings(result, [warning(badIconMessage('Bad'), at(3))]);
    });

    it('reads a full stack in the tasks.tasks array of a .code-workspace file', () => {
      const text = lines(
        '{',
        '  "folders": [{ "path": "alpha" }],',
        '  "tasks": {',
        '    "tasks": [',
        '      // @tasks.detail=Says hello',
        '      // @tasks.icon=$(rocket)',
        '      // @tasks.pin=ws',
        '      {',
        '        "label": "a"',
        '      }',
        '    ]',
        '  }',
        '}',
      );
      const result = parse(text, { folderKey: WORKSPACE_FOLDER_KEY, kind: 'workspaceFile' });
      const entry = entryA(result);
      assert.deepEqual(defined(entry.pinComment), { name: 'ws', position: at(6, 6) });
      assert.deepEqual(defined(entry.commentIcon), { id: 'rocket' });
      assert.equal(entry.commentDetail, 'Says hello');
      assertWarnings(result, []);
    });

    it('puts the warning at the start of the // with tab indentation', () => {
      const result = parse(withLinesAboveA('\t\t// @tasks.icon=Bad'));
      assertWarnings(result, [warning(badIconMessage('Bad'), at(2, 2))]);
    });
  });
});

/** What one scan cost, in reads and lookups a test can count without timing anything. */
interface ScanCost {
  operations: number;
  scan: CommentTagScan;
}

/**
 * Runs `scanCommentTags` on `text` and counts its work: reads of the task array, its elements and their fields
 * (through proxies), calls to the line index, and Map and Set lookups made while it runs.
 */
function countScan(text: string): ScanCost {
  const root = parseTree(text, [], { allowTrailingComma: true, disallowComments: false });
  const tasksArray = root?.children?.find((property) => property.children?.[0]?.value === 'tasks')?.children?.[1];
  assert.ok(tasksArray?.type === 'array', 'the test text has a tasks array');
  let operations = 0;
  const count = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(object, key, receiver): unknown {
        operations++;
        return Reflect.get(object, key, receiver) as unknown;
      },
    });
  const countedElements = count((tasksArray.children ?? []).map((element) => count(element)));
  const countedArray = new Proxy(tasksArray, {
    get(object, key, receiver): unknown {
      operations++;
      return key === 'children' ? countedElements : (Reflect.get(object, key, receiver) as unknown);
    },
  }) as Node;
  const realLines = createLineIndex(text);
  const countedLines: LineIndex = {
    positionAt(offset) {
      operations++;
      return realLines.positionAt(offset);
    },
    lineStart(line) {
      operations++;
      return realLines.lineStart(line);
    },
  };

  // The originals are put back below and called with their own `this`.
  const mapGet = Map.prototype.get;
  const mapHas = Map.prototype.has;
  const setHas = Set.prototype.has;
  Map.prototype.get = function countedGet(this: Map<unknown, unknown>, key: unknown): unknown {
    operations++;
    return mapGet.call(this, key);
  };
  Map.prototype.has = function countedHas(this: Map<unknown, unknown>, key: unknown): boolean {
    operations++;
    return mapHas.call(this, key);
  };
  Set.prototype.has = function countedHas(this: Set<unknown>, key: unknown): boolean {
    operations++;
    return setHas.call(this, key);
  };
  let scan: CommentTagScan;
  try {
    scan = scanCommentTags(text, countedLines, countedArray);
  } finally {
    Map.prototype.get = mapGet;
    Map.prototype.has = mapHas;
    Set.prototype.has = setHas;
  }
  return { operations, scan };
}

/** A tasks.json with `count` tasks, each with a `// @tasks.pin` line right above it. */
function pinnedTasks(count: number): string {
  const body: string[] = [];
  for (let i = 0; i < count; i++) {
    body.push('    // @tasks.pin', `    { "label": "task ${i}" }${i < count - 1 ? ',' : ''}`);
  }
  return lines('{', '  "tasks": [', ...body, '  ]', '}');
}

/** A tasks.json with one task under a stack of `height` tag lines that cycle through pin, icon and detail. */
function tallStack(height: number): string {
  const cycle = ['    // @tasks.pin', '    // @tasks.icon=tools', '    // @tasks.detail=Builds'];
  const stack = Array.from({ length: height }, (_, i) => cycle[i % cycle.length] ?? '');
  return lines('{', '  "tasks": [', ...stack, '    { "label": "a" }', '  ]', '}');
}

/** Upper bound on cost(2n) / cost(n). Linear work doubles, n log n stays near 2.2, quadratic work nears 4. */
const MAX_GROWTH = 3;

describe('comment tag scan cost', () => {
  const small = 400;

  it('TB-12: scans the element ranges in roughly linear work as tagged tasks double', () => {
    const atN = countScan(pinnedTasks(small));
    const at2N = countScan(pinnedTasks(small * 2));
    assert.equal(atN.scan.tags.size, small, 'every task got its pin');
    assert.equal(at2N.scan.tags.size, small * 2, 'every task got its pin');
    const ratio = at2N.operations / atN.operations;
    assert.ok(ratio < MAX_GROWTH, `work grew ${ratio.toFixed(2)}x (${atN.operations} -> ${at2N.operations}) when tagged tasks doubled`);
  });

  it('TB-12: walks a tag stack in roughly linear work as the stack doubles', () => {
    const atN = countScan(tallStack(small));
    const at2N = countScan(tallStack(small * 2));
    assert.deepEqual([...atN.scan.tags.keys()], [0], 'the whole stack belongs to the one task');
    assert.deepEqual([...at2N.scan.tags.keys()], [0], 'the whole stack belongs to the one task');
    const ratio = at2N.operations / atN.operations;
    assert.ok(ratio < MAX_GROWTH, `work grew ${ratio.toFixed(2)}x (${atN.operations} -> ${at2N.operations}) when the stack doubled`);
  });

  it('TB-12: keeps placements and warnings when the scan is counted', () => {
    const text = lines(
      '{',
      '  "tasks": [',
      '    // @tasks.pin',
      '    { "label": "a",',
      '      // @tasks.pin',
      '      "type": "shell" },',
      '    // @tasks.icon=tools',
      '',
      '    { "label": "b" }',
      '  ]',
      '}',
    );
    const { scan } = countScan(text);
    assert.deepEqual([...scan.tags.keys()], [0]);
    assert.deepEqual(
      scan.warnings.map((w) => w.position),
      [
        { line: 4, character: 6 },
        { line: 6, character: 4 },
      ],
    );
  });
});
