import { describe, expect, it } from 'vitest';
import type { RepoInspection } from '../src/core/mirrorService';
import {
  diffChips,
  ffButtonLabel,
  inspectionSummaryLine,
  shortSha,
  statusMeta,
  summarizeInspections,
} from '../src/core/present';
import type { MirrorStatus, RefDiff } from '../src/core/types';
import { buildPreviewInspections } from '../src/preview/fixtures';

const SHA = 'e2804a2f64a26577353fe80eb8c7d7a186befd98';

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

function ctx(status: MirrorStatus, drift = false) {
  return {
    status,
    refDiff: { ...noDrift(), hasDrift: drift },
    leftLabel: 'GitHub',
    rightLabel: 'CNB',
  };
}

describe('statusMeta', () => {
  it('maps every status to label and tone', () => {
    expect(statusMeta(ctx('in-sync'))).toEqual({ label: '一致', tone: 'ok' });
    expect(statusMeta(ctx('in-sync', true))).toEqual({ label: '引用有差异', tone: 'warn' });
    expect(statusMeta(ctx('left-ahead'))).toEqual({ label: 'GitHub 领先', tone: 'info' });
    expect(statusMeta(ctx('right-ahead'))).toEqual({ label: 'CNB 领先', tone: 'info' });
    expect(statusMeta(ctx('diverged'))).toEqual({ label: '分叉', tone: 'danger' });
    expect(statusMeta(ctx('branch-missing'))).toEqual({ label: '缺分支', tone: 'info' });
    expect(statusMeta(ctx('insufficient-remotes'))).toEqual({ label: '缺 remote', tone: 'muted' });
    expect(statusMeta(ctx('error'))).toEqual({ label: '错误', tone: 'danger' });
    expect(statusMeta(ctx('unknown'))).toEqual({ label: '无法判断', tone: 'warn' });
  });
});

describe('shortSha', () => {
  it('uses 7 characters and a dash for missing values', () => {
    expect(shortSha(SHA)).toBe('e2804a2');
    expect(shortSha(null)).toBe('—');
    expect(shortSha(undefined)).toBe('—');
  });
});

describe('diffChips', () => {
  it('renders human-readable chips in a stable order', () => {
    const chips = diffChips(
      {
        onlyLeftBranches: ['gh-pages'],
        onlyRightBranches: ['dev'],
        branchShaDiffs: ['main'],
        onlyLeftTags: ['v0.1.0'],
        onlyRightTags: ['v0.3.0'],
        tagShaDiffs: ['v0.2.0'],
        hasDrift: true,
      },
      'GitHub',
      'CNB',
    );
    expect(chips.map((c) => c.text)).toEqual([
      'tag 仅 GitHub: v0.1.0',
      'tag 仅 CNB: v0.3.0',
      'tag 指向不同: v0.2.0',
      '分支 仅 GitHub: gh-pages',
      '分支 仅 CNB: dev',
      '分支指向不同: main',
    ]);
    expect(chips.map((c) => `${c.kind}:${c.side}:${c.tone}`)).toEqual([
      'tag:left:info',
      'tag:right:info',
      'tag:both:warn',
      'branch:left:info',
      'branch:right:info',
      'branch:both:warn',
    ]);
  });

  it('defaults labels to 左侧/右侧', () => {
    const chips = diffChips({ ...noDrift(), onlyLeftTags: ['v1'], hasDrift: true });
    expect(chips[0].text).toBe('tag 仅 左侧: v1');
  });
});

