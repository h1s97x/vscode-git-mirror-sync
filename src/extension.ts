import * as path from 'node:path';
import * as vscode from 'vscode';
import { CliGitRunner, type GitRunner } from './core/git';
import {
  MirrorService,
  errorText,
  repoBaseName,
  resolveRepoRoot,
  type FastForwardPlan,
  type RepoInspection,
} from './core/mirrorService';
import { shortSha, sideLabel } from './core/present';
import { fastForwardCount } from './core/treeModel';
import { MirrorTreeProvider } from './treeProvider';

const CONFIG_SECTION = 'gitMirrorSync';

function samePath(a: string, b: string): boolean {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

/** Holds the latest inspection per configured repository and coordinates refreshes. */
class MirrorController implements vscode.Disposable {
  private readonly inspections = new Map<string, RepoInspection>();
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  private refreshing = false;

  constructor(private readonly service: MirrorService) {}

  getRepos(): string[] {
    const raw: unknown = vscode.workspace.getConfiguration(CONFIG_SECTION).get('repositories', []);
    if (!Array.isArray(raw)) return [];
    return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  }

  getPairOverrides(): Record<string, unknown> {
    const raw: unknown = vscode.workspace.getConfiguration(CONFIG_SECTION).get('pairOverrides', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  }

  getPairOverride(repoPath: string): [string, string] | null {
    const v = this.getPairOverrides()[repoPath];
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string') {
      return [v[0], v[1]];
    }
    return null;
  }

  getViews(): RepoInspection[] {
    const out: RepoInspection[] = [];
    for (const p of this.getRepos()) {
      const ins = this.inspections.get(p);
      if (ins) out.push(ins);
    }
    return out;
  }

  getInspection(repoPath: string): RepoInspection | undefined {
    return this.inspections.get(repoPath);
  }

  isRefreshing(): boolean {
    return this.refreshing;
  }

  async refresh(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    this.emitter.fire();
    try {
      const repos = this.getRepos();
      const keep = new Set(repos);
      for (const key of [...this.inspections.keys()]) {
        if (!keep.has(key)) this.inspections.delete(key);
      }
      const results = await Promise.all(
        repos.map(async (p) => ({
          path: p,
          inspection: await this.service.inspect(p, { pairOverride: this.getPairOverride(p) }),
        })),
      );
      const stillConfigured = new Set(this.getRepos());
      for (const r of results) {
        if (stillConfigured.has(r.path)) this.inspections.set(r.path, r.inspection);
      }
    } finally {
      this.refreshing = false;
      this.emitter.fire();
    }
  }

  async sync(repoPath: string): Promise<FastForwardPlan> {
    const ins = this.inspections.get(repoPath);
    if (!ins) throw new Error('仓库尚未检查，请先刷新');
    return this.service.fastForward(ins);
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

function resolvePathArg(arg: unknown): string | undefined {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object') {
    const a = arg as { row?: { id?: string; kind?: string }; path?: string; inspection?: RepoInspection };
    if (typeof a.path === 'string') return a.path;
    if (a.inspection) return a.inspection.path;
    if (a.row?.kind === 'repo' && typeof a.row.id === 'string') return a.row.id;
  }
  return undefined;
}

export function activate(context: vscode.ExtensionContext): void {
  const makeRunner = (): CliGitRunner => {
    const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
    const gitPath = cfg.get<string>('gitPath', 'git') || 'git';
    const seconds = Math.max(5, Math.min(300, cfg.get<number>('commandTimeoutSeconds', 45) || 45));
    return new CliGitRunner(gitPath, seconds * 1000);
  };
  let runner = makeRunner();
  const git: GitRunner = {
    run: (args, cwd) => runner.run(args, cwd),
  };
  const service = new MirrorService(git);
  const controller = new MirrorController(service);

  const treeProvider = new MirrorTreeProvider(() => controller.getViews());
  const treeView = vscode.window.createTreeView('gitMirrorSync.repos', {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });

  const updateViews = (): void => {
    treeProvider.refresh();
    const views = controller.getViews();
    const loading = controller.isRefreshing() || (controller.getRepos().length > 0 && views.length === 0);
    // viewsWelcome takes over when there are no repositories; message covers the loading state.
    treeView.message = loading && views.length === 0 ? '正在检查远端…' : undefined;
    const pending = fastForwardCount(views);
    treeView.badge = pending > 0 ? { value: pending, tooltip: `${pending} 个仓库可快进同步` } : undefined;
  };

  const refresh = async (): Promise<void> => {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: '正在检查远端仓库…' },
      () => controller.refresh(),
    );
  };

  const addRepository = async (): Promise<void> => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      title: '选择本地 Git 仓库目录',
      openLabel: '添加仓库',
    });
    const dir = picked?.[0]?.fsPath;
    if (!dir) return;
    const top = await resolveRepoRoot(git, dir);
    if (!top) {
      void vscode.window.showErrorMessage(`不是有效的 Git 仓库：${dir}`);
      return;
    }
    const repoPath = path.normalize(top);
    const repos = controller.getRepos();
    if (repos.some((p) => samePath(p, repoPath))) {
      void vscode.window.showInformationMessage(`仓库已在列表中：${repoPath}`);
      return;
    }
    await vscode.workspace
      .getConfiguration(CONFIG_SECTION)
      .update('repositories', [...repos, repoPath], vscode.ConfigurationTarget.Global);
  };

  const removeRepository = async (arg?: unknown): Promise<void> => {
    let target = resolvePathArg(arg);
    if (!target) {
      const repos = controller.getRepos();
      if (repos.length === 0) return;
      const picked = await vscode.window.showQuickPick(
        repos.map((p) => ({ label: repoBaseName(p), description: p, path: p })),
        { placeHolder: '选择要移除的仓库' },
      );
      target = picked?.path;
    }
    if (!target) return;
    const confirm = await vscode.window.showWarningMessage(
      `从列表中移除「${repoBaseName(target)}」？`,
      { modal: true, detail: '只从插件列表移除，不删除本地文件，不改动远端。' },
      '移除',
    );
    if (confirm !== '移除') return;
    const repos = controller.getRepos().filter((p) => p !== target);
    await vscode.workspace
      .getConfiguration(CONFIG_SECTION)
      .update('repositories', repos, vscode.ConfigurationTarget.Global);
  };

  const syncRepository = async (arg?: unknown): Promise<void> => {
    let targetPath = resolvePathArg(arg);
    if (!targetPath) {
      const syncable = controller.getViews().filter((v) => v.canFastForward);
      if (syncable.length === 0) {
        void vscode.window.showInformationMessage('当前没有可快进同步的仓库');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        syncable.map((v) => ({
          label: v.name,
          description: v.ff ? `${sideLabel(v, v.ff.from)} → ${sideLabel(v, v.ff.to)}` : undefined,
          detail: v.ff ? `${v.ff.branch} @ ${shortSha(v.ff.sha)}${v.ff.createBranch ? '（新建分支）' : ''}` : undefined,
          iconPath: new vscode.ThemeIcon('cloud-upload'),
          path: v.path,
        })),
        { placeHolder: '选择要快进同步的仓库' },
      );
      targetPath = picked?.path;
    }
    if (!targetPath) return;

    const ins = controller.getInspection(targetPath);
    if (!ins || !ins.ff || !ins.canFastForward) {
      void vscode.window.showWarningMessage('该仓库当前没有可用的快进同步，请先刷新');
      return;
    }
    const plan = ins.ff;
    const fromLabel = sideLabel(ins, plan.from);
    const toLabel = sideLabel(ins, plan.to);
    const confirm = await vscode.window.showWarningMessage(
      `快进同步 ${ins.name}：${fromLabel} → ${toLabel}`,
      {
        modal: true,
        detail:
          `把 ${toLabel}（remote: ${plan.targetRemote}）的 ${plan.branch} ` +
          `${plan.createBranch ? '新建为' : '快进到'} ${shortSha(plan.sha)}。\n只做 fast-forward，不会强制推送。`,
      },
      '快进同步',
    );
    if (confirm !== '快进同步') return;

    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `正在快进同步 ${ins.name}…` },
        async () => {
          const done = await controller.sync(ins.path);
          await controller.refresh();
          void vscode.window.showInformationMessage(
            `已快进同步 ${ins.name}：${fromLabel} → ${toLabel}（${done.branch} @ ${shortSha(done.sha)}）`,
          );
        },
      );
    } catch (err) {
      void vscode.window.showErrorMessage(`快进同步失败：${errorText(err)}`);
    }
  };

  const chooseRemotes = async (arg?: unknown): Promise<void> => {
    let targetPath = resolvePathArg(arg);
    if (!targetPath) {
      const repos = controller.getRepos();
      if (repos.length === 0) return;
      const picked = await vscode.window.showQuickPick(
        repos.map((p) => ({
          label: repoBaseName(p),
          description: controller.getInspection(p)?.pair?.join(' / ') ?? '',
          path: p,
        })),
        { placeHolder: '选择要切换对比远端的仓库' },
      );
      targetPath = picked?.path;
    }
    if (!targetPath) return;

    let ins = controller.getInspection(targetPath);
    if (!ins) {
      await controller.refresh();
      ins = controller.getInspection(targetPath);
    }
    if (!ins) return;
    const repo = ins;
    if (repo.remotes.length < 2) {
      void vscode.window.showWarningMessage('该仓库至少需要两个 remote 才能选择对比远端');
      return;
    }

    type Item = vscode.QuickPickItem & { name?: string; reset?: boolean };
    const overrides = { ...controller.getPairOverrides() };
    const hasOverride = controller.getPairOverride(targetPath) !== null;
    const describe = (index: number): Item => {
      const r = repo.remotes[index];
      return {
        label: r.name,
        description: r.platformLabel,
        detail: r.url,
        iconPath: new vscode.ThemeIcon(r.platform === 'github' ? 'github' : 'cloud'),
        name: r.name,
      };
    };

    const leftItems: Item[] = repo.remotes.map((_, i) => describe(i));
    if (hasOverride) {
      leftItems.unshift({
        label: '恢复默认对比远端',
        description: '清除手动选择',
        iconPath: new vscode.ThemeIcon('discard'),
        reset: true,
      });
    }
    const leftPick = await vscode.window.showQuickPick(leftItems, {
      title: '对比远端：选择左侧',
      placeHolder: repo.pair ? `当前：${repo.pair[0]} / ${repo.pair[1]}` : '左侧 remote',
    });
    if (!leftPick) return;

    const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
    if (leftPick.reset) {
      delete overrides[targetPath];
      await cfg.update('pairOverrides', overrides, vscode.ConfigurationTarget.Global);
      return;
    }

    const rightItems: Item[] = repo.remotes
      .map((_, i) => describe(i))
      .filter((item) => item.name !== leftPick.name);
    const rightPick = await vscode.window.showQuickPick(rightItems, {
      title: `对比远端：选择右侧（左侧为 ${leftPick.name}）`,
      placeHolder: '右侧 remote',
    });
    if (!rightPick) return;

    overrides[targetPath] = [leftPick.name as string, rightPick.name as string];
    await cfg.update('pairOverrides', overrides, vscode.ConfigurationTarget.Global);
  };

  context.subscriptions.push(
    controller,
    treeView,
    controller.onDidChange(updateViews),
    vscode.commands.registerCommand('gitMirrorSync.refresh', refresh),
    vscode.commands.registerCommand('gitMirrorSync.addRepository', addRepository),
    vscode.commands.registerCommand('gitMirrorSync.removeRepository', removeRepository),
    vscode.commands.registerCommand('gitMirrorSync.syncRepository', syncRepository),
    vscode.commands.registerCommand('gitMirrorSync.chooseRemotes', chooseRemotes),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration(CONFIG_SECTION)) return;
      if (
        e.affectsConfiguration(`${CONFIG_SECTION}.gitPath`) ||
        e.affectsConfiguration(`${CONFIG_SECTION}.commandTimeoutSeconds`)
      ) {
        runner = makeRunner();
      }
      if (
        e.affectsConfiguration(`${CONFIG_SECTION}.repositories`) ||
        e.affectsConfiguration(`${CONFIG_SECTION}.pairOverrides`)
      ) {
        void controller.refresh();
      }
    }),
  );

  updateViews();
  void controller.refresh();
}

export function deactivate(): void {
  // All disposables are registered in context.subscriptions.
}
