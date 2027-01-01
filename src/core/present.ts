import type { MirrorStatus, RefDiff, SideKey } from './types';
import type { RepoInspection } from './mirrorService';

export type Tone = 'ok' | 'info' | 'warn' | 'danger' | 'muted';

export interface StatusMeta {
  label: string;
  tone: Tone;
}

type StatusContext = Pick<RepoInspection, 'status' | 'refDiff' | 'leftLabel' | 'rightLabel'>;

/** Single source of truth for how a status is labelled and coloured. */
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

export function sideLabel(ins: RepoInspection, key: SideKey): string {
  return key === 'left' ? ins.leftLabel : ins.rightLabel;
}

export interface DiffChip {
  kind: 'tag' | 'branch';
  side: SideKey | 'both';
  tone: 'info' | 'warn';
  /** Ref name, e.g. "v0.3.0" or "gh-pages". */
  name: string;
  /** Where the ref differs, e.g. "仅 CNB" or "指向不同". */
  where: string;
  /** Full text form, e.g. "tag 仅 CNB: v0.3.0". */
  text: string;
}

/** Turns a RefDiff into short human-readable entries in a stable order. */
export function diffChips(refDiff: RefDiff, leftLabel = '左侧', rightLabel = '右侧'): DiffChip[] {
  const chips: DiffChip[] = [];
  const add = (kind: DiffChip['kind'], side: DiffChip['side'], tone: DiffChip['tone'], name: string, where: string) => {
    const kindLabel = kind === 'tag' ? 'tag' : '分支';
    chips.push({ kind, side, tone, name, where, text: `${kindLabel} ${where}: ${name}` });
  };
  for (const t of refDiff.onlyLeftTags) add('tag', 'left', 'info', t, `仅 ${leftLabel}`);
  for (const t of refDiff.onlyRightTags) add('tag', 'right', 'info', t, `仅 ${rightLabel}`);
  for (const t of refDiff.tagShaDiffs) add('tag', 'both', 'warn', t, '指向不同');
  for (const b of refDiff.onlyLeftBranches) add('branch', 'left', 'info', b, `仅 ${leftLabel}`);
  for (const b of refDiff.onlyRightBranches) add('branch', 'right', 'info', b, `仅 ${rightLabel}`);
  for (const b of refDiff.branchShaDiffs) add('branch', 'both', 'warn', b, '指向不同');
  return chips;
}
