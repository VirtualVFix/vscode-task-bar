import { defineConfig } from '@vscode/test-cli';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Tests write settings and workspaceState, so every run gets a fresh copy of the
// fixture under out/ and a fresh user-data dir. The tracked fixture never changes.
const fixtureCopy = 'out/fixtures/workspace';
rmSync(fixtureCopy, { recursive: true, force: true });
cpSync('test/fixtures/workspace', fixtureCopy, { recursive: true });
const userDataDir = mkdtempSync(join(tmpdir(), 'task-bar-test-'));

const common = {
  version: 'stable',
  launchArgs: ['--disable-extensions', '--disable-workspace-trust', `--user-data-dir=${userDataDir}`],
  mocha: { ui: 'bdd', timeout: 20000 },
};

// `multi`: the two-folder workspace with its own tasks. Section D adds a `single` config.
export default defineConfig([
  {
    ...common,
    label: 'multi',
    files: 'out/test/integration/{smoke,services,ui,e2e}/**/*.test.js',
    workspaceFolder: `${fixtureCopy}/fixture.code-workspace`,
  },
]);
