// How the services watch the `.code-workspace` file. No `vscode` import, so the unit tests can load it.

/** Where to watch one file: a folder and a glob relative to it. */
export interface WorkspaceFileWatch {
  /** The file's parent folder, a URI path (`uri.path`). */
  folderPath: string;
  /** Glob relative to `folderPath`. Glob characters in the file name never act as a pattern. */
  glob: string;
}

/**
 * The watch for the workspace file at URI path `filePath`: its whole folder, matched by `*`. A glob made of
 * the file name would treat `[`, `{` or `*` in the name as a pattern, so the exact file is picked by
 * `isWorkspaceFileEvent` instead. The glob stays shallow: events of subfolders don't arrive.
 */
export function workspaceFileWatch(filePath: string): WorkspaceFileWatch {
  const slash = filePath.lastIndexOf('/');
  return { folderPath: slash <= 0 ? '/' : filePath.slice(0, slash), glob: '*' };
}

/** True when a watcher event for `eventUri` is about the workspace file `fileUri`. Both are `uri.toString()`. */
export function isWorkspaceFileEvent(eventUri: string, fileUri: string): boolean {
  return eventUri === fileUri;
}
