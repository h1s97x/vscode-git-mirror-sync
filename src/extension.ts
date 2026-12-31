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
import { ffButtonLabel, shortSha, sideLabel, statusMeta } from './core/present';
import type { RemoteInfo } from './core/types';
import { MirrorPanelProvider } from './panelProvider';
import { MirrorTreeProvider, type MirrorNode } from './treeProvider';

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
    const a = arg as Partial<MirrorNode> & { inspection?: RepoInspection; path?: string };
    if (a.kind === 'repo' && a.inspection) return a.inspection.path;
    if (typeof a.path === 'string') return a.path;
    if (a.inspection) return a.inspection.path;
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

  const treeProvider = new MirrorTreeProvider(
    () => controller.getViews(),
    () => controller.getRepos().length > 0,
    () => controller.isRefreshing(),
  );
  const treeView = vscode.window.createTreeView<MirrorNode>('gitMirrorSync.repos', {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });

  const updateViews = (): void => {
    treeProvider.refresh();
    panel.render();
    const views = controller.getViews();
    if (views.length === 0) {
      treeView.description = undefined;
      treeView.message = controller.getRepos().length > 0 ? '正在检查仓库状态…' : undefined;
      return;
    }
    treeView.message = undefined;
    const actionable = views.filter((v) =>
      ['diverged', 'error', 'unknown', 'insufficient-remotes', 'left-ahead', 'right-ahead', 'branch-missing'].includes(v.status),
    ).length;
    const drift = views.filter((v) => v.status === 'in-sync' && v.refDiff.hasDrift).length;
    treeView.description = actionable + drift > 0 ? `${actionable + drift} 项待处理` : '全部一致';
  };

  const refresh = async (): Promise<void> => {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: '镜像同步：正在检查远端…' },
      () => controller.refresh(),
    );
  };

  const addRepository = async (): Promise<void> => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      title: '选择本地 Git 仓库目录',
      openLabel: '添加此仓库',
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
    void vscode.window.showInformationMessage(`已添加仓库：${repoBaseName(repoPath)}`);
  };

  const removeRepository = async (arg?: unknown): Promise<void> => {
    let target = resolvePathArg(arg);
    if (!target) {
      const repos = controller.getRepos();
      if (repos.length === 0) return;
      const picked = await vscode.window.showQuickPick(
        repos.map((p) => ({ label: repoBaseName(p), description: p, path: p })),
        { placeHolder: '选择要移除的仓库（只从列表移除，不删除文件）' },
      );
      target = picked?.path;
    }
    if (!target) return;
    const confirm = await vscode.window.showWarningMessage(
      `移除仓库「${repoBaseName(target)}」？`,
      { modal: true, detail: '只会从插件列表中移除，不会删除本地文件，也不会改动任何远端。' },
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
        void vscode.window.showInformationMessage('当前没有可快进的仓库');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        syncable.map((v) => ({
          label: v.name,
          description: `${statusMeta(v).label} · ${v.branch ?? ''}`,
          detail: ffButtonLabel(v),
          path: v.path,
        })),
        { placeHolder: '选择要快进同步的仓库' },
      );
      targetPath = picked?.path;
    }
    if (!targetPath) return;

    const ins = controller.getInspection(targetPath);
    if (!ins || !ins.ff || !ins.canFastForward) {
      void vscode.window.showWarningMessage('该仓库当前没有可用的快进同步动作，请先刷新');
      return;
    }
    const plan = ins.ff;
    const fromLabel = sideLabel(ins, plan.from);
    const toLabel = sideLabel(ins, plan.to);
    const confirm = await vscode.window.showWarningMessage(
      `快进同步 ${ins.name}：${fromLabel} → ${toLabel}？`,
      {
        modal: true,
        detail:
          `将把 ${toLabel}（remote: ${plan.targetRemote}）的 ${plan.branch} ${plan.createBranch ? '新建为' : '快进到'} ` +
          `${shortSha(plan.sha)}（${fromLabel} 的提交）。\n只做 fast-forward，不会强制推送；分叉时不会提供此动作。`,
      },
      '快进同步',
    );
    if (confirm !== '快进同步') return;

    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `正在快进同步 ${ins.name}：${fromLabel} → ${toLabel}…` },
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
        repos.map((p) => ({ label: repoBaseName(p), description: controller.getInspection(p)?.pair?.join(' ⇄ ') ?? '', path: p })),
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
    if (ins.remotes.length < 2) {
      void vscode.window.showWarningMessage('该仓库至少需要两个 remote 才能选择对比组合');
      return;
    }

    type Item = vscode.QuickPickItem & { name?: string; reset?: boolean };
    const overrides = { ...controller.getPairOverrides() };
    const describe = (r: RemoteInfo): Item => ({
      label: `${r.platformLabel} · ${r.name}`,
      description: r.selfHosted ? '自建 / 其他平台' : r.platform,
      detail: r.url,
      name: r.name,
    });

    const leftItems: Item[] = ins.remotes.map(describe);
    if (controller.getPairOverride(targetPath)) {
      leftItems.unshift({ label: '↺ 恢复默认对比组合', reset: true });
    }
    const leftPick = await vscode.window.showQuickPick(leftItems, {
      title: '选择对比远端 (1/2)',
      placeHolder: `左侧（基准）远端${ins.pair ? `，当前：${ins.pair[0]} ⇄ ${ins.pair[1]}` : ''}`,
    });
    if (!leftPick) return;

    const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
    if (leftPick.reset) {
      delete overrides[targetPath];
      await cfg.update('pairOverrides', overrides, vscode.ConfigurationTarget.Global);
      return;
    }

    const rightItems: Item[] = ins.remotes.filter((r) => r.name !== leftPick.name).map(describe);
    const rightPick = await vscode.window.showQuickPick(rightItems, {
      title: `选择对比远端 (2/2) · 左侧：${leftPick.name}`,
      placeHolder: '右侧远端（与左侧对比）',
    });
    if (!rightPick) return;

    overrides[targetPath] = [leftPick.name as string, rightPick.name as string];
    await cfg.update('pairOverrides', overrides, vscode.ConfigurationTarget.Global);
  };

  const panel = new MirrorPanelProvider(
    {
      repos: () => controller.getViews(),
      refreshing: () => controller.isRefreshing(),
    },
    {
      refresh: () => void refresh(),
      add: () => void addRepository(),
      remove: (p) => void removeRepository(p),
      sync: (p) => void syncRepository(p),
      choose: (p) => void chooseRemotes(p),
    },
  );

  context.subscriptions.push(
    controller,
    treeView,
    panel,
    controller.onDidChange(updateViews),
    vscode.window.registerWebviewViewProvider('gitMirrorSync.panel', panel, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('gitMirrorSync.refresh', refresh),
    vscode.commands.registerCommand('gitMirrorSync.addRepository', addRepository),
    vscode.commands.registerCommand('gitMirrorSync.removeRepository', removeRepository),
    vscode.commands.registerCommand('gitMirrorSync.syncRepository', syncRepository),
    vscode.commands.registerCommand('gitMirrorSync.chooseRemotes', chooseRemotes),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration(CONFIG_SECTION)) return;
      if (e.affectsConfiguration(`${CONFIG_SECTION}.gitPath`) || e.affectsConfiguration(`${CONFIG_SECTION}.commandTimeoutSeconds`)) {
        runner = makeRunner();
      }
      if (e.affectsConfiguration(`${CONFIG_SECTION}.repositories`) || e.affectsConfiguration(`${CONFIG_SECTION}.pairOverrides`)) {
        void controller.refresh();
      }
    }),
  );

  void controller.refresh();
}

export function deactivate(): void {
  // All disposables are registered in context.subscriptions.
}
