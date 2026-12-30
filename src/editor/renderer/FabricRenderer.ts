import { ActiveSelection, Canvas, Point, Rect, util, type FabricObject, type TPointerEventInfo } from 'fabric';
import { getPageElements, type DesignDocument } from '../models/document';
import { createFabricObject, elementIdOf, fabricObjectToPatch, isViewportOnly, type WrivenFabricObject } from './fabricObjects';
import { animatedElements, animationStartState, animationTargetDelta, animationTimelineMs, captureFabricState, easingName } from '../animation';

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
  const rotation = object.getTotalAngle();
  const objectWithText = object as FabricObject & { text?: string };
  const xy = object.getXY();
  const patch: Record<string, unknown> = {
    x: Math.round(xy.x * 100) / 100,
    y: Math.round(xy.y * 100) / 100,
    width: Math.max(1, Math.round(width * 100) / 100),
    height: Math.max(1, Math.round(height * 100) / 100),
    rotation: Math.round(rotation * 100) / 100,
    flipX: Boolean(object.flipX),
    flipY: Boolean(object.flipY),
    opacity: object.opacity ?? 1,
  };
  if (typeof objectWithText.text === 'string') {
    patch.content = objectWithText.text;
    delete patch.height;
  }
  return patch;
}

export interface RendererPerformanceStats {
  documentSyncs: number;
  selectionSyncs: number;
  lastDocumentSyncMs: number;
  lastSelectionSyncMs: number;
  lastObjectsCreated: number;
  lastObjectsReused: number;
  totalObjectsCreated: number;
  totalObjectsReused: number;
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? 'null' : stableSerialize(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableSerialize(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

const assetFingerprintCache = new Map<string, string>();

function hashAssetDataUrl(dataUrl: string): string {
  const cached = assetFingerprintCache.get(dataUrl);
  if (cached) return cached;
  let hash = 2166136261;
  for (let index = 0; index < dataUrl.length; index += 1) {
    hash ^= dataUrl.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const fingerprint = `${dataUrl.length}:${(hash >>> 0).toString(36)}`;
  if (assetFingerprintCache.size >= 100) {
    const oldestKey = assetFingerprintCache.keys().next().value;
    if (oldestKey) assetFingerprintCache.delete(oldestKey);
  }
  assetFingerprintCache.set(dataUrl, fingerprint);
  return fingerprint;
}

function elementFingerprint(element: DesignDocument['elements'][number], document: DesignDocument): string {
  const asset = element.type === 'image' ? document.assets.find((item) => item.id === element.assetId) : undefined;
  return stableSerialize({
    element,
    asset: asset ? {
      id: asset.id,
      width: asset.width,
      height: asset.height,
      mimeType: asset.mimeType,
      fingerprint: hashAssetDataUrl(asset.dataUrl),
    } : undefined,
  });
}

function closeEnough(left: unknown, right: unknown, tolerance = 0.76): boolean {
  return Math.abs(Number(left ?? 0) - Number(right ?? 0)) <= tolerance;
}

function objectGeometryMatches(object: FabricObject, element: DesignDocument['elements'][number]): boolean {
  const patch = fabricObjectToPatch(object);
  if (!closeEnough(patch.x, element.x) || !closeEnough(patch.y, element.y) || !closeEnough(patch.width, element.width)) return false;
  if (element.type !== 'text' && !closeEnough(patch.height, element.height)) return false;
  if (!closeEnough(patch.rotation, element.rotation) || !closeEnough(patch.opacity, element.opacity, 0.01)) return false;
  return Boolean(patch.flipX) === Boolean(element.flipX) && Boolean(patch.flipY) === Boolean(element.flipY);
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
  private document: DesignDocument | undefined;
  private verticalSnapTargets: Array<{ position: number; elementId?: string }> = [];
  private horizontalSnapTargets: Array<{ position: number; elementId?: string }> = [];
  private verticalGuide: FabricObject | undefined;
  private horizontalGuide: FabricObject | undefined;
  private expandingSelection = false;
  private animationPlaybackToken = 0;
  private animationRestore: Array<{ object: FabricObject; state: ReturnType<typeof captureFabricState> }> = [];
  private objectCache = new Map<string, { fingerprint: string; object: WrivenFabricObject }>();
  private performanceStats: RendererPerformanceStats = {
    documentSyncs: 0,
    selectionSyncs: 0,
    lastDocumentSyncMs: 0,
    lastSelectionSyncMs: 0,
    lastObjectsCreated: 0,
    lastObjectsReused: 0,
    totalObjectsCreated: 0,
    totalObjectsReused: 0,
  };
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
    this.animationPlaybackToken += 1;
    this.animationRestore = [];
    const token = ++this.syncToken;
    this.document = document;
    this.verticalGuide = undefined;
    this.horizontalGuide = undefined;
    this.verticalSnapTargets = [0, document.width / 2, document.width].map((position) => ({ position }));
    this.horizontalSnapTargets = [0, document.height / 2, document.height].map((position) => ({ position }));
    const pageElements = getPageElements(document);
    for (const element of pageElements) {
      if (!element.visible || element.role === 'background') continue;
      this.verticalSnapTargets.push(
        { position: element.x, elementId: element.id },
        { position: element.x + element.width / 2, elementId: element.id },
        { position: element.x + element.width, elementId: element.id },
      );
      this.horizontalSnapTargets.push(
        { position: element.y, elementId: element.id },
        { position: element.y + element.height / 2, elementId: element.id },
        { position: element.y + element.height, elementId: element.id },
      );
    }
    const startedAt = performance.now();
    const activeIds = new Set(pageElements.map((element) => element.id));
    for (const id of this.objectCache.keys()) {
      if (!activeIds.has(id)) this.objectCache.delete(id);
    }
    const objects = [] as FabricObject[];
    let objectsCreated = 0;
    let objectsReused = 0;
    for (const element of pageElements) {
      const fingerprint = elementFingerprint(element, document);
      const cached = this.objectCache.get(element.id);
      let object: WrivenFabricObject;
      if (cached && cached.fingerprint === fingerprint && objectGeometryMatches(cached.object, element)) {
        object = cached.object;
        object.set({
          visible: element.visible,
          selectable: !element.locked,
          evented: !element.locked,
          hasControls: !element.locked,
        });
        objectsReused += 1;
      } else {
        object = await createFabricObject(element, document);
        objectsCreated += 1;
      }
      this.objectCache.set(element.id, { fingerprint, object });
      objects.push(object);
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

    this.performanceStats.documentSyncs += 1;
    this.performanceStats.lastDocumentSyncMs = performance.now() - startedAt;
    this.performanceStats.lastObjectsCreated = objectsCreated;
    this.performanceStats.lastObjectsReused = objectsReused;
    this.performanceStats.totalObjectsCreated += objectsCreated;
    this.performanceStats.totalObjectsReused += objectsReused;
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

  selectObjects(selectedIds: string[]): boolean {
    if (this.isSyncing || this.disposed) return false;
    const startedAt = performance.now();
    const objectsById = new Map<string, FabricObject>();
    for (const object of this.canvas.getObjects()) {
      const id = elementIdOf(object);
      if (id) objectsById.set(id, object);
    }
    if (selectedIds.some((id) => !objectsById.has(id))) return false;
    const selectedObjects = selectedIds.map((id) => objectsById.get(id)!).filter(Boolean);
    this.isSyncing = true;
    if (selectedObjects.length === 1) {
      this.canvas.setActiveObject(selectedObjects[0]);
    } else if (selectedObjects.length > 1) {
      this.canvas.setActiveObject(new ActiveSelection(selectedObjects, { canvas: this.canvas }));
    } else {
      this.canvas.discardActiveObject();
    }
    this.performanceStats.selectionSyncs += 1;
    this.performanceStats.lastSelectionSyncMs = performance.now() - startedAt;
    this.canvas.requestRenderAll();
    requestAnimationFrame(() => {
      this.isSyncing = false;
    });
    return true;
  }

  getPerformanceStats(): RendererPerformanceStats {
    return { ...this.performanceStats };
  }

  playAnimations(ids?: string[]): number {
    const document = this.document;
    if (!document) return 0;
    this.stopAnimations();
    const elements = animatedElements(document, ids);
    if (!elements.length) return 0;
    const token = ++this.animationPlaybackToken;
    const elementById = new Map(elements.map((element) => [element.id, element]));
    const objects = this.canvas.getObjects().filter((object) => {
      const id = elementIdOf(object);
      return id && elementById.has(id);
    }) as WrivenFabricObject[];
    const easingByName = util.ease as unknown as Record<string, (timeElapsed: number, startValue: number, byValue: number, duration: number) => number>;

    for (const object of objects) {
      const element = elementById.get(elementIdOf(object) ?? '');
      const animation = element?.animation;
      if (!animation) continue;
      const final = captureFabricState(object);
      this.animationRestore.push({ object, state: final });
      const start = animationStartState(final, animation);
      const target = animationTargetDelta(start, final);
      if (!Object.keys(target).length) continue;
      const easing = animation.easing === 'linear'
        ? (timeElapsed: number, startValue: number, byValue: number, duration: number) => startValue + byValue * (timeElapsed / duration)
        : easingByName[easingName(animation)] ?? util.ease.defaultEasing;
      const startCycle = (firstCycle: boolean) => {
        if (token !== this.animationPlaybackToken || this.disposed) return;
        object.set(start);
        object.setCoords();
        object.animate(target, {
          duration: animation.durationMs,
          delay: firstCycle ? animation.delayMs : 0,
          easing,
          abort: () => token !== this.animationPlaybackToken || this.disposed,
          onChange: () => this.canvas.requestRenderAll(),
          onComplete: () => {
            if (token !== this.animationPlaybackToken || this.disposed) return;
            object.set(final);
            object.setCoords();
            this.canvas.requestRenderAll();
            if (animation.loop) window.setTimeout(() => startCycle(false), 90);
          },
        });
      };
      startCycle(true);
    }
    return animationTimelineMs(elements);
  }

  stopAnimations(): void {
    this.animationPlaybackToken += 1;
    for (const item of this.animationRestore) {
      item.object.set(item.state);
      item.object.setCoords();
    }
    this.animationRestore = [];
    this.canvas.requestRenderAll();
  }

  dispose(): void {
    this.animationPlaybackToken += 1;
    this.objectCache.clear();
    this.disposed = true;
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
    void this.canvas.dispose();
  }

  private attachEvents(): void {
    this.canvas.on('selection:created', (event) => {
      if (!this.isSyncing) this.handleSelection(event.selected ?? []);
    });
    this.canvas.on('selection:updated', (event) => {
      if (!this.isSyncing) this.handleSelection(event.selected ?? []);
    });
    this.canvas.on('selection:cleared', () => {
      if (!this.isSyncing) this.callbacks.onSelectionChange([]);
    });

    this.canvas.on('object:moving', (event) => {
      if (event.target) this.snapMovingObject(event.target);
    });

    this.canvas.on('object:modified', (event) => {
      const target = event.target;
      this.hideGuides();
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
      this.hideGuides();
      if (event && !isViewportOnly(event.target)) {
        this.callbacks.onSceneClick({ x: event.scenePoint.x, y: event.scenePoint.y }, elementIdOf(event.target));
      }
    };
    this.canvas.on('mouse:up', endPan);
  }

  private snapMovingObject(object: FabricObject): void {
    const document = this.document;
    if (!document || object instanceof ActiveSelection) return;
    object.setCoords();
    const rect = object.getBoundingRect();
    const zoom = this.getZoom();
    const threshold = 8 / zoom;
    const movingId = elementIdOf(object);
    const verticalPoints = [rect.left, rect.left + rect.width / 2, rect.left + rect.width];
    const horizontalPoints = [rect.top, rect.top + rect.height / 2, rect.top + rect.height];
    let bestX: { delta: number; position: number } | undefined;
    let bestY: { delta: number; position: number } | undefined;
    for (const target of this.verticalSnapTargets) {
      if (target.elementId === movingId) continue;
      for (const point of verticalPoints) {
        const delta = target.position - point;
        if (!bestX || Math.abs(delta) < Math.abs(bestX.delta)) bestX = { delta, position: target.position };
      }
    }
    for (const target of this.horizontalSnapTargets) {
      if (target.elementId === movingId) continue;
      for (const point of horizontalPoints) {
        const delta = target.position - point;
        if (!bestY || Math.abs(delta) < Math.abs(bestY.delta)) bestY = { delta, position: target.position };
      }
    }

    let snappedX: number | undefined;
    let snappedY: number | undefined;
    if (bestX && Math.abs(bestX.delta) <= threshold) {
      object.left = (object.left ?? 0) + bestX.delta;
      snappedX = bestX.position;
    }
    if (bestY && Math.abs(bestY.delta) <= threshold) {
      object.top = (object.top ?? 0) + bestY.delta;
      snappedY = bestY.position;
    }
    if (snappedX !== undefined || snappedY !== undefined) {
      object.setCoords();
      this.showGuides(snappedX, snappedY, document);
    } else {
      this.hideGuides();
    }
  }

  private guideObject(vertical: boolean, position: number, document: DesignDocument): FabricObject {
    const thickness = Math.max(0.7, 1.2 / this.getZoom());
    const guide = new Rect({
      left: vertical ? position - thickness / 2 : 0,
      top: vertical ? 0 : position - thickness / 2,
      width: vertical ? thickness : document.width,
      height: vertical ? document.height : thickness,
      fill: '#F43F5E',
      selectable: false,
      evented: false,
      hoverCursor: 'default',
      excludeFromExport: true,
    }) as FabricObject & { data?: { viewportOnly: boolean } };
    guide.data = { viewportOnly: true };
    return guide;
  }

  private showGuides(x: number | undefined, y: number | undefined, document: DesignDocument): void {
    const thickness = Math.max(0.7, 1.2 / this.getZoom());
    if (x === undefined) {
      if (this.verticalGuide) this.canvas.remove(this.verticalGuide);
      this.verticalGuide = undefined;
    } else if (this.verticalGuide) {
      this.verticalGuide.set({ left: x - thickness / 2, top: 0, width: thickness, height: document.height });
    } else {
      this.verticalGuide = this.guideObject(true, x, document);
      this.canvas.add(this.verticalGuide);
    }

    if (y === undefined) {
      if (this.horizontalGuide) this.canvas.remove(this.horizontalGuide);
      this.horizontalGuide = undefined;
    } else if (this.horizontalGuide) {
      this.horizontalGuide.set({ left: 0, top: y - thickness / 2, width: document.width, height: thickness });
    } else {
      this.horizontalGuide = this.guideObject(false, y, document);
      this.canvas.add(this.horizontalGuide);
    }
  }

  private hideGuides(render = true): void {
    if (this.verticalGuide) this.canvas.remove(this.verticalGuide);
    if (this.horizontalGuide) this.canvas.remove(this.horizontalGuide);
    this.verticalGuide = undefined;
    this.horizontalGuide = undefined;
    if (render) this.canvas.requestRenderAll();
  }

  private handleSelection(objects: FabricObject[]): void {
    if (this.expandingSelection) return;
    const expanded = this.expandGroupedSelection(objects);
    this.emitSelection(expanded);
  }

  private expandGroupedSelection(objects: FabricObject[]): FabricObject[] {
    const document = this.document;
    if (!document || !objects.length) return objects;
    const selectedIds = new Set(objects.map((object) => elementIdOf(object)).filter((id): id is string => Boolean(id)));
    const groupIds = new Set(document.elements.filter((element) => selectedIds.has(element.id) && element.groupId).map((element) => element.groupId as string));
    if (!groupIds.size) return objects;
    const wantedIds = new Set(selectedIds);
    for (const element of document.elements) {
      if (element.groupId && groupIds.has(element.groupId)) wantedIds.add(element.id);
    }
    if (wantedIds.size === selectedIds.size) return objects;
    const expanded = this.canvas.getObjects().filter((object) => wantedIds.has(elementIdOf(object) ?? ''));
    if (!expanded.length) return objects;
    this.expandingSelection = true;
    if (expanded.length === 1) {
      this.canvas.setActiveObject(expanded[0]);
    } else {
      this.canvas.setActiveObject(new ActiveSelection(expanded, { canvas: this.canvas }));
    }
    this.canvas.requestRenderAll();
    this.expandingSelection = false;
    return expanded;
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
