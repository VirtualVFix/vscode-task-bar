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
