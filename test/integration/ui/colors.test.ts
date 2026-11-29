import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { toBackground, toForeground } from '../../../src/ui/colors';

describe('ui colors', () => {
  describe('toForeground', () => {
    it('keeps a #RRGGBB color as a string', () => {
      assert.equal(toForeground('#ff8800'), '#ff8800');
    });

    it('keeps any # value as a string', () => {
      assert.equal(toForeground('#abc'), '#abc');
    });

    it('turns a theme color id into a ThemeColor', () => {
      assert.deepEqual(toForeground('terminal.ansiGreen'), new vscode.ThemeColor('terminal.ansiGreen'));
    });

    it('returns undefined for an empty string', () => {
      assert.equal(toForeground(''), undefined);
    });

    it('returns undefined for undefined', () => {
      assert.equal(toForeground(undefined), undefined);
    });
  });

  describe('toBackground', () => {
    it('turns a supported background id into a ThemeColor', () => {
      assert.deepEqual(
        toBackground('statusBarItem.errorBackground'),
        new vscode.ThemeColor('statusBarItem.errorBackground'),
      );
    });

    it('turns any other non-empty value into a ThemeColor and leaves dropping it to VS Code', () => {
      assert.deepEqual(toBackground('editor.background'), new vscode.ThemeColor('editor.background'));
    });

    it('returns undefined for an empty string', () => {
      assert.equal(toBackground(''), undefined);
    });

    it('returns undefined for undefined', () => {
      assert.equal(toBackground(undefined), undefined);
    });
  });
});
