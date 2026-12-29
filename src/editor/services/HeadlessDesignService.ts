import { readFile, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright';
import type { EditorCommand } from '../core/EditorCore';
import { parseDocument, serializeDocument, validateDocument, type DesignDocument } from '../models/document';
import type { EditorCore } from '../core/EditorCore';
import { renderDocumentToHtml } from '../renderer/SvgRenderer';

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

export async function renderDocumentImage(
  document: DesignDocument,
  format: HeadlessImageFormat,
  scale = 1,
  outputPath?: string,
): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: document.width, height: document.height },
      deviceScaleFactor: scale,
    });
    await page.setContent(renderDocumentToHtml(document), { waitUntil: 'load' });
    return await page.screenshot({
      path: outputPath,
      type: format,
      quality: format === 'jpeg' ? 92 : undefined,
      clip: { x: 0, y: 0, width: document.width, height: document.height },
    });
  } finally {
    await browser.close();
  }
}

export async function renderDocumentFile(inputPath: string, outputPath: string, format: HeadlessImageFormat, scale: number): Promise<void> {
  const document = await loadDocument(inputPath);
  await renderDocumentImage(document, format, scale, outputPath);
}
