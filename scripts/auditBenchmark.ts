import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { cpus, totalmem, tmpdir, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { chromium, type Page } from 'playwright';
import { EditorCore } from '../src/editor/core/EditorCore';
import { createEmptyDocument, type DesignDocument } from '../src/editor/models/document';
import { renderDocumentImage } from '../src/editor/services/HeadlessDesignService';
import { startCloudServer } from '../src/server/cloudServer';

const OUT_DIR = resolve('audit/a3');
const FIXTURE_PATH = resolve('tests/fixtures/benchmark-1080.design.json');
const RUNS = Number(process.env.WRIVEN_BENCH_RUNS ?? 5);
const INTERACTION_MS = Number(process.env.WRIVEN_BENCH_INTERACTION_MS ?? 10000);
const DEVICE_SCALE_FACTOR = Number(process.env.WRIVEN_BENCH_DPR ?? 1);
const HEADLESS = process.env.WRIVEN_BENCH_HEADLESS !== 'false';
const PARITY_CHANGED_RATIO_THRESHOLD = 0.005;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (!sorted.length) return 0;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarize(values: number[]) {
  return { median: median(values), min: Math.min(...values), max: Math.max(...values), runs: values.map((value) => Number(value.toFixed(1))) };
}

function browserProcessMemory(): Record<string, unknown> | null {
  if (platform() !== 'linux') return null;
  try {
    const rows = execSync('ps -eo pid=,ppid=,rss=,args=', { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((line) => {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
        return match ? { pid: Number(match[1]), ppid: Number(match[2]), rssKb: Number(match[3]), command: match[4] } : null;
      })
      .filter((row): row is { pid: number; ppid: number; rssKb: number; command: string } => Boolean(row));
    const root = rows.find((row) => row.command.includes('--user-data-dir=/tmp/playwright_chromiumdev_profile') && !row.command.includes('--type='));
    if (!root) return null;
    const childrenByParent = new Map<number, typeof rows>();
    for (const row of rows) {
      const children = childrenByParent.get(row.ppid) ?? [];
      children.push(row);
      childrenByParent.set(row.ppid, children);
    }
    const processes = [root];
    for (let index = 0; index < processes.length; index += 1) {
      processes.push(...(childrenByParent.get(processes[index].pid) ?? []));
    }
    const byType: Record<string, { count: number; rssMb: number }> = {};
    for (const row of processes) {
      const type = row.command.match(/--type=([^\s]+)/)?.[1] ?? 'browser';
      const entry = byType[type] ?? { count: 0, rssMb: 0 };
      entry.count += 1;
      entry.rssMb += row.rssKb / 1024;
      byType[type] = entry;
    }
    for (const entry of Object.values(byType)) entry.rssMb = Number(entry.rssMb.toFixed(1));
    return {
      totalRssMb: Number((processes.reduce((sum, row) => sum + row.rssKb, 0) / 1024).toFixed(1)),
      processCount: processes.length,
      byType,
      method: 'Linux /proc ps RSS of the Playwright Chromium process tree',
    };
  } catch {
    return null;
  }
}

function svgAsset(index: number): string {
  const hue = (index * 37) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120"><rect width="160" height="120" fill="hsl(${hue} 70% 88%)"/><circle cx="48" cy="52" r="34" fill="hsl(${hue} 76% 52%)"/><rect x="84" y="26" width="56" height="68" rx="10" fill="hsl(${(hue + 60) % 360} 72% 42%)"/><path d="M0 104 L160 76 L160 120 L0 120 Z" fill="hsl(${(hue + 120) % 360} 65% 68%)"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

export function createBenchmarkDocument(): DesignDocument {
  const core = new EditorCore(createEmptyDocument(1080, 1080, 'A3 benchmark fixture'));
  const commands: Array<{ type: string; payload: Record<string, unknown> }> = [];
  for (let index = 0; index < 20; index += 1) {
    commands.push({
      type: 'asset.import',
      payload: {
        asset: {
          id: `bench_asset_${index}`,
          name: `benchmark-${index}.svg`,
          mimeType: 'image/svg+xml',
          dataUrl: svgAsset(index),
          width: 160,
          height: 120,
        },
      },
    });
  }
  for (let index = 0; index < 99; index += 1) {
    const col = index % 10;
    const row = Math.floor(index / 10);
    const type = index % 3 === 0 ? 'ellipse' : index % 3 === 1 ? 'rectangle' : 'line';
    commands.push({
      type: 'element.create',
      payload: {
        id: `bench_shape_${index}`,
        type,
        x: 24 + col * 104,
        y: 24 + row * 96,
        width: type === 'line' ? 74 : 62,
        height: type === 'line' ? 5 : 44,
        fill: index % 2 ? '#6366F1' : '#F59E0B',
        stroke: '#111827',
        strokeWidth: type === 'line' ? 5 : 0,
        radius: 8,
        opacity: 0.82,
        rotation: (index % 7) * 2,
        role: 'decoration',
        name: `Benchmark shape ${index}`,
      },
    });
  }
  const vietnamese = 'Thiết kế tiếng Việt: nhanh, rõ, ấm áp';
  for (let index = 0; index < 80; index += 1) {
    const col = index % 10;
    const row = Math.floor(index / 10);
    commands.push({
      type: 'element.create',
      payload: {
        id: `bench_text_${index}`,
        type: 'text',
        content: `${vietnamese} ${index + 1}`,
        x: 18 + col * 105,
        y: 52 + row * 112,
        width: 96,
        height: 44,
        fontSize: 13 + (index % 3),
        fontWeight: index % 2 ? 600 : 400,
        lineHeight: 1.15,
        color: index % 2 ? '#111827' : '#4F46E5',
        align: index % 3 === 0 ? 'center' : 'left',
        role: index === 0 ? 'headline' : 'body',
        name: `Benchmark text ${index}`,
      },
    });
  }
  for (let index = 0; index < 20; index += 1) {
    const col = index % 5;
    const row = Math.floor(index / 5);
    commands.push({
      type: 'element.create',
      payload: {
        id: `bench_image_${index}`,
        type: 'image',
        assetId: `bench_asset_${index}`,
        x: 90 + col * 185,
        y: 690 + row * 88,
        width: 120,
        height: 76,
        cropX: 12,
        cropY: 8,
        cropWidth: 132,
        cropHeight: 92,
        rotation: index % 2 ? 3 : -2,
        role: 'image',
        name: `Benchmark image ${index}`,
      },
    });
  }
  commands.push({
    type: 'element.create',
    payload: { id: 'benchmark_drag_target', type: 'rectangle', x: 500, y: 500, width: 100, height: 80, fill: '#EF4444', stroke: '#111827', strokeWidth: 0, radius: 14, opacity: 0.82, role: 'decoration', name: 'Benchmark drag target' },
  });
  const result = core.transaction('Create A3 benchmark fixture', commands);
  if (!result.ok) throw new Error(`Unable to create fixture: ${result.error}`);
  const document = core.getDocument();
  document.id = 'benchmark_1080';
  document.createdAt = '2026-01-01T00:00:00.000Z';
  document.updatedAt = '2026-01-01T00:00:00.000Z';
  return document;
}

async function writeFixture(document: DesignDocument): Promise<void> {
  await mkdir(join(FIXTURE_PATH, '..'), { recursive: true });
  await writeFile(FIXTURE_PATH, JSON.stringify(document, null, 2), 'utf8');
}

async function waitForStudio(page: Page): Promise<void> {
  await page.waitForSelector('.upper-canvas');
  await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
}

async function sceneToClient(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.upper-canvas') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const zoomText = document.querySelector('.zoom-value')?.textContent ?? '100%';
    const zoom = Number.parseFloat(zoomText) / 100;
    const doc = (window as any).wrivenStudio.getDocument();
    const panX = (rect.width - doc.width * zoom) / 2;
    const panY = (rect.height - doc.height * zoom) / 2;
    return { x: rect.left + panX + x * zoom, y: rect.top + panY + y * zoom };
  }, { x, y });
}

async function measureFrames(page: Page, durationMs: number, action: () => Promise<void>) {
  const measurement = page.evaluate(`(async () => {
    const duration = ${durationMs};
    const samples = [];
    const started = performance.now();
    let previous = started;
    return await new Promise((resolveFrames) => {
      const tick = (now) => {
        samples.push(now - previous);
        previous = now;
        if (now - started >= duration) {
          const sorted = [...samples].sort((a, b) => a - b);
          resolveFrames({
            frames: samples.length,
            fps: samples.length / ((now - started) / 1000),
            meanFrameMs: samples.reduce((sum, sample) => sum + sample, 0) / samples.length,
            p95FrameMs: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
          });
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
  })()`);
  await action();
  return measurement;
}

async function comparePngsInBrowser(page: Page, browserDataUrl: string, headlessBuffer: Buffer) {
  const headlessDataUrl = `data:image/png;base64,${headlessBuffer.toString('base64')}`;
  await page.evaluate(({ browserDataUrl, headlessDataUrl }) => {
    (window as any).__compareBrowserDataUrl = browserDataUrl;
    (window as any).__compareHeadlessDataUrl = headlessDataUrl;
  }, { browserDataUrl, headlessDataUrl });
  return page.evaluate(`(async () => {
    const browserDataUrl = window.__compareBrowserDataUrl;
    const headlessDataUrl = window.__compareHeadlessDataUrl;
    const decode = async (dataUrl) => {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Missing comparison canvas context');
      context.drawImage(image, 0, 0);
      return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
    };
    const [browserImage, headlessImage] = await Promise.all([decode(browserDataUrl), decode(headlessDataUrl)]);
    if (browserImage.width !== headlessImage.width || browserImage.height !== headlessImage.height) {
      return { sameSize: false, browserWidth: browserImage.width, headlessWidth: headlessImage.width };
    }
    const width = browserImage.width;
    const height = browserImage.height;
    const diffCanvas = document.createElement('canvas');
    diffCanvas.width = width;
    diffCanvas.height = height;
    const context = diffCanvas.getContext('2d');
    if (!context) throw new Error('Missing diff canvas context');
    const diff = context.createImageData(width, height);
    let changed = 0;
    let sumDelta = 0;
    let maxDelta = 0;
    for (let index = 0; index < browserImage.data.length; index += 4) {
      const delta = Math.max(
        Math.abs(browserImage.data[index] - headlessImage.data[index]),
        Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
        Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
      );
      sumDelta += delta;
      maxDelta = Math.max(maxDelta, delta);
      if (delta > 8) changed += 1;
      diff.data[index] = delta;
      diff.data[index + 1] = Math.min(255, delta * 3);
      diff.data[index + 2] = Math.min(255, delta * 6);
      diff.data[index + 3] = 255;
    }
    context.putImageData(diff, 0, 0);
    return {
      sameSize: true,
      width,
      height,
      changedPixels: changed,
      totalPixels: width * height,
      changedRatio: changed / (width * height),
      meanDelta: sumDelta / (width * height),
      maxDelta,
      diffDataUrl: diffCanvas.toDataURL('image/png'),
    };
  })()`);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const fixture = createBenchmarkDocument();
  await writeFixture(fixture);
  const dataDirectory = await mkdtemp(join(tmpdir(), 'wriven-a3-bench-'));
  const server = await startCloudServer({ staticDir: resolve('dist'), dataDir: dataDirectory, disableRateLimit: true });
  const browser = await chromium.launch({ headless: HEADLESS });
  const shaBase = execSync('git rev-parse --short HEAD').toString().trim();
  const dirty = execSync('git status --porcelain').toString().trim().length > 0;
  const sha = dirty ? `${shaBase}-dirty` : shaBase;
  const url = `http://127.0.0.1:${server.port}`;
  const results: Record<string, unknown> = {
    fixture: { width: 1080, height: 1080, shapes: 100, textBlocks: 80, images: 20, path: 'tests/fixtures/benchmark-1080.design.json' },
    environment: {
      sha,
      platform: `${platform()} ${release()}`,
      cpu: cpus()[0]?.model,
      cores: cpus().length,
      memoryGb: Math.round(totalmem() / 1024 / 1024 / 1024),
      browserVersion: browser.version(),
      node: process.version,
      command: 'npm run build && npx tsx scripts/auditBenchmark.ts',
      note: 'Chromium headless trên VM; không phải laptop GPU thật. Input-to-frame chỉ là approximation trong browser automation.',
    },
    benchmarkConfig: {
      runs: RUNS,
      interactionMs: INTERACTION_MS,
      interactionEnvVar: 'WRIVEN_BENCH_INTERACTION_MS',
      runsEnvVar: 'WRIVEN_BENCH_RUNS',
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      dprEnvVar: 'WRIVEN_BENCH_DPR',
      headless: HEADLESS,
      headlessEnvVar: 'WRIVEN_BENCH_HEADLESS=false for a headed/manual GPU run',
    },
  };

  try {
    const openRuns: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DEVICE_SCALE_FACTOR });
      const page = await context.newPage();
      const started = Date.now();
      await page.goto(url, { waitUntil: 'load' });
      await waitForStudio(page);
      openRuns.push(Date.now() - started);
      await context.close();
    }
    results.openEditorMs = summarize(openRuns);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DEVICE_SCALE_FACTOR });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle' });
    await waitForStudio(page);
    results.environment = {
      ...results.environment as object,
      devicePixelRatio: await page.evaluate(() => window.devicePixelRatio),
      hardwareConcurrency: await page.evaluate(() => navigator.hardwareConcurrency),
      gpuRenderer: await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl');
        const extension = gl?.getExtension('WEBGL_debug_renderer_info');
        return extension && gl ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : 'unavailable';
      }),
    };

    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const readPageMetrics = async () => {
      const response = await cdp.send('Performance.getMetrics') as { metrics: Array<{ name: string; value: number }> };
      return Object.fromEntries(response.metrics
        .filter((metric) => ['JSHeapUsedSize', 'JSHeapTotalSize', 'Nodes', 'Documents', 'JSEventListeners', 'LayoutCount', 'RecalcStyleCount', 'ScriptDuration', 'TaskDuration', 'ProcessTime'].includes(metric.name))
        .map((metric) => [metric.name, metric.value]));
    };
    const memoryBefore = await page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? null);
    const memoryBeforeDetailed = {
      performanceMemory: await page.evaluate(() => (performance as any).memory ? {
        usedJSHeapSize: (performance as any).memory.usedJSHeapSize,
        totalJSHeapSize: (performance as any).memory.totalJSHeapSize,
        jsHeapSizeLimit: (performance as any).memory.jsHeapSizeLimit,
      } : null),
      cdpMetrics: await readPageMetrics(),
      browserProcess: browserProcessMemory(),
    };
    const loadRuns: number[] = [];
    const rendererSyncRuns: number[] = [];
    let lastLoadStats: unknown;
    for (let run = 0; run < RUNS; run += 1) {
      const beforeSyncs = await page.evaluate(() => (window as any).wrivenStudio.performance()?.documentSyncs ?? 0);
      const started = await page.evaluate(() => performance.now());
      await page.evaluate((document) => {
        const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document } });
        if (!result.ok) throw new Error(result.error);
      }, fixture);
      await page.waitForFunction((count) => (window as any).wrivenStudio.performance()?.documentSyncs > count, beforeSyncs);
      loadRuns.push(await page.evaluate((start) => performance.now() - start, started));
      const stats = await page.evaluate(() => (window as any).wrivenStudio.performance());
      rendererSyncRuns.push(stats.lastDocumentSyncMs);
      lastLoadStats = stats;
    }
    await page.waitForTimeout(1300);
    const memoryAfter = await page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? null);
    const memoryAfterFixtureDetailed = {
      performanceMemory: await page.evaluate(() => (performance as any).memory ? {
        usedJSHeapSize: (performance as any).memory.usedJSHeapSize,
        totalJSHeapSize: (performance as any).memory.totalJSHeapSize,
        jsHeapSizeLimit: (performance as any).memory.jsHeapSizeLimit,
      } : null),
      cdpMetrics: await readPageMetrics(),
      browserProcess: browserProcessMemory(),
    };
    results.fixtureLoadMs = summarize(loadRuns);
    results.rendererFixtureSyncMs = summarize(rendererSyncRuns);
    results.lastRendererStats = lastLoadStats;
    results.jsHeapDeltaMb = memoryBefore !== null && memoryAfter !== null ? Number(((memoryAfter - memoryBefore) / 1024 / 1024).toFixed(1)) : null;
    results.memory = {
      beforeFixture: memoryBeforeDetailed,
      afterFixture: memoryAfterFixtureDetailed,
      note: 'JS heap metrics are per page; browserProcess is Linux RSS for the whole headless Chromium process tree on this VM.',
    };

    const exportRuns: number[] = [];
    let browserPng = '';
    for (let run = 0; run < RUNS; run += 1) {
      const exported = await page.evaluate(async () => {
        const started = performance.now();
        const dataUrl = await (window as any).wrivenStudio.exportPng(1);
        return { ms: performance.now() - started, dataUrl };
      });
      exportRuns.push(exported.ms);
      browserPng = exported.dataUrl;
    }
    const export2x = await page.evaluate(async () => {
      const started = performance.now();
      await (window as any).wrivenStudio.exportPng(2);
      return performance.now() - started;
    });
    results.exportPng1080Ms = summarize(exportRuns);
    results.exportPng2160Ms = Number(export2x.toFixed(1));
    await writeFile(join(OUT_DIR, 'browser-fabric.png'), Buffer.from(browserPng.split(',')[1], 'base64'));

    const headlessPng = await renderDocumentImage(fixture, 'png', 1, join(OUT_DIR, 'headless-fabric.png'));
    const comparison = await comparePngsInBrowser(page, browserPng, headlessPng);
    results.browserVsHeadless = {
      ...comparison,
      diffDataUrl: undefined,
      threshold: 'changed pixels with max RGB delta > 8 must be <= 0.5%',
      thresholdChangedRatio: PARITY_CHANGED_RATIO_THRESHOLD,
      withinThreshold: comparison.sameSize && comparison.changedRatio <= PARITY_CHANGED_RATIO_THRESHOLD,
    };
    if ('diffDataUrl' in comparison && typeof comparison.diffDataUrl === 'string') {
      await writeFile(join(OUT_DIR, 'browser-vs-headless-diff.png'), Buffer.from(comparison.diffDataUrl.split(',')[1], 'base64'));
    }

    const undoResult = await page.evaluate(async () => {
      const api = (window as any).wrivenStudio;
      const createStarted = performance.now();
      for (let index = 0; index < 50; index += 1) {
        api.execute({ type: 'element.create', payload: { id: `undo_bench_${index}`, type: 'rectangle', x: 20 + index, y: 20 + index, width: 8, height: 8, fill: '#111827' } });
      }
      const createMs = performance.now() - createStarted;
      const undoFrameStarted = performance.now();
      for (let index = 0; index < 50; index += 1) {
        api.undo();
        await new Promise((resolveFrame) => requestAnimationFrame(resolveFrame));
      }
      const undoFrameMs = performance.now() - undoFrameStarted;
      return { createMs, undoFrameMs, remainingUndo: api.undo() };
    });
    results.undo50 = {
      createMs: Number(undoResult.createMs.toFixed(1)),
      frameAwareUndoMs: Number(undoResult.undoFrameMs.toFixed(1)),
      averageUndoFrameMs: Number((undoResult.undoFrameMs / 50).toFixed(1)),
    };

    const selectedPoint = await sceneToClient(page, 550, 540);
    await page.mouse.click(selectedPoint.x, selectedPoint.y);
    await page.waitForFunction(() => document.querySelector('.properties-title span')?.textContent === 'rectangle');
    const selectedMoveUndoResult = await page.evaluate(async () => {
      const api = (window as any).wrivenStudio;
      for (let index = 0; index < 30; index += 1) {
        api.execute({ type: 'element.update', payload: { id: 'benchmark_drag_target', x: 500 + index * 2, y: 500 + index } });
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      const started = performance.now();
      for (let index = 0; index < 30; index += 1) {
        api.undo();
        await new Promise((resolveFrame) => requestAnimationFrame(resolveFrame));
      }
      return performance.now() - started;
    });
    results.undoSelectedMove30 = {
      frameAwareUndoMs: Number(selectedMoveUndoResult.toFixed(1)),
      averageUndoFrameMs: Number((selectedMoveUndoResult / 30).toFixed(1)),
      method: 'benchmark_drag_target remains selected while 30 selected move commands are undone',
    };

    const autosaveRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = Date.now();
      await page.evaluate((run) => {
        (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'benchmark_drag_target', x: 500 + run } });
      }, run);
      await page.waitForFunction(() => document.querySelector('.save-state')?.textContent === 'Đã lưu');
      autosaveRuns.push(Date.now() - started);
    }
    results.autosaveMs = summarize(autosaveRuns);

    await page.evaluate(() => {
      const canvas = document.querySelector('.upper-canvas') as HTMLCanvasElement | null;
      const win = window as any;
      win.__inputLatencySamples = [];
      win.__inputLatencyArmed = false;
      canvas?.addEventListener('mousemove', (event) => {
        if (!win.__inputLatencyArmed) return;
        const eventTime = event.timeStamp;
        requestAnimationFrame(() => {
          win.__inputLatencySamples.push(performance.now() - eventTime);
        });
      }, { passive: true });
    });
    await page.evaluate(() => {
      (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'benchmark_drag_target', x: 500, y: 500 } });
    });
    await page.waitForTimeout(100);
    const latencyPoint = await sceneToClient(page, 550, 540);
    await page.mouse.move(latencyPoint.x, latencyPoint.y);
    await page.mouse.down();
    await page.evaluate(() => { (window as any).__inputLatencyArmed = true; });
    for (let index = 0; index < 24; index += 1) {
      await page.mouse.move(latencyPoint.x + (index + 1) * 2, latencyPoint.y + (index + 1), { steps: 1 });
      await page.waitForTimeout(8);
    }
    await page.evaluate(() => { (window as any).__inputLatencyArmed = false; });
    await page.mouse.up();
    await page.waitForTimeout(80);
    const inputLatencySamples = await page.evaluate(() => (window as any).__inputLatencySamples as number[]);
    results.inputEventToRenderCallbackMs = {
      ...summarize(inputLatencySamples),
      samples: inputLatencySamples.length,
      method: 'Approximation only: trusted mousemove event.timeStamp to the first rAF callback after renderer work in headless Chromium. Excludes OS/input-device pipeline and final compositor presentation.',
    };

    const measureInteraction = async (kind: 'drag' | 'zoom' | 'pan') => {
      const runs = [];
      for (let run = 0; run < RUNS; run += 1) {
        if (kind === 'drag') {
          await page.evaluate(() => {
            (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'benchmark_drag_target', x: 500, y: 500 } });
          });
          await page.waitForTimeout(100);
        }
        const stats = await measureFrames(page, INTERACTION_MS, async () => {
          if (kind === 'drag') {
            const point = await sceneToClient(page, 550, 540);
            await page.mouse.move(point.x, point.y);
            await page.mouse.down();
            const started = Date.now();
            let direction = 1;
            while (Date.now() - started < INTERACTION_MS) {
              await page.mouse.move(point.x + direction * 42, point.y + direction * 22, { steps: 4 });
              direction *= -1;
            }
            await page.mouse.up();
          } else if (kind === 'zoom') {
            const point = await sceneToClient(page, 540, 540);
            await page.mouse.move(point.x, point.y);
            const started = Date.now();
            while (Date.now() - started < INTERACTION_MS) {
              await page.mouse.wheel(0, -120);
              await page.waitForTimeout(35);
              await page.mouse.wheel(0, 120);
              await page.waitForTimeout(35);
            }
          } else {
            const canvas = await page.locator('.upper-canvas').boundingBox();
            if (!canvas) throw new Error('Missing canvas bounds');
            const x = canvas.x + canvas.width / 2;
            const y = canvas.y + canvas.height / 2;
            await page.keyboard.down('Alt');
            await page.mouse.move(x, y);
            await page.mouse.down();
            const started = Date.now();
            let direction = 1;
            while (Date.now() - started < INTERACTION_MS) {
              await page.mouse.move(x + direction * 55, y + direction * 28, { steps: 4 });
              direction *= -1;
            }
            await page.mouse.up();
            await page.keyboard.up('Alt');
          }
        });
        runs.push(stats);
      }
      return {
        fps: summarize(runs.map((run) => run.fps)),
        p95FrameMs: summarize(runs.map((run) => run.p95FrameMs)),
      };
    };

    results.dragBenchmark = await measureInteraction('drag');
    results.zoomBenchmark = await measureInteraction('zoom');
    results.panBenchmark = await measureInteraction('pan');
    results.memory = {
      ...results.memory as object,
      afterInteractions: {
        cdpMetrics: await readPageMetrics(),
        browserProcess: browserProcessMemory(),
      },
    };

    await writeFile(join(OUT_DIR, 'benchmark-results.json'), JSON.stringify(results, null, 2), 'utf8');
    if ((results.browserVsHeadless as { withinThreshold?: boolean }).withinThreshold === false) {
      process.exitCode = 1;
    }
    console.log(JSON.stringify(results, null, 2));
    await context.close();
  } finally {
    await browser.close();
    await server.close();
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
