// Checks how the extension is built, tested and packaged: the test scripts start from an empty out/,
// test windows get the shared user settings, the .vsix carries the bundled parser's license notice,
// and the lockfile holds no dev tool inside a known advisory range.
import * as assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');

/** The parts of package.json these tests read. */
interface PackageJson {
  scripts: Record<string, string>;
  dependencies?: Record<string, string>;
}

/** The parts of package-lock.json (lockfileVersion 3) these tests read. */
interface PackageLock {
  packages: Record<string, { version?: string; link?: boolean }>;
}

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8')) as T;
}

/** A throwaway directory under the OS temp dir, removed after `body`. */
function withTempDir<T>(prefix: string, body: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------

describe('V-05: test scripts start from an empty out/', () => {
  /** The `&&`-separated commands of a script, with `npm run <name>` replaced by that script's commands. */
  function expandScript(scripts: Record<string, string>, name: string, seen: readonly string[] = []): string[] {
    const script = scripts[name];
    assert.ok(script !== undefined, `package.json has no ${name} script`);
    assert.ok(!seen.includes(name), `script loop through ${name}`);
    return script
      .split('&&')
      .map((s) => s.trim())
      .flatMap((command) => {
        const nested = /^npm run ([\w:.-]+)/.exec(command);
        return nested ? expandScript(scripts, nested[1] ?? '', [...seen, name]) : [command];
      });
  }

  /** True for a `node -e` command that removes out/ with fs.rmSync, recursive and forced. */
  function isClearOut(command: string): boolean {
    return (
      /^node (-e|--eval)\b/.test(command) &&
      /rmSync\(\s*['"`](\.\/)?out\/?['"`]/.test(command) &&
      /recursive\s*:\s*true/.test(command) &&
      /force\s*:\s*true/.test(command)
    );
  }

  function isTsc(command: string): boolean {
    return /^(npx )?tsc\b/.test(command);
  }

  for (const name of ['test:unit', 'test:integration']) {
    it(`V-05: ${name} clears out/ with node -e and fs.rmSync before tsc`, () => {
      const commands = expandScript(readJson<PackageJson>('package.json').scripts, name);
      const clear = commands.findIndex(isClearOut);
      const tsc = commands.findIndex(isTsc);
      assert.ok(clear >= 0, `${name} has no node -e fs.rmSync('out', { recursive: true, force: true }): ${commands.join(' && ')}`);
      assert.ok(tsc >= 0, `${name} runs no tsc: ${commands.join(' && ')}`);
      assert.ok(clear < tsc, `${name} clears out/ after tsc: ${commands.join(' && ')}`);
    });

    it(`V-05: the clearing command of ${name} removes a stale out/ and passes when out/ is gone`, () => {
      const commands = expandScript(readJson<PackageJson>('package.json').scripts, name);
      const clear = commands.find(isClearOut);
      assert.ok(clear, `${name} has no out/ clearing command`);
      withTempDir('task-bar-clear-out-', (dir) => {
        const stale = path.join(dir, 'out', 'test', 'unit', 'renamed.test.js');
        mkdirSync(path.dirname(stale), { recursive: true });
        writeFileSync(stale, '// left over from a renamed test\n');
        writeFileSync(path.join(dir, 'keep.txt'), 'outside out/\n');
        execSync(clear, { cwd: dir, stdio: 'pipe' });
        assert.ok(!existsSync(path.join(dir, 'out')), 'out/ is still there');
        assert.ok(existsSync(path.join(dir, 'keep.txt')), 'the command removed a file outside out/');
        execSync(clear, { cwd: dir, stdio: 'pipe' });
      });
    });
  }
});

// ---------------------------------------------------------------------------------------------

describe('Harness: test windows disable AI features', () => {
  /** One test-cli config as the harness exports it. */
  interface HarnessConfig {
    label?: string;
    launchArgs?: string[];
  }

  /** Loads .vscode-test.mjs in a temp copy of the repo parts it touches and returns its configs. */
  function loadHarness(dir: string): HarnessConfig[] {
    cpSync(path.join(ROOT, '.vscode-test.mjs'), path.join(dir, '.vscode-test.mjs'));
    cpSync(path.join(ROOT, 'test', 'fixtures', 'workspace'), path.join(dir, 'test', 'fixtures', 'workspace'), { recursive: true });
    symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    const script = [
      'const { pathToFileURL } = await import("node:url");',
      'const mod = await import(pathToFileURL(process.argv[1]).href);',
      'const configs = await Promise.all([mod.default].flat());',
      'console.log(JSON.stringify(configs.map((c) => ({ label: c.label, launchArgs: c.launchArgs }))));',
    ].join('\n');
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script, path.join(dir, '.vscode-test.mjs')], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 30000,
    });
    return JSON.parse(output) as HarnessConfig[];
  }

  function userDataDir(config: HarnessConfig): string | undefined {
    const args = config.launchArgs ?? [];
    for (const [i, arg] of args.entries()) {
      if (arg.startsWith('--user-data-dir=')) {
        return arg.slice('--user-data-dir='.length);
      }
      if (arg === '--user-data-dir') {
        return args[i + 1];
      }
    }
    return undefined;
  }

  it('Harness: every test config seeds "chat.disableAIFeatures": true in its user settings', function () {
    this.timeout(40000);
    const dataDirs: string[] = [];
    try {
      withTempDir('task-bar-harness-', (dir) => {
        const configs = loadHarness(dir);
        // Collected first, so the finally block removes every profile even when an early config fails.
        for (const config of configs) {
          const dataDir = userDataDir(config);
          if (dataDir) {
            dataDirs.push(dataDir);
          }
        }
        assert.ok(configs.length >= 2, `expected the multi and single configs, got ${configs.length}`);
        for (const config of configs) {
          const dataDir = userDataDir(config);
          assert.ok(dataDir, `${config.label}: no --user-data-dir in launchArgs`);
          const settingsFile = path.join(dataDir, 'User', 'settings.json');
          assert.ok(existsSync(settingsFile), `${config.label}: no ${settingsFile}`);
          const settings = JSON.parse(readFileSync(settingsFile, 'utf8')) as Record<string, unknown>;
          assert.equal(settings['chat.disableAIFeatures'], true, `${config.label}: settings ${JSON.stringify(settings)}`);
        }
      });
    } finally {
      for (const dataDir of dataDirs) {
        if (dataDir.startsWith(tmpdir())) {
          rmSync(dataDir, { recursive: true, force: true });
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------

describe('TB-21: the bundled parser keeps its license notice', () => {
  const NOTICE = 'ThirdPartyNotices.txt';

  /** The files the locked vsce would put in the .vsix. `vsce ls` doesn't run vscode:prepublish. */
  function packagedFiles(): string[] {
    const vsce = path.join(ROOT, 'node_modules', '@vscode', 'vsce', 'vsce');
    const output = execFileSync(process.execPath, [vsce, 'ls'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    return output
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
  }

  function readNotice(): string {
    const file = path.join(ROOT, NOTICE);
    assert.ok(existsSync(file), `${NOTICE} is missing at the repo root`);
    return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  }

  /** The license text a runtime dependency ships in node_modules. */
  function dependencyLicense(name: string): string {
    const dir = path.join(ROOT, 'node_modules', name);
    const file = readdirSync(dir).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
    assert.ok(file, `node_modules/${name} has no license file`);
    return readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
  }

  /** Runtime dependencies, which esbuild bundles into dist/extension.js. */
  function runtimeDependencies(): string[] {
    return Object.keys(readJson<PackageJson>('package.json').dependencies ?? {});
  }

  it('TB-21: runtime dependencies are only jsonc-parser', () => {
    // If this changes, the notice must cover the new package too.
    assert.deepEqual(runtimeDependencies(), ['jsonc-parser']);
  });

  it('TB-21: the .vsix ships LICENSE and ThirdPartyNotices.txt', function () {
    this.timeout(90000);
    const files = packagedFiles();
    assert.ok(files.includes('LICENSE'), `packaged: ${files.join(', ')}`);
    assert.ok(files.includes(NOTICE), `packaged: ${files.join(', ')}`);
  });

  for (const name of ['jsonc-parser']) {
    it(`TB-21: the notice holds the copyright line of ${name}`, () => {
      const copyright = dependencyLicense(name)
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^copyright\b/i.test(l));
      assert.ok(copyright.length > 0, `no copyright line in ${name}'s license`);
      const notice = readNotice().split('\n').map((l) => l.trim());
      for (const line of copyright) {
        assert.ok(notice.includes(line), `${NOTICE} lacks the line ${JSON.stringify(line)}`);
      }
    });

    it(`TB-21: the notice holds the MIT permission text of ${name} word for word`, () => {
      const license = dependencyLicense(name);
      const start = license.indexOf('Permission is hereby granted');
      assert.ok(start >= 0, `${name}'s license has no permission text`);
      const permission = license.slice(start).trim();
      assert.ok(readNotice().includes(permission), `${NOTICE} lacks ${name}'s permission and disclaimer text`);
    });

    it(`TB-21: the notice names the locked version of ${name}`, () => {
      const version = readJson<PackageLock>('package-lock.json').packages[`node_modules/${name}`]?.version;
      assert.ok(version, `${name} is not in package-lock.json`);
      const escaped = `${name} ${version}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(' ', '[^\\n]*?');
      assert.match(readNotice(), new RegExp(escaped), `${NOTICE} names no ${name} ${version}`);
    });
  }
});

// ---------------------------------------------------------------------------------------------

describe('Packaging: .vscodeignore is an allowlist', () => {
  // Every file the .vsix ships. vsce always adds package.json and README.md, the rest must be named.
  const SHIPPED = [
    'CHANGELOG.md',
    'LICENSE',
    'README.md',
    'ThirdPartyNotices.txt',
    'dist/extension.js',
    // The activity bar icon of the Tasks view. VS Code loads it from the installed extension.
    'images/activitybar.svg',
    'images/icon.png',
    'package.json',
    'schemas/code-workspace.schema.json',
    'schemas/tasks.schema.json',
  ];

  /** The files the locked vsce would package from `cwd`, sorted. */
  function listed(cwd: string, ...args: string[]): string[] {
    const vsce = path.join(ROOT, 'node_modules', '@vscode', 'vsce', 'vsce');
    const output = execFileSync(process.execPath, [vsce, 'ls', ...args], { cwd, encoding: 'utf8', timeout: 60000 });
    return output
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '')
      .sort();
  }

  it('Packaging: .vscodeignore leaves out everything, then names each shipped file', () => {
    const lines = readFileSync(path.join(ROOT, '.vscodeignore'), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));
    assert.equal(lines[0], '**');
    assert.deepEqual(lines.slice(1).sort(), SHIPPED.map((f) => `!${f}`).sort());
  });

  it('Packaging: a stray local file next to the shipped ones stays out of the .vsix', function () {
    this.timeout(90000);
    // vsce reads no git ignores, so an untracked file in the checkout ships unless .vscodeignore keeps it out.
    withTempDir('task-bar-vsix-stray-', (dir) => {
      cpSync(path.join(ROOT, '.vscodeignore'), path.join(dir, '.vscodeignore'));
      cpSync(path.join(ROOT, 'LICENSE'), path.join(dir, 'LICENSE'));
      const pkg = { name: 'sample', version: '1.0.0', publisher: 'sample', engines: { vscode: '^1.81.0' }, icon: 'images/icon.png' };
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
      const stray = [
        'notes.txt',
        '.claude/settings.local.json',
        '.env',
        'dist/extension.js.map',
        'dist/other.js',
        'images/icon.svg',
        'schemas/draft.json',
        'src/extension.ts',
        'docs/x.md',
        'release-notes.md',
        'release-asset.json',
      ];
      for (const file of [...SHIPPED.filter((f) => f !== 'LICENSE' && f !== 'package.json'), ...stray]) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), 'x\n');
      }
      assert.deepEqual(listed(dir, '--no-dependencies'), [...SHIPPED].sort());
    });
  });

  it('Packaging: the checkout packages exactly the shipped files', function () {
    this.timeout(90000);
    // dist/extension.js is there only after a bundle, so it may be missing, but nothing else may.
    const files = listed(ROOT);
    assert.deepEqual(
      files.filter((f) => f !== 'dist/extension.js'),
      SHIPPED.filter((f) => f !== 'dist/extension.js').sort(),
    );
  });
});

// ---------------------------------------------------------------------------------------------

describe('TB-23: no locked dev tool inside a known advisory range', () => {
  /** A numeric x.y.z version; a prerelease sorts before its release. */
  type Version = [number, number, number, string];

  function parseVersion(text: string): Version {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(text.trim());
    assert.ok(match, `not a version: ${text}`);
    return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ?? ''];
  }

  /** Negative when a < b, zero when equal, positive when a > b. */
  function compare(a: string, b: string): number {
    const x = parseVersion(a);
    const y = parseVersion(b);
    for (let i = 0; i < 3; i++) {
      const diff = (x[i] as number) - (y[i] as number);
      if (diff !== 0) {
        return diff;
      }
    }
    if (x[3] === y[3]) {
      return 0;
    }
    if (x[3] === '') {
      return 1;
    }
    if (y[3] === '') {
      return -1;
    }
    return x[3] < y[3] ? -1 : 1;
  }

  /** One advisory's vulnerable range, as npm audit reports it. Bounds left out are open. */
  interface Advisory {
    ghsa: string;
    name: string;
    /** Lowest affected version, inclusive. */
    introduced?: string;
    /** First fixed version, exclusive upper bound. */
    fixed?: string;
    /** Highest affected version, inclusive upper bound. */
    lastAffected?: string;
  }

  /** From `npm audit --json` on 2026-12-05 (saved in .work/g1/npm-audit.json). */
  const ADVISORIES: Advisory[] = [
    { ghsa: 'GHSA-5c6j-r48x-rmvq', name: 'serialize-javascript', lastAffected: '7.0.2' },
    { ghsa: 'GHSA-qj8w-gfj5-8c6v', name: 'serialize-javascript', introduced: '5.0.0', fixed: '7.0.5' },
    { ghsa: 'GHSA-m5mm-p8h7-m29v', name: 'serialize-javascript', fixed: '7.1.3' },
    { ghsa: 'GHSA-73rr-hh4g-fpgx', name: 'diff', introduced: '6.0.0', fixed: '8.0.3' },
    { ghsa: 'GHSA-3g3m-2fjr-6pw4', name: 'glob', introduced: '9.0.0', fixed: '13.0.7' },
    { ghsa: 'GHSA-qxr8-q827-836c', name: 'glob', introduced: '13.0.5', lastAffected: '14.0.5' },
  ];

  function affected(advisory: Advisory, version: string): boolean {
    if (advisory.introduced !== undefined && compare(version, advisory.introduced) < 0) {
      return false;
    }
    if (advisory.fixed !== undefined && compare(version, advisory.fixed) >= 0) {
      return false;
    }
    if (advisory.lastAffected !== undefined && compare(version, advisory.lastAffected) > 0) {
      return false;
    }
    return true;
  }

  /** Every locked copy of `name`: its lockfile path and version. */
  function lockedCopies(name: string): Array<{ at: string; version: string }> {
    const lock = readJson<PackageLock>('package-lock.json');
    return Object.entries(lock.packages)
      .filter(([at, entry]) => (at === `node_modules/${name}` || at.endsWith(`/node_modules/${name}`)) && !entry.link)
      .map(([at, entry]) => ({ at, version: entry.version ?? '' }));
  }

  describe('the range check itself', () => {
    it('TB-23: a version on an exclusive fixed bound is outside the range', () => {
      assert.equal(affected({ ghsa: 'x', name: 'p', introduced: '6.0.0', fixed: '8.0.3' }, '8.0.3'), false);
    });

    it('TB-23: a version on an inclusive last-affected bound is inside the range', () => {
      assert.equal(affected({ ghsa: 'x', name: 'p', introduced: '13.0.5', lastAffected: '14.0.5' }, '14.0.5'), true);
    });

    it('TB-23: a version below the introduced bound is outside the range', () => {
      assert.equal(affected({ ghsa: 'x', name: 'p', introduced: '9.0.0', fixed: '13.0.7' }, '8.1.0'), false);
    });

    it('TB-23: a prerelease of the fixed version is still inside the range', () => {
      assert.equal(affected({ ghsa: 'x', name: 'p', fixed: '7.0.5' }, '7.0.5-rc.1'), true);
    });

    it('TB-23: versions compare by number, not as text', () => {
      assert.ok(compare('13.0.10', '13.0.7') > 0);
      assert.ok(compare('9.0.0', '10.0.0') < 0);
    });
  });

  for (const advisory of ADVISORIES) {
    const range = [
      advisory.introduced === undefined ? '' : `>=${advisory.introduced}`,
      advisory.fixed === undefined ? '' : `<${advisory.fixed}`,
      advisory.lastAffected === undefined ? '' : `<=${advisory.lastAffected}`,
    ]
      .filter((p) => p !== '')
      .join(' ');

    it(`TB-23: no locked ${advisory.name} in ${advisory.ghsa} (${range})`, () => {
      const copies = lockedCopies(advisory.name);
      const hits = copies.filter((c) => affected(advisory, c.version));
      assert.deepEqual(
        hits.map((h) => `${h.at}@${h.version}`),
        [],
        `${advisory.name} copies in the lockfile: ${copies.map((c) => `${c.at}@${c.version}`).join(', ')}`,
      );
    });
  }
});
