// Reads and merges `options.statusbar` blocks from the plain values of a task file.
import type { StatusBarLook, StatusBarOptions, TaskFileSource, TaskIcon } from '../model';

/** An icon that may still lack its `id`, because a later level can add it. */
export type IconDraft = Partial<TaskIcon>;
/** A look whose icon may still lack its `id`. */
type LookDraft = Omit<StatusBarLook, 'icon'> & { icon?: IconDraft };
/** One level of `options.statusbar`, or several levels merged. Not final until `finishOptions`. */
export type OptionsDraft = Omit<StatusBarOptions, 'icon' | 'running'> & { icon?: IconDraft; running?: LookDraft };

/** True for a plain JSON object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value when it is a non-empty string. An empty string counts as unset. */
export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Reads `{ id, color }`, keeping only the fields that are non-empty strings. */
export function readIcon(value: unknown): IconDraft | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const id = nonEmptyString(value.id);
  const color = nonEmptyString(value.color);
  if (id === undefined && color === undefined) {
    return undefined;
  }
  return { ...(id !== undefined && { id }), ...(color !== undefined && { color }) };
}

/** Reads the fields shared by a button and its running overrides. */
function readLook(raw: Record<string, unknown>): LookDraft {
  const label = nonEmptyString(raw.label);
  const icon = readIcon(raw.icon);
  const color = nonEmptyString(raw.color);
  const backgroundColor = nonEmptyString(raw.backgroundColor);
  return {
    ...(label !== undefined && { label }),
    ...(icon !== undefined && { icon }),
    ...(color !== undefined && { color }),
    ...(backgroundColor !== undefined && { backgroundColor }),
  };
}

/** Reads one `options.statusbar` object. Wrong types and unknown keys are dropped. */
function readStatusBar(raw: Record<string, unknown>): OptionsDraft {
  const detail = nonEmptyString(raw.detail);
  const filePattern = nonEmptyString(raw.filePattern);
  const running = isRecord(raw.running) ? readLook(raw.running) : undefined;
  return {
    ...readLook(raw),
    ...(typeof raw.hide === 'boolean' && { hide: raw.hide }),
    ...(detail !== undefined && { detail }),
    ...(filePattern !== undefined && { filePattern }),
    ...(running !== undefined && { running }),
  };
}

/** Reads `owner.options.statusbar`, where `owner` is the file, a task or a platform block. */
export function readStatusBarLevel(owner: unknown): OptionsDraft {
  if (!isRecord(owner) || !isRecord(owner.options) || !isRecord(owner.options.statusbar)) {
    return {};
  }
  return readStatusBar(owner.options.statusbar);
}

/** The platform block (`windows`, `osx` or `linux`) of `owner`, if it is an object. */
export function platformBlock(owner: unknown, platform: TaskFileSource['platform']): unknown {
  return isRecord(owner) ? owner[platform] : undefined;
}

/** Merges two icons field by field, `over` wins. */
function mergeIcons(base: IconDraft | undefined, over: IconDraft | undefined): IconDraft | undefined {
  return base === undefined || over === undefined ? (over ?? base) : { ...base, ...over };
}

/** Merges two looks field by field, `over` wins, icons included. */
function mergeLooks(base: LookDraft | undefined, over: LookDraft | undefined): LookDraft | undefined {
  if (base === undefined || over === undefined) {
    return over ?? base;
  }
  const icon = mergeIcons(base.icon, over.icon);
  return { ...base, ...over, ...(icon !== undefined && { icon }) };
}

/** Merges levels in order, later wins per field. Icons and running overrides merge field by field too. */
export function mergeOptions(levels: readonly OptionsDraft[]): OptionsDraft {
  let merged: OptionsDraft = {};
  for (const level of levels) {
    const icon = mergeIcons(merged.icon, level.icon);
    const running = mergeLooks(merged.running, level.running);
    merged = { ...merged, ...level, ...(icon !== undefined && { icon }), ...(running !== undefined && { running }) };
  }
  return merged;
}

/** Turns a draft icon into a real one. An icon without an `id` is dropped. */
export function finishIcon(icon: IconDraft | undefined): TaskIcon | undefined {
  return icon?.id === undefined ? undefined : { id: icon.id, ...(icon.color !== undefined && { color: icon.color }) };
}

/** Drops the icon of a look when it has no `id`. */
function finishLook(look: LookDraft): StatusBarLook {
  const { icon, ...rest } = look;
  const finished = finishIcon(icon);
  return { ...rest, ...(finished !== undefined && { icon: finished }) };
}

/** Drops icons without an `id` from a merged draft. */
export function finishOptions(draft: OptionsDraft): StatusBarOptions {
  const { icon, running, ...rest } = draft;
  const finishedIcon = finishIcon(icon);
  return {
    ...rest,
    ...(finishedIcon !== undefined && { icon: finishedIcon }),
    ...(running !== undefined && { running: finishLook(running) }),
  };
}
