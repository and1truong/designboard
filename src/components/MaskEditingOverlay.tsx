import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { DesignElement } from '../editor/models/document';
import type { FabricRenderer } from '../editor/renderer/FabricRenderer';
import { getEditorCore, useEditorStore } from '../stores/editorStore';

type VectorMask = Extract<NonNullable<DesignElement['mask']>, { type: 'vector' }>;
type MaskPoints = VectorMask['points'];
type DragKind = 'node' | 'in' | 'out';

// Mask points intentionally use a wider normalized range than vector elements:
// clips legitimately extend beyond the element box (partial coverage), so node
// and handle clamps follow the schema (-10..11 points, -20..20 handles).
const NODE_MIN = -10;
const NODE_MAX = 11;
const HANDLE_MIN = -20;
const HANDLE_MAX = 20;

type DragState = {
  pointerId: number;
  id: string;
  index: number;
  kind: DragKind;
  element: DesignElement;
  mask: VectorMask;
  latestPoints: MaskPoints;
  moved: boolean;
  frame: number;
};

export type MaskNodeSelection = {
  id: string;
  index: number;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function rotationRadians(element: DesignElement): number {
  return (element.rotation * Math.PI) / 180;
}

function scenePointFor(element: DesignElement, normalizedX: number, normalizedY: number): { x: number; y: number } {
  const localX = normalizedX * element.width;
  const localY = normalizedY * element.height;
  const radians = rotationRadians(element);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: element.x + localX * cos - localY * sin,
    y: element.y + localX * sin + localY * cos,
  };
}

function normalizedPointFor(element: DesignElement, sceneX: number, sceneY: number): { x: number; y: number } {
  const radians = rotationRadians(element);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = sceneX - element.x;
  const dy = sceneY - element.y;
  const unrotatedX = dx * cos + dy * sin;
  const unrotatedY = -dx * sin + dy * cos;
  return { x: unrotatedX / element.width, y: unrotatedY / element.height };
}

function viewportPoint(scene: { x: number; y: number }, transform: number[]): { x: number; y: number } {
  return {
    x: scene.x * transform[0] + transform[4],
    y: scene.y * transform[3] + transform[5],
  };
}

function sameTransform(left: number[], right: number[]): boolean {
  return left.length === right.length && left.every((value, index) => Math.abs(value - right[index]) < 0.0001);
}

