import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { DesignElement } from '../editor/models/document';
import type { FabricRenderer } from '../editor/renderer/FabricRenderer';
import { getEditorCore, useEditorStore } from '../stores/editorStore';

type ImageElement = Extract<DesignElement, { type: 'image' }>;

type DragState = {
  pointerId: number;
  id: string;
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
  latestPanX: number;
  latestPanY: number;
  moved: boolean;
  frame: number;
};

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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function ImagePanOverlay({ renderer, imageId }: { renderer: FabricRenderer | undefined; imageId: string }) {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const hostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | undefined>(undefined);
  const transform = useViewportTransform(renderer);

  const element = document.elements.find((item) => item.id === imageId && item.type === 'image') as ImageElement | undefined;
  if (!element || !element.visible || element.locked || !renderer) return null;

  const zoom = transform[0] || 1;
  const radians = (element.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const halfW = element.width / 2;
  const halfH = element.height / 2;
  const centerSceneX = element.x + halfW * cos - halfH * sin;
  const centerSceneY = element.y + halfW * sin + halfH * cos;
  const centerViewportX = centerSceneX * transform[0] + transform[4];
  const centerViewportY = centerSceneY * transform[3] + transform[5];

  const restoreCoreDocument = () => {
    const coreDocument = getEditorCore().getDocument();
    useEditorStore.setState({ document: coreDocument });
    void renderer.sync(coreDocument, useEditorStore.getState().selectedIds);
  };

  const previewPan = (id: string, panX: number, panY: number) => {
    const state = useEditorStore.getState();
    const nextDocument = {
      ...state.document,
      elements: state.document.elements.map((item) => item.id === id && item.type === 'image' ? { ...item, panX, panY } : item),
    };
    useEditorStore.setState({ document: nextDocument });
    void renderer.sync(nextDocument, state.selectedIds);
  };

  const flushPreview = (drag: DragState) => {
    if (drag.frame) {
      cancelAnimationFrame(drag.frame);
      drag.frame = 0;
    }
    previewPan(drag.id, drag.latestPanX, drag.latestPanY);
  };

  const schedulePreview = (drag: DragState, panX: number, panY: number) => {
    drag.latestPanX = panX;
    drag.latestPanY = panY;
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      if (dragRef.current !== drag) return;
      previewPan(drag.id, drag.latestPanX, drag.latestPanY);
    });
  };

  const panForDrag = (drag: DragState, clientX: number, clientY: number): { panX: number; panY: number } => {
    const dxScene = (clientX - drag.startClientX) / zoom;
    const dyScene = (clientY - drag.startClientY) / zoom;
    const radians = (element.rotation * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const unrotatedX = dxScene * cos + dyScene * sin;
    const unrotatedY = -dxScene * sin + dyScene * cos;
    const flipX = element.flipX ? -1 : 1;
    const flipY = element.flipY ? -1 : 1;
    return {
      panX: round2(drag.startPanX + unrotatedX * flipX),
      panY: round2(drag.startPanY + unrotatedY * flipY),
    };
  };

  const beginDrag = (event: ReactPointerEvent) => {
    if (event.button !== 0 || dragRef.current) return;
    event.stopPropagation();
    event.preventDefault();
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      id: element.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: element.panX ?? 0,
      startPanY: element.panY ?? 0,
      latestPanX: element.panX ?? 0,
      latestPanY: element.panY ?? 0,
      moved: false,
      frame: 0,
    };
  };

  const moveDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const next = panForDrag(drag, event.clientX, event.clientY);
    if (Math.abs(next.panX - drag.startPanX) > 0.01 || Math.abs(next.panY - drag.startPanY) > 0.01) drag.moved = true;
    if (!drag.moved) return;
    schedulePreview(drag, next.panX, next.panY);
  };

  const endDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = undefined;
    if (!drag.moved) return;
    flushPreview(drag);
    const result = execute({
      type: 'element.update',
      payload: { id: drag.id, panX: drag.latestPanX, panY: drag.latestPanY },
    });
    if (!result.ok) restoreCoreDocument();
  };

  return (
    <div ref={hostRef} className="image-pan-overlay-root" data-testid="image-pan-overlay">
      <div
        className="image-pan-surface"
        data-testid="image-pan-surface"
        style={{
          left: centerViewportX,
          top: centerViewportY,
          width: Math.max(4, element.width * zoom),
          height: Math.max(4, element.height * zoom),
          transform: `translate(-50%, -50%) rotate(${element.rotation}deg)`,
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          useEditorStore.getState().setImagePanMode(undefined);
        }}
        onPointerDown={beginDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <span className="image-pan-hint">Drag to position image · Esc to finish</span>
      </div>
    </div>
  );
}
