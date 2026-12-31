import type { RemoteRefs } from './types';

const SHA_RE = /^[0-9a-f]{7,64}$/;

/**
 * Parses output of:
 *   git ls-remote --symref <remote> HEAD refs/heads/* refs/tags/*
 *
 * Notes:
 * - Annotated tags produce two lines (`refs/tags/v1` and `refs/tags/v1^{}`); the peeled
 *   commit (`^{}`) wins so an annotated tag on one side compares equal to a lightweight
 *   tag pointing at the same commit on the other side.
 * - The default branch comes from the `ref: refs/heads/<name>\tHEAD` symref line; when
 *   the remote does not advertise it, the HEAD SHA is matched against branches.
 */
export function parseLsRemote(output: string): RemoteRefs {
  const branches: Record<string, string> = {};
  const tags: Record<string, string> = {};
  let symrefBranch: string | null = null;
  let headSha: string | null = null;

  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const tab = line.indexOf('\t');
    const left = (tab >= 0 ? line.slice(0, tab) : line).trim();
    const ref = (tab >= 0 ? line.slice(tab + 1) : '').trim();

    if (ref === 'HEAD') {
      const m = /^ref:\s*refs\/heads\/(.+)$/.exec(left);
      if (m) {
        symrefBranch = m[1].trim();
      } else {
        const sha = left.toLowerCase();
        if (SHA_RE.test(sha)) headSha = sha;
      }
      continue;
    }
    if (tab < 0 || !ref) continue;

    const sha = left.toLowerCase();
    if (!SHA_RE.test(sha)) continue;

    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length);
      if (name) branches[name] = sha;
    } else if (ref.startsWith('refs/tags/')) {
      const raw = ref.slice('refs/tags/'.length);
      if (!raw) continue;
      if (raw.endsWith('^{}')) {
        tags[raw.slice(0, -3)] = sha;
      } else if (!(raw in tags)) {
        tags[raw] = sha;
      }
    }
  }

  let defaultBranch: string | null = symrefBranch;
  let defaultSha: string | null = defaultBranch ? (branches[defaultBranch] ?? headSha ?? null) : null;

  if (!defaultBranch && headSha) {
    const matches = Object.keys(branches).filter((b) => branches[b] === headSha);
    if (matches.includes('main')) defaultBranch = 'main';
    else if (matches.includes('master')) defaultBranch = 'master';
    else if (matches.length === 1) defaultBranch = matches[0];
    if (defaultBranch) defaultSha = branches[defaultBranch];
  }

  return { defaultBranch, defaultSha, branches, tags };
}

/** True when the remote advertises no branches at all (an empty repository or a repo without commits). */
export function isEmptyRefs(refs: RemoteRefs): boolean {
  return Object.keys(refs.branches).length === 0;
}
