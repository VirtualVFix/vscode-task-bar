// V-04: `taskBar.runTask` dispatches the real fixture tasks through VS Code, with nothing stubbed. Each fixture command
// that a test runs ends with its own exit code, so the result shows which definition ran, not only its name.
import * as assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as vscode from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { TaskBarServices } from '../../../src/contracts';
import { taskId, WORKSPACE_FOLDER_KEY } from '../../../src/model';
import { folderNamed, keyOf, sleep, TASK_TIMEOUT_MS, tasksJsonUri, useE2e, waitFor } from './helpers';

/** The exit code each command ends with, from the fixture files and the task this file adds to beta. */
const EXIT = {
  workspaceHello: 41,
  alphaTest: 42,
  alphaDuplicateTest: 43,
  betaTest: 44,
  /** The first `os command` this file adds to beta, with the command its block for this OS gives it. */
  osCommandFirst: 45,
  /** The base command of both `os command` tasks: only the second one runs it. */
  osCommandBase: 46,
};

/** How long a test may wait for VS Code to see a changed tasks.json. */
const HOST_RELOAD_TIMEOUT_MS = 15000;

/** A task process that ended. */
interface Finished {
  readonly execution: vscode.TaskExecution;
  readonly exitCode: number | undefined;
}

/** Runs `arg` through the registered command and resolves when the process of a task named `name` ends. */
async function dispatch(arg: string, name: string): Promise<Finished> {
  const disposables: vscode.Disposable[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = new Promise<Finished>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`task "${name}" did not end within ${TASK_TIMEOUT_MS} ms`)), TASK_TIMEOUT_MS);
    disposables.push(
      vscode.tasks.onDidEndTaskProcess((event) => {
        if (event.execution.task.name === name) {
          resolve({ execution: event.execution, exitCode: event.exitCode });
        }
      }),
    );
  });
  ended.catch(() => undefined);
  try {
    await vscode.commands.executeCommand(COMMANDS.runTask, arg);
    return await ended;
  } finally {
    clearTimeout(timer);
    disposables.forEach((disposable) => disposable.dispose());
  }
}

/** Folder key of a task's scope, `$workspace` for the workspace file, undefined for other scopes. */
function scopeKey(task: vscode.Task): string | undefined {
  if (task.scope === vscode.TaskScope.Workspace) {
    return WORKSPACE_FOLDER_KEY;
  }
  return typeof task.scope === 'object' ? task.scope.uri.toString() : undefined;
}

/** Waits until VS Code's own task list has (or no longer has) a task named `name` in `folder`. */
async function hostHasTask(name: string, folder: vscode.WorkspaceFolder, present: boolean): Promise<void> {
  const deadline = Date.now() + HOST_RELOAD_TIMEOUT_MS;
  for (;;) {
    const tasks = await vscode.tasks.fetchTasks();
    if (tasks.some((task) => task.name === name && scopeKey(task) === keyOf(folder)) === present) {
      return;
    }
    if (Date.now() >= deadline) {
      assert.fail(`VS Code should ${present ? 'see' : 'drop'} "${name}" in ${folder.name} within ${HOST_RELOAD_TIMEOUT_MS} ms`);
    }
    await sleep(200);
  }
}

/** Waits until the extension has (or no longer has) the entry with `id`. */
async function extensionHasEntry(services: TaskBarServices, id: string, present: boolean): Promise<void> {
  await waitFor(() => (services.findEntry(id)?.id === id) === present, `the extension should ${present ? 'load' : 'drop'} ${id}`);
}

/** Adds a task object at the start of the root `"tasks": [` array of a tasks.json text. */
function withTask(text: string, task: string): string {
  const marker = '"tasks": [';
  const at = text.indexOf(marker);
  assert.ok(at >= 0, 'the tasks.json should have a "tasks": [ array');
  const insertAt = at + marker.length;
  return `${text.slice(0, insertAt)}\n    ${task},${text.slice(insertAt)}`;
}

