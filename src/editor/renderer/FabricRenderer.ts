import { ActiveSelection, Canvas, Point, Rect, cache as fabricCache, util, type FabricObject, type TPointerEventInfo } from 'fabric';
import { getActivePageId, getPageElements, getPageFrame, type DesignDocument } from '../models/document';
import { layoutDropSlot, layoutForChild } from '../models/autoLayout';
import { safeAreaForPage, type SafeAreaSpec } from '../presets';
import { createFabricObject, declarationFromRichStyle, elementIdOf, fabricObjectToPatch, isViewportOnly, textRangesFromFabricObject, type WrivenFabricObject } from './fabricObjects';
import { adjustTextStyleRangesForEdit, applyTextStyleRange, type RichTextStyle, type TextStyleRange } from '../models/textStyles';
import { animatedElements, animationStartState, animationTargetDelta, animationTimelineMs, captureFabricState, easingName } from '../animation';

interface FabricRendererCallbacks {
  onSelectionChange: (ids: string[]) => void;
  onObjectsCommit: (commits: Array<{ id: string; patch: Record<string, unknown> }>) => void;
  onSceneClick: (point: { x: number; y: number }, targetId?: string) => void;
  onElementDoubleClick?: (targetId?: string) => void;
  onZoomChange: (zoom: number) => void;
  onTextEditingChange?: (id?: string) => void;
  onScenePointerMove?: (point: { x: number; y: number }) => void;
}

export interface TextSelectionSnapshot {
  id: string;
  start: number;
  end: number;
  content?: string;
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
    patch.styleRanges = textRangesFromFabricObject(object);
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

function patchAlreadyApplied(element: DesignDocument['elements'][number], patch: Record<string, unknown>): boolean {
  return Object.entries(patch).every(([key, value]) => stableSerialize(value) === stableSerialize((element as unknown as Record<string, unknown>)[key]));
}

function objectGeometryMatches(object: FabricObject, element: DesignDocument['elements'][number]): boolean {
  const patch = fabricObjectToPatch(object);
  if (!closeEnough(patch.x, element.x) || !closeEnough(patch.y, element.y) || !closeEnough(patch.width, element.width)) return false;
  if (element.type !== 'text' && !closeEnough(patch.height, element.height)) return false;
  if (!closeEnough(patch.rotation, element.rotation) || !closeEnough(patch.opacity, element.opacity, 0.01)) return false;
  return Boolean(patch.flipX) === Boolean(element.flipX) && Boolean(patch.flipY) === Boolean(element.flipY);
}

type SceneRenderMode = 'none' | 'dirty' | 'full';

interface SceneReconcileResult {
  mode: SceneRenderMode;
  dirtyObjects: FabricObject[];
}

interface SceneRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function rectsIntersect(left: SceneRect, right: SceneRect): boolean {
  return left.left < right.left + right.width
    && left.left + left.width > right.left
    && left.top < right.top + right.height
    && left.top + left.height > right.top;
}

function unionRects(rects: SceneRect[]): SceneRect | undefined {
  if (!rects.length) return undefined;
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.left + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height));
  return { left, top, width: right - left, height: bottom - top };
}

