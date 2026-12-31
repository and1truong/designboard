import { createEmptyDocument, validateDocument, type DesignDocument, type ShapeElement, type TextElement } from './models/document';

export interface DesignGenerationInput {
  prompt: string;
  width?: number;
  height?: number;
  name?: string;
}

export type DesignGenerationKind = 'promo' | 'quote' | 'product' | 'event';

export type NormalizedDesignGenerationInput = DesignGenerationInput & {
  prompt: string;
  width: number;
  height: number;
};

export interface DesignProviderDraft {
  document: DesignDocument;
  metadata?: {
    kind?: DesignGenerationKind;
    palette?: string;
    headline?: string;
  };
}

export interface DesignQualityIssue {
  code: 'OUT_OF_BOUNDS' | 'TEXT_OVERFLOW' | 'MISSING_TEXT' | 'MISSING_SEMANTIC_ROLES' | 'LIMITED_EDITABILITY' | 'LOW_CONTRAST' | 'TEXT_OVERLAP';
  severity: 'error' | 'warning';
  elementId?: string;
  otherElementId?: string;
  message: string;
  details?: Record<string, string | number | boolean | undefined>;
}

export interface DesignQualityReport {
  passed: boolean;
  issues: DesignQualityIssue[];
}

export interface DesignGenerationFeedback {
  round: number;
  issues: DesignQualityIssue[];
  previousDocument: DesignDocument;
}

export interface DesignGenerationProvider {
  id: string;
  generate(input: NormalizedDesignGenerationInput): DesignProviderDraft;
  revise?(input: NormalizedDesignGenerationInput, feedback: DesignGenerationFeedback): DesignProviderDraft | undefined;
}

export interface DesignGenerationOptions {
  provider?: DesignGenerationProvider;
  maxRounds?: number;
}

export interface DesignGenerationResult {
  document: DesignDocument;
  summary: {
    prompt: string;
    kind: DesignGenerationKind;
    palette: string;
    headline: string;
    editableElements: number;
    provider: string;
    quality: {
      passed: boolean;
      rounds: number;
      maxRounds: number;
      issues: DesignQualityIssue[];
      repairActions: string[];
      attempts: Array<{ round: number; passed: boolean; issueCodes: string[] }>;
    };
  };
}

type RuleBasedGenerationResult = {
  document: DesignDocument;
  summary: {
    prompt: string;
    kind: DesignGenerationKind;
    palette: string;
    headline: string;
    editableElements: number;
  };
};

type Palette = {
  id: string;
  background: string;
  surface: string;
  accent: string;
  accentText: string;
  text: string;
  muted: string;
};

const palettes: Palette[] = [
  { id: 'tech', background: '#0F172A', surface: '#1E293B', accent: '#38BDF8', accentText: '#082F49', text: '#F8FAFC', muted: '#CBD5E1' },
  { id: 'nature', background: '#F0FDF4', surface: '#DCFCE7', accent: '#16A34A', accentText: '#FFFFFF', text: '#14532D', muted: '#4D7C0F' },
  { id: 'playful', background: '#FFF1F2', surface: '#FFE4E6', accent: '#F43F5E', accentText: '#FFFFFF', text: '#881337', muted: '#9F1239' },
  { id: 'luxury', background: '#111827', surface: '#1F2937', accent: '#F59E0B', accentText: '#111827', text: '#F9FAFB', muted: '#D1D5DB' },
  { id: 'minimal', background: '#FFFFFF', surface: '#F1F5F9', accent: '#6366F1', accentText: '#FFFFFF', text: '#111827', muted: '#64748B' },
];

function base(id: string, x: number, y: number, width: number, height: number) {
  return {
    id,
    x,
    y,
    width,
    height,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    locked: false,
    visible: true,
    tags: ['generated'],
  };
}

