import { describe, expect, it } from 'vitest';
import {
  classifyHost,
  detectRemotes,
  parseRemoteUrl,
  pickDefaultPair,
  resolvePair,
  sideTitles,
  toRemoteInfo,
} from '../src/core/remotes';
import type { RemoteInfo } from '../src/core/types';

function info(name: string, url: string): RemoteInfo {
  return toRemoteInfo({ name, url });
}

describe('classifyHost', () => {
  it('recognises the well-known platforms by host', () => {
    expect(classifyHost('github.com')).toEqual({ platform: 'github', platformLabel: 'GitHub', selfHosted: false });
    expect(classifyHost('gitlab.com')).toEqual({ platform: 'gitlab', platformLabel: 'GitLab', selfHosted: false });
    expect(classifyHost('gitee.com')).toEqual({ platform: 'gitee', platformLabel: 'Gitee', selfHosted: false });
    expect(classifyHost('cnb.cool')).toEqual({ platform: 'cnb', platformLabel: 'CNB', selfHosted: false });
  });

  it('normalises case and www.', () => {
    expect(classifyHost('WWW.GitHub.com').platform).toBe('github');
    expect(classifyHost('CNB.COOL').platform).toBe('cnb');
  });

  it('treats *.cnb.cool as CNB', () => {
    expect(classifyHost('team.cnb.cool').platform).toBe('cnb');
  });

  it('detects self-hosted GitLab hosts', () => {
    expect(classifyHost('gitlab.example.com')).toEqual({
      platform: 'gitlab',
      platformLabel: 'GitLab (gitlab.example.com)',
      selfHosted: true,
    });
    expect(classifyHost('code.gitlab.corp')).toEqual({
      platform: 'gitlab',
      platformLabel: 'GitLab (code.gitlab.corp)',
      selfHosted: true,
    });
  });

  it('labels any other git host by its host name', () => {
    expect(classifyHost('git.example.com')).toEqual({
      platform: 'other',
      platformLabel: 'git.example.com',
      selfHosted: true,
    });
    expect(classifyHost('gitea.internal.test').platformLabel).toBe('gitea.internal.test');
  });

  it('maps an empty host to a local-path label', () => {
    expect(classifyHost('')).toEqual({ platform: 'other', platformLabel: '本地路径', selfHosted: false });
  });
});

describe('parseRemoteUrl', () => {
  it('parses https URLs for every platform', () => {
    expect(parseRemoteUrl('https://github.com/h1s97x/git-sync.git')).toMatchObject({
      platform: 'github',
      host: 'github.com',
      slug: 'h1s97x/git-sync',
      selfHosted: false,
    });
    expect(parseRemoteUrl('https://gitlab.com/h1s97x/mcd-web-tools.git')).toMatchObject({
      platform: 'gitlab',
      slug: 'h1s97x/mcd-web-tools',
    });
    expect(parseRemoteUrl('https://gitee.com/h1s97x/repo-gitee-sync.git')).toMatchObject({
      platform: 'gitee',
      slug: 'h1s97x/repo-gitee-sync',
    });
    expect(parseRemoteUrl('https://cnb.cool/h1s97x/plugins/git-sync.git')).toMatchObject({
      platform: 'cnb',
      slug: 'h1s97x/plugins/git-sync',
      selfHosted: false,
    });
  });

  it('ignores credentials, ports and uppercase hosts in https URLs', () => {
    expect(parseRemoteUrl('https://user:token@GitHub.com/h1s97x/x.git')).toMatchObject({
      platform: 'github',
      host: 'github.com',
      slug: 'h1s97x/x',
    });
    expect(parseRemoteUrl('https://git.example.com:8443/team/app')).toMatchObject({
      platform: 'other',
      host: 'git.example.com',
      platformLabel: 'git.example.com',
      slug: 'team/app',
    });
  });

  it('parses ssh:// URLs', () => {
    expect(parseRemoteUrl('ssh://git@github.com/h1s97x/x.git')).toMatchObject({
      platform: 'github',
      slug: 'h1s97x/x',
    });
    expect(parseRemoteUrl('ssh://git@git.example.com:2222/h1s97x/x.git')).toMatchObject({
      platform: 'other',
      platformLabel: 'git.example.com',
      slug: 'h1s97x/x',
    });
    expect(parseRemoteUrl('ssh://git@gitlab.example.com/group/sub/repo.git')).toMatchObject({
      platform: 'gitlab',
      platformLabel: 'GitLab (gitlab.example.com)',
      selfHosted: true,
      slug: 'group/sub/repo',
    });
  });

  it('parses scp-like remotes', () => {
    expect(parseRemoteUrl('git@github.com:h1s97x/git-sync.git')).toMatchObject({
      platform: 'github',
      slug: 'h1s97x/git-sync',
    });
    expect(parseRemoteUrl('git@gitee.com:h1s97x/repo-gitee-sync.git')).toMatchObject({ platform: 'gitee' });
    expect(parseRemoteUrl('git@cnb.cool:h1s97x/plugins/git-sync.git')).toMatchObject({ platform: 'cnb' });
    expect(parseRemoteUrl('git@git.example.com:h1s97x/repo.git')).toMatchObject({
      platform: 'other',
      platformLabel: 'git.example.com',
      host: 'git.example.com',
    });
  });

  it('detects Windows drive paths as local paths, not scp remotes', () => {
    expect(parseRemoteUrl('E:\\repos\\git-sync')).toMatchObject({ platform: 'other', platformLabel: '本地路径', host: '' });
    expect(parseRemoteUrl('C:/repos/git-sync')).toMatchObject({ platform: 'other', platformLabel: '本地路径', host: '' });
  });

  it('treats file:// and relative paths as local paths', () => {
    expect(parseRemoteUrl('file:///E:/repos/mirror.git')).toMatchObject({ platformLabel: '本地路径', host: '' });
    expect(parseRemoteUrl('../bare/mirror.git')).toMatchObject({
      platformLabel: '本地路径',
      slug: '../bare/mirror',
    });
  });
});

