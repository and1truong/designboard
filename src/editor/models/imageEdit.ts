import { z } from 'zod';

export const rectangleImageMaskSchema = z.object({
  type: z.literal('rectangle'),
  radius: z.number().min(0).default(0),
}).strict();

export const ellipseImageMaskSchema = z.object({
  type: z.literal('ellipse'),
}).strict();

export const imageMaskSchema = z.discriminatedUnion('type', [
  rectangleImageMaskSchema,
  ellipseImageMaskSchema,
]);

export const imageAdjustmentsSchema = z.object({
  brightness: z.number().min(-1).max(1).default(0),
  contrast: z.number().min(-1).max(1).default(0),
}).strict();

export type ImageMask = z.infer<typeof imageMaskSchema>;
export type ImageAdjustments = z.infer<typeof imageAdjustmentsSchema>;

export function normalizeImageAdjustments(adjustments: ImageAdjustments): ImageAdjustments {
  return {
    brightness: adjustments.brightness,
    contrast: adjustments.contrast,
  };
}
