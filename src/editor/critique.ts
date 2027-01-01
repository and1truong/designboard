import { getPageFrame, type DesignDocument, type DesignElement, type TextElement } from './models/document';
import { safeAreaForPage } from './presets';

export interface DesignCritiqueCommand {
  type: string;
  payload?: Record<string, unknown>;
}

export interface DesignCritiqueFinding {
  id: string;
  code: string;
  severity: 'error' | 'warning';
  elementId?: string;
  otherElementId?: string;
  message: string;
  source: 'structural' | 'raster' | 'provider';
  evidence?: Record<string, string | number | boolean | undefined>;
  suggestions: DesignCritiqueCommand[];
}

export interface DesignCritiqueReport {
  passed: boolean;
  findings: DesignCritiqueFinding[];
  summary: {
    errorCount: number;
    warningCount: number;
    suggestionCount: number;
  };
}

export interface StructuralValidationIssueInput {
  code: string;
  elementId?: string;
  otherElementId?: string;
  severity: 'error' | 'warning';
  message: string;
  overflowPx?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function luminance(hex: string): number {
  const raw = hex.replace('#', '');
  const expanded = raw.length === 3 || raw.length === 4 ? raw.split('').map((char) => char + char).join('') : raw;
  const channels = [0, 2, 4].map((index) => Number.parseInt(expanded.slice(index, index + 2), 16) / 255);
  if (channels.some((channel) => !Number.isFinite(channel))) return 1;
  const linear = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function effectiveTextBackground(document: DesignDocument, element: TextElement): string {
  const frame = getPageFrame(document, element.pageId);
  const backgroundElement = document.elements.find((candidate) =>
    candidate.pageId === element.pageId
    && candidate.role === 'background'
    && candidate.visible
    && candidate.type !== 'text'
    && candidate.type !== 'image'
    && candidate.x <= 0
    && candidate.y <= 0
    && candidate.x + candidate.width >= frame.width
    && candidate.y + candidate.height >= frame.height,
  );
  return backgroundElement && 'fill' in backgroundElement ? backgroundElement.fill : frame.background;
}

function requiredTextHeight(element: TextElement, fontSize = element.fontSize): number {
  const averageGlyphWidth = Math.max(1, fontSize * 0.56 + element.letterSpacing);
  const charsPerLine = Math.max(1, Math.floor(element.width / averageGlyphWidth));
  const lines = Math.ceil(element.content.length / charsPerLine);
  return lines * fontSize * element.lineHeight;
}

function elementUpdate(id: string, patch: Record<string, unknown>): DesignCritiqueCommand {
  return { type: 'element.update', payload: { id, ...patch } };
}

function outOfBoundsSuggestion(document: DesignDocument, element: DesignElement): DesignCritiqueCommand[] {
  const frame = getPageFrame(document, element.pageId);
  const width = Math.max(1, Math.min(element.width, frame.width));
  const height = Math.max(1, Math.min(element.height, frame.height));
  const x = clamp(element.x, 0, Math.max(0, frame.width - width));
  const y = clamp(element.y, 0, Math.max(0, frame.height - height));
  const patch: Record<string, unknown> = {};
  if (Math.abs(width - element.width) > 0.01) patch.width = Math.round(width * 100) / 100;
  if (Math.abs(height - element.height) > 0.01) patch.height = Math.round(height * 100) / 100;
  if (Math.abs(x - element.x) > 0.01) patch.x = Math.round(x * 100) / 100;
  if (Math.abs(y - element.y) > 0.01) patch.y = Math.round(y * 100) / 100;
  return Object.keys(patch).length ? [elementUpdate(element.id, patch)] : [];
}

function textOverflowSuggestion(document: DesignDocument, element: TextElement): DesignCritiqueCommand[] {
  const frame = getPageFrame(document, element.pageId);
  const required = requiredTextHeight(element);
  if (required <= element.height + 1) return [];
  for (let size = Math.floor(element.fontSize) - 1; size >= 10; size -= 1) {
    if (requiredTextHeight(element, size) <= element.height + 1) return [elementUpdate(element.id, { fontSize: size })];
  }
  const minimumRequired = requiredTextHeight(element, Math.min(10, element.fontSize));
  if (element.y + minimumRequired <= frame.height) {
    const patch: Record<string, unknown> = {};
    if (element.fontSize > 10) patch.fontSize = 10;
    if (minimumRequired > element.height + 1) patch.height = Math.ceil(minimumRequired + 1);
    if (Object.keys(patch).length) return [elementUpdate(element.id, patch)];
  }
  if (element.fontSize > 10) return [elementUpdate(element.id, { fontSize: 10 })];
  return [];
}

function lowContrastSuggestion(document: DesignDocument, element: TextElement): DesignCritiqueCommand[] {
  const background = effectiveTextBackground(document, element);
  const dark = '#111827';
  const light = '#F8FAFC';
  const next = contrastRatio(dark, background) >= contrastRatio(light, background) ? dark : light;
  if (contrastRatio(next, background) <= contrastRatio(element.color, background) + 0.05) return [];
  return [elementUpdate(element.id, { color: next })];
}

function overlapSuggestion(document: DesignDocument, first: DesignElement, second: DesignElement): DesignCritiqueCommand[] {
  if (first.pageId !== second.pageId) return [];
  const frame = getPageFrame(document, first.pageId);
  const targetY = first.y + first.height + 8;
  if (targetY + second.height <= frame.height && Math.abs(second.y - targetY) > 1) {
    return [elementUpdate(second.id, { y: Math.round(targetY * 100) / 100 })];
  }
  return [];
}

function safeAreaSuggestion(document: DesignDocument, element: DesignElement): DesignCritiqueCommand[] {
  const page = document.pages.find((candidate) => candidate.id === element.pageId) ?? document.pages[0];
  const safeArea = page ? safeAreaForPage(page) : undefined;
  if (!safeArea) return [];
  if (element.width > safeArea.width || element.height > safeArea.height) return [];
  const x = clamp(element.x, safeArea.x, safeArea.x + safeArea.width - element.width);
  const y = clamp(element.y, safeArea.y, safeArea.y + safeArea.height - element.height);
  const patch: Record<string, unknown> = {};
  if (Math.abs(x - element.x) > 0.01) patch.x = Math.round(x * 100) / 100;
  if (Math.abs(y - element.y) > 0.01) patch.y = Math.round(y * 100) / 100;
  return Object.keys(patch).length ? [elementUpdate(element.id, patch)] : [];
}

function autoLayoutOverflowSuggestion(document: DesignDocument, layout: DesignElement, overflowPx: number): DesignCritiqueCommand[] {
  if (layout.type !== 'layout') return [];
  const frame = getPageFrame(document, layout.pageId);
  const width = Math.min(frame.width - layout.x, layout.width + overflowPx + 4);
  const height = Math.min(frame.height - layout.y, layout.height + overflowPx + 4);
  const patch: Record<string, unknown> = {};
  if (width > layout.width + 1) patch.width = Math.round(width * 100) / 100;
  if (height > layout.height + 1) patch.height = Math.round(height * 100) / 100;
  return Object.keys(patch).length ? [elementUpdate(layout.id, patch)] : [];
}

function critiqueSeverity(code: string, fallback: 'error' | 'warning'): 'error' | 'warning' {
  if (code === 'TEXT_OVERFLOW' || code === 'MISSING_ASSET' || code === 'LOW_CONTRAST') return 'error';
  if (code === 'OUT_OF_BOUNDS' || code === 'OUTSIDE_SAFE_AREA') return 'error';
  return fallback;
}

export function critiqueDocument(document: DesignDocument, validationIssues: readonly StructuralValidationIssueInput[]): DesignCritiqueReport {
  const findings: DesignCritiqueFinding[] = [];
  const seen = new Set<string>();
  const byId = new Map(document.elements.map((element) => [element.id, element]));

  for (const issue of validationIssues) {
    const key = `${issue.code}:${issue.elementId ?? ''}:${issue.otherElementId ?? ''}:${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const element = issue.elementId ? byId.get(issue.elementId) : undefined;
    const otherElement = issue.otherElementId ? byId.get(issue.otherElementId) : undefined;
    let suggestions: DesignCritiqueCommand[] = [];
    if (issue.code === 'OUT_OF_BOUNDS' && element) suggestions = outOfBoundsSuggestion(document, element);
    if (issue.code === 'TEXT_OVERFLOW' && element?.type === 'text') suggestions = textOverflowSuggestion(document, element);
    if (issue.code === 'LOW_CONTRAST' && element?.type === 'text') suggestions = lowContrastSuggestion(document, element);
    if (issue.code === 'OVERLAPPING_ELEMENTS' && element && otherElement) suggestions = overlapSuggestion(document, element, otherElement);
    if (issue.code === 'OUTSIDE_SAFE_AREA' && element) suggestions = safeAreaSuggestion(document, element);
    if (issue.code === 'AUTO_LAYOUT_OVERFLOW' && otherElement) suggestions = autoLayoutOverflowSuggestion(document, otherElement, issue.overflowPx ?? 0);
    findings.push({
      id: `${issue.code.toLowerCase().replace(/_/g, '-')}:${issue.elementId ?? 'document'}${issue.otherElementId ? `:${issue.otherElementId}` : ''}`,
      code: issue.code,
      severity: critiqueSeverity(issue.code, issue.severity),
      elementId: issue.elementId,
      otherElementId: issue.otherElementId,
      message: issue.message,
      source: 'structural',
      evidence: issue.overflowPx === undefined ? undefined : { overflowPx: issue.overflowPx },
      suggestions,
    });
  }

  const errorCount = findings.filter((finding) => finding.severity === 'error').length;
  const warningCount = findings.length - errorCount;
  return {
    passed: errorCount === 0,
    findings,
    summary: {
      errorCount,
      warningCount,
      suggestionCount: findings.reduce((total, finding) => total + finding.suggestions.length, 0),
    },
  };
}
