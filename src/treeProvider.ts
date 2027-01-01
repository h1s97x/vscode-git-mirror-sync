import * as vscode from 'vscode';
import type { RepoInspection } from './core/mirrorService';
import { buildRepoRows, type IconColor, type TreeRow } from './core/treeModel';

interface Node {
  row: TreeRow;
}

/** VS Code theme colour behind each semantic slot; no literal colours anywhere. */
const COLOR_ID: Record<IconColor, string> = {
  ok: 'gitDecoration.addedResourceForeground',
  info: 'charts.blue',
  warn: 'problemsWarningIcon.foreground',
  danger: 'errorForeground',
  muted: 'disabledForeground',
};

function toIcon(row: TreeRow): vscode.ThemeIcon {
  const color = row.iconColor ? new vscode.ThemeColor(COLOR_ID[row.iconColor]) : undefined;
  return new vscode.ThemeIcon(row.icon, color);
}

/** Thin adapter: the row model is pure (core/treeModel.ts); this only maps it to VS Code APIs. */
export class MirrorTreeProvider implements vscode.TreeDataProvider<Node> {
  private readonly emitter = new vscode.EventEmitter<Node | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly getInspections: () => RepoInspection[]) {}

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const row = node.row;
    const state =
      row.kind === 'repo'
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None;
    const item = new vscode.TreeItem(row.label, state);
    item.id = row.id;
    item.description = row.description;
    item.iconPath = toIcon(row);
    item.contextValue = row.contextValue;
    if (row.tooltip) {
      item.tooltip = new vscode.MarkdownString(row.tooltip, true);
    }
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      // Empty states are handled by viewsWelcome (no repositories) and TreeView.message (loading).
      return buildRepoRows(this.getInspections()).map((row) => ({ row }));
    }
    return (node.row.children ?? []).map((row) => ({ row }));
  }
}
