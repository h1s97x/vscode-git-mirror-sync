import { compareSides } from './compare';
import { GitOpError, summarizeGitError, type GitRunner } from './git';
import {
  fetchBranch,
  getAncestry,
  hasCommit,
  isShallowRepository,
  listRemotes,
  lsRemoteRefs,
  pushBranch,
} from './gitOps';
import { detectRemotes, resolvePair, sideTitles } from './remotes';
import type {
  CompareResult,
  MirrorStatus,
  RefDiff,
  RemoteEntry,
  RemoteInfo,
  RemoteRefs,
  SideKey,
} from './types';

export interface FastForwardPlan {
  from: SideKey;
  to: SideKey;
  /** Remote name that already has the commit. */
  sourceRemote: string;
  /** Remote name that will receive the commit. */
  targetRemote: string;
  branch: string;
  sha: string;
  /** True when the target side does not have the branch yet. */
  createBranch: boolean;
}

export interface SideState {
  key: SideKey;
  remoteName: string;
  url: string;
  platform: RemoteInfo['platform'];
  platformLabel: string;
  selfHosted: boolean;
  defaultBranch: string | null;
  defaultSha: string | null;
  branchCount: number;
  tagCount: number;
  branches: Record<string, string>;
  tags: Record<string, string>;
}

export interface RepoInspection {
  path: string;
  name: string;
  status: MirrorStatus;
  message: string;
  branch: string | null;
  leftSha: string | null;
  rightSha: string | null;
  /** Display titles of the compared pair, e.g. "GitHub" / "CNB" / "git.example.com". */
  leftLabel: string;
  rightLabel: string;
  left: SideState | null;
  right: SideState | null;
  /** Every remote configured in the repository (for pair selection). */
  remotes: RemoteInfo[];
  /** Remote names of the compared pair, or null when the repo has fewer than two remotes. */
  pair: [string, string] | null;
  usingOverride: boolean;
  refDiff: RefDiff;
  compare: CompareResult | null;
  canFastForward: boolean;
  ff: FastForwardPlan | null;
  error: string | null;
  warnings: string[];
  checkedAt: number;
  durationMs: number;
}

export interface InspectOptions {
  /** User-selected pair of remote names; ignored (with a warning) when stale. */
  pairOverride?: [string, string] | null;
}

const EMPTY_DIFF: RefDiff = {
  onlyLeftBranches: [],
  onlyRightBranches: [],
  branchShaDiffs: [],
  onlyLeftTags: [],
  onlyRightTags: [],
  tagShaDiffs: [],
  hasDrift: false,
};

