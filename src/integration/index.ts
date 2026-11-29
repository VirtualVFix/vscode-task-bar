// Section B owns this file. Signature fixed by the manager.
import type * as vscode from 'vscode';
import type { CoreFunctions, TaskBarServices } from '../contracts';

/** Creates the services and starts the first load. `core` defaults to section A's functions. */
export function createServices(_context: vscode.ExtensionContext, _core?: CoreFunctions): TaskBarServices {
  throw new Error('createServices: not implemented');
}
