import type { TaskFileSource } from '../model';

/** Maps Node's `process.platform` to the platform block names of tasks.json. */
export function platformOf(nodePlatform: string): TaskFileSource['platform'] {
  if (nodePlatform === 'win32') {
    return 'windows';
  }
  return nodePlatform === 'darwin' ? 'osx' : 'linux';
}
