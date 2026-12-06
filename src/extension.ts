// Entry point: connects the services to the UI and the commands.
import * as vscode from 'vscode';
import type { TaskBarExtensionApi } from './contracts';
import { createServices } from './integration';
import { registerCommands } from './ui/commands';
import { createUi } from './ui';

/** Creates the services and the UI, registers the commands and returns the services for the tests. */
export function activate(context: vscode.ExtensionContext): TaskBarExtensionApi {
  const services = createServices(context);
  const ui = createUi(services, { tasksView: true });
  // Disposed in this order, so the commands and the UI let go of the services before the services shut down.
  context.subscriptions.push(registerCommands(ui.handlers), ui, services);
  if (context.extensionMode === vscode.ExtensionMode.Test) {
    return { services, test: { workspaceState: context.workspaceState, ui } };
  }
  return { services };
}

/** Nothing to do: everything is disposed through `context.subscriptions`. */
export function deactivate(): void {}
