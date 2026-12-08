// Keeps the README's Settings and Commands tables in step with package.json, and checks that the docs cover the
// Tasks view: its README section and Contents entry, its CHANGELOG announcement (under Unreleased before the
// release, under the release after it) and the agents guide's intro.
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { COMMANDS } from '../../src/constants';
import { docHeadings, proseBlocks, readDoc, repoRoot, sectionText } from './docText';

/** The parts of package.json these tests read. */
interface Manifest {
  contributes: {
    commands?: { command: string; title?: string }[];
    configuration?: { properties?: Record<string, { default?: unknown } | undefined> };
  };
}

/** package.json, read fresh for each caller. */
function manifest(): Manifest {
  return JSON.parse(readDoc('package.json')) as Manifest;
}

/** The README's text, read fresh for each caller. */
function readme(): string {
  return readDoc('README.md');
}

/** Cells of a Markdown table row, split at unescaped pipes. */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/** The inline code spans of `text`, with `\|` unescaped. */
function codeSpans(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((match) => (match[1] ?? '').replace(/\\\|/g, '|'));
}

/** A table row as header name to cell text. */
type Row = Readonly<Record<string, string>>;

/** Every row of every Markdown table in `text`, keyed by the header names of its table. */
function tableRows(text: string): Row[] {
  const lines = text.split('\n');
  const rows: Row[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const header = lines[i] ?? '';
    if (!header.trim().startsWith('|') || !/^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      continue;
    }
    const names = cells(header);
    let j = i + 2;
    for (; j < lines.length && (lines[j] ?? '').trim().startsWith('|'); j++) {
      const row = cells(lines[j] ?? '');
      rows.push(Object.fromEntries(names.map((name, index) => [name, row[index] ?? ''])));
    }
    i = j - 1;
  }
  return rows;
}

/** The README text under `heading`, or a failed test when the heading is missing. */
function readmeSection(heading: string | RegExp): string {
  try {
    return sectionText(readme(), heading);
  } catch {
    return assert.fail(`README.md has no heading ${String(heading)}`);
  }
}

/** The single code span of a cell, or undefined when it has none or several. */
function onlySpan(cell: string | undefined): string | undefined {
  const spans = codeSpans(cell ?? '');
  return spans.length === 1 ? spans[0] : undefined;
}

/** A setting row of the README: the setting and its Default cell. */
interface SettingRow {
  readonly key: string;
  readonly defaultCell: string;
}

/** The rows of the `## Settings` table. */
function settingRows(): SettingRow[] {
  return tableRows(readmeSection('Settings')).flatMap((row) => {
    const key = onlySpan(row.Setting);
    return key === undefined ? [] : [{ key, defaultCell: row.Default ?? '' }];
  });
}

/** How the README writes a default in a code span: a string as is, an empty string as `""`, anything else as JSON. */
function defaultText(value: unknown): string {
  if (typeof value === 'string') {
    return value === '' ? '""' : value;
  }
  return JSON.stringify(value);
}

/** A command row of the README: the command id and its Title cell. */
interface CommandRow {
  readonly id: string;
  readonly title: string;
}

/** The rows of every table under `## Commands` whose Command cell is a code span. */
function commandRows(): CommandRow[] {
  return tableRows(readmeSection('Commands')).flatMap((row) => {
    const id = onlySpan(row.Command);
    return id === undefined ? [] : [{ id, title: row.Title ?? '' }];
  });
}

