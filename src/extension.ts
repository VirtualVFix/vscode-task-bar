// Entry point: connects the services to the UI and the commands.
import * as vscode from 'vscode';
import type { TaskBarExtensionApi, TaskBarServices } from './contracts';
import { createServices } from './integration';
import { registerCommands } from './ui/commands';
import { createUi } from './ui';

/** The services of this activation, so `deactivate` can wait for them. */
let active: TaskBarServices | undefined;

/** Creates the services and the UI, registers the commands and returns the services for the tests. */
export function activate(context: vscode.ExtensionContext): TaskBarExtensionApi {
  const services = createServices(context);
  active = services;
  const ui = createUi(services, { tasksView: true });
  // Disposed in this order, so the commands and the UI let go of the services before the services shut down.
  context.subscriptions.push(registerCommands(ui.handlers), ui, services);
  if (context.extensionMode === vscode.ExtensionMode.Test) {
    return { services, test: { workspaceState: context.workspaceState, ui } };
  }
  return { services };
}

/**
 * Everything is disposed through `context.subscriptions`. The host doesn't wait for that, so this stops the services
 * itself (disposing twice is harmless) and returns the promise that ends once the accepted history writes are saved.
 */
export function deactivate(): Promise<void> | undefined {
  const services = active;
  active = undefined;
  services?.dispose();
  return services?.drained;
}
