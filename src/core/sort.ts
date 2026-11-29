// The four sort modes of the task list. Every mode keeps `tasksJson` order for ties.
import type { Settings, SortMode, TaskItem } from '../model';
import { baseName } from './items';

/** What sorting needs from the settings and the history. */
export interface SortContext {
  history: Readonly<Record<string, number>>;
  folderKey: string;
  /** `taskBar.customOrder` as given. Only read in `custom` mode, so a bad value can't break the other modes. */
  customOrder: Settings['customOrder'];
}

const collator = new Intl.Collator(undefined, { sensitivity: 'accent' });
const LEADING_ICONS = /^(?:\s*\$\([^)]*\))*\s*/;

/** The name used for alphabetical order: no running label, no leading `$(icon)` parts. */
function sortName(item: TaskItem): string {
  return baseName(item.entry).replace(LEADING_ICONS, '');
}

/** The labels listed for a folder, first one first. Anything but an array is ignored, and so is any non-string item. */
function readCustomOrder(context: SortContext): string[] {
  const value: unknown = context.customOrder?.[context.folderKey];
  return Array.isArray(value) ? value.filter((label): label is string => typeof label === 'string') : [];
}

/** Maps each label to its first position in `order`, so a repeated label keeps its earliest place. */
function firstPositions(order: readonly string[]): Map<string, number> {
  const positions = new Map<string, number>();
  order.forEach((label, position) => {
    if (!positions.has(label)) {
      positions.set(label, position);
    }
  });
  return positions;
}

/** Compares two items in `mode`. Returns 0 only for the same index. */
function compare(mode: SortMode, context: SortContext): (a: TaskItem, b: TaskItem) => number {
  const byIndex = (a: TaskItem, b: TaskItem): number => a.entry.index - b.entry.index;
  switch (mode) {
    case 'alphabetical':
      return (a, b) => collator.compare(sortName(a), sortName(b)) || byIndex(a, b);
    case 'recent':
      return (a, b) => {
        const lastA = context.history[a.entry.id];
        const lastB = context.history[b.entry.id];
        if (lastA === undefined || lastB === undefined) {
          return lastA === lastB ? byIndex(a, b) : lastA === undefined ? 1 : -1;
        }
        return lastB - lastA || byIndex(a, b);
      };
    case 'custom': {
      const order = readCustomOrder(context);
      const positions = firstPositions(order);
      const unlisted = order.length;
      return (a, b) => (positions.get(a.entry.label) ?? unlisted) - (positions.get(b.entry.label) ?? unlisted) || byIndex(a, b);
    }
    case 'tasksJson':
    default:
      return byIndex;
  }
}

/** Returns a sorted copy of `items`. */
export function sortItems(items: readonly TaskItem[], mode: SortMode, context: SortContext): TaskItem[] {
  return [...items].sort(compare(mode, context));
}
