// Entry point: connects the services to the UI and the commands.
import * as vscode from 'vscode';
import type { TaskBarExtensionApi, TaskBarServices } from './contracts';
import { createServices, stopServices } from './integration';
import { registerCommands } from './ui/commands';
import { createUi } from './ui';

/** The services of this activation, so `deactivate` can wait for them. */
let active: TaskBarServices | undefined;

/** Creates the services and the UI, registers the commands and returns the services for the tests. */
export function activate(context: vscode.ExtensionContext): TaskBarExtensionApi {
  const services = createServices(context);
  active = services;
  const ui = createUi(services, { tasksView: true });
  // `deactivate` stops the services first. The subscriptions are disposed after that, in this order, and the services'
  // second dispose does nothing.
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
  return services ? stopServices(services) : undefined;
}
