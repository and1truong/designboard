import {
  evaluateGeneratedDesign,
  generationMetadataFallback,
  normalizeGenerationInput,
  offlineRuleBasedDesignProvider,
  prepareGenerationCandidate,
  repairGeneratedDocument,
  type DesignGenerationInput,
  type DesignGenerationOptions,
  type DesignGenerationResult,
  type DesignProviderDraft,
  type DesignGenerationFeedback,
  type DesignQualityIssue,
  type DesignQualityReport,
} from '../generation';
import { getPageFrame, validateDocument, type DesignDocument } from '../models/document';
import { createHeadlessRenderSession } from './HeadlessDesignService';

export interface VisualTextMetric {
  elementId: string;
  role?: string;
  inkPixels: number;
  inkWidth: number;
  inkHeight: number;
  minX?: number;
  minY?: number;
  right?: number;
  bottom?: number;
  semanticWidth: number;
  semanticHeight: number;
  rotation?: number;
  overflowEvaluated?: boolean;
  semanticInkWidth?: number;
  semanticInkHeight?: number;
  outsideArtboard?: boolean;
  measurementClipped?: boolean;
  analysisMargin?: number;
  contrastEvaluated?: boolean;
  contrastRatio?: number;
  contrastSamples?: number;
  contrastSkippedReason?: string;
}

export interface VisualDesignQualityReport extends DesignQualityReport {
  metrics: {
    evaluatedTexts: number;
    durationMs: number;
    texts: VisualTextMetric[];
  };
}

export type VisuallyCheckedDesignGenerationResult = DesignGenerationResult & {
  visualMetrics: VisualDesignQualityReport['metrics'];
};

type BrowserVisualEvaluation = {
  issues: DesignQualityIssue[];
  texts: VisualTextMetric[];
};

