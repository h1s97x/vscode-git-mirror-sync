// Renders the static sidebar preview (activity bar + native-looking TreeView) with deterministic mock data.
// Rows come from the same pure model the extension's TreeView uses (src/core/treeModel.ts).
// Output: preview-out/sidebar-light.html, preview-out/sidebar-dark.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRepoRows, fastForwardCount } from '../src/core/treeModel';
import { buildPreviewInspections } from '../src/preview/fixtures';
import { renderSidebarHtml, type PreviewThemeName } from '../src/preview/renderSidebar';

const root = process.cwd();
const outDir = path.resolve(root, 'preview-out');
mkdirSync(outDir, { recursive: true });

const codiconDir = path.resolve(root, 'node_modules', '@vscode', 'codicons', 'dist');
const ttfBase64 = readFileSync(path.join(codiconDir, 'codicon.ttf')).toString('base64');
const codiconCss = readFileSync(path.join(codiconDir, 'codicon.css'), 'utf8').replace(
  /url\(["']?\.\/codicon\.ttf[^"')]*["']?\)/g,
  `url("data:font/ttf;base64,${ttfBase64}")`,
);
const activityIconSvg = readFileSync(path.resolve(root, 'media', 'activity-icon.svg'), 'utf8')
  .replace(/<\?xml[^>]*\?>\s*/g, '')
  .trim();

const repos = await buildPreviewInspections();
const rows = buildRepoRows(repos);
const badge = fastForwardCount(repos);

// Show a few expanded repositories and one row under the mouse (inline actions visible).
const expandedIds = [
  'E:\\repos\\git-sync',
  'E:\\repos\\contrib-core',
  'E:\\repos\\gh-repo-visualize',
];
const hoveredId = 'E:\\repos\\mcd-annual-review';

for (const theme of ['light', 'dark'] as const satisfies readonly PreviewThemeName[]) {
  const html = renderSidebarHtml({
    rows,
    theme,
    codiconCss,
    activityIconSvg,
    badge,
    expandedIds,
    hoveredId,
  });
  const file = path.join(outDir, `sidebar-${theme}.html`);
  writeFileSync(file, html, 'utf8');
  console.log(`wrote ${file} (${html.length} chars)`);
}

for (const r of rows) {
  console.log(`  ${r.description?.padEnd(14) ?? ''} ${r.label.padEnd(24)} (${r.children?.length ?? 0} rows)`);
}
