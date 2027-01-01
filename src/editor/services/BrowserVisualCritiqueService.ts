import { exportService } from './ExportService';
import { getActivePageId, getPageElements, getPageFrame, type DesignDocument, type TextElement } from '../models/document';
import type { RasterDesignQualityReport, VisualCritiqueEnvironment } from '../visualCritique';
import type { DesignQualityIssue } from '../generation';

type MeasuredText = {
  inkPixels: number;
  inkWidth: number;
  inkHeight: number;
  semanticInkWidth: number;
  semanticInkHeight: number;
  outsideArtboard: boolean;
  measurementClipped: boolean;
  overflowXPx: number;
  overflowYPx: number;
};

function shiftTransparentDocument(source: DesignDocument, element: TextElement, margin: number, width: number, height: number): DesignDocument {
  const clone = structuredClone(source) as DesignDocument;
  clone.width = width;
  clone.height = height;
  clone.background = 'rgba(0,0,0,0)';
  clone.activePageId = element.pageId ?? getActivePageId(source);
  clone.pages = clone.pages.map((page) => page.id === clone.activePageId
    ? { ...page, width, height, background: 'rgba(0,0,0,0)' }
    : page);
  clone.elements = [{
    ...structuredClone(element),
    x: element.x + margin,
    y: element.y + margin,
    visible: true,
    opacity: 1,
    shadow: undefined,
    pageId: clone.activePageId,
  }];
  return clone;
}

async function pixelsFor(document: DesignDocument): Promise<Uint8ClampedArray> {
  const dataUrl = await exportService.render(document, 'png', 1, document.activePageId);
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = window.document.createElement('canvas');
  canvas.width = document.width;
  canvas.height = document.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Unable to create browser visual critique canvas');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

function alphaMask(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let index = 0; index < mask.length; index += 1) {
    if (pixels[index * 4 + 3] > 8) mask[index] = 1;
  }
  return mask;
}

function measure(mask: Uint8Array, element: TextElement, width: number, height: number, margin: number, artboardWidth: number, artboardHeight: number): MeasuredText {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let localMinX = Infinity;
  let localMinY = Infinity;
  let localMaxX = -Infinity;
  let localMaxY = -Infinity;
  let inkPixels = 0;
  const angle = (element.rotation || 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!mask[row + x]) continue;
      inkPixels += 1;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      const dx = x - (element.x + margin);
      const dy = y - (element.y + margin);
      const localX = dx * cos + dy * sin;
      const localY = -dx * sin + dy * cos;
      localMinX = Math.min(localMinX, localX);
      localMinY = Math.min(localMinY, localY);
      localMaxX = Math.max(localMaxX, localX);
      localMaxY = Math.max(localMaxY, localY);
    }
  }
  if (!inkPixels) {
    return { inkPixels: 0, inkWidth: 0, inkHeight: 0, semanticInkWidth: 0, semanticInkHeight: 0, outsideArtboard: false, measurementClipped: false, overflowXPx: 0, overflowYPx: 0 };
  }
  const right = maxX + 1;
  const bottom = maxY + 1;
  const overflowLeft = Math.max(0, -localMinX);
  const overflowRight = Math.max(0, localMaxX + 1 - element.width);
  const overflowTop = Math.max(0, -localMinY);
  const overflowBottom = Math.max(0, localMaxY + 1 - element.height);
  return {
    inkPixels,
    inkWidth: maxX - minX + 1,
    inkHeight: maxY - minY + 1,
    semanticInkWidth: localMaxX - localMinX + 1,
    semanticInkHeight: localMaxY - localMinY + 1,
    outsideArtboard: minX < margin || minY < margin || right > margin + artboardWidth || bottom > margin + artboardHeight,
    measurementClipped: minX <= 0 || minY <= 0 || right >= width || bottom >= height,
    overflowXPx: Math.ceil(Math.max(overflowLeft, overflowRight)),
    overflowYPx: Math.ceil(Math.max(overflowTop, overflowBottom)),
  };
}

function overlapPixels(first: Uint8Array, second: Uint8Array): number {
  let overlap = 0;
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] && second[index]) overlap += 1;
  }
  return overlap;
}

