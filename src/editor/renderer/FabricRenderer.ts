import { ActiveSelection, Canvas, Point, Rect, type FabricObject, type TPointerEventInfo } from 'fabric';
import type { DesignDocument } from '../models/document';
import { createFabricObject, elementIdOf, isViewportOnly } from './fabricObjects';

interface FabricRendererCallbacks {
  onSelectionChange: (ids: string[]) => void;
  onObjectsCommit: (commits: Array<{ id: string; patch: Record<string, unknown> }>) => void;
  onSceneClick: (point: { x: number; y: number }, targetId?: string) => void;
  onZoomChange: (zoom: number) => void;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function patchFromObject(object: FabricObject): Record<string, unknown> {
  object.setCoords();
  const [topLeft, topRight, , bottomLeft] = object.getCoords();
  const fallbackWidth = (object.width ?? 1) * (object.scaleX || 1);
  const fallbackHeight = (object.height ?? 1) * (object.scaleY || 1);
  const width = topLeft && topRight ? distance(topLeft, topRight) : fallbackWidth;
  const height = topLeft && bottomLeft ? distance(topLeft, bottomLeft) : fallbackHeight;
  const rotation = topLeft && topRight ? Math.atan2(topRight.y - topLeft.y, topRight.x - topLeft.x) * 180 / Math.PI : object.angle ?? 0;
  const objectWithText = object as FabricObject & { text?: string };
  const patch: Record<string, unknown> = {
    x: Math.round((topLeft?.x ?? object.left ?? 0) * 100) / 100,
    y: Math.round((topLeft?.y ?? object.top ?? 0) * 100) / 100,
    width: Math.max(1, Math.round(width * 100) / 100),
    height: Math.max(1, Math.round(height * 100) / 100),
    rotation: Math.round(rotation * 100) / 100,
    opacity: object.opacity ?? 1,
  };
  if (typeof objectWithText.text === 'string') patch.content = objectWithText.text;
  return patch;
}

export class FabricRenderer {
  readonly canvas: Canvas;
  private callbacks: FabricRendererCallbacks;
  private syncToken = 0;
  private panning = false;
  private lastPanClient: { x: number; y: number } | undefined;
  private spacePressed = false;
  private isSyncing = false;
  private disposed = false;
  private keyDown = (event: KeyboardEvent) => {
    if (event.code === 'Space') this.spacePressed = true;
  };
  private keyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space') this.spacePressed = false;
  };

  constructor(element: HTMLCanvasElement, callbacks: FabricRendererCallbacks) {
    this.callbacks = callbacks;
    this.canvas = new Canvas(element, {
      preserveObjectStacking: true,
      selection: true,
      stopContextMenu: true,
      fireRightClick: true,
      uniformScaling: false,
    });
    this.canvas.selectionColor = 'rgba(99, 102, 241, 0.12)';
    this.canvas.selectionBorderColor = '#6366F1';
    this.canvas.selectionLineWidth = 1;
    this.attachEvents();
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
  }

  resize(width: number, height: number): void {
    this.canvas.setDimensions({ width, height });
    this.canvas.requestRenderAll();
  }

  getZoom(): number {
    return this.canvas.viewportTransform[0] || 1;
  }

  fit(documentWidth: number, documentHeight: number): void {
    const width = this.canvas.width || 1;
    const height = this.canvas.height || 1;
    const padding = 72;
    const zoom = Math.max(0.05, Math.min(4, Math.min((width - padding) / documentWidth, (height - padding) / documentHeight)));
    const x = (width - documentWidth * zoom) / 2;
    const y = (height - documentHeight * zoom) / 2;
    this.canvas.viewportTransform = [zoom, 0, 0, zoom, x, y];
    this.canvas.requestRenderAll();
    this.callbacks.onZoomChange(zoom);
  }

  setZoom(zoom: number, center?: Point): void {
    const next = Math.max(0.05, Math.min(4, zoom));
    const point = center ?? new Point((this.canvas.width || 1) / 2, (this.canvas.height || 1) / 2);
    this.canvas.zoomToPoint(point, next);
    this.canvas.requestRenderAll();
    this.callbacks.onZoomChange(next);
  }

