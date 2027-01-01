import { performance } from 'node:perf_hooks';
import { adjustTextStyleRangesForEdit, applyTextStyleRange, normalizeTextStyleRanges, type TextStyleRange } from '../src/editor/models/textStyles';

const iterations = 7;

function median(values: number[]): number {
  return [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)];
}

function measure(operation: () => unknown): number {
  const times: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    operation();
    times.push(performance.now() - started);
  }
  return median(times);
}

function report(name: string, operation: () => unknown): { name: string; medianMs: number } {
  const medianMs = measure(operation);
  return { name, medianMs: Math.round(medianMs * 100) / 100 };
}

const content = 'a'.repeat(20_000);
const overlappingRanges: TextStyleRange[] = Array.from({ length: 500 }, (_, index) => ({
  start: 0,
  end: 20_000,
  style: { fontFamily: index % 2 ? 'Inter' : 'Georgia', fontSize: 20 + (index % 12), fontWeight: 400 + (index % 5) * 100, color: '#111827' },
}));
const fragmentedRanges: TextStyleRange[] = Array.from({ length: 500 }, (_, index) => ({
  start: index * 30,
  end: index * 30 + 20,
  style: { fontWeight: index % 2 ? 700 : 400, color: index % 3 ? '#2563EB' : '#EC4899' },
}));
const insertedContent = `${content.slice(0, 10_000)}!${content.slice(10_000)}`;

const results = [
  report('normalize:20k chars,500 overlapping ranges', () => normalizeTextStyleRanges(content, overlappingRanges)),
  report('normalize:20k chars,500 fragmented ranges', () => normalizeTextStyleRanges(content, fragmentedRanges)),
  report('apply:20k chars,500 overlapping ranges', () => applyTextStyleRange(content, overlappingRanges, 0, 20_000, { underline: true })),
  report('adjust-edit:20k chars,500 overlapping ranges', () => adjustTextStyleRangesForEdit(content, insertedContent, overlappingRanges)),
];

console.log(JSON.stringify({ fixture: { contentLength: content.length, rangeCount: 500 }, results }, null, 2));

const failures = results.filter((result) => (
  result.name.startsWith('normalize:') && result.medianMs > 500
) || (
  !result.name.startsWith('normalize:') && result.medianMs > 250
));
if (failures.length) {
  throw new Error(`Rich text benchmark regression: ${failures.map((result) => `${result.name}=${result.medianMs}ms`).join(', ')}`);
}
