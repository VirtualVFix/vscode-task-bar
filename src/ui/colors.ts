import * as vscode from 'vscode';

/**
 * Foreground color: any `#` value stays a string (VS Code takes `#RGB`, `#RRGGBB` and `#RRGGBBAA`), any other non-empty
 * value becomes a `ThemeColor`. Blank means no color.
 */
export function toForeground(value: string | undefined): string | vscode.ThemeColor | undefined {
  const color = value?.trim();
  if (!color) {
    return undefined;
  }
  return color.startsWith('#') ? color : new vscode.ThemeColor(color);
}

/**
 * Background color: a `ThemeColor` for any non-empty value. A status bar item can't take a hex background, and VS Code
 * silently drops every id except `statusBarItem.errorBackground` and `statusBarItem.warningBackground`.
 */
export function toBackground(value: string | undefined): vscode.ThemeColor | undefined {
  const color = value?.trim();
  return color ? new vscode.ThemeColor(color) : undefined;
}
