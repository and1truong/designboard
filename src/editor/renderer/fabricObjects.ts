import {
  Color,
  Ellipse,
  FabricImage,
  FixedLayout,
  Gradient,
  Group,
  LayoutManager,
  Line,
  Path,
  Rect,
  Shadow,
  Textbox,
  filters as fabricFilters,
  FabricObject,
} from 'fabric';

// Fabric 7 changed originX/originY defaults to center/center (#10715). The whole
// renderer — geometry commits, rotation overlays, hit testing, export — was built on
// Fabric 6 left/top semantics, so restore them globally here instead of rewriting
// every coordinate path. This module is the shared import root for both the app
// renderer and the headless export harness, so both pick the patch up identically.
// Group-internal objects already set center origin explicitly where needed.
(FabricObject as unknown as { ownDefaults: Record<string, unknown> }).ownDefaults.originX = 'left';
(FabricObject as unknown as { ownDefaults: Record<string, unknown> }).ownDefaults.originY = 'top';
import type { DesignDocument, DesignElement, ShapeElement, VectorElement } from '../models/document';
import type { ShapeGradient } from '../models/paint';
import { normalizeTextStyleRanges, type RichTextStyle, type TextStyleRange } from '../models/textStyles';
import { vectorFramePathData, vectorScenePathData } from '../models/vector';

const fabricImageElementCache = new Map<string, Promise<HTMLImageElement>>();

function loadCachedImage(_assetId: string, dataUrl: string): Promise<HTMLImageElement> {
  const key = dataUrl;
  const cached = fabricImageElementCache.get(key);
  if (cached) return cached;
  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode image asset'));
    image.src = dataUrl;
  });
  if (fabricImageElementCache.size >= 50) {
    const oldestKey = fabricImageElementCache.keys().next().value;
    if (oldestKey) fabricImageElementCache.delete(oldestKey);
  }
  fabricImageElementCache.set(key, promise);
  return promise;
}


function colorWithOpacity(hex: string, opacity: number): string {
  const color = new Color(hex);
  return color.setAlpha(color.getAlpha() * opacity).toRgba();
}

function linearGradientCoords(angle: number): { x1: number; y1: number; x2: number; y2: number } {
  const radians = (angle * Math.PI) / 180;
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  const projections = [0, dx, dy, dx + dy];
  const centerProjection = (Math.min(...projections) + Math.max(...projections)) / 2;
  const halfRange = (Math.max(...projections) - Math.min(...projections)) / 2;
  const centerX = 0.5;
  const centerY = 0.5;
  const centerDot = centerX * dx + centerY * dy;
  const startT = centerProjection - halfRange - centerDot;
  const endT = centerProjection + halfRange - centerDot;
  return {
    x1: centerX + startT * dx,
    y1: centerY + startT * dy,
    x2: centerX + endT * dx,
    y2: centerY + endT * dy,
  };
}

function gradientColorStops(gradient: ShapeGradient, opacityMultiplier = 1): Array<{ offset: number; color: string; opacity: number }> {
  return gradient.stops.map((stop) => {
    const color = new Color(stop.color);
    const alpha = color.getAlpha() * stop.opacity * opacityMultiplier;
    return { offset: stop.offset, color: color.setAlpha(1).toRgb(), opacity: alpha };
  });
}

type ShapePaint = string | Gradient<'linear', 'linear'> | Gradient<'radial', 'radial'>;

function fabricGradientForShape(gradient: ShapeGradient, opacityMultiplier = 1): Gradient<'linear', 'linear'> | Gradient<'radial', 'radial'> {
  if (gradient.type === 'linear') {
    return new Gradient({
      type: 'linear',
      gradientUnits: 'percentage',
      coords: linearGradientCoords(gradient.angle),
      colorStops: gradientColorStops(gradient, opacityMultiplier),
    });
  }
  return new Gradient({
    type: 'radial',
    gradientUnits: 'percentage',
    coords: {
      x1: gradient.centerX,
      y1: gradient.centerY,
      r1: 0,
      x2: gradient.centerX,
      y2: gradient.centerY,
      r2: gradient.radius,
    },
    colorStops: gradientColorStops(gradient, opacityMultiplier),
  });
}

function fabricFillForShape(element: ShapeElement | VectorElement): ShapePaint {
  return element.gradient ? fabricGradientForShape(element.gradient) : element.fill;
}


function imageFiltersForElement(element: Extract<DesignElement, { type: 'image' }>) {
  const adjustments = element.adjustments;
  if (!adjustments) return [];
  const result = [];
  if (adjustments.brightness !== 0) result.push(new fabricFilters.Brightness({ brightness: adjustments.brightness }));
  if (adjustments.contrast !== 0) result.push(new fabricFilters.Contrast({ contrast: adjustments.contrast }));
  return result;
}

