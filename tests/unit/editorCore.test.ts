import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument } from '../../src/editor/models/document';

describe('EditorCore', () => {
  it('creates and inspects semantic elements', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080));
    const result = core.execute({
      type: 'element.create',
      payload: {
        id: 'headline',
        type: 'text',
        content: 'SUMMER SALE',
        x: 100,
        y: 100,
        width: 600,
        height: 100,
        role: 'headline',
        tags: ['promotion'],
      },
    });
    expect(result.ok).toBe(true);
    expect(core.find({ role: 'headline' })).toHaveLength(1);
    expect(core.inspect().elements[0]).toMatchObject({ id: 'headline', role: 'headline' });
  });

  it('treats a transaction as one undo step and rolls back failures', () => {
    const core = new EditorCore(createEmptyDocument());
    const result = core.transaction('Create banner', [
      { type: 'element.create', payload: { id: 'bg', type: 'rectangle', width: 1080, height: 1080, fill: '#111827' } },
      { type: 'element.create', payload: { id: 'title', type: 'text', content: 'Hello', width: 300, height: 80 } },
      { type: 'layout.center', payload: { id: 'title', axis: 'both' } },
    ]);
    expect(result.ok).toBe(true);
    expect(core.inspect().elementCount).toBe(2);
    expect(core.undo()).toBe(true);
    expect(core.inspect().elementCount).toBe(0);
    expect(core.redo()).toBe(true);
    expect(core.inspect().elementCount).toBe(2);

    const failed = core.transaction('Broken batch', [
      { type: 'element.create', payload: { id: 'temporary', type: 'rectangle' } },
      { type: 'element.update', payload: { id: 'missing', x: 10 } },
    ]);
    expect(failed.ok).toBe(false);
    expect(core.find({ id: 'temporary' })).toHaveLength(0);
  });

  it('keeps inspection commands read-only and rolls back invalid mutations atomically', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080));
    const revision = core.revision;
    const undoAvailable = core.canUndo();

    expect(core.execute({ type: 'document.inspect' }).ok).toBe(true);
    expect(core.execute({ type: 'validate.document' }).ok).toBe(true);
    expect(core.execute({ type: 'query.list' }).ok).toBe(true);
    expect(core.revision).toBe(revision);
    expect(core.canUndo()).toBe(undoAvailable);

    const invalid = core.execute({
      type: 'element.create',
      payload: { id: 'bad', type: 'rectangle', fill: 'not-a-color' },
    });
    expect(invalid.ok).toBe(false);
    expect(core.find({ id: 'bad' })).toHaveLength(0);
    expect(core.revision).toBe(revision);
    expect(core.canUndo()).toBe(undoAvailable);
  });

  it('supports flip, style copying, distribution, and history commands', () => {
    const core = new EditorCore(createEmptyDocument(900, 600));
    const created = core.transaction('Create objects', [
      { type: 'element.create', payload: { id: 'a', type: 'rectangle', x: 100, y: 100, width: 100, height: 80, fill: '#111111' } },
      { type: 'element.create', payload: { id: 'b', type: 'rectangle', x: 250, y: 100, width: 100, height: 80, fill: '#222222' } },
      { type: 'element.create', payload: { id: 'c', type: 'rectangle', x: 700, y: 100, width: 100, height: 80, fill: '#333333' } },
    ]);
    expect(created.ok).toBe(true);

    expect(core.execute({ type: 'transform.flip', payload: { id: 'a', axis: 'horizontal' } }).ok).toBe(true);
    expect(core.find({ id: 'a' })[0]).toMatchObject({ flipX: true, flipY: false });

    expect(core.execute({ type: 'style.copy', payload: { sourceId: 'a', targetId: 'b' } }).ok).toBe(true);
    expect(core.find({ id: 'b' })[0]).toMatchObject({ fill: '#111111', flipX: true });

    expect(core.execute({ type: 'layout.distribute', payload: { ids: ['a', 'b', 'c'], axis: 'horizontal' } }).ok).toBe(true);
    const ax = core.find({ id: 'a' })[0].x;
    const bx = core.find({ id: 'b' })[0].x;
    const cx = core.find({ id: 'c' })[0].x;
    expect(Math.round(bx - ax)).toBe(Math.round(cx - bx));

    expect(core.execute({ type: 'history.undo' })).toMatchObject({ ok: true, data: { changed: true } });
    expect(core.find({ id: 'b' })[0].x).toBe(250);
    expect(core.execute({ type: 'history.redo' })).toMatchObject({ ok: true, data: { changed: true } });
    expect(core.find({ id: 'b' })[0].x).not.toBe(250);
  });

  it('validates overflow, bounds, and document serialization', () => {
    const core = new EditorCore(createEmptyDocument(400, 300));
    core.execute({
      type: 'element.create',
      payload: {
        id: 'copy',
        type: 'text',
        content: 'This is a long piece of text that cannot fit in a very small box',
        x: -10,
        y: 10,
        width: 80,
        height: 20,
        fontSize: 20,
      },
    });
    const validation = core.validate(['out-of-bounds', 'text-overflow']);
    expect(validation.valid).toBe(false);
    expect(validation.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(['OUT_OF_BOUNDS', 'TEXT_OVERFLOW']));

    const roundTrip = parseDocument(serializeDocument(core.getDocument()));
    expect(roundTrip.elements[0].id).toBe('copy');
  });
});
