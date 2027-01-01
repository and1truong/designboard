import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, validateDocument } from '../../src/editor/models/document';

const pixelDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function coreWithImage(): EditorCore {
  const core = new EditorCore(createEmptyDocument(500, 300, 'Image edit'));
  expect(core.execute({ type: 'asset.import', payload: { asset: { id: 'asset_image', name: 'pixel.png', mimeType: 'image/png', dataUrl: pixelDataUrl, width: 100, height: 80 } } }).ok).toBe(true);
  expect(core.execute({
    type: 'element.create',
    payload: { id: 'image', type: 'image', assetId: 'asset_image', x: 50, y: 50, width: 200, height: 120, cropX: 10, cropY: 8, cropWidth: 70, cropHeight: 55 },
  }).ok).toBe(true);
  return core;
}

describe('image mask, pan and adjustment semantics', () => {
  it('creates and updates geometric mask, frame pan and brightness/contrast independently with undo/redo', () => {
    const core = coreWithImage();
    const updated = core.execute({
      type: 'element.update',
      payload: {
        id: 'image',
        panX: 24,
        panY: -12,
        mask: { type: 'ellipse' },
        adjustments: { brightness: 0.25, contrast: -0.2 },
      },
    });
    expect(updated).toMatchObject({ ok: true });
    expect(core.getDocument().elements[0]).toMatchObject({
      cropX: 10,
      cropY: 8,
      cropWidth: 70,
      cropHeight: 55,
      panX: 24,
      panY: -12,
      mask: { type: 'ellipse' },
      adjustments: { brightness: 0.25, contrast: -0.2 },
    });

    expect(core.undo()).toBe(true);
    expect(core.getDocument().elements[0]).toMatchObject({ panX: 0, panY: 0, cropX: 10, cropWidth: 70 });
    expect(core.getDocument().elements[0].mask).toBeUndefined();
    expect(core.redo()).toBe(true);
    expect(core.getDocument().elements[0]).toMatchObject({ panX: 24, mask: { type: 'ellipse' } });
  });

  it('removing mask and resetting adjustments restores original treatment while preserving crop and pan', () => {
    const core = coreWithImage();
    expect(core.execute({
      type: 'element.update',
      payload: {
        id: 'image',
        panX: 18,
        panY: 10,
        mask: { type: 'rectangle', radius: 22 },
        adjustments: { brightness: -0.3, contrast: 0.4 },
      },
    }).ok).toBe(true);
    expect(core.execute({ type: 'element.update', payload: { id: 'image', mask: undefined, adjustments: undefined } }).ok).toBe(true);
    const image = core.getDocument().elements[0];
    expect(image).toMatchObject({ cropX: 10, cropY: 8, cropWidth: 70, cropHeight: 55, panX: 18, panY: 10 });
    expect(image.mask).toBeUndefined();
    expect(image.adjustments).toBeUndefined();
  });

  it('copies mask, pan and adjustments between images without copying crop', () => {
    const core = coreWithImage();
    expect(core.execute({ type: 'element.create', payload: { id: 'image_copy', type: 'image', assetId: 'asset_image', x: 280, y: 50, width: 160, height: 100, cropX: 0, cropY: 0, cropWidth: 90, cropHeight: 70 } }).ok).toBe(true);
    expect(core.execute({
      type: 'element.update',
      payload: { id: 'image', panX: 15, panY: -5, mask: { type: 'ellipse' }, adjustments: { brightness: 0.2, contrast: 0.1 } },
    }).ok).toBe(true);
    expect(core.execute({ type: 'style.copy', payload: { sourceId: 'image', targetId: 'image_copy' } }).ok).toBe(true);
    const copy = core.getDocument().elements.find((element) => element.id === 'image_copy');
    expect(copy).toMatchObject({
      cropX: 0,
      cropWidth: 90,
      panX: 15,
      panY: -5,
      mask: { type: 'ellipse' },
      adjustments: { brightness: 0.2, contrast: 0.1 },
    });
  });

  it('rejects out-of-range adjustment payloads atomically', () => {
    const core = coreWithImage();
    const before = core.getDocument();
    const invalid = core.execute({ type: 'element.update', payload: { id: 'image', adjustments: { brightness: 1.2, contrast: 0 } } });
    expect(invalid).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    expect(core.getDocument()).toEqual(before);
  });

  it('keeps legacy image documents backward compatible with zero pan and no mask or adjustments', () => {
    const document = createEmptyDocument(300, 200, 'Legacy image');
    const raw = JSON.parse(JSON.stringify(document));
    raw.assets.push({ id: 'legacy_asset', name: 'pixel.png', mimeType: 'image/png', dataUrl: pixelDataUrl, width: 100, height: 80 });
    raw.elements.push({
      id: 'legacy_image',
      type: 'image',
      assetId: 'legacy_asset',
      x: 10,
      y: 10,
      width: 100,
      height: 80,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      tags: [],
    });
    const parsed = validateDocument(raw);
    const image = parsed.elements[0];
    expect(image).toMatchObject({ panX: 0, panY: 0 });
    expect(image.mask).toBeUndefined();
    expect(image.adjustments).toBeUndefined();
  });
});
