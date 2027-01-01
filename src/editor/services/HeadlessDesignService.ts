import { readFile, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';
import type { EditorCommand } from '../core/EditorCore';
import { getPageFrame, parseDocument, serializeDocument, validateDocument, type DesignDocument } from '../models/document';
import type { EditorCore } from '../core/EditorCore';

export type HeadlessImageFormat = 'png' | 'jpeg';

export function mimeTypeFor(path: string): string {
  const extension = extname(path).toLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

export async function hydrateAssetPaths(commands: EditorCommand[]): Promise<EditorCommand[]> {
  const hydrated: EditorCommand[] = [];
  for (const command of commands) {
    if (command.type !== 'asset.import') {
      hydrated.push(command);
      continue;
    }
    const payload = structuredClone(command.payload ?? {});
    const asset = payload.asset as Record<string, unknown> | undefined;
    if (asset?.path && typeof asset.path === 'string' && !asset.dataUrl) {
      const bytes = await readFile(asset.path);
      asset.mimeType = asset.mimeType ?? mimeTypeFor(asset.path);
      asset.name = asset.name ?? asset.path.split('/').pop();
      asset.dataUrl = `data:${asset.mimeType};base64,${bytes.toString('base64')}`;
      delete asset.path;
    }
    hydrated.push({ ...command, payload });
  }
  return hydrated;
}

export async function loadDocument(path: string): Promise<DesignDocument> {
  return parseDocument(await readFile(path, 'utf8'));
}

export async function saveDocument(path: string, core: EditorCore): Promise<void> {
  await writeFile(path, serializeDocument(validateDocument(core.getDocument())), 'utf8');
}


const INTER_FONT_SUBSETS = [
  {
    name: 'vietnamese',
    range: 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
  },
  {
    name: 'latin-ext',
    range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF',
  },
  {
    name: 'latin',
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  },
] as const;
const INTER_FONT_WEIGHTS = [400, 500, 600, 700, 800, 900] as const;
let interFontCssPromise: Promise<string> | undefined;

async function loadInterFontCss(): Promise<string> {
  interFontCssPromise ??= (async () => {
    const rules: string[] = [];
    for (const weight of INTER_FONT_WEIGHTS) {
      for (const subset of INTER_FONT_SUBSETS) {
        const fontUrl = new URL(`../../../node_modules/@fontsource/inter/files/inter-${subset.name}-${weight}-normal.woff2`, import.meta.url);
        const bytes = await readFile(fontUrl);
        rules.push(`@font-face{font-family:'Inter';font-style:normal;font-display:swap;font-weight:${weight};src:url(data:font/woff2;base64,${bytes.toString('base64')}) format('woff2');unicode-range:${subset.range};}`);
      }
    }
    return rules.join('\n');
  })();
  return interFontCssPromise;
}




let renderHarnessJsPromise: Promise<string> | undefined;

async function loadRenderHarnessJs(): Promise<string> {
  renderHarnessJsPromise ??= (async () => {
    const result = await build({
      entryPoints: [fileURLToPath(new URL('./headlessRenderHarness.ts', import.meta.url))],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'chrome120',
      minify: true,
      write: false,
      logLevel: 'silent',
    });
    return result.outputFiles[0].text;
  })();
  return renderHarnessJsPromise;
}

export interface HeadlessRenderSession {
  page: Page;
  close: () => Promise<void>;
}

export async function createHeadlessRenderSession(width: number, height: number, scale = 1): Promise<HeadlessRenderSession> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: scale,
    });
    const [fontCss, harnessJs] = await Promise.all([loadInterFontCss(), loadRenderHarnessJs()]);
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${fontCss}</style></head><body></body></html>`, { waitUntil: 'load' });
    await page.addScriptTag({ content: harnessJs });
    await page.evaluate(`(async () => {
      const sample = 'Thiết kế tiếng Việt: nhanh, rõ, ấm áp';
      await Promise.all([400, 500, 600, 700, 800, 900].map((weight) => document.fonts.load('normal ' + weight + ' 400px "Inter"', sample)));
      await document.fonts.ready;
    })()`);
    return {
      page,
      close: async () => {
        await browser.close();
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function renderDocumentImage(
  document: DesignDocument,
  format: HeadlessImageFormat,
  scale = 1,
  outputPath?: string,
  pageId?: string,
): Promise<Buffer> {
  if (pageId && !document.pages.some((page) => page.id === pageId)) throw new Error(`Page not found: ${pageId}`);
  const frame = getPageFrame(document, pageId);
  const renderDocument = pageId ? { ...document, activePageId: pageId } : document;
  const session = await createHeadlessRenderSession(frame.width, frame.height, scale);
  try {
    const dataUrl = await session.page.evaluate(async ({ document: designDocument, format: imageFormat, scale: multiplier }) => {
      const render = (window as unknown as {
        __wrivenRenderDocument?: (document: DesignDocument, format: 'png' | 'jpeg', multiplier: number) => Promise<string>;
      }).__wrivenRenderDocument;
      if (!render) throw new Error('Headless Fabric render harness did not initialize');
      return await render(designDocument, imageFormat, multiplier);
    }, { document: renderDocument, format, scale });
    const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
    if (outputPath) await writeFile(outputPath, buffer);
    return buffer;
  } finally {
    await session.close();
  }
}

export async function renderDocumentFile(inputPath: string, outputPath: string, format: HeadlessImageFormat, scale: number, pageId?: string): Promise<void> {
  const document = await loadDocument(inputPath);
  await renderDocumentImage(document, format, scale, outputPath, pageId);
}
