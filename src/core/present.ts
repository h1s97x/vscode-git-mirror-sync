import type { MirrorStatus, RefDiff, SideKey } from './types';
import type { RepoInspection } from './mirrorService';

export type Tone = 'ok' | 'info' | 'warn' | 'danger' | 'muted';

export interface StatusMeta {
  label: string;
  tone: Tone;
}

type StatusContext = Pick<RepoInspection, 'status' | 'refDiff' | 'leftLabel' | 'rightLabel'>;

/** Single source of truth for how a status is labelled and coloured (tree + webview + summary). */
export function statusMeta(ins: StatusContext): StatusMeta {
  const status: MirrorStatus = ins.status;
  switch (status) {
    case 'in-sync':
      return ins.refDiff.hasDrift
        ? { label: '引用有差异', tone: 'warn' }
        : { label: '一致', tone: 'ok' };
    case 'left-ahead':
      return { label: `${ins.leftLabel} 领先`, tone: 'info' };
    case 'right-ahead':
      return { label: `${ins.rightLabel} 领先`, tone: 'info' };
    case 'diverged':
      return { label: '分叉', tone: 'danger' };
    case 'branch-missing':
      return { label: '缺分支', tone: 'info' };
    case 'insufficient-remotes':
      return { label: '缺 remote', tone: 'muted' };
    case 'error':
      return { label: '错误', tone: 'danger' };
    case 'unknown':
    default:
      return { label: '无法判断', tone: 'warn' };
  }
}

export function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 7) : '—';
}

export interface DiffChip {
  kind: 'tag' | 'branch';
  side: SideKey | 'both';
  tone: 'info' | 'warn';
  text: string;
}

/** Turns a RefDiff into short human-readable chips ("tag 仅 CNB: v0.2.0"). */
export function diffChips(refDiff: RefDiff, leftLabel = '左侧', rightLabel = '右侧'): DiffChip[] {
  const chips: DiffChip[] = [];
  for (const t of refDiff.onlyLeftTags) chips.push({ kind: 'tag', side: 'left', tone: 'info', text: `tag 仅 ${leftLabel}: ${t}` });
  for (const t of refDiff.onlyRightTags) chips.push({ kind: 'tag', side: 'right', tone: 'info', text: `tag 仅 ${rightLabel}: ${t}` });
  for (const t of refDiff.tagShaDiffs) chips.push({ kind: 'tag', side: 'both', tone: 'warn', text: `tag 指向不同: ${t}` });
  for (const b of refDiff.onlyLeftBranches) chips.push({ kind: 'branch', side: 'left', tone: 'info', text: `分支 仅 ${leftLabel}: ${b}` });
  for (const b of refDiff.onlyRightBranches) chips.push({ kind: 'branch', side: 'right', tone: 'info', text: `分支 仅 ${rightLabel}: ${b}` });
  for (const b of refDiff.branchShaDiffs) chips.push({ kind: 'branch', side: 'both', tone: 'warn', text: `分支指向不同: ${b}` });
  return chips;
}

export interface StatusSummary {
  total: number;
  categories: { key: string; label: string; tone: Tone; count: number }[];
}

/** Aggregated counters shown at the top of the panel. Zero-count categories are omitted. */
export function summarizeInspections(repos: RepoInspection[]): StatusSummary {
  const counts = new Map<string, { label: string; tone: Tone; count: number }>();
  const add = (key: string, label: string, tone: Tone) => {
    const item = counts.get(key);
    if (item) item.count += 1;
    else counts.set(key, { label, tone, count: 1 });
  };
  const order = ['in-sync', 'ff', 'drift', 'diverged', 'insufficient', 'error', 'unknown'];
  for (const r of repos) {
    switch (r.status) {
      case 'in-sync':
        if (r.refDiff.hasDrift) add('drift', '引用有差异', 'warn');
        else add('in-sync', '一致', 'ok');
        break;
      case 'left-ahead':
      case 'right-ahead':
      case 'branch-missing':
        add('ff', '可快进', 'info');
        break;
      case 'diverged':
        add('diverged', '分叉', 'danger');
        break;
      case 'insufficient-remotes':
        add('insufficient', '缺 remote', 'muted');
        break;
      case 'error':
        add('error', '错误', 'danger');
        break;
      default:
        add('unknown', '无法判断', 'warn');
    }
  }
  const categories = [...counts.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([key, v]) => ({ key, ...v }));
  return { total: repos.length, categories };
}

/** One-line description used as the tree item description, e.g. "CNB 领先 · +2 · main". */
export function inspectionSummaryLine(ins: RepoInspection): string {
  const meta = statusMeta(ins);
  const parts: string[] = [meta.label];
  if (ins.status === 'left-ahead' || ins.status === 'right-ahead') {
    if (ins.compare?.ahead != null) parts.push(`+${ins.compare.ahead}`);
  } else if (ins.status === 'diverged' && ins.compare) {
    parts.push(`${ins.leftLabel} +${ins.compare.leftOnly ?? 0} / ${ins.rightLabel} +${ins.compare.rightOnly ?? 0}`);
  } else if (ins.status === 'branch-missing' && ins.branch) {
    parts.push(`新建 ${ins.branch}`);
  }
  if (ins.branch && ins.status !== 'error' && ins.status !== 'insufficient-remotes') parts.push(ins.branch);
  return parts.join(' · ');
}

export function sideLabel(ins: RepoInspection, key: SideKey): string {
  return key === 'left' ? ins.leftLabel : ins.rightLabel;
}

export function ffButtonLabel(ins: RepoInspection): string {
  if (!ins.ff) return '快进同步';
  return `快进同步 ${sideLabel(ins, ins.ff.from)} → ${sideLabel(ins, ins.ff.to)}`;
}
