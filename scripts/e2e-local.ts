// End-to-end check against the real git binary. Fake platform URLs are redirected to local bare
// repositories through url.<base>.insteadOf in a throw-away global git config, so no real remote
// is ever contacted or modified.
// Usage: npm run e2e   (set KEEP_E2E=1 to keep the temp directory)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliGitRunner } from '../src/core/git';
import { pushBranch } from '../src/core/gitOps';
import { MirrorService } from '../src/core/mirrorService';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'gms-e2e-'));
const remotes = path.join(tmp, 'remotes');
const cfgPath = path.join(tmp, 'gitconfig');
mkdirSync(remotes, { recursive: true });

const fileBase = (kind: string): string => pathToFileURL(path.join(remotes, kind) + path.sep).href;

writeFileSync(
  cfgPath,
  [
    '[user]',
    '\tname = E2E Bot',
    '\temail = e2e@example.invalid',
    '[commit]',
    '\tgpgsign = false',
    '[init]',
    '\tdefaultBranch = main',
    '[url "' + fileBase('gh') + '"]',
    '\tinsteadOf = https://github.com/h1s97x/',
    '[url "' + fileBase('cnb') + '"]',
    '\tinsteadOf = https://cnb.cool/h1s97x/plugins/',
    '[url "' + fileBase('gl') + '"]',
    '\tinsteadOf = https://gitlab.com/h1s97x/',
    '[url "' + fileBase('gitea') + '"]',
    '\tinsteadOf = https://git.example.com/h1s97x/',
    '',
  ].join('\n'),
  'utf8',
);
process.env.GIT_CONFIG_GLOBAL = cfgPath;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const git = new CliGitRunner('git', 30_000);

