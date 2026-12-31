import { describe, expect, it } from 'vitest';
import type { GitResult, GitRunner } from '../src/core/git';
import { listRemotes } from '../src/core/gitOps';
import { MirrorService, repoBaseName, resolveRepoRoot } from '../src/core/mirrorService';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

function lsOut(opts: {
  branch?: string | null;
  sha?: string | null;
  branches?: Record<string, string>;
  tags?: Record<string, string>;
}): string {
  const lines: string[] = [];
  const branch = opts.branch === undefined ? 'main' : opts.branch;
  const sha = opts.sha === undefined ? A : opts.sha;
  if (branch) lines.push(`ref: refs/heads/${branch}\tHEAD`);
  if (sha) lines.push(`${sha}\tHEAD`);
  const branches = opts.branches ?? (branch && sha ? { [branch]: sha } : {});
  for (const [n, s] of Object.entries(branches)) lines.push(`${s}\trefs/heads/${n}`);
  for (const [n, s] of Object.entries(opts.tags ?? {})) lines.push(`${s}\trefs/tags/${n}`);
  return lines.join('\n') + (lines.length ? '\n' : '');
}

const ok = (stdout = ''): GitResult => ({ stdout, stderr: '', code: 0 });
const fail = (stderr: string, code = 128): GitResult => ({ stdout: '', stderr, code });

interface FakeRepo {
  remotes: { name: string; url: string }[];
  /** ls-remote result per remote name: stdout string or error text. */
  ls: Record<string, string | { error: string }>;
  ancestry?: string;
  /** When true, commit objects are absent until fetched. */
  missingObjects?: boolean;
  fetchError?: string;
  shallow?: boolean;
  pushError?: string;
}

function fakeGit(repo: FakeRepo) {
  const calls: string[][] = [];
  const fetched = new Set<string>();
  const git: GitRunner = {
    async run(args) {
      calls.push([...args]);
      const cmd = args[0];
      if (cmd === 'remote' && args[1] === '-v') {
        const lines = repo.remotes.flatMap((r) => [`${r.name}\t${r.url} (fetch)`, `${r.name}\t${r.url} (push)`]);
        return ok(lines.join('\n') + '\n');
      }
      if (cmd === 'ls-remote') {
        const entry = repo.ls[args[2]];
        if (entry === undefined) return fail(`fatal: '${args[2]}' does not appear to be a git repository`);
        if (typeof entry !== 'string') return fail(entry.error);
        return ok(entry);
      }
      if (cmd === 'cat-file') {
        const sha = (args[2] ?? '').replace(/\^\{commit\}$/, '');
        return !repo.missingObjects || fetched.has(sha) ? ok() : fail(`fatal: Not a valid object name ${args[2]}`);
      }
      if (cmd === 'fetch') {
        if (repo.fetchError) return fail(repo.fetchError);
        // Mark only the SHAs advertised by the fetched remote as available locally.
        const remote = args[args.length - 2];
        const v = repo.ls[remote];
        if (typeof v === 'string') {
          for (const m of v.matchAll(/^([0-9a-f]{40})\t/gm)) fetched.add(m[1]);
        }
        return ok();
      }
      if (cmd === 'rev-list') return ok(`${repo.ancestry ?? '0\t0'}\n`);
      if (cmd === 'rev-parse' && args[1] === '--is-shallow-repository') return ok(repo.shallow ? 'true\n' : 'false\n');
      if (cmd === 'push') return repo.pushError ? fail(repo.pushError) : ok('To fake\nDone\n');
      return fail(`unexpected command: ${args.join(' ')}`, 1);
    },
  };
  return { git, calls };
}

