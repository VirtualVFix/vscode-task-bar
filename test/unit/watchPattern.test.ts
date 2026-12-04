import * as assert from 'node:assert/strict';
import { isWorkspaceFileEvent, workspaceFileWatch, type WorkspaceFileWatch } from '../../src/integration/watchPattern';

/** Escapes text for use inside a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
}

/** Regular expression source for a glob in VS Code's grammar: `**`, `*`, `?`, `[...]` ranges and `{a,b}` groups. */
function globSource(glob: string): string {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob.charAt(i);
    if (char === '*') {
      if (glob.charAt(i + 1) === '*') {
        out += '.*';
        i++;
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else if (char === '[') {
      const close = glob.indexOf(']', i + 1);
      if (close < 0) {
        out += '\\[';
        continue;
      }
      let range = glob.slice(i + 1, close);
      const negate = range.startsWith('!') || range.startsWith('^');
      if (negate) {
        range = range.slice(1);
      }
      out += `[${negate ? '^' : ''}${range.replace(/[\\\]^[]/g, '\\$&')}]`;
      i = close;
    } else if (char === '{') {
      const close = glob.indexOf('}', i + 1);
      if (close < 0) {
        out += '\\{';
        continue;
      }
      out += `(?:${glob
        .slice(i + 1, close)
        .split(',')
        .map(globSource)
        .join('|')})`;
      i = close;
    } else {
      out += escapeRegExp(char);
    }
  }
  return out;
}

/** True when `relativePath` matches `glob` as a file watcher's relative pattern would. */
function globMatches(glob: string, relativePath: string): boolean {
  return new RegExp(`^${globSource(glob)}$`, 'u').test(relativePath);
}

/** A `file:` URI string for a path, encoded the same way every time. */
function uriOf(path: string): string {
  return `file://${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** True when the watcher for `filePath` reports a change of `eventPath` and the filter lets it through. */
function delivers(watch: WorkspaceFileWatch, filePath: string, eventPath: string): boolean {
  const prefix = watch.folderPath.endsWith('/') ? watch.folderPath : `${watch.folderPath}/`;
  if (!eventPath.startsWith(prefix)) {
    return false;
  }
  return globMatches(watch.glob, eventPath.slice(prefix.length)) && isWorkspaceFileEvent(uriOf(eventPath), uriOf(filePath));
}

const FOLDER = '/ws/projects';

/** File names with glob characters, each with a sibling the name would match if it were a pattern. */
const TRICKY: { name: string; sibling: string }[] = [
  { name: 'team[prod].code-workspace', sibling: 'teamp.code-workspace' },
  { name: 'a{b,c}.code-workspace', sibling: 'ab.code-workspace' },
  { name: 'x*.code-workspace', sibling: 'xy.code-workspace' },
  { name: 'what?.code-workspace', sibling: 'whatX.code-workspace' },
  { name: '[!x].code-workspace', sibling: 'y.code-workspace' },
  { name: 'all**.code-workspace', sibling: 'all-in.code-workspace' },
];

describe('workspaceFileWatch', () => {
  it('watches the folder of the workspace file', () => {
    assert.equal(workspaceFileWatch(`${FOLDER}/fixture.code-workspace`).folderPath, FOLDER);
  });

  it('watches the root folder for a workspace file at the root', () => {
    assert.equal(workspaceFileWatch('/fixture.code-workspace').folderPath, '/');
  });

  for (const name of [...TRICKY.map((tricky) => tricky.name), 'fixture.code-workspace', 'мой проект 🚀.code-workspace', 'with space.code-workspace']) {
    it(`TB-08: the watch glob matches the name ${name} itself`, () => {
      const watch = workspaceFileWatch(`${FOLDER}/${name}`);
      assert.ok(globMatches(watch.glob, name), `glob ${JSON.stringify(watch.glob)} should match ${JSON.stringify(name)}`);
    });

    it(`TB-08: delivers a change of ${name}`, () => {
      const filePath = `${FOLDER}/${name}`;
      assert.equal(delivers(workspaceFileWatch(filePath), filePath, filePath), true);
    });

    it(`ignores a file named ${name} in a subfolder`, () => {
      const filePath = `${FOLDER}/${name}`;
      assert.equal(delivers(workspaceFileWatch(filePath), filePath, `${FOLDER}/sub/${name}`), false);
    });
  }

  for (const { name, sibling } of TRICKY) {
    it(`TB-08: ignores a change of the sibling ${sibling} next to ${name}`, () => {
      const filePath = `${FOLDER}/${name}`;
      assert.equal(delivers(workspaceFileWatch(filePath), filePath, `${FOLDER}/${sibling}`), false);
    });
  }

  it('ignores a change of fixture.code-workspace.bak next to fixture.code-workspace', () => {
    const filePath = `${FOLDER}/fixture.code-workspace`;
    assert.equal(delivers(workspaceFileWatch(filePath), filePath, `${filePath}.bak`), false);
  });
});

describe('isWorkspaceFileEvent', () => {
  const file = uriOf(`${FOLDER}/team[prod].code-workspace`);

  it('accepts the exact URI of the workspace file', () => {
    assert.equal(isWorkspaceFileEvent(file, file), true);
  });

  it('TB-08: rejects the similar sibling teamp.code-workspace', () => {
    assert.equal(isWorkspaceFileEvent(uriOf(`${FOLDER}/teamp.code-workspace`), file), false);
  });

  it('TB-08: rejects a file of the same name in another folder', () => {
    assert.equal(isWorkspaceFileEvent(uriOf(`/ws/other/team[prod].code-workspace`), file), false);
  });

  it('TB-08: rejects the folder that holds the workspace file', () => {
    assert.equal(isWorkspaceFileEvent(uriOf(FOLDER), file), false);
  });
});
