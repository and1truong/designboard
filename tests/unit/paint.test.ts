import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, validateDocument } from '../../src/editor/models/document';
import { hexColorSchema } from '../../src/editor/models/paint';

const linearGradient = {
  type: 'linear' as const,
  angle: 35,
  stops: [
    { offset: 1, color: '#ec4899', opacity: 0.85 },
    { offset: 0, color: '#6366f1' },
    { offset: 0.55, color: '#facc15', opacity: 0.7 },
  ],
};

describe('shape paint semantics', () => {

  it('accepts only valid 3/4/6/8-digit hex colors', () => {
    for (const color of ['#123', '#1234', '#123456', '#12345678', '#abcdef', '#ABCDEF12']) {
      expect(hexColorSchema.safeParse(color).success, color).toBe(true);
    }
    for (const color of ['#1', '#12', '#12345', '#1234567', '123456', '#GGG', '#123456789']) {
      expect(hexColorSchema.safeParse(color).success, color).toBe(false);
    }
  });

  it('defaults legacy paint fields and normalizes gradient stops deterministically', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Paint schema'));
    const result = core.execute({
      type: 'element.create',
      payload: {
        id: 'gradient_rect',
        type: 'rectangle',
        x: 40,
        y: 40,
        width: 200,
        height: 120,
        gradient: linearGradient,
        shadow: { color: '#000000', blur: 8, offsetX: 4, offsetY: 5 },
      },
    });
    expect(result).toMatchObject({ ok: true });
    const shape = core.getDocument().elements[0];
    expect(shape).toMatchObject({
      strokeOpacity: 1,
      shadow: { opacity: 1, blur: 8, offsetX: 4, offsetY: 5 },
      gradient: {
        type: 'linear',
        angle: 35,
        stops: [
          { offset: 0, color: '#6366F1', opacity: 1 },
          { offset: 0.55, color: '#FACC15', opacity: 0.7 },
          { offset: 1, color: '#EC4899', opacity: 0.85 },
        ],
      },
    });
  });

  it('updates linear/radial gradients, stroke opacity and shadow fields independently with undo', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Paint commands'));
    expect(core.execute({ type: 'element.create', payload: { id: 'paint', type: 'ellipse', x: 50, y: 50, width: 180, height: 120 } }).ok).toBe(true);
    const updated = core.execute({
      type: 'element.update',
      payload: {
        id: 'paint',
        gradient: {
          type: 'radial',
          centerX: 0.65,
          centerY: 0.35,
          radius: 0.7,
          stops: [
            { offset: 0, color: '#FFFFFF', opacity: 1 },
            { offset: 0.45, color: '#22C55E', opacity: 0.8 },
            { offset: 1, color: '#14532D', opacity: 1 },
          ],
        },
        stroke: '#111111',
        strokeWidth: 6,
        strokeOpacity: 0.55,
        opacity: 0.82,
        shadow: { color: '#000000', opacity: 0.4, blur: 18, offsetX: 8, offsetY: 10 },
      },
    });
    expect(updated).toMatchObject({ ok: true });
    const shape = core.getDocument().elements[0];
    expect(shape).toMatchObject({
      opacity: 0.82,
      strokeWidth: 6,
      strokeOpacity: 0.55,
      shadow: { opacity: 0.4, blur: 18, offsetX: 8, offsetY: 10 },
      gradient: { type: 'radial', centerX: 0.65, centerY: 0.35, radius: 0.7 },
    });
    if (shape.type !== 'text' && shape.type !== 'image') expect(shape.gradient?.stops).toHaveLength(3);

    expect(core.undo()).toBe(true);
    const restored = core.getDocument().elements[0];
    expect(restored).toMatchObject({ opacity: 1, strokeWidth: 0, strokeOpacity: 1 });
    expect('gradient' in restored && restored.gradient).toBeUndefined();
    expect(core.redo()).toBe(true);
    expect(core.getDocument().elements[0]).toMatchObject({ strokeOpacity: 0.55, opacity: 0.82 });
  });

  it('rejects invalid gradient payloads atomically', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Invalid paint'));
    expect(core.execute({ type: 'element.create', payload: { id: 'paint', type: 'rectangle' } }).ok).toBe(true);
    const before = core.getDocument();
    const invalid = core.execute({
      type: 'element.update',
      payload: {
        id: 'paint',
        gradient: { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#111111' }] },
      },
    });
    expect(invalid).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    expect(core.getDocument()).toEqual(before);
  });

  it('keeps documents without gradient or stroke opacity backward compatible', () => {
    const document = createEmptyDocument(300, 200, 'Legacy paint');
    const raw = JSON.parse(JSON.stringify(document));
    raw.elements.push({
      id: 'legacy_rect', type: 'rectangle', x: 10, y: 10, width: 100, height: 80,
      fill: '#123456', stroke: '#111111', strokeWidth: 2, radius: 0,
    });
    const parsed = validateDocument(raw);
    expect(parsed.elements[0]).toMatchObject({ strokeOpacity: 1, fill: '#123456' });
    expect('gradient' in parsed.elements[0]).toBe(false);
  });
});