function expandRect(rect: SceneRect, padding: number): SceneRect {
  return { left: rect.left - padding, top: rect.top - padding, width: rect.width + padding * 2, height: rect.height + padding * 2 };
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
  private verticalGuideEl: HTMLDivElement | undefined;
  private layoutDropGuideEl: HTMLDivElement | undefined;
  private layoutDragChildren: { id: string; startX: number; startY: number; children: Array<{ object: FabricObject; left: number; top: number }> } | undefined;
  private horizontalGuideEl: HTMLDivElement | undefined;
  private expandingSelection = false;
  private animationPlaybackToken = 0;
  private animationRestore: Array<{ object: FabricObject; state: ReturnType<typeof captureFabricState> }> = [];
  private objectCache = new Map<string, { fingerprint: string; object: WrivenFabricObject }>();
  private artboard: WrivenFabricObject | undefined;
  private safeArea: WrivenFabricObject | undefined;
  private artboardKey = '';
  private panStartTransform: number[] | undefined;
  private panOffset = { x: 0, y: 0 };
  private panSelectionBackup: FabricObject[] | undefined;
  private movePreviousRect: SceneRect | undefined;
  private pendingMoveDirtyRects: SceneRect[] = [];
  private moveRenderFrame = 0;
  private zoomPreview: { baseZoom: number; targetZoom: number; origin: Point } | undefined;
  private zoomCommitTimer = 0;
  private editingTextState: { id: string; content: string; styleRanges: TextStyleRange[] } | undefined;
  private lastTextSelection: TextSelectionSnapshot | undefined;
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
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (!['b', 'i', 'u'].includes(key)) return;
    const target = this.canvas.getActiveObject() as (FabricObject & {
      text?: string;
      isEditing?: boolean;
      fontWeight?: unknown;
      selectionStart?: number;
      selectionEnd?: number;
      getSelectionStyles?: (start?: number, end?: number, complete?: boolean) => Array<Record<string, unknown>>;
      setSelectionStyles?: (style: Record<string, unknown>, start?: number, end?: number) => void;
    }) | undefined;
    if (!target?.isEditing || typeof target.text !== 'string' || !target.getSelectionStyles || !target.setSelectionStyles) return;
    const start = Math.min(target.selectionStart ?? 0, target.selectionEnd ?? 0);
    const end = Math.max(target.selectionStart ?? 0, target.selectionEnd ?? 0);
    if (start === end) return;
    const styles = target.getSelectionStyles(start, end, true);
    if (!styles.length) return;
    let semanticStyle: Record<string, unknown>;
    if (key === 'b') {
      const allBold = styles.every((style) => Number(style.fontWeight) >= 600);
      const baseWeight = Number(target.fontWeight ?? 400);
      semanticStyle = { fontWeight: allBold ? (baseWeight >= 600 ? 400 : baseWeight) : 700 };
    } else if (key === 'i') {
      const allItalic = styles.every((style) => style.fontStyle === 'italic');
      semanticStyle = { fontStyle: allItalic ? 'normal' : 'italic' };
    } else {
      const allUnderlined = styles.every((style) => Boolean(style.underline));
      semanticStyle = { underline: !allUnderlined };
    }
    target.setSelectionStyles(semanticStyle, start, end);
    const editingId = elementIdOf(target);
    if (this.editingTextState && editingId === this.editingTextState.id) {
      this.editingTextState.styleRanges = applyTextStyleRange(
        this.editingTextState.content,
        this.editingTextState.styleRanges,
        start,
        end,
        semanticStyle,
      );
    }
    target.dirty = true;
    this.canvas.requestRenderAll();
    event.preventDefault();
    event.stopPropagation();
  };
  private keyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space') this.spacePressed = false;
  };

  private fontLoadingDone = () => {
    if (this.disposed) return;
    fabricCache.clearFontCache('Inter');
    for (const object of this.canvas.getObjects()) {
      const textObject = object as FabricObject & { text?: string; initDimensions?: () => void };
      if (typeof textObject.text !== 'string' || typeof textObject.initDimensions !== 'function') continue;
      textObject.initDimensions();
      object.setCoords();
      object.dirty = true;
    }
    this.canvas.requestRenderAll();
  };

  constructor(element: HTMLCanvasElement, callbacks: FabricRendererCallbacks) {
    this.callbacks = callbacks;
    this.canvas = new Canvas(element, {
      preserveObjectStacking: true,
      selection: true,
      stopContextMenu: true,
      fireRightClick: true,
      uniformScaling: false,
      renderOnAddRemove: false,
    });
    if (typeof window !== 'undefined') (window as unknown as { __wrivenCanvas?: Canvas }).__wrivenCanvas = this.canvas;
    this.canvas.selectionColor = 'rgba(99, 102, 241, 0.12)';
    this.canvas.selectionBorderColor = '#6366F1';
    this.canvas.selectionLineWidth = 1;
    this.attachEvents();
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    window.document.fonts.addEventListener('loadingdone', this.fontLoadingDone);
    void window.document.fonts.ready.then(this.fontLoadingDone);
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
    if (this.zoomPreview) this.commitZoomPreview();
    const next = Math.max(0.05, Math.min(4, zoom));
    const point = center ?? new Point((this.canvas.width || 1) / 2, (this.canvas.height || 1) / 2);
    this.canvas.zoomToPoint(point, next);
    this.canvas.requestRenderAll();
    this.callbacks.onZoomChange(next);
  }

  private activeTextTarget(): (FabricObject & {
    text?: string;
    isEditing?: boolean;
    selectionStart?: number;
    selectionEnd?: number;
    setSelectionStyles?: (style: Record<string, unknown>, start?: number, end?: number) => void;
  }) | undefined {
    return this.canvas.getActiveObject() as FabricObject & {
      text?: string;
      isEditing?: boolean;
      selectionStart?: number;
      selectionEnd?: number;
      setSelectionStyles?: (style: Record<string, unknown>, start?: number, end?: number) => void;
    } | undefined;
  }

  private selectionRangeOf(target: { selectionStart?: number; selectionEnd?: number }): { start: number; end: number } | undefined {
    const start = Math.min(target.selectionStart ?? 0, target.selectionEnd ?? 0);
    const end = Math.max(target.selectionStart ?? 0, target.selectionEnd ?? 0);
    return start === end ? undefined : { start, end };
  }

  formatTextSelection(style: RichTextStyle): boolean {
    const target = this.activeTextTarget();
    if (!target?.isEditing || typeof target.text !== 'string' || !target.setSelectionStyles) return false;
    const range = this.selectionRangeOf(target);
    if (!range) return false;
    target.setSelectionStyles(declarationFromRichStyle(style) as Record<string, unknown>, range.start, range.end);
    const id = elementIdOf(target);
    if (this.editingTextState && id === this.editingTextState.id) {
      this.editingTextState.styleRanges = applyTextStyleRange(
        this.editingTextState.content,
        this.editingTextState.styleRanges,
        range.start,
        range.end,
        style,
      );
    }
    target.dirty = true;
    this.canvas.requestRenderAll();
    return true;
  }

  finishTextEditing(): void {
    const target = this.activeTextTarget() as (FabricObject & { isEditing?: boolean; exitEditing?: () => void }) | undefined;
    if (target?.isEditing && typeof target.exitEditing === 'function') target.exitEditing();
  }

  getTextSelectionSnapshot(): TextSelectionSnapshot | undefined {
    const target = this.activeTextTarget();
    const id = target ? elementIdOf(target) : undefined;
    if (id && typeof target?.text === 'string') {
      const range = this.selectionRangeOf(target);
      if (range) return { id, ...range, content: target.text };
    }
    return this.lastTextSelection;
  }

  private ensureArtboard(document: DesignDocument): FabricObject {
    const frame = getPageFrame(document);
    const options = {
      left: 0,
      top: 0,
      width: frame.width,
      height: frame.height,
      fill: frame.background,
      stroke: '#CBD5E1',
      strokeWidth: 1 / this.getZoom(),
      selectable: false,
      evented: false,
      hoverCursor: 'default',
      excludeFromExport: true,
      shadow: null,
    };
    if (!this.artboard) {
      this.artboard = new Rect(options) as FabricObject & { data?: { viewportOnly: boolean } };
      this.artboard.data = { viewportOnly: true };
    } else {
      this.artboard.set(options);
    }
    if (!this.canvas.getObjects().includes(this.artboard)) {
      this.canvas.add(this.artboard);
    }
    if (this.canvas.item(0) !== this.artboard) {
      this.canvas.moveObjectTo(this.artboard, 0);
    }
    return this.artboard;
  }


  private ensureSafeArea(safeArea: SafeAreaSpec | undefined): boolean {
    if (!safeArea) {
      if (this.safeArea) {
        this.canvas.remove(this.safeArea);
        this.safeArea = undefined;
      }
      return false;
    }
    const options = {
      left: safeArea.x,
      top: safeArea.y,
      width: safeArea.width,
      height: safeArea.height,
      fill: 'rgba(34, 197, 94, 0.025)',
      stroke: '#22C55E',
      strokeWidth: 1 / this.getZoom(),
      strokeDashArray: [7 / this.getZoom(), 5 / this.getZoom()],
      selectable: false,
      evented: false,
      hoverCursor: 'default',
      excludeFromExport: true,
      shadow: null,
    };
    if (!this.safeArea) {
      this.safeArea = new Rect(options) as FabricObject & { data?: { viewportOnly: boolean } };
      this.safeArea.data = { viewportOnly: true };
    } else {
      this.safeArea.set(options);
    }
    if (!this.canvas.getObjects().includes(this.safeArea)) {
      this.canvas.add(this.safeArea);
    }
    if (this.canvas.item(1) !== this.safeArea) {
      this.canvas.moveObjectTo(this.safeArea, 1);
    }
    return true;
  }

  private reconcileScene(objects: FabricObject[], document: DesignDocument): SceneReconcileResult {
    this.hideGuides();
    const beforeObjects = this.canvas.getObjects().filter((object) => !isViewportOnly(object));
    const beforeObjectSet = new Set(beforeObjects);
    const frame = getPageFrame(document);
    const activePage = document.pages.find((page) => page.id === getActivePageId(document)) ?? document.pages[0];
    const safeArea = activePage ? safeAreaForPage(activePage) : undefined;
    const nextArtboardKey = stableSerialize({ width: frame.width, height: frame.height, background: frame.background, zoom: this.getZoom(), safeArea });
    const artboardChanged = this.artboardKey !== nextArtboardKey;
    this.ensureArtboard(document);
    const hasSafeArea = this.ensureSafeArea(safeArea);
    this.artboardKey = nextArtboardKey;
    const activeObject = this.canvas.getActiveObject();
    const activeObjects = activeObject instanceof ActiveSelection
      ? activeObject.getObjects()
      : activeObject
        ? [activeObject]
        : [];

    const desiredObjects = new Set(objects);
    const staleObjects = beforeObjects.filter((object) => !desiredObjects.has(object));
    if (activeObjects.some((object) => !desiredObjects.has(object))) this.canvas.discardActiveObject();
    if (staleObjects.length) this.canvas.remove(...staleObjects);

    const existingObjects = new Set(this.canvas.getObjects().filter((object) => !isViewportOnly(object)));
    const missingObjects = objects.filter((object) => !existingObjects.has(object));
    if (missingObjects.length) this.canvas.add(...missingObjects);

    let orderChanged = false;
    for (const [index, object] of objects.entries()) {
      const canvasIndex = index + 1;
      if (this.canvas.item(canvasIndex) !== object) {
        orderChanged = true;
        this.canvas.moveObjectTo(object, canvasIndex);
      }
    }
    if (hasSafeArea && this.safeArea && this.canvas.item(objects.length + 1) !== this.safeArea) {
      orderChanged = true;
      this.canvas.moveObjectTo(this.safeArea, objects.length + 1);
    }

    const sharedBeforeOrder = beforeObjects.filter((object) => desiredObjects.has(object));
    const sharedAfterOrder = objects.filter((object) => beforeObjectSet.has(object));
    const sharedOrderChanged = sharedBeforeOrder.length !== sharedAfterOrder.length
      || sharedBeforeOrder.some((object, index) => sharedAfterOrder[index] !== object);
    const dirtyObjects = [...staleObjects, ...missingObjects];
    const hasVisibleScene = beforeObjects.length > 0;
    const visualOrderChanged = orderChanged && sharedOrderChanged;

    if (!hasVisibleScene || artboardChanged || visualOrderChanged || dirtyObjects.length > 8) {
      return { mode: 'full', dirtyObjects };
    }
    if (!dirtyObjects.length) return { mode: orderChanged ? 'full' : 'none', dirtyObjects };
    return { mode: 'dirty', dirtyObjects };
  }

  private objectSceneRect(object: FabricObject, refreshCoords = false): SceneRect {
    if (refreshCoords) object.setCoords();
    const bounds = object.getBoundingRect();
    const shadow = object.shadow as { blur?: number; offsetX?: number; offsetY?: number } | null;
    const shadowPadding = shadow ? (shadow.blur ?? 0) + Math.max(Math.abs(shadow.offsetX ?? 0), Math.abs(shadow.offsetY ?? 0)) : 0;
    const padding = 16 / this.getZoom() + shadowPadding + 2;
    return {
      left: bounds.left - padding,
      top: bounds.top - padding,
      width: bounds.width + padding * 2,
      height: bounds.height + padding * 2,
    };
  }

  private viewportClipRect(sceneRect: SceneRect): SceneRect | undefined {
    const transform = this.canvas.viewportTransform;
    const points = [
      new Point(sceneRect.left, sceneRect.top).transform(transform),
      new Point(sceneRect.left + sceneRect.width, sceneRect.top).transform(transform),
      new Point(sceneRect.left, sceneRect.top + sceneRect.height).transform(transform),
      new Point(sceneRect.left + sceneRect.width, sceneRect.top + sceneRect.height).transform(transform),
    ];
    const left = Math.max(0, Math.floor(Math.min(...points.map((point) => point.x)) - 1));
    const top = Math.max(0, Math.floor(Math.min(...points.map((point) => point.y)) - 1));
    const right = Math.min(this.canvas.width ?? 0, Math.ceil(Math.max(...points.map((point) => point.x)) + 1));
    const bottom = Math.min(this.canvas.height ?? 0, Math.ceil(Math.max(...points.map((point) => point.y)) + 1));
    if (right <= left || bottom <= top) return undefined;
    return { left, top, width: right - left, height: bottom - top };
  }

  private renderDirtyRects(sceneRects: SceneRect[]): boolean {
    const clipRects = sceneRects.map((rect) => this.viewportClipRect(rect)).filter((rect): rect is SceneRect => Boolean(rect));
    if (!clipRects.length) return true;

    const objectsToRender = this.canvas.getObjects().filter((object) => {
      const objectRect = this.objectSceneRect(object);
      return sceneRects.some((sceneRect) => rectsIntersect(objectRect, sceneRect));
    });
    if (!objectsToRender.length) return false;
    this.canvas.cancelRequestedRender();
    const context = this.canvas.getContext();
    context.save();
    context.beginPath();
    for (const clipRect of clipRects) context.rect(clipRect.left, clipRect.top, clipRect.width, clipRect.height);
    context.clip();
    this.canvas.renderCanvas(context, objectsToRender);
    context.restore();
    return true;
  }

  private renderDirtyRect(sceneRect: SceneRect): boolean {
    return this.renderDirtyRects([sceneRect]);
  }

  private renderDirtyObjects(dirtyObjects: FabricObject[], document: DesignDocument): boolean {
    const sceneRect = unionRects(dirtyObjects.map((object) => this.objectSceneRect(object)));
    if (!sceneRect) return false;
    const frame = getPageFrame(document);
    const sceneArea = Math.max(1, frame.width * frame.height);
    if ((sceneRect.width * sceneRect.height) / sceneArea > 0.3) return false;
    return this.renderDirtyRect(sceneRect);
  }

  private renderSelectionDirty(objects: FabricObject[]): boolean {
    const sceneRect = unionRects(objects.map((object) => this.objectSceneRect(object)));
    if (!sceneRect) return false;
    return this.renderDirtyRect(expandRect(sceneRect, 20 / this.getZoom()));
  }

  private cancelMoveDirtyRender(): void {
    if (this.moveRenderFrame) cancelAnimationFrame(this.moveRenderFrame);
    this.moveRenderFrame = 0;
    this.pendingMoveDirtyRects = [];
  }

  private scheduleMoveDirtyRender(sceneRects: SceneRect[]): void {
    this.pendingMoveDirtyRects.push(...sceneRects);
    if (this.moveRenderFrame) return;
    this.moveRenderFrame = requestAnimationFrame(() => {
      this.moveRenderFrame = 0;
      const dirtyRects = this.pendingMoveDirtyRects;
      this.pendingMoveDirtyRects = [];
      if (dirtyRects.length) this.renderDirtyRects(dirtyRects);
    });
  }

  private previewZoom(zoom: number, origin: Point): void {
    if (!this.zoomPreview) {
      this.zoomPreview = { baseZoom: this.getZoom(), targetZoom: this.getZoom(), origin };
      this.canvas.wrapperEl.style.transformOrigin = '0 0';
      this.canvas.wrapperEl.style.willChange = 'transform';
    }
    const preview = this.zoomPreview;
    preview.origin = origin;
    preview.targetZoom = Math.max(0.05, Math.min(4, zoom));
    const scale = preview.targetZoom / preview.baseZoom;
    const x = origin.x * (1 - scale);
    const y = origin.y * (1 - scale);
    this.canvas.wrapperEl.style.transform = `matrix(${scale}, 0, 0, ${scale}, ${x}, ${y})`;
    this.callbacks.onZoomChange(preview.targetZoom);
    if (this.zoomCommitTimer) window.clearTimeout(this.zoomCommitTimer);
    this.zoomCommitTimer = window.setTimeout(() => this.commitZoomPreview(), 140);
  }

  private commitZoomPreview(): void {
    if (!this.zoomPreview) return;
    if (this.zoomCommitTimer) window.clearTimeout(this.zoomCommitTimer);
    this.zoomCommitTimer = 0;
    const { targetZoom, origin } = this.zoomPreview;
    this.zoomPreview = undefined;
    this.canvas.wrapperEl.style.transform = '';
    this.canvas.wrapperEl.style.transformOrigin = '';
    this.canvas.wrapperEl.style.willChange = '';
    this.canvas.zoomToPoint(origin, targetZoom);
    this.canvas.calcViewportBoundaries();
    this.canvas.renderAll();
    this.callbacks.onZoomChange(this.getZoom());
  }

  async sync(document: DesignDocument, selectedIds: string[] = []): Promise<void> {
    this.animationPlaybackToken += 1;
    this.animationRestore = [];
    this.cancelMoveDirtyRender();
    this.movePreviousRect = undefined;
    const token = ++this.syncToken;
    this.document = document;
    this.hideGuides();
    const frame = getPageFrame(document);
    this.verticalSnapTargets = [0, frame.width / 2, frame.width].map((position) => ({ position }));
    this.horizontalSnapTargets = [0, frame.height / 2, frame.height].map((position) => ({ position }));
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

    this.isSyncing = true;
    const reconcile = this.reconcileScene(objects, document);

    this.performanceStats.documentSyncs += 1;
    this.performanceStats.lastDocumentSyncMs = performance.now() - startedAt;
    this.performanceStats.lastObjectsCreated = objectsCreated;
    this.performanceStats.lastObjectsReused = objectsReused;
    this.performanceStats.totalObjectsCreated += objectsCreated;
    this.performanceStats.totalObjectsReused += objectsReused;
    if (reconcile.mode === 'full' || (reconcile.mode === 'dirty' && !this.renderDirtyObjects(reconcile.dirtyObjects, document))) {
      this.canvas.requestRenderAll();
    }
    requestAnimationFrame(() => {
      if (token !== this.syncToken || this.disposed) return;
      const selectedObjects = objects.filter((object) => selectedIds.includes(elementIdOf(object) ?? ''));
      const activeObject = this.canvas.getActiveObject();
      let selectionChanged = false;
      if (selectedObjects.length === 1) {
        selectionChanged = activeObject !== selectedObjects[0];
        if (selectionChanged) this.canvas.setActiveObject(selectedObjects[0]);
      } else if (selectedObjects.length > 1) {
        const activeMembers = activeObject instanceof ActiveSelection ? activeObject.getObjects() : [];
        selectionChanged = activeMembers.length !== selectedObjects.length
          || selectedObjects.some((object) => !activeMembers.includes(object));
        if (selectionChanged) this.canvas.setActiveObject(new ActiveSelection(selectedObjects, { canvas: this.canvas }));
      } else if (activeObject) {
        this.canvas.discardActiveObject();
        selectionChanged = true;
      }
      if (selectionChanged) {
        const renderedDirty = reconcile.mode === 'dirty' && (selectedObjects.length === 0 || this.renderSelectionDirty(selectedObjects));
        if (!renderedDirty) this.canvas.requestRenderAll();
      }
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
    this.cancelMoveDirtyRender();
    if (this.zoomCommitTimer) window.clearTimeout(this.zoomCommitTimer);
    this.disposed = true;
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
    window.document.fonts.removeEventListener('loadingdone', this.fontLoadingDone);
    void this.canvas.dispose();
  }

  private attachEvents(): void {
    this.canvas.on('mouse:dblclick', (event) => {
      this.callbacks.onElementDoubleClick?.(elementIdOf(event.target));
    });
    // Fabric 7 changed the event payload: `selected` on selection:updated now carries
    // only newly added objects, not the full selection — read the canonical current
    // selection from the canvas instead.
    this.canvas.on('selection:created', () => {
      if (!this.isSyncing) this.handleSelection(this.canvas.getActiveObjects());
    });
    this.canvas.on('selection:updated', () => {
      if (!this.isSyncing) this.handleSelection(this.canvas.getActiveObjects());
    });
    this.canvas.on('selection:cleared', () => {
      if (!this.isSyncing) this.callbacks.onSelectionChange([]);
    });

    this.canvas.on('before:transform', (event) => {
      const transform = (event as { transform?: { action?: string; target?: FabricObject } }).transform;
      if (transform?.action === 'drag' && transform.target && !(transform.target instanceof ActiveSelection)) {
        this.movePreviousRect = this.objectSceneRect(transform.target, true);
      }
    });

    this.canvas.on('object:moving', (event) => {
      if (!event.target) return;
      this.snapMovingObject(event.target);
      this.followLayoutChildren(event.target);
      this.updateLayoutDropIndicator(event.target);
      if (event.target instanceof ActiveSelection) return;
      const currentRect = this.objectSceneRect(event.target, true);
      const dirtyRects = [...(this.movePreviousRect ? [this.movePreviousRect] : []), currentRect];
      this.movePreviousRect = currentRect;
      this.scheduleMoveDirtyRender(dirtyRects);
    });

    this.canvas.on('object:modified', (event) => {
      const target = event.target;
      this.movePreviousRect = undefined;
      this.hideGuides();
      this.hideLayoutDropIndicator();
      this.layoutDragChildren = undefined;
      this.commitTarget(target);
    });

    this.canvas.on('text:editing:entered', (event) => {
      const target = (event as unknown as { target?: FabricObject }).target;
      const id = target ? elementIdOf(target) : undefined;
      const element = id ? this.document?.elements.find((item) => item.id === id) : undefined;
      const text = (target as unknown as { text?: string } | undefined)?.text;
      if (!id || element?.type !== 'text' || typeof text !== 'string') return;
      this.editingTextState = { id, content: text, styleRanges: structuredClone(element.styleRanges) };
      this.lastTextSelection = undefined;
      this.callbacks.onTextEditingChange?.(id);
    });

    this.canvas.on('text:selection:changed', (event) => {
      const target = (event as unknown as { target?: FabricObject }).target;
      window.setTimeout(() => {
        if (this.disposed || !target) return;
        const id = elementIdOf(target);
        const range = this.selectionRangeOf(target as { selectionStart?: number; selectionEnd?: number });
        if (id && range) this.lastTextSelection = { id, ...range, content: (target as { text?: string }).text };
      }, 0);
    });

    this.canvas.on('text:changed', (event) => {
      const target = (event as unknown as { target?: FabricObject }).target;
      const id = target ? elementIdOf(target) : undefined;
      const text = (target as unknown as { text?: string } | undefined)?.text;
      if (!id || !this.editingTextState || this.editingTextState.id !== id || typeof text !== 'string') return;
      this.editingTextState.styleRanges = adjustTextStyleRangesForEdit(this.editingTextState.content, text, this.editingTextState.styleRanges);
      this.editingTextState.content = text;
    });

    this.canvas.on('text:editing:exited', (event) => {
      const target = (event as unknown as { target?: FabricObject }).target;
      const id = target ? elementIdOf(target) : undefined;
      const range = target ? this.selectionRangeOf(target as { selectionStart?: number; selectionEnd?: number }) : undefined;
      if (id && range) this.lastTextSelection = { id, ...range, content: (target as { text?: string }).text };
      this.commitTarget(target);
      this.editingTextState = undefined;
      this.callbacks.onTextEditingChange?.(undefined);
    });

    this.canvas.on('mouse:wheel', (event) => {
      const native = event.e;
      native.preventDefault();
      native.stopPropagation();
      const delta = native.deltaY;
      const factor = delta > 0 ? 0.92 : 1.08;
      this.previewZoom((this.zoomPreview?.targetZoom ?? this.getZoom()) * factor, event.viewportPoint);
    });

    this.canvas.on('mouse:down:before', (event) => {
      const native = event.e as MouseEvent;
      this.commitZoomPreview();
      if (this.spacePressed || native.button === 1 || native.altKey) {
        this.canvas.skipTargetFind = true;
        this.panSelectionBackup = this.canvas.getActiveObjects();
      }
    });

    this.canvas.on('mouse:down', (event) => {
      const native = event.e as MouseEvent;
      if (this.spacePressed || native.button === 1 || native.altKey) {
        this.commitZoomPreview();
        this.panning = true;
        this.lastPanClient = { x: native.clientX, y: native.clientY };
        this.panStartTransform = [...this.canvas.viewportTransform];
        this.panOffset = { x: 0, y: 0 };
        this.canvas.wrapperEl.style.willChange = 'transform';
        this.canvas.setCursor('grabbing');
        native.preventDefault();
        return;
      }
    });

    this.canvas.on('mouse:move', (event) => {
      if (this.callbacks.onScenePointerMove && event.scenePoint) {
        this.callbacks.onScenePointerMove({ x: event.scenePoint.x, y: event.scenePoint.y });
      }
      if (!this.panning || !this.lastPanClient) return;
      const native = event.e as MouseEvent;
      const dx = native.clientX - this.lastPanClient.x;
      const dy = native.clientY - this.lastPanClient.y;
      this.lastPanClient = { x: native.clientX, y: native.clientY };
      this.panOffset.x += dx;
      this.panOffset.y += dy;
      this.canvas.wrapperEl.style.transform = `translate(${this.panOffset.x}px, ${this.panOffset.y}px)`;
      native.preventDefault();
    });

    const endPan = (event?: TPointerEventInfo) => {
      this.canvas.skipTargetFind = false;
      if (this.panning) {
        this.panning = false;
        this.lastPanClient = undefined;
        this.canvas.setCursor('default');
        if (this.panStartTransform) {
          const nextTransform = [...this.panStartTransform];
          nextTransform[4] += this.panOffset.x;
          nextTransform[5] += this.panOffset.y;
          this.canvas.viewportTransform = nextTransform as typeof this.canvas.viewportTransform;
          this.canvas.calcViewportBoundaries();
        }
        this.panStartTransform = undefined;
        this.panOffset = { x: 0, y: 0 };
        this.canvas.wrapperEl.style.transform = '';
        this.canvas.wrapperEl.style.willChange = '';
        if (this.panSelectionBackup?.length && !this.canvas.getActiveObjects().length) {
          const restored = this.panSelectionBackup.length === 1
            ? this.panSelectionBackup[0]
            : new ActiveSelection(this.panSelectionBackup, { canvas: this.canvas });
          this.canvas.setActiveObject(restored);
          this.handleSelection(this.panSelectionBackup);
        }
        this.panSelectionBackup = undefined;
        this.canvas.renderAll();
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

  sceneToClient(point: { x: number; y: number }): { x: number; y: number } {
    const transform = this.canvas.viewportTransform;
    if (!transform) return point;
    return {
      x: transform[0] * point.x + transform[2] * point.y + transform[4],
      y: transform[1] * point.x + transform[3] * point.y + transform[5],
    };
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

  private followLayoutChildren(object: FabricObject): void {
    const id = elementIdOf(object);
    const element = id ? this.document?.elements.find((item) => item.id === id) : undefined;
    if (!id || !element || element.type !== 'layout') {
      this.layoutDragChildren = undefined;
      return;
    }
    if (!this.layoutDragChildren || this.layoutDragChildren.id !== id) {
      const children = element.children
        .map((entry) => this.canvas.getObjects().find((candidate) => elementIdOf(candidate) === entry.id))
        .filter((child): child is FabricObject => Boolean(child))
        .map((child) => ({ object: child, left: child.left ?? 0, top: child.top ?? 0 }));
      this.layoutDragChildren = { id, startX: element.x, startY: element.y, children };
    }
    const dx = (object.left ?? element.x) - this.layoutDragChildren.startX;
    const dy = (object.top ?? element.y) - this.layoutDragChildren.startY;
    for (const child of this.layoutDragChildren.children) {
      child.object.set({ left: child.left + dx, top: child.top + dy });
      child.object.setCoords();
      child.object.dirty = true;
    }
  }

  private updateLayoutDropIndicator(object: FabricObject): void {
    const id = elementIdOf(object);
    const document = this.document;
    const layout = id && document ? layoutForChild(document, id) : undefined;
    if (!id || !document || !layout) {
      this.hideLayoutDropIndicator();
      return;
    }
    const bounds = object.getBoundingRect();
    const slot = layoutDropSlot(document, layout, id, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    if (!slot) {
      this.hideLayoutDropIndicator();
      return;
    }
    if (!this.layoutDropGuideEl) {
      const element = window.document.createElement('div');
      element.style.position = 'absolute';
      element.style.background = 'rgba(99, 102, 241, 0.9)';
      element.style.pointerEvents = 'none';
      element.style.display = 'none';
      element.style.zIndex = '4';
      element.style.borderRadius = '2px';
      this.canvas.wrapperEl.appendChild(element);
      this.layoutDropGuideEl = element;
    }
    const viewport = this.canvas.viewportTransform;
    const thickness = 3;
    const x1 = slot.x1 * viewport[0] + viewport[4];
    const y1 = slot.y1 * viewport[3] + viewport[5];
    const x2 = slot.x2 * viewport[0] + viewport[4];
    const y2 = slot.y2 * viewport[3] + viewport[5];
    const guide = this.layoutDropGuideEl;
    guide.style.left = `${Math.min(x1, x2) - (x1 === x2 ? thickness / 2 : 0)}px`;
    guide.style.top = `${Math.min(y1, y2) - (y1 === y2 ? thickness / 2 : 0)}px`;
    guide.style.width = `${x1 === x2 ? thickness : Math.abs(x2 - x1)}px`;
    guide.style.height = `${y1 === y2 ? thickness : Math.abs(y2 - y1)}px`;
    guide.style.display = 'block';
  }

  private hideLayoutDropIndicator(): void {
    if (this.layoutDropGuideEl) this.layoutDropGuideEl.style.display = 'none';
  }

  private ensureGuideElement(vertical: boolean): HTMLDivElement {
    const existing = vertical ? this.verticalGuideEl : this.horizontalGuideEl;
    if (existing) return existing;
    const element = window.document.createElement('div');
    element.style.position = 'absolute';
    element.style.background = 'rgba(244, 63, 94, 0.55)';
    element.style.pointerEvents = 'none';
    element.style.display = 'none';
    element.style.zIndex = '3';
    this.canvas.wrapperEl.appendChild(element);
    if (vertical) this.verticalGuideEl = element;
    else this.horizontalGuideEl = element;
    return element;
  }

  private showGuides(x: number | undefined, y: number | undefined, document: DesignDocument): void {
    const viewport = this.canvas.viewportTransform;
    const thickness = 1;
    if (x === undefined) {
      if (this.verticalGuideEl) this.verticalGuideEl.style.display = 'none';
    } else {
      const guide = this.ensureGuideElement(true);
      guide.style.left = `${x * viewport[0] + viewport[4] - thickness / 2}px`;
      guide.style.top = `${viewport[5]}px`;
      guide.style.width = `${thickness}px`;
      guide.style.height = `${getPageFrame(document).height * viewport[3]}px`;
      guide.style.display = 'block';
    }

    if (y === undefined) {
      if (this.horizontalGuideEl) this.horizontalGuideEl.style.display = 'none';
    } else {
      const guide = this.ensureGuideElement(false);
      guide.style.left = `${viewport[4]}px`;
      guide.style.top = `${y * viewport[3] + viewport[5] - thickness / 2}px`;
      guide.style.width = `${getPageFrame(document).width * viewport[0]}px`;
      guide.style.height = `${thickness}px`;
      guide.style.display = 'block';
    }
  }

  private hideGuides(): void {
    if (this.verticalGuideEl) this.verticalGuideEl.style.display = 'none';
    if (this.horizontalGuideEl) this.horizontalGuideEl.style.display = 'none';
    this.hideLayoutDropIndicator();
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
      const patch = patchFromObject(object);
      const semantic = this.document?.elements.find((element) => element.id === id);
      if (semantic?.type === 'text' && typeof patch.content === 'string') {
        patch.styleRanges = this.editingTextState?.id === id
          ? structuredClone(this.editingTextState.styleRanges)
          : adjustTextStyleRangesForEdit(semantic.content, patch.content, semantic.styleRanges);
      }
      if (semantic && patchAlreadyApplied(semantic, patch)) return [];
      return [{ id, patch }];
    });
    if (commits.length) this.callbacks.onObjectsCommit(commits);
  }
}