/** The anchor GitHub gives a heading: lowercase, punctuation dropped, spaces as hyphens. */
function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** The `[text](#anchor)` links of the README's Contents list. */
function contentsLinks(): { text: string; anchor: string }[] {
  return [...readmeSection('Contents').matchAll(/\[([^\]]+)\]\(#([^)]+)\)/g)].map((match) => ({ text: match[1] ?? '', anchor: match[2] ?? '' }));
}

/** The heading of the README's Tasks view section, if there is one. */
function tasksViewHeading(): string | undefined {
  return docHeadings(readme()).find((h) => /\bTasks view\b/i.test(h.text))?.text;
}

/** The release that shipped the Tasks view. Its announcement moves from `## Unreleased` to this heading. */
const TASKS_VIEW_RELEASE = '0.4.0';

/** True when `section` holds the Tasks view announcement: one entry that names the view and the setting that turns it on. */
function announcesTasksView(section: string): boolean {
  return proseBlocks(section).some((block) => /\bTasks view\b/i.test(block) && block.includes('`taskBar.view.enabled`'));
}

/**
 * Why `changelog` has the Tasks view announcement in the wrong place, or undefined when it is right: under
 * `## <TASKS_VIEW_RELEASE>` once that section exists, else under `## Unreleased`.
 */
function announcementProblem(changelog: string): string | undefined {
  const sections = new Set(
    docHeadings(changelog)
      .filter((h) => h.level === 2)
      .map((h) => h.text),
  );
  const expected = sections.has(TASKS_VIEW_RELEASE) ? TASKS_VIEW_RELEASE : sections.has('Unreleased') ? 'Unreleased' : undefined;
  if (expected === undefined) {
    return `the changelog has neither ## ${TASKS_VIEW_RELEASE} nor ## Unreleased`;
  }
  return announcesTasksView(sectionText(changelog, expected)) ? undefined : `## ${expected} does not announce the Tasks view with \`taskBar.view.enabled\``;
}

/** The announcement entry as a changelog lists it. */
const ANNOUNCEMENT = '- A Tasks view in the side bar. It is off by default. Set `taskBar.view.enabled` to `true` to turn it on.';

/** A changelog before the release: the announcement under `## Unreleased`, an older release below. */
const BEFORE_PROMOTION = ['# Changelog', '', '## Unreleased', ANNOUNCEMENT, '- A fix of the hover.', '', '## 0.3.2', '- An older fix.', ''].join('\n');

/** Runs scripts/release-changelog.mjs on `changelog` the way the release workflow does, and returns the result. */
function promote(changelog: string, version: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'task-bar-changelog-'));
  try {
    writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
    execFileSync(process.execPath, [path.join(repoRoot(), 'scripts', 'release-changelog.mjs'), version, 'notes.md'], { cwd: dir, stdio: 'pipe' });
    return readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `changelog` with a new `## Unreleased` section holding `entries` above its first release. */
function withNextUnreleased(changelog: string, entries: readonly string[]): string {
  const at = changelog.indexOf(`## ${TASKS_VIEW_RELEASE}`);
  assert.ok(at >= 0, `the fixture has no ## ${TASKS_VIEW_RELEASE}`);
  return `${changelog.slice(0, at)}## Unreleased\n${entries.join('\n')}\n\n${changelog.slice(at)}`;
}

describe('README tables and the Tasks view docs', () => {
  describe('Settings table', () => {
    const properties = Object.entries(manifest().contributes.configuration?.properties ?? {});

    it('finds the rows of the Settings table', () => {
      assert.ok(settingRows().length > 0, 'no table row under ## Settings names a setting in a code span');
    });

    for (const [key, schema] of properties) {
      it(`has a row for ${key}`, () => {
        assert.ok(
          settingRows().some((row) => row.key === key),
          `no row of the Settings table names ${key}`,
        );
      });

      it(`gives ${key} its default ${defaultText(schema?.default)}`, () => {
        const row = settingRows().find((r) => r.key === key);
        assert.ok(row, `no row of the Settings table names ${key}`);
        assert.equal(onlySpan(row.defaultCell), defaultText(schema?.default), `the Default cell says ${row.defaultCell}`);
      });
    }

    it('has a row for taskBar.view.enabled with the default false', () => {
      const row = settingRows().find((r) => r.key === 'taskBar.view.enabled');
      assert.ok(row, 'no row of the Settings table names taskBar.view.enabled');
      assert.equal(onlySpan(row.defaultCell), 'false');
    });

    it('names only settings package.json contributes', () => {
      const known = new Set(properties.map(([key]) => key));
      assert.deepEqual(
        settingRows()
          .map((row) => row.key)
          .filter((key) => !known.has(key)),
        [],
      );
    });

    it('lists each setting once', () => {
      const keys = settingRows().map((row) => row.key);
      assert.deepEqual(
        keys.filter((key, index) => keys.indexOf(key) !== index),
        [],
      );
    });
  });

  describe('Commands tables', () => {
    const commands = manifest().contributes.commands ?? [];

    it('finds the rows of the Commands tables', () => {
      assert.ok(commandRows().length > 0, 'no table row under ## Commands names a command in a code span');
    });

    for (const command of commands) {
      it(`lists ${command.command} with its title "${command.title ?? ''}"`, () => {
        const rows = commandRows().filter((row) => row.id === command.command);
        assert.ok(rows.length > 0, `no row of the Commands tables names ${command.command}`);
        assert.deepEqual(
          rows.map((row) => row.title),
          [command.title ?? ''],
        );
      });
    }

    it('lists taskBar.revealPinComment as "Open Pin Comment"', () => {
      assert.deepEqual(
        commandRows()
          .filter((row) => row.id === COMMANDS.revealPinComment)
          .map((row) => row.title),
        ['Open Pin Comment'],
      );
    });

    it('names only commands package.json contributes', () => {
      const known = new Set(commands.map((c) => c.command));
      assert.deepEqual(
        commandRows()
          .map((row) => row.id)
          .filter((id) => !known.has(id)),
        [],
      );
    });
  });

  describe('Contents', () => {
    it('links only to headings the README has', () => {
      const anchors = new Set(docHeadings(readme()).map((h) => slug(h.text)));
      assert.deepEqual(
        contentsLinks()
          .filter((link) => !anchors.has(link.anchor))
          .map((link) => link.anchor),
        [],
      );
    });

    it('lists the Tasks view section', () => {
      const heading = tasksViewHeading();
      assert.ok(heading, 'README.md has no heading with "Tasks view"');
      assert.ok(
        contentsLinks().some((link) => link.anchor === slug(heading)),
        `the Contents list has no link to #${slug(heading)}`,
      );
    });
  });

  describe('the Tasks view section', () => {
    /** The text under the README's Tasks view heading. */
    function tasksViewSection(): string {
      const heading = tasksViewHeading();
      assert.ok(heading, 'README.md has no heading with "Tasks view"');
      return readmeSection(heading);
    }

    it('names the taskBar.view.enabled setting that turns the view on', () => {
      assert.ok(codeSpans(tasksViewSection()).includes('taskBar.view.enabled'), 'the section should name `taskBar.view.enabled`');
    });

    it('says the view is off in Restricted Mode, like the rest of Task Bar', () => {
      assert.ok(
        proseBlocks(tasksViewSection()).some((block) => /Restricted Mode/.test(block)),
        'the section should say the view is off in Restricted Mode',
      );
    });
  });

  describe('CHANGELOG.md (TB-29)', () => {
    // The announcement lives under ## Unreleased until the release workflow renames that section to the release
    // version. After that it belongs to the release, and the next ## Unreleased holds unrelated entries.
    it(`TB-29: the real CHANGELOG.md announces the Tasks view under ## ${TASKS_VIEW_RELEASE}, or under ## Unreleased before that release`, () => {
      assert.equal(announcementProblem(readDoc('CHANGELOG.md')), undefined);
    });

    it('TB-29: before promotion, accepts the announcement under ## Unreleased', () => {
      assert.equal(announcementProblem(BEFORE_PROMOTION), undefined);
    });

    it('TB-29: before promotion, fails when ## Unreleased lacks the announcement', () => {
      const without = BEFORE_PROMOTION.replace(`${ANNOUNCEMENT}\n`, '');
      assert.notEqual(announcementProblem(without), undefined);
    });

    it('TB-29: before promotion, fails when the announcement sits under an older release instead of ## Unreleased', () => {
      const misplaced = BEFORE_PROMOTION.replace(`${ANNOUNCEMENT}\n`, '').replace('- An older fix.', `${ANNOUNCEMENT}\n- An older fix.`);
      assert.notEqual(announcementProblem(misplaced), undefined);
    });

    it(`TB-29: after the release script promotes ## Unreleased to ${TASKS_VIEW_RELEASE}, accepts the announcement there`, () => {
      const promoted = promote(BEFORE_PROMOTION, TASKS_VIEW_RELEASE);
      assert.ok(!/^## Unreleased\b/m.test(promoted), 'the release script left ## Unreleased in place');
      assert.equal(announcementProblem(promoted), undefined);
    });

    it('TB-29: after promotion, accepts an unrelated next entry under a new ## Unreleased', () => {
      const next = withNextUnreleased(promote(BEFORE_PROMOTION, TASKS_VIEW_RELEASE), ['- Go to Definition opens unsaved files.']);
      assert.equal(announcementProblem(next), undefined);
    });

    it(`TB-29: after promotion, fails when ## ${TASKS_VIEW_RELEASE} lacks the announcement, even with a Tasks view fix under ## Unreleased`, () => {
      const promoted = promote(BEFORE_PROMOTION.replace(`${ANNOUNCEMENT}\n`, ''), TASKS_VIEW_RELEASE);
      const next = withNextUnreleased(promoted, ['- The Tasks view keeps its scroll position on refresh.']);
      assert.notEqual(announcementProblem(next), undefined);
    });

    it(`TB-29: after promotion, fails when the announcement moved from ## ${TASKS_VIEW_RELEASE} to the next ## Unreleased`, () => {
      const promoted = promote(BEFORE_PROMOTION.replace(`${ANNOUNCEMENT}\n`, ''), TASKS_VIEW_RELEASE);
      assert.notEqual(announcementProblem(withNextUnreleased(promoted, [ANNOUNCEMENT])), undefined);
    });

    it(`TB-29: fails when the changelog has neither ## Unreleased nor ## ${TASKS_VIEW_RELEASE}`, () => {
      assert.notEqual(announcementProblem(['# Changelog', '', '## 0.3.2', ANNOUNCEMENT, ''].join('\n')), undefined);
    });
  });

  describe('agents guide (docs/agents-task-bar.md)', () => {
    it('says in its intro that tasks also show in the Tasks view', () => {
      const guide = readDoc('docs/agents-task-bar.md');
      const firstSection = docHeadings(guide).find((h) => h.level === 2);
      const intro = guide
        .split('\n')
        .slice(0, firstSection?.line)
        .join('\n');
      assert.match(intro, /\bTasks view\b/i);
    });
  });
});
