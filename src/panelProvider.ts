import * as vscode from 'vscode';
import type { RepoInspection } from './core/mirrorService';
import { renderPanelHtml } from './webview/renderPanel';

export interface PanelActions {
  refresh(): void;
  add(): void;
  remove(path: string): void;
  sync(path: string): void;
  choose(path: string): void;
}

export interface PanelState {
  repos(): RepoInspection[];
  refreshing(): boolean;
}

function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i += 1) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

/** Hosts the sidebar webview panel; HTML is produced by the shared pure renderer used by the preview. */
export class MirrorPanelProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;

  constructor(
    private readonly state: PanelState,
    private readonly actions: PanelActions,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.onDidReceiveMessage((msg: unknown) => {
      if (!msg || typeof msg !== 'object') return;
      const { type, path } = msg as { type?: string; path?: string };
      switch (type) {
        case 'refresh':
          this.actions.refresh();
          break;
        case 'add':
          this.actions.add();
          break;
        case 'sync':
          if (path) this.actions.sync(path);
          break;
        case 'remove':
          if (path) this.actions.remove(path);
          break;
        case 'choose':
          if (path) this.actions.choose(path);
          break;
        default:
          break;
      }
    });
    view.onDidDispose(() => {
      this.view = undefined;
    });
    this.render();
  }

  render(): void {
    if (!this.view) return;
    this.view.webview.html = renderPanelHtml({
      repos: this.state.repos(),
      mode: 'extension',
      nonce: makeNonce(),
      cspSource: this.view.webview.cspSource,
      refreshing: this.state.refreshing(),
    });
  }

  dispose(): void {
    this.view = undefined;
  }
}
