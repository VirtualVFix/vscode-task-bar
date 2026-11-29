// Section B owns this file. Signature fixed by the manager.
// Until section B lands, this returns inert services: an empty view and no-op actions,
// so the UI section can activate and run without the real integration.
import * as vscode from 'vscode';
import type { CoreFunctions, Logger, TaskBarServices } from '../contracts';
import { emptyView } from '../model';

/** Creates the services and starts the first load. `core` defaults to section A's functions. */
export function createServices(_context: vscode.ExtensionContext, _core?: CoreFunctions): TaskBarServices {
  const emitter = new vscode.EventEmitter<ReturnType<typeof emptyView>>();
  const log: Logger = { info() {}, warn() {}, warnOnce() {}, error() {} };
  return {
    view: emptyView(),
    onDidChangeView: emitter.event,
    log,
    ready: Promise.resolve(),
    refresh: async () => {},
    findEntry: () => undefined,
    run: async () => {},
    goToDefinition: async () => {},
    revealPinComment: async () => {},
    pin: async () => {},
    unpin: async () => {},
    dispose: () => emitter.dispose(),
  };
}
