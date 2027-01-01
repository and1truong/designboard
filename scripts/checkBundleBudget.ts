import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const DIST_DIR = 'dist';
const INDEX_HTML = join(DIST_DIR, 'index.html');
const INITIAL_JS_GZIP_BUDGET_BYTES = 300_000;

function gzipSize(path: string): number {
  return gzipSync(readFileSync(path)).length;
}

function assetPath(urlPath: string): string {
  return join(DIST_DIR, urlPath.replace(/^\//, ''));
}

if (!existsSync(INDEX_HTML)) throw new Error('dist/index.html is missing; run npm run build first');
const html = readFileSync(INDEX_HTML, 'utf8');
const initialScripts = [...html.matchAll(/<script\b[^>]*type="module"[^>]*src="([^"]+\.js)"[^>]*>/g)].map((match) => match[1]);
const preloadedScripts = [...html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+\.js)"[^>]*>/g)].map((match) => match[1]);
const initial = [...new Set([...initialScripts, ...preloadedScripts])];
if (!initial.length) throw new Error('No initial module script found in dist/index.html');

const rows = initial.map((urlPath) => {
  const path = assetPath(urlPath);
  return { chunk: urlPath.split('/').pop()!, role: 'initial', bytes: statSync(path).size, gzipBytes: gzipSize(path) };
});
for (const file of readdirSync(join(DIST_DIR, 'assets')).filter((file) => file.endsWith('.js')).sort()) {
  if (rows.some((row) => row.chunk === file)) continue;
  const path = join(DIST_DIR, 'assets', file);
  rows.push({ chunk: file, role: 'lazy', bytes: statSync(path).size, gzipBytes: gzipSize(path) });
}

const initialGzipBytes = rows.filter((row) => row.role === 'initial').reduce((total, row) => total + row.gzipBytes, 0);
console.log('Bundle chunks:');
for (const row of rows) console.log(`${row.role}\t${row.chunk}\t${row.bytes} bytes\t${row.gzipBytes} gzip bytes`);
console.log(`Initial JS gzip: ${initialGzipBytes} bytes (budget ${INITIAL_JS_GZIP_BUDGET_BYTES})`);

const failures: string[] = [];
if (initialGzipBytes > INITIAL_JS_GZIP_BUDGET_BYTES) failures.push(`initial JS gzip ${initialGzipBytes} exceeds budget ${INITIAL_JS_GZIP_BUDGET_BYTES}`);
if (!rows.some((row) => row.role === 'lazy' && row.chunk.startsWith('ExportService-'))) failures.push('ExportService is not split into a lazy chunk');
if (!rows.some((row) => row.role === 'lazy' && row.chunk.startsWith('AnimationExportService-'))) failures.push('AnimationExportService is not split into a lazy chunk');
if (failures.length) throw new Error(`Bundle budget failed: ${failures.join('; ')}`);
