import {
  Ellipse,
  FabricImage,
  Line,
  Rect,
  Shadow,
  Textbox,
  type FabricObject,
} from 'fabric';
import type { DesignDocument, DesignElement } from '../models/document';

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
      color: element.shadow.color,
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

function mark(object: FabricObject, element: DesignElement): WrivenFabricObject {
  const target = object as WrivenFabricObject;
  target.data = { elementId: element.id, elementType: element.type };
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
      ...commonOptions(element),
      cropX,
      cropY,
      width: cropWidth,
      height: cropHeight,
      scaleX: element.width / cropWidth,
      scaleY: element.height / cropHeight,
    });
    return mark(image, element);
  }

  if (element.type === 'ellipse') {
    const object = new Ellipse({
      ...commonOptions(element),
      rx: element.width / 2,
      ry: element.height / 2,
      fill: element.fill,
      stroke: element.strokeWidth > 0 ? element.stroke : 'transparent',
      strokeWidth: element.strokeWidth,
    });
    return mark(object, element);
  }

  if (element.type === 'line') {
    const object = new Line([0, 0, Math.max(1, element.width), Math.max(1, element.height)], {
      ...commonOptions(element),
      stroke: element.stroke,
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
    fill: element.fill,
    stroke: element.strokeWidth > 0 ? element.stroke : 'transparent',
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
