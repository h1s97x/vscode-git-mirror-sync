import type { RepoInspection } from '../core/mirrorService';
import {
  diffChips,
  ffButtonLabel,
  shortSha,
  statusMeta,
  summarizeInspections,
  type Tone,
} from '../core/present';

export interface PanelModel {
  repos: RepoInspection[];
  mode: 'extension' | 'preview';
  /** Preview only: selects the emulated VS Code theme. */
  theme?: 'light' | 'dark';
  nonce?: string;
  cspSource?: string;
  refreshing?: boolean;
  previewNote?: string;
  generatedAt?: number;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SVG = (body: string, size = 14): string =>
  `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

const ICONS: Record<string, string> = {
  check: SVG(`<path ${STROKE} d="M2.5 8.6 6 12l7.5-8"/>`),
  up: SVG(`<path ${STROKE} d="M8 13V3.2"/><path ${STROKE} d="M4 7l4-3.8L12 7"/>`),
  warn: SVG(`<path ${STROKE} d="M8 2.3 1.9 13h12.2L8 2.3z"/><path ${STROKE} d="M8 6.3v3.4"/><circle cx="8" cy="11.6" r=".8" fill="currentColor"/>`),
  fork: SVG(`<circle cx="4" cy="3" r="1.6" ${STROKE}/><circle cx="4" cy="13" r="1.6" ${STROKE}/><circle cx="12" cy="3" r="1.6" ${STROKE}/><path ${STROKE} d="M4 4.6v6.8"/><path ${STROKE} d="M12 4.6v1.2a4 4 0 0 1-4 4H4"/>`),
  branch: SVG(`<circle cx="4.5" cy="3" r="1.5" ${STROKE}/><circle cx="4.5" cy="13" r="1.5" ${STROKE}/><circle cx="11.5" cy="5" r="1.5" ${STROKE}/><path ${STROKE} d="M4.5 4.5v7"/><path ${STROKE} d="M11.5 6.5c0 2.6-2.2 3.5-7 3.5"/>`),
  slash: SVG(`<circle cx="8" cy="8" r="5.8" ${STROKE}/><path ${STROKE} d="M3.9 3.9l8.2 8.2"/>`),
  x: SVG(`<circle cx="8" cy="8" r="5.8" ${STROKE}/><path ${STROKE} d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"/>`),
  question: SVG(`<circle cx="8" cy="8" r="5.8" ${STROKE}/><path ${STROKE} d="M6 6.3a2 2 0 1 1 3.4 1.3c-.7.6-1.4 1-1.4 2"/><circle cx="8" cy="11.7" r=".8" fill="currentColor"/>`),
  swap: SVG(`<path ${STROKE} d="M2.5 5.5h10"/><path ${STROKE} d="M10 3l2.5 2.5L10 8"/><path ${STROKE} d="M13.5 10.5h-10"/><path ${STROKE} d="M6 8l-2.5 2.5L6 13"/>`),
};

