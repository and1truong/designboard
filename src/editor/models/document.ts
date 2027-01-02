import { z } from 'zod';
import { normalizeTextStyleRanges, textStyleRangeSchema } from './textStyles';
import { hexColorSchema, normalizeShapeGradient, shapeGradientSchema } from './paint';
import { imageAdjustmentsSchema, imageMaskSchema } from './imageEdit';
import { vectorPointSchema } from './vector';

export const DOCUMENT_SCHEMA_VERSION = 1;

export type ElementRole =
  | 'headline'
  | 'subheadline'
  | 'body'
  | 'cta'
  | 'logo'
  | 'image'
  | 'background'
  | 'decoration'
  | 'unknown';

const hexColor = hexColorSchema;

const semanticFields = {
  name: z.string().optional(),
  role: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).default([]),
};

export const shadowSchema = z.object({
  color: hexColor.default('#000000'),
  opacity: z.number().min(0).max(1).default(1),
  blur: z.number().min(0).default(12),
  offsetX: z.number().default(0),
  offsetY: z.number().default(6),
});

export const animationPresetSchema = z.enum(['fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom', 'spin']);
export const animationEasingSchema = z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out']);

const animationSchema = z.object({
  preset: animationPresetSchema.default('fade'),
  durationMs: z.number().min(100).max(10000).default(700),
  delayMs: z.number().min(0).max(10000).default(0),
  easing: animationEasingSchema.default('ease-out'),
  loop: z.boolean().default(false),
});

const baseElementSchema = z.object({
  id: z.string().min(1),
  groupId: z.string().min(1).optional(),
  pageId: z.string().min(1).optional(),
  shadow: shadowSchema.optional(),
  animation: animationSchema.optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().min(0),
  height: z.number().min(0),
  rotation: z.number().default(0),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  opacity: z.number().min(0).max(1).default(1),
  locked: z.boolean().default(false),
  visible: z.boolean().default(true),
  componentId: z.string().min(1).optional(),
  componentNodeId: z.string().min(1).optional(),
  componentInstanceId: z.string().min(1).optional(),
  componentOverrides: z.array(z.string().min(1)).max(100).optional(),
  componentOriginX: z.number().optional(),
  componentOriginY: z.number().optional(),
  fillTokenId: z.string().min(1).optional(),
  strokeTokenId: z.string().min(1).optional(),
  colorTokenId: z.string().min(1).optional(),
  textStyleTokenId: z.string().min(1).optional(),
  mask: imageMaskSchema.optional(),
  ...semanticFields,
});

export const textElementSchema = baseElementSchema.extend({
  type: z.literal('text'),
  content: z.string(),
  fontFamily: z.string().default('Inter'),
  fontSize: z.number().positive().default(48),
  fontWeight: z.number().default(400),
  color: hexColor.default('#111827'),
  align: z.enum(['left', 'center', 'right']).default('left'),
  lineHeight: z.number().positive().default(1.2),
  fontStyle: z.enum(['normal', 'italic']).default('normal'),
  underline: z.boolean().default(false),
  letterSpacing: z.number().min(-20).max(100).default(0),
  styleRanges: z.array(textStyleRangeSchema).default([]),
});

export const imageElementSchema = baseElementSchema.extend({
  type: z.literal('image'),
  assetId: z.string().min(1),
  cropX: z.number().min(0).optional(),
  cropY: z.number().min(0).optional(),
  cropWidth: z.number().positive().optional(),
  cropHeight: z.number().positive().optional(),
  panX: z.number().default(0),
  panY: z.number().default(0),
  adjustments: imageAdjustmentsSchema.optional(),
});

export const shapeElementSchema = baseElementSchema.extend({
  type: z.enum(['rectangle', 'ellipse', 'line']),
  fill: hexColor.default('#6366F1'),
  gradient: shapeGradientSchema.optional(),
  stroke: hexColor.default('#111827'),
  strokeWidth: z.number().min(0).default(0),
  strokeOpacity: z.number().min(0).max(1).default(1),
  radius: z.number().min(0).default(0),
});

