import * as vscode from 'vscode';
import { TASKS_VIEW_ID } from '../constants';
import type { TaskBarServices } from '../contracts';
import { createCommandHandlers, type CommandHandler } from './commands';
import { TaskList } from './quickPick';
import { hasShowHoverCommand, StatusBarPresenter, type PresenterOptions } from './statusBar';
import { TasksTreeProvider, type TasksViewHandle } from './tasksView';
import { trackViewEnabledContext } from './viewEnabledContext';

/** The whole UI: status bar, task list, command handlers and the optional Tasks view, following the services' view. */
export interface TaskBarUi extends vscode.Disposable {
  readonly statusBar: StatusBarPresenter;
  readonly list: TaskList;
  readonly handlers: Record<string, CommandHandler>;
  /** The Tasks view in the side bar. Undefined unless `createUi` got `tasksView: true`. */
  readonly tasksView: TasksViewHandle | undefined;
}

/** Options for `createUi`: the presenter's, and whether to register the Tasks view. */
export interface CreateUiOptions extends PresenterOptions {
  /** Register the Tasks view. Off by default, so a UI on fake services never registers the extension's own view id. */
  tasksView?: boolean;
}

/** Builds the UI for the services and renders their current view. Doesn't register commands. */
export function createUi(services: TaskBarServices, options: CreateUiOptions = {}): TaskBarUi {
  const { tasksView: withTasksView = false, ...presenterOptions } = options;
  const statusBar = new StatusBarPresenter({
    ...presenterOptions,
    warn: presenterOptions.warn ?? ((message) => services.log.warnOnce(message)),
  });
  const list = new TaskList(services);
  const handlers = createCommandHandlers({ services, list });
  let disposed = false;
  let tasksView: TasksViewHandle | undefined;
  let viewEnabledContext: vscode.Disposable | undefined;
  if (withTasksView) {
    viewEnabledContext = trackViewEnabledContext();
    const provider = new TasksTreeProvider(services);
    tasksView = { provider, treeView: vscode.window.createTreeView(TASKS_VIEW_ID, { treeDataProvider: provider }) };
  }

  statusBar.update(services.view);
  const subscription = services.onDidChangeView((view) => statusBar.update(view));
  // Until the check answers the main item opens the QuickPick. A failed check leaves it that way.
  void hasShowHoverCommand().then(
    (available) => {
      if (!disposed) {
        statusBar.setCanShowHover(available);
      }
    },
    () => undefined,
  );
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
    tasksView,
    dispose: () => {
      disposed = true;
      subscription.dispose();
      viewEnabledContext?.dispose();
      tasksView?.treeView.dispose();
      tasksView?.provider.dispose();
      list.dispose();
      statusBar.dispose();
    },
  };
}
