/**
 * Deterministic mock repositories for the static UI preview (and docs).
 * The data flows through the real MirrorService + scripted git runner, so the
 * preview HTML/PNG always matches the production inspection shape.
 * Repo names and SHAs are modelled on real public h1s97x repositories; hosts
 * include GitHub, GitLab, Gitee, CNB, a self-hosted Gitea host and a local-only case.
 */
import type { GitResult, GitRunner } from '../core/git';
import { MirrorService, type RepoInspection } from '../core/mirrorService';

interface TagSpec {
  sha: string;
  annotated?: boolean;
}

interface RefsSpec {
  defaultBranch?: string | null;
  head?: string | null;
  branches: Record<string, string>;
  tags?: Record<string, TagSpec>;
}

function lsRemoteOutput(spec: RefsSpec): string {
  const lines: string[] = [];
  if (spec.defaultBranch) lines.push(`ref: refs/heads/${spec.defaultBranch}\tHEAD`);
  const head = spec.head ?? (spec.defaultBranch ? spec.branches[spec.defaultBranch] : undefined);
  if (head) lines.push(`${head}\tHEAD`);
  for (const [name, sha] of Object.entries(spec.branches).sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${sha}\trefs/heads/${name}`);
  }
  for (const [name, tag] of Object.entries(spec.tags ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (tag.annotated) {
      // Annotated tag: tag object SHA line followed by the peeled commit (`^{}`).
      lines.push(`${tag.sha.split('').reverse().join('')}\trefs/tags/${name}`);
      lines.push(`${tag.sha}\trefs/tags/${name}^{}`);
    } else {
      lines.push(`${tag.sha}\trefs/tags/${name}`);
    }
  }
  return lines.join('\n') + '\n';
}

interface RepoFixture {
  name: string;
  path: string;
  remotes: { name: string; url: string }[];
  /** ls-remote result per remote name. */
  refs: Record<string, { output: string } | { error: string }>;
  /** rev-list --left-right --count output for the compared default-branch SHAs. */
  ancestry?: string;
  /** Simulate that the commits are not present locally yet (forces the fetch path). */
  objectsMissing?: boolean;
}

const SHA = {
  gitSyncMain: 'e2804a2f64a26577353fe80eb8c7d7a186befd98',
  gitSyncTag1: '7d7dda8e385dda3f78b0ca69653664d009929fc6',
  galagaMain: '6e8b3c2a9f014d5e7b3c8a2d6f0e1b4c7d9a2e53',
  galagaTag2: 'a3d9f1c47b2e8065c9d4e1f7a2b8c3d6e0f4a9b1',
  coreGh: '4a7c2d1e9b3f5068c2d1e9b3f5068c2d1e9b3f50',
  coreCnb: '9b1e0c4a7d2f6381e5b8c0d3f6a9e2c5b8d1f4a7',
  coreTag3: 'c4f8a1d6e3b90725d1f4a7c0e3b6d9f2a5c8e1b4',
  coreTag2: '1f5a8c2e6b9d0374f2a5c8e1b4d7f0a3c6e9b2d5',
  mcdCnb: '1e6a9b3c5d8f2047a0b3c6d9e2f5a8b1c4d7e0f3',
  mcdGh: '5c2d8f0a1e4b6379d2e5f8a1b4c7d0e3f6a9b2c5',
  mcdTag2: '8b4e1f7a0c3d6952f1a4c7e0b3d6f9a2c5e8b1d4',
  tetrisCnb: '8d4f6a1c3e5b7092d4f6a8c0e2b4d6f8a0c2e4b6',
  tetrisTag1: '2e6b9d1f4a7c0369b1d4f7a0c3e6b9d2f5a8c1e4',
  visualizeGh: '9c3e1b6a4d7f0285c1e4b7a0d3f6c9e2b5a8d1f4',
  visualizeCnb: '2f5a7c9e1b4d6803a6c9e2b5d8f1a4c7e0b3d6f9',
  giteeMain: '0d9c4b7e2a5f8316c9e2b5d8f1a4c7e0b3d6f9a2',
  giteeTag1: '7c1e4a8b2d5f9036e1a4c7b0d3f6e9a2c5b8d1f4',
  webGh: 'c41d9e2a5b8f3047e2a5c8d1f4b7e0a3d6c9f2b5',
  webGl: '7b2f5a8c1d4e6093a1c4e7b0d3f6a9c2e5b8d1f4',
  webTag2: 'd8a1f4c7b0e36952a1d4f7c0e3b6a9d2c5f8b1e4',
  selfGitea: '3a8e0d1f4c7b2956e1f4a7c0d3b6e9f2a5c8b1d4',
  selfCnb: 'b6c2f94a1d7e3058c2f9a4d7e0b3c6f9a2d5e8b1',
  pacmanCnb: '5f9a2c4e6b8d0135a2c4e6b8d0f2a4c6e8b0d2f4',
  pacmanTag1: '9e3b6d0f2a5c8147d0f2a5c8e1b4d7f0a3c6e9b2',
  readmeCnb: '5e1f7a3c9b2d4068a1c4e7f0b3d6a9c2e5f8b1d4',
} as const;

const FIXTURES: RepoFixture[] = [
  {
    name: 'git-sync',
    path: 'E:\\repos\\git-sync',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/git-sync.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/git-sync.git' },
    ],
    refs: {
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.gitSyncMain },
          tags: { 'v0.0.1': { sha: SHA.gitSyncTag1, annotated: true } },
        }),
      },
      origin: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.gitSyncMain },
          tags: { 'v0.0.1': { sha: SHA.gitSyncTag1 } },
        }),
      },
    },
  },
  {
    name: 'repo-gitee-sync',
    path: 'E:\\repos\\repo-gitee-sync',
    remotes: [
      { name: 'gitee', url: 'https://gitee.com/h1s97x/repo-gitee-sync.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/repo-gitee-sync.git' },
    ],
    refs: {
      origin: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.giteeMain, dev: '4e8a2c6f0b3d8159a2c6e0f4b8d2a6c0e4f8b2d6' },
          tags: { 'v0.1.0': { sha: SHA.giteeTag1 } },
        }),
      },
      gitee: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.giteeMain, dev: '4e8a2c6f0b3d8159a2c6e0f4b8d2a6c0e4f8b2d6' },
          tags: { 'v0.1.0': { sha: SHA.giteeTag1, annotated: true } },
        }),
      },
    },
  },
  {
    name: 'contrib-core',
    path: 'E:\\repos\\contrib-core',
    objectsMissing: true,
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/contrib-core.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/contrib-core.git' },
    ],
    ancestry: '0\t2',
    refs: {
      origin: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.coreGh },
          tags: { 'v0.2.0': { sha: SHA.coreTag2 } },
        }),
      },
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.coreCnb },
          tags: {
            'v0.2.0': { sha: SHA.coreTag2, annotated: true },
            'v0.3.0': { sha: SHA.coreTag3, annotated: true },
          },
        }),
      },
    },
  },
  {
    name: 'mcd-annual-review',
    path: 'E:\\repos\\mcd-annual-review',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/mcd-annual-review.git' },
      { name: 'github', url: 'https://github.com/h1s97x/mcd-annual-review.git' },
    ],
    ancestry: '0\t3',
    refs: {
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.mcdCnb },
          tags: { 'v0.1.0': { sha: SHA.mcdTag2, annotated: true }, 'v0.2.0': { sha: SHA.mcdTag2, annotated: true } },
        }),
      },
      github: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.mcdGh },
          tags: { 'v0.1.0': { sha: SHA.mcdTag2 }, 'v0.2.0': { sha: SHA.mcdTag2 } },
        }),
      },
    },
  },
  {
    name: 'repo-selfhosted',
    path: 'E:\\repos\\repo-selfhosted',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/repo-selfhosted.git' },
      { name: 'gitea', url: 'https://git.example.com/h1s97x/repo-selfhosted.git' },
    ],
    ancestry: '1\t0',
    refs: {
      gitea: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.selfGitea },
          tags: { 'v0.4.0': { sha: SHA.selfCnb } },
        }),
      },
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.selfCnb },
          tags: { 'v0.4.0': { sha: SHA.selfCnb, annotated: true } },
        }),
      },
    },
  },
  {
    name: 'contrib-arcade-tetris',
    path: 'E:\\repos\\contrib-arcade-tetris',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/contrib-arcade-tetris.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/contrib-arcade-tetris.git' },
    ],
    refs: {
      origin: { output: '' }, // empty repository: the default branch does not exist yet
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.tetrisCnb },
          tags: { 'v0.0.1': { sha: SHA.tetrisTag1, annotated: true } },
        }),
      },
    },
  },
  {
    name: 'contrib-arcade-galaga',
    path: 'E:\\repos\\contrib-arcade-galaga',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/contrib-arcade-galaga.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/contrib-arcade-galaga.git' },
    ],
    refs: {
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.galagaMain },
          tags: { 'v0.1.0': { sha: SHA.galagaTag2, annotated: true }, 'v0.2.0': { sha: SHA.galagaTag2, annotated: true } },
        }),
      },
      origin: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.galagaMain, 'gh-pages': SHA.galagaTag2 },
          tags: { 'v0.1.0': { sha: SHA.galagaTag2 } },
        }),
      },
    },
  },
  {
    name: 'gh-repo-visualize',
    path: 'E:\\repos\\gh-repo-visualize',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/gh-repo-visualize.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/gh-repo-visualize.git' },
    ],
    ancestry: '1\t2',
    refs: {
      cnb: {
        output: lsRemoteOutput({ defaultBranch: 'main', branches: { main: SHA.visualizeCnb } }),
      },
      origin: {
        output: lsRemoteOutput({ defaultBranch: 'main', branches: { main: SHA.visualizeGh } }),
      },
    },
  },
  {
    name: 'mcd-web-tools',
    path: 'E:\\repos\\mcd-web-tools',
    remotes: [
      { name: 'gitlab', url: 'https://gitlab.com/h1s97x/mcd-web-tools.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/mcd-web-tools.git' },
    ],
    ancestry: '5\t0',
    refs: {
      origin: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.webGh },
          tags: { 'v1.0.0': { sha: SHA.webTag2 }, 'v1.1.0': { sha: SHA.webTag2 } },
        }),
      },
      gitlab: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.webGl },
          tags: { 'v1.0.0': { sha: SHA.webTag2, annotated: true } },
        }),
      },
    },
  },
  {
    name: 'contrib-arcade-pacman',
    path: 'E:\\repos\\contrib-arcade-pacman',
    remotes: [{ name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/contrib-arcade-pacman.git' }],
    refs: {
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.pacmanCnb },
          tags: { 'v0.1.0': { sha: SHA.pacmanTag1, annotated: true } },
        }),
      },
    },
  },
  {
    name: 'mcd-readme-cards',
    path: 'E:\\repos\\mcd-readme-cards',
    remotes: [
      { name: 'cnb', url: 'https://cnb.cool/h1s97x/plugins/mcd-readme-cards.git' },
      { name: 'origin', url: 'https://github.com/h1s97x/mcd-readme-cards.git' },
    ],
    refs: {
      cnb: {
        output: lsRemoteOutput({
          defaultBranch: 'main',
          branches: { main: SHA.readmeCnb },
          tags: { 'v0.5.0': { sha: SHA.pacmanTag1, annotated: true } },
        }),
      },
      origin: {
        error:
          "fatal: unable to access 'https://github.com/h1s97x/mcd-readme-cards.git/': Could not resolve host: github.com",
      },
    },
  },
];

/** Scripted GitRunner answering the commands MirrorService issues for the fixtures above. */
class FixtureGitRunner implements GitRunner {
  private readonly byPath = new Map<string, RepoFixture>();
  private readonly fetched = new Set<string>();

  constructor(fixtures: RepoFixture[]) {
    for (const f of fixtures) this.byPath.set(f.path, f);
  }

  async run(args: string[], cwd: string): Promise<GitResult> {
    const fx = this.byPath.get(cwd);
    if (!fx) return { stdout: '', stderr: `fatal: cannot change to '${cwd}': No such file or directory`, code: 128 };
    const [cmd, sub] = args;
    if (cmd === 'remote' && sub === '-v') {
      const lines: string[] = [];
      for (const r of fx.remotes) {
        lines.push(`${r.name}\t${r.url} (fetch)`);
        lines.push(`${r.name}\t${r.url} (push)`);
      }
      return { stdout: lines.join('\n') + (lines.length ? '\n' : ''), stderr: '', code: 0 };
    }
    if (cmd === 'ls-remote') {
      const remote = args[2];
      const entry = fx.refs[remote];
      if (!entry) return { stdout: '', stderr: `fatal: '${remote}' does not appear to be a git repository`, code: 128 };
      if ('error' in entry) return { stdout: '', stderr: entry.error, code: 128 };
      return { stdout: entry.output, stderr: '', code: 0 };
    }
    if (cmd === 'cat-file' && sub === '-e') {
      const sha = (args[2] ?? '').replace(/\^\{commit\}$/, '');
      const present = !fx.objectsMissing || this.fetched.has(`${fx.path}:${sha}`);
      return present
        ? { stdout: '', stderr: '', code: 0 }
        : { stdout: '', stderr: `fatal: Not a valid object name ${args[2]}`, code: 128 };
    }
    if (cmd === 'fetch') {
      // Mark every SHA advertised by that remote as available locally.
      const remote = args[args.length - 2];
      const entry = fx.refs[remote];
      if (entry && 'output' in entry) {
        for (const m of entry.output.matchAll(/^([0-9a-f]{40})\t/gm)) this.fetched.add(`${fx.path}:${m[1]}`);
      }
      return { stdout: '', stderr: '', code: 0 };
    }
    if (cmd === 'rev-list') {
      return { stdout: `${fx.ancestry ?? '0\t0'}\n`, stderr: '', code: 0 };
    }
    if (cmd === 'rev-parse' && args[1] === '--is-shallow-repository') {
      return { stdout: 'false\n', stderr: '', code: 0 };
    }
    return { stdout: '', stderr: `unexpected fixture command: ${args.join(' ')}`, code: 1 };
  }
}

export const PREVIEW_FIXTURE_COUNT = FIXTURES.length;

/** Runs the real MirrorService against the scripted fixtures and returns one inspection per repo. */
export async function buildPreviewInspections(): Promise<RepoInspection[]> {
  const service = new MirrorService(new FixtureGitRunner(FIXTURES));
  const results: RepoInspection[] = [];
  for (const f of FIXTURES) results.push(await service.inspect(f.path));
  return results;
}
