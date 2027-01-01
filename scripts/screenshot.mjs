// Takes light/dark PNG screenshots of the generated sidebar preview HTML using headless Chrome.
// The preview is rendered inside a fixed-width (348px = 48px activity bar + 300px sidebar) iframe on a host
// page because desktop Chrome enforces a minimum window width; the extra host area is cropped off afterwards
// (scripts/crop_png.py).
// Usage: node scripts/screenshot.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'screenshots');
mkdirSync(outDir, { recursive: true });

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

const browser = findBrowser();
if (!browser) {
  console.error('未找到 Chrome / Edge，可通过环境变量 CHROME_PATH 指定浏览器路径');
  process.exit(1);
}

function findPython() {
  for (const cmd of ['python', 'python3', 'py']) {
    const r = spawnSync(cmd, ['-c', 'import PIL'], { stdio: 'ignore' });
    if (r.status === 0) return cmd;
  }
  return null;
}
const python = findPython();

const WIDTH = 348; // 48px activity bar + 300px sidebar
const DSF = 2;
const HOST_EXTRA = 160; // host page area to the right of the iframe (cropped away)
const themes = [
  { name: 'light', bg: '#f8f8f8' },
  { name: 'dark', bg: '#181818' },
];

function shoot(theme, height) {
  const html = path.join(root, 'preview-out', `sidebar-${theme.name}.html`);
  if (!existsSync(html)) throw new Error(`缺少 ${html}，请先运行 npm run preview:html`);
  const host = path.join(root, 'preview-out', `host-${theme.name}.html`);
  writeFileSync(
    host,
    `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:${theme.bg};}
iframe{display:block;border:0;width:${WIDTH}px;height:${height}px;}
</style></head><body><iframe src="sidebar-${theme.name}.html"></iframe></body></html>`,
    'utf8',
  );
  const out = path.join(outDir, `sidebar-${theme.name}.png`);
  const profile = mkdtempSync(path.join(os.tmpdir(), 'gms-chrome-'));
  try {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      `--force-device-scale-factor=${DSF}`,
      `--window-size=${WIDTH + HOST_EXTRA},${height}`,
      `--user-data-dir=${profile}`,
      '--virtual-time-budget=3000',
      `--screenshot=${out}`,
      pathToFileURL(host).href,
    ];
    const r = spawnSync(browser, args, { encoding: 'utf8', timeout: 60000 });
    if (r.error) throw r.error;
    if (!existsSync(out)) {
      throw new Error(`Chrome 未生成截图（exit ${r.status}）：${(r.stderr || '').slice(-400)}`);
    }
    return out;
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

for (const theme of themes) {
  // 20 tree rows * 22px + 35px header + 6px padding = 481px; start with some slack for retries.
  let height = 900;
  let out = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    out = shoot(theme, height);
    if (!python) break;
    const crop = spawnSync(
      python,
      [path.join(root, 'scripts', 'crop_png.py'), out, theme.bg, String(12 * DSF), String(WIDTH * DSF)],
      { encoding: 'utf8' },
    );
    if (crop.status !== 0) {
      console.error(`裁剪失败：${crop.stderr}`);
      break;
    }
    const line = (crop.stdout || '').trim();
    console.log(`[${theme.name}] ${line}`);
    if (!line.includes('clipped=True')) break;
    // Content is taller than the viewport: retry with a taller window.
    height = Math.round(height * 1.35);
  }
  const kb = (statSync(out).size / 1024).toFixed(1);
  console.log(`screenshot: ${out} (${kb} KB)`);
}

console.log(`browser: ${browser}`);
console.log(`crop: ${python ?? '未找到带 Pillow 的 Python（保留原始视口高度与宽度）'}`);
