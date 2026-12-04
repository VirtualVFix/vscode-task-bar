// Checks the JSON schemas the extension contributes for tasks.json and .code-workspace files against the runtime.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

const SCHEMA_DIR = path.resolve(__dirname, '../../../schemas');

/** The schema files the extension contributes, by file name. */
const SCHEMA_FILES = ['tasks.schema.json', 'code-workspace.schema.json'] as const;

/** A `hide` property schema and the path that led to it. */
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
    if (isRecord(properties) && isRecord(properties.hide)) {
      found.push({ where: `${where}/properties/hide`, schema: properties.hide });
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
});