function applyImageFilters(image: FabricImage, element: Extract<DesignElement, { type: 'image' }>): void {
  const filters = imageFiltersForElement(element);
  if (!filters.length) return;
  image.filters = filters;
  image.applyFilters();
}

function maskClipPath(mask: NonNullable<DesignElement['mask']>, width: number, height: number): FabricObject {
  const common = {
    left: 0,
    top: 0,
    originX: 'center' as const,
    originY: 'center' as const,
    absolutePositioned: false,
    inverted: false,
  };
  if (mask.type === 'ellipse') {
    return new Ellipse({
      ...common,
      rx: Math.max(1, width / 2),
      ry: Math.max(1, height / 2),
    });
  }
  if (mask.type === 'vector') {
    const pathData = vectorScenePathData({ points: mask.points, closed: mask.closed, x: 0, y: 0, width, height });
    const path = new Path(pathData, {
      fill: '#000000',
      stroke: 'transparent',
      absolutePositioned: false,
      inverted: false,
    });
    const pathOffset = (path as unknown as { pathOffset?: { x: number; y: number } }).pathOffset ?? { x: 0, y: 0 };
    path.set({
      left: pathOffset.x - width / 2,
      top: pathOffset.y - height / 2,
      originX: 'center',
      originY: 'center',
    });
    return path;
  }
  const radius = Math.min(mask.radius, width / 2, height / 2);
  return new Rect({
    ...common,
    width: Math.max(1, width),
    height: Math.max(1, height),
    rx: radius,
    ry: radius,
  });
}

function imageMaskClipPath(element: Extract<DesignElement, { type: 'image' }>): FabricObject {
  return maskClipPath(element.mask ?? { type: 'rectangle' as const, radius: 0 }, element.width, element.height);
}

function groupImageInFrame(image: FabricImage, element: Extract<DesignElement, { type: 'image' }>): Group {
  image.set({
    left: 0,
    top: 0,
    originX: 'center',
    originY: 'center',
    selectable: false,
    evented: false,
  });
  const group = new Group([image], {
    ...commonOptions(element),
    width: Math.max(1, element.width),
    height: Math.max(1, element.height),
    layoutManager: new LayoutManager(new FixedLayout()),
    subTargetCheck: false,
  });
  image.set({ left: element.panX ?? 0, top: element.panY ?? 0 });
  group.clipPath = imageMaskClipPath(element);
  return group;
}

function strokePaintForShape(element: ShapeElement | VectorElement, useGradient = false): ShapePaint {
  if (useGradient && element.gradient) return fabricGradientForShape(element.gradient, element.strokeOpacity ?? 1);
  return colorWithOpacity(element.stroke, element.strokeOpacity ?? 1);
}

export type WrivenFabricObject = FabricObject & {
  data?: {
    elementId?: string;
    elementType?: DesignElement['type'];
    viewportOnly?: boolean;
  };
};

function commonOptions(element: DesignElement) {
  return {
    left: element.x,
    top: element.y,
    angle: element.rotation,
    flipX: element.flipX,
    flipY: element.flipY,
    opacity: element.opacity,
    shadow: element.shadow ? new Shadow({
      color: colorWithOpacity(element.shadow.color, element.shadow.opacity ?? 1),
      blur: element.shadow.blur,
      offsetX: element.shadow.offsetX,
      offsetY: element.shadow.offsetY,
    }) : null,
    visible: element.visible,
    selectable: !element.locked,
    evented: !element.locked,
    hasBorders: true,
    hasControls: !element.locked,
    cornerColor: '#6366F1',
    cornerStrokeColor: '#FFFFFF',
    cornerStyle: 'circle' as const,
    cornerSize: 10,
    transparentCorners: false,
    borderColor: '#6366F1',
  };
}

type FabricTextStyleDeclaration = {
  fill?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontFamily?: string;
  fontStyle?: string;
  underline?: boolean;
};

export function declarationFromRichStyle(style: RichTextStyle): FabricTextStyleDeclaration {
  const declaration: FabricTextStyleDeclaration = {};
  if (style.fontFamily !== undefined) declaration.fontFamily = style.fontFamily;
  if (style.fontSize !== undefined) declaration.fontSize = style.fontSize;
  if (style.fontWeight !== undefined) declaration.fontWeight = style.fontWeight;
  if (style.color !== undefined) declaration.fill = style.color;
  if (style.fontStyle !== undefined) declaration.fontStyle = style.fontStyle;
  if (style.underline !== undefined) declaration.underline = style.underline;
  return declaration;
}

