// Renders the sidebar panel webview HTML with deterministic mock data (real MirrorService + scripted git).
// Output: preview-out/panel-light.html, preview-out/panel-dark.html
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildPreviewInspections } from '../src/preview/fixtures';
import { renderPanelHtml } from '../src/webview/renderPanel';

const outDir = path.resolve(process.cwd(), 'preview-out');
mkdirSync(outDir, { recursive: true });

const repos = await buildPreviewInspections();
// Fixed timestamp so repeated preview builds are byte-identical.
const generatedAt = new Date('2026-12-31T10:30:00+08:00').getTime();
const previewNote = '预览数据：由脚本化 git 输出驱动的模拟仓库（与扩展内渲染同一套 HTML），非真实远端状态';

for (const theme of ['light', 'dark'] as const) {
  const html = renderPanelHtml({
    repos,
    mode: 'preview',
    theme,
    previewNote,
    generatedAt,
  });
  const file = path.join(outDir, `panel-${theme}.html`);
  writeFileSync(file, html, 'utf8');
  console.log(`wrote ${file} (${html.length} chars)`);
}

for (const r of repos) {
  console.log(
    `  ${r.status.padEnd(20)} ${r.name.padEnd(26)} ${r.leftLabel} ⇄ ${r.rightLabel} | ${r.message}`,
  );
}
