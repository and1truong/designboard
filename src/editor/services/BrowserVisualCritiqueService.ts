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

type RgbColor = {
  r: number;
  g: number;
  b: number;
  samples: number;
};

type ContrastStats = {
  evaluated: boolean;
  skippedReason?: string;
  samples?: number;
  background?: { r: number; g: number; b: number };
  backgroundSpread?: number;
  contrastRatio?: number;
};

type TextEntry = {
  element: TextElement;
  pageId: string;
  margin: number;
  analysisWidth: number;
  analysisHeight: number;
  frameWidth: number;
  frameHeight: number;
  mask: Uint8Array;
  measured: MeasuredText;
  coreColor?: RgbColor;
  contrast?: ContrastStats;
};

function shiftTransparentDocument(source: DesignDocument, element: TextElement, margin: number, width: number, height: number, pageId: string): DesignDocument {
  const clone = structuredClone(source) as DesignDocument;
  clone.width = width;
  clone.height = height;
  clone.background = 'rgba(0,0,0,0)';
  clone.activePageId = pageId;
  clone.pages = clone.pages.map((page) => page.id === pageId
    ? { ...page, width, height, background: 'rgba(0,0,0,0)' }
    : page);
  clone.elements = [{
    ...structuredClone(element),
    x: element.x + margin,
    y: element.y + margin,
    visible: true,
    opacity: 1,
    shadow: undefined,
    pageId,
  }];
  return clone;
}

function shiftFullDocument(source: DesignDocument, pageId: string, margin: number, width: number, height: number): DesignDocument {
  const clone = structuredClone(source) as DesignDocument;
  clone.width = width;
  clone.height = height;
  clone.activePageId = pageId;
  clone.pages = clone.pages.map((page) => page.id === pageId
    ? { ...page, width, height }
    : page);
  clone.elements = clone.elements.map((element) => ({
    ...element,
    x: element.x + margin,
    y: element.y + margin,
  }));
  return clone;
}

async function pixelsFor(document: DesignDocument, width: number, height: number): Promise<Uint8ClampedArray> {
  const dataUrl = await exportService.render(document, 'png', 1, document.activePageId);
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = window.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Unable to create browser visual critique canvas');
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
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

function coreTextColor(pixels: Uint8ClampedArray, mask: Uint8Array): RgbColor | undefined {
  let count = 0;
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) continue;
    const alpha = pixels[index * 4 + 3];
    if (alpha < 160) continue;
    red += pixels[index * 4];
    green += pixels[index * 4 + 1];
    blue += pixels[index * 4 + 2];
    count += 1;
  }
  if (!count) return undefined;
  return { r: red / count, g: green / count, b: blue / count, samples: count };
}

function ringMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  const ring = new Uint8Array(mask.length);
  const radius = 3;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!mask[row + x]) continue;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (dx * dx + dy * dy > radius * radius + 1) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          ring[ny * width + nx] = 1;
        }
      }
    }
  }
  for (let index = 0; index < ring.length; index += 1) {
    if (mask[index]) ring[index] = 0;
  }
  return ring;
}

