// Runs the commands of the agents guide's Example the way VS Code runs its tasks, against harmless
// recording scripts in a temp folder whose path has spaces, so a command that splits a path fails here.
// Model of VS Code (terminal task system): variables are substituted first; a `shell` task with no
// `args` passes its `command` to the shell as is; with `args`, the command and each argument that has
// an unquoted space get strong quotes ('...') for bash and zsh; an `npm` task runs `npm run <script>`
// as a shell task in its folder or `path`; a `process` task starts the program with no shell, a bare name found on
// PATH. VS Code's quoting only looks for spaces, so a shell still reads `$`, backticks, `;` and quotes in a
// filename (TB-20): the active-file task must be a process task, and a test runs it on such a filename.
import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { docCodeBlocks, proseBlocks, readDoc, sectionText, sentences } from './docText';

const GUIDE = 'docs/agents-task-bar.md';

/** The shells VS Code uses for tasks on macOS and Linux, where they exist. */
const SHELLS = ['/bin/zsh', '/bin/bash'].filter((shell) => existsSync(shell));

/** One task of the Example, as written. */
interface ExampleTask {
  label: string;
  type?: string;
  command?: string;
  args?: unknown[];
  script?: string;
  path?: string;
  hide?: boolean;
  dependsOn?: unknown;
  options?: { cwd?: string };
}

/** What the task is meant to run: one program with these arguments, in this folder. */
interface Intent {
  /** The program as written: a bare name found on PATH, or a path. */
  program: string;
  argv: string[];
  cwd: string;
}

/** How VS Code starts it: a command line for the shell, or a program with no shell. */
type Launch = { shell: true; commandLine: string; cwd: string } | { shell: false; file: string; args: string[]; cwd: string };

/** What a recording script wrote when it ran. */
interface RunRecord {
  script: string;
  argv: string[];
  cwd: string;
}

/** The tasks of the guide's Example, parsed as JSON with comments. */
function exampleTasks(): ExampleTask[] {
  const block = docCodeBlocks(sectionText(readDoc(GUIDE), 'Example')).find((b) => b.lang === 'jsonc');
  if (!block) {
    throw new Error('the guide has no jsonc block under ## Example');
  }
  const errors: ParseError[] = [];
  const parsed = parseJsonc(block.body, errors) as { tasks?: ExampleTask[] };
  if (errors.length > 0 || !Array.isArray(parsed.tasks)) {
    throw new Error('the Example is not a tasks.json with a tasks array');
  }
  return parsed.tasks;
}

/** The labels a task's `dependsOn` names. */
function dependencies(task: ExampleTask): string[] {
  const list = Array.isArray(task.dependsOn) ? task.dependsOn : task.dependsOn === undefined ? [] : [task.dependsOn];
  return list.flatMap((item: unknown) => {
    if (typeof item === 'string') {
      return [item];
    }
    if (typeof item === 'object' && item !== null && typeof (item as { label?: unknown }).label === 'string') {
      return [(item as { label: string }).label];
    }
    return [];
  });
}

/** Variables that hold a path, which the shell would split at a space if it weren't quoted. */
const PATH_VARIABLES = [
  'file',
  'relativeFile',
  'relativeFileDirname',
  'fileDirname',
  'fileBasename',
  'fileBasenameNoExtension',
  'workspaceFolder',
  'workspaceFolderBasename',
  'fileWorkspaceFolder',
  'cwd',
];

/** Variables that hold the active file's path or part of it: text from the project's file names. */
const ACTIVE_FILE_VARIABLES = ['file', 'relativeFile', 'relativeFileDirname', 'fileDirname', 'fileBasename', 'fileBasenameNoExtension', 'fileExtname'];

/** Programs that read their arguments as shell code, or hand them to a shell script: a shell or a script runner. */
const SHELL_RUNNERS = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'powershell', 'pwsh', 'npm', 'npx', 'pnpm', 'yarn', 'bun'];

