import type * as vscode from 'vscode';
import type { Logger } from '../contracts';
import { errorMessage } from './errorMessage';

/** The output channel as a `Logger`, plus the two things only the services need. */
export interface ServiceLogger extends Logger {
  /** Forgets which messages `warnOnce` has written. */
  resetOnce(): void;
  /** Disposes the channel. Later writes are ignored. */
  dispose(): void;
}

/** Wraps a log output channel. `warnOnce` keys on the message text. */
export function createLogger(channel: vscode.LogOutputChannel): ServiceLogger {
  const seen = new Set<string>();
  let disposed = false;
  return {
    info(message) {
      if (!disposed) {
        channel.info(message);
      }
    },
    warn(message) {
      if (!disposed) {
        channel.warn(message);
      }
    },
    warnOnce(message) {
      if (!disposed && !seen.has(message)) {
        seen.add(message);
        channel.warn(message);
      }
    },
    error(message, error) {
      if (disposed) {
        return;
      }
      if (error === undefined) {
        channel.error(message);
      } else {
        channel.error(`${message}: ${errorMessage(error)}`);
      }
    },
    resetOnce() {
      seen.clear();
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        channel.dispose();
      }
    },
  };
}
