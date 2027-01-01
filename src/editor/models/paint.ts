import { z } from 'zod';

export const hexColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)$/, 'Expected a hex color');

export const gradientStopSchema = z.object({
  offset: z.number().min(0).max(1),
  color: hexColorSchema,
  opacity: z.number().min(0).max(1).default(1),
}).strict();

const gradientStopsSchema = z.array(gradientStopSchema).min(2).max(16);

export const linearGradientSchema = z.object({
  type: z.literal('linear'),
  angle: z.number().default(0),
  stops: gradientStopsSchema,
}).strict();

export const radialGradientSchema = z.object({
  type: z.literal('radial'),
  centerX: z.number().min(0).max(1).default(0.5),
  centerY: z.number().min(0).max(1).default(0.5),
  radius: z.number().positive().max(2).default(0.5),
  stops: gradientStopsSchema,
}).strict();

export const shapeGradientSchema = z.discriminatedUnion('type', [
  linearGradientSchema,
  radialGradientSchema,
]);

export type GradientStop = z.infer<typeof gradientStopSchema>;
export type LinearGradient = z.infer<typeof linearGradientSchema>;
export type RadialGradient = z.infer<typeof radialGradientSchema>;
export type ShapeGradient = z.infer<typeof shapeGradientSchema>;

export function normalizeGradientStops(stops: GradientStop[]): GradientStop[] {
  return [...stops]
    .map((stop) => ({ offset: stop.offset, color: stop.color.toUpperCase(), opacity: stop.opacity }))
    .sort((left, right) => left.offset - right.offset);
}

export function normalizeShapeGradient(gradient: ShapeGradient): ShapeGradient {
  const stops = normalizeGradientStops(gradient.stops);
  if (gradient.type === 'linear') return { type: 'linear', angle: gradient.angle, stops };
  return {
    type: 'radial',
    centerX: gradient.centerX,
    centerY: gradient.centerY,
    radius: gradient.radius,
    stops,
  };
}
