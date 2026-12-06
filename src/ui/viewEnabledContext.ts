// Mirrors `taskBar.view.enabled` into a context key of our own. Why: VS Code 1.81 doesn't show a view gated only by
// `config.taskBar.view.enabled` when the setting turns on at run time, so the view's `when` also reads this key.
// Newer builds use the config key from startup, before the extension activates.
import * as vscode from 'vscode';
import { CONFIG_SECTION } from '../constants';

/** The context key the Tasks view's `when` clause reads next to `config.taskBar.view.enabled`. */
export const VIEW_ENABLED_CONTEXT_KEY = 'taskBar.viewEnabled';

/** The setting that turns the Tasks view on. */
export const VIEW_ENABLED_SETTING = `${CONFIG_SECTION}.view.enabled`;

/** What `trackViewEnabledContext` depends on. The defaults are VS Code's own. */
export interface ViewEnabledEnvironment {
  /** Sets a context key. */
  setContext?: (key: string, value: boolean) => Thenable<unknown>;
  /** Reads the setting. */
  readEnabled?: () => boolean;
  /** Subscribes to configuration changes. */
  onDidChangeConfiguration?: (listener: (event: vscode.ConfigurationChangeEvent) => void) => vscode.Disposable;
}

/** Sets the context key from the setting now and on every change of the setting, until disposed. */
export function trackViewEnabledContext(environment: ViewEnabledEnvironment = {}): vscode.Disposable {
  const setContext =
    environment.setContext ?? ((key, value) => vscode.commands.executeCommand('setContext', key, value));
  const readEnabled =
    environment.readEnabled ?? (() => vscode.workspace.getConfiguration(CONFIG_SECTION).get('view.enabled') === true);
  const onChange = environment.onDidChangeConfiguration ?? vscode.workspace.onDidChangeConfiguration;

  const apply = (): void => {
    // A failed setContext leaves the key as it was. The config key still works on builds that honor it.
    void Promise.resolve(setContext(VIEW_ENABLED_CONTEXT_KEY, readEnabled())).catch(() => undefined);
  };
  apply();
  return onChange((event) => {
    if (event.affectsConfiguration(VIEW_ENABLED_SETTING)) {
      apply();
    }
  });
}