function richStyleFromDeclaration(declaration: FabricTextStyleDeclaration): RichTextStyle {
  const style: RichTextStyle = {};
  if (typeof declaration.fontFamily === 'string') style.fontFamily = declaration.fontFamily;
  const fontSize = Number(declaration.fontSize);
  if (Number.isFinite(fontSize) && fontSize > 0) style.fontSize = fontSize;
  const fontWeight = Number(declaration.fontWeight);
  if (Number.isFinite(fontWeight)) style.fontWeight = fontWeight;
  if (typeof declaration.fill === 'string' && declaration.fill.startsWith('#')) style.color = declaration.fill;
  if (declaration.fontStyle === 'italic' || declaration.fontStyle === 'normal') style.fontStyle = declaration.fontStyle;
  if (declaration.underline !== undefined) style.underline = Boolean(declaration.underline);
  return style;
}

export function fabricStylesFromTextRanges(
  content: string,
  ranges: TextStyleRange[],
  locate?: (position: number) => { lineIndex: number; charIndex: number },
): Record<number, Record<number, FabricTextStyleDeclaration>> {
  const normalized = normalizeTextStyleRanges(content, ranges);
  const byIndex = Array.from({ length: content.length }, () => undefined as RichTextStyle | undefined);
  for (const range of normalized) {
    for (let index = range.start; index < range.end; index += 1) byIndex[index] = range.style;
  }
  const styles: Record<number, Record<number, FabricTextStyleDeclaration>> = {};
  let lineIndex = 0;
  let charIndex = 0;
  for (let index = 0; index < content.length; index += 1) {
    if (locate) {
      const location = locate(index);
      lineIndex = location.lineIndex;
      charIndex = location.charIndex;
    } else if (content[index] === '\n') {
      lineIndex += 1;
      charIndex = 0;
      continue;
    }
    const style = byIndex[index];
    if (style) {
      styles[lineIndex] ??= {};
      styles[lineIndex][charIndex] = declarationFromRichStyle(style);
    }
    if (!locate) charIndex += 1;
  }
  return styles;
}

type FabricTextWithLocations = FabricObject & {
  styles: Record<number, Record<number, FabricTextStyleDeclaration>>;
  get2DCursorLocation: (position: number, skipWrapping?: boolean) => { lineIndex: number; charIndex: number };
};

export function applyTextRangesToFabricObject(object: FabricObject, content: string, ranges: TextStyleRange[]): void {
  const target = object as FabricTextWithLocations;
  target.styles = fabricStylesFromTextRanges(content, ranges, (position) => target.get2DCursorLocation(position));
}

type FabricStyledText = FabricObject & {
  text?: string;
  getStyleAtPosition?: (position: number, complete?: boolean) => FabricTextStyleDeclaration;
};

export function textRangesFromFabricObject(object: FabricObject): TextStyleRange[] {
  const target = object as FabricStyledText;
  const content = target.text ?? '';
  if (!target.getStyleAtPosition) return [];
  const ranges: TextStyleRange[] = [];
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === '\n') continue;
    const style = richStyleFromDeclaration(target.getStyleAtPosition(index, false) ?? {});
    if (Object.keys(style).length) ranges.push({ start: index, end: index + 1, style });
  }
  return normalizeTextStyleRanges(content, ranges);
}

function mark(object: FabricObject, element: DesignElement): WrivenFabricObject {
  const target = object as WrivenFabricObject;
  target.data = { elementId: element.id, elementType: element.type };
  // Vector/ellipse/rectangle masks apply to every element type through fabric's
  // native clipPath. Image elements already receive their frame clip inside
  // groupImageInFrame; reassigning the same geometry here is a no-op visually.
  if (element.mask && element.type !== 'image') {
    object.clipPath = maskClipPath(element.mask, Math.max(1, element.width), Math.max(1, element.height));
  }
  return target;
}