const visualEvaluationScript = `(async (source) => {
  const render = window.__wrivenRenderDocument;
  if (!render) throw new Error('Headless Fabric render harness did not initialize');
  const width = source.width;
  const height = source.height;
  const margin = Math.min(512, Math.ceil(Math.max(width, height) / 2) + 32);
  const analysisWidth = width + margin * 2;
  const analysisHeight = height + margin * 2;
  const alphaThreshold = 8;
  const tolerancePx = 2;

  function shiftedElement(element) {
    return Object.assign({}, element, {
      x: element.x + margin,
      y: element.y + margin,
      visible: true,
      opacity: 1,
      shadow: undefined,
    });
  }

  function transparentDocument(element) {
    const clone = JSON.parse(JSON.stringify(source));
    clone.width = analysisWidth;
    clone.height = analysisHeight;
    clone.background = 'rgba(0,0,0,0)';
    clone.elements = [shiftedElement(element)];
    clone.activePageId = element.pageId || source.activePageId || ((source.pages[0] || {}).id) || 'page_1';
    return clone;
  }

  async function pixelsFor(isolatedDocument) {
    const dataUrl = await render(isolatedDocument, 'png', 1);
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = isolatedDocument.width;
    canvas.height = isolatedDocument.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Unable to create visual analysis canvas');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  }

  function alphaMask(pixels) {
    const mask = new Uint8Array(analysisWidth * analysisHeight);
    for (let pixel = 0; pixel < analysisWidth * analysisHeight; pixel += 1) {
      if (pixels[pixel * 4 + 3] > alphaThreshold) mask[pixel] = 1;
    }
    return mask;
  }

  function elementLocalPoint(element, x, y) {
    const angle = (element.rotation || 0) * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = x - (element.x + margin);
    const dy = y - (element.y + margin);
    return {
      x: dx * cos + dy * sin,
      y: -dx * sin + dy * cos,
    };
  }

  function measure(mask, element) {
    let minX = analysisWidth;
    let minY = analysisHeight;
    let maxX = -1;
    let maxY = -1;
    let localMinX = Infinity;
    let localMinY = Infinity;
    let localMaxX = -Infinity;
    let localMaxY = -Infinity;
    let inkPixels = 0;
    for (let y = 0; y < analysisHeight; y += 1) {
      const row = y * analysisWidth;
      for (let x = 0; x < analysisWidth; x += 1) {
        if (!mask[row + x]) continue;
        inkPixels += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        const local = elementLocalPoint(element, x, y);
        if (local.x < localMinX) localMinX = local.x;
        if (local.y < localMinY) localMinY = local.y;
        if (local.x > localMaxX) localMaxX = local.x;
        if (local.y > localMaxY) localMaxY = local.y;
      }
    }
    if (!inkPixels) return { inkPixels: 0, inkWidth: 0, inkHeight: 0, semanticInkWidth: 0, semanticInkHeight: 0 };
    const rawMinX = minX;
    const rawMinY = minY;
    const rawRight = maxX + 1;
    const rawBottom = maxY + 1;
    return {
      inkPixels,
      minX: minX - margin,
      minY: minY - margin,
      right: rawRight - margin,
      bottom: rawBottom - margin,
      inkWidth: maxX - minX + 1,
      inkHeight: maxY - minY + 1,
      semanticMinX: localMinX,
      semanticMinY: localMinY,
      semanticRight: localMaxX + 1,
      semanticBottom: localMaxY + 1,
      semanticInkWidth: localMaxX - localMinX + 1,
      semanticInkHeight: localMaxY - localMinY + 1,
      outsideArtboard: rawMinX < margin || rawMinY < margin || rawRight > margin + width || rawBottom > margin + height,
      measurementClipped: rawMinX <= 0 || rawMinY <= 0 || rawRight >= analysisWidth || rawBottom >= analysisHeight,
    };
  }

  function overlapPixels(first, second) {
    let overlap = 0;
    for (let index = 0; index < first.length; index += 1) {
      if (first[index] && second[index]) overlap += 1;
    }
    return overlap;
  }

  function shiftedFullDocument(pageId) {
    const clone = JSON.parse(JSON.stringify(source));
    clone.width = analysisWidth;
    clone.height = analysisHeight;
    clone.activePageId = pageId;
    clone.elements = source.elements.map((element) => Object.assign({}, element, {
      x: element.x + margin,
      y: element.y + margin,
    }));
    return clone;
  }

  function coreTextColor(pixels, mask) {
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

  function ringMask(mask) {
    const ring = new Uint8Array(mask.length);
    const radius = 3;
    for (let y = 0; y < analysisHeight; y += 1) {
      const row = y * analysisWidth;
      for (let x = 0; x < analysisWidth; x += 1) {
        if (!mask[row + x]) continue;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= analysisHeight) continue;
          for (let dx = -radius; dx <= radius; dx += 1) {
            if (dx * dx + dy * dy > radius * radius + 1) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= analysisWidth) continue;
            ring[ny * analysisWidth + nx] = 1;
          }
        }
      }
    }
    for (let index = 0; index < ring.length; index += 1) {
      if (mask[index]) ring[index] = 0;
    }
    return ring;
  }

  function luminanceRgb(color) {
    const channels = [color.r, color.g, color.b].map((value) => {
      const channel = value / 255;
      return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  function contrastRgb(first, second) {
    const firstLuminance = luminanceRgb(first);
    const secondLuminance = luminanceRgb(second);
    return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
  }

  function rgbHex(color) {
    return '#' + [color.r, color.g, color.b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
  }

  function contrastStats(entry, entriesForPage, fullPixels) {
    if (!entry.coreColor || entry.coreColor.samples < 4) return { evaluated: false, skippedReason: 'no-core-text-color' };
    const ring = ringMask(entry.mask);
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
    const samples = [];
    for (let y = margin; y < margin + height; y += 1) {
      const row = y * analysisWidth;
      for (let x = margin; x < margin + width; x += 1) {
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
        Math.pow(sample.r - background.r, 2)
        + Math.pow(sample.g - background.g, 2)
        + Math.pow(sample.b - background.b, 2),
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

  const texts = source.elements.filter((element) => element.type === 'text' && element.visible);
  const entries = [];
  const issues = [];

  for (const element of texts) {
    const pixels = await pixelsFor(transparentDocument(element));
    const mask = alphaMask(pixels);
    const measured = measure(mask, element);
    const coreColor = measured.inkPixels ? coreTextColor(pixels, mask) : undefined;
    entries.push({ element, mask, measured, coreColor, contrast: undefined });

    if (!measured.inkPixels) {
      issues.push({
        code: 'MISSING_TEXT',
        severity: 'error',
        elementId: element.id,
        message: (element.name || element.id) + ' rendered no visible text ink',
        details: { source: 'raster', axis: 'none', inkWidth: 0, inkHeight: 0, semanticWidth: element.width, semanticHeight: element.height, analysisMargin: margin },
      });
      continue;
    }

    const transformEvaluated = !element.flipX && !element.flipY;
    if (!transformEvaluated) continue;
    const overflowLeft = Math.max(0, -measured.semanticMinX);
    const overflowRight = Math.max(0, measured.semanticRight - element.width);
    const overflowTop = Math.max(0, -measured.semanticMinY);
    const overflowBottom = Math.max(0, measured.semanticBottom - element.height);
    const overflowXPx = Math.ceil(Math.max(overflowLeft, overflowRight));
    const overflowYPx = Math.ceil(Math.max(overflowTop, overflowBottom));
    if (overflowXPx > tolerancePx || overflowYPx > tolerancePx) {
      const axis = overflowXPx > tolerancePx && overflowYPx > tolerancePx ? 'both' : overflowXPx > tolerancePx ? 'horizontal' : 'vertical';
      issues.push({
        code: 'TEXT_OVERFLOW',
        severity: 'error',
        elementId: element.id,
        message: (element.name || element.id) + ' rendered glyph ink outside its semantic text box by ' + Math.max(overflowXPx, overflowYPx) + 'px',
        details: {
          source: 'raster',
          axis,
          overflowXPx,
          overflowYPx,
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
      if ((first.element.pageId || 'page_1') !== (second.element.pageId || 'page_1')) continue;
      const overlap = overlapPixels(first.mask, second.mask);
      const smallerInk = Math.max(1, Math.min(first.measured.inkPixels, second.measured.inkPixels));
      if (overlap > 12 && overlap / smallerInk > 0.01) {
        issues.push({
          code: 'TEXT_OVERLAP',
          severity: 'warning',
          elementId: first.element.id,
          otherElementId: second.element.id,
          message: (first.element.name || first.element.id) + ' rendered glyph ink overlapping ' + (second.element.name || second.element.id),
          details: { source: 'raster', overlapPixels: overlap },
        });
      }
    }
  }

  const fullPixelsByPage = new Map();
  for (const entry of meaningful) {
    if (!entry.measured.inkPixels) continue;
    const pageId = entry.element.pageId || source.activePageId || ((source.pages[0] || {}).id) || 'page_1';
    if (!fullPixelsByPage.has(pageId)) {
      fullPixelsByPage.set(pageId, await pixelsFor(shiftedFullDocument(pageId)));
    }
    const entriesForPage = meaningful.filter((other) => (other.element.pageId || source.activePageId || ((source.pages[0] || {}).id) || 'page_1') === pageId);
    entry.contrast = contrastStats(entry, entriesForPage, fullPixelsByPage.get(pageId));
    if (entry.contrast.evaluated && entry.contrast.contrastRatio < 3) {
      issues.push({
        code: 'LOW_CONTRAST',
        severity: 'error',
        elementId: entry.element.id,
        message: (entry.element.name || entry.element.id) + ' rendered raster contrast ' + entry.contrast.contrastRatio.toFixed(2) + ':1 against its local backing',
        details: {
          source: 'raster',
          contrastRatio: Math.round(entry.contrast.contrastRatio * 100) / 100,
          textColor: rgbHex(entry.coreColor),
          backgroundColor: rgbHex(entry.contrast.background),
          backgroundSpread: Math.round(entry.contrast.backgroundSpread * 100) / 100,
          samples: entry.contrast.samples,
        },
      });
    }
  }

  return {
    issues,
    texts: entries.map((entry) => Object.assign({
      elementId: entry.element.id,
      role: entry.element.role,
      semanticWidth: entry.element.width,
      semanticHeight: entry.element.height,
      rotation: entry.element.rotation || 0,
      overflowEvaluated: !entry.element.flipX && !entry.element.flipY,
      analysisMargin: margin,
      contrastEvaluated: Boolean(entry.contrast && entry.contrast.evaluated),
      contrastRatio: entry.contrast && entry.contrast.evaluated ? Math.round(entry.contrast.contrastRatio * 100) / 100 : undefined,
      contrastSamples: entry.contrast ? entry.contrast.samples : undefined,
      contrastSkippedReason: entry.contrast ? entry.contrast.skippedReason : undefined,
    }, entry.measured)),
  };
})`;