describe('toRemoteInfo / detectRemotes', () => {
  it('attaches platform metadata to each remote', () => {
    const r = info('origin', 'https://github.com/h1s97x/git-sync.git');
    expect(r).toMatchObject({ name: 'origin', platform: 'github', platformLabel: 'GitHub', slug: 'h1s97x/git-sync' });
  });

  it('drops duplicate remote names', () => {
    const { all } = detectRemotes([
      { name: 'origin', url: 'https://github.com/h1s97x/a.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/a.git' },
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/a.git' },
    ]);
    expect(all.map((r) => r.name)).toEqual(['origin', 'cnb']);
  });
});

describe('pickDefaultPair', () => {
  it('prefers origin on the left and a remote on another platform on the right', () => {
    const pair = pickDefaultPair([
      info('cnb', 'https://cnb.cool/h1s97x/plugins/git-sync.git'),
      info('origin', 'https://github.com/h1s97x/git-sync.git'),
    ]);
    expect(pair?.map((r) => r.name)).toEqual(['origin', 'cnb']);
  });

  it('falls back to the first remote when origin is missing', () => {
    const pair = pickDefaultPair([
      info('cnb', 'https://cnb.cool/h1s97x/plugins/mcd-annual-review.git'),
      info('github', 'https://github.com/h1s97x/mcd-annual-review.git'),
    ]);
    expect(pair?.map((r) => r.name)).toEqual(['cnb', 'github']);
  });

  it('prefers a different platform over the next remote', () => {
    const pair = pickDefaultPair([
      info('cnb', 'https://cnb.cool/h1s97x/plugins/a.git'),
      info('gitea', 'https://git.example.com/h1s97x/a.git'),
      info('github', 'https://github.com/h1s97x/a.git'),
    ]);
    expect(pair?.map((r) => r.name)).toEqual(['cnb', 'gitea']);
  });

  it('accepts two remotes on the same platform (same label disambiguated later)', () => {
    const pair = pickDefaultPair([
      info('origin', 'https://github.com/h1s97x/a.git'),
      info('mirror', 'https://github.com/other/a.git'),
    ]);
    expect(pair?.map((r) => r.name)).toEqual(['origin', 'mirror']);
  });

  it('returns null with fewer than two remotes', () => {
    expect(pickDefaultPair([info('cnb', 'https://cnb.cool/h1s97x/plugins/a.git')])).toBeNull();
    expect(pickDefaultPair([])).toBeNull();
  });
});

describe('resolvePair', () => {
  const remotes = [
    info('cnb', 'https://cnb.cool/h1s97x/plugins/a.git'),
    info('origin', 'https://github.com/h1s97x/a.git'),
    info('gitlab', 'https://gitlab.com/h1s97x/a.git'),
  ];

  it('uses the default pair when no override is given', () => {
    const res = resolvePair(remotes, null);
    expect(res.pair?.map((r) => r.name)).toEqual(['origin', 'cnb']);
    expect(res.staleOverride).toBe(false);
  });

  it('honours any two chosen remotes regardless of platform combination', () => {
    const res = resolvePair(remotes, ['gitlab', 'cnb']);
    expect(res.pair?.map((r) => r.name)).toEqual(['gitlab', 'cnb']);
    expect(res.staleOverride).toBe(false);
  });

  it('allows a single-platform pair override', () => {
    const same = [
      info('origin', 'https://github.com/h1s97x/a.git'),
      info('backup', 'https://github.com/other/a.git'),
    ];
    const res = resolvePair(same, ['backup', 'origin']);
    expect(res.pair?.map((r) => r.name)).toEqual(['backup', 'origin']);
    expect(res.staleOverride).toBe(false);
  });

  it('falls back to the default pair and flags a stale override', () => {
    const res = resolvePair(remotes, ['ghost', 'origin']);
    expect(res.pair?.map((r) => r.name)).toEqual(['origin', 'cnb']);
    expect(res.staleOverride).toBe(true);
  });

  it('treats an override naming the same remote twice as stale', () => {
    const res = resolvePair(remotes, ['cnb', 'cnb']);
    expect(res.staleOverride).toBe(true);
    expect(res.pair?.map((r) => r.name)).toEqual(['origin', 'cnb']);
  });

  it('returns null pair when fewer than two remotes exist', () => {
    expect(resolvePair([remotes[0]], ['cnb', 'origin'])).toEqual({ pair: null, staleOverride: false });
  });
});

describe('sideTitles', () => {
  it('keeps platform labels when they differ', () => {
    expect(sideTitles(info('origin', 'https://github.com/h1s97x/a.git'), info('cnb', 'https://cnb.cool/h1s97x/plugins/a.git'))).toEqual({
      leftLabel: 'GitHub',
      rightLabel: 'CNB',
    });
  });

  it('appends the remote name when both sides share the same platform label', () => {
    expect(
      sideTitles(info('origin', 'https://github.com/h1s97x/a.git'), info('mirror', 'https://github.com/other/a.git')),
    ).toEqual({ leftLabel: 'GitHub (origin)', rightLabel: 'GitHub (mirror)' });
  });
});
