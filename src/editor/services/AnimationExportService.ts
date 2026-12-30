import { Rect, StaticCanvas, util, type FabricObject } from 'fabric';
import { animatedElements, animationStartState, animationTargetDelta, animationTimelineMs, captureFabricState, easingName } from '../animation';
import { getPageElements, type DesignDocument } from '../models/document';
import { createFabricObject, elementIdOf, type WrivenFabricObject } from '../renderer/fabricObjects';

export interface AnimationExportResult {
  blob: Blob;
  dataUrl: string;
  durationMs: number;
  mimeType: string;
}

function supportedMimeType(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function exportAnimationWebm(designDocument: DesignDocument): Promise<AnimationExportResult> {
  if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder is not available in this browser');
  const elements = animatedElements(designDocument);
  if (!elements.length) throw new Error('Active page has no animated objects');
  const durationMs = animationTimelineMs(elements, 5000);
  if (!durationMs) throw new Error('Active page has no animation timeline');
  const mimeType = supportedMimeType();
  if (!mimeType) throw new Error('This browser does not support WebM MediaRecorder export');

  const canvasElement = window.document.createElement('canvas');
  canvasElement.width = Math.round(designDocument.width);
  canvasElement.height = Math.round(designDocument.height);
  const canvas = new StaticCanvas(canvasElement, { enableRetinaScaling: false });
  canvas.setDimensions({ width: designDocument.width, height: designDocument.height });
  canvas.add(new Rect({
    left: 0,
    top: 0,
    width: designDocument.width,
    height: designDocument.height,
    fill: designDocument.background,
    selectable: false,
    evented: false,
  }));

  const playbackToken = { cancelled: false };
  try {
    const objects: WrivenFabricObject[] = [];
    const elementIds = new Set(elements.map((element) => element.id));
    for (const element of getPageElements(designDocument)) {
      objects.push(await createFabricObject(element, designDocument));
    }
    canvas.add(...objects);
    canvas.renderAll();

    const stream = canvasElement.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start(120);

    const elementById = new Map(elements.map((element) => [element.id, element]));
    const animatedObjects = objects.filter((object) => elementIds.has(elementIdOf(object) ?? ''));
    const easingByName = util.ease as unknown as Record<string, (timeElapsed: number, startValue: number, byValue: number, duration: number) => number>;
    for (const object of animatedObjects as FabricObject[]) {
      const element = elementById.get(elementIdOf(object) ?? '');
      const animation = element?.animation;
      if (!animation) continue;
      const final = captureFabricState(object);
      const start = animationStartState(final, animation);
      const target = animationTargetDelta(start, final);
      const easing = animation.easing === 'linear'
        ? (timeElapsed: number, startValue: number, byValue: number, duration: number) => startValue + byValue * (timeElapsed / duration)
        : easingByName[easingName(animation)] ?? util.ease.defaultEasing;
      const startCycle = (firstCycle: boolean) => {
        if (playbackToken.cancelled) return;
        object.set(start);
        object.setCoords();
        object.animate(target, {
          duration: animation.durationMs,
          delay: firstCycle ? animation.delayMs : 0,
          easing,
          abort: () => playbackToken.cancelled,
          onChange: () => canvas.requestRenderAll(),
          onComplete: () => {
            if (playbackToken.cancelled) return;
            object.set(final);
            object.setCoords();
            canvas.requestRenderAll();
            if (animation.loop) window.setTimeout(() => startCycle(false), 90);
          },
        });
      };
      startCycle(true);
    }

    await new Promise((resolve) => window.setTimeout(resolve, durationMs + 350));
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    const blob = new Blob(chunks, { type: mimeType });
    if (!blob.size) throw new Error('WebM export produced an empty file');
    return { blob, dataUrl: await blobToDataUrl(blob), durationMs, mimeType };
  } finally {
    playbackToken.cancelled = true;
    void canvas.dispose();
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