export const vectorElementSchema = baseElementSchema.extend({
  type: z.literal('vector'),
  points: z.array(vectorPointSchema).min(2).max(200).default([
    { x: 0, y: 0.5 },
    { x: 1, y: 0.5 },
  ]),
  closed: z.boolean().default(false),
  fill: hexColor.default('#6366F1'),
  gradient: shapeGradientSchema.optional(),
  stroke: hexColor.default('#111827'),
  strokeWidth: z.number().min(0).default(0),
  strokeOpacity: z.number().min(0).max(1).default(1),
});

export const layoutPaddingSchema = z.object({
  top: z.number().min(0).max(500).default(16),
  right: z.number().min(0).max(500).default(16),
  bottom: z.number().min(0).max(500).default(16),
  left: z.number().min(0).max(500).default(16),
});

export const layoutChildSchema = z.object({
  id: z.string().min(1),
  mainAxis: z.enum(['fixed', 'fill']).default('fixed'),
  crossAxis: z.enum(['start', 'center', 'end', 'stretch']).optional(),
});

export const layoutElementSchema = baseElementSchema.extend({
  type: z.literal('layout'),
  direction: z.enum(['horizontal', 'vertical']).default('vertical'),
  padding: layoutPaddingSchema.default({ top: 16, right: 16, bottom: 16, left: 16 }),
  gap: z.number().min(0).max(500).default(12),
  justify: z.enum(['start', 'center', 'end', 'space-between']).default('start'),
  align: z.enum(['start', 'center', 'end', 'stretch']).default('start'),
  children: z.array(layoutChildSchema).max(200).default([]),
  fill: hexColor.default('#FFFFFF'),
  fillOpacity: z.number().min(0).max(1).default(0),
  stroke: hexColor.default('#64748B'),
  strokeWidth: z.number().min(0).default(1),
  strokeOpacity: z.number().min(0).max(1).default(0),
});

export const designElementSchema = z.discriminatedUnion('type', [
  textElementSchema,
  imageElementSchema,
  shapeElementSchema,
  vectorElementSchema,
  layoutElementSchema,
]);

export const textStyleTokenValueSchema = z.object({
  fontFamily: z.string().default('Inter'),
  fontSize: z.number().positive().default(48),
  fontWeight: z.number().default(400),
  color: hexColor.optional(),
  lineHeight: z.number().positive().default(1.2),
  fontStyle: z.enum(['normal', 'italic']).default('normal'),
  underline: z.boolean().default(false),
  letterSpacing: z.number().min(-20).max(100).default(0),
});

export const designTokenSchema = z.discriminatedUnion('type', [
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    type: z.literal('color'),
    value: hexColor,
    description: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    type: z.literal('textStyle'),
    value: textStyleTokenValueSchema,
    description: z.string().optional(),
  }),
]);

export const componentDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  x: z.number().default(0),
  y: z.number().default(0),
  width: z.number().min(0).default(0),
  height: z.number().min(0).default(0),
  elements: z.array(designElementSchema).min(1).max(200),
});

export const assetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  mimeType: z.string(),
  dataUrl: z.string().startsWith('data:'),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
});

export const pageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  width: z.number().positive().max(4096).optional(),
  height: z.number().positive().max(4096).optional(),
  background: hexColor.optional(),
  presetId: z.string().min(1).optional(),
  presetVersion: z.string().min(1).optional(),
});

