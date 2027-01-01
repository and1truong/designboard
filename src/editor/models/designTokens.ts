import type { ComponentDefinition, DesignDocument, DesignElement, DesignToken, TextElement, TextStyleTokenValue } from './document';

export type ColorToken = Extract<DesignToken, { type: 'color' }>;
export type TextStyleToken = Extract<DesignToken, { type: 'textStyle' }>;
export type TokenApplyTarget = 'fill' | 'stroke' | 'color' | 'textStyle';

export const TEXT_STYLE_TOKEN_FIELDS = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'fontStyle', 'underline', 'letterSpacing'] as const;

function colorToken(token: DesignToken | undefined): token is ColorToken {
  return token?.type === 'color';
}

function textStyleToken(token: DesignToken | undefined): token is TextStyleToken {
  return token?.type === 'textStyle';
}

function tokenMap(document: DesignDocument): Map<string, DesignToken> {
  return new Map(document.tokens.map((token) => [token.id, token]));
}

function supportsFillToken(element: DesignElement): boolean {
  return element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector' || element.type === 'layout';
}

function supportsStrokeToken(element: DesignElement): boolean {
  return supportsFillToken(element);
}

function applyTextStyle(element: TextElement, value: TextStyleTokenValue): void {
  element.fontFamily = value.fontFamily;
  element.fontSize = value.fontSize;
  element.fontWeight = value.fontWeight;
  if (value.color) element.color = value.color;
  element.lineHeight = value.lineHeight;
  element.fontStyle = value.fontStyle;
  element.underline = value.underline;
  element.letterSpacing = value.letterSpacing;
}

function applyElementTokens(element: DesignElement, tokens: Map<string, DesignToken>): void {
  if (element.fillTokenId && supportsFillToken(element)) {
    const token = tokens.get(element.fillTokenId);
    if (colorToken(token) && 'fill' in element) element.fill = token.value;
  }
  if (element.strokeTokenId && supportsStrokeToken(element)) {
    const token = tokens.get(element.strokeTokenId);
    if (colorToken(token) && 'stroke' in element) element.stroke = token.value;
  }
  if (element.type === 'text') {
    if (element.textStyleTokenId) {
      const token = tokens.get(element.textStyleTokenId);
      if (textStyleToken(token)) applyTextStyle(element, token.value);
    }
    if (element.colorTokenId) {
      const token = tokens.get(element.colorTokenId);
      if (colorToken(token)) element.color = token.value;
    }
  }
}

export function applyDesignTokenPatches(document: DesignDocument): void {
  const tokens = tokenMap(document);
  if (!tokens.size) return;
  for (const component of document.components) {
    for (const element of component.elements) applyElementTokens(element, tokens);
  }
  for (const element of document.elements) applyElementTokens(element, tokens);
}

export function unlinkTokenReferencesForPatch(element: DesignElement, patch: Record<string, unknown>, tokens: readonly DesignToken[]): void {
  if (patch.fill !== undefined && patch.fillTokenId === undefined) delete element.fillTokenId;
  if (patch.stroke !== undefined && patch.strokeTokenId === undefined) delete element.strokeTokenId;
  if (patch.color !== undefined && patch.colorTokenId === undefined) {
    delete element.colorTokenId;
    const linkedTextStyle = element.textStyleTokenId ? tokens.find((token) => token.id === element.textStyleTokenId) : undefined;
    if (linkedTextStyle?.type === 'textStyle' && linkedTextStyle.value.color) delete element.textStyleTokenId;
  }
  const textStylePatched = TEXT_STYLE_TOKEN_FIELDS.some((key) => patch[key] !== undefined);
  if (textStylePatched && patch.textStyleTokenId === undefined) delete element.textStyleTokenId;
}

export function tokenReferenceField(target: TokenApplyTarget): 'fillTokenId' | 'strokeTokenId' | 'colorTokenId' | 'textStyleTokenId' {
  if (target === 'fill') return 'fillTokenId';
  if (target === 'stroke') return 'strokeTokenId';
  if (target === 'color') return 'colorTokenId';
  return 'textStyleTokenId';
}

export function concreteFieldsForTokenTarget(target: TokenApplyTarget): string[] {
  if (target === 'fill') return ['fill'];
  if (target === 'stroke') return ['stroke'];
  if (target === 'color') return ['color'];
  return [...TEXT_STYLE_TOKEN_FIELDS];
}

export function tokenTypeForTarget(target: TokenApplyTarget): DesignToken['type'] {
  return target === 'textStyle' ? 'textStyle' : 'color';
}

export function normalizeTokenForUpsert(input: Partial<DesignToken> & Pick<DesignToken, 'id' | 'type'>, existing?: DesignToken): DesignToken {
  if (input.type === 'color') {
    return {
      id: input.id,
      name: String(input.name ?? existing?.name ?? input.id),
      type: 'color',
      value: String(input.value ?? (existing?.type === 'color' ? existing.value : '#6366F1')),
      ...(input.description ?? existing?.description ? { description: String(input.description ?? existing?.description) } : {}),
    };
  }
  const fallback = existing?.type === 'textStyle' ? existing.value : undefined;
  const value = typeof input.value === 'object' && input.value ? input.value as Partial<TextStyleTokenValue> : {};
  return {
    id: input.id,
    name: String(input.name ?? existing?.name ?? input.id),
    type: 'textStyle',
    value: {
      fontFamily: String(value.fontFamily ?? fallback?.fontFamily ?? 'Inter'),
      fontSize: Number(value.fontSize ?? fallback?.fontSize ?? 48),
      fontWeight: Number(value.fontWeight ?? fallback?.fontWeight ?? 400),
      ...(value.color ?? fallback?.color ? { color: String(value.color ?? fallback?.color) } : {}),
      lineHeight: Number(value.lineHeight ?? fallback?.lineHeight ?? 1.2),
      fontStyle: value.fontStyle === 'italic' ? 'italic' : 'normal',
      underline: Boolean(value.underline ?? fallback?.underline ?? false),
      letterSpacing: Number(value.letterSpacing ?? fallback?.letterSpacing ?? 0),
    },
    ...(input.description ?? existing?.description ? { description: String(input.description ?? existing?.description) } : {}),
  };
}

export function componentDefinitionElements(document: DesignDocument): DesignElement[] {
  return document.components.flatMap((component: ComponentDefinition) => component.elements);
}
