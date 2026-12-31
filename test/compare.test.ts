import { describe, expect, it } from 'vitest';
import { compareSides, computeRefDiff } from '../src/core/compare';
import type { RemoteRefs } from '../src/core/types';

const A = '1111111111111111111111111111111111111111';
const B = '2222222222222222222222222222222222222222';
const C = '3333333333333333333333333333333333333333';

function refs(
  defaultBranch: string | null,
  defaultSha: string | null,
  extra: Partial<RemoteRefs> = {},
): RemoteRefs {
  const branches: Record<string, string> = { ...(extra.branches ?? {}) };
  if (defaultBranch && defaultSha) branches[defaultBranch] = defaultSha;
  return { defaultBranch, defaultSha, branches, tags: extra.tags ?? {} };
}

const L = 'GitHub';
const R = 'CNB';

describe('compareSides — identical and drift', () => {
  it('一致: same default branch commit, no drift', () => {
    const res = compareSides({ left: refs('main', A), right: refs('main', A), leftName: L, rightName: R });
    expect(res.status).toBe('in-sync');
    expect(res.branch).toBe('main');
    expect(res.leftSha).toBe(A);
    expect(res.rightSha).toBe(A);
    expect(res.ahead).toBe(0);
    expect(res.canFastForward).toBe(false);
    expect(res.behindSide).toBeNull();
    expect(res.refDiff.hasDrift).toBe(false);
    expect(res.message).toBe('两侧 main 指向同一提交');
  });

  it('一致但引用有差异: same commit, tags/branches differ', () => {
    const left = refs('main', A, {
      branches: { 'gh-pages': C },
      tags: { 'v0.1.0': B, 'v0.2.0': C },
    });
    const right = refs('main', A, { tags: { 'v0.1.0': B, 'v0.3.0': C } });
    const res = compareSides({ left, right, leftName: L, rightName: R });
    expect(res.status).toBe('in-sync');
    expect(res.canFastForward).toBe(false);
    expect(res.refDiff.hasDrift).toBe(true);
    expect(res.refDiff.onlyLeftBranches).toEqual(['gh-pages']);
    expect(res.refDiff.onlyLeftTags).toEqual(['v0.2.0']);
    expect(res.refDiff.onlyRightTags).toEqual(['v0.3.0']);
    expect(res.message).toBe('两侧 main 指向同一提交，但 tag / 分支引用存在差异');
  });

  it('同一平台不同远端也能比较 (labels are only display names)', () => {
    const res = compareSides({
      left: refs('main', A),
      right: refs('main', A),
      leftName: 'GitHub (origin)',
      rightName: 'GitHub (mirror)',
    });
    expect(res.status).toBe('in-sync');
  });
});

describe('compareSides — ahead / behind', () => {
  it('左侧领先: leftOnly > 0, rightOnly = 0 -> right can fast-forward', () => {
    const res = compareSides({
      left: refs('main', A),
      right: refs('main', B),
      leftName: L,
      rightName: R,
      ancestry: { leftOnly: 3, rightOnly: 0 },
    });
    expect(res.status).toBe('left-ahead');
    expect(res.ahead).toBe(3);
    expect(res.behindSide).toBe('right');
    expect(res.canFastForward).toBe(true);
    expect(res.needsAncestry).toBe(false);
    expect(res.message).toBe(`${L} 领先 3 个提交，${R} 落后且可快进`);
    expect(res.refDiff.branchShaDiffs).toEqual(['main']);
  });

  it('右侧领先 (左侧落后): leftOnly = 0, rightOnly > 0 -> left can fast-forward', () => {
    const res = compareSides({
      left: refs('main', A),
      right: refs('main', B),
      leftName: L,
      rightName: R,
      ancestry: { leftOnly: 0, rightOnly: 2 },
    });
    expect(res.status).toBe('right-ahead');
    expect(res.ahead).toBe(2);
    expect(res.behindSide).toBe('left');
    expect(res.canFastForward).toBe(true);
    expect(res.message).toBe(`${R} 领先 2 个提交，${L} 落后且可快进`);
  });

  it('works with non-main default branches', () => {
    const res = compareSides({
      left: refs('master', A),
      right: refs('master', B),
      leftName: 'GitLab',
      rightName: 'Gitee',
      ancestry: { leftOnly: 1, rightOnly: 0 },
    });
    expect(res.branch).toBe('master');
    expect(res.status).toBe('left-ahead');
    expect(res.message).toBe('GitLab 领先 1 个提交，Gitee 落后且可快进');
  });
});

describe('compareSides — diverged', () => {
  it('分叉: commits on both sides, never fast-forwardable', () => {
    const res = compareSides({
      left: refs('main', A),
      right: refs('main', B),
      leftName: L,
      rightName: R,
      ancestry: { leftOnly: 1, rightOnly: 2 },
    });
    expect(res.status).toBe('diverged');
    expect(res.canFastForward).toBe(false);
    expect(res.behindSide).toBeNull();
    expect(res.ahead).toBeNull();
    expect(res.leftOnly).toBe(1);
    expect(res.rightOnly).toBe(2);
    expect(res.message).toBe(`两侧 main 已分叉：${L} 独有 1 个提交，${R} 独有 2 个提交，需人工合并`);
  });
});

