// TB-22: checks the agents guide's claim about which setting runs npm scripts against the npm extension
// bundled with this VS Code. Runs on every host in the matrix: current builds have the resource-scoped
// `npm.scriptRunner` for scripts, 1.81 runs scripts with `npm.packageManager`.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readDoc, sentences } from '../../unit/docText';

/** A contributed setting as the manifest declares it. */
interface SettingSchema {
  scope?: string;
  description?: string;
  markdownDescription?: string;
}

/** The built-in npm extension, failing the test when this host has none. */
function npmExtension(): vscode.Extension<unknown> {
  const extension = vscode.extensions.getExtension('vscode.npm');
  if (!extension) {
    throw new Error('this VS Code has no built-in npm extension');
  }
  return extension;
}

/** Every setting the npm extension contributes, by key. */
function npmSettings(): { [key: string]: SettingSchema } {
  const manifest = npmExtension().packageJSON as {
    contributes?: { configuration?: { properties?: { [key: string]: SettingSchema } } | { properties?: { [key: string]: SettingSchema } }[] };
  };
  const configuration = manifest.contributes?.configuration;
  const sections = Array.isArray(configuration) ? configuration : configuration ? [configuration] : [];
  return Object.assign({}, ...sections.map((section) => section.properties ?? {})) as { [key: string]: SettingSchema };
}

/** The English description of `key`, with `%...%` placeholders looked up in the extension's `package.nls.json`. */
function settingDescription(key: string): string {
  const schema = npmSettings()[key];
  const raw = schema?.markdownDescription ?? schema?.description ?? '';
  const placeholder = /^%(.+)%$/.exec(raw);
  if (!placeholder?.[1]) {
    return raw;
  }
  const nls = JSON.parse(readFileSync(path.join(npmExtension().extensionPath, 'package.nls.json'), 'utf8')) as { [key: string]: unknown };
  const value = nls[placeholder[1]];
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** The setting this host runs npm scripts with. */
function scriptSetting(): string {
  return npmSettings()['npm.scriptRunner'] ? 'npm.scriptRunner' : 'npm.packageManager';
}

/** Sentences of the agents guide that name `setting` in backticks. */
function guideSentences(setting: string): string[] {
  return sentences(readDoc('docs/agents-task-bar.md')).filter((s) => s.includes(`\`${setting}\``));
}

describe('TB-22: npm script runner setting on this VS Code', () => {
  it(`TB-22: the npm extension of VS Code ${vscode.version} says which setting runs scripts`, () => {
    const setting = scriptSetting();
    assert.ok(npmSettings()[setting], `${setting} is not contributed`);
    assert.match(settingDescription(setting), /\bscripts?\b/i, `${setting} isn't described as running scripts: ${settingDescription(setting)}`);
  });

  it('TB-22: the setting that runs scripts is read for each folder (resource scope)', () => {
    const scope = npmSettings()[scriptSetting()]?.scope;
    assert.ok(scope === 'resource' || scope === 'language-overridable', `scope is ${String(scope)}`);
  });

  it('TB-22: the agents guide names the setting this VS Code runs npm scripts with', () => {
    const setting = scriptSetting();
    const found = guideSentences(setting).filter((s) =>
      setting === 'npm.scriptRunner' ? /\bscripts?\b/i.test(s) : /\b1\.81\b/.test(s),
    );
    assert.ok(found.length > 0, `the guide must name \`${setting}\` as what runs npm scripts on VS Code ${vscode.version}`);
  });

  it('TB-22: the agents guide says the runner setting is read for the task\'s folder', () => {
    const found = guideSentences(scriptSetting()).filter((s) => /\bfolder/i.test(s));
    assert.ok(found.length > 0, `no sentence that names \`${scriptSetting()}\` says it is read for the task's folder`);
  });

  it('TB-22: when npm.scriptRunner exists, the guide doesn\'t give npm.packageManager as the runner on this VS Code', () => {
    if (!npmSettings()['npm.scriptRunner']) {
      assert.ok(npmSettings()['npm.packageManager'], 'a host without npm.scriptRunner must have npm.packageManager');
      return;
    }
    assert.match(settingDescription('npm.packageManager'), /\binstall/i, 'on this host npm.packageManager should be the installer');
    const wrong = guideSentences('npm.packageManager').filter(
      (s) => /\b(runs?|scripts?)\b/i.test(s) && !/\b1\.81\b/.test(s) && !/\binstall/i.test(s),
    );
    assert.deepEqual(wrong, []);
  });
});
