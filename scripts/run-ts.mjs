// Bundles a TypeScript script (with its relative imports) to .cache/run-ts and runs it with Node.
// Usage: node scripts/run-ts.mjs scripts/build-preview.ts [args...]
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const entry = process.argv[2];
if (!entry) {
  console.error('usage: node scripts/run-ts.mjs <script.ts> [args...]');
  process.exit(1);
}

const outDir = path.join(root, '.cache', 'run-ts');
mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, `${path.basename(entry).replace(/\.(ts|mts|js|mjs)$/, '')}.mjs`);

await build({
  entryPoints: [path.resolve(root, entry)],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  sourcemap: 'inline',
  logLevel: 'warning',
});

await import(pathToFileURL(outfile).href);
