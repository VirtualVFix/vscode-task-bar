// Checks the project rule that every exported declaration of the shared files has a doc comment.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../..');

/** The shared files whose exports other sections and the agents rely on. */
const SHARED_FILES = ['src/model.ts', 'src/contracts.ts', 'src/constants.ts'] as const;

/** A top-level exported declaration: interface, type, const, let, var, function, enum or class. */
const EXPORT_LINE =
  /^export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:const\s+enum|interface|type|const|let|var|function\*?|enum|class)\s+([A-Za-z_$][\w$]*)/;

/** A top-level export and the 1-based line it starts on. */
interface ExportedName {
  name: string;
  line: number;
}

/** The text of `file`, read fresh. */
function readSource(file: string): string[] {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8').split(/\r?\n/);
}

/** Every top-level exported declaration of `sourceLines`, in file order. */
function exportsOf(sourceLines: readonly string[]): ExportedName[] {
  const found: ExportedName[] = [];
  sourceLines.forEach((text, index) => {
    const name = EXPORT_LINE.exec(text)?.[1];
    if (name !== undefined) {
      found.push({ name, line: index + 1 });
    }
  });
  return found;
}

/**
 * Whether the line right above `line` (1-based) closes a `/** ... *\/` doc comment with some text in it.
 * A plain `//` comment or a blank line in between doesn't count.
 */
function hasDocComment(sourceLines: readonly string[], line: number): boolean {
  let end = line - 2;
  const closing = sourceLines[end]?.trim() ?? '';
  if (!closing.endsWith('*/')) {
    return false;
  }
  const comment: string[] = [];
  for (; end >= 0; end--) {
    const text = sourceLines[end]?.trim() ?? '';
    comment.unshift(text);
    if (text.startsWith('/**')) {
      break;
    }
    if (text.startsWith('/*') || !(text.startsWith('*') || end === line - 2)) {
      return false;
    }
  }
  if (end < 0) {
    return false;
  }
  const body = comment
    .join(' ')
    .replace(/^\/\*\*/, '')
    .replace(/\*\/$/, '')
    .replace(/\s\*\s?/g, ' ')
    .trim();
  return body !== '';
}

describe('doc comments on shared exports', () => {
  it('finds the exports of the shared files', () => {
    const names = SHARED_FILES.flatMap((file) => exportsOf(readSource(file)).map((e) => e.name));
    for (const expected of ['TaskEntry', 'ParseResult', 'emptyView', 'TaskBarServices', 'COMMANDS', 'STATE_KEYS']) {
      assert.ok(names.includes(expected), `${expected} is found`);
    }
  });

  it('does not count a plain line comment or a blank line as a doc comment', () => {
    const sourceLines = ['// a comment', 'export const A = 1;', '/** Doc. */', '', 'export const B = 2;', '/** Doc. */', 'export const C = 3;'];
    assert.deepEqual(
      exportsOf(sourceLines).map((e) => [e.name, hasDocComment(sourceLines, e.line)]),
      [
        ['A', false],
        ['B', false],
        ['C', true],
      ],
    );
  });

  for (const file of SHARED_FILES) {
    it(`TB-27: gives every exported declaration of ${file} a doc comment right above it`, () => {
      const sourceLines = readSource(file);
      const missing = exportsOf(sourceLines)
        .filter((e) => !hasDocComment(sourceLines, e.line))
        .map((e) => `${e.name} (line ${e.line})`);
      assert.deepEqual(missing, [], `exports of ${file} without a /** ... */ comment right above`);
    });
  }
});
