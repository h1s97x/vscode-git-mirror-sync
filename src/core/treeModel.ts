/**
 * Pure view-model for the sidebar TreeView.
 * Both the VS Code tree provider and the static preview renderer consume these rows,
 * so what the screenshots show is exactly what the extension draws.
 */
import type { RepoInspection, SideState } from './mirrorService';
import { diffChips, shortSha, sideLabel } from './present';
import type { SideKey } from './types';

/** Semantic colour slot, mapped to a VS Code theme colour by the renderer. */
export type IconColor = 'ok' | 'info' | 'warn' | 'danger' | 'muted';

export interface TreeRow {
  id: string;
  kind: 'repo' | 'side' | 'ref' | 'note';
  label: string;
  description?: string;
  /** Codicon name (without the `codicon-` prefix). */
  icon: string;
  iconColor?: IconColor;
  /** Only set on repository rows; `repo-syncable` unlocks the inline sync action. */
  contextValue?: string;
  /** Markdown tooltip. */
  tooltip?: string;
  children?: TreeRow[];
}

function escapeMd(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|])/g, '\\$1');
}

/** Short status text shown right-aligned on the repository row. */
export function repoSummary(ins: RepoInspection): string {
  switch (ins.status) {
    case 'in-sync':
      return ins.refDiff.hasDrift ? '引用有差异' : '一致';
    case 'left-ahead':
      return ins.compare?.ahead != null ? `${ins.leftLabel} 领先 +${ins.compare.ahead}` : `${ins.leftLabel} 领先`;
    case 'right-ahead':
      return ins.compare?.ahead != null ? `${ins.rightLabel} 领先 +${ins.compare.ahead}` : `${ins.rightLabel} 领先`;
    case 'diverged':
      return '分叉';
    case 'branch-missing':
      return ins.branch ? `缺分支 ${ins.branch}` : '缺分支';
    case 'insufficient-remotes':
      return '缺 remote';
    case 'error':
      return '错误';
    case 'unknown':
    default:
      return '无法判断';
  }
}

export function repoIcon(ins: RepoInspection): { icon: string; iconColor?: IconColor } {
  switch (ins.status) {
    case 'in-sync':
      return ins.refDiff.hasDrift ? { icon: 'warning', iconColor: 'warn' } : { icon: 'check', iconColor: 'ok' };
    case 'left-ahead':
    case 'right-ahead':
      return { icon: 'arrow-up', iconColor: 'info' };
    case 'branch-missing':
      return { icon: 'git-branch', iconColor: 'info' };
    case 'diverged':
      return { icon: 'git-compare', iconColor: 'danger' };
    case 'insufficient-remotes':
      return { icon: 'circle-slash', iconColor: 'muted' };
    case 'error':
      return { icon: 'error', iconColor: 'danger' };
    case 'unknown':
    default:
      return { icon: 'question', iconColor: 'warn' };
  }
}

function sideDescription(ins: RepoInspection, state: SideState | null): string {
  if (!state) return ins.status === 'error' ? '读取失败' : '—';
  if (state.defaultBranch && state.defaultSha) {
    return `${state.remoteName} · ${state.defaultBranch} ${shortSha(state.defaultSha)}`;
  }
  if (state.branchCount > 0) return `${state.remoteName} · ${state.branchCount} 分支 / ${state.tagCount} tag`;
  return `${state.remoteName} · 空仓库`;
}

function sideRow(ins: RepoInspection, key: SideKey): TreeRow {
  const state = key === 'left' ? ins.left : ins.right;
  const label = sideLabel(ins, key);
  return {
    id: `${ins.path}:side:${key}`,
    kind: 'side',
    label,
    description: sideDescription(ins, state),
    icon: state?.platform === 'github' ? 'github' : 'cloud',
    iconColor: state ? undefined : 'muted',
    tooltip: state ? sideTooltip(state) : `${label}：读取失败`,
  };
}

function sideTooltip(state: SideState): string {
  return [
    `**${escapeMd(state.platformLabel)}** · remote \`${escapeMd(state.remoteName)}\``,
    '',
    `${state.url}`,
    '',
    `默认分支：\`${escapeMd(state.defaultBranch ?? '—')}\` @ \`${shortSha(state.defaultSha)}\``,
    '',
    `分支 ${state.branchCount} 个 · tag ${state.tagCount} 个`,
  ].join('\n');
}

