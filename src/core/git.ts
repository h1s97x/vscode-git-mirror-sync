import { spawn } from 'node:child_process';

export interface GitResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut?: boolean;
}

/** Minimal runner abstraction so orchestration can be unit-tested without spawning git. */
export interface GitRunner {
  run(args: string[], cwd: string): Promise<GitResult>;
}

export class GitOpError extends Error {
  constructor(
    message: string,
    readonly args: string[] = [],
    readonly result?: GitResult,
  ) {
    super(message);
    this.name = 'GitOpError';
  }
}

/** Summarises the first lines of git stderr for user-facing messages. */
export function summarizeGitError(res: GitResult): string {
  const text = (res.stderr || res.stdout || '').trim();
  if (!text) return res.timedOut ? '命令超时' : `git 退出码 ${res.code}`;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const picked = lines.slice(0, 3).join(' | ');
  return res.timedOut ? `${picked}（超时）` : picked;
}

/**
 * Runs the real `git` binary without a shell (args are passed verbatim).
 * `GIT_TERMINAL_PROMPT=0` prevents interactive credential prompts from hanging the UI.
 */
export class CliGitRunner implements GitRunner {
  constructor(
    private readonly gitPath: string = 'git',
    private readonly timeoutMs: number = 45_000,
  ) {}

  run(args: string[], cwd: string): Promise<GitResult> {
    return new Promise<GitResult>((resolve) => {
      let child;
      try {
        child = spawn(this.gitPath, args, {
          cwd,
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
      } catch (err) {
        resolve({ stdout: '', stderr: err instanceof Error ? err.message : String(err), code: -1 });
        return;
      }

      let stdout = '';
      let stderr = '';
      let done = false;
      let timedOut = false;
      let timer: NodeJS.Timeout | undefined;

      const finish = (code: number): void => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve({ stdout, stderr, code, timedOut });
      };

      timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill();
        } catch {
          // ignore
        }
        finish(-1);
      }, this.timeoutMs);

      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (d: string) => {
        stdout += d;
      });
      child.stderr?.on('data', (d: string) => {
        stderr += d;
      });
      child.on('error', (err) => {
        stderr += (stderr ? '\n' : '') + err.message;
        finish(-1);
      });
      child.on('close', (code) => finish(code ?? -1));
    });
  }
}