async function run(cwd: string, args: string[]): Promise<string> {
  const r = await git.run(args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed (${r.code}): ${r.stderr.trim()}`);
  return r.stdout.trim();
}

async function bare(kind: string, name: string): Promise<void> {
  const dir = path.join(remotes, kind, `${name}.git`);
  mkdirSync(dir, { recursive: true });
  await run(dir, ['init', '--bare', '-q']);
}

async function initWork(name: string): Promise<string> {
  const dir = path.join(tmp, 'work', name);
  mkdirSync(dir, { recursive: true });
  await run(dir, ['init', '-q', '-b', 'main']);
  return dir;
}

let n = 0;
async function commit(cwd: string, label: string): Promise<string> {
  n += 1;
  writeFileSync(path.join(cwd, `${label}.txt`), `${label} ${n}\n`, 'utf8');
  await run(cwd, ['add', '-A']);
  await run(cwd, ['commit', '-q', '-m', `commit ${label}`]);
  return run(cwd, ['rev-parse', 'HEAD']);
}

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  results.push({ name, ok: cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

const URL = {
  gh: (name: string) => `https://github.com/h1s97x/${name}.git`,
  cnb: (name: string) => `https://cnb.cool/h1s97x/plugins/${name}.git`,
  gl: (name: string) => `https://gitlab.com/h1s97x/${name}.git`,
  gitea: (name: string) => `https://git.example.com/h1s97x/${name}.git`,
};

const service = new MirrorService(git);

try {
  // ---------------------------------------------------------------- A: in-sync -> ahead -> fast-forward
  await bare('gh', 'alpha');
  await bare('cnb', 'alpha');
  const alpha = await initWork('alpha');
  await run(alpha, ['remote', 'add', 'origin', URL.gh('alpha')]);
  await run(alpha, ['remote', 'add', 'cnb', URL.cnb('alpha')]);
  const a1 = await commit(alpha, 'a1');
  await run(alpha, ['push', '-q', 'origin', 'main']);
  await run(alpha, ['push', '-q', 'cnb', 'main']);

  let ins = await service.inspect(alpha);
  check('alpha: 一致 (GitHub ⇄ CNB)', ins.status === 'in-sync' && ins.pair?.join(',') === 'origin,cnb', `${ins.status} ${ins.leftLabel}⇄${ins.rightLabel} ${ins.message}`);
  check('alpha: platform labels', ins.leftLabel === 'GitHub' && ins.rightLabel === 'CNB');

  await commit(alpha, 'a2');
  const a3 = await commit(alpha, 'a3');
  await run(alpha, ['push', '-q', 'cnb', 'main']);
  ins = await service.inspect(alpha);
  check('alpha: CNB 领先 2 -> 可快进', ins.status === 'right-ahead' && ins.compare?.ahead === 2 && ins.canFastForward, ins.message);
  check('alpha: ff plan CNB -> GitHub', ins.ff?.targetRemote === 'origin' && ins.ff?.sha === a3 && ins.ff?.from === 'right' && ins.ff?.to === 'left' && ins.ff.createBranch === false, JSON.stringify(ins.ff));
  check('alpha: real rev-list ancestry', ins.compare?.leftOnly === 0 && ins.compare?.rightOnly === 2, `leftOnly=${ins.compare?.leftOnly} rightOnly=${ins.compare?.rightOnly}`);

  let plan = await service.fastForward(ins);
  check('alpha: fastForward pushed main@' + a3.slice(0, 7), plan.sha === a3 && plan.branch === 'main');
  ins = await service.inspect(alpha);
  check('alpha: 快进后两侧一致', ins.status === 'in-sync' && ins.rightSha === a3, ins.message);

  // pushing an older commit without --force must be rejected by the remote
  let rejected = false;
  try {
    await pushBranch(git, alpha, 'origin', a1, 'main');
  } catch (err) {
    rejected = /non-fast-forward|rejected|fetch first/i.test(String(err));
  }
  check('alpha: 旧提交回推被远端拒绝（未使用 --force）', rejected);

  // ---------------------------------------------------------------- B: brand-new branch (branch missing on one side)
  await bare('gh', 'beta');
  await bare('cnb', 'beta');
  const beta = await initWork('beta');
  await run(beta, ['remote', 'add', 'origin', URL.gh('beta')]);
  await run(beta, ['remote', 'add', 'cnb', URL.cnb('beta')]);
  const b1 = await commit(beta, 'b1');
  await run(beta, ['push', '-q', 'cnb', 'main']);

  const refsBefore = await run(beta, ['for-each-ref', '--format=%(refname) %(objectname)']);
  ins = await service.inspect(beta);
  const refsAfter = await run(beta, ['for-each-ref', '--format=%(refname) %(objectname)']);
  check('beta: 全新分支 GitHub 缺 main', ins.status === 'branch-missing' && ins.ff?.createBranch === true && ins.ff?.targetRemote === 'origin', ins.message);
  check('beta: inspect 不改动本地任何 ref', refsBefore === refsAfter, refsAfter.replace(/\n/g, ' | '));
  plan = await service.fastForward(ins);
  check('beta: fastForward 在 GitHub 新建 main', plan.createBranch && plan.sha === b1);
  ins = await service.inspect(beta);
  check('beta: 新建后两侧一致', ins.status === 'in-sync', ins.message);

  // ---------------------------------------------------------------- C: diverged
  await bare('gh', 'gamma');
  await bare('cnb', 'gamma');
  const gamma = await initWork('gamma');
  await run(gamma, ['remote', 'add', 'origin', URL.gh('gamma')]);
  await run(gamma, ['remote', 'add', 'cnb', URL.cnb('gamma')]);
  const g1 = await commit(gamma, 'g1');
  await run(gamma, ['push', '-q', 'origin', 'main']);
  await run(gamma, ['push', '-q', 'cnb', 'main']);
  await commit(gamma, 'g2');
  await run(gamma, ['push', '-q', 'cnb', 'main']);
  await run(gamma, ['reset', '-q', '--hard', g1]);
  try {
    await commit(gamma, 'g3');
  } catch {
    // commit may fail if file already there; still fine
  }
  const g3 = await run(gamma, ['rev-parse', 'HEAD']);
  await run(gamma, ['push', '-q', 'origin', 'main']);
  ins = await service.inspect(gamma);
  check('gamma: 分叉', ins.status === 'diverged' && ins.canFastForward === false && ins.ff === null, `${ins.message} g3=${g3.slice(0, 7)}`);
  check('gamma: 分叉计数 1/1', ins.compare?.leftOnly === 1 && ins.compare?.rightOnly === 1, `leftOnly=${ins.compare?.leftOnly} rightOnly=${ins.compare?.rightOnly}`);
  let refused = false;
  try {
    await service.fastForward(ins);
  } catch (err) {
    refused = /不支持快进同步/.test(String(err));
  }
  check('gamma: 分叉时 fastForward 拒绝执行', refused);

  // ---------------------------------------------------------------- D: custom pair across platforms (GitLab / 自建 host / CNB)
  await bare('gl', 'delta');
  await bare('cnb', 'delta');
  await bare('gitea', 'delta');
  const delta = await initWork('delta');
  await run(delta, ['remote', 'add', 'cnb', URL.cnb('delta')]);
  await run(delta, ['remote', 'add', 'gitlab', URL.gl('delta')]);
  await run(delta, ['remote', 'add', 'gitea', URL.gitea('delta')]);
  const d1 = await commit(delta, 'd1');
  await run(delta, ['push', '-q', 'gitlab', 'main']);
  await run(delta, ['push', '-q', 'gitea', 'main']);
  await run(delta, ['push', '-q', 'cnb', 'main']);
  const d2 = await commit(delta, 'd2');
  await run(delta, ['push', '-q', 'gitea', 'main']);

  ins = await service.inspect(delta, { pairOverride: ['gitea', 'gitlab'] });
  check('delta: 自建 host 领先 GitLab', ins.status === 'left-ahead' && ins.leftLabel === 'git.example.com' && ins.rightLabel === 'GitLab', `${ins.leftLabel} ⇄ ${ins.rightLabel} · ${ins.message}`);
  check('delta: override 生效', ins.pair?.join(',') === 'gitea,gitlab' && ins.usingOverride === true);
  plan = await service.fastForward(ins);
  check('delta: 快进到 GitLab', plan.targetRemote === 'gitlab' && plan.sha === d2);

  ins = await service.inspect(delta, { pairOverride: ['cnb', 'gitlab'] });
  check('delta: 任意两 remote 对比 (CNB ⇄ GitLab)', ins.rightLabel === 'GitLab' && ins.leftLabel === 'CNB' && ins.leftSha === d1, `${ins.status} ${ins.message}`);

  ins = await service.inspect(delta, { pairOverride: ['cnb', 'ghost'] });
  check('delta: 失效 override 回退默认并提示', ins.pair?.join(',') === 'cnb,gitea' && ins.warnings.some((w) => w.includes('已回退为默认组合')), ins.pair?.join(',') ?? 'null');

  // ---------------------------------------------------------------- E: single remote
  const epsilon = await initWork('epsilon');
  await run(epsilon, ['remote', 'add', 'cnb', URL.cnb('epsilon')]);
  await commit(epsilon, 'e1');
  ins = await service.inspect(epsilon);
  check('epsilon: 缺 remote', ins.status === 'insufficient-remotes' && ins.remotes.length === 1, ins.message);
} catch (err) {
  console.error('E2E aborted:', err);
  results.push({ name: 'aborted', ok: false, detail: String(err) });
} finally {
  if (!process.env.KEEP_E2E) {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // best effort (Windows may keep a file handle briefly); temp dir is under os.tmpdir()
    }
  } else {
    console.log(`kept: ${tmp}`);
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  process.exitCode = 1;
}