describe('compareSides — ancestry required', () => {
  it('different SHAs without ancestry -> unknown + needsAncestry', () => {
    const res = compareSides({ left: refs('main', A), right: refs('main', B), leftName: L, rightName: R });
    expect(res.status).toBe('unknown');
    expect(res.needsAncestry).toBe(true);
    expect(res.canFastForward).toBe(false);
    expect(res.behindSide).toBeNull();
    expect(res.message).toContain('需要读取本地提交图');
  });

  it('zero/zero ancestry with different SHAs -> unknown (graph inconsistent)', () => {
    const res = compareSides({
      left: refs('main', A),
      right: refs('main', B),
      leftName: L,
      rightName: R,
      ancestry: { leftOnly: 0, rightOnly: 0 },
    });
    expect(res.status).toBe('unknown');
    expect(res.needsAncestry).toBe(false);
    expect(res.canFastForward).toBe(false);
    expect(res.message).toBe('提交图与远端 SHA 不一致，无法判断领先关系');
  });
});

describe('compareSides — 全新分支 / branch missing', () => {
  it('右侧为空仓库 (全新分支): right missing main, can create from left', () => {
    const res = compareSides({
      left: refs('main', A),
      right: refs(null, null),
      leftName: R,
      rightName: L,
    });
    expect(res.status).toBe('branch-missing');
    expect(res.branch).toBe('main');
    expect(res.leftSha).toBe(A);
    expect(res.rightSha).toBeNull();
    expect(res.behindSide).toBe('right');
    expect(res.canFastForward).toBe(true);
    expect(res.message).toBe(`${L} 缺少分支 main（全新分支），可从 ${R} 快进创建`);
  });

  it('左侧缺少分支但右侧默认分支不同: notes the other side default branch', () => {
    const res = compareSides({
      left: refs('master', B, { branches: { 'feature/x': C } }),
      right: refs('main', A),
      leftName: L,
      rightName: R,
    });
    // branch chosen from left.defaultBranch first ('master'), which right does not have
    expect(res.status).toBe('branch-missing');
    expect(res.branch).toBe('master');
    expect(res.behindSide).toBe('right');
    expect(res.canFastForward).toBe(true);
    expect(res.message).toBe(`${R} 缺少分支 master（全新分支）（${R} 默认分支为 main），可从 ${L} 快进创建`);
  });

  it('left lacks the branch while right has it', () => {
    const res = compareSides({
      left: refs(null, null),
      right: refs('main', A),
      leftName: 'GitHub',
      rightName: 'CNB',
    });
    expect(res.status).toBe('branch-missing');
    expect(res.behindSide).toBe('left');
    expect(res.canFastForward).toBe(true);
    expect(res.message).toBe('GitHub 缺少分支 main（全新分支），可从 CNB 快进创建');
  });
});

describe('compareSides — 缺 remote / 空仓库 / 无法判断', () => {
  it('某侧未读取到引用 -> insufficient-remotes', () => {
    const one = compareSides({ left: refs('main', A), right: null, leftName: L, rightName: R });
    expect(one.status).toBe('insufficient-remotes');
    expect(one.canFastForward).toBe(false);
    expect(one.message).toBe(`未读取到 ${R} 的引用，无法对比两侧`);
    const none = compareSides({ left: null, right: null, leftName: L, rightName: R });
    expect(none.status).toBe('insufficient-remotes');
    expect(none.message).toBe(`未读取到 ${L} 与 ${R} 的引用，无法对比两侧`);
  });

  it('两侧均为空仓库 -> in-sync', () => {
    const res = compareSides({ left: refs(null, null), right: refs(null, null), leftName: L, rightName: R });
    expect(res.status).toBe('in-sync');
    expect(res.branch).toBeNull();
    expect(res.message).toBe('两侧均为空仓库');
  });

  it('neither side exposes a default branch but branches exist -> unknown', () => {
    const left: RemoteRefs = { defaultBranch: null, defaultSha: null, branches: { main: A }, tags: {} };
    const right: RemoteRefs = { defaultBranch: null, defaultSha: null, branches: { main: B }, tags: {} };
    const res = compareSides({ left, right, leftName: L, rightName: R });
    expect(res.status).toBe('unknown');
    expect(res.message).toBe('无法确定两侧的默认分支');
    expect(res.canFastForward).toBe(false);
  });

  it('falls back to the HEAD sha when the symref branch is not in the heads list', () => {
    const left: RemoteRefs = { defaultBranch: 'main', defaultSha: A, branches: {}, tags: {} };
    const right: RemoteRefs = { defaultBranch: 'main', defaultSha: A, branches: {}, tags: {} };
    const res = compareSides({ left, right, leftName: L, rightName: R });
    expect(res.status).toBe('in-sync');
    expect(res.leftSha).toBe(A);
  });
});

describe('computeRefDiff', () => {
  it('reports only-side and sha-diff lists for tags and branches', () => {
    const left = refs('main', A, {
      branches: { dev: B, onlyLeft: C },
      tags: { t1: A, t2: B, tl: C },
    });
    const right = refs('main', B, {
      branches: { dev: C, onlyRight: A },
      tags: { t1: A, t2: C, tr: B },
    });
    const d = computeRefDiff(left, right);
    expect(d.onlyLeftBranches).toEqual(['onlyLeft']);
    expect(d.onlyRightBranches).toEqual(['onlyRight']);
    expect(d.branchShaDiffs).toEqual(['dev', 'main']);
    expect(d.onlyLeftTags).toEqual(['tl']);
    expect(d.onlyRightTags).toEqual(['tr']);
    expect(d.tagShaDiffs).toEqual(['t2']);
    expect(d.hasDrift).toBe(true);
  });

  it('empty diff when both sides are identical or null', () => {
    const d = computeRefDiff(refs('main', A), refs('main', A));
    expect(d.hasDrift).toBe(false);
    const n = computeRefDiff(null, null);
    expect(n.hasDrift).toBe(false);
    expect(n.onlyLeftTags).toEqual([]);
  });
});
