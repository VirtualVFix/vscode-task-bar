import * as vscode from 'vscode';
import { taskId, WORKSPACE_FOLDER_KEY } from '../model';

/** Folder key of a VS Code task's scope. Global and other scopes have none and are ignored. */
export function folderKeyOfScope(scope: vscode.Task['scope']): string | undefined {
  if (scope === vscode.TaskScope.Workspace) {
    return WORKSPACE_FOLDER_KEY;
  }
  if (typeof scope === 'object' && scope !== null) {
    return scope.uri.toString();
  }
  return undefined;
}

/** The id of the entry a VS Code task corresponds to, whatever its source: same name and scope. */
export function entryIdOfTask(task: vscode.Task): string | undefined {
  const key = folderKeyOfScope(task.scope);
  return key === undefined ? undefined : taskId(key, task.name);
}

/** The result of looking for the VS Code task of an entry. */
export interface TaskMatch {
  task: vscode.Task | undefined;
  /** Several tasks matched with no `Workspace` source to prefer. The first is in `task`. */
  ambiguous: readonly vscode.Task[];
}

/**
 * Picks the task named `label` from the tasks of one folder. A task from tasks.json has the
 * `Workspace` source and wins. Otherwise any source will do, because a tasks.json entry that
 * customizes a detected task (npm, for example) comes back with the provider's source.
 */
export function pickTask(tasks: readonly vscode.Task[], label: string): TaskMatch {
  const named = tasks.filter((task) => task.name === label);
  const own = named.find((task) => task.source === 'Workspace');
  if (own) {
    return { task: own, ambiguous: [] };
  }
  return { task: named[0], ambiguous: named.length > 1 ? named : [] };
}