  async sync(document: DesignDocument, selectedIds: string[] = []): Promise<void> {
    const token = ++this.syncToken;
    const objects = [] as FabricObject[];
    for (const element of document.elements) {
      objects.push(await createFabricObject(element, document));
    }
    if (this.disposed || token !== this.syncToken) return;

    const currentTransform = [...this.canvas.viewportTransform];
    this.isSyncing = true;
    this.canvas.clear();
    this.canvas.viewportTransform = currentTransform as typeof this.canvas.viewportTransform;

    const artboard = new Rect({
      left: 0,
      top: 0,
      width: document.width,
      height: document.height,
      fill: document.background,
      stroke: '#CBD5E1',
      strokeWidth: 1 / this.getZoom(),
      selectable: false,
      evented: false,
      hoverCursor: 'default',
      excludeFromExport: true,
      shadow: null,
    }) as FabricObject & { data?: { viewportOnly: boolean } };
    artboard.data = { viewportOnly: true };
    this.canvas.add(artboard);
    this.canvas.add(...objects);

    this.canvas.requestRenderAll();
    requestAnimationFrame(() => {
      if (token !== this.syncToken || this.disposed) return;
      const selectedObjects = objects.filter((object) => selectedIds.includes(elementIdOf(object) ?? ''));
      if (selectedObjects.length === 1) {
        this.canvas.setActiveObject(selectedObjects[0]);
      } else if (selectedObjects.length > 1) {
        this.canvas.setActiveObject(new ActiveSelection(selectedObjects, { canvas: this.canvas }));
      }
      this.canvas.requestRenderAll();
      this.isSyncing = false;
    });
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
    void this.canvas.dispose();
  }

  private attachEvents(): void {
    this.canvas.on('selection:created', (event) => {
      if (!this.isSyncing) this.emitSelection(event.selected ?? []);
    });
    this.canvas.on('selection:updated', (event) => {
      if (!this.isSyncing) this.emitSelection(event.selected ?? []);
    });
    this.canvas.on('selection:cleared', () => {
      if (!this.isSyncing) this.callbacks.onSelectionChange([]);
    });

    this.canvas.on('object:modified', (event) => {
      const target = event.target;
      this.commitTarget(target);
    });

    this.canvas.on('text:editing:exited', (event) => {
      const target = (event as unknown as { target?: FabricObject }).target;
      this.commitTarget(target);
    });

    this.canvas.on('mouse:wheel', (event) => {
      const native = event.e;
      native.preventDefault();
      native.stopPropagation();
      const delta = native.deltaY;
      const factor = delta > 0 ? 0.92 : 1.08;
      this.setZoom(this.getZoom() * factor, event.viewportPoint);
    });

    this.canvas.on('mouse:down', (event) => {
      const native = event.e as MouseEvent;
      if (this.spacePressed || native.button === 1 || native.altKey) {
        this.panning = true;
        this.lastPanClient = { x: native.clientX, y: native.clientY };
        this.canvas.setCursor('grabbing');
        native.preventDefault();
        return;
      }
    });

    this.canvas.on('mouse:move', (event) => {
      if (!this.panning || !this.lastPanClient) return;
      const native = event.e as MouseEvent;
      const dx = native.clientX - this.lastPanClient.x;
      const dy = native.clientY - this.lastPanClient.y;
      this.lastPanClient = { x: native.clientX, y: native.clientY };
      const transform = this.canvas.viewportTransform;
      transform[4] += dx;
      transform[5] += dy;
      this.canvas.requestRenderAll();
    });

    const endPan = (event?: TPointerEventInfo) => {
      if (this.panning) {
        this.panning = false;
        this.lastPanClient = undefined;
        this.canvas.setCursor('default');
        event?.e.preventDefault();
        return;
      }
      if (event && !isViewportOnly(event.target)) {
        this.callbacks.onSceneClick({ x: event.scenePoint.x, y: event.scenePoint.y }, elementIdOf(event.target));
      }
    };
    this.canvas.on('mouse:up', endPan);
  }

  private emitSelection(objects: FabricObject[]): void {
    const ids = objects.map((object) => elementIdOf(object)).filter((id): id is string => Boolean(id));
    this.callbacks.onSelectionChange(ids);
  }

  private commitTarget(target: FabricObject | undefined): void {
    if (!target) return;
    const targets = target instanceof ActiveSelection ? target.getObjects() : [target];
    const commits = targets.flatMap((object) => {
      const id = elementIdOf(object);
      if (!id) return [];
      return [{ id, patch: patchFromObject(object) }];
    });
    if (commits.length) this.callbacks.onObjectsCommit(commits);
  }
}
