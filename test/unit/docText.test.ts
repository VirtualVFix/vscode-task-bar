import * as assert from 'node:assert/strict';
import { otherProducts } from './docText';

/** A name from the guard's list, decoded here so the repo text holds none. */
function decoded(base64: string): string {
  return Buffer.from(base64, 'base64').toString('utf8');
}

describe('otherProducts', () => {
  it('finds a product name and an extension author in a text', () => {
    const tool = decoded('Q29waWxvdA==');
    const author = decoded('YWxlZnJhZ25hbmk=');
    assert.deepEqual(otherProducts(`Ask ${tool} to read the list, as ${author}.bookmarks did.`).sort(), [tool, author].sort());
  });

  it('finds nothing in a text that names only our own plugins and platforms', () => {
    assert.deepEqual(otherProducts('Task Bar reads .vscode/tasks.json in VS Code and on GitHub. Write CLAUDE.md and AGENTS.md.'), []);
  });
});