function shape(input: Partial<ShapeElement> & Pick<ShapeElement, 'id' | 'type' | 'x' | 'y' | 'width' | 'height'>): ShapeElement {
  return {
    ...base(input.id, input.x, input.y, input.width, input.height),
    fill: '#6366F1',
    stroke: '#6366F1',
    strokeWidth: 0,
    radius: 0,
    ...input,
  } as ShapeElement;
}

function text(input: Partial<TextElement> & Pick<TextElement, 'id' | 'x' | 'y' | 'width' | 'height' | 'content'>): TextElement {
  return {
    ...base(input.id, input.x, input.y, input.width, input.height),
    type: 'text',
    fontFamily: 'Inter',
    fontSize: 48,
    fontWeight: 500,
    color: '#111827',
    align: 'left',
    lineHeight: 1.2,
    fontStyle: 'normal',
    underline: false,
    letterSpacing: 0,
    styleRanges: [],
    ...input,
  } as TextElement;
}


function fitFontSize(content: string, width: number, height: number, preferredSize: number, lineHeight = 1.2): number {
  for (let size = preferredSize; size >= 10; size -= 1) {
    const averageGlyphWidth = size * 0.56;
    const charsPerLine = Math.max(1, Math.floor(width / averageGlyphWidth));
    const lines = Math.ceil(content.length / charsPerLine);
    if (lines * size * lineHeight <= height + 1) return size;
  }
  return 10;
}