describe('fixtures through the real MirrorService (panel preview data)', () => {
  it('covers every status category with the intended labels', async () => {
    const repos = await buildPreviewInspections();
    const byName = new Map(repos.map((r) => [r.name, r]));
    expect(repos).toHaveLength(11);

    const summary = summarizeInspections(repos);
    expect(summary.total).toBe(11);
    expect(summary.categories.map((c) => [c.key, c.count])).toEqual([
      ['in-sync', 2],
      ['ff', 5],
      ['drift', 1],
      ['diverged', 1],
      ['insufficient', 1],
      ['error', 1],
    ]);

    const gitSync = byName.get('git-sync')!;
    expect(gitSync.status).toBe('in-sync');
    expect(statusMeta(gitSync)).toEqual({ label: '一致', tone: 'ok' });
    expect(gitSync.leftLabel).toBe('GitHub');
    expect(gitSync.rightLabel).toBe('CNB');
    // Annotated tag on CNB (peeled via ^{}) equals the lightweight tag on GitHub
    expect(gitSync.refDiff.hasDrift).toBe(false);

    const gitee = byName.get('repo-gitee-sync')!;
    expect(gitee.status).toBe('in-sync');
    expect(gitee.rightLabel).toBe('Gitee');
    expect(gitee.refDiff.hasDrift).toBe(false);

    const core = byName.get('contrib-core')!;
    expect(core.status).toBe('right-ahead');
    expect(statusMeta(core).label).toBe('CNB 领先');
    expect(inspectionSummaryLine(core)).toBe('CNB 领先 · +2 · main');
    expect(ffButtonLabel(core)).toBe('快进同步 CNB → GitHub');
    expect(diffChips(core.refDiff, core.leftLabel, core.rightLabel).map((c) => c.text)).toContain('tag 仅 CNB: v0.3.0');
    expect(core.warnings).toEqual([]); // objectsMissing=true exercises the fetch path silently

    const annual = byName.get('mcd-annual-review')!;
    expect(annual.status).toBe('right-ahead');
    expect(annual.leftLabel).toBe('CNB');
    expect(annual.rightLabel).toBe('GitHub');
    expect(annual.ff).toMatchObject({ from: 'right', to: 'left', targetRemote: 'cnb' });

    const selfHosted = byName.get('repo-selfhosted')!;
    expect(selfHosted.status).toBe('left-ahead');
    expect(selfHosted.leftLabel).toBe('CNB');
    expect(selfHosted.rightLabel).toBe('git.example.com');
    expect(selfHosted.ff).toMatchObject({ targetRemote: 'gitea', sha: selfHosted.leftSha });

    const tetris = byName.get('contrib-arcade-tetris')!;
    expect(tetris.status).toBe('branch-missing');
    expect(tetris.leftLabel).toBe('GitHub');
    expect(tetris.canFastForward).toBe(true);
    expect(tetris.ff).toMatchObject({ createBranch: true, targetRemote: 'origin', branch: 'main' });
    expect(inspectionSummaryLine(tetris)).toBe('缺分支 · 新建 main · main');

    const galaga = byName.get('contrib-arcade-galaga')!;
    expect(galaga.status).toBe('in-sync');
    expect(galaga.refDiff.hasDrift).toBe(true);
    expect(statusMeta(galaga).label).toBe('引用有差异');
    expect(inspectionSummaryLine(galaga)).toBe('引用有差异 · main');
    expect(diffChips(galaga.refDiff, galaga.leftLabel, galaga.rightLabel).map((c) => c.text)).toEqual([
      'tag 仅 CNB: v0.2.0',
      '分支 仅 GitHub: gh-pages',
    ]);

    const visualize = byName.get('gh-repo-visualize')!;
    expect(visualize.status).toBe('diverged');
    expect(inspectionSummaryLine(visualize)).toBe('分叉 · GitHub +1 / CNB +2 · main');
    expect(visualize.canFastForward).toBe(false);
    expect(ffButtonLabel(visualize)).toBe('快进同步');

    const webTools = byName.get('mcd-web-tools')!;
    expect(webTools.status).toBe('left-ahead');
    expect(webTools.rightLabel).toBe('GitLab');
    expect(ffButtonLabel(webTools)).toBe('快进同步 GitHub → GitLab');
    expect(webTools.ff).toMatchObject({ targetRemote: 'gitlab' });

    const pacman = byName.get('contrib-arcade-pacman')!;
    expect(pacman.status).toBe('insufficient-remotes');
    expect(inspectionSummaryLine(pacman)).toBe('缺 remote');

    const readme = byName.get('mcd-readme-cards')!;
    expect(readme.status).toBe('error');
    expect(readme.message).toContain("读取 GitHub（origin）失败：fatal: unable to access");
    expect(inspectionSummaryLine(readme)).toBe('错误');
  });
});

describe('inspectionSummaryLine / ffButtonLabel edge cases', () => {
  it('uses the status label when nothing else is known', () => {
    const ins = {
      status: 'unknown',
      refDiff: noDrift(),
      leftLabel: 'A',
      rightLabel: 'B',
      branch: null,
      compare: null,
      ff: null,
    } as unknown as RepoInspection;
    expect(inspectionSummaryLine(ins)).toBe('无法判断');
    expect(ffButtonLabel(ins)).toBe('快进同步');
  });
});
