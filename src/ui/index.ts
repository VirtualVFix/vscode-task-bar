import * as vscode from 'vscode';
import type { TaskBarServices } from '../contracts';
import { createCommandHandlers, type CommandHandler } from './commands';
import { TaskList } from './quickPick';
import { StatusBarPresenter, type PresenterOptions } from './statusBar';

/** The whole UI: status bar, task list and command handlers, following the services' view. */
export interface TaskBarUi extends vscode.Disposable {
  readonly statusBar: StatusBarPresenter;
  readonly list: TaskList;
  readonly handlers: Record<string, CommandHandler>;
}

/** Builds the UI for the services and renders their current view. Doesn't register commands. */
export function createUi(services: TaskBarServices, options: PresenterOptions = {}): TaskBarUi {
  const statusBar = new StatusBarPresenter(options);
  const list = new TaskList(services);
  const handlers = createCommandHandlers({ services, list });
  let disposed = false;

  statusBar.update(services.view);
  const subscription = services.onDidChangeView((view) => statusBar.update(view));
  // The first view may arrive without a change event, so render again once the services are ready.
  void services.ready.then(
    () => {
      if (!disposed) {
        statusBar.update(services.view);
      }
    },
    () => undefined,
  );

  return {
    statusBar,
    list,
    handlers,
    dispose: () => {
      disposed = true;
      subscription.dispose();
      list.dispose();
      statusBar.dispose();
    },
  };
}