export function generationMetadataFallback(prompt: string): { palette: string; headline: string } {
  return { palette: detectPalette(prompt).id, headline: promptContent(prompt).headline };
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function truncateWords(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const shortened = value.slice(0, maxChars + 1);
  return shortened.slice(0, Math.max(0, shortened.lastIndexOf(' '))).trim() || value.slice(0, maxChars).trim();
}

function promptContent(prompt: string): { headline: string; detail: string } {
  const compact = normalizeWhitespace(prompt);
  const sentences = compact.split(/(?<=[.!?])\s+|\s+[–—-]\s+/).map((part) => part.trim()).filter(Boolean);
  let headline = sentences[0] ?? compact;
  headline = headline.replace(/^(please\s+)?(generate|create|design|make|thiết kế|tạo|làm)\s+(?:(?:a|an|one|một|1)\s+)?(?:[\p{L}\p{N}-]+\s+){0,3}?(poster|design|banner|card|graphic)\s+(?:for|about|cho|về)\s+/iu, '').trim();
  headline = headline.replace(/^(please\s+)?(generate|create|design|make|thiết kế|tạo|làm)\s+(a|an|one|một|1)?\s*/i, '').trim();
  headline = headline.replace(/^(poster|design|banner|card|graphic)\s+(for|about|cho|về)\s+/i, '').trim();
  headline = headline.replace(/[.!?]+$/, '').trim();
  if (!headline) headline = 'Generated design';
  headline = truncateWords(headline, 52);
  const detail = normalizeWhitespace(sentences.slice(1).join(' ')) || `A clean editable layout generated from: ${truncateWords(compact, 110)}`;
  return { headline, detail: truncateWords(detail, 128) };
}

function detectKind(prompt: string): DesignGenerationKind {
  const lower = prompt.toLowerCase();
  if (/\b(quote|inspiration|motivation|trích dẫn|câu nói)\b/.test(lower)) return 'quote';
  if (/\b(product|shop|store|collection|sản phẩm|cửa hàng|bộ sưu tập)\b/.test(lower)) return 'product';
  if (/\b(event|workshop|webinar|concert|sự kiện|hội thảo)\b/.test(lower)) return 'event';
  return 'promo';
}

function detectPalette(prompt: string): Palette {
  const lower = prompt.toLowerCase();
  if (/\b(luxury|premium|gold|elegant|sang trọng|cao cấp)\b/.test(lower)) return palettes.find((palette) => palette.id === 'luxury')!;
  if (/\b(nature|eco|green|organic|thiên nhiên|xanh lá)\b/.test(lower)) return palettes.find((palette) => palette.id === 'nature')!;
  if (/\b(playful|kids|fun|pink|vui|trẻ em)\b/.test(lower)) return palettes.find((palette) => palette.id === 'playful')!;
  if (/\b(minimal|clean|white|tối giản|trắng)\b/.test(lower)) return palettes.find((palette) => palette.id === 'minimal')!;
  return palettes[0];
}

function pageBackground(document: DesignDocument, palette: Palette): ShapeElement {
  return shape({
    id: 'generated_background',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: document.width,
    height: document.height,
    fill: palette.background,
    stroke: palette.background,
    locked: true,
    role: 'background',
    name: 'Generated background',
    description: 'Editable generated artboard background',
  });
}

function finish(document: DesignDocument, prompt: string, kind: DesignGenerationKind, palette: Palette, headline: string): RuleBasedGenerationResult {
  document.elements.forEach((element) => {
    element.tags = Array.from(new Set([...element.tags, 'editable-generation', kind]));
  });
  return {
    document: validateDocument(document),
    summary: {
      prompt,
      kind,
      palette: palette.id,
      headline,
      editableElements: document.elements.length,
    },
  };
}

function promoDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): RuleBasedGenerationResult {
  const { width, height } = input;
  const document = createEmptyDocument(width, height, input.name ?? 'Generated Promo');
  document.background = palette.background;
  const { headline, detail } = promptContent(input.prompt);
  const unit = Math.min(width, height);
  const cta = /register|event|workshop|webinar|sự kiện|hội thảo/i.test(input.prompt) ? 'REGISTER NOW' : /shop|product|store|mua|shop/i.test(input.prompt) ? 'SHOP NOW' : 'LEARN MORE';
  document.elements = [
    pageBackground(document, palette),
    shape({ id: 'generated_accent_orb', type: 'ellipse', x: width * 0.68, y: height * 0.07, width: unit * 0.24, height: unit * 0.24, fill: palette.accent, stroke: palette.accent, opacity: 0.34, role: 'decoration', name: 'Accent glow' }),
    shape({ id: 'generated_accent_ring', type: 'ellipse', x: width * 0.04, y: height * 0.68, width: unit * 0.22, height: unit * 0.22, fill: palette.surface, stroke: palette.accent, strokeWidth: Math.max(2, unit * 0.006), opacity: 0.6, role: 'decoration', name: 'Accent ring' }),
    text({ id: 'generated_eyebrow', x: width * 0.1, y: height * 0.18, width: width * 0.8, height: height * 0.045, content: 'NEW GENERATED DESIGN', fontSize: unit * 0.026, fontWeight: 800, color: palette.accent, align: 'center', role: 'subheadline', name: 'Eyebrow label' }),
    text({ id: 'generated_headline', x: width * 0.08, y: height * 0.29, width: width * 0.84, height: height * 0.22, content: headline.toUpperCase(), fontSize: fitFontSize(headline.toUpperCase(), width * 0.84, height * 0.22, unit * 0.095, 1), fontWeight: 900, color: palette.text, align: 'center', lineHeight: 1, role: 'headline', name: 'Generated headline', description: `Headline extracted from prompt: ${input.prompt}` }),
    text({ id: 'generated_subcopy', x: width * 0.16, y: height * 0.55, width: width * 0.68, height: height * 0.1, content: detail, fontSize: fitFontSize(detail, width * 0.68, height * 0.1, unit * 0.031), fontWeight: 500, color: palette.muted, align: 'center', role: 'body', name: 'Generated supporting copy' }),
    shape({ id: 'generated_cta_bg', type: 'rectangle', x: width * 0.32, y: height * 0.74, width: width * 0.36, height: height * 0.082, fill: palette.accent, stroke: palette.accent, radius: height * 0.04, role: 'cta', name: 'CTA background' }),
    text({ id: 'generated_cta', x: width * 0.32, y: height * 0.762, width: width * 0.36, height: height * 0.044, content: cta, fontSize: unit * 0.025, fontWeight: 900, color: palette.accentText, align: 'center', role: 'cta', name: 'CTA label' }),
  ];
  document.name = input.name ?? `${truncateWords(headline, 44)} Promo`;
  return finish(document, input.prompt, 'promo', palette, headline);
}

function quoteDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): RuleBasedGenerationResult {
  const { width, height } = input;
  const document = createEmptyDocument(width, height, input.name ?? 'Generated Quote');
  document.background = palette.background;
  const { headline } = promptContent(input.prompt);
  document.elements = [
    pageBackground(document, palette),
    shape({ id: 'generated_card', type: 'rectangle', x: width * 0.07, y: height * 0.09, width: width * 0.86, height: height * 0.78, fill: palette.surface, stroke: palette.surface, radius: unitRadius(width, height, 0.04), role: 'decoration', name: 'Quote card' }),
    text({ id: 'generated_quote_mark', x: width * 0.12, y: height * 0.1, width: width * 0.2, height: height * 0.2, content: '“', fontSize: Math.min(width, height) * 0.22, fontWeight: 900, color: palette.accent, role: 'decoration', name: 'Quote mark' }),
    text({ id: 'generated_quote', x: width * 0.14, y: height * 0.32, width: width * 0.72, height: height * 0.28, content: headline, fontSize: fitFontSize(headline, width * 0.72, height * 0.28, Math.min(width, height) * 0.055, 1.12), fontWeight: 800, color: palette.text, lineHeight: 1.12, role: 'headline', name: 'Generated quote' }),
    shape({ id: 'generated_rule', type: 'rectangle', x: width * 0.14, y: height * 0.67, width: width * 0.18, height: Math.max(4, height * 0.007), fill: palette.accent, stroke: palette.accent, radius: 4, role: 'decoration', name: 'Quote divider' }),
    text({ id: 'generated_author', x: width * 0.14, y: height * 0.72, width: width * 0.5, height: height * 0.055, content: 'Generated with Wriven Studio', fontSize: Math.min(width, height) * 0.025, fontWeight: 700, color: palette.accent, role: 'body', name: 'Quote attribution' }),
  ];
  document.name = input.name ?? `${truncateWords(headline, 44)} Quote`;
  return finish(document, input.prompt, 'quote', palette, headline);
}

function productDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): RuleBasedGenerationResult {
  const { width, height } = input;
  const document = createEmptyDocument(width, height, input.name ?? 'Generated Product');
  document.background = palette.background;
  const { headline, detail } = promptContent(input.prompt);
  document.elements = [
    pageBackground(document, palette),
    shape({ id: 'generated_product_frame', type: 'rectangle', x: width * 0.1, y: height * 0.08, width: width * 0.8, height: height * 0.46, fill: palette.surface, stroke: palette.accent, strokeWidth: Math.max(2, height * 0.004), radius: width * 0.04, role: 'image', name: 'Product image placeholder', description: 'Replace this generated placeholder with a product image', tags: ['generated', 'placeholder'] }),
    text({ id: 'generated_product_hint', x: width * 0.22, y: height * 0.28, width: width * 0.56, height: height * 0.06, content: 'REPLACE WITH PRODUCT IMAGE', fontSize: Math.min(width, height) * 0.024, fontWeight: 900, color: palette.accent, align: 'center', role: 'image', name: 'Image placeholder hint' }),
    text({ id: 'generated_product_title', x: width * 0.1, y: height * 0.61, width: width * 0.8, height: height * 0.1, content: headline, fontSize: fitFontSize(headline, width * 0.8, height * 0.1, Math.min(width, height) * 0.058), fontWeight: 900, color: palette.text, align: 'center', role: 'headline', name: 'Product headline' }),
    text({ id: 'generated_product_detail', x: width * 0.16, y: height * 0.73, width: width * 0.68, height: height * 0.08, content: detail, fontSize: fitFontSize(detail, width * 0.68, height * 0.08, Math.min(width, height) * 0.028), fontWeight: 600, color: palette.muted, align: 'center', role: 'body', name: 'Product supporting copy' }),
    shape({ id: 'generated_product_cta_bg', type: 'rectangle', x: width * 0.3, y: height * 0.86, width: width * 0.4, height: height * 0.072, fill: palette.accent, stroke: palette.accent, radius: height * 0.035, role: 'cta', name: 'CTA background' }),
    text({ id: 'generated_product_cta', x: width * 0.3, y: height * 0.878, width: width * 0.4, height: height * 0.04, content: 'SHOP NOW', fontSize: Math.min(width, height) * 0.022, fontWeight: 900, color: palette.accentText, align: 'center', role: 'cta', name: 'CTA label' }),
  ];
  document.name = input.name ?? `${truncateWords(headline, 44)} Product`;
  return finish(document, input.prompt, 'product', palette, headline);
}

function eventDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): RuleBasedGenerationResult {
  const promo = promoDocument(input, palette);
  promo.document.elements = promo.document.elements.map((element) => {
    if (element.id === 'generated_eyebrow' && element.type === 'text') element.content = 'UPCOMING EVENT';
    if (element.id === 'generated_cta' && element.type === 'text') element.content = 'REGISTER NOW';
    return element;
  });
  promo.summary.kind = 'event';
  return { ...promo, document: validateDocument(promo.document) };
}

function unitRadius(width: number, height: number, ratio: number): number {
  return Math.min(width, height) * ratio;
}

export function normalizeGenerationInput(input: DesignGenerationInput): NormalizedDesignGenerationInput {
  const prompt = normalizeWhitespace(input.prompt);
  if (!prompt) throw new Error('Prompt is required');
  const width = Math.round(input.width ?? 1080);
  const height = Math.round(input.height ?? 1080);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 100 || height < 100 || width > 4096 || height > 4096) {
    throw new Error('Generated design dimensions must be between 100 and 4096 px');
  }
  return { ...input, prompt, width, height };
}

function generateRuleBasedDesign(input: NormalizedDesignGenerationInput): RuleBasedGenerationResult {
  const palette = detectPalette(input.prompt);
  const kind = detectKind(input.prompt);
  if (kind === 'quote') return quoteDocument(input, palette);
  if (kind === 'product') return productDocument(input, palette);
  if (kind === 'event') return eventDocument(input, palette);
  return promoDocument(input, palette);
}

