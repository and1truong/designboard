import { z } from 'zod';
import { hexColorSchema } from './paint';

const hexColor = hexColorSchema;

export const richTextStyleSchema = z.object({
  fontFamily: z.string().optional(),
  fontSize: z.number().positive().optional(),
  fontWeight: z.number().optional(),
  color: hexColor.optional(),
  fontStyle: z.enum(['normal', 'italic']).optional(),
  underline: z.boolean().optional(),
}).strict();

export const textStyleRangeSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  style: richTextStyleSchema,
}).strict();

export type RichTextStyle = z.infer<typeof richTextStyleSchema>;
export type TextStyleRange = z.infer<typeof textStyleRangeSchema>;
export type RichTextStyleKey = keyof RichTextStyle;

const STYLE_KEYS: RichTextStyleKey[] = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'fontStyle', 'underline'];

function canonicalStyle(style: RichTextStyle): RichTextStyle {
  const canonical: RichTextStyle = {};
  for (const key of STYLE_KEYS) {
    const value = style[key];
    if (value !== undefined) (canonical as Record<string, unknown>)[key] = value;
  }
  return canonical;
}

function keyForStyle(style: RichTextStyle): string {
  const canonical = canonicalStyle(style);
  return JSON.stringify(canonical);
}

function styleFromKey(key: string): RichTextStyle {
  return key ? JSON.parse(key) as RichTextStyle : {};
}

function expandedStyleKeys(content: string, ranges: TextStyleRange[]): string[] {
  const keys = Array.from({ length: content.length }, () => '');
  for (const range of ranges) {
    const start = Math.max(0, Math.min(content.length, Math.floor(range.start)));
    const end = Math.max(start, Math.min(content.length, Math.ceil(range.end)));
    for (let index = start; index < end; index += 1) {
      keys[index] = keyForStyle({ ...styleFromKey(keys[index]), ...range.style });
    }
  }
  return keys;
}

function rangesFromStyleKeys(keys: string[]): TextStyleRange[] {
  const ranges: TextStyleRange[] = [];
  let start = -1;
  let activeKey = '';
  for (let index = 0; index <= keys.length; index += 1) {
    const key = keys[index] ?? '';
    if (index < keys.length && key && key === activeKey) continue;
    if (activeKey) ranges.push({ start, end: index, style: styleFromKey(activeKey) });
    activeKey = index < keys.length ? key : '';
    start = index;
  }
  return ranges;
}

export function normalizeTextStyleRanges(content: string, ranges: TextStyleRange[] = []): TextStyleRange[] {
  return rangesFromStyleKeys(expandedStyleKeys(content, ranges));
}

export function scaleTextStyleRanges(
  sourceContent: string,
  targetContent: string,
  ranges: TextStyleRange[] = [],
): TextStyleRange[] {
  if (!ranges.length || !sourceContent.length || !targetContent.length) return [];
  const scale = targetContent.length / sourceContent.length;
  const scaled = normalizeTextStyleRanges(sourceContent, ranges).map((range) => ({
    start: Math.round(range.start * scale),
    end: Math.round(range.end * scale),
    style: structuredClone(range.style),
  }));
  return normalizeTextStyleRanges(targetContent, scaled);
}

export function applyTextStyleRange(
  content: string,
  ranges: TextStyleRange[],
  startInput: number,
  endInput: number,
  style: RichTextStyle,
  remove: RichTextStyleKey[] = [],
): TextStyleRange[] {
  const keys = expandedStyleKeys(content, normalizeTextStyleRanges(content, ranges));
  const start = Math.max(0, Math.min(content.length, Math.floor(Math.min(startInput, endInput))));
  const end = Math.max(start, Math.min(content.length, Math.ceil(Math.max(startInput, endInput))));
  for (let index = start; index < end; index += 1) {
    const next = styleFromKey(keys[index]);
    for (const key of remove) delete next[key];
    Object.assign(next, style);
    const canonical = canonicalStyle(next);
    keys[index] = Object.keys(canonical).length ? keyForStyle(canonical) : '';
  }
  return rangesFromStyleKeys(keys);
}

export function adjustTextStyleRangesForEdit(
  previousContent: string,
  nextContent: string,
  ranges: TextStyleRange[] = [],
): TextStyleRange[] {
  if (!ranges.length) return [];
  const previousKeys = expandedStyleKeys(previousContent, normalizeTextStyleRanges(previousContent, ranges));
  let prefix = 0;
  const prefixLimit = Math.min(previousContent.length, nextContent.length);
  while (prefix < prefixLimit && previousContent[prefix] === nextContent[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < previousContent.length - prefix
    && suffix < nextContent.length - prefix
    && previousContent[previousContent.length - 1 - suffix] === nextContent[nextContent.length - 1 - suffix]
  ) suffix += 1;

  const previousMiddleEnd = previousContent.length - suffix;
  const nextMiddleEnd = nextContent.length - suffix;
  const delta = nextContent.length - previousContent.length;
  const nextKeys = Array.from({ length: nextContent.length }, () => '');

  for (let index = 0; index < prefix; index += 1) nextKeys[index] = previousKeys[index];

  const donorIndex = prefix > 0
    ? prefix - 1
    : previousMiddleEnd < previousContent.length
      ? previousMiddleEnd
      : -1;
  const insertedKey = donorIndex >= 0 ? previousKeys[donorIndex] : '';
  for (let index = prefix; index < nextMiddleEnd; index += 1) nextKeys[index] = insertedKey;

  for (let index = previousMiddleEnd; index < previousContent.length; index += 1) {
    const nextIndex = index + delta;
    if (nextIndex >= nextMiddleEnd && nextIndex < nextContent.length) nextKeys[nextIndex] = previousKeys[index];
  }

  return rangesFromStyleKeys(nextKeys);
}
