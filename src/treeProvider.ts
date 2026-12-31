import * as vscode from 'vscode';
import type { RepoInspection, SideState } from './core/mirrorService';
import { diffChips, inspectionSummaryLine, shortSha, sideLabel, statusMeta, type DiffChip, type Tone } from './core/present';
import type { SideKey } from './core/types';

export type MirrorNode =
  | { kind: 'repo'; inspection: RepoInspection }
  | {
      kind: 'message';
      label: string;
      description?: string;
      icon: string;
      command?: vscode.Command;
      spinning?: boolean;
    }
  | { kind: 'side'; inspection: RepoInspection; side: SideKey }
  | { kind: 'refs'; inspection: RepoInspection }
  | { kind: 'diff'; chip: DiffChip }
  | {
      kind: 'hint';
      label: string;
      description?: string;
      tone: Tone;
      icon: string;
      tooltip?: string;
      command?: vscode.Command;
      contextValue?: string;
    };

const TONE_COLOR: Record<Tone, string> = {
  ok: 'charts.green',
  info: 'charts.blue',
  warn: 'charts.yellow',
  danger: 'charts.red',
  muted: 'disabledForeground',
};

function toneIcon(icon: string, tone: Tone): vscode.ThemeIcon {
  return new vscode.ThemeIcon(icon, new vscode.ThemeColor(TONE_COLOR[tone]));
}

function statusIcon(ins: RepoInspection): vscode.ThemeIcon {
  const meta = statusMeta(ins);
  switch (ins.status) {
    case 'in-sync':
      return toneIcon(ins.refDiff.hasDrift ? 'warning' : 'check', meta.tone);
    case 'left-ahead':
    case 'right-ahead':
      return toneIcon('arrow-up', 'info');
    case 'branch-missing':
      return toneIcon('git-branch', 'info');
    case 'diverged':
      return toneIcon('git-compare', 'danger');
    case 'insufficient-remotes':
      return toneIcon('circle-slash', 'muted');
    case 'error':
      return toneIcon('error', 'danger');
    default:
      return toneIcon('question', 'warn');
  }
}

function sideTooltip(state: SideState): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown(`**${escapeMd(state.platformLabel)}** · remote \`${escapeMd(state.remoteName)}\`\n\n`);
  md.appendText(`${state.url}\n\n`);
  md.appendMarkdown(`默认分支：\`${escapeMd(state.defaultBranch ?? '—')}\` @ \`${shortSha(state.defaultSha)}\`\n\n`);
  md.appendText(`分支 ${state.branchCount} 个 · tag ${state.tagCount} 个`);
  return md;
}

function escapeMd(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|])/g, '\\$1');
}

function repoChildren(ins: RepoInspection): MirrorNode[] {
  const nodes: MirrorNode[] = [];

  if (ins.status === 'error' && ins.message) {
    nodes.push({
      kind: 'hint',
      label: '错误详情',
      description: ins.message,
      tone: 'danger',
      icon: 'error',
      tooltip: ins.error ?? ins.message,
    });
  }

  if (ins.pair && ins.status !== 'insufficient-remotes') {
    nodes.push({ kind: 'side', inspection: ins, side: 'left' });
    nodes.push({ kind: 'side', inspection: ins, side: 'right' });
  }

  if (ins.canFastForward && ins.ff) {
    nodes.push({
      kind: 'hint',
      label: `快进同步：${sideLabel(ins, ins.ff.from)} → ${sideLabel(ins, ins.ff.to)}`,
      description: `${ins.ff.branch} @ ${shortSha(ins.ff.sha)}${ins.ff.createBranch ? ' · 新建分支' : ''}`,
      tone: 'info',
      icon: 'cloud-upload',
      tooltip: `仅快进推送 ${ins.ff.branch} 到 ${ins.ff.targetRemote}（${sideLabel(ins, ins.ff.to)}），不会强制推送`,
      command: { title: '快进同步', command: 'gitMirrorSync.syncRepository', arguments: [ins.path] },
      contextValue: 'syncable',
    });
  } else if (ins.status === 'diverged') {
    nodes.push({
      kind: 'hint',
      label: '分叉：需人工合并后再同步',
      description: '不会强制推送',
      tone: 'warn',
      icon: 'warning',
    });
  } else if (ins.status === 'unknown' && ins.compare?.needsAncestry) {
    nodes.push({
      kind: 'hint',
      label: '无法拉取提交图，领先关系未知',
      description: '检查网络或凭据后刷新',
      tone: 'warn',
      icon: 'question',
    });
  } else if (ins.status === 'insufficient-remotes') {
    nodes.push({
      kind: 'hint',
      label: '至少需要两个 remote 才能对比',
      description: 'git remote add <name> <url>',
      tone: 'muted',
      icon: 'info',
    });
  }

  if (ins.refDiff.hasDrift) {
    nodes.push({ kind: 'refs', inspection: ins });
  }

  for (const warning of ins.warnings) {
    nodes.push({ kind: 'hint', label: '提示', description: warning, tone: 'warn', icon: 'info', tooltip: warning });
  }

  return nodes;
}

