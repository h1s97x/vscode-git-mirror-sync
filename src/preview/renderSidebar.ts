/**
 * Static HTML renderer that mimics the VS Code sidebar (activity bar + one TreeView) for docs/screenshots.
 * It consumes the same TreeRow model as the real TreeView (src/core/treeModel.ts) and uses the codicon
 * font + VS Code Light/Dark Modern colour values; the extension itself never imports this file.
 */
import type { IconColor, TreeRow } from '../core/treeModel';

export type PreviewThemeName = 'light' | 'dark';

interface Palette {
  bg: string;
  fg: string;
  desc: string;
  border: string;
  abBg: string;
  abBorder: string;
  abFg: string;
  abInactive: string;
  abActiveBorder: string;
  hover: string;
  badgeBg: string;
  badgeFg: string;
  iconFg: string;
  ok: string;
  info: string;
  warn: string;
  danger: string;
  muted: string;
}

/** Light Modern / Dark Modern values from VS Code's built-in themes (preview only). */
export const PREVIEW_PALETTES: Record<PreviewThemeName, Palette> = {
  light: {
    bg: '#F8F8F8',
    fg: '#3B3B3B',
    desc: '#6F6F6F',
    border: '#E5E5E5',
    abBg: '#F8F8F8',
    abBorder: '#E5E5E5',
    abFg: '#1F1F1F',
    abInactive: '#616161',
    abActiveBorder: '#005FB8',
    hover: '#F2F2F2',
    badgeBg: '#CCCCCC',
    badgeFg: '#3B3B3B',
    iconFg: '#424242',
    ok: '#587C0C',
    info: '#005FB8',
    warn: '#BF8803',
    danger: '#AD0707',
    muted: '#8A8A8A',
  },
  dark: {
    bg: '#181818',
    fg: '#CCCCCC',
    desc: '#9D9D9D',
    border: '#2B2B2B',
    abBg: '#181818',
    abBorder: '#2B2B2B',
    abFg: '#D7D7D7',
    abInactive: '#868686',
    abActiveBorder: '#0078D4',
    hover: '#2A2D2E',
    badgeBg: '#616161',
    badgeFg: '#F8F8F8',
    iconFg: '#C5C5C5',
    ok: '#81B88B',
    info: '#3794FF',
    warn: '#CCA700',
    danger: '#F88070',
    muted: '#7A7A7A',
  },
};

const WIDTH_ACTIVITY = 48;
const WIDTH_SIDEBAR = 300;

