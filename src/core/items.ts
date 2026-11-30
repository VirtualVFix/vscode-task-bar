// Turns task entries into the items the UI renders: fallback chains, pinning and running overrides.
import type { TaskEntry, TaskIcon, TaskItem } from '../model';

/** What an item needs to know about the window, besides its entry. */
export interface ItemContext {
  statePins: ReadonlySet<string>;
  running: ReadonlySet<string>;
  defaultColor: string;
}

/** The first value that is not undefined or empty. */
function firstSet(...values: (string | undefined)[]): string | undefined {
  return values.find((value) => value !== undefined && value !== '');
}

/** The name without running overrides: pin name, then `options.statusbar.label`, then `label`. */
export function baseName(entry: TaskEntry): string {
  return firstSet(entry.pinComment?.name, entry.statusBar.label) ?? entry.label;
}

/** The comment icon with the color of the icon it replaces, so adding the tag doesn't change the button color. */
function commentIconOf(entry: TaskEntry): TaskIcon | undefined {
  if (!entry.commentIcon) {
    return undefined;
  }
  const color = (entry.statusBar.icon ?? entry.icon)?.color;
  return { id: entry.commentIcon.id, ...(color !== undefined && { color }) };
}

/** Builds the item of `entry`. Running overrides apply only while its id is in `running`. */
export function buildItem(entry: TaskEntry, context: ItemContext): TaskItem {
  const { statusBar } = entry;
  const running = context.running.has(entry.id);
  const overrides = running ? statusBar.running : undefined;

  const name = firstSet(overrides?.label) ?? baseName(entry);
  const icon = overrides?.icon ?? commentIconOf(entry) ?? statusBar.icon ?? entry.icon;
  const detail = firstSet(entry.commentDetail, statusBar.detail, entry.detail);
  const color = firstSet(overrides?.color, statusBar.color, icon?.color, context.defaultColor);
  const backgroundColor = firstSet(overrides?.backgroundColor, statusBar.backgroundColor);
  const pinSource = entry.pinComment ? 'comment' : context.statePins.has(entry.id) ? 'state' : undefined;

  return {
    entry,
    name,
    ...(icon !== undefined && { icon }),
    ...(detail !== undefined && { detail }),
    pinned: pinSource !== undefined,
    ...(pinSource !== undefined && { pinSource }),
    running,
    ...(color !== undefined && { color }),
    ...(backgroundColor !== undefined && { backgroundColor }),
  };
}
