import { isEmptyRefs } from './lsRemote';
import type {
  Ancestry,
  CompareResult,
  CompareSidesInput,
  MirrorStatus,
  RefDiff,
  RemoteRefs,
  SideKey,
} from './types';

function sortedKeys(obj: Record<string, string>): string[] {
  return Object.keys(obj).sort();
}

/** Compares tag and branch lists between the two sides (independent of default-branch state). */
export function computeRefDiff(left: RemoteRefs | null, right: RemoteRefs | null): RefDiff {
  const leftBranches = left?.branches ?? {};
  const rightBranches = right?.branches ?? {};
  const leftTags = left?.tags ?? {};
  const rightTags = right?.tags ?? {};

  const onlyLeftBranches = sortedKeys(leftBranches).filter((b) => !(b in rightBranches));
  const onlyRightBranches = sortedKeys(rightBranches).filter((b) => !(b in leftBranches));
  const branchShaDiffs = sortedKeys(leftBranches).filter(
    (b) => b in rightBranches && leftBranches[b] !== rightBranches[b],
  );

  const onlyLeftTags = sortedKeys(leftTags).filter((t) => !(t in rightTags));
  const onlyRightTags = sortedKeys(rightTags).filter((t) => !(t in leftTags));
  const tagShaDiffs = sortedKeys(leftTags).filter(
    (t) => t in rightTags && leftTags[t] !== rightTags[t],
  );

  return {
    onlyLeftBranches,
    onlyRightBranches,
    branchShaDiffs,
    onlyLeftTags,
    onlyRightTags,
    tagShaDiffs,
    hasDrift:
      onlyLeftBranches.length +
        onlyRightBranches.length +
        branchShaDiffs.length +
        onlyLeftTags.length +
        onlyRightTags.length +
        tagShaDiffs.length >
      0,
  };
}

interface BaseFields {
  branch: string | null;
  leftSha: string | null;
  rightSha: string | null;
  leftOnly: number | null;
  rightOnly: number | null;
  ahead: number | null;
  behindSide: SideKey | null;
  canFastForward: boolean;
  needsAncestry: boolean;
}

function result(
  status: MirrorStatus,
  base: BaseFields,
  refDiff: RefDiff,
  message: string,
): CompareResult {
  return { status, ...base, refDiff, message };
}

function emptyBase(): BaseFields {
  return {
    branch: null,
    leftSha: null,
    rightSha: null,
    leftOnly: null,
    rightOnly: null,
    ahead: null,
    behindSide: null,
    canFastForward: false,
    needsAncestry: false,
  };
}

function sideSha(refs: RemoteRefs, branch: string): string | null {
  const sha = refs.branches[branch];
  if (sha) return sha;
  // A symref may point at a branch not listed by the heads glob; fall back to the HEAD sha.
  if (refs.defaultBranch === branch && refs.defaultSha) return refs.defaultSha;
  return null;
}

/**
 * Pure, platform-agnostic comparison of two remote snapshots.
 *
 * - Equal default-branch SHAs -> `in-sync` (inspect `refDiff` for tag/branch drift).
 * - Different SHAs without `ancestry` -> `unknown` with `needsAncestry: true`.
 * - With `ancestry`: one-sided commits -> `left-ahead` / `right-ahead` (fast-forwardable);
 *   commits on both sides -> `diverged`.
 */
export function compareSides(input: CompareSidesInput): CompareResult {
  const { left, right, leftName, rightName } = input;
  const ancestry: Ancestry | null = input.ancestry ?? null;
  const refDiff = computeRefDiff(left, right);
  const base = emptyBase();
  base.leftSha = left?.defaultSha ?? null;
  base.rightSha = right?.defaultSha ?? null;
  base.branch = left?.defaultBranch ?? right?.defaultBranch ?? null;

  if (!left || !right) {
    const missing = !left && !right ? `${leftName} 与 ${rightName}` : !left ? leftName : rightName;
    return result(
      'insufficient-remotes',
      base,
      refDiff,
      `未读取到 ${missing} 的引用，无法对比两侧`,
    );
  }

  const branch = left.defaultBranch ?? right.defaultBranch;
  if (!branch) {
    if (isEmptyRefs(left) && isEmptyRefs(right)) {
      base.branch = null;
      base.leftSha = null;
      base.rightSha = null;
      return result('in-sync', base, refDiff, '两侧均为空仓库');
    }
    return result('unknown', base, refDiff, '无法确定两侧的默认分支');
  }

  base.branch = branch;
  const leftSha = sideSha(left, branch);
  const rightSha = sideSha(right, branch);
  base.leftSha = leftSha;
  base.rightSha = rightSha;

  if (leftSha && !rightSha) {
    base.behindSide = 'right';
    base.canFastForward = true;
    const note =
      right.defaultBranch && right.defaultBranch !== branch
        ? `（${rightName} 默认分支为 ${right.defaultBranch}）`
        : '';
    return result(
      'branch-missing',
      base,
      refDiff,
      `${rightName} 缺少分支 ${branch}（全新分支）${note}，可从 ${leftName} 快进创建`,
    );
  }
  if (!leftSha && rightSha) {
    base.behindSide = 'left';
    base.canFastForward = true;
    const note =
      left.defaultBranch && left.defaultBranch !== branch
        ? `（${leftName} 默认分支为 ${left.defaultBranch}）`
        : '';
    return result(
      'branch-missing',
      base,
      refDiff,
      `${leftName} 缺少分支 ${branch}（全新分支）${note}，可从 ${rightName} 快进创建`,
    );
  }
  if (!leftSha || !rightSha) {
    return result('unknown', base, refDiff, `无法读取 ${branch} 在两侧的提交`);
  }

  if (leftSha === rightSha) {
    base.ahead = 0;
    const message = refDiff.hasDrift
      ? `两侧 ${branch} 指向同一提交，但 tag / 分支引用存在差异`
      : `两侧 ${branch} 指向同一提交`;
    return result('in-sync', base, refDiff, message);
  }

  if (!ancestry) {
    base.needsAncestry = true;
    return result('unknown', base, refDiff, `两侧 ${branch} 提交不同，需要读取本地提交图判断领先或分叉`);
  }

  base.leftOnly = ancestry.leftOnly;
  base.rightOnly = ancestry.rightOnly;

  if (ancestry.leftOnly > 0 && ancestry.rightOnly === 0) {
    base.ahead = ancestry.leftOnly;
    base.behindSide = 'right';
    base.canFastForward = true;
    return result(
      'left-ahead',
      base,
      refDiff,
      `${leftName} 领先 ${ancestry.leftOnly} 个提交，${rightName} 落后且可快进`,
    );
  }
  if (ancestry.rightOnly > 0 && ancestry.leftOnly === 0) {
    base.ahead = ancestry.rightOnly;
    base.behindSide = 'left';
    base.canFastForward = true;
    return result(
      'right-ahead',
      base,
      refDiff,
      `${rightName} 领先 ${ancestry.rightOnly} 个提交，${leftName} 落后且可快进`,
    );
  }
  if (ancestry.leftOnly > 0 && ancestry.rightOnly > 0) {
    return result(
      'diverged',
      base,
      refDiff,
      `两侧 ${branch} 已分叉：${leftName} 独有 ${ancestry.leftOnly} 个提交，${rightName} 独有 ${ancestry.rightOnly} 个提交，需人工合并`,
    );
  }
  return result('unknown', base, refDiff, '提交图与远端 SHA 不一致，无法判断领先关系');
}