export const designDocumentSchema = z.object({
  id: z.string().min(1),
  version: z.literal(DOCUMENT_SCHEMA_VERSION),
  revision: z.number().int().min(0),
  name: z.string(),
  width: z.number().positive().max(4096),
  height: z.number().positive().max(4096),
  background: hexColor,
  pages: z.array(pageSchema).default([]),
  activePageId: z.string().min(1).optional(),
  assets: z.array(assetSchema).default([]),
  tokens: z.array(designTokenSchema).max(200).default([]),
  components: z.array(componentDefinitionSchema).max(100).default([]),
  elements: z.array(designElementSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type TextElement = z.infer<typeof textElementSchema>;
export type ImageElement = z.infer<typeof imageElementSchema>;
export type ShapeElement = z.infer<typeof shapeElementSchema>;
export type VectorElement = z.infer<typeof vectorElementSchema>;
export type LayoutElement = z.infer<typeof layoutElementSchema>;
export type LayoutChild = z.infer<typeof layoutChildSchema>;
export type LayoutPadding = z.infer<typeof layoutPaddingSchema>;
export type DesignElement = z.infer<typeof designElementSchema>;
export type ElementAnimation = z.infer<typeof animationSchema>;
export type DesignAsset = z.infer<typeof assetSchema>;
export type DesignToken = z.infer<typeof designTokenSchema>;
export type TextStyleTokenValue = z.infer<typeof textStyleTokenValueSchema>;
export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;
export type DesignPage = z.infer<typeof pageSchema>;
export type DesignDocument = z.infer<typeof designDocumentSchema>;

export type ElementPatch = Partial<Omit<TextElement, 'type' | 'id'>> &
  Partial<Omit<ImageElement, 'type' | 'id'>> &
  Partial<Omit<ShapeElement, 'type' | 'id'>> &
  Partial<Omit<VectorElement, 'type' | 'id'>> &
  Partial<Omit<LayoutElement, 'type' | 'id'>>;

// #63: realtime collaboration needs deterministic id generation — every replica
// executing the same validated command at the same revision must produce identical
// ids. While a generator context is active (set by EditorCore around command
// execution), createId/createUniqueId derive ids from the context seed instead of
// crypto randomness. Outside command execution, ids stay cryptographically random.
type IdGeneratorContext = { seed: number; counter: number };
let activeIdGenerator: IdGeneratorContext | undefined;

export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function withIdGenerator<T>(seed: number, run: () => T): T {
  const previous = activeIdGenerator;
  activeIdGenerator = { seed: seed >>> 0, counter: 0 };
  try {
    return run();
  } finally {
    activeIdGenerator = previous;
  }
}

function deterministicId(prefix: string, context: IdGeneratorContext): string {
  context.counter += 1;
  const hash = fnv1a(`${context.seed}:${context.counter}`).toString(16).padStart(8, '0');
  return `${prefix}_${hash}${context.counter.toString(16).padStart(4, '0')}`;
}

export function createId(prefix = 'el'): string {
  if (activeIdGenerator) return deterministicId(prefix, activeIdGenerator);
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  throw new Error('Cryptographically secure random ID generation is unavailable');
}

export function createUniqueId(prefix: string, taken: ReadonlySet<string>): string {
  let id = createId(prefix);
  while (taken.has(id)) id = createId(prefix);
  return id;
}

export function createEmptyDocument(width = 1080, height = 1080, name = 'Untitled Design'): DesignDocument {
  const now = new Date().toISOString();
  return {
    id: createId('design'),
    version: DOCUMENT_SCHEMA_VERSION,
    revision: 0,
    name,
    width,
    height,
    background: '#FFFFFF',
    pages: [{ id: 'page_1', name: 'Page 1' }],
    activePageId: 'page_1',
    assets: [],
    tokens: [],
    components: [],
    elements: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function createStarterDocument(): DesignDocument {
  const doc = createEmptyDocument();
  const background: ShapeElement = {
    id: 'background_welcome',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 1080,
    height: 1080,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    locked: true,
    visible: true,
    fill: '#F8FAFC',
    stroke: '#F8FAFC',
    strokeWidth: 0,
    strokeOpacity: 1,
    radius: 0,
    name: 'Canvas background',
    role: 'background',
    tags: ['starter'],
  };
  const headline: TextElement = {
    id: 'headline_welcome',
    type: 'text',
    x: 140,
    y: 360,
    width: 800,
    height: 120,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    locked: false,
    visible: true,
    content: 'WRIVEN STUDIO',
    fontFamily: 'Inter',
    fontSize: 84,
    fontWeight: 800,
    color: '#111827',
    align: 'center',
    lineHeight: 1.1,
    fontStyle: 'normal',
    underline: false,
    letterSpacing: 0,
    styleRanges: [],
    name: 'Welcome headline',
    role: 'headline',
    description: 'Primary editable headline',
    tags: ['starter', 'editable'],
  };
  const accent: ShapeElement = {
    id: 'accent_welcome',
    type: 'ellipse',
    x: 470,
    y: 250,
    width: 140,
    height: 140,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 0.88,
    locked: false,
    visible: true,
    fill: '#6366F1',
    stroke: '#4F46E5',
    strokeWidth: 0,
    strokeOpacity: 1,
    radius: 0,
    name: 'Accent circle',
    role: 'decoration',
    tags: ['starter'],
  };
  const cta: TextElement = {
    id: 'cta_welcome',
    type: 'text',
    x: 390,
    y: 535,
    width: 300,
    height: 56,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    locked: false,
    visible: true,
    content: 'DOUBLE-CLICK TO EDIT',
    fontFamily: 'Inter',
    fontSize: 24,
    fontWeight: 700,
    color: '#4F46E5',
    align: 'center',
    lineHeight: 1.2,
    fontStyle: 'normal',
    underline: false,
    letterSpacing: 0,
    styleRanges: [],
    name: 'Instruction label',
    role: 'cta',
    tags: ['starter'],
  };
  doc.elements = [background, accent, headline, cta];
  return validateDocument(doc);
}

export function cloneDocument(document: DesignDocument): DesignDocument {
  return structuredClone(document);
}


export const DOCUMENT_COMPLEXITY_LIMITS = Object.freeze({
  elements: 1000,
  pages: 100,
  assets: 100,
  totalAssetBytes: 20 * 1024 * 1024,
  textLength: 20_000,
  styleRangesPerText: 500,
  serializedDocumentBytes: 28 * 1024 * 1024,
});

export interface DocumentComplexityIssue {
  code: string;
  message: string;
  limit: number;
  actual: number;
  elementId?: string;
}

export class DocumentComplexityError extends Error {
  readonly issues: DocumentComplexityIssue[];

  constructor(issues: DocumentComplexityIssue[]) {
    super(`Document complexity limit exceeded: ${issues.map((issue) => issue.message).join('; ')}`);
    this.name = 'DocumentComplexityError';
    this.issues = issues;
  }
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function assetPayloadBytes(dataUrl: string): number {
  const base64Match = dataUrl.match(/^data:[^,]*;base64,(.*)$/i);
  if (!base64Match) return byteLength(dataUrl);
  const payload = base64Match[1].replace(/\s/g, '');
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor(payload.length * 3 / 4) - padding);
}

export function inspectDocumentComplexity(document: DesignDocument): DocumentComplexityIssue[] {
  const issues: DocumentComplexityIssue[] = [];
  const push = (code: string, message: string, limit: number, actual: number, elementId?: string) => {
    if (actual > limit) issues.push({ code, message, limit, actual, elementId });
  };

  const componentNodeCount = document.components.reduce((total, component) => total + component.elements.length, 0);
  const materializedElementCount = document.elements.length + componentNodeCount;
  push('DOCUMENT_TOO_MANY_ELEMENTS', `document has ${materializedElementCount} elements including component master nodes (limit ${DOCUMENT_COMPLEXITY_LIMITS.elements})`, DOCUMENT_COMPLEXITY_LIMITS.elements, materializedElementCount);
  push('DOCUMENT_TOO_MANY_PAGES', `document has ${document.pages.length} pages (limit ${DOCUMENT_COMPLEXITY_LIMITS.pages})`, DOCUMENT_COMPLEXITY_LIMITS.pages, document.pages.length);
  push('DOCUMENT_TOO_MANY_ASSETS', `document has ${document.assets.length} assets (limit ${DOCUMENT_COMPLEXITY_LIMITS.assets})`, DOCUMENT_COMPLEXITY_LIMITS.assets, document.assets.length);

  const totalAssetBytes = document.assets.reduce((total, asset) => total + assetPayloadBytes(asset.dataUrl), 0);
  push('DOCUMENT_ASSETS_TOO_LARGE', `assets total ${totalAssetBytes} bytes (limit ${DOCUMENT_COMPLEXITY_LIMITS.totalAssetBytes})`, DOCUMENT_COMPLEXITY_LIMITS.totalAssetBytes, totalAssetBytes);

  for (const element of [...document.elements, ...document.components.flatMap((component) => component.elements)]) {
    if (element.type !== 'text') continue;
    push('DOCUMENT_TEXT_TOO_LONG', `text element ${element.id} has ${element.content.length} characters (limit ${DOCUMENT_COMPLEXITY_LIMITS.textLength})`, DOCUMENT_COMPLEXITY_LIMITS.textLength, element.content.length, element.id);
    push('DOCUMENT_TOO_MANY_STYLE_RANGES', `text element ${element.id} has ${element.styleRanges.length} style ranges (limit ${DOCUMENT_COMPLEXITY_LIMITS.styleRangesPerText})`, DOCUMENT_COMPLEXITY_LIMITS.styleRangesPerText, element.styleRanges.length, element.id);
  }

  const serializedBytes = byteLength(JSON.stringify(document));
  push('DOCUMENT_SERIALIZED_TOO_LARGE', `serialized document is ${serializedBytes} bytes (limit ${DOCUMENT_COMPLEXITY_LIMITS.serializedDocumentBytes})`, DOCUMENT_COMPLEXITY_LIMITS.serializedDocumentBytes, serializedBytes);
  return issues;
}

export function assertDocumentComplexity(document: DesignDocument): void {
  const issues = inspectDocumentComplexity(document);
  if (issues.length) throw new DocumentComplexityError(issues);
}

export function validateDocumentForWrite(input: unknown): DesignDocument {
  const document = validateDocument(input);
  assertDocumentComplexity(document);
  return document;
}

export function validateDocument(input: unknown): DesignDocument {
  const parsed = designDocumentSchema.parse(input);
  if (!parsed.pages.length) {
    parsed.pages.push({ id: 'page_1', name: 'Page 1' });
  }
  const pageIds = new Set<string>();
  for (const page of parsed.pages) {
    if (pageIds.has(page.id)) throw new Error(`Duplicate page id: ${page.id}`);
    pageIds.add(page.id);
  }
  const fallbackPageId = parsed.pages[0].id;
  if (!parsed.activePageId || !pageIds.has(parsed.activePageId)) parsed.activePageId = fallbackPageId;
  for (const element of parsed.elements) {
    if (!element.pageId) element.pageId = fallbackPageId;
    if (!pageIds.has(element.pageId)) throw new Error(`Element ${element.id} references missing page ${element.pageId}`);
  }
  const ids = new Set<string>();
  for (const element of parsed.elements) {
    if (ids.has(element.id)) throw new Error(`Duplicate element id: ${element.id}`);
    ids.add(element.id);
  }
  const layoutOwners = new Map<string, string>();
  for (const element of parsed.elements) {
    if (element.type === 'text') element.styleRanges = normalizeTextStyleRanges(element.content, element.styleRanges);
    if ((element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector') && element.gradient) {
      element.gradient = normalizeShapeGradient(element.gradient);
    }
    if (element.type !== 'layout') continue;
    const childIds = new Set<string>();
    for (const child of element.children) {
      if (child.id === element.id) throw new Error(`Auto layout ${element.id} cannot contain itself`);
      if (childIds.has(child.id)) throw new Error(`Duplicate auto layout child ${child.id} in ${element.id}`);
      childIds.add(child.id);
      const target = parsed.elements.find((candidate) => candidate.id === child.id);
      if (!target) throw new Error(`Auto layout ${element.id} references missing child ${child.id}`);
      // Legacy migration: grouped elements cannot be layout children; ungroup deterministically.
      if (target.groupId) delete target.groupId;
      if (target.pageId !== element.pageId) throw new Error(`Auto layout child ${child.id} must be on the same page as ${element.id}`);
      const owner = layoutOwners.get(child.id);
      if (owner) throw new Error(`Auto layout child ${child.id} belongs to both ${owner} and ${element.id}`);
      layoutOwners.set(child.id, element.id);
    }
  }
  // Nested layout containment must be acyclic — owners are unique, so walking up
  // ancestors either terminates or revisits a node.
  for (const element of parsed.elements) {
    if (element.type !== 'layout') continue;
    const chain = new Set<string>([element.id]);
    let current = element.id;
    while (layoutOwners.has(current)) {
      current = layoutOwners.get(current) as string;
      if (chain.has(current)) throw new Error(`Cyclic nested auto layout containment involving ${current}`);
      chain.add(current);
    }
  }
  const validateImageElement = (element: DesignElement) => {
    if (element.type !== 'image') return;
    const asset = parsed.assets.find((item) => item.id === element.assetId);
    if (!asset) {
      throw new Error(`Image element ${element.id} references missing asset ${element.assetId}`);
    }
    if (asset.width && asset.height) {
      const cropWidth = element.cropWidth ?? asset.width;
      const cropHeight = element.cropHeight ?? asset.height;
      const cropX = element.cropX ?? 0;
      const cropY = element.cropY ?? 0;
      if (cropX + cropWidth > asset.width + 0.01 || cropY + cropHeight > asset.height + 0.01) {
        throw new Error(`Image element ${element.id} crop exceeds asset bounds`);
      }
    }
  };
  for (const element of parsed.elements) validateImageElement(element);

  const tokenIds = new Set<string>();
  const tokensById = new Map(parsed.tokens.map((token) => [token.id, token]));
  for (const token of parsed.tokens) {
    if (tokenIds.has(token.id)) throw new Error(`Duplicate design token id: ${token.id}`);
    tokenIds.add(token.id);
  }
  const componentIds = new Set<string>();
  const supportsPaintTokens = (element: DesignElement) => element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector' || element.type === 'layout';
  const validateTokenReferences = (element: DesignElement) => {
    const tokenReference = (tokenId: string | undefined, expectedType: 'color' | 'textStyle', label: string, applicable: boolean) => {
      if (!tokenId) return;
      if (!applicable) throw new Error(`${element.id} cannot use ${label} token reference`);
      const token = tokensById.get(tokenId);
      if (!token) throw new Error(`${element.id} references missing ${label} token ${tokenId}`);
      if (token.type !== expectedType) throw new Error(`${element.id} references ${token.type} token ${tokenId} as ${label}`);
    };
    tokenReference(element.fillTokenId, 'color', 'fill', supportsPaintTokens(element));
    tokenReference(element.strokeTokenId, 'color', 'stroke', supportsPaintTokens(element));
    tokenReference(element.colorTokenId, 'color', 'color', element.type === 'text');
    tokenReference(element.textStyleTokenId, 'textStyle', 'text style', element.type === 'text');
  };
  for (const component of parsed.components) {
    if (componentIds.has(component.id)) throw new Error(`Duplicate component id: ${component.id}`);
    componentIds.add(component.id);
    const nodeIds = new Set<string>();
    const componentLayoutOwners = new Map<string, string>();
    for (const node of component.elements) {
      if (nodeIds.has(node.id)) throw new Error(`Duplicate component node id ${node.id} in ${component.id}`);
      nodeIds.add(node.id);
      if (node.pageId) throw new Error(`Component definition ${component.id} node ${node.id} cannot belong to a page`);
      validateImageElement(node);
      if (node.type === 'text') node.styleRanges = normalizeTextStyleRanges(node.content, node.styleRanges);
      if ((node.type === 'rectangle' || node.type === 'ellipse' || node.type === 'line' || node.type === 'vector') && node.gradient) {
        node.gradient = normalizeShapeGradient(node.gradient);
      }
      validateTokenReferences(node);
    }
    for (const node of component.elements) {
      if (node.type !== 'layout') continue;
      const childIds = new Set<string>();
      for (const child of node.children) {
        if (child.id === node.id) throw new Error(`Component layout ${node.id} cannot contain itself`);
        if (childIds.has(child.id)) throw new Error(`Duplicate component layout child ${child.id} in ${component.id}`);
        childIds.add(child.id);
        if (!nodeIds.has(child.id)) throw new Error(`Component layout ${node.id} references child ${child.id} outside component ${component.id}`);
        const owner = componentLayoutOwners.get(child.id);
        if (owner) throw new Error(`Component layout child ${child.id} belongs to both ${owner} and ${node.id}`);
        componentLayoutOwners.set(child.id, node.id);
      }
    }
    for (const layoutId of new Set(componentLayoutOwners.values())) {
      const chain = new Set<string>([layoutId]);
      let current = layoutId;
      while (componentLayoutOwners.has(current)) {
        current = componentLayoutOwners.get(current) as string;
        if (chain.has(current)) throw new Error(`Cyclic nested component auto layout containment involving ${current}`);
        chain.add(current);
      }
    }
  }
  const componentsById = new Map(parsed.components.map((component) => [component.id, component]));
  // Nested-instance nodes inside definitions (#53): linkage must be complete, reference a
  // real node of a DIFFERENT component, and containment must be acyclic. Acyclicity holds by
  // construction for app-created documents; this invariant guards imported/hand-edited JSON.
  const containmentEdges = new Map<string, Set<string>>();
  for (const component of parsed.components) {
    for (const node of component.elements) {
      const linkageCount = [node.componentId, node.componentNodeId, node.componentInstanceId].filter(Boolean).length;
      if (linkageCount !== 0 && linkageCount !== 3) throw new Error(`Component definition ${component.id} node ${node.id} has incomplete nested instance metadata`);
      if (!node.componentId) continue;
      if (node.componentId === component.id) throw new Error(`Component definition ${component.id} node ${node.id} cannot nest its own component`);
      const nested = componentsById.get(node.componentId);
      if (!nested) throw new Error(`Component definition ${component.id} node ${node.id} references missing nested component ${node.componentId}`);
      if (!nested.elements.some((candidate) => candidate.id === node.componentNodeId)) throw new Error(`Component definition ${component.id} node ${node.id} references missing nested component node ${node.componentNodeId} in ${node.componentId}`);
      if (!containmentEdges.has(component.id)) containmentEdges.set(component.id, new Set());
      containmentEdges.get(component.id)?.add(node.componentId);
    }
  }
  for (const component of parsed.components) {
    const seen = new Set<string>();
    const stack = [...(containmentEdges.get(component.id) ?? [])];
    while (stack.length) {
      const current = stack.pop() as string;
      if (current === component.id) throw new Error(`Cyclic nested component containment involving ${component.id}`);
      if (seen.has(current)) continue;
      seen.add(current);
      stack.push(...(containmentEdges.get(current) ?? []));
    }
  }
  for (const element of parsed.elements) {
    validateTokenReferences(element);

    const metadataCount = [element.componentId, element.componentNodeId, element.componentInstanceId].filter(Boolean).length;
    if (metadataCount !== 0 && metadataCount !== 3) throw new Error(`${element.id} has incomplete component instance metadata`);
    if (element.componentId) {
      const component = componentsById.get(element.componentId);
      if (!component) throw new Error(`${element.id} references missing component ${element.componentId}`);
      if (!component.elements.some((node) => node.id === element.componentNodeId)) throw new Error(`${element.id} references missing component node ${element.componentNodeId} in ${element.componentId}`);
    }
  }
  return parsed;
}

export function getActivePageId(document: DesignDocument): string {
  return document.activePageId ?? document.pages[0]?.id ?? 'page_1';
}

export function getPage(document: DesignDocument, pageId = getActivePageId(document)): DesignPage {
  return document.pages.find((page) => page.id === pageId) ?? document.pages[0] ?? { id: 'page_1', name: 'Page 1' };
}

export interface PageFrame {
  id: string;
  width: number;
  height: number;
  background: string;
}

export function getPageFrame(document: DesignDocument, pageId = getActivePageId(document)): PageFrame {
  const page = getPage(document, pageId);
  return {
    id: page.id,
    width: page.width ?? document.width,
    height: page.height ?? document.height,
    background: page.background ?? document.background,
  };
}

export function getPageElements(document: DesignDocument, pageId = getActivePageId(document)): DesignElement[] {
  return document.elements.filter((element) => (element.pageId ?? document.pages[0]?.id ?? 'page_1') === pageId);
}

export function serializeDocument(document: DesignDocument): string {
  return JSON.stringify(document, null, 2);
}

export function parseDocument(json: string): DesignDocument {
  return validateDocument(JSON.parse(json));
}
