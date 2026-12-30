import type { DesignDocument, DesignElement, ElementAnimation } from './models/document';
import { getPageElements } from './models/document';

export interface FabricAnimationState {
  left: number;
  top: number;
  opacity: number;
  scaleX: number;
  scaleY: number;
  angle: number;
}

export function easingName(animation: ElementAnimation): string {
  if (animation.easing === 'linear') return 'linear';
  if (animation.easing === 'ease-in') return 'easeInCubic';
  if (animation.easing === 'ease-in-out') return 'easeInOutCubic';
  return 'easeOutCubic';
}

export function captureFabricState(object: {
  left?: number;
  top?: number;
  opacity?: number;
  scaleX?: number;
  scaleY?: number;
  angle?: number;
}): FabricAnimationState {
  return {
    left: object.left ?? 0,
    top: object.top ?? 0,
    opacity: object.opacity ?? 1,
    scaleX: object.scaleX ?? 1,
    scaleY: object.scaleY ?? 1,
    angle: object.angle ?? 0,
  };
}

export function animationStartState(final: FabricAnimationState, animation: ElementAnimation): FabricAnimationState {
  const start = { ...final };
  if (animation.preset === 'fade' || animation.preset === 'zoom' || animation.preset === 'spin') start.opacity = 0;
  if (animation.preset === 'slide-up') {
    start.top += 90;
    start.opacity = 0;
  }
  if (animation.preset === 'slide-down') {
    start.top -= 90;
    start.opacity = 0;
  }
  if (animation.preset === 'slide-left') {
    start.left += 90;
    start.opacity = 0;
  }
  if (animation.preset === 'slide-right') {
    start.left -= 90;
    start.opacity = 0;
  }
  if (animation.preset === 'zoom') {
    start.scaleX *= 0.72;
    start.scaleY *= 0.72;
  }
  if (animation.preset === 'spin') start.angle -= 180;
  return start;
}

export function animationTargetDelta(start: FabricAnimationState, final: FabricAnimationState): Record<string, number> {
  const target: Record<string, number> = {};
  for (const key of ['left', 'top', 'opacity', 'scaleX', 'scaleY', 'angle'] as const) {
    if (Math.abs(start[key] - final[key]) > 0.0001) target[key] = final[key];
  }
  return target;
}

export function animatedElements(document: DesignDocument, ids?: string[]): DesignElement[] {
  const requested = ids?.length ? new Set(ids) : undefined;
  return getPageElements(document).filter((element) => element.visible && element.animation && (!requested || requested.has(element.id)));
}

export function animationTimelineMs(elements: DesignElement[], loopCapMs = 5000): number {
  let end = 0;
  let hasLoop = false;
  for (const element of elements) {
    const animation = element.animation;
    if (!animation) continue;
    end = Math.max(end, animation.delayMs + animation.durationMs);
    hasLoop ||= animation.loop;
  }
  if (!end) return 0;
  return hasLoop ? Math.max(end, loopCapMs) : end;
}
