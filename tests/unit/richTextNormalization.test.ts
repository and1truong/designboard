import { describe, expect, it } from 'vitest';
import { normalizeTextStyleRanges, type RichTextStyle, type TextStyleRange } from '../../src/editor/models/textStyles';

const STYLE_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'fontStyle', 'underline'] as const;

function canonicalStyle(style: RichTextStyle): RichTextStyle {
  const canonical: RichTextStyle = {};
  for (const key of STYLE_KEYS) {
    const value = style[key];
    if (value !== undefined) (canonical as Record<string, unknown>)[key] = value;
  }
  return canonical;
}

function keyForStyle(style: RichTextStyle): string {
  return JSON.stringify(canonicalStyle(style));
}

function styleFromKey(key: string): RichTextStyle {
  return key ? JSON.parse(key) as RichTextStyle : {};
}

function referenceNormalize(content: string, ranges: TextStyleRange[]): TextStyleRange[] {
  const keys = Array.from({ length: content.length }, () => '');
  for (const range of ranges) {
    const start = Math.max(0, Math.min(content.length, Math.floor(range.start)));
    const end = Math.max(start, Math.min(content.length, Math.ceil(range.end)));
    for (let index = start; index < end; index += 1) {
      keys[index] = keyForStyle({ ...styleFromKey(keys[index]), ...range.style });
    }
  }
  const normalized: TextStyleRange[] = [];
  let start = -1;
  let activeKey = '';
  for (let index = 0; index <= keys.length; index += 1) {
    const key = keys[index] ?? '';
    if (index < keys.length && key && key === activeKey) continue;
    if (activeKey && activeKey !== '{}') normalized.push({ start, end: index, style: styleFromKey(activeKey) });
    activeKey = index < keys.length ? key : '';
    start = index;
  }
  return normalized;
}

function seededRandom(seed = 42): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('rich text normalization intervals', () => {
  it('keeps independent style keys active across overlapping priority intervals', () => {
    expect(normalizeTextStyleRanges('0123456789', [
      { start: 0, end: 8, style: { color: '#EF4444', fontWeight: 400 } },
      { start: 2, end: 6, style: { fontWeight: 700 } },
      { start: 4, end: 10, style: { color: '#2563EB', fontStyle: 'italic' } },
    ])).toEqual([
      { start: 0, end: 2, style: { fontWeight: 400, color: '#EF4444' } },
      { start: 2, end: 4, style: { fontWeight: 700, color: '#EF4444' } },
      { start: 4, end: 6, style: { fontWeight: 700, color: '#2563EB', fontStyle: 'italic' } },
      { start: 6, end: 8, style: { fontWeight: 400, color: '#2563EB', fontStyle: 'italic' } },
      { start: 8, end: 10, style: { color: '#2563EB', fontStyle: 'italic' } },
    ]);
  });

  it('canonicalizes empty style objects away and matches the expanded reference model for meaningful randomized ranges', () => {
    expect(normalizeTextStyleRanges('abcd', [{ start: 0, end: 4, style: {} }])).toEqual([]);

    const random = seededRandom();
    const families = ['Inter', 'Georgia', 'Arial'];
    const sizes = [12, 20, 32];
    const weights = [400, 700];
    const colors = ['#111827', '#EC4899'];
    const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
    for (let iteration = 0; iteration < 500; iteration += 1) {
      const length = Math.floor(random() * 24);
      const content = 'x'.repeat(length);
      const ranges: TextStyleRange[] = [];
      const count = Math.floor(random() * 9);
      for (let rangeIndex = 0; rangeIndex < count; rangeIndex += 1) {
        let style: RichTextStyle = {};
        while (!Object.keys(style).length) {
          if (random() < 0.5) style.fontFamily = pick(families);
          if (random() < 0.5) style.fontSize = pick(sizes);
          if (random() < 0.5) style.fontWeight = pick(weights);
          if (random() < 0.5) style.color = pick(colors);
          if (random() < 0.4) style.fontStyle = pick(['normal', 'italic'] as const);
          if (random() < 0.4) style.underline = random() < 0.5;
        }
        ranges.push({
          start: Math.floor(random() * (length + 3)),
          end: Math.floor(random() * (length + 4)),
          style,
        });
      }
      expect(normalizeTextStyleRanges(content, ranges)).toEqual(referenceNormalize(content, ranges));
    }
  });
});