function luminance(hex: string): number {
  const raw = hex.replace('#', '');
  const expanded = raw.length === 3 || raw.length === 4 ? raw.split('').map((char) => char + char).join('') : raw;
  const channels = [0, 2, 4].map((index) => Number.parseInt(expanded.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function requiredTextHeight(element: TextElement): number {
  const averageGlyphWidth = element.fontSize * 0.56;
  const charsPerLine = Math.max(1, Math.floor(element.width / averageGlyphWidth));
  const lines = Math.ceil(element.content.length / charsPerLine);
  return lines * element.fontSize * element.lineHeight;
}

function effectiveTextBackground(document: DesignDocument, element: TextElement): string {
  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const elementIndex = document.elements.findIndex((item) => item.id === element.id);
  for (let index = elementIndex - 1; index >= 0; index -= 1) {
    const candidate = document.elements[index];
    if (!candidate.visible || candidate.pageId !== element.pageId || candidate.type === 'text') continue;
    const containsCenter = candidate.x <= centerX && centerX <= candidate.x + candidate.width && candidate.y <= centerY && centerY <= candidate.y + candidate.height;
    if (containsCenter && 'fill' in candidate) return candidate.fill;
  }
  return document.background;
}

function overlapRatio(first: { x: number; y: number; width: number; height: number }, second: { x: number; y: number; width: number; height: number }): number {
  const width = Math.max(0, Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x));
  const height = Math.max(0, Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y));
  const area = width * height;
  if (!area) return 0;
  return area / Math.min(first.width * first.height, second.width * second.height);
}

export function evaluateGeneratedDesign(document: DesignDocument): DesignQualityReport {
  const issues: DesignQualityIssue[] = [];
  const visible = document.elements.filter((element) => element.visible);
  const editable = visible.filter((element) => !element.locked);
  const texts = visible.filter((element): element is TextElement => element.type === 'text');

  if (!texts.length) {
    issues.push({ code: 'MISSING_TEXT', severity: 'error', message: 'Generated design has no editable text element' });
  }
  if (!texts.some((element) => ['headline', 'subheadline', 'body', 'cta'].includes(element.role ?? ''))) {
    issues.push({ code: 'MISSING_SEMANTIC_ROLES', severity: 'error', message: 'Generated design has no semantic text role such as headline, body, or CTA' });
  }
  if (editable.length < 2) {
    issues.push({ code: 'LIMITED_EDITABILITY', severity: 'error', message: 'Generated design has fewer than two visible unlocked editable elements' });
  }

  for (const element of visible) {
    if (element.x < 0 || element.y < 0 || element.x + element.width > document.width || element.y + element.height > document.height) {
      issues.push({
        code: 'OUT_OF_BOUNDS',
        severity: 'error',
        elementId: element.id,
        message: `${element.name ?? element.id} extends beyond the generated artboard`,
      });
    }
  }

  for (const element of texts) {
    const overflow = requiredTextHeight(element) - element.height;
    if (overflow > 1) {
      issues.push({
        code: 'TEXT_OVERFLOW',
        severity: 'error',
        elementId: element.id,
        message: `${element.name ?? element.id} may overflow vertically by ${Math.ceil(overflow)}px`,
      });
    }

    const background = effectiveTextBackground(document, element);
    const contrast = contrastRatio(element.color, background);
    if (contrast < 3) {
      issues.push({
        code: 'LOW_CONTRAST',
        severity: 'error',
        elementId: element.id,
        message: `${element.name ?? element.id} contrast is ${contrast.toFixed(2)}:1 against its generated backing`,
      });
    }
  }

  const meaningfulTexts = texts.filter((element) => element.role !== 'decoration');
  for (let index = 0; index < meaningfulTexts.length; index += 1) {
    for (let otherIndex = index + 1; otherIndex < meaningfulTexts.length; otherIndex += 1) {
      const first = meaningfulTexts[index];
      const second = meaningfulTexts[otherIndex];
      if (first.pageId !== second.pageId) continue;
      if (overlapRatio(first, second) > 0.12) {
        issues.push({
          code: 'TEXT_OVERLAP',
          severity: 'warning',
          elementId: first.id,
          otherElementId: second.id,
          message: `${first.name ?? first.id} overlaps ${second.name ?? second.id}`,
        });
      }
    }
  }

  return { passed: !issues.some((issue) => issue.severity === 'error'), issues };
}

export function repairGeneratedDocument(document: DesignDocument, issues: DesignQualityIssue[]): { document: DesignDocument; actions: string[] } {
  const repaired = structuredClone(document);
  const actions: string[] = [];
  const pushAction = (action: string) => {
    if (!actions.includes(action)) actions.push(action);
  };

  for (const issue of issues) {
    const element = issue.elementId ? repaired.elements.find((item) => item.id === issue.elementId) : undefined;
    if (!element) continue;

    if (issue.code === 'OUT_OF_BOUNDS') {
      element.width = Math.max(1, Math.min(element.width, repaired.width));
      element.height = Math.max(1, Math.min(element.height, repaired.height));
      element.x = Math.max(0, Math.min(element.x, repaired.width - element.width));
      element.y = Math.max(0, Math.min(element.y, repaired.height - element.height));
      pushAction(`clamped ${element.name ?? element.id} inside the artboard`);
    }

    if (issue.code === 'TEXT_OVERFLOW' && element.type === 'text') {
      const nextSize = fitFontSize(element.content, element.width, element.height, Math.max(10, element.fontSize - 1), element.lineHeight);
      if (nextSize < element.fontSize) {
        element.fontSize = nextSize;
        pushAction(`reduced ${element.name ?? element.id} font size to fit`);
      }
      const required = requiredTextHeight(element);
      if (required > element.height + 1 && element.y + required <= repaired.height) {
        element.height = Math.ceil(required + 1);
        pushAction(`expanded ${element.name ?? element.id} text box to fit`);
      }
    }

    if (issue.code === 'LOW_CONTRAST' && element.type === 'text') {
      const background = effectiveTextBackground(repaired, element);
      const dark = '#111827';
      const light = '#F8FAFC';
      const next = contrastRatio(dark, background) >= contrastRatio(light, background) ? dark : light;
      if (contrastRatio(next, background) > contrastRatio(element.color, background)) {
        element.color = next;
        pushAction(`adjusted ${element.name ?? element.id} text color for contrast`);
      }
    }
  }

  return { document: validateDocument(repaired), actions };
}

export function prepareGenerationCandidate(draft: DesignProviderDraft, kind: DesignGenerationKind): DesignDocument {
  const candidate = validateDocument(structuredClone(draft.document));
  candidate.elements.forEach((element) => {
    element.tags = Array.from(new Set([...element.tags, 'editable-generation', kind]));
  });
  return validateDocument(candidate);
}

export const offlineRuleBasedDesignProvider: DesignGenerationProvider = {
  id: 'offline-rules-v1',
  generate(input) {
    const generated = generateRuleBasedDesign(input);
    return {
      document: generated.document,
      metadata: {
        kind: generated.summary.kind,
        palette: generated.summary.palette,
        headline: generated.summary.headline,
      },
    };
  },
};

export function generateEditableDesign(input: DesignGenerationInput, options: DesignGenerationOptions = {}): DesignGenerationResult {
  const normalized = normalizeGenerationInput(input);
  const provider = options.provider ?? offlineRuleBasedDesignProvider;
  const maxRounds = Math.max(1, Math.min(5, Math.round(options.maxRounds ?? 3)));
  const repairActions: string[] = [];
  const attempts: Array<{ round: number; passed: boolean; issueCodes: string[] }> = [];
  let metadata: DesignProviderDraft['metadata'] = {};
  let lastDocument: DesignDocument | undefined;
  let lastReport: DesignQualityReport | undefined;

  for (let round = 1; round <= maxRounds; round += 1) {
    let draft: DesignProviderDraft | undefined;
    if (round === 1) {
      draft = provider.generate(normalized);
    } else if (lastDocument && lastReport) {
      const feedback: DesignGenerationFeedback = { round: round - 1, issues: lastReport.issues, previousDocument: lastDocument };
      draft = provider.revise?.(normalized, feedback);
      if (!draft) {
        const repaired = repairGeneratedDocument(lastDocument, lastReport.issues);
        repairActions.push(...repaired.actions.filter((action) => !repairActions.includes(action)));
        draft = { document: repaired.document, metadata };
      }
    }
    if (!draft) break;

    metadata = { ...metadata, ...draft.metadata };
    const kind = metadata.kind ?? 'promo';
    const candidate = prepareGenerationCandidate(draft, kind);
    const report = evaluateGeneratedDesign(candidate);
    attempts.push({ round, passed: report.passed, issueCodes: report.issues.map((issue) => issue.code) });
    if (report.passed) {
      return {
        document: candidate,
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

  const blocking = lastReport?.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.code).join(', ') || 'unknown quality failure';
  throw new Error(`Generated design did not pass quality evaluation after ${maxRounds} rounds: ${blocking}`);
}
