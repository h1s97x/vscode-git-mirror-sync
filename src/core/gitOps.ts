import { GitOpError, summarizeGitError, type GitResult, type GitRunner } from './git';
import { parseLsRemote } from './lsRemote';
import type { Ancestry, RemoteEntry, RemoteRefs } from './types';

function assertOk(res: GitResult, args: string[], what: string): string {
  if (res.code !== 0) {
    throw new GitOpError(`${what}失败：${summarizeGitError(res)}`, args, res);
  }
  return res.stdout;
}

/**
 * Configured remotes (name, url) of the repository.
 * Reads `git config --get-regexp '^remote\..*\.url$'` first because `git remote -v` prints URLs
 * after `url.<base>.insteadOf` rewriting, which hides the real host used to detect the platform.
 * Falls back to `git remote -v` when the config query is unavailable.
 */
export async function listRemotes(git: GitRunner, cwd: string): Promise<RemoteEntry[]> {
  const seen = new Set<string>();
  const list: RemoteEntry[] = [];
  const cfgArgs = ['config', '--includes', '--get-regexp', '^remote\\..*\\.url$'];
  const cfg = await git.run(cfgArgs, cwd);
  if (cfg.code === 0) {
    for (const line of cfg.stdout.split(/\r?\n/)) {
      const m = /^remote\.(.+)\.url\s+(\S.*)$/.exec(line.trim());
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);
      list.push({ name: m[1], url: m[2].trim() });
    }
    // Same order as `git remote -v` (sorted by remote name) so the default pair stays deterministic.
    list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return list;
  }
  const args = ['remote', '-v'];
  const out = assertOk(await git.run(args, cwd), args, '读取 remote 列表');
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\S+)\t(.+?)\s+\(fetch\)\s*$/.exec(line.trim());
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]);
    list.push({ name: m[1], url: m[2] });
  }
  return list;
}

/** Reads default branch, branches and tags of one remote without touching the local working tree. */
export async function lsRemoteRefs(git: GitRunner, cwd: string, remoteName: string): Promise<RemoteRefs> {
  const args = ['ls-remote', '--symref', remoteName, 'HEAD', 'refs/heads/*', 'refs/tags/*'];
  const res = await git.run(args, cwd);
  return parseLsRemote(assertOk(res, args, `读取 ${remoteName} 远端引用`));
}

/** True when the commit object exists in the local object database. */
export async function hasCommit(git: GitRunner, cwd: string, sha: string): Promise<boolean> {
  const res = await git.run(['cat-file', '-e', `${sha}^{commit}`], cwd);
  return res.code === 0;
}

/**
 * Downloads the objects of one branch into the local object database.
 * With an explicit refspec (no `:dst`) and `--no-write-fetch-head`, no local ref is updated.
 */
export async function fetchBranch(
  git: GitRunner,
  cwd: string,
  remoteName: string,
  branch: string,
): Promise<void> {
  const args = ['fetch', '--no-tags', '--no-write-fetch-head', remoteName, `refs/heads/${branch}`];
  assertOk(await git.run(args, cwd), args, `从 ${remoteName} 拉取 ${branch} 对象`);
}

/** Commit counts on each side of `leftSha...rightSha` (leftOnly = commits only in left). */
export async function getAncestry(
  git: GitRunner,
  cwd: string,
  leftSha: string,
  rightSha: string,
): Promise<Ancestry> {
  const args = ['rev-list', '--left-right', '--count', `${leftSha}...${rightSha}`];
  const out = assertOk(await git.run(args, cwd), args, '计算提交差异').trim();
  const m = /^(\d+)\s+(\d+)$/.exec(out);
  if (!m) throw new GitOpError(`无法解析 rev-list 输出：${out}`, args);
  return { leftOnly: Number(m[1]), rightOnly: Number(m[2]) };
}

/** True for shallow clones, where commit counts may be understated. */
export async function isShallowRepository(git: GitRunner, cwd: string): Promise<boolean> {
  const res = await git.run(['rev-parse', '--is-shallow-repository'], cwd);
  return res.code === 0 && res.stdout.trim() === 'true';
}

/**
 * Fast-forward push of an exact commit to a branch on the target remote.
 * Deliberately never passes --force / -f: the remote rejects non-fast-forward updates
 * and the service refuses to call this unless the target is strictly behind.
 */
export async function pushBranch(
  git: GitRunner,
  cwd: string,
  targetRemote: string,
  sha: string,
  branch: string,
): Promise<void> {
  const args = ['push', '--porcelain', targetRemote, `${sha}:refs/heads/${branch}`];
  assertOk(await git.run(args, cwd), args, `推送到 ${targetRemote} `);
}
