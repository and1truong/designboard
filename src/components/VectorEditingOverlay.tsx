import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { DesignElement } from '../editor/models/document';
import type { FabricRenderer } from '../editor/renderer/FabricRenderer';
import { getEditorCore, useEditorStore } from '../stores/editorStore';

type VectorElement = Extract<DesignElement, { type: 'vector' }>;
type VectorPoints = VectorElement['points'];
type DragKind = 'node' | 'in' | 'out';

type DragState = {
  pointerId: number;
  id: string;
  index: number;
  kind: DragKind;
  element: VectorElement;
  latestPoints: VectorPoints;
  moved: boolean;
  frame: number;
};

export type VectorNodeSelection = {
  id: string;
  index: number;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function rotationRadians(element: VectorElement): number {
  return (element.rotation * Math.PI) / 180;
}

function scenePointFor(element: VectorElement, normalizedX: number, normalizedY: number): { x: number; y: number } {
  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const flipX = element.flipX ? -1 : 1;
  const flipY = element.flipY ? -1 : 1;
  const localX = (normalizedX * element.width - element.width / 2) * flipX;
  const localY = (normalizedY * element.height - element.height / 2) * flipY;
  const radians = rotationRadians(element);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: centerX + localX * cos - localY * sin,
    y: centerY + localX * sin + localY * cos,
  };
}

