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

type StyleValue = string | number | boolean;

type KeySegment = {
  start: number;
  end: number;
  value: StyleValue;
};

type HeapEntry = {
  index: number;
  end: number;
  value: StyleValue;
};

function heapPush(heap: HeapEntry[], entry: HeapEntry): void {
  heap.push(entry);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (heap[parent].index >= heap[index].index) break;
    [heap[parent], heap[index]] = [heap[index], heap[parent]];
    index = parent;
  }
}

function heapPop(heap: HeapEntry[]): HeapEntry | undefined {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length && last) {
    heap[0] = last;
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let largest = index;
      if (left < heap.length && heap[left].index > heap[largest].index) largest = left;
      if (right < heap.length && heap[right].index > heap[largest].index) largest = right;
      if (largest === index) break;
      [heap[largest], heap[index]] = [heap[index], heap[largest]];
      index = largest;
    }
  }
  return top;
}

function clampRange(contentLength: number, range: TextStyleRange): { start: number; end: number } {
  const start = Math.max(0, Math.min(contentLength, Math.floor(range.start)));
  const end = Math.max(start, Math.min(contentLength, Math.ceil(range.end)));
  return { start, end };
}

function segmentsForStyleKey(contentLength: number, ranges: TextStyleRange[], key: RichTextStyleKey): KeySegment[] {
  const startEvents = new Map<number, HeapEntry[]>();
  const positions = new Set<number>();
  ranges.forEach((range, index) => {
    const value = canonicalStyle(range.style)[key] as StyleValue | undefined;
    if (value === undefined) return;
    const { start, end } = clampRange(contentLength, range);
    if (start === end) return;
    const entry = { index, end, value };
    const existing = startEvents.get(start);
    if (existing) existing.push(entry);
    else startEvents.set(start, [entry]);
    positions.add(start);
    positions.add(end);
  });
  if (!positions.size) return [];

  const sortedPositions = [...positions].sort((left, right) => left - right);
  const active: HeapEntry[] = [];
  const segments: KeySegment[] = [];
  for (let positionIndex = 0; positionIndex < sortedPositions.length; positionIndex += 1) {
    const position = sortedPositions[positionIndex];
    while (active.length && active[0].end <= position) heapPop(active);
    for (const entry of startEvents.get(position) ?? []) heapPush(active, entry);
    const next = sortedPositions[positionIndex + 1];
    if (next !== undefined && active.length) {
      segments.push({ start: position, end: next, value: active[0].value });
    }
  }
  return segments;
}

function normalizedRangesFromSegments(contentLength: number, segmentsByKey: Map<RichTextStyleKey, KeySegment[]>): TextStyleRange[] {
  const positions = new Set<number>([0, contentLength]);
  for (const segments of segmentsByKey.values()) {
    for (const segment of segments) {
      positions.add(segment.start);
      positions.add(segment.end);
    }
  }
  const sortedPositions = [...positions].sort((left, right) => left - right);
  const pointers = new Map<RichTextStyleKey, number>();
  const normalized: TextStyleRange[] = [];

  for (let positionIndex = 0; positionIndex + 1 < sortedPositions.length; positionIndex += 1) {
    const start = sortedPositions[positionIndex];
    const end = sortedPositions[positionIndex + 1];
    if (start >= contentLength) break;
    const style: RichTextStyle = {};
    for (const key of STYLE_KEYS) {
      const segments = segmentsByKey.get(key) ?? [];
      let pointer = pointers.get(key) ?? 0;
      while (pointer < segments.length && segments[pointer].end <= start) pointer += 1;
      pointers.set(key, pointer);
      const segment = segments[pointer];
      if (segment && segment.start <= start && segment.end > start) {
        (style as Record<string, unknown>)[key] = segment.value;
      }
    }
    if (!Object.keys(style).length) continue;
    const canonical = canonicalStyle(style);
    const previous = normalized[normalized.length - 1];
    if (previous && previous.end === start && keyForStyle(previous.style) === keyForStyle(canonical)) {
      previous.end = end;
    } else {
      normalized.push({ start, end, style: canonical });
    }
  }
  return normalized;
}

function expandedStyleKeys(content: string, ranges: TextStyleRange[]): string[] {
  const keys = Array.from({ length: content.length }, () => '');
  for (const range of ranges) {
    const key = keyForStyle(range.style);
    if (!key) continue;
    const { start, end } = clampRange(content.length, range);
    for (let index = start; index < end; index += 1) keys[index] = key;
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
  if (!content.length || !ranges.length) return [];
  const segmentsByKey = new Map<RichTextStyleKey, KeySegment[]>();
  for (const key of STYLE_KEYS) {
    const segments = segmentsForStyleKey(content.length, ranges, key);
    if (segments.length) segmentsByKey.set(key, segments);
  }
  return normalizedRangesFromSegments(content.length, segmentsByKey);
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
