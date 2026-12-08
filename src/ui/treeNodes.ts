// The rows of the Tasks view, built from the TaskView. No `vscode` import, so unit tests can use it.
import { ICON_ID_PATTERN, type TaskItem, type TaskView } from '../model';
import { buttonAccessibilityLabel, COMMENT_PIN_TOOLTIP, displayName, groupItems, groupLabel, pinAction, rowIconId, stripIcons } from './text';

/** What the inline buttons of a task row key on: the pin button it gets. */
export type TaskContextValue = 'taskBar.task.unpinned' | 'taskBar.task.pinned' | 'taskBar.task.commentPin';

/** A task row of the Tasks view. */
export interface TaskNode {
  readonly kind: 'task';
  /** The task id, `entry.id`. */
  readonly id: string;
  readonly task: TaskItem;
  /** The display name without `$(icon)` syntax, or the entry label when that is blank. */
  readonly label: string;
  /** The detail, when there is one. */
  readonly description?: string;
  readonly tooltip: string;
  /** Codicon id, spinning while the task runs. */
  readonly iconId?: string;
  /** Theme color id of the icon. */
  readonly iconColor?: string;
  readonly contextValue: TaskContextValue;
  readonly accessibilityLabel: string;
}

/** A folder row of the Tasks view, shown with two or more groups. */
export interface GroupNode {
  readonly kind: 'group';
  /** Unique, and never equal to a task id. */
  readonly id: string;
  readonly label: string;
  readonly folderKey: string;
  readonly children: readonly TaskNode[];
}

/** A row of the Tasks view. */
export type TreeNode = GroupNode | TaskNode;

/** The prefix of a group id. A task id starts with a folder key, which is a URI or `$workspace`, never with `#`. */
const GROUP_ID_PREFIX = '#group:';

/** The first `$(icon)` or `$(icon~spin)` in a name. */
const NAME_ICON = new RegExp(`\\$\\((${ICON_ID_PATTERN})\\)`);

/** True for the id of a group row. */
export function isGroupId(id: string): boolean {
  return id.startsWith(GROUP_ID_PREFIX);
}

/** What a row's inline buttons key on, by what the pin button does. */
const CONTEXT_BY_PIN_ACTION = {
  pin: 'taskBar.task.unpinned',
  unpin: 'taskBar.task.pinned',
  revealPinComment: 'taskBar.task.commentPin',
} as const satisfies Record<ReturnType<typeof pinAction>, TaskContextValue>;

/** The tooltip of a row: the name, whether it runs, the detail, and a note on a pin that lives in the task file. */
function tooltipOf(item: TaskItem, label: string, detail: string | undefined): string {
  const lines = [item.running ? `${label} (running)` : label];
  if (detail) {
    lines.push(detail);
  }
  if (pinAction(item) === 'revealPinComment') {
    lines.push(COMMENT_PIN_TOOLTIP);
  }
  return lines.join('\n');
}

/** The task row of an item. */
function taskNode(item: TaskItem): TaskNode {
  const label = stripIcons(displayName(item)).trim() || item.entry.label;
  const detail = (item.detail === undefined ? '' : stripIcons(item.detail).trim()) || undefined;
  // Like the menu, which draws `$(icon)` in the name: a task with no icon of its own shows the one its name has.
  const iconId = rowIconId(item) ?? NAME_ICON.exec(displayName(item))?.[1];
  const iconColor = item.icon?.color;
  return {
    kind: 'task',
    id: item.entry.id,
    task: item,
    label,
    ...(detail === undefined ? {} : { description: detail }),
    tooltip: tooltipOf(item, label, detail),
    ...(iconId === undefined ? {} : { iconId }),
    ...(iconColor === undefined || iconColor === '' ? {} : { iconColor }),
    contextValue: CONTEXT_BY_PIN_ACTION[pinAction(item)],
    accessibilityLabel: buttonAccessibilityLabel(item),
  };
}

/** The root rows of the Tasks view: group rows with two or more groups, else the task rows. */
export function buildTreeNodes(view: TaskView): TreeNode[] {
  const groups = view.groups.filter((group) => group.pinned.length + group.unpinned.length > 0);
  if (!view.showGroupHeaders) {
    return groups.flatMap((group) => groupItems(group).map(taskNode));
  }
  return groups.map(
    (group): GroupNode => ({
      kind: 'group',
      id: `${GROUP_ID_PREFIX}${group.folder.key}`,
      label: groupLabel(group),
      folderKey: group.folder.key,
      children: groupItems(group).map(taskNode),
    }),
  );
}

/** The row with `id` among `roots` and their children, or undefined. */
export function findTreeNode(roots: readonly TreeNode[], id: string): TreeNode | undefined {
  for (const node of roots) {
    if (node.id === id) {
      return node;
    }
    if (node.kind === 'group') {
      const child = node.children.find((candidate) => candidate.id === id);
      if (child) {
        return child;
      }
    }
  }
  return undefined;
}

/** Row and parent lookups by id over one set of rows. */
export interface TreeNodeIndex {
  /** The row with `id`, or undefined when the view has none. */
  find(id: string): TreeNode | undefined;
  /** The id of the group row that holds the task row `id`. Undefined for group rows, root task rows and unknown ids. */
  parentOf(id: string): string | undefined;
}

/**
 * Indexes `roots` and their children by id in one pass, so a full render of the tree costs one lookup per row and not
 * one scan. The first row with an id wins, as in `findTreeNode`.
 */
export function indexTreeNodes(roots: readonly TreeNode[]): TreeNodeIndex {
  const nodes = new Map<string, TreeNode>();
  const parents = new Map<string, string>();
  const add = (node: TreeNode, parentId?: string): void => {
    const id = node.id;
    if (!nodes.has(id)) {
      nodes.set(id, node);
      if (parentId !== undefined) {
        parents.set(id, parentId);
      }
    }
  };
  for (const node of roots) {
    add(node);
    if (node.kind === 'group') {
      const groupId = node.id;
      for (const child of node.children) {
        add(child, groupId);
      }
    }
  }
  return { find: (id) => nodes.get(id), parentOf: (id) => parents.get(id) };
}

/** Every task row of `roots`, in view order. */
export function taskNodes(roots: readonly TreeNode[]): TaskNode[] {
  return roots.flatMap((node) => (node.kind === 'group' ? [...node.children] : [node]));
}
