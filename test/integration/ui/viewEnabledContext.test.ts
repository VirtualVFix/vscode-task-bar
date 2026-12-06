// The context key that shows the Tasks view on VS Code versions that ignore `config.<setting>` in a view's `when`.
// Driven with fakes, so the real key and the real setting stay untouched.
import * as assert from 'node:assert/strict';
import type * as vscode from 'vscode';
import { trackViewEnabledContext, VIEW_ENABLED_CONTEXT_KEY, VIEW_ENABLED_SETTING } from '../../../src/ui/viewEnabledContext';

/** A configuration change event for the given settings. */
type ChangeEvent = vscode.ConfigurationChangeEvent;

/** Fakes for the three things `trackViewEnabledContext` depends on. */
class FakeEnvironment {
  enabled = false;
  readonly contexts: Array<[string, boolean]> = [];
  private listeners = new Set<(event: ChangeEvent) => void>();

  /** Makes `setContext` reject with this error, like a command that failed. */
  failure: Error | undefined;

  readonly setContext = (key: string, value: boolean): Thenable<unknown> => {
    this.contexts.push([key, value]);
    return this.failure ? Promise.reject(this.failure) : Promise.resolve();
  };

  readonly readEnabled = (): boolean => this.enabled;

  readonly onDidChangeConfiguration = (listener: (event: ChangeEvent) => void): vscode.Disposable => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };

  /** Number of live listeners. */
  get listenerCount(): number {
    return this.listeners.size;
  }

  /** Fires a change that affects only the settings in `changed`. */
  change(...changed: string[]): void {
    const event = { affectsConfiguration: (section: string) => changed.includes(section) } as ChangeEvent;
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}

describe('ui trackViewEnabledContext', () => {
  let env = new FakeEnvironment();
  let tracker: vscode.Disposable | undefined;

  /** Starts tracking on the fake environment. */
  function track(): vscode.Disposable {
    tracker = trackViewEnabledContext(env);
    return tracker;
  }

  afterEach(() => {
    tracker?.dispose();
    tracker = undefined;
    env = new FakeEnvironment();
  });

  it('uses the context key taskBar.viewEnabled and the setting taskBar.view.enabled', () => {
    assert.equal(VIEW_ENABLED_CONTEXT_KEY, 'taskBar.viewEnabled');
    assert.equal(VIEW_ENABLED_SETTING, 'taskBar.view.enabled');
  });

  it('sets the key to false at once when the setting is off', () => {
    env.enabled = false;
    track();
    assert.deepEqual(env.contexts, [[VIEW_ENABLED_CONTEXT_KEY, false]]);
  });

  it('sets the key to true at once when the setting is on', () => {
    env.enabled = true;
    track();
    assert.deepEqual(env.contexts, [[VIEW_ENABLED_CONTEXT_KEY, true]]);
  });

  it('follows the setting when it turns on and off', () => {
    track();
    env.enabled = true;
    env.change(VIEW_ENABLED_SETTING);
    env.enabled = false;
    env.change(VIEW_ENABLED_SETTING);
    assert.deepEqual(env.contexts, [
      [VIEW_ENABLED_CONTEXT_KEY, false],
      [VIEW_ENABLED_CONTEXT_KEY, true],
      [VIEW_ENABLED_CONTEXT_KEY, false],
    ]);
  });

  it('ignores a change of another setting', () => {
    track();
    env.enabled = true;
    env.change('taskBar.scope', 'editor.fontSize');
    assert.deepEqual(env.contexts, [[VIEW_ENABLED_CONTEXT_KEY, false]]);
  });

  it('stops following the setting after dispose', () => {
    const subscription = track();
    subscription.dispose();
    assert.equal(env.listenerCount, 0);
    env.enabled = true;
    env.change(VIEW_ENABLED_SETTING);
    assert.deepEqual(env.contexts, [[VIEW_ENABLED_CONTEXT_KEY, false]]);
  });

  it('survives a failing setContext without an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      env.failure = new Error('setContext failed');
      env.enabled = true;
      assert.doesNotThrow(() => track());
      env.change(VIEW_ENABLED_SETTING);
      // An unhandled rejection is reported after the current turn, so give it a few.
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual(env.contexts, [
        [VIEW_ENABLED_CONTEXT_KEY, true],
        [VIEW_ENABLED_CONTEXT_KEY, true],
      ]);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
