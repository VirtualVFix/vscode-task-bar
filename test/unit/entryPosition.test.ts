import * as assert from 'node:assert/strict';
import { findEntryInText } from '../../src/integration/entryPosition';
import { taskId, WORKSPACE_FOLDER_KEY, type ParseResult, type TaskFileSource } from '../../src/model';
import { FOLDER_A, FOLDER_B, lines, source } from './helpers';

const SAVED = lines(
  '{',
  '  "version": "2.0.0",',
  '  "tasks": [',
  '    // @tasks.pin',
  '    {',
  '      "label": "build",',
  '      "type": "shell"',
  '    },',
  '    {',
  '      "label": "test",',
  '      "type": "shell"',
  '    }',
  '  ]',
  '}',
);

/** SAVED with three lines inserted after `"tasks": [`, as an unsaved edit would. */
const EDITED = lines(
  '{',
  '  "version": "2.0.0",',
  '  "tasks": [',
  '    {',
  '      "label": "new", "type": "shell"',
  '    },',
  '    // @tasks.pin',
  '    {',
  '      "label": "build",',
  '      "type": "shell"',
  '    },',
  '    {',
  '      "label": "test",',
  '      "type": "shell"',
  '    }',
  '  ]',
  '}',
);

const buildId = taskId(FOLDER_A.key, 'build');
const testId = taskId(FOLDER_A.key, 'test');

/** 0-based line and character of `needle` in `text`. */
function at(text: string, needle: string): { line: number; character: number } {
  const textLines = text.split('\n');
  const line = textLines.findIndex((l) => l.includes(needle));
  assert.ok(line >= 0, `${JSON.stringify(needle)} should be in the text`);
  return { line, character: (textLines[line] ?? '').indexOf(needle) };
}

describe('findEntryInText', () => {
  it('TB-10: finds the label of a task where it stands in the saved text', () => {
    const found = findEntryInText(SAVED, source(), buildId);
    assert.deepEqual(found?.labelPosition, at(SAVED, '"label": "build"'));
  });

  it('TB-10: finds the label of a task after lines were inserted above it', () => {
    const found = findEntryInText(EDITED, source(), buildId);
    assert.deepEqual(found?.labelPosition, at(EDITED, '"label": "build"'));
  });

  it('TB-10: finds the pin comment of a task after lines were inserted above it', () => {
    const found = findEntryInText(EDITED, source(), buildId);
    assert.deepEqual(found?.pinComment?.position, at(EDITED, '// @tasks.pin'));
  });

  it('TB-10: finds the task by id, not by its index in the file', () => {
    const found = findEntryInText(EDITED, source(), testId);
    assert.deepEqual({ id: found?.id, at: found?.labelPosition }, { id: testId, at: at(EDITED, '"label": "test"') });
  });

  it('returns undefined when the task was removed from the text', () => {
    const removed = SAVED.replace('"label": "build"', '"label": "renamed"');
    assert.equal(findEntryInText(removed, source(), buildId), undefined);
  });

  it('TB-10: returns the task without a pin comment when only the comment was removed', () => {
    const found = findEntryInText(EDITED.replace('    // @tasks.pin\n', ''), source(), buildId);
    assert.deepEqual({ id: found?.id, pinComment: found?.pinComment }, { id: buildId, pinComment: undefined });
  });

  it('returns undefined for the id of the same label in another folder', () => {
    assert.equal(findEntryInText(SAVED, source(), taskId(FOLDER_B.key, 'build')), undefined);
  });

  it('returns undefined for empty text', () => {
    assert.equal(findEntryInText('', source(), buildId), undefined);
  });

  it('TB-10: finds a task in a workspace file', () => {
    const text = lines(
      '{',
      '  "folders": [],',
      '  "tasks": {',
      '    "version": "2.0.0",',
      '    "tasks": [',
      '      // @tasks.pin=ws hello',
      '      { "label": "workspace hello", "type": "shell" }',
      '    ]',
      '  }',
      '}',
    );
    const workspace: TaskFileSource = source({ folderKey: WORKSPACE_FOLDER_KEY, fileUri: 'file:///ws/fixture.code-workspace', kind: 'workspaceFile' });
    const found = findEntryInText(text, workspace, taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'));
    assert.deepEqual(
      { label: found?.labelPosition, pin: found?.pinComment?.position },
      { label: at(text, '"label": "workspace hello"'), pin: at(text, '// @tasks.pin=ws hello') },
    );
  });

  it('TB-10: finds a task while the text has a syntax error elsewhere', () => {
    const broken = EDITED.replace('"label": "new", "type": "shell"', '"label": "new" "type": "shell"');
    const found = findEntryInText(broken, source(), testId);
    assert.deepEqual(found?.labelPosition, at(broken, '"label": "test"'));
  });

  it('TB-10: finds a task in text with CRLF line ends', () => {
    const crlf = EDITED.replace(/\n/g, '\r\n');
    const found = findEntryInText(crlf, source(), buildId);
    assert.deepEqual(found?.labelPosition, at(EDITED, '"label": "build"'));
  });

  it('TB-10: counts characters in UTF-16 units after an emoji, like the editor', () => {
    const text = lines('{', '  "tasks": [', '    { "detail": "🚀 ship", "label": "ship" }', '  ]', '}');
    const found = findEntryInText(text, source(), taskId(FOLDER_A.key, 'ship'));
    assert.deepEqual(found?.labelPosition, at(text, '"label": "ship"'));
  });

  it('TB-10: finds the first of two tasks that share a label, as the parser keeps it', () => {
    const text = lines('{', '  "tasks": [', '    { "label": "twin", "command": "one" },', '    { "label": "twin", "command": "two" }', '  ]', '}');
    const found = findEntryInText(text, source(), taskId(FOLDER_A.key, 'twin'));
    assert.deepEqual(found?.labelPosition, { line: 2, character: 6 });
  });

  it('TB-10: uses the parser it is given', () => {
    const calls: string[] = [];
    const fake = (text: string, given: TaskFileSource): ParseResult => {
      calls.push(text);
      return {
        entries: [
          {
            id: taskId(given.folderKey, 'faked'),
            label: 'faked',
            folderKey: given.folderKey,
            fileUri: given.fileUri,
            index: 0,
            labelPosition: { line: 7, character: 3 },
            hidden: false,
            statusBar: {},
          },
        ],
        warnings: [],
        complete: true,
      };
    };
    const found = findEntryInText('some text', source(), taskId(FOLDER_A.key, 'faked'), fake);
    assert.deepEqual({ calls, at: found?.labelPosition }, { calls: ['some text'], at: { line: 7, character: 3 } });
  });
});