/** A folder and a file name that a shell would read as code: `$`, `$( )`, backticks, `;`, `&`, `|`, quotes, a glob and spaces. */
const ODD_DIR = 'odd $USER dir';
const ODD_FILE = 'it\'s "odd" $HOME $(touch canary-subst) `touch canary-tick` ; touch canary-semi & | * ü.test.ts';

/** Files the odd name would create in the task's folder if a shell ran it. */
const CANARIES = ['canary-subst', 'canary-tick', 'canary-semi'];

/** Paths of one run: a workspace folder and an open test file, both with spaces in their paths. */
interface Fixture {
  root: string;
  workspaceFolder: string;
  activeFile: string;
  bin: string;
  recordFile: string;
  /** The node script every recording program runs. */
  recorder: string;
}

/** The active-file variables a task uses in `command` or `args`. */
function activeFileVariables(task: ExampleTask): string[] {
  const text = JSON.stringify([task.command, task.args]);
  return ACTIVE_FILE_VARIABLES.filter((name) => text.includes(`\${${name}}`));
}

/** Replaces VS Code's predefined variables in `value`. An unknown one fails the test, so none passes unchecked. */
function substitute(value: string, fixture: Fixture): string {
  const relativeFile = path.relative(fixture.workspaceFolder, fixture.activeFile);
  const values: { [name: string]: string } = {
    file: fixture.activeFile,
    relativeFile,
    relativeFileDirname: path.dirname(relativeFile),
    fileDirname: path.dirname(fixture.activeFile),
    fileBasename: path.basename(fixture.activeFile),
    fileExtname: path.extname(fixture.activeFile),
    fileBasenameNoExtension: path.basename(fixture.activeFile, path.extname(fixture.activeFile)),
    workspaceFolder: fixture.workspaceFolder,
    workspaceFolderBasename: path.basename(fixture.workspaceFolder),
    fileWorkspaceFolder: fixture.workspaceFolder,
    cwd: fixture.workspaceFolder,
    pathSeparator: path.sep,
    lineNumber: '1',
  };
  return value.replace(/\$\{([^}]+)\}/g, (whole, name: string) => {
    const known = values[name];
    if (known === undefined) {
      throw new Error(`the Example uses ${whole}, which this test doesn't substitute yet`);
    }
    return known;
  });
}

/** Splits a command template into words at unquoted whitespace, dropping the quotes, before any substitution. */
function words(template: string): string[] {
  const found: string[] = [];
  let current = '';
  let quote: string | undefined;
  let inWord = false;
  for (const ch of template) {
    if (quote !== undefined) {
      if (ch === quote) {
        quote = undefined;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) {
        found.push(current);
        current = '';
        inWord = false;
      }
    } else {
      current += ch;
      inWord = true;
    }
  }
  if (inWord) {
    found.push(current);
  }
  return found;
}

/** VS Code's test for an argument that needs quotes: an unquoted space, unless the whole value is already quoted. */
function needsQuotes(value: string): boolean {
  if (value.length >= 2 && (value[0] === "'" || value[0] === '"') && value[0] === value[value.length - 1]) {
    return false;
  }
  let quote: string | undefined;
  for (const ch of value) {
    if (ch === quote) {
      quote = undefined;
    } else if (quote !== undefined) {
      continue;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === ' ') {
      return true;
    }
  }
  return false;
}

/** Strong-quotes `value` for bash and zsh when VS Code would. */
function quoteIfNecessary(value: string): string {
  return needsQuotes(value) ? `'${value}'` : value;
}

/** The string values of `args`; any other kind fails, because the model knows only plain strings. */
function stringArgs(task: ExampleTask): string[] {
  return (task.args ?? []).map((arg) => {
    if (typeof arg !== 'string') {
      throw new Error(`${task.label}: an argument that isn't a string, ${JSON.stringify(arg)}, isn't covered by this test`);
    }
    return arg;
  });
}