const REMOTES = [
  { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/demo.git' },
  { name: 'origin', url: 'https://github.com/h1s97x/demo.git' },
];

const REPO = '/repos/demo';

describe('MirrorService.inspect — basic classification', () => {
  it('一致: same default branch commit, no fetch/ancestry/push calls', async () => {
    const { git, calls } = fakeGit({
      remotes: REMOTES,
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: A, tags: { 'v0.1.0': A } }) },
    });
    let clock = 1000;
    const service = new MirrorService(git, () => (clock += 5));
    const ins = await service.inspect(REPO);
    expect(ins.name).toBe('demo');
    expect(ins.status).toBe('in-sync');
    expect(ins.pair).toEqual(['origin', 'cnb']);
    expect(ins.leftLabel).toBe('GitHub');
    expect(ins.rightLabel).toBe('CNB');
    expect(ins.usingOverride).toBe(false);
    expect(ins.canFastForward).toBe(false);
    expect(ins.ff).toBeNull();
    expect(ins.left?.platformLabel).toBe('GitHub');
    expect(ins.right?.platformLabel).toBe('CNB');
    expect(ins.refDiff.onlyRightTags).toEqual(['v0.1.0']);
    expect(ins.durationMs).toBe(5);
    expect(ins.checkedAt).toBe(1010);
    expect(calls.some((c) => c[0] === 'fetch' || c[0] === 'push')).toBe(false);
    expect(calls.some((c) => c[0] === 'rev-list')).toBe(false);
    // ls-remote uses the --symref form and asks only for HEAD/heads/tags
    expect(calls.find((c) => c[0] === 'ls-remote')).toEqual([
      'ls-remote',
      '--symref',
      'origin',
      'HEAD',
      'refs/heads/*',
      'refs/tags/*',
    ]);
  });

  it('右侧领先 (CNB ahead of GitHub): fetches missing objects, computes ancestry and plans fast-forward', async () => {
    const { git, calls } = fakeGit({
      remotes: REMOTES,
      missingObjects: true,
      ancestry: '0\t2',
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: B }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    expect(ins.status).toBe('right-ahead');
    expect(ins.message).toBe('CNB 领先 2 个提交，GitHub 落后且可快进');
    expect(ins.compare?.ahead).toBe(2);
    expect(ins.canFastForward).toBe(true);
    expect(ins.ff).toEqual({
      from: 'right',
      to: 'left',
      sourceRemote: 'cnb',
      targetRemote: 'origin',
      branch: 'main',
      sha: B,
      createBranch: false,
    });
    expect(calls.filter((c) => c[0] === 'fetch')).toEqual([
      ['fetch', '--no-tags', '--no-write-fetch-head', 'origin', 'refs/heads/main'],
      ['fetch', '--no-tags', '--no-write-fetch-head', 'cnb', 'refs/heads/main'],
    ]);
    expect(calls.find((c) => c[0] === 'rev-list')).toEqual(['rev-list', '--left-right', '--count', `${A}...${B}`]);
    expect(calls.some((c) => c[0] === 'push')).toBe(false);
    expect(ins.warnings).toEqual([]);
  });

  it('左侧领先 (GitHub ahead of GitLab): fast-forward targets the GitLab remote', async () => {
    const { git } = fakeGit({
      remotes: [
        { name: 'origin', url: 'https://github.com/h1s97x/demo.git' },
        { name: 'gitlab', url: 'https://gitlab.com/h1s97x/demo.git' },
      ],
      ancestry: '5\t0',
      ls: { origin: lsOut({ sha: A }), gitlab: lsOut({ sha: B }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    expect(ins.status).toBe('left-ahead');
    expect(ins.leftLabel).toBe('GitHub');
    expect(ins.rightLabel).toBe('GitLab');
    expect(ins.message).toBe('GitHub 领先 5 个提交，GitLab 落后且可快进');
    expect(ins.ff).toMatchObject({ from: 'left', to: 'right', targetRemote: 'gitlab', sha: A, createBranch: false });
  });

  it('分叉: no fast-forward plan and fastForward() refuses to push', async () => {
    const { git, calls } = fakeGit({
      remotes: REMOTES,
      ancestry: '1\t2',
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: B }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    expect(ins.status).toBe('diverged');
    expect(ins.canFastForward).toBe(false);
    expect(ins.ff).toBeNull();
    await expect(service.fastForward(ins)).rejects.toThrow(/不支持快进同步/);
    expect(calls.some((c) => c[0] === 'push')).toBe(false);
  });

  it('全新分支: empty GitHub remote -> create main on GitHub from CNB', async () => {
    const { git, calls } = fakeGit({
      remotes: REMOTES,
      ls: { origin: '', cnb: lsOut({ sha: A }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    expect(ins.status).toBe('branch-missing');
    expect(ins.branch).toBe('main');
    expect(ins.leftSha).toBeNull();
    expect(ins.rightSha).toBe(A);
    expect(ins.canFastForward).toBe(true);
    expect(ins.ff).toEqual({
      from: 'right',
      to: 'left',
      sourceRemote: 'cnb',
      targetRemote: 'origin',
      branch: 'main',
      sha: A,
      createBranch: true,
    });
    expect(ins.refDiff.onlyRightBranches).toEqual(['main']);

    const plan = await service.fastForward(ins);
    expect(plan.createBranch).toBe(true);
    const push = calls.find((c) => c[0] === 'push');
    expect(push).toEqual(['push', '--porcelain', 'origin', `${A}:refs/heads/main`]);
    expect(push).not.toContain('--force');
    expect(push).not.toContain('-f');
  });

  it('shallow clones add a warning when commit counts are used', async () => {
    const { git } = fakeGit({
      remotes: REMOTES,
      ancestry: '0\t1',
      shallow: true,
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: B }) },
    });
    const ins = await new MirrorService(git).inspect(REPO);
    expect(ins.status).toBe('right-ahead');
    expect(ins.warnings.some((w) => w.includes('浅克隆'))).toBe(true);
  });

  it('falls back to unknown with a warning when objects cannot be fetched', async () => {
    const { git, calls } = fakeGit({
      remotes: REMOTES,
      missingObjects: true,
      fetchError: 'fatal: unable to access: Could not resolve host: github.com',
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: B }) },
    });
    const ins = await new MirrorService(git).inspect(REPO);
    expect(ins.status).toBe('unknown');
    expect(ins.compare?.needsAncestry).toBe(true);
    expect(ins.canFastForward).toBe(false);
    expect(ins.warnings.join('\n')).toContain('无法拉取提交对象以判断领先关系');
    expect(calls.some((c) => c[0] === 'rev-list')).toBe(false);
  });
});

describe('MirrorService.inspect — missing remotes and failures', () => {
  it('缺 remote: a single remote yields insufficient-remotes without any ls-remote', async () => {
    const { git, calls } = fakeGit({
      remotes: [REMOTES[0]],
      ls: { cnb: lsOut({ sha: A }) },
    });
    const ins = await new MirrorService(git).inspect(REPO);
    expect(ins.status).toBe('insufficient-remotes');
    expect(ins.message).toBe('仓库只有 1 个 remote（cnb · CNB），至少需要两个 remote 才能对比');
    expect(ins.remotes).toHaveLength(1);
    expect(ins.pair).toBeNull();
    expect(ins.ff).toBeNull();
    expect(ins.error).toBeNull();
    expect(calls.some((c) => c[0] === 'ls-remote')).toBe(false);
  });

  it('缺 remote: no remotes at all', async () => {
    const { git } = fakeGit({ remotes: [], ls: {} });
    const ins = await new MirrorService(git).inspect(REPO);
    expect(ins.status).toBe('insufficient-remotes');
    expect(ins.message).toBe('仓库未配置任何 remote，至少需要两个 remote 才能对比');
    expect(ins.remotes).toEqual([]);
  });

  it('error: ls-remote failure keeps the readable side and reports the git error once', async () => {
    const { git } = fakeGit({
      remotes: REMOTES,
      ls: {
        origin: { error: "fatal: unable to access 'https://github.com/h1s97x/demo.git/': Could not resolve host: github.com" },
        cnb: lsOut({ sha: A }),
      },
    });
    const ins = await new MirrorService(git).inspect(REPO);
    expect(ins.status).toBe('error');
    expect(ins.message).toBe(
      "读取 GitHub（origin）失败：fatal: unable to access 'https://github.com/h1s97x/demo.git/': Could not resolve host: github.com",
    );
    expect(ins.left).toBeNull();
    expect(ins.right?.defaultSha).toBe(A);
    expect(ins.pair).toEqual(['origin', 'cnb']);
    expect(ins.canFastForward).toBe(false);
    expect(ins.error).toBe(ins.message);
  });

  it('error: not a git repository / git remote failure', async () => {
    const git: GitRunner = {
      async run(args) {
        if (args[0] === 'remote' || args[0] === 'config') {
          return fail('fatal: not a git repository (or any of the parent directories): .git');
        }
        return ok();
      },
    };
    const ins = await new MirrorService(git).inspect('/repos/not-a-repo');
    expect(ins.status).toBe('error');
    expect(ins.name).toBe('not-a-repo');
    expect(ins.message).toContain('无法读取仓库信息：读取 remote 列表失败：fatal: not a git repository');
    expect(ins.remotes).toEqual([]);
  });
});

describe('MirrorService.inspect — choosing the compared pair', () => {
  it('custom override compares any two remotes, platform-agnostic', async () => {
    const { git } = fakeGit({
      remotes: [
        { name: 'origin', url: 'https://github.com/h1s97x/demo.git' },
        { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/demo.git' },
        { name: 'gitea', url: 'https://git.example.com/h1s97x/demo.git' },
      ],
      ancestry: '4\t0',
      ls: {
        origin: lsOut({ sha: A }),
        cnb: lsOut({ sha: A }),
        gitea: lsOut({ sha: C }),
      },
    });
    const ins = await new MirrorService(git).inspect(REPO, { pairOverride: ['gitea', 'origin'] });
    expect(ins.usingOverride).toBe(true);
    expect(ins.pair).toEqual(['gitea', 'origin']);
    expect(ins.leftLabel).toBe('git.example.com');
    expect(ins.rightLabel).toBe('GitHub');
    expect(ins.status).toBe('left-ahead');
    expect(ins.ff).toMatchObject({ from: 'left', to: 'right', targetRemote: 'origin', sha: C });
  });

  it('compares two remotes on the same platform and disambiguates labels', async () => {
    const { git } = fakeGit({
      remotes: [
        { name: 'origin', url: 'https://github.com/h1s97x/demo.git' },
        { name: 'mirror', url: 'https://github.com/other/demo.git' },
      ],
      ls: { origin: lsOut({ sha: A }), mirror: lsOut({ sha: A }) },
    });
    const ins = await new MirrorService(git).inspect(REPO, { pairOverride: ['mirror', 'origin'] });
    expect(ins.pair).toEqual(['mirror', 'origin']);
    expect(ins.leftLabel).toBe('GitHub (mirror)');
    expect(ins.rightLabel).toBe('GitHub (origin)');
    expect(ins.status).toBe('in-sync');
  });

  it('stale override falls back to the default pair with a warning', async () => {
    const { git } = fakeGit({
      remotes: REMOTES,
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: A }) },
    });
    const ins = await new MirrorService(git).inspect(REPO, { pairOverride: ['ghost', 'origin'] });
    expect(ins.pair).toEqual(['origin', 'cnb']);
    expect(ins.usingOverride).toBe(false);
    expect(ins.warnings).toContain('已保存的对比远端在当前仓库中不存在，已回退为默认组合');
  });
});

