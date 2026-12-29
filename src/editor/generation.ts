import { createEmptyDocument, validateDocument, type DesignDocument, type ShapeElement, type TextElement } from './models/document';

export interface DesignGenerationInput {
  prompt: string;
  width?: number;
  height?: number;
  name?: string;
}

export interface DesignGenerationResult {
  document: DesignDocument;
  summary: {
    prompt: string;
    kind: 'promo' | 'quote' | 'product' | 'event';
    palette: string;
    headline: string;
    editableElements: number;
  };
}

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

function detectKind(prompt: string): DesignGenerationResult['summary']['kind'] {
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

function finish(document: DesignDocument, prompt: string, kind: DesignGenerationResult['summary']['kind'], palette: Palette, headline: string): DesignGenerationResult {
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

function promoDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): DesignGenerationResult {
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

function quoteDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): DesignGenerationResult {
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

function productDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): DesignGenerationResult {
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

function eventDocument(input: Required<Pick<DesignGenerationInput, 'width' | 'height'>> & DesignGenerationInput, palette: Palette): DesignGenerationResult {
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

export function generateEditableDesign(input: DesignGenerationInput): DesignGenerationResult {
  const prompt = normalizeWhitespace(input.prompt);
  if (!prompt) throw new Error('Prompt is required');
  const width = Math.round(input.width ?? 1080);
  const height = Math.round(input.height ?? 1080);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 100 || height < 100 || width > 4096 || height > 4096) {
    throw new Error('Generated design dimensions must be between 100 and 4096 px');
  }
  const normalized = { ...input, prompt, width, height };
  const palette = detectPalette(prompt);
  const kind = detectKind(prompt);
  if (kind === 'quote') return quoteDocument(normalized, palette);
  if (kind === 'product') return productDocument(normalized, palette);
  if (kind === 'event') return eventDocument(normalized, palette);
  return promoDocument(normalized, palette);
}
