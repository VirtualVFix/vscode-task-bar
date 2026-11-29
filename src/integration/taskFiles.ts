import * as vscode from 'vscode';
import type { Logger } from '../contracts';
import { WORKSPACE_FOLDER_KEY, type TaskFileSource } from '../model';
import { errorMessage } from './errorMessage';
import { platformOf } from './platform';

/** One task file the services read: a folder's `.vscode/tasks.json` or the `.code-workspace` file. */
export interface TaskFileLocation {
  /** Same as `source.folderKey`. */
  key: string;
  /** The file to read. */
  uri: vscode.Uri;
  source: TaskFileSource;
  /** The workspace folder, or undefined for the workspace file. */
  folder?: vscode.WorkspaceFolder;
}

/** Where a folder keeps its tasks, relative to the folder. */
export const TASKS_JSON_PATH = '.vscode/tasks.json';

/** Task files of the window in listing order: every folder, then the workspace file when there is one. */
export function listTaskFiles(): TaskFileLocation[] {
  const platform = platformOf(process.platform);
  const files: TaskFileLocation[] = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const key = folder.uri.toString();
    const uri = vscode.Uri.joinPath(folder.uri, TASKS_JSON_PATH);
    files.push({ key, uri, folder, source: { folderKey: key, fileUri: uri.toString(), kind: 'tasksJson', platform } });
  }
  const workspaceFile = vscode.workspace.workspaceFile;
  // An untitled workspace has no file on disk to read.
  if (workspaceFile && workspaceFile.scheme !== 'untitled') {
    files.push({
      key: WORKSPACE_FOLDER_KEY,
      uri: workspaceFile,
      source: { folderKey: WORKSPACE_FOLDER_KEY, fileUri: workspaceFile.toString(), kind: 'workspaceFile', platform },
    });
  }
  return files;
}

function isNotFound(error: unknown): boolean {
  if (error instanceof vscode.FileSystemError) {
    return error.code === 'FileNotFound' || error.name.includes('FileNotFound') || error.name.includes('EntryNotFound');
  }
  return false;
}

/**
 * Reads a task file as UTF-8 text through `workspace.fs`, so it works in remote windows.
 * Returns undefined when the file is missing (no warning) or unreadable (a warning).
 */
export async function readTaskFile(uri: vscode.Uri, log: Pick<Logger, 'warnOnce'>): Promise<string | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    // The parser reports a BOM as an invalid symbol, but editors on Windows add one often.
    return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  } catch (error) {
    if (!isNotFound(error)) {
      log.warnOnce(`Can't read ${displayName(uri)}: ${errorMessage(error)}`);
    }
    return undefined;
  }
}

/** The path shown in log lines: relative to the workspace, with the folder name when there are several. */
export function displayName(uri: vscode.Uri): string {
  return vscode.workspace.asRelativePath(uri);
}
