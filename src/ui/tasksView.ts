// The Tasks view in the side bar: a tree of the services' TaskView, keyed by row id.
import * as vscode from 'vscode';
import { COMMANDS } from '../constants';
import type { TaskBarServices } from '../contracts';
import type { TaskView } from '../model';
import { buildTreeNodes, indexTreeNodes, isGroupId, type GroupNode, type TaskNode, type TreeNode, type TreeNodeIndex } from './treeNodes';

/** The rows built for one view, with their id index. The view object is the cache key: the services make a new one on every change. */
interface BuiltRows {
  readonly view: TaskView;
  readonly roots: readonly TreeNode[];
  readonly index: TreeNodeIndex;
}

/** The tree data of the Tasks view. Elements are row ids: a group id or a task id. */
export class TasksTreeProvider implements vscode.TreeDataProvider<string>, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<string | undefined>();
  private readonly subscription: vscode.Disposable;
  private built: BuiltRows | undefined;
  /** Fires with `undefined` (the whole tree) on every view change of the services. */
  readonly onDidChangeTreeData = this.changes.event;

  constructor(private readonly services: TaskBarServices) {
    this.subscription = services.onDidChangeView(() => this.changes.fire(undefined));
  }

  /** The rows of the services' latest view, built once per view. */
  private rows(): BuiltRows {
    const view = this.services.view;
    if (this.built?.view !== view) {
      const roots = buildTreeNodes(view);
      this.built = { view, roots, index: indexTreeNodes(roots) };
    }
    return this.built;
  }

  /** The root rows wait for the first load, so the welcome text doesn't flash while tasks are still loading. */
  async getChildren(element?: string): Promise<string[]> {
    if (element === undefined) {
      try {
        await this.services.ready;
      } catch {
        // A failed load is logged where it happened. The view shows what the services have.
      }
      return this.rows().roots.map((node) => node.id);
    }
    const node = this.rows().index.find(element);
    return node?.kind === 'group' ? node.children.map((child) => child.id) : [];
  }

  getTreeItem(element: string): vscode.TreeItem {
    const node = this.rows().index.find(element);
    if (!node) {
      return staleItem(element);
    }
    return node.kind === 'group' ? groupItem(node) : taskItem(node);
  }

  getParent(element: string): string | undefined {
    return this.rows().index.parentOf(element);
  }

  dispose(): void {
    this.subscription.dispose();
    this.changes.dispose();
  }
}

/** The bare item of a row the view dropped a moment ago. It is gone on the next refresh, so it has no command or menu. */
function staleItem(element: string): vscode.TreeItem {
  // Folder keys never contain a raw `|`, so everything after the first one is the task label.
  const label = isGroupId(element) ? '' : element.slice(element.indexOf('|') + 1);
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
  item.id = element;
  return item;
}

/** The tree item of a folder row: expanded, with no click command. */
function groupItem(node: GroupNode): vscode.TreeItem {
  const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
  item.id = node.id;
  item.contextValue = 'taskBar.group';
  return item;
}

/** The tree item of a task row. A click runs the task through the same command as the menu. */
function taskItem(node: TaskNode): vscode.TreeItem {
  const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
  item.id = node.id;
  if (node.description !== undefined) {
    item.description = node.description;
  }
  item.tooltip = node.tooltip;
  if (node.iconId !== undefined) {
    item.iconPath = new vscode.ThemeIcon(node.iconId, node.iconColor === undefined ? undefined : new vscode.ThemeColor(node.iconColor));
  }
  item.contextValue = node.contextValue;
  item.accessibilityInformation = { label: node.accessibilityLabel };
  item.command = { command: COMMANDS.runTask, title: 'Run Task', arguments: [node.id] };
  return item;
}

/** The registered Tasks view, exposed to the tests through `TaskBarUi.tasksView`. */
export interface TasksViewHandle {
  readonly provider: TasksTreeProvider;
  readonly treeView: vscode.TreeView<string>;
}