export function errorText(err: unknown): string {
  if (err instanceof GitOpError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}

export function repoBaseName(repoPath: string): string {
  const trimmed = repoPath.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function toSideState(key: SideKey, remote: RemoteInfo, refs: RemoteRefs): SideState {
  return {
    key,
    remoteName: remote.name,
    url: remote.url,
    platform: remote.platform,
    platformLabel: remote.platformLabel,
    selfHosted: remote.selfHosted,
    defaultBranch: refs.defaultBranch,
    defaultSha: refs.defaultSha,
    branchCount: Object.keys(refs.branches).length,
    tagCount: Object.keys(refs.tags).length,
    branches: refs.branches,
    tags: refs.tags,
  };
}

interface InspectionDraft {
  path: string;
  name: string;
  status: MirrorStatus;
  message: string;
  branch: string | null;
  leftSha: string | null;
  rightSha: string | null;
  leftLabel: string;
  rightLabel: string;
  left: SideState | null;
  right: SideState | null;
  remotes: RemoteInfo[];
  pair: [string, string] | null;
  usingOverride: boolean;
  refDiff: RefDiff;
  compare: CompareResult | null;
  canFastForward: boolean;
  ff: FastForwardPlan | null;
  error: string | null;
  warnings: string[];
}

/**
 * Orchestrates one repository check (platform-agnostic):
 *   remotes -> pick pair -> ls-remote both sides -> pure compare -> (if needed) fetch missing
 *   objects -> rev-list ancestry -> final classification -> optional fast-forward plan.
 */
export class MirrorService {
  constructor(
    private readonly git: GitRunner,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async inspect(repoPath: string, options: InspectOptions = {}): Promise<RepoInspection> {
    const started = this.now();
    const name = repoBaseName(repoPath);

    let entries: RemoteEntry[];
    try {
      entries = await listRemotes(this.git, repoPath);
    } catch (err) {
      return this.finish(this.errorDraft(repoPath, name, `无法读取仓库信息：${errorText(err)}`), started);
    }

    const remotes = detectRemotes(entries).all;

    if (remotes.length < 2) {
      const message =
        remotes.length === 0
          ? '仓库未配置任何 remote，至少需要两个 remote 才能对比'
          : `仓库只有 1 个 remote（${remotes[0].name} · ${remotes[0].platformLabel}），至少需要两个 remote 才能对比`;
      const draft = this.errorDraft(repoPath, name, message);
      draft.status = 'insufficient-remotes';
      draft.remotes = remotes;
      draft.error = null;
      draft.leftLabel = remotes[0]?.platformLabel ?? '左侧';
      draft.rightLabel = '右侧';
      return this.finish(draft, started);
    }

    const warnings: string[] = [];
    const { pair, staleOverride } = resolvePair(remotes, options.pairOverride);
    if (staleOverride) {
      warnings.push('已保存的对比远端在当前仓库中不存在，已回退为默认组合');
    }
    const [leftRemote, rightRemote] = pair as [RemoteInfo, RemoteInfo];
    const { leftLabel, rightLabel } = sideTitles(leftRemote, rightRemote);
    const usingOverride = !staleOverride && !!options.pairOverride && options.pairOverride.length === 2;

    const loaded: Partial<Record<SideKey, RemoteRefs>> = {};
    const sideErrors: Partial<Record<SideKey, string>> = {};

    for (const [key, remote] of [
      ['left', leftRemote],
      ['right', rightRemote],
    ] as const) {
      try {
        loaded[key] = await lsRemoteRefs(this.git, repoPath, remote.name);
      } catch (err) {
        const detail = err instanceof GitOpError && err.result ? summarizeGitError(err.result) : errorText(err);
        sideErrors[key] = `读取 ${remote.platformLabel}（${remote.name}）失败：${detail}`;
      }
    }

    const leftState = loaded.left ? toSideState('left', leftRemote, loaded.left) : null;
    const rightState = loaded.right ? toSideState('right', rightRemote, loaded.right) : null;

    const common = {
      path: repoPath,
      name,
      leftLabel,
      rightLabel,
      left: leftState,
      right: rightState,
      remotes,
      pair: [leftRemote.name, rightRemote.name] as [string, string],
      usingOverride,
      warnings,
    };

    if (leftState && rightState && loaded.left && loaded.right) {
      let cmp = compareSides({
        left: loaded.left,
        right: loaded.right,
        leftName: leftLabel,
        rightName: rightLabel,
      });

      if (cmp.needsAncestry && cmp.branch && cmp.leftSha && cmp.rightSha) {
        const branch = cmp.branch;
        const leftSha = cmp.leftSha;
        const rightSha = cmp.rightSha;
        const fetchFailures: string[] = [];

        for (const [remote, sha] of [
          [leftRemote, leftSha],
          [rightRemote, rightSha],
        ] as const) {
          try {
            if (!(await hasCommit(this.git, repoPath, sha))) {
              await fetchBranch(this.git, repoPath, remote.name, branch);
            }
          } catch (err) {
            fetchFailures.push(`${remote.platformLabel}：${errorText(err)}`);
          }
        }

        const ready =
          fetchFailures.length === 0 &&
          (await hasCommit(this.git, repoPath, leftSha)) &&
          (await hasCommit(this.git, repoPath, rightSha));

        if (ready) {
          try {
            const ancestry = await getAncestry(this.git, repoPath, leftSha, rightSha);
            cmp = compareSides({
              left: loaded.left,
              right: loaded.right,
              leftName: leftLabel,
              rightName: rightLabel,
              ancestry,
            });
            if (ancestry.leftOnly > 0 || ancestry.rightOnly > 0) {
              if (await isShallowRepository(this.git, repoPath)) {
                warnings.push('本地仓库是浅克隆，提交计数可能偏小');
              }
            }
          } catch (err) {
            warnings.push(`无法计算提交差异：${errorText(err)}`);
          }
        } else {
          warnings.push(
            `无法拉取提交对象以判断领先关系（${fetchFailures.join('；') || '对象缺失'}），按无法判断处理`,
          );
        }
      }

      let ff: FastForwardPlan | null = null;
      if (cmp.canFastForward && cmp.behindSide && cmp.branch) {
        const toRight = cmp.behindSide === 'right';
        const sha = toRight ? cmp.leftSha : cmp.rightSha;
        if (sha) {
          ff = {
            from: toRight ? 'left' : 'right',
            to: toRight ? 'right' : 'left',
            sourceRemote: toRight ? leftRemote.name : rightRemote.name,
            targetRemote: toRight ? rightRemote.name : leftRemote.name,
            branch: cmp.branch,
            sha,
            createBranch: cmp.status === 'branch-missing',
          };
        }
      }

      return this.finish(
        {
          ...common,
          status: cmp.status,
          message: cmp.message,
          branch: cmp.branch,
          leftSha: cmp.leftSha,
          rightSha: cmp.rightSha,
          refDiff: cmp.refDiff,
          compare: cmp,
          canFastForward: ff !== null,
          ff,
          error: null,
        },
        started,
      );
    }

    // At least one side could not be read.
    const messages = [sideErrors.left, sideErrors.right].filter(Boolean) as string[];
    return this.finish(
      {
        ...common,
        status: 'error',
        message: messages.join('；') || '读取远端引用失败',
        branch: leftState?.defaultBranch ?? rightState?.defaultBranch ?? null,
        leftSha: leftState?.defaultSha ?? null,
        rightSha: rightState?.defaultSha ?? null,
        refDiff: EMPTY_DIFF,
        compare: null,
        canFastForward: false,
        ff: null,
        error: messages.join('；') || '读取远端引用失败',
      },
      started,
    );
  }

  /** Executes the fast-forward plan of an inspection. Refuses anything that is not strictly fast-forwardable. */
  async fastForward(inspection: RepoInspection): Promise<FastForwardPlan> {
    if (!inspection.ff || !inspection.canFastForward) {
      throw new GitOpError('当前状态不支持快进同步（分叉或已一致时不会推送）');
    }
    const plan = inspection.ff;
    await pushBranch(this.git, inspection.path, plan.targetRemote, plan.sha, plan.branch);
    return plan;
  }

  private errorDraft(repoPath: string, name: string, message: string): InspectionDraft {
    return {
      path: repoPath,
      name,
      status: 'error',
      message,
      branch: null,
      leftSha: null,
      rightSha: null,
      leftLabel: '左侧',
      rightLabel: '右侧',
      left: null,
      right: null,
      remotes: [],
      pair: null,
      usingOverride: false,
      refDiff: EMPTY_DIFF,
      compare: null,
      canFastForward: false,
      ff: null,
      error: message,
      warnings: [],
    };
  }

  private finish(draft: InspectionDraft, started: number): RepoInspection {
    const end = this.now();
    return { ...draft, checkedAt: end, durationMs: Math.max(0, end - started) };
  }
}

/** Validates a directory is a git work tree; returns the repo top-level path (or null). */
export async function resolveRepoRoot(git: GitRunner, dir: string): Promise<string | null> {
  const res = await git.run(['rev-parse', '--show-toplevel'], dir);
  if (res.code !== 0) return null;
  return res.stdout.trim() || null;
}

export { summarizeGitError };