export async function createFabricObject(element: DesignElement, document: DesignDocument): Promise<WrivenFabricObject> {
  if (element.type === 'text') {
    const object = new Textbox(element.content, {
      ...commonOptions(element),
      width: element.width,
      fontFamily: element.fontFamily,
      fontSize: element.fontSize,
      fontWeight: element.fontWeight,
      fill: element.color,
      textAlign: element.align,
      lineHeight: element.lineHeight,
      fontStyle: element.fontStyle,
      underline: element.underline,
      charSpacing: (element.letterSpacing / Math.max(1, element.fontSize)) * 1000,
      editable: true,
      splitByGrapheme: false,
    });
    applyTextRangesToFabricObject(object, element.content, element.styleRanges);
    return mark(object, element);
  }

  if (element.type === 'image') {
    const asset = document.assets.find((item) => item.id === element.assetId);
    if (!asset) {
      const missing = new Rect({
        ...commonOptions(element),
        width: element.width,
        height: element.height,
        fill: '#FEE2E2',
        stroke: '#EF4444',
        strokeWidth: 2,
      });
      return mark(missing, element);
    }
    const imageElement = await loadCachedImage(asset.id, asset.dataUrl);
    const image = new FabricImage(imageElement);
    const sourceWidth = asset.width || image.width || element.width || 1;
    const sourceHeight = asset.height || image.height || element.height || 1;
    const cropX = Math.min(element.cropX ?? 0, Math.max(0, sourceWidth - 1));
    const cropY = Math.min(element.cropY ?? 0, Math.max(0, sourceHeight - 1));
    const cropWidth = Math.max(1, Math.min(element.cropWidth ?? sourceWidth, sourceWidth - cropX));
    const cropHeight = Math.max(1, Math.min(element.cropHeight ?? sourceHeight, sourceHeight - cropY));
    image.set({
      cropX,
      cropY,
      width: cropWidth,
      height: cropHeight,
      scaleX: element.width / cropWidth,
      scaleY: element.height / cropHeight,
    });
    applyImageFilters(image, element);
    if (element.mask || (element.panX ?? 0) !== 0 || (element.panY ?? 0) !== 0) {
      return mark(groupImageInFrame(image, element), element);
    }
    image.set(commonOptions(element));
    return mark(image, element);
  }

  if (element.type === 'ellipse') {
    const object = new Ellipse({
      ...commonOptions(element),
      rx: element.width / 2,
      ry: element.height / 2,
      fill: fabricFillForShape(element),
      stroke: element.strokeWidth > 0 ? strokePaintForShape(element) : 'transparent',
      strokeWidth: element.strokeWidth,
    });
    return mark(object, element);
  }

  if (element.type === 'vector') {
    const path = new Path(vectorFramePathData(element), {
      fill: element.closed ? fabricFillForShape(element) : 'transparent',
      stroke: element.strokeWidth > 0 ? strokePaintForShape(element) : 'transparent',
      strokeWidth: element.strokeWidth,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      strokeUniform: true,
      selectable: false,
      evented: false,
    });
    const pathOffset = (path as unknown as { pathOffset?: { x: number; y: number } }).pathOffset ?? { x: 0, y: 0 };
    path.set({
      left: pathOffset.x - element.width / 2,
      top: pathOffset.y - element.height / 2,
      originX: 'center',
      originY: 'center',
    });
    const group = new Group([path], {
      ...commonOptions(element),
      width: Math.max(1, element.width),
      height: Math.max(1, element.height),
      layoutManager: new LayoutManager(new FixedLayout()),
      subTargetCheck: false,
    });
    return mark(group, element);
  }

  if (element.type === 'layout') {
    const object = new Rect({
      ...commonOptions(element),
      width: Math.max(1, element.width),
      height: Math.max(1, element.height),
      fill: colorWithOpacity(element.fill, element.fillOpacity),
      stroke: element.strokeWidth > 0 ? colorWithOpacity(element.stroke, element.strokeOpacity) : 'transparent',
      strokeWidth: element.strokeWidth,
      strokeUniform: true,
    });
    return mark(object, element);
  }

  if (element.type === 'line') {
    const object = new Line([0, 0, Math.max(1, element.width), Math.max(1, element.height)], {
      ...commonOptions(element),
      stroke: strokePaintForShape(element, true),
      strokeWidth: Math.max(1, element.strokeWidth),
      fill: 'transparent',
      strokeLineCap: 'round',
    });
    return mark(object, element);
  }

  const object = new Rect({
    ...commonOptions(element),
    width: element.width,
    height: element.height,
    fill: fabricFillForShape(element),
    stroke: element.strokeWidth > 0 ? strokePaintForShape(element) : 'transparent',
    strokeWidth: element.strokeWidth,
    rx: element.radius,
    ry: element.radius,
  });
  return mark(object, element);
}

export function elementIdOf(object: FabricObject | undefined): string | undefined {
  return (object as WrivenFabricObject | undefined)?.data?.elementId;
}

export function isViewportOnly(object: FabricObject | undefined): boolean {
  return Boolean((object as WrivenFabricObject | undefined)?.data?.viewportOnly);
}

export function fabricObjectToPatch(object: FabricObject): Record<string, unknown> {
  const scaleX = object.scaleX || 1;
  const scaleY = object.scaleY || 1;
  const target = object as WrivenFabricObject & { text?: string };
  const patch: Record<string, unknown> = {
    x: Math.round((object.left ?? 0) * 100) / 100,
    y: Math.round((object.top ?? 0) * 100) / 100,
    width: Math.max(1, Math.round((object.width ?? 1) * scaleX * 100) / 100),
    height: Math.max(1, Math.round((object.height ?? 1) * scaleY * 100) / 100),
    rotation: Math.round((object.angle ?? 0) * 100) / 100,
    flipX: Boolean(object.flipX),
    flipY: Boolean(object.flipY),
    opacity: object.opacity ?? 1,
  };
  if (target.data?.elementType === 'text' && typeof target.text === 'string') {
    patch.content = target.text;
  }
  return patch;
}