export class MirrorTreeProvider implements vscode.TreeDataProvider<MirrorNode> {
  private readonly emitter = new vscode.EventEmitter<MirrorNode | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(
    private readonly getInspections: () => RepoInspection[],
    private readonly hasRepos: () => boolean,
    private readonly isRefreshing: () => boolean,
  ) {}

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(node: MirrorNode): vscode.TreeItem {
    switch (node.kind) {
      case 'repo': {
        const ins = node.inspection;
        const item = new vscode.TreeItem(ins.name, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `repo:${ins.path}`;
        item.description = inspectionSummaryLine(ins);
        item.iconPath = statusIcon(ins);
        item.contextValue = ins.canFastForward ? 'repo-syncable' : 'repo';
        item.tooltip = repoTooltip(ins);
        return item;
      }
      case 'message': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        item.description = node.description;
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.command = node.command;
        return item;
      }
      case 'side': {
        const ins = node.inspection;
        const state = node.side === 'left' ? ins.left : ins.right;
        const label = sideLabel(ins, node.side);
        const remoteName = state?.remoteName ?? (node.side === 'left' ? ins.pair?.[0] : ins.pair?.[1]);
        const item = new vscode.TreeItem(
          remoteName ? `${label} · ${remoteName}` : label,
          vscode.TreeItemCollapsibleState.None,
        );
        if (state) {
          item.description = `${state.defaultBranch ?? '—'} @ ${shortSha(state.defaultSha)} · ${state.branchCount} 分支 · ${state.tagCount} tag`;
          item.tooltip = sideTooltip(state);
          item.iconPath = new vscode.ThemeIcon('cloud');
        } else {
          item.description = ins.status === 'error' ? '读取失败' : '未配置或不可用';
          item.iconPath = new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground'));
        }
        item.contextValue = 'side';
        return item;
      }
      case 'refs': {
        const ins = node.inspection;
        const chips = diffChips(ins.refDiff, ins.leftLabel, ins.rightLabel);
        const item = new vscode.TreeItem(
          `引用差异（${chips.length}）`,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.description = chips
          .slice(0, 2)
          .map((c) => c.text)
          .join('；') + (chips.length > 2 ? ` 等 ${chips.length} 项` : '');
        item.iconPath = toneIcon('diff', 'warn');
        item.contextValue = 'refs';
        return item;
      }
      case 'diff': {
        const item = new vscode.TreeItem(node.chip.text, vscode.TreeItemCollapsibleState.None);
        item.iconPath = toneIcon(node.chip.kind === 'tag' ? 'tag' : 'git-branch', node.chip.tone);
        return item;
      }
      case 'hint': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        item.description = node.description;
        item.iconPath = toneIcon(node.icon, node.tone);
        item.tooltip = node.tooltip ?? node.description ?? node.label;
        item.command = node.command;
        item.contextValue = node.contextValue ?? 'hint';
        return item;
      }
    }
  }

  getChildren(node?: MirrorNode): MirrorNode[] {
    if (!node) {
      if (!this.hasRepos()) {
        if (this.isRefreshing()) {
          return [{ kind: 'message', label: '正在读取仓库配置…', icon: 'sync~spin' }];
        }
        return [
          {
            kind: 'message',
            label: '尚未添加仓库，点击添加本地 Git 仓库',
            icon: 'add',
            command: { title: '添加仓库', command: 'gitMirrorSync.addRepository' },
          },
        ];
      }
      const list = this.getInspections();
      if (list.length === 0) {
        return [{ kind: 'message', label: '正在检查仓库状态…', icon: 'sync~spin' }];
      }
      return list.map((inspection) => ({ kind: 'repo', inspection }));
    }
    if (node.kind === 'repo') return repoChildren(node.inspection);
    if (node.kind === 'refs') {
      const ins = node.inspection;
      return diffChips(ins.refDiff, ins.leftLabel, ins.rightLabel).map((chip) => ({ kind: 'diff', chip }));
    }
    return [];
  }
}

function repoTooltip(ins: RepoInspection): vscode.MarkdownString {
  const meta = statusMeta(ins);
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown(`**${escapeMd(ins.name)}** — ${escapeMd(meta.label)}\n\n`);
  md.appendText(`${ins.path}\n\n`);
  md.appendText(`${ins.message}\n\n`);
  if (ins.pair) {
    md.appendMarkdown(`对比远端：\`${ins.pair[0]}\` ⇄ \`${ins.pair[1]}\`${ins.usingOverride ? '（手动选择）' : '（默认组合）'}\n\n`);
  }
  for (const [key, state] of [
    ['left', ins.left],
    ['right', ins.right],
  ] as const) {
    if (!state) continue;
    md.appendMarkdown(
      `- ${escapeMd(sideLabel(ins, key))}（\`${state.remoteName}\`）：\`${state.defaultBranch ?? '—'}\` @ \`${shortSha(state.defaultSha)}\`，${state.branchCount} 分支 / ${state.tagCount} tag\n`,
    );
  }
  const chips = diffChips(ins.refDiff, ins.leftLabel, ins.rightLabel);
  if (chips.length) {
    md.appendMarkdown('\n');
    for (const c of chips.slice(0, 8)) md.appendMarkdown(`- ${escapeMd(c.text)}\n`);
    if (chips.length > 8) md.appendText(`- … 另有 ${chips.length - 8} 项\n`);
  }
  for (const w of ins.warnings) {
    md.appendMarkdown('\n');
    md.appendMarkdown(`> ${escapeMd(w)}`);
  }
  return md;
}
