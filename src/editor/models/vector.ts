import { z } from 'zod';

export const vectorPointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  inX: z.number().min(-2).max(2).optional(),
  inY: z.number().min(-2).max(2).optional(),
  outX: z.number().min(-2).max(2).optional(),
  outY: z.number().min(-2).max(2).optional(),
});

export type VectorPoint = z.infer<typeof vectorPointSchema>;

type VectorLike = {
  x: number;
  y: number;
  width: number;
  height: number;
  points: VectorPoint[];
  closed: boolean;
};

export function clampVectorPoint(point: Partial<VectorPoint>): VectorPoint {
  const clamp01 = (value: unknown, fallback: number) => Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : fallback));
  const clampHandle = (value: unknown) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(-2, Math.min(2, number)) : undefined;
  };
  return {
    x: clamp01(point.x, 0),
    y: clamp01(point.y, 0),
    ...(clampHandle(point.inX) !== undefined ? { inX: clampHandle(point.inX) } : {}),
    ...(clampHandle(point.inY) !== undefined ? { inY: clampHandle(point.inY) } : {}),
    ...(clampHandle(point.outX) !== undefined ? { outX: clampHandle(point.outX) } : {}),
    ...(clampHandle(point.outY) !== undefined ? { outY: clampHandle(point.outY) } : {}),
  };
}

export function insertVectorPoint<T extends VectorLike>(element: T, point: Partial<VectorPoint>, index = element.points.length): T {
  const at = Math.max(0, Math.min(element.points.length, Math.trunc(index)));
  const points = [...element.points];
  points.splice(at, 0, clampVectorPoint(point));
  return { ...element, points };
}

export function moveVectorPoint<T extends VectorLike>(element: T, index: number, x: number, y: number): T {
  requireVectorPointIndex(element, index);
  const points = element.points.map((point, pointIndex) => pointIndex === index ? clampVectorPoint({ ...point, x, y }) : point);
  return { ...element, points };
}

export function deleteVectorPoint<T extends VectorLike>(element: T, index: number): T {
  requireVectorPointIndex(element, index);
  const minimum = element.closed ? 3 : 2;
  if (element.points.length <= minimum) throw new Error(`A ${element.closed ? 'closed' : 'open'} vector requires at least ${minimum} nodes`);
  return { ...element, points: element.points.filter((_, pointIndex) => pointIndex !== index) };
}

export function setVectorPointHandles<T extends VectorLike>(element: T, index: number, handles: {
  in?: { x?: number; y?: number } | null;
  out?: { x?: number; y?: number } | null;
}): T {
  requireVectorPointIndex(element, index);
  const points = element.points.map((point, pointIndex) => {
    if (pointIndex !== index) return point;
    const next = { ...point };
    for (const side of ['in', 'out'] as const) {
      const value = handles[side];
      if (value === null) {
        delete next[`${side}X`];
        delete next[`${side}Y`];
      } else if (value) {
        const updated = clampVectorPoint({
          x: next.x,
          y: next.y,
          [`${side}X`]: value.x ?? next[`${side}X`] ?? 0,
          [`${side}Y`]: value.y ?? next[`${side}Y`] ?? 0,
        });
        next[`${side}X`] = updated[`${side}X`];
        next[`${side}Y`] = updated[`${side}Y`];
      }
    }
    return next;
  });
  return { ...element, points };
}

function requireVectorPointIndex(element: VectorLike, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= element.points.length) {
    throw new Error(`Vector node index out of range: ${index}`);
  }
}

function numberText(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

function hasOutHandle(point: VectorPoint): boolean {
  return point.outX !== undefined || point.outY !== undefined;
}

function hasInHandle(point: VectorPoint): boolean {
  return point.inX !== undefined || point.inY !== undefined;
}

function scenePoint(element: VectorLike, point: VectorPoint): { x: number; y: number } {
  return {
    x: element.x + point.x * element.width,
    y: element.y + point.y * element.height,
  };
}

function sceneHandle(element: VectorLike, point: VectorPoint, side: 'in' | 'out'): { x: number; y: number } {
  const base = scenePoint(element, point);
  return {
    x: base.x + (point[`${side}X`] ?? 0) * element.width,
    y: base.y + (point[`${side}Y`] ?? 0) * element.height,
  };
}

function segmentData(element: VectorLike, start: VectorPoint, end: VectorPoint): string {
  const endPoint = scenePoint(element, end);
  if (!hasOutHandle(start) && !hasInHandle(end)) {
    return `L ${numberText(endPoint.x)} ${numberText(endPoint.y)}`;
  }
  const control1 = sceneHandle(element, start, 'out');
  const control2 = sceneHandle(element, end, 'in');
  return `C ${numberText(control1.x)} ${numberText(control1.y)} ${numberText(control2.x)} ${numberText(control2.y)} ${numberText(endPoint.x)} ${numberText(endPoint.y)}`;
}

export function vectorScenePathData(element: VectorLike): string {
  if (!element.points.length) return '';
  const first = scenePoint(element, element.points[0]);
  const parts = [`M ${numberText(first.x)} ${numberText(first.y)}`];
  for (let index = 0; index < element.points.length - 1; index += 1) {
    parts.push(segmentData(element, element.points[index], element.points[index + 1]));
  }
  if (element.closed) {
    const last = element.points[element.points.length - 1];
    const start = element.points[0];
    if (hasOutHandle(last) || hasInHandle(start)) parts.push(segmentData(element, last, start));
    parts.push('Z');
  }
  return parts.join(' ');
}

export function vectorFramePathData(element: VectorLike): string {
  return vectorScenePathData({ ...element, x: 0, y: 0 });
}

export function vectorUnitPathData(element: Pick<VectorLike, 'points' | 'closed'>): string {
  return vectorScenePathData({ ...element, x: 0, y: 0, width: 1, height: 1 });
}
