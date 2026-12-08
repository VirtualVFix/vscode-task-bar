// Checks the JSON schemas the extension contributes for tasks.json and .code-workspace files against the runtime.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parseTaskFile } from '../../src/core/parse';
import { buildView } from '../../src/core/view';
import { WORKSPACE_FOLDER_KEY, type TaskEntry, type TaskFileSource } from '../../src/model';
import { FOLDER_A, labels, makeInput, WORKSPACE } from './helpers';

const SCHEMA_DIR = path.resolve(__dirname, '../../../schemas');

/** The schema files the extension contributes, by file name. */
const SCHEMA_FILES = ['tasks.schema.json', 'code-workspace.schema.json'] as const;

/** A property schema, such as `hide`, and the path that led to it. */
interface FoundHide {
  where: string;
  schema: Record<string, unknown>;
}

/** Whether `value` is a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The parsed schema file `name`, read fresh. */
function readSchema(name: string): unknown {
  return JSON.parse(readFileSync(path.join(SCHEMA_DIR, name), 'utf8')) as unknown;
}

/** The node a JSON pointer like `/definitions/tasks` points to in `document`. */
function resolvePointer(document: unknown, pointer: string): unknown {
  let node = document;
  for (const part of pointer.split('/').filter((p) => p !== '')) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    node = isRecord(node) ? node[key] : undefined;
  }
  return node;
}

/**
 * Every `hide` property schema reachable from the root of schema file `file`, following `$ref`s, local and
 * into other schema files of the extension.
 */
function findHideSchemas(file: string): FoundHide[] {
  return findPropertySchemas(file, 'hide');
}

/**
 * Every schema of property `property` reachable from the root of schema file `file`, following `$ref`s, local and
 * into other schema files of the extension.
 */
function findPropertySchemas(file: string, property: string): FoundHide[] {
  const found: FoundHide[] = [];
  const visited = new Set<unknown>();
  const cache = new Map<string, unknown>();
  const readSchemaCached = (name: string): unknown => {
    if (!cache.has(name)) {
      cache.set(name, readSchema(name));
    }
    return cache.get(name);
  };

  const walk = (node: unknown, currentFile: string, where: string): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, currentFile, `${where}[${index}]`));
      return;
    }
    if (!isRecord(node) || visited.has(node)) {
      return;
    }
    visited.add(node);
    const ref = node.$ref;
    if (typeof ref === 'string') {
      const [refFile, pointer = ''] = ref.split('#');
      const targetFile = refFile ? refFile : currentFile;
      const target = resolvePointer(readSchemaCached(targetFile), pointer);
      assert.ok(target !== undefined, `${where}: $ref ${ref} resolves`);
      walk(target, targetFile, `${targetFile}#${pointer}`);
    }
    const properties = node.properties;
    const propertySchema = isRecord(properties) ? properties[property] : undefined;
    if (isRecord(propertySchema)) {
      found.push({ where: `${where}/properties/${property}`, schema: propertySchema });
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== '$ref') {
        walk(value, currentFile, `${where}/${key}`);
      }
    }
  };

  walk(readSchemaCached(file), file, `${file}#`);
  return found;
}

/** The help text of a property schema: its `markdownDescription`, else its `description`. */
function helpText(schema: Record<string, unknown>): string | undefined {
  const text = schema.markdownDescription ?? schema.description;
  return typeof text === 'string' ? text : undefined;
}

/** The two task file shapes the schemas cover, and how to build a file of each around the file-level fields. */
interface FileShape {
  name: string;
  source: TaskFileSource;
  /** The file text, with `fileLevel` as the object that holds the file-level `options`, platform blocks and `tasks`. */
  text: (fileLevel: Record<string, unknown>) => string;
}

const FILE_SHAPES: readonly FileShape[] = [
  {
    name: 'tasks.json',
    source: { folderKey: 'file:///ws/alpha', fileUri: 'file:///ws/alpha/.vscode/tasks.json', kind: 'tasksJson', platform: 'linux' },
    text: (fileLevel) => JSON.stringify({ version: '2.0.0', ...fileLevel }, null, 2),
  },
  {
    name: '.code-workspace',
    source: { folderKey: WORKSPACE_FOLDER_KEY, fileUri: 'file:///ws/my.code-workspace', kind: 'workspaceFile', platform: 'linux' },
    text: (fileLevel) => JSON.stringify({ folders: [{ path: 'alpha' }], tasks: { version: '2.0.0', ...fileLevel } }, null, 2),
  },
];

/** The entry labeled `label` that `shape` gives for `fileLevel`, failing the test when there is none. */
function parsedEntry(shape: FileShape, fileLevel: Record<string, unknown>, label: string): TaskEntry {
  const result = parseTaskFile(shape.text(fileLevel), shape.source);
  const entry = result.entries.find((e) => e.label === label);
  assert.ok(entry, `no entry labeled ${label} in ${JSON.stringify(result)}`);
  return entry;
}

/** `options.statusbar.hide: true`, as a file, task or platform block holds it. */
const HIDE_TRUE = { options: { statusbar: { hide: true } } };