export interface SidebarPreviewOptions {
  rows: TreeRow[];
  theme: PreviewThemeName;
  /** codicon.css with the font already inlined as a data URI. */
  codiconCss: string;
  /** Raw <svg> of the custom activity bar icon (stroke="currentColor"). */
  activityIconSvg: string;
  badge?: number;
  expandedIds?: string[];
  hoveredId?: string;
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colorClass(color: IconColor | undefined): string {
  return color ? ` c-${color}` : '';
}

function inlineActions(row: TreeRow): string[] {
  if (row.kind !== 'repo') return [];
  return row.contextValue === 'repo-syncable' ? ['cloud-upload', 'git-compare'] : ['git-compare'];
}

const ACTION_TITLES: Record<string, string> = {
  'cloud-upload': '快进同步',
  'git-compare': '切换对比远端',
};

function renderRow(row: TreeRow, level: number, opts: SidebarPreviewOptions): string {
  const expanded = row.kind === 'repo' && (opts.expandedIds ?? []).includes(row.id);
  const hovered = opts.hoveredId === row.id;
  const parts: string[] = [];
  parts.push(`<div class="row ${level === 0 ? 'repo' : 'child'}${hovered ? ' hover' : ''}" data-id="${esc(row.id)}">`);
  if (row.kind === 'repo') {
    parts.push(
      `<span class="twisty codicon codicon-chevron-${expanded ? 'down' : 'right'}"></span>`,
    );
  } else {
    parts.push('<span class="twisty placeholder codicon codicon-chevron-right"></span>');
  }
  parts.push(`<span class="icon codicon codicon-${row.icon}${colorClass(row.iconColor)}"></span>`);
  parts.push(`<span class="label">${esc(row.label)}</span>`);
  if (row.description && !hovered) {
    parts.push(`<span class="description">${esc(row.description)}</span>`);
  }
  const actions = inlineActions(row);
  if (actions.length) {
    parts.push('<span class="actions">');
    for (const a of actions) {
      parts.push(`<span class="act codicon codicon-${a}" title="${ACTION_TITLES[a] ?? a}"></span>`);
    }
    parts.push('</span>');
  }
  parts.push('</div>');
  if (expanded) {
    for (const child of row.children ?? []) parts.push(renderRow(child, level + 1, opts));
  }
  return parts.join('');
}

function activityItem(icon: string, extra = ''): string {
  return `<div class="ab-item${extra}"><span class="codicon codicon-${icon}"></span></div>`;
}

function layoutCss(p: Palette): string {
  return `
:root {
  --bg: ${p.bg};
  --fg: ${p.fg};
  --desc: ${p.desc};
  --border: ${p.border};
  --ab-bg: ${p.abBg};
  --ab-border: ${p.abBorder};
  --ab-fg: ${p.abFg};
  --ab-inactive: ${p.abInactive};
  --ab-active-border: ${p.abActiveBorder};
  --hover: ${p.hover};
  --badge-bg: ${p.badgeBg};
  --badge-fg: ${p.badgeFg};
  --icon-fg: ${p.iconFg};
  --ok: ${p.ok};
  --info: ${p.info};
  --warn: ${p.warn};
  --danger: ${p.danger};
  --muted: ${p.muted};
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); }
body { width: ${WIDTH_ACTIVITY + WIDTH_SIDEBAR}px; overflow: hidden; }
.workbench {
  display: flex;
  width: ${WIDTH_ACTIVITY + WIDTH_SIDEBAR}px;
  background: var(--bg);
  color: var(--fg);
  font-family: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
}
.activitybar {
  width: ${WIDTH_ACTIVITY}px;
  flex: 0 0 ${WIDTH_ACTIVITY}px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: var(--ab-bg);
  border-right: 1px solid var(--ab-border);
  padding-bottom: 6px;
}
.ab-top, .ab-bottom { display: flex; flex-direction: column; }
.ab-item {
  position: relative;
  width: ${WIDTH_ACTIVITY}px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ab-inactive);
}
.ab-item .codicon { font-size: 24px; }
.ab-item svg { width: 24px; height: 24px; display: block; }
.ab-item.active { color: var(--ab-fg); }
.ab-item.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ab-active-border);
}
.sidebar {
  width: ${WIDTH_SIDEBAR}px;
  flex: 0 0 ${WIDTH_SIDEBAR}px;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}
.pane-header {
  height: 35px;
  flex: 0 0 35px;
  display: flex;
  align-items: center;
  padding: 0 8px 0 20px;
}
.pane-title {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--fg);
}
.badge {
  margin-left: 6px;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--badge-bg);
  color: var(--badge-fg);
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  text-align: center;
}
.pane-actions { margin-left: auto; display: flex; align-items: center; }
.pane-actions .action-btn {
  width: 20px;
  height: 20px;
  margin-left: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  color: var(--icon-fg);
}
.tree { padding-bottom: 6px; }
.row {
  position: relative;
  height: 22px;
  display: flex;
  align-items: center;
  padding-right: 8px;
  white-space: nowrap;
  line-height: 22px;
}
.row.repo { padding-left: 8px; }
.row.child { padding-left: 16px; }
.row.hover { background: var(--hover); }
.twisty {
  width: 16px;
  height: 22px;
  flex: 0 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  color: var(--icon-fg);
}
.twisty.placeholder { visibility: hidden; }
.icon {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  margin-right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  color: var(--icon-fg);
}
.icon.c-ok { color: var(--ok); }
.icon.c-info { color: var(--info); }
.icon.c-warn { color: var(--warn); }
.icon.c-danger { color: var(--danger); }
.icon.c-muted { color: var(--muted); }
.label {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--fg);
}
.description {
  flex: 0 3 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-left: auto;
  padding-left: 10px;
  color: var(--desc);
  font-size: 12px;
}
.actions { margin-left: auto; display: none; align-items: center; flex: 0 0 auto; }
.row.hover .actions { display: inline-flex; }
.actions .act {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  color: var(--icon-fg);
}
`.trim();
}

export function renderSidebarHtml(opts: SidebarPreviewOptions): string {
  const p = PREVIEW_PALETTES[opts.theme];
  const rowsHtml = opts.rows.map((row) => renderRow(row, 0, opts)).join('\n');
  const badge =
    opts.badge && opts.badge > 0 ? `<span class="badge">${opts.badge}</span>` : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Git Mirror Sync — 侧栏预览（${opts.theme}）</title>
<style>
${opts.codiconCss}
</style>
<style>
${layoutCss(p)}
</style>
</head>
<body>
<div class="workbench">
  <div class="activitybar">
    <div class="ab-top">
      ${activityItem('files')}
      ${activityItem('search')}
      ${activityItem('source-control')}
      ${activityItem('debug-alt')}
      ${activityItem('extensions')}
      <div class="ab-item active" title="镜像同步">${opts.activityIconSvg}</div>
    </div>
    <div class="ab-bottom">
      ${activityItem('account')}
      ${activityItem('settings-gear')}
    </div>
  </div>
  <div class="sidebar">
    <div class="pane-header">
      <span class="pane-title">仓库</span>
      ${badge}
      <div class="pane-actions">
        <span class="action-btn codicon codicon-refresh" title="刷新状态"></span>
        <span class="action-btn codicon codicon-add" title="添加仓库"></span>
      </div>
    </div>
    <div class="tree">
${rowsHtml}
    </div>
  </div>
</div>
</body>
</html>
`;
}