/** The folder a task runs in: `options.cwd`, else the workspace folder (or `path` for npm). */
function taskCwd(task: ExampleTask, fixture: Fixture): string {
  if (task.options?.cwd !== undefined) {
    return path.resolve(fixture.workspaceFolder, substitute(task.options.cwd, fixture));
  }
  if (task.type === 'npm' && task.path !== undefined) {
    return path.resolve(fixture.workspaceFolder, task.path);
  }
  return fixture.workspaceFolder;
}

/** What the task means to run, read word by word from the template, so `${file}` is one argument. */
function intentOf(task: ExampleTask, fixture: Fixture): Intent {
  const cwd = taskCwd(task, fixture);
  if (task.type === 'npm') {
    return { program: 'npm', argv: ['run', task.script ?? ''], cwd };
  }
  const commandWords = words(task.command ?? '').map((word) => substitute(word, fixture));
  const [program, ...rest] = commandWords;
  if (program === undefined) {
    throw new Error(`${task.label} has no command`);
  }
  return { program, argv: [...rest, ...stringArgs(task).map((arg) => substitute(arg, fixture))], cwd };
}

/** How VS Code starts the task. */
function launchOf(task: ExampleTask, fixture: Fixture): Launch {
  const cwd = taskCwd(task, fixture);
  if (task.type === 'npm') {
    return { shell: true, commandLine: ['npm', 'run', task.script ?? ''].map(quoteIfNecessary).join(' '), cwd };
  }
  const command = substitute(task.command ?? '', fixture);
  const args = stringArgs(task).map((arg) => substitute(arg, fixture));
  if (task.type === 'process') {
    // A bare name is looked up on PATH, a path is taken from the task's folder.
    return { shell: false, file: command.includes('/') ? path.resolve(cwd, command) : command, args, cwd };
  }
  if (task.args === undefined || task.args.length === 0) {
    return { shell: true, commandLine: command, cwd };
  }
  return { shell: true, commandLine: [command, ...args].map(quoteIfNecessary).join(' '), cwd };
}

/**
 * A node script that appends the program's path, its arguments and its folder to the record file. It does nothing
 * else, so a task run on it is inert. The program path comes first in its own arguments.
 */
const RECORDER = [
  "const fs = require('fs');",
  "const path = require('path');",
  "const [program = '', ...argv] = process.argv.slice(2);",
  'fs.appendFileSync(process.env.TASK_BAR_RECORD, JSON.stringify({ script: path.resolve(program), argv, cwd: process.cwd() }) + "\\n");',
  '',
].join('\n');

/** Single-quotes a word for sh. */
function shQuote(word: string): string {
  return `'${word.replace(/'/g, "'\\''")}'`;
}

/** Where the recording script for `program` goes: in the fake bin folder, or at the path the task gives. */
function scriptPathFor(program: string, cwd: string, fixture: Fixture): string {
  return program.includes('/') ? path.resolve(cwd, program) : path.join(fixture.bin, program);
}

/**
 * Writes an executable recording program at `file`. It starts this node by its full path, so a recorder named
 * `node` on the fake PATH doesn't run itself, and `"$@"` hands on every argument as it came.
 */
function writeRecorder(file: string, fixture: Fixture): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(fixture.recorder)} "$0" "$@"\n`);
  chmodSync(file, 0o755);
}

/** Runs the launch with the fake bin first on PATH (for the child only), and returns what was recorded. */
function run(launch: Launch, shell: string, fixture: Fixture): { records: RunRecord[]; output: string } {
  writeFileSync(fixture.recordFile, '');
  const env = {
    ...process.env,
    PATH: `${fixture.bin}${path.delimiter}${process.env.PATH ?? ''}`,
    TASK_BAR_RECORD: fixture.recordFile,
  };
  const result = launch.shell
    ? spawnSync(shell, ['-c', launch.commandLine], { cwd: launch.cwd, env, encoding: 'utf8' })
    : spawnSync(launch.file, launch.args, { cwd: launch.cwd, env, encoding: 'utf8' });
  const records = readFileSync(fixture.recordFile, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as RunRecord);
  return { records, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? String(result.error) : ''}` };
}

