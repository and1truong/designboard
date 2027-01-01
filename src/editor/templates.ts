import { createEmptyDocument, validateDocument, type DesignDocument, type ShapeElement, type TextElement } from './models/document';

export type TemplateId = 'blank' | 'promo' | 'quote' | 'product';

export const templateLabels: Record<TemplateId, string> = {
  blank: 'Blank canvas',
  promo: 'Promo poster',
  quote: 'Quote card',
  product: 'Product showcase',
};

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
    tags: [] as string[],
  };
}

function shape(input: Partial<ShapeElement> & Pick<ShapeElement, 'id' | 'type' | 'x' | 'y' | 'width' | 'height'>): ShapeElement {
  return {
    ...base(input.id, input.x, input.y, input.width, input.height),
    fill: '#6366F1',
    stroke: '#4F46E5',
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


export type TemplateVariables = Record<string, string>;

const templateDefaults: Record<Exclude<TemplateId, 'blank'>, TemplateVariables> = {
  promo: {
    eyebrow: 'LIMITED TIME OFFER',
    headline: 'SUMMER SALE',
    subcopy: 'Up to 70% off selected products',
    cta: 'SHOP NOW',
  },
  quote: {
    quote: 'Design is intelligence made visible.',
    author: 'Alina Wheeler',
  },
  product: {
    title: 'New Collection',
    price: 'From $49',
    cta: 'SHOP THE COLLECTION',
  },
};

function replaceTokens(value: string, variables: TemplateVariables): string {
  return value.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (match, key) => variables[key] ?? match);
}

export function applyTemplateVariables(document: DesignDocument, variables: TemplateVariables): DesignDocument {
  for (const element of document.elements) {
    if (element.type === 'text') element.content = replaceTokens(element.content, variables);
    if (element.name) element.name = replaceTokens(element.name, variables);
    if (element.description) element.description = replaceTokens(element.description, variables);
  }
  return validateDocument(document);
}

function promoTemplate(width: number, height: number, name: string): DesignDocument {
  const document = createEmptyDocument(width, height, name);
  document.background = '#111827';
  document.elements = [
    shape({ id: 'template_background', type: 'rectangle', x: 0, y: 0, width, height, fill: '#111827', stroke: '#111827', locked: true, role: 'background', name: 'Poster background', tags: ['template'] }),
    shape({ id: 'template_accent', type: 'ellipse', x: width * 0.68, y: height * 0.08, width: width * 0.24, height: width * 0.24, fill: '#F59E0B', stroke: '#F59E0B', opacity: 0.9, role: 'decoration', name: 'Accent glow', tags: ['template'] }),
    text({ id: 'template_eyebrow', x: width * 0.12, y: height * 0.2, width: width * 0.76, height: height * 0.045, content: '{{eyebrow}}', fontSize: height * 0.026, fontWeight: 800, color: '#F59E0B', align: 'center', role: 'subheadline', name: 'Offer eyebrow', tags: ['template', 'promotion'] }),
    text({ id: 'template_headline', x: width * 0.08, y: height * 0.34, width: width * 0.84, height: height * 0.16, content: '{{headline}}', fontSize: height * 0.105, fontWeight: 900, color: '#FFFFFF', align: 'center', lineHeight: 1, role: 'headline', name: 'Sale headline', tags: ['template', 'promotion'] }),
    text({ id: 'template_subcopy', x: width * 0.18, y: height * 0.55, width: width * 0.64, height: height * 0.08, content: '{{subcopy}}', fontSize: height * 0.033, fontWeight: 500, color: '#CBD5E1', align: 'center', role: 'body', name: 'Sale details', tags: ['template'] }),
    shape({ id: 'template_cta_bg', type: 'rectangle', x: width * 0.34, y: height * 0.72, width: width * 0.32, height: height * 0.085, fill: '#6366F1', stroke: '#6366F1', radius: height * 0.04, role: 'cta', name: 'CTA background', tags: ['template'] }),
    text({ id: 'template_cta', x: width * 0.34, y: height * 0.74, width: width * 0.32, height: height * 0.045, content: '{{cta}}', fontSize: height * 0.026, fontWeight: 800, color: '#FFFFFF', align: 'center', role: 'cta', name: 'CTA label', tags: ['template'] }),
  ];
  return validateDocument(document);
}

function quoteTemplate(width: number, height: number, name: string): DesignDocument {
  const document = createEmptyDocument(width, height, name);
  document.background = '#F8FAFC';
  document.elements = [
    shape({ id: 'template_background', type: 'rectangle', x: 0, y: 0, width, height, fill: '#F8FAFC', stroke: '#F8FAFC', locked: true, role: 'background', name: 'Card background', tags: ['template'] }),
    text({ id: 'template_quote_mark', x: width * 0.08, y: height * 0.07, width: width * 0.22, height: height * 0.2, content: '“', fontSize: height * 0.2, fontWeight: 900, color: '#C7D2FE', role: 'decoration', name: 'Quote mark', tags: ['template'] }),
    text({ id: 'template_quote', x: width * 0.14, y: height * 0.3, width: width * 0.72, height: height * 0.26, content: '{{quote}}', fontSize: height * 0.055, fontWeight: 800, color: '#111827', lineHeight: 1.15, role: 'headline', name: 'Quote text', tags: ['template', 'quote'] }),
    shape({ id: 'template_rule', type: 'rectangle', x: width * 0.14, y: height * 0.64, width: width * 0.16, height: Math.max(4, height * 0.006), fill: '#6366F1', stroke: '#6366F1', radius: 3, role: 'decoration', name: 'Divider', tags: ['template'] }),
    text({ id: 'template_author', x: width * 0.14, y: height * 0.69, width: width * 0.5, height: height * 0.06, content: '{{author}}', fontSize: height * 0.026, fontWeight: 700, color: '#4F46E5', role: 'body', name: 'Author', tags: ['template'] }),
  ];
  return validateDocument(document);
}

function productTemplate(width: number, height: number, name: string): DesignDocument {
  const document = createEmptyDocument(width, height, name);
  document.background = '#FFFFFF';
  document.elements = [
    shape({ id: 'template_background', type: 'rectangle', x: 0, y: 0, width, height, fill: '#FFFFFF', stroke: '#FFFFFF', locked: true, role: 'background', name: 'Product background', tags: ['template'] }),
    shape({ id: 'template_product_frame', type: 'rectangle', x: width * 0.1, y: height * 0.09, width: width * 0.8, height: height * 0.48, fill: '#EEF2FF', stroke: '#C7D2FE', strokeWidth: 2, radius: width * 0.04, role: 'image', name: 'Product image placeholder', description: 'Replace this placeholder with a product image', tags: ['template', 'placeholder'] }),
    text({ id: 'template_product_hint', x: width * 0.2, y: height * 0.29, width: width * 0.6, height: height * 0.07, content: 'DROP PRODUCT IMAGE HERE', fontSize: height * 0.025, fontWeight: 800, color: '#6366F1', align: 'center', role: 'image', name: 'Image instruction', tags: ['template'] }),
    text({ id: 'template_title', x: width * 0.1, y: height * 0.64, width: width * 0.8, height: height * 0.085, content: '{{title}}', fontSize: height * 0.06, fontWeight: 900, color: '#111827', align: 'center', role: 'headline', name: 'Product headline', tags: ['template'] }),
    text({ id: 'template_price', x: width * 0.1, y: height * 0.75, width: width * 0.8, height: height * 0.06, content: '{{price}}', fontSize: height * 0.035, fontWeight: 800, color: '#4F46E5', align: 'center', role: 'subheadline', name: 'Price', tags: ['template'] }),
    text({ id: 'template_cta', x: width * 0.1, y: height * 0.85, width: width * 0.8, height: height * 0.045, content: '{{cta}}', fontSize: height * 0.023, fontWeight: 800, color: '#64748B', align: 'center', role: 'cta', name: 'CTA', tags: ['template'] }),
  ];
  return validateDocument(document);
}

export function createTemplateDocument(template: TemplateId, width = 1080, height = 1080, variables: TemplateVariables = {}): DesignDocument {
  if (template === 'promo') return applyTemplateVariables(promoTemplate(width, height, 'Promo Poster'), { ...templateDefaults.promo, ...variables });
  if (template === 'quote') return applyTemplateVariables(quoteTemplate(width, height, 'Quote Card'), { ...templateDefaults.quote, ...variables });
  if (template === 'product') return applyTemplateVariables(productTemplate(width, height, 'Product Showcase'), { ...templateDefaults.product, ...variables });
  if (template === 'blank') return createEmptyDocument(width, height, 'Untitled Design');
  throw new Error(`Unknown template: ${template}`);
}
