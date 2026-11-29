import type * as vscode from 'vscode';
import { STATE_KEYS } from '../constants';

/** Reads the pinned ids. Anything that isn't a list of strings is dropped. */
export function readPins(memento: vscode.Memento): string[] {
  const stored = memento.get<unknown>(STATE_KEYS.pins);
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.filter((item): item is string => typeof item === 'string');
}

/** Reads the run history. Anything that isn't a finite number under a string key is dropped. */
export function readHistory(memento: vscode.Memento): Record<string, number> {
  const stored = memento.get<unknown>(STATE_KEYS.history);
  const history: Record<string, number> = {};
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return history;
  }
  for (const [id, stamp] of Object.entries(stored)) {
    if (typeof stamp === 'number' && Number.isFinite(stamp)) {
      history[id] = stamp;
    }
  }
  return history;
}

/** Stores `id` as pinned. Ids of tasks that are gone stay, so a broken file doesn't lose pins. */
export async function addPin(memento: vscode.Memento, id: string): Promise<void> {
  const pins = readPins(memento);
  if (!pins.includes(id)) {
    await memento.update(STATE_KEYS.pins, [...pins, id]);
  }
}

/** Removes `id` from the stored pins. */
export async function removePin(memento: vscode.Memento, id: string): Promise<void> {
  const pins = readPins(memento);
  if (pins.includes(id)) {
    await memento.update(
      STATE_KEYS.pins,
      pins.filter((pin) => pin !== id),
    );
  }
}

/** Stores the start time of `id` and drops history of ids not in `knownIds`, so the record stays bounded. */
export async function recordStart(memento: vscode.Memento, id: string, knownIds: ReadonlySet<string>, now: number): Promise<void> {
  const next: Record<string, number> = {};
  for (const [known, stamp] of Object.entries(readHistory(memento))) {
    if (knownIds.has(known)) {
      next[known] = stamp;
    }
  }
  next[id] = now;
  await memento.update(STATE_KEYS.history, next);
}