/** The help text of every `hide` property reachable from any contributed schema, with the path that led to it. */
function allHideHelp(): { where: string; text: string | undefined }[] {
  // Both schema files reach the same definition, so keep each path once.
  const byWhere = new Map<string, string | undefined>();
  for (const hide of SCHEMA_FILES.flatMap((file) => findHideSchemas(file))) {
    byWhere.set(hide.where, helpText(hide.schema));
  }
  return [...byWhere].map(([where, text]) => ({ where, text }));
}

describe('contributed JSON schemas', () => {
  for (const file of SCHEMA_FILES) {
    it(`reaches at least one options.statusbar.hide property from ${file}`, () => {
      assert.ok(findHideSchemas(file).length > 0, `${file} reaches a hide property`);
    });

    it(`TB-24: declares no default of true for any hide property reachable from ${file}`, () => {
      const withTrueDefault = findHideSchemas(file)
        .filter((hide) => hide.schema.default === true)
        .map((hide) => hide.where);
      assert.deepEqual(withTrueDefault, [], 'hide properties with "default": true, though a missing hide shows the task');
    });

    it(`keeps every hide property reachable from ${file} a boolean`, () => {
      const notBoolean = findHideSchemas(file)
        .filter((hide) => hide.schema.type !== 'boolean')
        .map((hide) => hide.where);
      assert.deepEqual(notBoolean, []);
    });
  }

  describe('TB-24: hide inherits, as the parser reads it', () => {
    for (const shape of FILE_SHAPES) {
      it(`TB-24: hides a task with no hide of its own when the file-level options.statusbar.hide is true (${shape.name})`, () => {
        const entry = parsedEntry(shape, { ...HIDE_TRUE, tasks: [{ label: 'build' }] }, 'build');
        assert.equal(entry.hidden, true);
      });

      it(`TB-24: hides a task with no hide of its own when the file-level platform block sets options.statusbar.hide (${shape.name})`, () => {
        const entry = parsedEntry(shape, { linux: HIDE_TRUE, tasks: [{ label: 'build' }] }, 'build');
        assert.equal(entry.hidden, true);
      });

      it(`TB-24: hides a task with no hide of its own when its platform block sets options.statusbar.hide (${shape.name})`, () => {
        const entry = parsedEntry(shape, { tasks: [{ label: 'build', linux: HIDE_TRUE }] }, 'build');
        assert.equal(entry.hidden, true);
      });

      it(`TB-24: ignores the hide of another platform's block (${shape.name})`, () => {
        const entry = parsedEntry(shape, { windows: HIDE_TRUE, osx: HIDE_TRUE, tasks: [{ label: 'build', windows: HIDE_TRUE }] }, 'build');
        assert.equal(entry.hidden, false);
      });

      it(`TB-24: shows a task when nothing sets hide (${shape.name})`, () => {
        const entry = parsedEntry(shape, { options: { statusbar: { label: 'B' } }, tasks: [{ label: 'build' }] }, 'build');
        assert.equal(entry.hidden, false);
      });

      it(`TB-24: shows a task whose own hide: false overrides an inherited true (${shape.name})`, () => {
        const task = { label: 'build', options: { statusbar: { hide: false } } };
        const entry = parsedEntry(shape, { ...HIDE_TRUE, linux: HIDE_TRUE, tasks: [task] }, 'build');
        assert.equal(entry.hidden, false);
      });
    }
  });

  describe('TB-24: hide help text matches the inheritance', () => {
    // The parser hides a task with no hide of its own when the file level or a platform block sets it (tests above),
    // so the help of every hide property must say so, and must not claim a plain "false when left out".
    it('TB-24: every hide property has help text', () => {
      const without = allHideHelp()
        .filter((hide) => hide.text === undefined || hide.text.trim() === '')
        .map((hide) => hide.where);
      assert.deepEqual(without, []);
    });

    it('TB-24: the hide help says the value is inherited', () => {
      const missing = allHideHelp()
        .filter((hide) => !/\binherit/i.test(hide.text ?? ''))
        .map((hide) => `${hide.where}: ${hide.text ?? ''}`);
      assert.deepEqual(missing, [], 'the help must say a hide set higher up is inherited');
    });

    it('TB-24: the hide help names the file-level options as a source of the inherited value', () => {
      const missing = allHideHelp()
        .filter((hide) => !/\bfile[- ]level\b|\bthe file's\b|\bwhole file\b/i.test(hide.text ?? ''))
        .map((hide) => `${hide.where}: ${hide.text ?? ''}`);
      assert.deepEqual(missing, [], 'the help must name the file-level options.statusbar as a source');
    });

    it('TB-24: the hide help names the platform blocks as a source of the inherited value', () => {
      const missing = allHideHelp()
        .filter((hide) => !/\bplatform\b/i.test(hide.text ?? ''))
        .map((hide) => `${hide.where}: ${hide.text ?? ''}`);
      assert.deepEqual(missing, [], 'the help must name the platform blocks (windows, osx, linux) as a source');
    });

    it('TB-24: the hide help says the value is false only when nothing sets it', () => {
      const missing = allHideHelp()
        .filter((hide) => {
          const text = hide.text ?? '';
          return !(/\bfalse\b/i.test(text) && /\b(nothing|no level|none of them|no block)\b/i.test(text));
        })
        .map((hide) => `${hide.where}: ${hide.text ?? ''}`);
      assert.deepEqual(missing, [], 'the help must say hide is false only when nothing sets it');
    });

    it('TB-24: the hide help does not say a plain "False when left out."', () => {
      const plain = allHideHelp()
        .filter((hide) => /\bFalse when (it is )?left out\./i.test(hide.text ?? ''))
        .map((hide) => `${hide.where}: ${hide.text ?? ''}`);
      assert.deepEqual(plain, [], 'a task with no hide of its own can inherit true, so "False when left out." is wrong');
    });
  });

  describe('TB-34: filePattern inherits, as the view reads it', () => {
    /** A path the file-level pattern matches, and one it doesn't. */
    const MATCHING = '/ws/alpha/src/app.test.ts';
    const OTHER = '/ws/alpha/src/app.ts';
    /** `options.statusbar.filePattern` for `.test.ts` files, as a file, task or platform block holds it. */
    const TEST_FILES = { options: { statusbar: { filePattern: '\\.test\\.ts$' } } };

    /** Labels of the buttons for `fileLevel` with `build` pinned from the UI and `activeFilePath` open. */
    function buttonsFor(shape: FileShape, fileLevel: Record<string, unknown>, activeFilePath: string): string[] {
      const entry = parsedEntry(shape, fileLevel, 'build');
      const folders = [shape.source.folderKey === WORKSPACE_FOLDER_KEY ? WORKSPACE : FOLDER_A];
      const view = buildView(makeInput({ folders, entries: [entry], statePins: new Set([entry.id]), activeFilePath }));
      return labels(view.buttons);
    }

    for (const shape of FILE_SHAPES) {
      it(`TB-34: shows the button of a pinned task with no filePattern of its own only while the file-level pattern matches (${shape.name})`, () => {
        const fileLevel = { ...TEST_FILES, tasks: [{ label: 'build' }] };
        assert.deepEqual(buttonsFor(shape, fileLevel, MATCHING), ['build']);
        assert.deepEqual(buttonsFor(shape, fileLevel, OTHER), []);
      });

      it(`TB-34: shows the button of a pinned task with no filePattern of its own only while the file-level platform block's pattern matches (${shape.name})`, () => {
        const fileLevel = { linux: TEST_FILES, tasks: [{ label: 'build' }] };
        assert.deepEqual(buttonsFor(shape, fileLevel, MATCHING), ['build']);
        assert.deepEqual(buttonsFor(shape, fileLevel, OTHER), []);
      });
    }
  });

  describe('TB-34: filePattern help text matches the inheritance and the other button filters', () => {
    /** The help text of every `filePattern` property reachable from any contributed schema. */
    function allFilePatternHelp(): { where: string; text: string }[] {
      const byWhere = new Map<string, string>();
      for (const found of SCHEMA_FILES.flatMap((file) => findPropertySchemas(file, 'filePattern'))) {
        byWhere.set(found.where, helpText(found.schema) ?? '');
      }
      return [...byWhere].map(([where, text]) => ({ where, text }));
    }

    /** `where: text` of the help texts that fail `test`. */
    function failing(test: (text: string) => boolean): string[] {
      return allFilePatternHelp()
        .filter((help) => !test(help.text))
        .map((help) => `${help.where}: ${help.text}`);
    }

    it('TB-34: reaches a filePattern property with help text from every schema file', () => {
      for (const file of SCHEMA_FILES) {
        assert.ok(findPropertySchemas(file, 'filePattern').length > 0, `${file} reaches no filePattern property`);
      }
      assert.deepEqual(failing((text) => text.trim() !== ''), []);
    });

    it('TB-34: the filePattern help does not say leaving it out always shows the button', () => {
      const wrong = allFilePatternHelp()
        .filter((help) => /\balways show/i.test(help.text) || /\b(leave|leaving|omit\w*|without) it\b[^.]*\balways\b/i.test(help.text))
        .map((help) => `${help.where}: ${help.text}`);
      assert.deepEqual(wrong, [], 'a task with no filePattern of its own inherits one from the file level or a platform block');
    });

    it('TB-34: the filePattern help says the pattern is inherited', () => {
      assert.deepEqual(failing((text) => /\binherit/i.test(text)), []);
    });

    it('TB-34: the filePattern help names the file-level options as a source of the inherited pattern', () => {
      assert.deepEqual(failing((text) => /\bfile[- ]level\b|\bthe file's\b|\bwhole file\b/i.test(text)), []);
    });

    it('TB-34: the filePattern help names the platform blocks as a source of the inherited pattern', () => {
      assert.deepEqual(failing((text) => /\bplatform\b/i.test(text)), []);
    });

    it('TB-34: the filePattern help says the pattern narrows a button the task gets as a pinned task or with items all', () => {
      assert.deepEqual(failing((text) => /\bpinned\b/i.test(text) && /\bitems\b/.test(text)), []);
    });
  });
});
