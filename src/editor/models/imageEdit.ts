import { z } from 'zod';

// Clip geometry legitimately extends beyond the element box (partial coverage),
// so mask points use a wider range than on-canvas vector element points.
const maskVectorPointSchema = z.object({
  x: z.number().min(-10).max(11),
  y: z.number().min(-10).max(11),
  inX: z.number().min(-20).max(20).optional(),
  inY: z.number().min(-20).max(20).optional(),
  outX: z.number().min(-20).max(20).optional(),
  outY: z.number().min(-20).max(20).optional(),
});

export const rectangleImageMaskSchema = z.object({
  type: z.literal('rectangle'),
  radius: z.number().min(0).default(0),
}).strict();

export const ellipseImageMaskSchema = z.object({
  type: z.literal('ellipse'),
}).strict();

export const vectorImageMaskSchema = z.object({
  type: z.literal('vector'),
  points: z.array(maskVectorPointSchema).min(3).max(200),
  closed: z.boolean().default(true),
}).strict();

export const imageMaskSchema = z.discriminatedUnion('type', [
  rectangleImageMaskSchema,
  ellipseImageMaskSchema,
  vectorImageMaskSchema,
]);

export const imageAdjustmentsSchema = z.object({
  brightness: z.number().min(-1).max(1).default(0),
  contrast: z.number().min(-1).max(1).default(0),
}).strict();

export type ImageMask = z.infer<typeof imageMaskSchema>;
export type ImageAdjustments = z.infer<typeof imageAdjustmentsSchema>;