function useViewportTransform(renderer: FabricRenderer | undefined): number[] {
  const [transform, setTransform] = useState<number[]>([1, 0, 0, 1, 0, 0]);
  useEffect(() => {
    if (!renderer) return;
    let frame = 0;
    const update = () => {
      const next = [...renderer.canvas.viewportTransform];
      setTransform((current) => sameTransform(current, next) ? current : next);
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [renderer]);
  return transform;
}

function handlePresent(point: MaskPoints[number], side: 'in' | 'out'): boolean {
  return point[`${side}X`] !== undefined || point[`${side}Y`] !== undefined;
}

function handleNormalizedPoint(point: MaskPoints[number], side: 'in' | 'out'): { x: number; y: number } {
  return {
    x: point.x + (point[`${side}X`] ?? 0),
    y: point.y + (point[`${side}Y`] ?? 0),
  };
}

function replacePoint(points: MaskPoints, index: number, replace: (point: MaskPoints[number]) => MaskPoints[number]): MaskPoints {
  return points.map((point, pointIndex) => pointIndex === index ? replace(point) : point);
}

// Nearest point on a straight segment approximation — adequate for interactive
// node insertion even on curved segments; the inserted node is exact on the
// chord and refinement happens by dragging.
function nearestSegment(points: MaskPoints, target: { x: number; y: number }): { index: number; x: number; y: number; distance: number } | undefined {
  let best: { index: number; x: number; y: number; distance: number } | undefined;
  const count = points.length;
  for (let index = 0; index < count; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % count];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lengthSq = abx * abx + aby * aby;
    const t = lengthSq === 0 ? 0 : clamp(((target.x - a.x) * abx + (target.y - a.y) * aby) / lengthSq, 0, 1);
    const x = a.x + abx * t;
    const y = a.y + aby * t;
    const distance = Math.hypot(target.x - x, target.y - y);
    if (!best || distance < best.distance) best = { index, x, y, distance };
  }
  return best;
}

export function MaskEditingOverlay({
  renderer,
  elementId,
  selectedNodeIndex,
  onNodeSelectionChange,
}: {
  renderer: FabricRenderer | undefined;
  elementId: string;
  selectedNodeIndex: number | undefined;
  onNodeSelectionChange: (selection: MaskNodeSelection | undefined) => void;
}) {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | undefined>(undefined);
  const insertNodeAtRef = useRef<(x: number, y: number) => boolean>(() => false);
  const transform = useViewportTransform(renderer);

  const element = useMemo(() => {
    const found = document.elements.find((item) => item.id === elementId);
    return found?.mask?.type === 'vector' && found.visible && !found.locked ? found : undefined;
  }, [document.elements, elementId]);

  const mask = element?.mask?.type === 'vector' ? element.mask : undefined;

  if (!element || !mask || !renderer) return null;

  const selectNode = (index: number) => {
    onNodeSelectionChange({ id: element.id, index });
  };

  const restoreCoreDocument = () => {
    const coreDocument = getEditorCore().getDocument();
    useEditorStore.setState({ document: coreDocument });
    void renderer.sync(coreDocument, useEditorStore.getState().selectedIds);
  };

  const previewPoints = (id: string, points: MaskPoints) => {
    const state = useEditorStore.getState();
    const nextDocument = {
      ...state.document,
      elements: state.document.elements.map((item) => item.id === id && item.mask?.type === 'vector'
        ? { ...item, mask: { ...item.mask, points } }
        : item),
    };
    useEditorStore.setState({ document: nextDocument });
    void renderer.sync(nextDocument, state.selectedIds);
  };

  const flushPreview = (drag: DragState) => {
    if (drag.frame) {
      cancelAnimationFrame(drag.frame);
      drag.frame = 0;
    }
    previewPoints(drag.id, drag.latestPoints);
  };

  const schedulePreview = (drag: DragState, points: MaskPoints) => {
    drag.latestPoints = points;
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      if (dragRef.current !== drag) return;
      previewPoints(drag.id, drag.latestPoints);
    });
  };

  const eventScenePoint = (event: ReactPointerEvent | ReactMouseEvent): { x: number; y: number } | undefined => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const rect = svg.getBoundingClientRect();
    const viewportX = event.clientX - rect.left;
    const viewportY = event.clientY - rect.top;
    return {
      x: (viewportX - transform[4]) / transform[0],
      y: (viewportY - transform[5]) / transform[3],
    };
  };

  const commitPoints = (id: string, points: MaskPoints) => {
    return execute({
      type: 'element.update',
      payload: { id, mask: { type: 'vector', points, closed: true } },
    });
  };

  const pointsForDrag = (drag: DragState, scene: { x: number; y: number }): MaskPoints => {
    const normalized = normalizedPointFor(drag.element, scene.x, scene.y);
    const point = drag.mask.points[drag.index];
    if (!point) return drag.mask.points;
    if (drag.kind === 'node') {
      const x = round4(clamp(normalized.x, NODE_MIN, NODE_MAX));
      const y = round4(clamp(normalized.y, NODE_MIN, NODE_MAX));
      if (Math.abs(x - point.x) < 0.00001 && Math.abs(y - point.y) < 0.00001) return drag.mask.points;
      return replacePoint(drag.mask.points, drag.index, (current) => ({ ...current, x, y }));
    }
    const x = round4(clamp(normalized.x - point.x, HANDLE_MIN, HANDLE_MAX));
    const y = round4(clamp(normalized.y - point.y, HANDLE_MIN, HANDLE_MAX));
    const keyX = `${drag.kind}X` as const;
    const keyY = `${drag.kind}Y` as const;
    if (Math.abs(x - (point[keyX] ?? 0)) < 0.00001 && Math.abs(y - (point[keyY] ?? 0)) < 0.00001) return drag.mask.points;
    return replacePoint(drag.mask.points, drag.index, (current) => ({ ...current, [keyX]: x, [keyY]: y }));
  };

  const beginDrag = (event: ReactPointerEvent, index: number, kind: DragKind) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    selectNode(index);
    dragRef.current = {
      pointerId: event.pointerId,
      id: element.id,
      index,
      kind,
      element: structuredClone(element),
      mask: structuredClone(mask),
      latestPoints: structuredClone(mask.points),
      moved: false,
      frame: 0,
    };
    (event.currentTarget as SVGElement).setPointerCapture?.(event.pointerId);
  };

  const moveDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const scene = eventScenePoint(event);
    if (!scene) return;
    const points = pointsForDrag(drag, scene);
    if (points !== drag.mask.points) drag.moved = true;
    schedulePreview(drag, points);
    event.preventDefault();
    event.stopPropagation();
  };

  const endDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = undefined;
    event.preventDefault();
    event.stopPropagation();
    if (!drag.moved) return;
    flushPreview(drag);
    const result = commitPoints(drag.id, drag.latestPoints.map((point) => ({ ...point })));
    if (!result.ok) restoreCoreDocument();
  };

  // Click on the path outline inserts a node at the nearest segment position.
  const insertNodeAt = (clientX: number, clientY: number): boolean => {
    const svg = svgRef.current;
    if (!svg) return false;
    const rect = svg.getBoundingClientRect();
    const scene = {
      x: (clientX - rect.left - transform[4]) / transform[0],
      y: (clientY - rect.top - transform[5]) / transform[3],
    };
    const normalized = normalizedPointFor(element, scene.x, scene.y);
    const hit = nearestSegment(mask.points, normalized);
    if (!hit) return false;
    // Hit threshold scales with element size and zoom — roughly 8 screen px.
    const normalizedThreshold = Math.max(8 / (element.width * transform[0] || 1), 8 / (element.height * transform[3] || 1));
    if (hit.distance > normalizedThreshold) return false;
    const points = [...mask.points];
    points.splice(hit.index + 1, 0, { x: round4(hit.x), y: round4(hit.y) });
    const result = commitPoints(element.id, points);
    if (result.ok) {
      selectNode(hit.index + 1);
      return true;
    }
    return false;
  };

  insertNodeAtRef.current = insertNodeAt;

  // Chromium does not reliably hit-test svg strokes under a pointer-events:none
  // root (nodes work via class CSS; stroke paths do not), so insertion listens in
  // the capture phase and swallows clicks landing near the outline before fabric
  // or the selection layer sees them.
  useEffect(() => {
    if (!element || !mask) return;
    const handler = (event: PointerEvent) => {
      if (event.button !== 0) return;
      // Clicks starting on a node/handle circle are drags, not insertions — the
      // circle sits on the outline so proximity alone cannot distinguish them.
      const target = event.target as Element | null;
      if (target?.classList?.contains('vector-node') || target?.classList?.contains('vector-handle')) return;
      if (insertNodeAtRef.current(event.clientX, event.clientY)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('pointerdown', handler, true);
    return () => window.removeEventListener('pointerdown', handler, true);
  });

  const activeIndex = selectedNodeIndex !== undefined && selectedNodeIndex < mask.points.length ? selectedNodeIndex : undefined;
  const nodeScreenPoints = mask.points.map((point) => viewportPoint(scenePointFor(element, point.x, point.y), transform));
  const outlinePath = nodeScreenPoints.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ') + ' Z';

  return (
    <svg
      ref={svgRef}
      className="vector-editing-overlay mask-editing-overlay"
      data-testid="mask-editing-overlay"
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <path
        data-testid="mask-outline-hit"
        d={outlinePath}
        fill="none"
        stroke="#000000"
        strokeOpacity={0.01}
        strokeWidth={10}
        style={{ cursor: 'copy', pointerEvents: 'stroke' }}
      />
      <path className="mask-outline" data-testid="mask-outline" d={outlinePath} fill="none" stroke="#F59E0B" strokeWidth={1.5} strokeDasharray="4 3" pointerEvents="none" />
      {activeIndex !== undefined && mask.points[activeIndex] && (['in', 'out'] as const).map((side) => {
        const point = mask.points[activeIndex];
        if (!handlePresent(point, side)) return null;
        const handle = handleNormalizedPoint(point, side);
        const nodeScreen = viewportPoint(scenePointFor(element, point.x, point.y), transform);
        const handleScreen = viewportPoint(scenePointFor(element, handle.x, handle.y), transform);
        return (
          <g key={side}>
            <line
              className="vector-handle-line"
              x1={nodeScreen.x}
              y1={nodeScreen.y}
              x2={handleScreen.x}
              y2={handleScreen.y}
            />
            <circle
              className={`vector-handle vector-handle-${side}`}
              data-testid={`mask-handle-${side}-${activeIndex}`}
              cx={handleScreen.x}
              cy={handleScreen.y}
              r={4.5}
              onPointerDown={(event) => beginDrag(event, activeIndex, side)}
            />
          </g>
        );
      })}
      {nodeScreenPoints.map((point, index) => (
        <circle
          key={`${element.id}-mask-${index}`}
          className={`vector-node mask-node${index === activeIndex ? ' selected' : ''}`}
          data-testid={`mask-node-${index}`}
          cx={point.x}
          cy={point.y}
          r={index === activeIndex ? 6 : 5}
          onPointerDown={(event) => beginDrag(event, index, 'node')}
        />
      ))}
    </svg>
  );
}

// Full-box vector mask used when authoring starts from scratch — the user then
// shapes it by moving nodes, adding nodes on the outline, and curving handles.
export function fullBoxVectorMask(): VectorMask {
  return {
    type: 'vector',
    closed: true,
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
  };
}