describe('agents guide commands (docs/agents-task-bar.md Example)', function () {
  let fixture: Fixture;
  /** The same workspace with the odd file active. */
  let oddFixture: Fixture;

  before(function () {
    if (process.platform === 'win32' || SHELLS.length === 0) {
      this.skip();
    }
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'task bar guide ')));
    const workspaceFolder = path.join(root, 'my project');
    const activeFile = path.join(workspaceFolder, 'src', 'unit tests', 'app one.test.ts');
    mkdirSync(path.dirname(activeFile), { recursive: true });
    writeFileSync(activeFile, '');
    const recorder = path.join(root, 'recorder.cjs');
    writeFileSync(recorder, RECORDER);
    fixture = { root, workspaceFolder, activeFile, bin: path.join(root, 'fake bin'), recordFile: path.join(root, 'record.jsonl'), recorder };
    mkdirSync(fixture.bin, { recursive: true });
    const oddFile = path.join(workspaceFolder, 'src', ODD_DIR, ODD_FILE);
    mkdirSync(path.dirname(oddFile), { recursive: true });
    writeFileSync(oddFile, '');
    oddFixture = { ...fixture, activeFile: oddFile };
  });

  after(() => {
    if (fixture) {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it('TB-20: has a task that runs the active file through ${file}', () => {
    const uses = exampleTasks().filter((task) => JSON.stringify([task.command, task.args]).includes('${file}'));
    assert.ok(uses.length > 0, 'no Example task passes ${file}');
  });

  it('TB-20: passes every path variable in args, never inside a command string', () => {
    const inCommand = exampleTasks().flatMap((task) =>
      PATH_VARIABLES.filter((name) => (task.command ?? '').includes(`\${${name}}`)).map((name) => `${task.label}: \${${name}} in "command"`),
    );
    assert.deepEqual(inCommand, [], 'a path in the command string is split by the shell at each space; put it in its own args entry');
  });

  describe('TB-20: the active file reaches its program with no shell', () => {
    /** The Example tasks that use the active file's path. */
    const activeFileTasks = (): ExampleTask[] => exampleTasks().filter((task) => activeFileVariables(task).length > 0);

    it('TB-20: runs the active file in a "process" task, so no shell reads the filename', () => {
      const tasks = activeFileTasks();
      assert.ok(tasks.length > 0, 'no Example task uses the active file');
      assert.deepEqual(
        tasks.filter((task) => task.type !== 'process').map((task) => `${task.label}: type ${String(task.type)}`),
        [],
        'a shell task quotes only spaces, so `$`, backticks, `;` and quotes in a filename still reach the shell',
      );
    });

    it("TB-20: the active-file task's program is neither a shell nor a script runner that hands the filename to one", () => {
      const wrong = activeFileTasks().flatMap((task) => {
        const program = path.basename(words(task.command ?? '')[0] ?? '').replace(/\.(exe|cmd|bat)$/i, '');
        return SHELL_RUNNERS.includes(program) ? [`${task.label}: ${program}`] : [];
      });
      assert.deepEqual(wrong, [], 'the program must take the filename as its own argument, not run it through a shell');
    });

    it('TB-20: passes each active-file variable as a whole args entry, joined to no other text', () => {
      const joined = activeFileTasks().flatMap((task) =>
        stringArgs(task)
          .filter((arg) => ACTIVE_FILE_VARIABLES.some((name) => arg.includes(`\${${name}}`)) && !/^\$\{[A-Za-z]+\}$/.test(arg))
          .map((arg) => `${task.label}: ${JSON.stringify(arg)}`),
      );
      assert.deepEqual(joined, []);
    });

    it('TB-20: the text after the Example says the active-file task runs without a shell', () => {
      const labels = activeFileTasks().map((task) => `\`${task.label}\``);
      const saying = sentences(sectionText(readDoc(GUIDE), 'Example')).filter(
        (s) => (labels.some((label) => s.includes(label)) || s.includes('${file}')) && /\bno shell\b|\bwithout a shell\b|\bprocess\b/i.test(s),
      );
      assert.ok(saying.length > 0, 'no sentence after the Example says the active-file task starts its program with no shell');
    });

    it('TB-20: the rule on running a task on the active file tells the agent to use a process task', () => {
      const blocks = proseBlocks(sectionText(readDoc(GUIDE), 'Rules')).filter((block) => block.includes('${file}'));
      assert.ok(blocks.length > 0, 'no rule says how to run a task on the active file');
      assert.deepEqual(
        blocks.filter((block) => !/"type":\s*"process"|`process`|\bprocess task\b/.test(block)),
        [],
        'a rule that passes ${file} must make it a process task',
      );
    });
  });

  it('TB-20: wires each hidden helper into some task\'s dependsOn, or doesn\'t say other tasks use it', () => {
    const tasks = exampleTasks();
    const used = new Set(tasks.flatMap(dependencies));
    const afterExample = sentences(sectionText(readDoc(GUIDE), 'Example'));
    const problems = tasks
      .filter((task) => task.hide === true && !used.has(task.label))
      .flatMap((task) =>
        afterExample
          .filter((s) => s.includes(`\`${task.label}\``) && /\b(other tasks?|used by|dependsOn|depend\w*)\b/i.test(s))
          .map((s) => `${task.label} is in no dependsOn, but the guide says: ${s}`),
      );
    assert.deepEqual(problems, []);
  });

  for (const shell of SHELLS) {
    describe(`with ${path.basename(shell)}`, () => {
      // One test per task that runs something. Read at load time, so a broken guide shows up as a load error.
      const runnable = exampleTasks().filter((task) => task.type === 'npm' || task.command !== undefined);

      it('TB-20: finds the Example tasks that run a command', () => {
        assert.ok(runnable.length > 0);
      });

      for (const task of runnable) {
        it(`TB-20: runs "${task.label}" with the exact arguments, folder and script`, () => {
          const intent = intentOf(task, fixture);
          const script = scriptPathFor(intent.program, intent.cwd, fixture);
          writeRecorder(script, fixture);
          const { records, output } = run(launchOf(task, fixture), shell, fixture);
          assert.equal(records.length, 1, `expected one run of ${script}, got ${records.length}. Output: ${output}`);
          const [record] = records;
          assert.deepEqual(
            { script: record?.script, argv: record?.argv, cwd: record?.cwd },
            { script, argv: intent.argv, cwd: intent.cwd },
          );
        });
      }

      for (const task of runnable.filter((t) => activeFileVariables(t).length > 0)) {
        it(`TB-20: hands "${task.label}" a filename with $, backticks, ;, quotes and spaces as one literal argument`, () => {
          const intent = intentOf(task, oddFixture);
          assert.ok(intent.argv.includes(oddFixture.activeFile), `the task's arguments don't hold the whole active file: ${JSON.stringify(intent.argv)}`);
          const script = scriptPathFor(intent.program, intent.cwd, oddFixture);
          writeRecorder(script, oddFixture);
          for (const name of CANARIES) {
            rmSync(path.join(intent.cwd, name), { force: true });
          }
          const { records, output } = run(launchOf(task, oddFixture), shell, oddFixture);
          assert.equal(records.length, 1, `expected one run of ${script}, got ${records.length}. Output: ${output}`);
          const [record] = records;
          assert.deepEqual({ script: record?.script, argv: record?.argv }, { script, argv: intent.argv });
          const created = CANARIES.filter((name) => existsSync(path.join(intent.cwd, name)));
          assert.deepEqual(created, [], 'a shell ran code from the filename');
        });
      }
    });
  }
});