function normalizedPointFor(element: VectorElement, sceneX: number, sceneY: number): { x: number; y: number } {
  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const radians = rotationRadians(element);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = sceneX - centerX;
  const dy = sceneY - centerY;
  const unrotatedX = dx * cos + dy * sin;
  const unrotatedY = -dx * sin + dy * cos;
  const flipX = element.flipX ? -1 : 1;
  const flipY = element.flipY ? -1 : 1;
  return {
    x: ((unrotatedX * flipX) + element.width / 2) / element.width,
    y: ((unrotatedY * flipY) + element.height / 2) / element.height,
  };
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

function handlePresent(point: VectorPoints[number], side: 'in' | 'out'): boolean {
  return point[`${side}X`] !== undefined || point[`${side}Y`] !== undefined;
}

function handleNormalizedPoint(point: VectorPoints[number], side: 'in' | 'out'): { x: number; y: number } {
  return {
    x: point.x + (point[`${side}X`] ?? 0),
    y: point.y + (point[`${side}Y`] ?? 0),
  };
}

function replacePoint(points: VectorPoints, index: number, replace: (point: VectorPoints[number]) => VectorPoints[number]): VectorPoints {
  return points.map((point, pointIndex) => pointIndex === index ? replace(point) : point);
}

export function VectorEditingOverlay({
  renderer,
  onNodeSelectionChange,
}: {
  renderer: FabricRenderer | undefined;
  onNodeSelectionChange: (selection: VectorNodeSelection | undefined) => void;
}) {
  const document = useEditorStore((state) => state.document);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const activeTool = useEditorStore((state) => state.activeTool);
  const execute = useEditorStore((state) => state.execute);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | undefined>(undefined);
  const [selectedNodeIndex, setSelectedNodeIndex] = useState<number | undefined>();
  const transform = useViewportTransform(renderer);

  const vector = useMemo(() => {
    if (activeTool !== 'select' || selectedIds.length !== 1) return undefined;
    const element = document.elements.find((item) => item.id === selectedIds[0]);
    return element?.type === 'vector' && element.visible && !element.locked ? element : undefined;
  }, [activeTool, document.elements, selectedIds]);

  if (!vector || !renderer) return null;

  const selectNode = (index: number) => {
    setSelectedNodeIndex(index);
    onNodeSelectionChange({ id: vector.id, index });
  };

  const restoreCoreDocument = () => {
    const coreDocument = getEditorCore().getDocument();
    useEditorStore.setState({ document: coreDocument });
    void renderer.sync(coreDocument, useEditorStore.getState().selectedIds);
  };

  const previewPoints = (id: string, points: VectorPoints) => {
    const state = useEditorStore.getState();
    const nextDocument = {
      ...state.document,
      elements: state.document.elements.map((element) => element.id === id && element.type === 'vector' ? { ...element, points } : element),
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

  const schedulePreview = (drag: DragState, points: VectorPoints) => {
    drag.latestPoints = points;
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      if (dragRef.current !== drag) return;
      previewPoints(drag.id, drag.latestPoints);
    });
  };

  const eventScenePoint = (event: ReactPointerEvent): { x: number; y: number } | undefined => {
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

  const pointsForDrag = (drag: DragState, scene: { x: number; y: number }): VectorPoints => {
    const normalized = normalizedPointFor(drag.element, scene.x, scene.y);
    const point = drag.element.points[drag.index];
    if (!point) return drag.element.points;
    if (drag.kind === 'node') {
      const x = round4(clamp(normalized.x, 0, 1));
      const y = round4(clamp(normalized.y, 0, 1));
      if (Math.abs(x - point.x) < 0.00001 && Math.abs(y - point.y) < 0.00001) return drag.element.points;
      return replacePoint(drag.element.points, drag.index, (current) => ({ ...current, x, y }));
    }
    const x = round4(clamp(normalized.x - point.x, -2, 2));
    const y = round4(clamp(normalized.y - point.y, -2, 2));
    const keyX = `${drag.kind}X` as const;
    const keyY = `${drag.kind}Y` as const;
    if (Math.abs(x - (point[keyX] ?? 0)) < 0.00001 && Math.abs(y - (point[keyY] ?? 0)) < 0.00001) return drag.element.points;
    return replacePoint(drag.element.points, drag.index, (current) => ({ ...current, [keyX]: x, [keyY]: y }));
  };

  const beginDrag = (event: ReactPointerEvent, index: number, kind: DragKind) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    selectNode(index);
    dragRef.current = {
      pointerId: event.pointerId,
      id: vector.id,
      index,
      kind,
      element: structuredClone(vector),
      latestPoints: structuredClone(vector.points),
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
    if (points !== drag.element.points) drag.moved = true;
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
    const point = drag.latestPoints[drag.index];
    const original = drag.element.points[drag.index];
    if (!point || !original) {
      restoreCoreDocument();
      return;
    }
    const result = drag.kind === 'node'
      ? execute({ type: 'vector.moveNode', payload: { id: drag.id, index: drag.index, x: point.x, y: point.y } })
      : execute({
        type: 'vector.setNodeHandles',
        payload: {
          id: drag.id,
          index: drag.index,
          [drag.kind]: {
            x: point[`${drag.kind}X`] ?? 0,
            y: point[`${drag.kind}Y`] ?? 0,
          },
        },
      });
    if (!result.ok) restoreCoreDocument();
  };

  const activeIndex = selectedNodeIndex !== undefined && selectedNodeIndex < vector.points.length ? selectedNodeIndex : undefined;
  const nodeScreenPoints = vector.points.map((point) => viewportPoint(scenePointFor(vector, point.x, point.y), transform));

  return (
    <svg
      ref={svgRef}
      className="vector-editing-overlay"
      data-testid="vector-editing-overlay"
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {activeIndex !== undefined && vector.points[activeIndex] && (['in', 'out'] as const).map((side) => {
        const point = vector.points[activeIndex];
        if (!handlePresent(point, side)) return null;
        const handle = handleNormalizedPoint(point, side);
        const nodeScreen = viewportPoint(scenePointFor(vector, point.x, point.y), transform);
        const handleScreen = viewportPoint(scenePointFor(vector, handle.x, handle.y), transform);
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
              data-testid={`vector-handle-${side}-${activeIndex}`}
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
          key={`${vector.id}-${index}`}
          className={`vector-node${index === activeIndex ? ' selected' : ''}`}
          data-testid={`vector-node-${index}`}
          cx={point.x}
          cy={point.y}
          r={index === activeIndex ? 6 : 5}
          onPointerDown={(event) => beginDrag(event, index, 'node')}
        />
      ))}
    </svg>
  );
}
