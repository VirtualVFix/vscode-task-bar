// A fake TaskBarServices the UI tests drive by hand.
import * as vscode from 'vscode';
import type { Logger, TaskBarServices } from '../../../src/contracts';
import { emptyView, type TaskEntry, type TaskView } from '../../../src/model';

/** Service methods that act on one task. */
export type EntryMethod = 'run' | 'goToDefinition' | 'revealPinComment' | 'pin' | 'unpin';

/** One recorded call to the fake. */
export type ServiceCall = { readonly method: EntryMethod; readonly entry: TaskEntry } | { readonly method: 'refresh' };

/** A logger that keeps every message. */
export class RecordingLogger implements Logger {
  readonly infos: string[] = [];
  readonly warns: string[] = [];
  readonly warnOnces: string[] = [];
  readonly errors: string[] = [];
  /** The `error` argument of each `error` call, in the same order as `errors`. */
  readonly errorCauses: unknown[] = [];

  info(message: string): void {
    this.infos.push(message);
  }

  warn(message: string): void {
    this.warns.push(message);
  }

  warnOnce(message: string): void {
    this.warnOnces.push(message);
  }

  error(message: string, error?: unknown): void {
    this.errors.push(message);
    this.errorCauses.push(error);
  }

  /** Every warning, whether written with `warn` or `warnOnce`. */
  get warnings(): string[] {
    return [...this.warns, ...this.warnOnces];
  }
}

/** Options for `FakeServices`. */
export interface FakeServicesOptions {
  /** Keep `ready` pending until the test calls `resolveReady`. */
  deferReady?: boolean;
  /** Make `ready` reject with this error, like a first load that failed. Wins over `deferReady`. */
  rejectReady?: Error;
  /** Methods that record the call and then reject with `FAKE_FAILURE`. */
  failing?: readonly EntryMethod[];
}

/** The error a failing fake method rejects with. */
export const FAKE_FAILURE = new Error('fake service failure');

/**
 * Services with a view the test sets. Actions only record the call: pin and
 * unpin don't change the view, tests do that with `setView`.
 */
export class FakeServices implements TaskBarServices {
  readonly log = new RecordingLogger();
  /** Resolved from the start, unless `deferReady` asked to wait for `resolveReady`. */
  readonly ready: Promise<void>;
  /** The fake has no history writes to wait for. */
  readonly drained: Promise<void> = Promise.resolve();
  readonly calls: ServiceCall[] = [];
  private current: TaskView;
  private readonly emitter = new vscode.EventEmitter<TaskView>();
  private markReady: () => void = () => undefined;
  private readonly failing: readonly EntryMethod[];
  readonly onDidChangeView = this.emitter.event;

  constructor(initial: TaskView = emptyView(), options: FakeServicesOptions = {}) {
    this.current = initial;
    this.failing = options.failing ?? [];
    this.ready = this.initialReady(options);
  }

  /** The `ready` promise `options` ask for: rejected, deferred or already resolved. */
  private initialReady(options: FakeServicesOptions): Promise<void> {
    if (options.rejectReady) {
      return FakeServices.rejected(options.rejectReady);
    }
    if (options.deferReady) {
      return new Promise<void>((resolve) => {
        this.markReady = resolve;
      });
    }
    return Promise.resolve();
  }

  /** A rejected `ready` that doesn't count as unhandled when nobody awaits it. */
  private static rejected(error: Error): Promise<void> {
    const failed = Promise.reject(error);
    failed.catch(() => undefined);
    return failed;
  }

  /** Resolves a deferred `ready`. Does nothing when `ready` was not deferred. */
  resolveReady(): void {
    this.markReady();
  }

  get view(): TaskView {
    return this.current;
  }

  /** Replaces the view and fires `onDidChangeView`. */
  setView(next: TaskView): void {
    this.current = next;
    this.emitter.fire(next);
  }

  /** Ends a deferred first load: sets the view, fires `onDidChangeView`, then resolves `ready`. */
  finishLoad(loaded: TaskView): void {
    this.setView(loaded);
    this.resolveReady();
  }

  /** Replaces the view without firing `onDidChangeView`, like a first scan that ends before anyone listens. */
  setViewSilently(next: TaskView): void {
    this.current = next;
  }

  /** Entries passed to one method, in call order. */
  entriesFor(method: EntryMethod): TaskEntry[] {
    return this.calls.flatMap((call) => (call.method === method ? [call.entry] : []));
  }

  /** Ids of the entries passed to one method, in call order. */
  idsFor(method: EntryMethod): string[] {
    return this.entriesFor(method).map((e) => e.id);
  }

  /** Calls that act on a task, everything but `refresh`. */
  get actionCalls(): ServiceCall[] {
    return this.calls.filter((call) => call.method !== 'refresh');
  }

  async refresh(): Promise<void> {
    this.calls.push({ method: 'refresh' });
  }

  /** By id first, then by label, over the view's groups and buttons. Hidden entries are never found. */
  findEntry(idOrLabel: string): TaskEntry | undefined {
    const entries = [
      ...this.current.groups.flatMap((g) => [...g.pinned, ...g.unpinned]),
      ...this.current.buttons,
    ]
      .map((i) => i.entry)
      .filter((e) => !e.hidden);
    return entries.find((e) => e.id === idOrLabel) ?? entries.find((e) => e.label === idOrLabel);
  }

  async run(entry: TaskEntry): Promise<void> {
    this.record('run', entry);
  }

  async goToDefinition(entry: TaskEntry): Promise<void> {
    this.record('goToDefinition', entry);
  }

  async revealPinComment(entry: TaskEntry): Promise<void> {
    this.record('revealPinComment', entry);
  }

  async pin(entry: TaskEntry): Promise<void> {
    this.record('pin', entry);
  }

  async unpin(entry: TaskEntry): Promise<void> {
    this.record('unpin', entry);
  }

  /** Records a call, then throws for a method in `failing`. */
  private record(method: EntryMethod, entry: TaskEntry): void {
    this.calls.push({ method, entry });
    if (this.failing.includes(method)) {
      throw FAKE_FAILURE;
    }
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
