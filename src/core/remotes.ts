import type { PlatformId, RemoteEntry, RemoteInfo } from './types';

export interface ParsedRemoteUrl {
  platform: PlatformId;
  /** Short platform label shown in the UI. */
  platformLabel: string;
  host: string;
  selfHosted: boolean;
  /** Path part with leading/trailing slashes and trailing `.git` removed. */
  slug: string;
}

/**
 * Identifies the hosting platform from the URL host:
 * - github.com                               -> GitHub
 * - gitlab.com / host containing "gitlab"    -> GitLab (self-hosted when not gitlab.com)
 * - gitee.com                                -> Gitee
 * - cnb.cool / *.cnb.cool                    -> CNB
 * - anything else with a host (Gitea, ...)   -> other, labelled by its host name
 */
export function classifyHost(rawHost: string): {
  platform: PlatformId;
  platformLabel: string;
  selfHosted: boolean;
} {
  const host = rawHost.toLowerCase().replace(/^www\./, '');
  if (!host) return { platform: 'other', platformLabel: '本地路径', selfHosted: false };
  if (host === 'github.com') return { platform: 'github', platformLabel: 'GitHub', selfHosted: false };
  if (host === 'gitlab.com') return { platform: 'gitlab', platformLabel: 'GitLab', selfHosted: false };
  if (host === 'gitee.com') return { platform: 'gitee', platformLabel: 'Gitee', selfHosted: false };
  if (host === 'cnb.cool' || host.endsWith('.cnb.cool')) {
    return { platform: 'cnb', platformLabel: 'CNB', selfHosted: false };
  }
  // Self-hosted GitLab (gitlab.example.com, code.gitlab.corp, ...)
  if (/(^|[.-])gitlab([.-]|$)/.test(host)) {
    return { platform: 'gitlab', platformLabel: `GitLab (${host})`, selfHosted: true };
  }
  return { platform: 'other', platformLabel: host, selfHosted: true };
}

function trimSlug(path: string): string {
  return path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
}

/**
 * Parses a git remote URL (https/ssh/git scheme, scp-like `git@host:path`, or a local path).
 */
export function parseRemoteUrl(url: string): ParsedRemoteUrl {
  const raw = url.trim();

  // scheme://[user[:pass]@]host[:port]/path
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^/:]+)(?::\d+)?\/(.+)$/.exec(raw);
  if (scheme && scheme[1].toLowerCase() !== 'file') {
    const host = scheme[2].toLowerCase();
    return { ...classifyHost(host), host, slug: trimSlug(scheme[3]) };
  }

  // scp-like: [user@]host:path (host must contain a dot; Windows drive letters are excluded)
  if (!/^[A-Za-z]:[\\/]/.test(raw)) {
    const scp = /^(?:[^@/\s]+@)?([A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}):(?!\/)(.+)$/.exec(raw);
    if (scp) {
      const host = scp[1].toLowerCase();
      return { ...classifyHost(host), host, slug: trimSlug(scp[2]) };
    }
  }

  // Local path (file://..., relative or absolute filesystem path)
  return { platform: 'other', platformLabel: '本地路径', host: '', selfHosted: false, slug: trimSlug(raw) };
}

export function toRemoteInfo(entry: RemoteEntry): RemoteInfo {
  const parsed = parseRemoteUrl(entry.url);
  return {
    name: entry.name,
    url: entry.url,
    platform: parsed.platform,
    platformLabel: parsed.platformLabel,
    host: parsed.host,
    slug: parsed.slug,
    selfHosted: parsed.selfHosted,
  };
}

export function detectRemotes(remotes: RemoteEntry[]): { all: RemoteInfo[] } {
  const seen = new Set<string>();
  const all: RemoteInfo[] = [];
  for (const r of remotes) {
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    all.push(toRemoteInfo(r));
  }
  return { all };
}

/**
 * Picks the default pair when the user has not chosen one:
 * left = `origin` if present, otherwise the first remote;
 * right = the first remaining remote on a different platform, otherwise the next remote.
 */
export function pickDefaultPair(remotes: RemoteInfo[]): [RemoteInfo, RemoteInfo] | null {
  if (remotes.length < 2) return null;
  const left = remotes.find((r) => r.name === 'origin') ?? remotes[0];
  const rest = remotes.filter((r) => r.name !== left.name);
  const right = rest.find((r) => r.platform !== left.platform) ?? rest[0];
  return [left, right];
}

/**
 * Resolves the pair to compare. A user override is honoured when both names still exist;
 * otherwise falls back to the default pair and reports that the override was stale.
 */
export function resolvePair(
  remotes: RemoteInfo[],
  override?: [string, string] | null,
): { pair: [RemoteInfo, RemoteInfo] | null; staleOverride: boolean } {
  if (remotes.length < 2) return { pair: null, staleOverride: false };
  if (override && override.length === 2) {
    const left = remotes.find((r) => r.name === override[0]);
    const right = remotes.find((r) => r.name === override[1]);
    if (left && right && left.name !== right.name) {
      return { pair: [left, right], staleOverride: false };
    }
    return { pair: pickDefaultPair(remotes), staleOverride: true };
  }
  return { pair: pickDefaultPair(remotes), staleOverride: false };
}

/**
 * Short display title for one side of the pair. When both sides share the same platform
 * label the remote name is appended so the two sides stay distinguishable.
 */
export function sideTitles(left: RemoteInfo, right: RemoteInfo): { leftLabel: string; rightLabel: string } {
  if (left.platformLabel === right.platformLabel) {
    return { leftLabel: `${left.platformLabel} (${left.name})`, rightLabel: `${right.platformLabel} (${right.name})` };
  }
  return { leftLabel: left.platformLabel, rightLabel: right.platformLabel };
}