function luminanceRgb(color: { r: number; g: number; b: number }): number {
  const channels = [color.r, color.g, color.b].map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRgb(first: { r: number; g: number; b: number }, second: { r: number; g: number; b: number }): number {
  const firstLuminance = luminanceRgb(first);
  const secondLuminance = luminanceRgb(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function rgbHex(color: { r: number; g: number; b: number }): string {
  return `#${[color.r, color.g, color.b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

function contrastStats(entry: TextEntry, entriesForPage: TextEntry[], fullPixels: Uint8ClampedArray): ContrastStats {
  if (!entry.coreColor || entry.coreColor.samples < 4) return { evaluated: false, skippedReason: 'no-core-text-color' };
  const ring = ringMask(entry.mask, entry.analysisWidth, entry.analysisHeight);
  for (const other of entriesForPage) {
    if (other.element.id === entry.element.id) continue;
    for (let index = 0; index < ring.length; index += 1) {
      if (other.mask[index]) ring[index] = 0;
    }
  }

  let count = 0;
  let red = 0;
  let green = 0;
  let blue = 0;
  const samples: Array<{ r: number; g: number; b: number }> = [];
  for (let y = entry.margin; y < entry.margin + entry.frameHeight; y += 1) {
    const row = y * entry.analysisWidth;
    for (let x = entry.margin; x < entry.margin + entry.frameWidth; x += 1) {
      const index = row + x;
      if (!ring[index]) continue;
      const offset = index * 4;
      const sample = { r: fullPixels[offset], g: fullPixels[offset + 1], b: fullPixels[offset + 2] };
      samples.push(sample);
      red += sample.r;
      green += sample.g;
      blue += sample.b;
      count += 1;
    }
  }
  if (count < 12) return { evaluated: false, skippedReason: 'insufficient-background-samples', samples: count };

  const background = { r: red / count, g: green / count, b: blue / count };
  let spreadTotal = 0;
  for (const sample of samples) {
    spreadTotal += Math.sqrt(
      (sample.r - background.r) ** 2
      + (sample.g - background.g) ** 2
      + (sample.b - background.b) ** 2,
    );
  }
  const spread = spreadTotal / count;
  if (spread > 24) {
    return { evaluated: false, skippedReason: 'non-uniform-raster-backing', samples: count, backgroundSpread: spread };
  }
  return {
    evaluated: true,
    samples: count,
    background,
    backgroundSpread: spread,
    contrastRatio: contrastRgb(entry.coreColor, background),
  };
}

export async function evaluateDocumentRasterInBrowser(documentInput: DesignDocument): Promise<RasterDesignQualityReport> {
  const started = Date.now();
  const document = structuredClone(documentInput);
  const entries: TextEntry[] = [];
  const issues: DesignQualityIssue[] = [];

  for (const page of document.pages) {
    const pageId = page.id;
    const frame = getPageFrame(document, pageId);
    const margin = Math.min(512, Math.ceil(Math.max(frame.width, frame.height) / 2) + 32);
    const analysisWidth = frame.width + margin * 2;
    const analysisHeight = frame.height + margin * 2;
    const texts = getPageElements(document, pageId).filter((element): element is TextElement => element.type === 'text' && element.visible);

    for (const element of texts) {
      const pixels = await pixelsFor(shiftTransparentDocument(document, element, margin, analysisWidth, analysisHeight, pageId), analysisWidth, analysisHeight);
      const mask = alphaMask(pixels, analysisWidth, analysisHeight);
      const measured = measure(mask, element, analysisWidth, analysisHeight, margin, frame.width, frame.height);
      const coreColor = measured.inkPixels ? coreTextColor(pixels, mask) : undefined;
      entries.push({ element, pageId, margin, analysisWidth, analysisHeight, frameWidth: frame.width, frameHeight: frame.height, mask, measured, coreColor });
      if (!measured.inkPixels) {
        issues.push({
          code: 'MISSING_TEXT',
          severity: 'error',
          elementId: element.id,
          message: `${element.name ?? element.id} rendered no visible text ink`,
          details: { source: 'raster', pageId, inkWidth: 0, inkHeight: 0, semanticWidth: element.width, semanticHeight: element.height, analysisMargin: margin },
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
            pageId,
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
  }

  const entriesByPage = new Map<string, TextEntry[]>();
  for (const entry of entries) {
    const existing = entriesByPage.get(entry.pageId) ?? [];
    existing.push(entry);
    entriesByPage.set(entry.pageId, existing);
  }

  for (const [pageId, pageEntries] of entriesByPage) {
    const meaningful = pageEntries.filter((entry) => entry.element.role !== 'decoration');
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
            details: { source: 'raster', pageId, overlapPixels: overlap },
          });
        }
      }
    }

    const firstEntry = pageEntries[0];
    if (!firstEntry) continue;
    let fullPixels: Uint8ClampedArray | undefined;
    for (const entry of meaningful) {
      if (!entry.measured.inkPixels) continue;
      if (!fullPixels) {
        fullPixels = await pixelsFor(
          shiftFullDocument(document, pageId, firstEntry.margin, firstEntry.analysisWidth, firstEntry.analysisHeight),
          firstEntry.analysisWidth,
          firstEntry.analysisHeight,
        );
      }
      entry.contrast = contrastStats(entry, meaningful, fullPixels);
      if (entry.contrast.evaluated && typeof entry.contrast.contrastRatio === 'number' && entry.contrast.contrastRatio < 3) {
        issues.push({
          code: 'LOW_CONTRAST',
          severity: 'error',
          elementId: entry.element.id,
          message: `${entry.element.name ?? entry.element.id} rendered raster contrast ${entry.contrast.contrastRatio.toFixed(2)}:1 against its local backing`,
          details: {
            source: 'raster',
            pageId,
            contrastRatio: Math.round(entry.contrast.contrastRatio * 100) / 100,
            textColor: entry.coreColor ? rgbHex(entry.coreColor) : undefined,
            backgroundColor: entry.contrast.background ? rgbHex(entry.contrast.background) : undefined,
            backgroundSpread: typeof entry.contrast.backgroundSpread === 'number' ? Math.round(entry.contrast.backgroundSpread * 100) / 100 : undefined,
            samples: entry.contrast.samples,
          },
        });
      }
    }
  }

  return {
    passed: !issues.some((issue) => issue.severity === 'error'),
    issues,
    metrics: {
      evaluatedTexts: entries.length,
      durationMs: Date.now() - started,
      mode: 'browser-multi-page-raster-v2',
      pagesEvaluated: document.pages.length,
      contrastEvaluated: true,
      texts: entries.map((entry) => ({
        elementId: entry.element.id,
        pageId: entry.pageId,
        role: entry.element.role,
        ...entry.measured,
        semanticWidth: entry.element.width,
        semanticHeight: entry.element.height,
        rotation: entry.element.rotation || 0,
        overflowEvaluated: !entry.element.flipX && !entry.element.flipY,
        analysisMargin: entry.margin,
        contrastEvaluated: Boolean(entry.contrast?.evaluated),
        contrastRatio: entry.contrast?.evaluated && typeof entry.contrast.contrastRatio === 'number' ? Math.round(entry.contrast.contrastRatio * 100) / 100 : undefined,
        contrastSamples: entry.contrast?.samples,
        contrastSkippedReason: entry.contrast?.skippedReason,
      })),
    },
  };
}

export const evaluateActivePageRasterInBrowser = evaluateDocumentRasterInBrowser;

export const browserVisualCritiqueEnvironment: VisualCritiqueEnvironment = {
  renderPreview: (document) => exportService.render(document, 'png', 1, getActivePageId(document)),
  evaluateRaster: (document) => evaluateDocumentRasterInBrowser(document),
};