export async function evaluateActivePageRasterInBrowser(documentInput: DesignDocument): Promise<RasterDesignQualityReport> {
  const started = Date.now();
  const document = structuredClone(documentInput);
  const pageId = getActivePageId(document);
  const frame = getPageFrame(document, pageId);
  const margin = Math.min(512, Math.ceil(Math.max(frame.width, frame.height) / 2) + 32);
  const width = frame.width + margin * 2;
  const height = frame.height + margin * 2;
  const texts = getPageElements(document, pageId).filter((element): element is TextElement => element.type === 'text' && element.visible);
  const entries: Array<{ element: TextElement; mask: Uint8Array; measured: MeasuredText }> = [];
  const issues: DesignQualityIssue[] = [];

  for (const element of texts) {
    const pixels = await pixelsFor(shiftTransparentDocument(document, element, margin, width, height));
    const mask = alphaMask(pixels, width, height);
    const measured = measure(mask, element, width, height, margin, frame.width, frame.height);
    entries.push({ element, mask, measured });
    if (!measured.inkPixels) {
      issues.push({
        code: 'MISSING_TEXT',
        severity: 'error',
        elementId: element.id,
        message: `${element.name ?? element.id} rendered no visible text ink`,
        details: { source: 'raster', inkWidth: 0, inkHeight: 0, semanticWidth: element.width, semanticHeight: element.height, analysisMargin: margin },
      });
      continue;
    }
    if (element.flipX || element.flipY) continue;
    if (measured.overflowXPx > 2 || measured.overflowYPx > 2) {
      issues.push({
        code: 'TEXT_OVERFLOW',
        severity: 'error',
        elementId: element.id,
        message: `${element.name ?? element.id} rendered glyph ink outside its semantic text box by ${Math.max(measured.overflowXPx, measured.overflowYPx)}px`,
        details: {
          source: 'raster',
          axis: measured.overflowXPx > 2 && measured.overflowYPx > 2 ? 'both' : measured.overflowXPx > 2 ? 'horizontal' : 'vertical',
          overflowXPx: measured.overflowXPx,
          overflowYPx: measured.overflowYPx,
          inkWidth: measured.inkWidth,
          inkHeight: measured.inkHeight,
          semanticInkWidth: measured.semanticInkWidth,
          semanticInkHeight: measured.semanticInkHeight,
          semanticWidth: element.width,
          semanticHeight: element.height,
          rotation: element.rotation || 0,
          outsideArtboard: measured.outsideArtboard,
          measurementClipped: measured.measurementClipped,
          analysisMargin: margin,
        },
      });
    }
  }

  const meaningful = entries.filter((entry) => entry.element.role !== 'decoration');
  for (let index = 0; index < meaningful.length; index += 1) {
    for (let otherIndex = index + 1; otherIndex < meaningful.length; otherIndex += 1) {
      const first = meaningful[index];
      const second = meaningful[otherIndex];
      const overlap = overlapPixels(first.mask, second.mask);
      const smallerInk = Math.max(1, Math.min(first.measured.inkPixels, second.measured.inkPixels));
      if (overlap > 12 && overlap / smallerInk > 0.01) {
        issues.push({
          code: 'TEXT_OVERLAP',
          severity: 'warning',
          elementId: first.element.id,
          otherElementId: second.element.id,
          message: `${first.element.name ?? first.element.id} rendered glyph ink overlapping ${second.element.name ?? second.element.id}`,
          details: { source: 'raster', overlapPixels: overlap },
        });
      }
    }
  }

  return {
    passed: !issues.some((issue) => issue.severity === 'error'),
    issues,
    metrics: {
      evaluatedTexts: texts.length,
      durationMs: Date.now() - started,
      mode: 'browser-active-page-raster-v1',
      contrastEvaluated: false,
      texts: entries.map((entry) => ({
        elementId: entry.element.id,
        role: entry.element.role,
        ...entry.measured,
        semanticWidth: entry.element.width,
        semanticHeight: entry.element.height,
      })),
    },
  };
}

export const browserVisualCritiqueEnvironment: VisualCritiqueEnvironment = {
  renderPreview: (document) => exportService.render(document, 'png', 1, getActivePageId(document)),
  evaluateRaster: (document) => evaluateActivePageRasterInBrowser(document),
};