export async function evaluateGeneratedDesignVisual(document: DesignDocument): Promise<VisualDesignQualityReport> {
  const started = Date.now();
  const frame = getPageFrame(document);
  const session = await createHeadlessRenderSession(frame.width, frame.height, 1);
  try {
    const result = await session.page.evaluate(`(${visualEvaluationScript})(${JSON.stringify(structuredClone(document))})`) as BrowserVisualEvaluation;
    return {
      passed: !result.issues.some((issue) => issue.severity === 'error'),
      issues: result.issues,
      metrics: {
        evaluatedTexts: result.texts.length,
        durationMs: Date.now() - started,
        texts: result.texts,
      },
    };
  } finally {
    await session.close();
  }
}

function repairVisualOverflows(document: DesignDocument, issues: DesignQualityIssue[]): { document: DesignDocument; actions: string[] } {
  const repaired = structuredClone(document);
  const actions: string[] = [];
  for (const issue of issues) {
    if (issue.code !== 'TEXT_OVERFLOW' || !issue.details || !issue.elementId) continue;
    const element = repaired.elements.find((item) => item.id === issue.elementId && item.type === 'text');
    if (!element || element.type !== 'text') continue;
    const inkWidth = Number(issue.details.semanticInkWidth ?? issue.details.inkWidth ?? 0);
    const inkHeight = Number(issue.details.semanticInkHeight ?? issue.details.inkHeight ?? 0);
    if (!inkWidth || !inkHeight) continue;
    const widthScale = element.width / Math.max(1, inkWidth + 4);
    const heightScale = element.height / Math.max(1, inkHeight + 2);
    const scale = Math.min(0.95, widthScale, heightScale);
    if (scale < 0.98 && element.fontSize > 10) {
      const nextSize = Math.max(10, Math.floor(element.fontSize * scale));
      if (nextSize < element.fontSize) {
        element.fontSize = nextSize;
        actions.push(`reduced ${element.name ?? element.id} font size using raster ink measurement`);
      }
    }
  }
  return { document: validateDocument(repaired), actions };
}

