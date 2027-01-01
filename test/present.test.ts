import { describe, expect, it } from 'vitest';
import { diffChips, shortSha, statusMeta } from '../src/core/present';
import type { MirrorStatus, RefDiff } from '../src/core/types';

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
  it('renders structured entries in a stable order', () => {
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
      '分支 指向不同: main',
    ]);
    expect(chips.map((c) => `${c.kind}:${c.side}:${c.tone}`)).toEqual([
      'tag:left:info',
      'tag:right:info',
      'tag:both:warn',
      'branch:left:info',
      'branch:right:info',
      'branch:both:warn',
    ]);
    expect(chips.map((c) => `${c.name}|${c.where}`)).toEqual([
      'v0.1.0|仅 GitHub',
      'v0.3.0|仅 CNB',
      'v0.2.0|指向不同',
      'gh-pages|仅 GitHub',
      'dev|仅 CNB',
      'main|指向不同',
    ]);
  });

  it('defaults labels to 左侧/右侧', () => {
    const chips = diffChips({ ...noDrift(), onlyLeftTags: ['v1'], hasDrift: true });
    expect(chips[0].text).toBe('tag 仅 左侧: v1');
    expect(chips[0].where).toBe('仅 左侧');
  });
});
