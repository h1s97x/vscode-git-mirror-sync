import { describe, expect, it } from 'vitest';
import type { RepoInspection } from '../src/core/mirrorService';
import { buildRepoRow, buildRepoRows, fastForwardCount, repoChildren, repoSummary } from '../src/core/treeModel';
import type { MirrorStatus, RefDiff } from '../src/core/types';
import { buildPreviewInspections } from '../src/preview/fixtures';

function noDrift(): RefDiff {
  return {
    onlyLeftBranches: [],
    onlyRightBranches: [],
    branchShaDiffs: [],
    onlyLeftTags: [],
    onlyRightTags: [],
    tagShaDiffs: [],
    hasDrift: false,
  };
}

function ctx(status: MirrorStatus, extra: Partial<RepoInspection> = {}) {
  return {
    name: 'demo',
    path: '/repos/demo',
    message: '',
    status,
    refDiff: noDrift(),
    leftLabel: 'GitHub',
    rightLabel: 'CNB',
    branch: 'main',
    compare: null,
    warnings: [],
    ...extra,
  } as unknown as RepoInspection;
}

describe('repoSummary / repoIcon edge cases', () => {
  it('uses the bare status label when extra detail is unknown', () => {
    expect(repoSummary(ctx('in-sync'))).toBe('一致');
    expect(repoSummary(ctx('in-sync', { refDiff: { ...noDrift(), hasDrift: true } }))).toBe('引用有差异');
    expect(repoSummary(ctx('left-ahead'))).toBe('GitHub 领先');
    expect(repoSummary(ctx('left-ahead', { compare: { ahead: 5 } as never }))).toBe('GitHub 领先 +5');
    expect(repoSummary(ctx('right-ahead', { compare: { ahead: 2 } as never }))).toBe('CNB 领先 +2');
    expect(repoSummary(ctx('diverged'))).toBe('分叉');
    expect(repoSummary(ctx('branch-missing'))).toBe('缺分支 main');
    expect(repoSummary(ctx('branch-missing', { branch: null }))).toBe('缺分支');
    expect(repoSummary(ctx('insufficient-remotes'))).toBe('缺 remote');
    expect(repoSummary(ctx('error'))).toBe('错误');
    expect(repoSummary(ctx('unknown'))).toBe('无法判断');
    expect(buildRepoRow(ctx('unknown')).icon).toBe('question');
  });

  it('surfaces warnings and provider-less children as notes', () => {
    const ins = ctx('unknown', {
      compare: { needsAncestry: true } as never,
      warnings: ['浅克隆仓库，提交计数可能偏低'],
      pair: null,
    });
    const rows = repoChildren(ins);
    expect(rows.map((r) => r.label)).toEqual(['无法判断领先关系', '浅克隆仓库，提交计数可能偏低']);
    expect(rows.map((r) => r.icon)).toEqual(['question', 'warning']);
  });
});