describe('MirrorService.fastForward', () => {
  it('pushes the exact leading commit without force and returns the plan', async () => {
    const { git, calls } = fakeGit({
      remotes: [
        { name: 'gitlab', url: 'https://gitlab.com/h1s97x/demo.git' },
        { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/demo.git' },
      ],
      ancestry: '0\t2',
      ls: { gitlab: lsOut({ sha: A }), cnb: lsOut({ sha: B }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    expect(ins.status).toBe('right-ahead');
    const plan = await service.fastForward(ins);
    expect(plan).toMatchObject({ from: 'right', to: 'left', targetRemote: 'gitlab', branch: 'main', sha: B, createBranch: false });
    const pushes = calls.filter((c) => c[0] === 'push');
    expect(pushes).toEqual([['push', '--porcelain', 'gitlab', `${B}:refs/heads/main`]]);
    for (const p of pushes) {
      expect(p).not.toContain('--force');
      expect(p).not.toContain('--force-with-lease');
      expect(p).not.toContain('-f');
    }
  });

  it('throws when the inspection has nothing to fast-forward', async () => {
    const { git, calls } = fakeGit({
      remotes: REMOTES,
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: A }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    await expect(service.fastForward(ins)).rejects.toThrow('当前状态不支持快进同步（分叉或已一致时不会推送）');
    expect(calls.some((c) => c[0] === 'push')).toBe(false);
  });

  it('surfaces push failures as GitOpError with git stderr', async () => {
    const { git } = fakeGit({
      remotes: REMOTES,
      ancestry: '0\t1',
      pushError: '! [rejected] main -> main (non-fast-forward)\nerror: failed to push some refs',
      ls: { origin: lsOut({ sha: A }), cnb: lsOut({ sha: B }) },
    });
    const service = new MirrorService(git);
    const ins = await service.inspect(REPO);
    await expect(service.fastForward(ins)).rejects.toThrow(/推送到 origin 失败：.*non-fast-forward/);
  });
});

describe('helpers', () => {
  it('listRemotes keeps the configured URL even when remote -v prints an insteadOf-rewritten URL', async () => {
    const git: GitRunner = {
      async run(args) {
        if (args[0] === 'config') {
          return ok(
            'remote.origin.url https://github.com/h1s97x/demo.git\n' +
              'remote.cnb.url https://cnb.cool/h1s97x/plugins/demo.git\n' +
              'remote.origin.pushurl git@github.com:h1s97x/demo.git\n',
          );
        }
        if (args[0] === 'remote' && args[1] === '-v') {
          return ok(
            'origin\tfile:///C:/mirror/demo.git (fetch)\norigin\tfile:///C:/mirror/demo.git (push)\n' +
              'cnb\tfile:///C:/mirror/demo.git (fetch)\ncnb\tfile:///C:/mirror/demo.git (push)\n',
          );
        }
        return fail(`unexpected command: ${args.join(' ')}`, 1);
      },
    };
    const remotes = await listRemotes(git, REPO);
    // sorted by remote name, like `git remote -v`
    expect(remotes).toEqual([
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/demo.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/demo.git' },
    ]);
  });

  it('listRemotes falls back to git remote -v when config --get-regexp is unavailable', async () => {
    const git: GitRunner = {
      async run(args) {
        if (args[0] === 'remote' && args[1] === '-v') {
          return ok('origin\thttps://gitlab.com/h1s97x/demo.git (fetch)\norigin\thttps://gitlab.com/h1s97x/demo.git (push)\n');
        }
        return fail('unexpected command', 1);
      },
    };
    expect(await listRemotes(git, REPO)).toEqual([{ name: 'origin', url: 'https://gitlab.com/h1s97x/demo.git' }]);
  });

  it('repoBaseName handles windows and posix paths with trailing separators', () => {
    expect(repoBaseName('E:\\repos\\git-sync')).toBe('git-sync');
    expect(repoBaseName('E:\\repos\\git-sync\\')).toBe('git-sync');
    expect(repoBaseName('/home/u/repo/')).toBe('repo');
    expect(repoBaseName('C:/dev/demo.git')).toBe('demo.git');
  });

  it('resolveRepoRoot returns the toplevel path or null on failure', async () => {
    const good: GitRunner = { async run() { return ok('E:/repos/demo\r\n'); } };
    expect(await resolveRepoRoot(good, 'E:/repos/demo/sub')).toBe('E:/repos/demo');
    const bad: GitRunner = { async run() { return fail('fatal: not a git repository'); } };
    expect(await resolveRepoRoot(bad, 'E:/tmp')).toBeNull();
    // verify arguments
    const seen: string[][] = [];
    const spy: GitRunner = { async run(args) { seen.push(args); return ok('/x\n'); } };
    await resolveRepoRoot(spy, '/x/sub');
    expect(seen).toEqual([['rev-parse', '--show-toplevel']]);
  });
});
