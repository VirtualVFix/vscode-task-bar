// Section C owns this file. It wires the services from section B to the UI.
import * as vscode from 'vscode';
import type { TaskBarExtensionApi } from './contracts';
import { createServices } from './integration';
import { registerCommands } from './ui/commands';
import { createUi } from './ui';

/** Creates the services and the UI, registers the commands and returns the services for the tests. */
export function activate(context: vscode.ExtensionContext): TaskBarExtensionApi {
  const services = createServices(context);
  const ui = createUi(services);
  // The UI goes before the services it listens to.
  context.subscriptions.push(registerCommands(ui.handlers), ui, services);
  return { services };
}

/** Nothing to do: everything is disposed through `context.subscriptions`. */
export function deactivate(): void {}