function statusIcon(ins: RepoInspection): string {
  switch (ins.status) {
    case 'in-sync':
      return ins.refDiff.hasDrift ? ICONS.warn : ICONS.check;
    case 'left-ahead':
    case 'right-ahead':
      return ICONS.up;
    case 'branch-missing':
      return ICONS.branch;
    case 'diverged':
      return ICONS.fork;
    case 'insufficient-remotes':
      return ICONS.slash;
    case 'error':
      return ICONS.x;
    case 'unknown':
    default:
      return ICONS.question;
  }
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const PREVIEW_THEME_CSS: Record<'light' | 'dark', string> = {
  dark: `
    --vscode-sideBar-background: #181818;
    --vscode-editor-background: #1f1f1f;
    --vscode-foreground: #cccccc;
    --vscode-descriptionForeground: #9d9d9d;
    --vscode-panel-border: rgba(128, 128, 128, 0.35);
    --vscode-button-background: #007acc;
    --vscode-button-foreground: #ffffff;
    --vscode-button-hoverBackground: #1a8ad4;
    --vscode-button-secondaryBackground: #3a3d41;
    --vscode-button-secondaryForeground: #cccccc;
    --vscode-button-secondaryHoverBackground: #45494e;
    --vscode-textCodeBlock-background: rgba(255, 255, 255, 0.075);
    --vscode-font-family: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, sans-serif;
    --vscode-editor-font-family: Consolas, "Cascadia Mono", "Courier New", monospace;
  `,
  light: `
    --vscode-sideBar-background: #f3f3f3;
    --vscode-editor-background: #ffffff;
    --vscode-foreground: #3b3b3b;
    --vscode-descriptionForeground: #6f6f6f;
    --vscode-panel-border: rgba(128, 128, 128, 0.28);
    --vscode-button-background: #007acc;
    --vscode-button-foreground: #ffffff;
    --vscode-button-hoverBackground: #0062a3;
    --vscode-button-secondaryBackground: #e5e5e5;
    --vscode-button-secondaryForeground: #3b3b3b;
    --vscode-button-secondaryHoverBackground: #d9d9d9;
    --vscode-textCodeBlock-background: rgba(0, 0, 0, 0.055);
    --vscode-font-family: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, sans-serif;
    --vscode-editor-font-family: Consolas, "Cascadia Mono", "Courier New", monospace;
  `,
};

function baseCss(): string {
  return `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  --ok: #3fb950;
  --info: #58a6ff;
  --warn: #d29922;
  --danger: #f85149;
  --muted: #8b949e;
  font-family: var(--vscode-font-family, "Segoe UI", "Microsoft YaHei UI", sans-serif);
  font-size: 12px;
  line-height: 1.45;
  color: var(--vscode-foreground, #cccccc);
  background: var(--vscode-sideBar-background, #181818);
  -webkit-font-smoothing: antialiased;
}
body.vscode-light {
  --ok: #1a7f37;
  --info: #0969da;
  --warn: #9a6700;
  --danger: #cf222e;
  --muted: #6e7781;
}
.panel { padding: 12px 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.brand-title { font-size: 14px; font-weight: 600; letter-spacing: 0.2px; }
.brand-sub { color: var(--vscode-descriptionForeground, #9d9d9d); font-size: 11px; margin-top: 1px; }
.top-actions { display: flex; gap: 6px; flex: none; }
.btn {
  font: inherit;
  border-radius: 4px;
  padding: 3px 10px;
  cursor: pointer;
  border: 1px solid transparent;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.btn.ghost {
  background: var(--vscode-button-secondaryBackground, #3a3d41);
  color: var(--vscode-button-secondaryForeground, #cccccc);
  border-color: var(--vscode-panel-border, rgba(128,128,128,0.35));
}
.btn.ghost:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
.btn.ghost[disabled] { opacity: 0.6; cursor: default; }
.btn.primary {
  background: var(--vscode-button-background, #007acc);
  color: var(--vscode-button-foreground, #ffffff);
  font-weight: 600;
  padding: 4px 11px;
}
.btn.primary:hover { background: var(--vscode-button-hoverBackground, #1a8ad4); }
.btn.link {
  background: transparent;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  padding: 3px 4px;
  font-size: 11px;
}
.btn.link:hover { color: var(--vscode-foreground, #cccccc); text-decoration: underline; }
.summary { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.sum-total {
  font-size: 11px;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  margin-right: 2px;
}
.sum-chip {
  --tone: var(--muted);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  padding: 1px 8px 1px 6px;
  border-radius: 999px;
  color: var(--tone);
  background: color-mix(in srgb, var(--tone) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--tone) 35%, transparent);
}
.sum-chip b { font-weight: 700; }
.sum-chip .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--tone); }
.tone-ok { --tone: var(--ok); }
.tone-info { --tone: var(--info); }
.tone-warn { --tone: var(--warn); }
.tone-danger { --tone: var(--danger); }
.tone-muted { --tone: var(--muted); }
.list { display: flex; flex-direction: column; gap: 8px; }
.card {
  --tone: var(--muted);
  border-radius: 6px;
  border: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.35));
  border-left: 3px solid var(--tone);
  background: color-mix(in srgb, var(--tone) 6%, var(--vscode-editor-background, #1e1e1e));
  padding: 8px 10px 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.card-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
.badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 11px;
  font-weight: 700;
  color: var(--tone);
  background: color-mix(in srgb, var(--tone) 17%, transparent);
  border-radius: 4px;
  padding: 1px 7px 1px 5px;
}
.ico { flex: none; }
.repo {
  font-weight: 600;
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
  font-size: 11px;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  background: var(--vscode-textCodeBlock-background, rgba(128,128,128,0.15));
  border-radius: 4px;
  padding: 0 6px;
  line-height: 18px;
}
.spacer { flex: 1 1 auto; }
.sides {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 18px minmax(0, 1fr);
  align-items: stretch;
  gap: 4px;
}
.side {
  min-width: 0;
  border-radius: 5px;
  padding: 5px 7px;
  background: var(--vscode-textCodeBlock-background, rgba(128,128,128,0.12));
  border: 1px solid transparent;
}
.side.leading { border-color: color-mix(in srgb, var(--tone) 45%, transparent); }
.side.behind { border-color: color-mix(in srgb, var(--info) 40%, transparent); }
.side.missing { border-style: dashed; border-color: var(--vscode-panel-border, rgba(128,128,128,0.35)); opacity: 0.85; }
.side-top { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
.plat { font-weight: 600; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sha {
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
  font-size: 11px;
  flex: none;
  color: var(--vscode-foreground, #cccccc);
}
.side-meta {
  font-size: 10.5px;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.swap { display: flex; align-items: center; justify-content: center; color: var(--vscode-descriptionForeground, #9d9d9d); }
.msg { font-size: 11.5px; color: var(--vscode-foreground, #cccccc); }
.msg.muted { color: var(--vscode-descriptionForeground, #9d9d9d); }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip {
  --tone: var(--muted);
  font-size: 10.5px;
  line-height: 17px;
  padding: 0 6px;
  border-radius: 4px;
  color: var(--tone);
  background: color-mix(in srgb, var(--tone) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--tone) 30%, transparent);
  font-family: var(--vscode-editor-font-family, Consolas, monospace);
}
.chip.tone-ok { --tone: var(--ok); }
.chip.tone-info { --tone: var(--info); }
.chip.tone-warn { --tone: var(--warn); }
.chip.tone-danger { --tone: var(--danger); }
.chip.tone-muted { --tone: var(--muted); }
.warnline { font-size: 11px; color: var(--warn); display: flex; gap: 4px; align-items: flex-start; }
.card-foot { display: flex; align-items: center; gap: 4px; }
.hint { font-size: 11px; color: var(--vscode-descriptionForeground, #9d9d9d); }
.empty {
  border: 1px dashed var(--vscode-panel-border, rgba(128,128,128,0.35));
  border-radius: 6px;
  padding: 22px 14px;
  text-align: center;
  color: var(--vscode-descriptionForeground, #9d9d9d);
}
.empty b { display: block; color: var(--vscode-foreground, #cccccc); margin-bottom: 4px; font-size: 12.5px; }
.foot {
  font-size: 10.5px;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  border-top: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.35));
  padding-top: 7px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
`;
}

function renderSide(
  ins: RepoInspection,
  key: 'left' | 'right',
): string {
  const state = key === 'left' ? ins.left : ins.right;
  const label = key === 'left' ? ins.leftLabel : ins.rightLabel;
  const sha = key === 'left' ? ins.leftSha : ins.rightSha;
  let role = '';
  if (ins.status === 'left-ahead') role = key === 'left' ? ' leading' : ' behind';
  else if (ins.status === 'right-ahead') role = key === 'right' ? ' leading' : ' behind';
  else if (ins.status === 'branch-missing') role = key === 'left' ? ' leading' : ' behind';
  else if (ins.status === 'diverged') role = ' leading';
  if (!state) role = ' missing';

  let meta: string;
  if (state) {
    meta = `${state.remoteName} · ${state.branchCount} 分支 · ${state.tagCount} tag`;
  } else if (ins.status === 'error' && ins.pair) {
    meta = '读取失败';
  } else {
    meta = '未配置或不可用';
  }

  return `
        <div class="side${role}">
          <div class="side-top"><span class="plat" title="${escapeHtml(state?.url ?? label)}">${escapeHtml(label)}</span><code class="sha">${escapeHtml(shortSha(sha))}</code></div>
          <div class="side-meta" title="${escapeHtml(meta)}">${escapeHtml(meta)}</div>
        </div>`;
}

function renderCard(ins: RepoInspection): string {
  const meta = statusMeta(ins);
  const tone: Tone = meta.tone;
  const chips = diffChips(ins.refDiff, ins.leftLabel, ins.rightLabel);
  const showChips = chips.length > 0 && ins.status !== 'insufficient-remotes' && ins.status !== 'error';

  let foot: string;
  if (ins.canFastForward && ins.ff) {
    foot = `<button class="btn primary" data-action="sync" data-path="${escapeHtml(ins.path)}">${escapeHtml(ffButtonLabel(ins))}</button>`;
  } else if (ins.status === 'diverged') {
    foot = `<span class="hint">分叉：需人工合并后再推送，不会强制推送</span>`;
  } else if (ins.status === 'unknown') {
    foot = `<span class="hint">无法判断领先关系，未提供同步动作</span>`;
  } else if (ins.status === 'error') {
    foot = `<span class="hint">请检查网络、凭据或 remote 地址后刷新</span>`;
  } else if (ins.status === 'insufficient-remotes') {
    foot = `<span class="hint">添加第二个 remote 并刷新后即可对比</span>`;
  } else {
    foot = `<span class="hint">${ins.status === 'in-sync' && !ins.refDiff.hasDrift ? '两侧已一致，无需同步' : 'tag / 分支差异仅作提示'}</span>`;
  }

  const sides =
    ins.pair && ins.status !== 'insufficient-remotes'
      ? `<div class="sides">${renderSide(ins, 'left')}<div class="swap">${ICONS.swap}</div>${renderSide(ins, 'right')}</div>`
      : '';

  const warnings = ins.warnings.length
    ? ins.warnings
        .map((w) => `<div class="warnline">${ICONS.warn}<span>${escapeHtml(w)}</span></div>`)
        .join('')
    : '';

  return `
      <article class="card tone-${tone}" data-status="${escapeHtml(ins.status)}">
        <div class="card-head">
          <span class="badge">${statusIcon(ins)}<span>${escapeHtml(meta.label)}</span></span>
          <span class="repo" title="${escapeHtml(ins.path)}">${escapeHtml(ins.name)}</span>
          <span class="spacer"></span>
          ${ins.branch ? `<span class="pill" title="对比的分支">${ICONS.branch}<span>${escapeHtml(ins.branch)}</span></span>` : ''}
        </div>
        ${sides}
        <div class="msg">${escapeHtml(ins.message)}</div>
        ${showChips ? `<div class="chips">${chips.map((c) => `<span class="chip tone-${c.tone}">${escapeHtml(c.text)}</span>`).join('')}</div>` : ''}
        ${warnings}
        <div class="card-foot">
          ${foot}
          <span class="spacer"></span>
          ${ins.pair ? `<button class="btn link" data-action="choose" data-path="${escapeHtml(ins.path)}" title="选择任意两个远端做对比">切换远端</button>` : ''}
          <button class="btn link" data-action="remove" data-path="${escapeHtml(ins.path)}" title="仅从列表中移除，不删除文件">移除</button>
        </div>
      </article>`;
}

function renderEmpty(): string {
  return `
      <div class="empty">
        <b>还没有添加仓库</b>
        在侧栏标题栏点击「＋ 添加」，或在设置中编辑 <code>gitMirrorSync.repositories</code>。
        每个仓库至少需要两个 remote，插件按 URL host 自动识别平台。
      </div>`;
}

/** Renders the complete webview HTML for the sidebar mirror panel. */
export function renderPanelHtml(model: PanelModel): string {
  const { repos, mode } = model;
  const summary = summarizeInspections(repos);
  const isPreview = mode === 'preview';
  const themeClass = isPreview ? ` class="vscode-${model.theme ?? 'dark'}"` : '';

  const csp = isPreview
    ? "default-src 'none'; style-src 'unsafe-inline';"
    : `default-src 'none'; style-src ${model.cspSource ?? ''} 'unsafe-inline'; script-src 'nonce-${model.nonce ?? ''}';`;

  const previewTheme = isPreview
    ? `<style>:root {${PREVIEW_THEME_CSS[model.theme ?? 'dark']}}</style>`
    : '';

  const summaryChips = summary.categories
    .map(
      (c) =>
        `<span class="sum-chip tone-${c.tone}"><i class="dot"></i>${escapeHtml(c.label)} <b>${c.count}</b></span>`,
    )
    .join('');

  const list = repos.length ? repos.map(renderCard).join('') : renderEmpty();

  const latest = repos.reduce((max, r) => Math.max(max, r.checkedAt), 0);
  const checkedAt = model.generatedAt ?? (latest || Date.now());
  const footLines: string[] = [];
  if (isPreview && model.previewNote) footLines.push(`<span>${escapeHtml(model.previewNote)}</span>`);
  footLines.push(
    `<span>共 ${summary.total} 个仓库 · 检查于 ${formatTime(checkedAt)} · 数据来自 git ls-remote 与本地提交图</span>`,
  );

  const script = isPreview
    ? ''
    : `
  <script nonce="${model.nonce ?? ''}">
    const vscode = acquireVsCodeApi();
    document.addEventListener('click', function (event) {
      const el = event.target instanceof Element ? event.target.closest('[data-action]') : null;
      if (!el) return;
      vscode.postMessage({ type: el.getAttribute('data-action'), path: el.getAttribute('data-path') || '' });
    });
  </script>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>仓库镜像同步面板</title>
  ${previewTheme}
  <style>${baseCss()}</style>
</head>
<body${themeClass}>
  <div class="panel">
    <header class="top">
      <div class="brand">
        <div class="brand-title">仓库镜像同步</div>
        <div class="brand-sub">多平台 remote 一致性面板</div>
      </div>
      <div class="top-actions">
        <button class="btn ghost" data-action="refresh"${model.refreshing ? ' disabled' : ''}>${model.refreshing ? '检查中…' : '刷新'}</button>
        <button class="btn ghost" data-action="add">＋ 添加</button>
      </div>
    </header>
    <div class="summary">
      <span class="sum-total">共 ${summary.total} 个仓库</span>
      ${summaryChips}
    </div>
    <main class="list">${list}
    </main>
    <footer class="foot">
      ${footLines.join('\n      ')}
    </footer>
  </div>${script}
</body>
</html>
`;
}