describe('e2e: V-04 dispatching real tasks through taskBar.runTask', () => {
  const e2e = useE2e();

  it('V-04 runs the workspace-file task in the Workspace scope', async () => {
    const finished = await dispatch(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'), 'workspace hello');
    assert.equal(finished.execution.task.scope, vscode.TaskScope.Workspace);
  });

  it('V-04 runs the workspace-file task to its end with its own exit code', async () => {
    const finished = await dispatch(taskId(WORKSPACE_FOLDER_KEY, 'workspace hello'), 'workspace hello');
    assert.equal(finished.exitCode, EXIT.workspaceHello);
  });

  it('V-04 runs the first "test" of alpha, not the duplicate label below it', async () => {
    const finished = await dispatch(taskId(keyOf(folderNamed('alpha')), 'test'), 'test');
    assert.equal(scopeKey(finished.execution.task), keyOf(folderNamed('alpha')));
    assert.equal(finished.exitCode, EXIT.alphaTest, `exit code ${EXIT.alphaDuplicateTest} would mean the duplicate ran`);
  });

  // Both tasks share the base command. Every OS block of the first replaces it, so whatever OS runs the test, the
  // first task runs a command the second never runs, and matching the written base command would pick the second.
  it('TB-04 runs the first same-label task when its block for this OS replaces the base command the second one runs', async function () {
    this.timeout(60000);
    const services = e2e().extension.services;
    const beta = folderNamed('beta');
    const id = taskId(keyOf(beta), 'os command');
    const file = tasksJsonUri(beta).fsPath;
    const original = await fs.readFile(file, 'utf8');
    const base = `"command": "echo os command base; exit ${EXIT.osCommandBase}"`;
    const override = `{ "command": "echo os command first; exit ${EXIT.osCommandFirst}" }`;
    const first = `{ "label": "os command", "type": "shell", ${base}, "windows": ${override}, "osx": ${override}, "linux": ${override}, "problemMatcher": [] }`;
    const second = `{ "label": "os command", "type": "shell", ${base}, "problemMatcher": [] }`;
    try {
      await fs.writeFile(file, withTask(original, `${first},\n    ${second}`), 'utf8');
      await hostHasTask('os command', beta, true);
      await extensionHasEntry(services, id, true);

      const finished = await dispatch(id, 'os command');
      assert.equal(scopeKey(finished.execution.task), keyOf(beta));
      assert.equal(finished.exitCode, EXIT.osCommandFirst, `exit code ${EXIT.osCommandBase} would mean the second task ran`);
    } finally {
      await fs.writeFile(file, original, 'utf8');
      await hostHasTask('os command', beta, false);
      await extensionHasEntry(services, id, false);
    }
  });

  it('V-04 runs the task of each folder when two folders share a label', async function () {
    this.timeout(60000);
    const services = e2e().extension.services;
    const alpha = folderNamed('alpha');
    const beta = folderNamed('beta');
    const betaTestId = taskId(keyOf(beta), 'test');
    const file = tasksJsonUri(beta).fsPath;
    const original = await fs.readFile(file, 'utf8');
    try {
      await fs.writeFile(
        file,
        withTask(original, `{ "label": "test", "type": "shell", "command": "echo test beta; exit ${EXIT.betaTest}", "problemMatcher": [] }`),
        'utf8',
      );
      await hostHasTask('test', beta, true);
      await extensionHasEntry(services, betaTestId, true);

      const inBeta = await dispatch(betaTestId, 'test');
      assert.equal(scopeKey(inBeta.execution.task), keyOf(beta));
      assert.equal(inBeta.exitCode, EXIT.betaTest);

      const inAlpha = await dispatch(taskId(keyOf(alpha), 'test'), 'test');
      assert.equal(scopeKey(inAlpha.execution.task), keyOf(alpha));
      assert.equal(inAlpha.exitCode, EXIT.alphaTest);
    } finally {
      await fs.writeFile(file, original, 'utf8');
      await hostHasTask('test', beta, false);
      await extensionHasEntry(services, betaTestId, false);
    }
  });
});
