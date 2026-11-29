import * as vscode from 'vscode';

/** Foreground color: `#RRGGBB` (or any `#` value) stays a string, any other non-empty value becomes a `ThemeColor`. */
export function toForeground(value: string | undefined): string | vscode.ThemeColor | undefined {
  const color = value?.trim();
  if (!color) {
    return undefined;
  }
  return color.startsWith('#') ? color : new vscode.ThemeColor(color);
}

/** Background color: a `ThemeColor` for any non-empty value. VS Code itself drops unsupported ids. */
export function toBackground(value: string | undefined): vscode.ThemeColor | undefined {
  const color = value?.trim();
  return color ? new vscode.ThemeColor(color) : undefined;
}