describe('fixtures through treeModel (sidebar rows)', () => {
  it('renders one row per repository with the intended summary, icon and children', async () => {
    const repos = await buildPreviewInspections();
    const byName = new Map(repos.map((r) => [r.name, buildRepoRow(r)]));
    expect(repos).toHaveLength(11);
    expect(buildRepoRows(repos).map((r) => r.id)).toEqual(repos.map((r) => r.path));
    expect(fastForwardCount(repos)).toBe(5);

    const gitSync = byName.get('git-sync')!;
    expect(gitSync.description).toBe('一致');
    expect([gitSync.icon, gitSync.iconColor]).toEqual(['check', 'ok']);
    expect(gitSync.contextValue).toBe('repo');
    expect(gitSync.children!.map((r) => [r.label, r.description, r.icon])).toEqual([
      ['GitHub', 'origin · main e2804a2', 'github'],
      ['CNB', 'cnb · main e2804a2', 'cloud'],
    ]);

    const gitee = byName.get('repo-gitee-sync')!;
    expect(gitee.description).toBe('一致');

    const core = byName.get('contrib-core')!;
    expect(core.description).toBe('CNB 领先 +2');
    expect([core.icon, core.iconColor]).toEqual(['arrow-up', 'info']);
    expect(core.contextValue).toBe('repo-syncable');
    expect(core.children!.map((r) => [r.icon, r.label, r.description])).toEqual([
      ['github', 'GitHub', 'origin · main 4a7c2d1'],
      ['cloud', 'CNB', 'cnb · main 9b1e0c4'],
      ['cloud-upload', '可快进：CNB → GitHub', 'main 9b1e0c4'],
      ['tag', 'v0.3.0', 'tag · 仅 CNB'],
    ]);
    expect(core.children![2].tooltip).toContain('不会强制推送');

    const annual = byName.get('mcd-annual-review')!;
    expect(annual.description).toBe('GitHub 领先 +3');
    expect(annual.contextValue).toBe('repo-syncable');
    expect(annual.children![2].label).toBe('可快进：GitHub → CNB');

    const selfHosted = byName.get('repo-selfhosted')!;
    expect(selfHosted.description).toBe('CNB 领先 +1');
    expect(selfHosted.children!.slice(0, 2).map((r) => r.label)).toEqual(['CNB', 'git.example.com']);

    const tetris = byName.get('contrib-arcade-tetris')!;
    expect(tetris.description).toBe('缺分支 main');
    expect([tetris.icon, tetris.iconColor]).toEqual(['git-branch', 'info']);
    expect(tetris.children!.slice(0, 3).map((r) => [r.label, r.description])).toEqual([
      ['GitHub', 'origin · 空仓库'],
      ['CNB', 'cnb · main 8d4f6a1'],
      ['可快进：CNB → GitHub', 'main 8d4f6a1 · 新建分支'],
    ]);

    const galaga = byName.get('contrib-arcade-galaga')!;
    expect(galaga.description).toBe('引用有差异');
    expect([galaga.icon, galaga.iconColor]).toEqual(['warning', 'warn']);
    expect(galaga.children!.slice(2).map((r) => [r.icon, r.label, r.description])).toEqual([
      ['tag', 'v0.2.0', 'tag · 仅 CNB'],
      ['git-branch', 'gh-pages', '分支 · 仅 GitHub'],
    ]);

    const visualize = byName.get('gh-repo-visualize')!;
    expect(visualize.description).toBe('分叉');
    expect([visualize.icon, visualize.iconColor]).toEqual(['git-compare', 'danger']);
    expect(visualize.contextValue).toBe('repo');
    expect(visualize.children!.map((r) => [r.icon, r.label, r.description])).toEqual([
      ['github', 'GitHub', 'origin · main 9c3e1b6'],
      ['cloud', 'CNB', 'cnb · main 2f5a7c9'],
      ['git-merge', '已分叉，需人工合并', 'GitHub +1 / CNB +2'],
    ]);

    const webTools = byName.get('mcd-web-tools')!;
    expect(webTools.description).toBe('GitHub 领先 +5');
    expect(webTools.children!.slice(0, 2).map((r) => [r.label, r.description])).toEqual([
      ['GitHub', 'origin · main c41d9e2'],
      ['GitLab', 'gitlab · main 7b2f5a8'],
    ]);
    expect(webTools.children![2].label).toBe('可快进：GitHub → GitLab');

    const pacman = byName.get('contrib-arcade-pacman')!;
    expect(pacman.description).toBe('缺 remote');
    expect([pacman.icon, pacman.iconColor]).toEqual(['circle-slash', 'muted']);
    expect(pacman.children!.map((r) => [r.label, r.description])).toEqual([
      ['至少需要两个 remote 才能对比', '已有 1 个'],
    ]);

    const readme = byName.get('mcd-readme-cards')!;
    expect(readme.description).toBe('错误');
    expect([readme.icon, readme.iconColor]).toEqual(['error', 'danger']);
    expect(readme.children!.map((r) => [r.icon, r.label, r.description])).toEqual([
      ['error', "读取 GitHub（origin）失败：fatal: unable to access 'https://github.com/h1s97x/mcd-readme-cards.git/': Could not resolve host: github.com", undefined],
      ['cloud', 'GitHub', '读取失败'],
      ['cloud', 'CNB', 'cnb · main 5e1f7a3'],
    ]);
    expect(readme.children![1].iconColor).toBe('muted');
  });

  it('row ids are unique across all repositories', async () => {
    const rows = buildRepoRows(await buildPreviewInspections());
    const ids: string[] = [];
    for (const row of rows) {
      ids.push(row.id);
      for (const child of row.children ?? []) ids.push(child.id);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });
});