export function repoChildren(ins: RepoInspection): TreeRow[] {
  const rows: TreeRow[] = [];

  if (ins.status === 'error' && ins.message) {
    rows.push({
      id: `${ins.path}:note:error`,
      kind: 'note',
      label: ins.message.split(/\r?\n/)[0],
      icon: 'error',
      iconColor: 'danger',
      tooltip: ins.message,
    });
  }

  if (ins.pair && ins.status !== 'insufficient-remotes') {
    rows.push(sideRow(ins, 'left'), sideRow(ins, 'right'));
  }

  if (ins.canFastForward && ins.ff) {
    const ff = ins.ff;
    const from = sideLabel(ins, ff.from);
    const to = sideLabel(ins, ff.to);
    rows.push({
      id: `${ins.path}:note:ff`,
      kind: 'note',
      label: `可快进：${from} → ${to}`,
      description: `${ff.branch} ${shortSha(ff.sha)}${ff.createBranch ? ' · 新建分支' : ''}`,
      icon: 'cloud-upload',
      iconColor: 'info',
      tooltip: `点击仓库行上的同步按钮或右键「快进同步」：只把 ${ff.branch} 快进推送到 ${ff.targetRemote}（${to}），不会强制推送。`,
    });
  } else if (ins.status === 'diverged') {
    const l = ins.compare?.leftOnly;
    const r = ins.compare?.rightOnly;
    rows.push({
      id: `${ins.path}:note:diverged`,
      kind: 'note',
      label: '已分叉，需人工合并',
      description: l != null && r != null ? `${ins.leftLabel} +${l} / ${ins.rightLabel} +${r}` : '不会推送',
      icon: 'git-merge',
      iconColor: 'danger',
      tooltip: '两侧各有对方没有的提交，插件不会推送；请先在本地合并后再同步。',
    });
  } else if (ins.status === 'unknown' && ins.compare?.needsAncestry) {
    rows.push({
      id: `${ins.path}:note:unknown`,
      kind: 'note',
      label: '无法判断领先关系',
      description: '缺少提交对象',
      icon: 'question',
      iconColor: 'warn',
      tooltip: '未能把两侧提交拉到本地对象库，检查网络或凭据后刷新。',
    });
  } else if (ins.status === 'insufficient-remotes') {
    rows.push({
      id: `${ins.path}:note:remotes`,
      kind: 'note',
      label: '至少需要两个 remote 才能对比',
      description: `已有 ${ins.remotes.length} 个`,
      icon: 'info',
      iconColor: 'muted',
      tooltip: '用 git remote add <name> <url> 添加第二个 remote 后刷新。',
    });
  }

  if (ins.refDiff.hasDrift) {
    const defaultBranchExplained =
      ins.status === 'left-ahead' || ins.status === 'right-ahead' || ins.status === 'diverged' || ins.status === 'branch-missing';
    for (const chip of diffChips(ins.refDiff, ins.leftLabel, ins.rightLabel)) {
      // The compared branch itself is already described by the status row; don't repeat it here.
      if (defaultBranchExplained && chip.kind === 'branch' && chip.name === ins.branch) continue;
      rows.push({
        id: `${ins.path}:ref:${chip.kind}:${chip.name}`,
        kind: 'ref',
        label: chip.name,
        description: `${chip.kind === 'tag' ? 'tag' : '分支'} · ${chip.where}`,
        icon: chip.kind === 'tag' ? 'tag' : 'git-branch',
        iconColor: chip.tone === 'warn' ? 'warn' : undefined,
        tooltip: chip.text,
      });
    }
  }

  for (const [i, warning] of ins.warnings.entries()) {
    rows.push({
      id: `${ins.path}:note:warning:${i}`,
      kind: 'note',
      label: warning,
      icon: 'warning',
      iconColor: 'warn',
      tooltip: warning,
    });
  }

  return rows;
}

function repoTooltip(ins: RepoInspection): string {
  const lines: string[] = [`**${escapeMd(ins.name)}** — ${escapeMd(repoSummary(ins))}`, '', ins.path, '', ins.message];
  if (ins.pair) {
    lines.push('', `对比远端：\`${escapeMd(ins.pair[0])}\` / \`${escapeMd(ins.pair[1])}\`${ins.usingOverride ? '（手动选择）' : ''}`);
  }
  for (const key of ['left', 'right'] as const) {
    const state = key === 'left' ? ins.left : ins.right;
    if (!state) continue;
    lines.push(
      `- ${escapeMd(sideLabel(ins, key))}（\`${escapeMd(state.remoteName)}\`）：\`${escapeMd(state.defaultBranch ?? '—')}\` @ \`${shortSha(state.defaultSha)}\`，${state.branchCount} 分支 / ${state.tagCount} tag`,
    );
  }
  const chips = diffChips(ins.refDiff, ins.leftLabel, ins.rightLabel);
  if (chips.length) {
    lines.push('');
    for (const c of chips.slice(0, 8)) lines.push(`- ${escapeMd(c.text)}`);
    if (chips.length > 8) lines.push(`- 另有 ${chips.length - 8} 项`);
  }
  for (const w of ins.warnings) lines.push('', `> ${escapeMd(w)}`);
  return lines.join('\n');
}

/** Builds the full repository row (including eagerly computed children). */
export function buildRepoRow(ins: RepoInspection): TreeRow {
  const { icon, iconColor } = repoIcon(ins);
  return {
    id: ins.path,
    kind: 'repo',
    label: ins.name,
    description: repoSummary(ins),
    icon,
    iconColor,
    contextValue: ins.canFastForward ? 'repo-syncable' : 'repo',
    tooltip: repoTooltip(ins),
    children: repoChildren(ins),
  };
}

export function buildRepoRows(repos: RepoInspection[]): TreeRow[] {
  return repos.map(buildRepoRow);
}

/** Repositories that currently offer a fast-forward action (shown as the view badge). */
export function fastForwardCount(repos: RepoInspection[]): number {
  return repos.filter((r) => r.canFastForward).length;
}
