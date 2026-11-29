import { defineConfig } from '@vscode/test-cli';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Tests write settings, files and workspaceState, so every config gets its own fresh copy
// of the fixture under out/ and its own user-data dir. The tracked fixture never changes.
function freshFixture(name) {
  const copy = `out/fixtures/${name}`;
  rmSync(copy, { recursive: true, force: true });
  cpSync('test/fixtures/workspace', copy, { recursive: true });
  return copy;
}

function common(name) {
  const userDataDir = mkdtempSync(join(tmpdir(), `task-bar-test-${name}-`));
  return {
    version: 'stable',
    launchArgs: ['--disable-extensions', '--disable-workspace-trust', `--user-data-dir=${userDataDir}`],
    mocha: { ui: 'bdd', timeout: 20000 },
  };
}

const multi = freshFixture('multi');
const single = freshFixture('single');

export default defineConfig([
  {
    // The two-folder workspace with its own tasks.
    ...common('multi'),
    label: 'multi',
    files: 'out/test/integration/{smoke,services,ui,e2e}/**/*.test.js',
    workspaceFolder: `${multi}/fixture.code-workspace`,
  },
  {
    // Only the `alpha` folder, opened as a plain folder: one project, no group headers.
    ...common('single'),
    label: 'single',
    files: 'out/test/integration/e2e-single/**/*.test.js',
    workspaceFolder: `${single}/alpha`,
  },
]);
