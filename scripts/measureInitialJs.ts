import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright';

interface TimingSample {
  domContentLoadedMs: number;
  loadEventMs: number;
  studioReadyMs: number;
  initialParseExecuteApproxMs: number;
  initialScriptEncodedBytes: number;
  initialScriptDecodedBytes: number;
  initialScriptTransferBytes: number;
  initialScriptResponseEndMs: number;
  documentId: string;
  elementCount: number;
}

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length; index += 1) {
  const [key, value] = process.argv[index].split('=');
  args.set(key.replace(/^--/, ''), value ?? 'true');
}
const distDir = resolve(args.get('dist') ?? 'dist');
const runs = Number(args.get('runs') ?? 5);
const outPath = args.get('out');
const fixturePath = resolve('tests/fixtures/benchmark-1080.design.json');
const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarize(samples: TimingSample[]) {
  const keys: Array<keyof TimingSample> = [
    'domContentLoadedMs', 'loadEventMs', 'studioReadyMs', 'initialParseExecuteApproxMs',
    'initialScriptEncodedBytes', 'initialScriptDecodedBytes', 'initialScriptTransferBytes', 'initialScriptResponseEndMs',
  ];
  return Object.fromEntries(keys.map((key) => [key, {
    median: Number(median(samples.map((sample) => sample[key])).toFixed(2)),
    min: Number(Math.min(...samples.map((sample) => sample[key])).toFixed(2)),
    max: Number(Math.max(...samples.map((sample) => sample[key])).toFixed(2)),
  }]));
}

async function startStaticServer(root: string): Promise<{ server: Server; port: number }> {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname.startsWith('/api/')) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{"ok":false,"error":"not found"}');
      return;
    }
    const requested = pathname === '/' ? '/index.html' : pathname;
    const filePath = join(root, normalize(requested));
    if (!filePath.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const info = await stat(filePath);
      if (!info.isFile()) throw new Error('not found');
      response.writeHead(200, { 'content-type': mimeTypes[extname(filePath)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      response.end(await readFile(filePath));
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  return { server, port: (server.address() as { port: number }).port };
}

async function seedFixture(url: string, page: import('playwright').Page, fixture: unknown): Promise<void> {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.upper-canvas');
  await page.evaluate(async (documentToStore) => {
    await new Promise<void>((resolveStore, rejectStore) => {
      const open = indexedDB.open('wriven-studio');
      open.onerror = () => rejectStore(open.error);
      open.onsuccess = () => {
        const database = open.result;
        const transaction = database.transaction('designs', 'readwrite');
        transaction.objectStore('designs').put({ ...documentToStore as object, locallySavedAt: new Date().toISOString() });
        transaction.oncomplete = () => {
          database.close();
          resolveStore();
        };
        transaction.onerror = () => rejectStore(transaction.error);
      };
    });
  }, fixture);
}

async function measurePage(url: string, page: import('playwright').Page, initialScriptNames: string[]): Promise<TimingSample> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.upper-canvas');
  await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
  return page.evaluate((scriptNames) => {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    const scripts = performance.getEntriesByType('resource')
      .filter((entry) => entry.initiatorType === 'script' || (entry as PerformanceResourceTiming).name.endsWith('.js')) as PerformanceResourceTiming[];
    const initialScripts = scripts.filter((entry) => scriptNames.some((name) => entry.name.includes(`/assets/${name}`)));
    const responseEnd = Math.max(0, ...initialScripts.map((entry) => entry.responseEnd));
    const documentState = (window as any).wrivenStudio.getDocument();
    return {
      domContentLoadedMs: navigation.domContentLoadedEventEnd,
      loadEventMs: navigation.loadEventEnd,
      studioReadyMs: performance.now(),
      initialParseExecuteApproxMs: Math.max(0, navigation.domContentLoadedEventEnd - responseEnd),
      initialScriptEncodedBytes: initialScripts.reduce((total, entry) => total + entry.encodedBodySize, 0),
      initialScriptDecodedBytes: initialScripts.reduce((total, entry) => total + entry.decodedBodySize, 0),
      initialScriptTransferBytes: initialScripts.reduce((total, entry) => total + entry.transferSize, 0),
      initialScriptResponseEndMs: responseEnd,
      documentId: documentState.id,
      elementCount: documentState.elements.length,
    };
  }, initialScriptNames);
}

async function main() {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const initialScriptNames = [...html.matchAll(/<script\b[^>]*type="module"[^>]*src="\/assets\/([^"]+\.js)"[^>]*>/g)].map((match) => match[1]);
  if (!initialScriptNames.length) throw new Error(`No initial scripts found in ${distDir}/index.html`);
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  const { server, port } = await startStaticServer(distDir);
  const browser = await chromium.launch({ headless: true });
  const url = `http://127.0.0.1:${port}`;
  const samples: TimingSample[] = [];
  try {
    for (let run = 0; run < runs; run += 1) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const seedPage = await context.newPage();
      await seedFixture(url, seedPage, fixture);
      await seedPage.close();
      const page = await context.newPage();
      samples.push(await measurePage(url, page, initialScriptNames));
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
  for (const sample of samples) {
    if (sample.documentId !== fixture.id) throw new Error(`Benchmark fixture did not hydrate: got ${sample.documentId}`);
  }
  const result = {
    fixture: { path: 'tests/fixtures/benchmark-1080.design.json', id: fixture.id },
    distDir,
    runs,
    initialScriptNames,
    summary: summarize(samples),
    samples,
  };
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (outPath) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(outPath, json);
  }
  console.log(json);
}

void main();
