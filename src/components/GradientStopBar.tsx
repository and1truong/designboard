import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { GradientStop, ShapeGradient } from '../editor/models/paint';
import { normalizeGradientStops } from '../editor/models/paint';
import { getEditorCore, getRenderer, useEditorStore } from '../stores/editorStore';

function hexWithOpacity(color: string, opacity: number): string {
  const hex = color.replace('#', '').slice(0, 6);
  const alpha = Math.round(Math.max(0, Math.min(1, opacity)) * 255).toString(16).padStart(2, '0');
  return `#${hex}${alpha}`;
}

function gradientCss(stops: GradientStop[]): string {
  const parts = normalizeGradientStops(stops).map((stop) => `${hexWithOpacity(stop.color, stop.opacity)} ${Math.round(stop.offset * 10000) / 100}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

function nearestColor(stops: GradientStop[], offset: number): string {
  const sorted = normalizeGradientStops(stops);
  let best = sorted[0];
  for (const stop of sorted) {
    if (Math.abs(stop.offset - offset) < Math.abs(best.offset - offset)) best = stop;
  }
  return best.color;
}

type DragState = {
  pointerId: number;
  index: number;
  latestStops: GradientStop[];
  moved: boolean;
  frame: number;
};

export function GradientStopBar({
  elementId,
  gradient,
  onCommit,
}: {
  elementId: string;
  gradient: ShapeGradient;
  onCommit: (gradient: ShapeGradient) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | undefined>(undefined);
  const [dragIndex, setDragIndex] = useState<number | undefined>(undefined);
  const [previewStops, setPreviewStops] = useState<GradientStop[] | undefined>(undefined);

  const stops = previewStops ?? gradient.stops;

  const restoreCoreDocument = () => {
    const renderer = getRenderer();
    const coreDocument = getEditorCore().getDocument();
    useEditorStore.setState({ document: coreDocument });
    if (renderer) void renderer.sync(coreDocument, useEditorStore.getState().selectedIds);
  };

  const previewDocumentStops = (nextStops: GradientStop[]) => {
    const renderer = getRenderer();
    if (!renderer) return;
    const state = useEditorStore.getState();
    const nextGradient = { ...gradient, stops: nextStops } as ShapeGradient;
    const nextDocument = {
      ...state.document,
      elements: state.document.elements.map((element) => element.id === elementId ? { ...element, gradient: nextGradient } : element),
    };
    useEditorStore.setState({ document: nextDocument });
    void renderer.sync(nextDocument, state.selectedIds);
  };

  const schedulePreview = (drag: DragState) => {
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      if (dragRef.current !== drag) return;
      setPreviewStops(drag.latestStops);
      previewDocumentStops(drag.latestStops);
    });
  };

  const offsetForEvent = (event: ReactPointerEvent): number => {
    const bar = barRef.current;
    if (!bar) return 0;
    const rect = bar.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  };

  const beginDrag = (event: ReactPointerEvent, sortedIndex: number) => {
    if (event.button !== 0 || dragRef.current) return;
    event.stopPropagation();
    event.preventDefault();
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      index: sortedIndex,
      latestStops: stops.map((stop) => ({ ...stop })),
      moved: false,
      frame: 0,
    };
    setDragIndex(sortedIndex);
  };

  const moveDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const offset = Math.round(offsetForEvent(event) * 1000) / 1000;
    const current = drag.latestStops[drag.index];
    if (!current || Math.abs(current.offset - offset) < 0.001) return;
    drag.moved = true;
    drag.latestStops = drag.latestStops.map((stop, stopIndex) => stopIndex === drag.index ? { ...stop, offset } : stop);
    schedulePreview(drag);
  };

  const endDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = undefined;
    setDragIndex(undefined);
    if (!drag.moved) return;
    if (drag.frame) {
      cancelAnimationFrame(drag.frame);
      drag.frame = 0;
    }
    const finalStops = normalizeGradientStops(drag.latestStops);
    setPreviewStops(undefined);
    restoreCoreDocument();
    onCommit({ ...gradient, stops: finalStops } as ShapeGradient);
  };

  const addStop = (event: ReactPointerEvent) => {
    if (dragRef.current) return;
    if ((event.target as HTMLElement).dataset.testid !== 'gradient-stop-bar') return;
    if (gradient.stops.length >= 16) return;
    const offset = Math.round(offsetForEvent(event) * 1000) / 1000;
    const color = nearestColor(gradient.stops, offset);
    onCommit({
      ...gradient,
      stops: normalizeGradientStops([...gradient.stops, { offset, color, opacity: 1 }]),
    } as ShapeGradient);
  };

  return (
    <div className="gradient-stop-bar-wrap">
      <div
        ref={barRef}
        className="gradient-stop-bar"
        data-testid="gradient-stop-bar"
        style={{ background: gradientCss(stops) }}
        onPointerDown={addStop}
      >
        {stops.map((stop, index) => (
          <div
            key={`${index}-${stop.color}`}
            className={`gradient-stop-marker${index === dragIndex ? ' dragging' : ''}`}
            data-testid={`gradient-stop-marker-${index}`}
            style={{ left: `${stop.offset * 100}%`, background: hexWithOpacity(stop.color, stop.opacity) }}
            onPointerDown={(event) => beginDrag(event, index)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        ))}
      </div>
      <p className="helper-text">Drag markers to move stops; click empty bar to add a stop.</p>
    </div>
  );
}
