import { StaticCanvas, cache as fabricCache } from 'fabric';
import { getActivePageId, getPageElements, getPageFrame, type DesignDocument, type DesignPage } from '../models/document';
import { createFabricObject } from '../renderer/fabricObjects';
import { createZipArchive, dataUrlToBytes, sanitizeExportName } from './zipArchive';

export type ExportFormat = 'png' | 'jpeg';

const INTER_FONT_WEIGHTS = [400, 500, 600, 700, 800, 900] as const;

async function ensureInterFonts(document: DesignDocument, pageId: string): Promise<void> {
  const sample = `${getPageElements(document, pageId).filter((element) => element.type === 'text').map((element) => element.content).join('\n')}\nThiết kế tiếng Việt: nhanh, rõ, ấm áp, Đoàn viên`;
  await Promise.all(INTER_FONT_WEIGHTS.map((weight) => window.document.fonts.load(`normal ${weight} 400px "Inter"`, sample)));
  await window.document.fonts.ready;
  fabricCache.clearFontCache('Inter');
}

export class ExportService {
  async render(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1, pageId = getActivePageId(document)): Promise<string> {
    if (!document.pages.some((page) => page.id === pageId)) throw new Error(`Page not found: ${pageId}`);
    await ensureInterFonts(document, pageId);
    const frame = getPageFrame(document, pageId);
    const host = window.document.createElement('canvas');
    host.width = frame.width;
    host.height = frame.height;
    const canvas = new StaticCanvas(host, {
      width: frame.width,
      height: frame.height,
      backgroundColor: frame.background,
      enableRetinaScaling: false,
      renderOnAddRemove: false,
    });

    for (const element of getPageElements(document, pageId)) {
      if (!element.visible) continue;
      canvas.add(await createFabricObject(element, document));
    }
    canvas.renderAll();
    const dataUrl = canvas.toDataURL({
      format,
      quality: format === 'jpeg' ? 0.92 : 1,
      multiplier,
    });
    canvas.dispose();
    host.remove();
    return dataUrl;
  }

  async exportFile(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1, pageId?: string): Promise<void> {
    const dataUrl = await this.render(document, format, multiplier, pageId);
    const anchor = window.document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = `${document.name.replace(/[^a-z0-9-_]+/gi, '-').replace(/-+/g, '-').toLowerCase() || 'wriven-design'}@${multiplier}x.${format === 'jpeg' ? 'jpg' : 'png'}`;
    anchor.click();
  }

  selectPages(document: DesignDocument, pageIds?: readonly string[]): DesignPage[] {
    if (!pageIds?.length) return [...document.pages];
    for (const pageId of pageIds) {
      if (!document.pages.some((page) => page.id === pageId)) throw new Error(`Page not found: ${pageId}`);
    }
    const wanted = new Set(pageIds);
    return document.pages.filter((page) => wanted.has(page.id));
  }

  async renderPageFiles(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1, pageIds?: readonly string[]): Promise<Array<{ pageId: string; name: string; dataUrl: string; width: number; height: number }>> {
    const extension = format === 'jpeg' ? 'jpg' : 'png';
    const files: Array<{ pageId: string; name: string; dataUrl: string; width: number; height: number }> = [];
    const pages = this.selectPages(document, pageIds);
    for (const page of pages) {
      const index = document.pages.findIndex((candidate) => candidate.id === page.id);
      const frame = getPageFrame(document, page.id);
      const dataUrl = await this.render(document, format, multiplier, page.id);
      files.push({
        pageId: page.id,
        name: `${String(index + 1).padStart(2, '0')}-${sanitizeExportName(page.name)}.${extension}`,
        dataUrl,
        width: Math.round(frame.width * multiplier),
        height: Math.round(frame.height * multiplier),
      });
    }
    return files;
  }

  async createPagesZip(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1, pageIds?: readonly string[]): Promise<{ bytes: Uint8Array; files: Array<{ pageId: string; name: string; width: number; height: number }> }> {
    const rendered = await this.renderPageFiles(document, format, multiplier, pageIds);
    const bytes = createZipArchive(rendered.map((file) => ({ name: file.name, data: dataUrlToBytes(file.dataUrl) })));
    return { bytes, files: rendered.map(({ pageId, name, width, height }) => ({ pageId, name, width, height })) };
  }

  async exportPagesZip(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1, pageIds?: readonly string[]): Promise<void> {
    const { bytes } = await this.createPagesZip(document, format, multiplier, pageIds);
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = `${document.name.replace(/[^a-z0-9-_]+/gi, '-').replace(/-+/g, '-').toLowerCase() || 'wriven-design'}-pages.zip`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const exportService = new ExportService();
