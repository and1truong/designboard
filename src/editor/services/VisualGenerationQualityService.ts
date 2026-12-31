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
import { validateDocument, type DesignDocument } from '../models/document';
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

  const texts = source.elements.filter((element) => element.type === 'text' && element.visible);
  const entries = [];
  const issues = [];

  for (const element of texts) {
    const pixels = await pixelsFor(transparentDocument(element));
    const mask = alphaMask(pixels);
    const measured = measure(mask, element);
    entries.push({ element, mask, measured });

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
    }, entry.measured)),
  };
})`;

export async function evaluateGeneratedDesignVisual(document: DesignDocument): Promise<VisualDesignQualityReport> {
  const started = Date.now();
  const session = await createHeadlessRenderSession(document.width, document.height, 1);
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
        const visualRepair = repairVisualOverflows(structuralRepair.document, visualIssues);
        const actions = [...structuralRepair.actions, ...visualRepair.actions].filter((action, index, all) => all.indexOf(action) === index);
        repairActions.push(...actions.filter((action) => !repairActions.includes(action)));
        draft = { document: visualRepair.document, metadata };
      }
    }
    if (!draft) break;

    metadata = { ...metadata, ...draft.metadata };
    const kind = metadata.kind ?? 'promo';
    const candidate = prepareGenerationCandidate(draft, kind);
    const structuralReport = evaluateGeneratedDesign(candidate);
    const visualReport = structuralReport.passed
      ? await evaluateGeneratedDesignVisual(candidate)
      : { passed: false, issues: [], metrics: emptyVisualMetrics() };
    visualMetrics = visualReport.metrics;
    const report: DesignQualityReport = {
      passed: structuralReport.passed && visualReport.passed,
      issues: [...structuralReport.issues, ...visualReport.issues],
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
