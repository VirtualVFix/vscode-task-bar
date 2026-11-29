import * as vscode from 'vscode';
import { CONFIG_SECTION } from '../constants';
import {
  DEFAULT_SETTINGS,
  WORKSPACE_FOLDER_KEY,
  type OpenOn,
  type Scope,
  type Settings,
  type SortMode,
  type StatusBarItemsMode,
} from '../model';

const SCOPES: readonly Scope[] = ['all', 'current'];
const OPEN_ON: readonly OpenOn[] = ['click', 'hover', 'commandPalette'];
const SORT_MODES: readonly SortMode[] = ['tasksJson', 'alphabetical', 'recent', 'custom'];
const ITEMS_MODES: readonly StatusBarItemsMode[] = ['pinned', 'all'];

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((item) => item === value) ?? fallback;
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function limit(value: unknown, fallback: number | null): number | null {
  if (value === null) {
    return null;
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function stringItems(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * Reads every `taskBar.*` setting, using the default for a missing or invalid value.
 * `customOrder` is read per folder, and the Workspace group gets the window-level value.
 */
export function readSettings(folders: readonly vscode.WorkspaceFolder[]): Settings {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const customOrder: Record<string, string[]> = {
    [WORKSPACE_FOLDER_KEY]: stringItems(config.get<unknown>('customOrder')),
  };
  for (const folder of folders) {
    customOrder[folder.uri.toString()] = stringItems(vscode.workspace.getConfiguration(CONFIG_SECTION, folder.uri).get<unknown>('customOrder'));
  }
  return {
    scope: oneOf(config.get<unknown>('scope'), SCOPES, DEFAULT_SETTINGS.scope),
    openOn: oneOf(config.get<unknown>('list.openOn'), OPEN_ON, DEFAULT_SETTINGS.openOn),
    listSort: oneOf(config.get<unknown>('list.sort'), SORT_MODES, DEFAULT_SETTINGS.listSort),
    pinnedSort: oneOf(config.get<unknown>('pinned.sort'), SORT_MODES, DEFAULT_SETTINGS.pinnedSort),
    customOrder,
    statusBarItems: oneOf(config.get<unknown>('statusBar.items'), ITEMS_MODES, DEFAULT_SETTINGS.statusBarItems),
    statusBarLimit: limit(config.get<unknown>('statusBar.limit'), DEFAULT_SETTINGS.statusBarLimit),
    mainLabel: text(config.get<unknown>('statusBar.label'), DEFAULT_SETTINGS.mainLabel),
    mainColor: text(config.get<unknown>('statusBar.color'), DEFAULT_SETTINGS.mainColor),
    defaultColor: text(config.get<unknown>('statusBar.defaultColor'), DEFAULT_SETTINGS.defaultColor),
  };
}
