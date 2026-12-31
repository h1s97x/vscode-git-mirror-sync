/**
 * Shared data types for the mirror-sync core.
 * This module (and everything under src/core) is free of `vscode` imports.
 */

/** Platform identified from a remote URL host. */
export type PlatformId = 'github' | 'gitlab' | 'gitee' | 'cnb' | 'other';

/** Position of a remote in the compared pair. The comparison logic is platform-agnostic. */
export type SideKey = 'left' | 'right';

export type MirrorStatus =
  /** Both sides' default branch points at the same commit. Check refDiff for tag/branch drift. */
  | 'in-sync'
  /** Left default branch is strictly ahead of right (right can fast-forward). */
  | 'left-ahead'
  /** Right default branch is strictly ahead of left (left can fast-forward). */
  | 'right-ahead'
  /** Both sides have commits the other lacks; requires manual merge. */
  | 'diverged'
  /** The compared branch exists on one side only (e.g. a brand new branch). */
  | 'branch-missing'
  /** Fewer than two remotes (or a side could not be read) so there is nothing to pair. */
  | 'insufficient-remotes'
  /** SHAs differ, but ancestry could not be determined yet. */
  | 'unknown'
  /** ls-remote / git failure. */
  | 'error';

export interface RemoteEntry {
  name: string;
  url: string;
}

export interface RemoteInfo extends RemoteEntry {
  platform: PlatformId;
  /** Human label: GitHub / GitLab / Gitee / CNB, or the host name for self-hosted / other hosts. */
  platformLabel: string;
  host: string;
  slug: string;
  /** True for self-hosted instances (non-canonical host, e.g. gitlab.example.com or gitea.example.com). */
  selfHosted: boolean;
}

/** Result of parsing `git ls-remote --symref <remote> HEAD refs/heads/* refs/tags/*`. */
export interface RemoteRefs {
  defaultBranch: string | null;
  defaultSha: string | null;
  /** Branch name -> commit SHA. */
  branches: Record<string, string>;
  /** Tag name -> commit SHA (annotated tags are peeled to their commit). */
  tags: Record<string, string>;
}

/** Commit-count relation between the two default-branch SHAs. */
export interface Ancestry {
  /** Commits reachable from the left commit but not from the right commit. */
  leftOnly: number;
  /** Commits reachable from the right commit but not from the left commit. */
  rightOnly: number;
}

export interface RefDiff {
  onlyLeftBranches: string[];
  onlyRightBranches: string[];
  branchShaDiffs: string[];
  onlyLeftTags: string[];
  onlyRightTags: string[];
  tagShaDiffs: string[];
  hasDrift: boolean;
}

export interface CompareSidesInput {
  left: RemoteRefs | null;
  right: RemoteRefs | null;
  /** Display name of the left side (e.g. "GitHub", "CNB", "git.example.com"). */
  leftName: string;
  /** Display name of the right side. */
  rightName: string;
  ancestry?: Ancestry | null;
}

export interface CompareResult {
  status: MirrorStatus;
  branch: string | null;
  leftSha: string | null;
  rightSha: string | null;
  /** Present when ancestry was computed. */
  leftOnly: number | null;
  rightOnly: number | null;
  /** Number of commits the leading side is ahead (only for one-sided ahead). */
  ahead: number | null;
  /** Side that is behind and can fast-forward from the other side. */
  behindSide: SideKey | null;
  canFastForward: boolean;
  /** True when SHAs differ and ancestry must be supplied by the caller. */
  needsAncestry: boolean;
  refDiff: RefDiff;
  message: string;
}