function luminanceHex(hex: string): number {
  const raw = hex.replace('#', '');
  const channels = [0, 2, 4].map((index) => Number.parseInt(raw.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastHex(first: string, second: string): number {
  const firstLuminance = luminanceHex(first);
  const secondLuminance = luminanceHex(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function repairVisualContrasts(document: DesignDocument, issues: DesignQualityIssue[]): { document: DesignDocument; actions: string[] } {
  const repaired = structuredClone(document);
  const actions: string[] = [];
  for (const issue of issues) {
    if (issue.code !== 'LOW_CONTRAST' || issue.details?.source !== 'raster' || !issue.elementId) continue;
    const element = repaired.elements.find((item) => item.id === issue.elementId && item.type === 'text');
    if (!element || element.type !== 'text') continue;
    const background = typeof issue.details.backgroundColor === 'string' ? issue.details.backgroundColor : undefined;
    if (!background) continue;
    const dark = '#111827';
    const light = '#F8FAFC';
    const next = contrastHex(dark, background) >= contrastHex(light, background) ? dark : light;
    if (contrastHex(next, background) > contrastHex(element.color, background)) {
      element.color = next;
      actions.push(`adjusted ${element.name ?? element.id} text color using raster contrast measurement`);
    }
  }
  return { document: validateDocument(repaired), actions };
}

function emptyVisualMetrics(): VisualDesignQualityReport['metrics'] {
  return { evaluatedTexts: 0, durationMs: 0, texts: [] };
}

export async function generateVisuallyCheckedDesign(input: DesignGenerationInput, options: DesignGenerationOptions = {}): Promise<VisuallyCheckedDesignGenerationResult> {
  const normalized = normalizeGenerationInput(input);
  const provider = options.provider ?? offlineRuleBasedDesignProvider;
  const maxRounds = Math.max(1, Math.min(5, Math.round(options.maxRounds ?? 3)));
  const repairActions: string[] = [];
  const attempts: Array<{ round: number; passed: boolean; issueCodes: string[] }> = [];
  let metadata: DesignProviderDraft['metadata'] = {};
  let lastDocument: DesignDocument | undefined;
  let lastReport: DesignQualityReport | undefined;
  let visualMetrics = emptyVisualMetrics();

  for (let round = 1; round <= maxRounds; round += 1) {
    let draft: DesignProviderDraft | undefined;
    if (round === 1) {
      draft = provider.generate(normalized);
    } else if (lastDocument && lastReport) {
      const feedback: DesignGenerationFeedback = { round: round - 1, issues: lastReport.issues, previousDocument: lastDocument };
      draft = provider.revise?.(normalized, feedback);
      if (!draft) {
        const structuralIssues = lastReport.issues.filter((issue) => issue.details?.source !== 'raster');
        const visualIssues = lastReport.issues.filter((issue) => issue.details?.source === 'raster');
        const structuralRepair = repairGeneratedDocument(lastDocument, structuralIssues);
        const overflowRepair = repairVisualOverflows(structuralRepair.document, visualIssues);
        const contrastRepair = repairVisualContrasts(overflowRepair.document, visualIssues);
        const actions = [...structuralRepair.actions, ...overflowRepair.actions, ...contrastRepair.actions].filter((action, index, all) => all.indexOf(action) === index);
        repairActions.push(...actions.filter((action) => !repairActions.includes(action)));
        draft = { document: contrastRepair.document, metadata };
      }
    }
    if (!draft) break;

    metadata = { ...metadata, ...draft.metadata };
    const kind = metadata.kind ?? 'promo';
    const candidate = prepareGenerationCandidate(draft, kind);
    const structuralReport = evaluateGeneratedDesign(candidate);
    const hasNonContrastStructuralError = structuralReport.issues.some((issue) => issue.severity === 'error' && issue.code !== 'LOW_CONTRAST');
    const visualReport = !hasNonContrastStructuralError
      ? await evaluateGeneratedDesignVisual(candidate)
      : { passed: false, issues: [], metrics: emptyVisualMetrics() };
    visualMetrics = visualReport.metrics;
    const rasterContrastEvaluated = new Set(visualReport.metrics.texts.filter((metric) => metric.contrastEvaluated).map((metric) => metric.elementId));
    const structuralIssues = structuralReport.issues.filter((issue) => !(
      issue.code === 'LOW_CONTRAST'
      && issue.elementId
      && rasterContrastEvaluated.has(issue.elementId)
    ));
    const structuralPassed = !structuralIssues.some((issue) => issue.severity === 'error');
    const report: DesignQualityReport = {
      passed: structuralPassed && visualReport.passed,
      issues: [...structuralIssues, ...visualReport.issues],
    };
    attempts.push({ round, passed: report.passed, issueCodes: report.issues.map((issue) => issue.code) });
    if (report.passed) {
      return {
        document: candidate,
        visualMetrics,
        summary: {
          prompt: normalized.prompt,
          kind,
          palette: metadata.palette ?? generationMetadataFallback(normalized.prompt).palette,
          headline: metadata.headline ?? generationMetadataFallback(normalized.prompt).headline,
          editableElements: candidate.elements.length,
          provider: provider.id,
          quality: {
            passed: true,
            rounds: round,
            maxRounds,
            issues: report.issues,
            repairActions,
            attempts,
          },
        },
      };
    }
    lastDocument = candidate;
    lastReport = report;
  }

  const blocking = lastReport?.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.code).join(', ') || 'unknown visual quality failure';
  throw new Error(`Generated design did not pass visual quality evaluation after ${maxRounds} rounds: ${blocking}`);
}
