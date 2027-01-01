import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, getPageElements, getPageFrame, parseDocument, serializeDocument } from '../../src/editor/models/document';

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
    expect(failed.failedCommandIndex).toBe(1);
    expect(failed.errorCode).toBe('ELEMENT_NOT_FOUND');
    expect(failed.results[1]).toMatchObject({ commandIndex: 1, errorCode: 'ELEMENT_NOT_FOUND' });
    expect(core.find({ id: 'temporary' })).toHaveLength(0);
  });

  it('keeps snapshots isolated across undo/redo cycles and new mutations', () => {
    const core = new EditorCore(createEmptyDocument());
    expect(core.execute({ type: 'element.create', payload: { id: 'moving', type: 'rectangle', x: 10, y: 10 } }).ok).toBe(true);
    expect(core.execute({ type: 'element.update', payload: { id: 'moving', x: 50 } }).ok).toBe(true);
    expect(core.execute({ type: 'element.update', payload: { id: 'moving', x: 90 } }).ok).toBe(true);
    const x = () => core.find({ id: 'moving' })[0]?.x;

    expect(core.undo()).toBe(true);
    expect(core.undo()).toBe(true);
    expect(x()).toBe(10);
    expect(core.redo()).toBe(true);
    expect(x()).toBe(50);
    expect(core.execute({ type: 'element.update', payload: { id: 'moving', x: 120 } }).ok).toBe(true);
    expect(core.undo()).toBe(true);
    expect(x()).toBe(50);
    expect(core.undo()).toBe(true);
    expect(x()).toBe(10);
    expect(core.redo()).toBe(true);
    expect(x()).toBe(50);
    expect(core.redo()).toBe(true);
    expect(x()).toBe(120);
  });

  it('dry-runs a batch sequentially without changing document, revision, or history', () => {
    const core = new EditorCore(createEmptyDocument());
    const before = core.getDocument();
    const revision = core.revision;
    const result = core.transaction('Dry run', [
      { type: 'element.create', payload: { id: 'dry_a', type: 'rectangle' } },
      { type: 'element.update', payload: { id: 'dry_a', x: 42 } },
    ], true);
    expect(result.ok).toBe(true);
    expect(result.revision).toBe(revision);
    expect(core.getDocument()).toEqual(before);
    expect(core.revision).toBe(revision);
    expect(core.canUndo()).toBe(false);

    const failed = core.transaction('Dry failure', [
      { type: 'element.create', payload: { id: 'dry_bad', type: 'rectangle' } },
      { type: 'element.update', payload: { id: 'missing', x: 42 } },
      { type: 'element.update', payload: { id: 'dry_bad', x: 99 } },
    ], true);
    expect(failed.ok).toBe(false);
    expect(failed.failedCommandIndex).toBe(1);
    expect(failed.results).toHaveLength(2);
    expect(core.getDocument()).toEqual(before);
    expect(core.canUndo()).toBe(false);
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

  it('supports persistent grouping, image crop, shadows, and crop validation', () => {
    const core = new EditorCore(createEmptyDocument(800, 800));
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const created = core.transaction('Create v02 objects', [
      { type: 'asset.import', payload: { asset: { id: 'asset1', name: 'pixel.png', mimeType: 'image/png', dataUrl, width: 100, height: 80 } } },
      { type: 'element.create', payload: { id: 'one', type: 'rectangle', x: 10, y: 10, width: 100, height: 100, shadow: { color: '#000000', blur: 20, offsetX: 4, offsetY: 8 } } },
      { type: 'element.create', payload: { id: 'two', type: 'ellipse', x: 140, y: 10, width: 100, height: 100 } },
      { type: 'element.create', payload: { id: 'image', type: 'image', assetId: 'asset1', x: 20, y: 200, width: 100, height: 80, cropX: 10, cropY: 8, cropWidth: 60, cropHeight: 50 } },
    ]);
    expect(created.ok).toBe(true);

    expect(core.execute({ type: 'element.group', payload: { ids: ['one', 'two'], groupId: 'group_hero' } }).ok).toBe(true);
    expect(core.find({ id: 'one' })[0].groupId).toBe('group_hero');
    expect(core.find({ id: 'two' })[0].groupId).toBe('group_hero');

    const serialized = parseDocument(serializeDocument(core.getDocument()));
    expect(serialized.elements.find((element) => element.id === 'one')).toMatchObject({ groupId: 'group_hero', shadow: { blur: 20, offsetY: 8 } });
    expect(serialized.elements.find((element) => element.id === 'image')).toMatchObject({ cropX: 10, cropY: 8, cropWidth: 60, cropHeight: 50 });

    expect(core.execute({ type: 'element.ungroup', payload: { ids: ['one'] } }).ok).toBe(true);
    expect(core.find({ id: 'one' })[0].groupId).toBeUndefined();
    expect(core.find({ id: 'two' })[0].groupId).toBeUndefined();

    const invalidCrop = core.execute({ type: 'element.update', payload: { id: 'image', cropWidth: 120 } });
    expect(invalidCrop.ok).toBe(false);
    expect(core.find({ id: 'image' })[0].cropWidth).toBe(60);

    core.execute({ type: 'element.update', payload: { id: 'one', shadow: { color: '#000000', blur: 20, offsetX: 4, offsetY: 8 } } });
    expect(core.find({ id: 'one' })[0].shadow).toMatchObject({ color: '#000000', blur: 20, offsetX: 4, offsetY: 8 });
  });

  it('supports multi-page documents, duplication, deletion, and active-page rendering', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    expect(core.execute({ type: 'element.create', payload: { id: 'page_one_text', type: 'text', content: 'ONE', x: 20, y: 20, width: 200, height: 50 } }).ok).toBe(true);
    expect(core.getDocument().elements[0].pageId).toBe('page_1');

    expect(core.execute({ type: 'page.add', payload: { id: 'page_2', name: 'Second page' } }).ok).toBe(true);
    expect(core.getDocument().activePageId).toBe('page_2');
    expect(core.execute({ type: 'element.create', payload: { id: 'page_two_text', type: 'text', content: 'TWO', x: 20, y: 90, width: 200, height: 50 } }).ok).toBe(true);
    expect(core.find({ pageId: 'page_2' })).toHaveLength(1);
    expect(core.inspect()).toMatchObject({ pageCount: 2, activePageId: 'page_2', elementCount: 2, activePageElementCount: 1 });

    const pageTwoElements = getPageElements(core.getDocument());
    expect(pageTwoElements.map((element) => element.type === 'text' ? element.content : element.id)).toContain('TWO');
    expect(pageTwoElements.map((element) => element.type === 'text' ? element.content : element.id)).not.toContain('ONE');

    expect(core.execute({ type: 'page.rename', payload: { id: 'page_2', name: 'Renamed page' } }).ok).toBe(true);
    expect(core.getDocument().pages.find((page) => page.id === 'page_2')?.name).toBe('Renamed page');

    expect(core.execute({ type: 'page.duplicate', payload: { id: 'page_2', newId: 'page_3' } }).ok).toBe(true);
    expect(core.find({ pageId: 'page_3' })).toHaveLength(1);
    expect(core.find({ pageId: 'page_3' })[0].id).not.toBe('page_two_text');

    expect(core.execute({ type: 'page.delete', payload: { id: 'page_3' } }).ok).toBe(true);
    expect(core.find({ pageId: 'page_3' })).toHaveLength(0);
    expect(core.execute({ type: 'page.delete', payload: { id: 'missing_page' } }).ok).toBe(false);

    const legacy = parseDocument(JSON.stringify({ ...core.getDocument(), pages: undefined, activePageId: undefined, elements: core.getDocument().elements.map(({ pageId: _pageId, ...element }) => element) }));
    expect(legacy.pages).toHaveLength(1);
    expect(legacy.elements.every((element) => element.pageId === legacy.pages[0].id)).toBe(true);
  });

  it('supports per-page frames, reorder commands, inheritance, and independent duplicates', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    expect(core.execute({ type: 'page.add', payload: { id: 'page_2', name: 'Tall', width: 400, height: 500, background: '#101010' } }).ok).toBe(true);
    expect(getPageFrame(core.getDocument(), 'page_2')).toMatchObject({ width: 400, height: 500, background: '#101010' });
    expect(getPageFrame(core.getDocument(), 'page_1')).toMatchObject({ width: 800, height: 600, background: '#FFFFFF' });

    expect(core.execute({ type: 'element.create', payload: { id: 'tall_text', type: 'text', content: 'Tall', x: 390, y: 20, width: 40, height: 40 } }).ok).toBe(true);
    expect(core.validate(['out-of-bounds']).issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'OUT_OF_BOUNDS', elementId: 'tall_text' })]));
    expect(core.execute({ type: 'layout.center', payload: { id: 'tall_text', axis: 'horizontal' } }).ok).toBe(true);
    expect(core.find({ id: 'tall_text' })[0].x).toBe(180);
    expect(core.execute({ type: 'query.bounds', payload: {} }).data).toEqual({ bounds: [0, 0, 400, 500] });

    expect(core.execute({ type: 'page.update', payload: { id: 'page_2', width: 300 } }).ok).toBe(true);
    expect(core.undo()).toBe(true);
    expect(core.getDocument().pages.find((page) => page.id === 'page_2')?.width).toBe(400);
    expect(core.redo()).toBe(true);
    expect(core.getDocument().pages.find((page) => page.id === 'page_2')?.width).toBe(300);
    expect(core.execute({ type: 'page.update', payload: { id: 'page_2', width: null, background: null } }).ok).toBe(true);
    expect(getPageFrame(core.getDocument(), 'page_2')).toMatchObject({ width: 800, background: '#FFFFFF' });

    expect(core.execute({ type: 'page.reorder', payload: { id: 'page_2', index: 0 } }).ok).toBe(true);
    expect(core.getDocument().pages.map((page) => page.id)).toEqual(['page_2', 'page_1']);
    expect(core.execute({ type: 'page.reorder', payload: { id: 'missing', index: 0 } }).ok).toBe(false);

    expect(core.execute({ type: 'page.duplicate', payload: { id: 'page_2', newId: 'page_copy' } }).ok).toBe(true);
    const copied = core.find({ pageId: 'page_copy' })[0];
    expect(copied.id).not.toBe('tall_text');
    expect(core.execute({ type: 'element.update', payload: { id: copied.id, content: 'Changed copy' } }).ok).toBe(true);
    expect(core.find({ id: 'tall_text' })[0]).toMatchObject({ content: 'Tall' });
    expect(core.find({ id: copied.id })[0]).toMatchObject({ content: 'Changed copy' });

    const legacy = parseDocument(JSON.stringify({ ...core.getDocument(), pages: core.getDocument().pages.map(({ width: _width, height: _height, background: _background, ...page }) => page) }));
    expect(legacy.pages.every((page) => page.width === undefined && page.height === undefined && page.background === undefined)).toBe(true);
    expect(legacy.pages.map((page) => getPageFrame(legacy, page.id).width)).toEqual(legacy.pages.map(() => legacy.width));
  });

  it('applies templates with variable substitution as an undoable agent command', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080));
    const result = core.execute({
      type: 'template.apply',
      payload: {
        template: 'promo',
        variables: { headline: 'TET SALE', subcopy: 'Giảm giá đầu năm', cta: 'MUA NGAY' },
      },
    });
    expect(result.ok).toBe(true);
    const texts = core.getDocument().elements.filter((element) => element.type === 'text').map((element) => element.content);
    expect(texts).toEqual(expect.arrayContaining(['TET SALE', 'Giảm giá đầu năm', 'MUA NGAY']));
    expect(core.undo()).toBe(true);
    expect(core.getDocument().elements).toHaveLength(0);
  });


  it('rejects incomplete transform commands before mutation', () => {
    const core = new EditorCore(createEmptyDocument(500, 300));
    expect(core.execute({ type: 'element.create', payload: { id: 'shape', type: 'rectangle', x: 10, y: 10, width: 100, height: 80 } }).ok).toBe(true);
    const revision = core.revision;
    for (const command of [
      { type: 'transform.move', payload: { id: 'shape' } },
      { type: 'transform.resize', payload: { id: 'shape' } },
      { type: 'transform.rotate', payload: { id: 'shape' } },
    ]) {
      const result = core.execute(command);
      expect(result, command.type).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    }
    expect(core.revision).toBe(revision);
    expect(core.getDocument().elements[0]).toMatchObject({ x: 10, y: 10, width: 100, height: 80, rotation: 0 });
  });

  it('rejects invalid alignment axes and semantically empty patches without revision or history', () => {
    const core = new EditorCore(createEmptyDocument(500, 300));
    expect(core.execute({ type: 'element.create', payload: { id: 'shape', type: 'rectangle', x: 10, y: 10, width: 100, height: 80 } }).ok).toBe(true);
    const revision = core.revision;
    const undoDepth = core.canUndo();

    expect(core.execute({ type: 'layout.align', payload: { ids: ['shape'], axis: 'middle' } })).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    expect(core.execute({ type: 'element.update', payload: { id: 'shape', notASemanticField: true } })).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    expect(core.execute({ type: 'element.update', payload: { id: 'shape' } })).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });

    expect(core.revision).toBe(revision);
    expect(core.canUndo()).toBe(undoDepth);
    expect(core.getDocument().elements[0]).toMatchObject({ x: 10, y: 10 });
  });


  it('rejects unknown template ids before mutating the document or history', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080));
    expect(core.execute({ type: 'element.create', payload: { id: 'keep', type: 'rectangle', x: 10, y: 10, width: 100, height: 80 } }).ok).toBe(true);
    const before = core.getDocument();
    const revision = core.revision;
    const result = core.execute({ type: 'template.apply', payload: { template: 'promoo' } });
    expect(result).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    expect(result.error).toContain('template');
    expect(core.getDocument()).toEqual(before);
    expect(core.revision).toBe(revision);
    expect(core.canUndo()).toBe(true);
  });

  it('restoring or opening a document does not invent a revision bump', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    core.execute({ type: 'document.rename', payload: { name: 'Original' } });
    const opened = createEmptyDocument(800, 600, 'Opened');
    const revision = opened.revision;
    core.replaceDocument(opened, 'document.open');
    expect(core.getDocument().revision).toBe(revision);
  });


  it('generates editable semantic designs through one undoable agent command', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080));
    const result = core.execute({
      type: 'design.generate',
      payload: { prompt: 'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.', width: 1080, height: 1080 },
    });
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ summary: { kind: 'promo', palette: 'luxury', headline: 'Aurora Coffee launch' } });

    const document = core.getDocument();
    expect(document.name).toContain('Aurora Coffee launch');
    expect(document.elements.length).toBeGreaterThanOrEqual(6);
    expect(document.elements.every((element) => element.tags.includes('editable-generation'))).toBe(true);
    expect(document.elements.some((element) => element.role === 'headline' && element.type === 'text')).toBe(true);
    expect(document.elements.some((element) => element.role === 'cta')).toBe(true);
    expect(core.validate(['out-of-bounds']).issues.filter((issue) => issue.code === 'OUT_OF_BOUNDS')).toHaveLength(0);

    const landscape = new EditorCore(createEmptyDocument(1920, 1080));
    expect(landscape.execute({ type: 'design.generate', payload: { prompt: 'Create a wide tech event banner for AI Summit. Register today.', width: 1920, height: 1080 } }).ok).toBe(true);
    expect(landscape.validate(['out-of-bounds']).issues.filter((issue) => issue.code === 'OUT_OF_BOUNDS')).toHaveLength(0);
    expect(landscape.validate(['text-overflow']).issues.filter((issue) => issue.code === 'TEXT_OVERFLOW')).toHaveLength(0);

    const headline = document.elements.find((element) => element.role === 'headline');
    expect(headline && 'content' in headline ? headline.content : '').toContain('AURORA COFFEE');
    expect(core.undo()).toBe(true);
    expect(core.getDocument().elements).toHaveLength(0);
  });

  it('rejects empty generated prompts atomically', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    const before = core.getDocument();
    const result = core.execute({ type: 'design.generate', payload: { prompt: '   ' } });
    expect(result.ok).toBe(false);
    expect(core.getDocument()).toEqual(before);
    expect(core.canUndo()).toBe(false);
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

  it('sets, inspects, validates, and clears element animations atomically', () => {
    const core = new EditorCore(createEmptyDocument(640, 480, 'Animation'));
    core.execute({ type: 'element.create', payload: { id: 'hero', type: 'text', content: 'Animate me', x: 100, y: 100, width: 300, height: 80 } });

    const result = core.execute({
      type: 'animation.set',
      payload: { id: 'hero', preset: 'slide-up', durationMs: 900, delayMs: 120, easing: 'ease-in-out', loop: true },
    });
    expect(result.ok).toBe(true);
    const hero = core.getDocument().elements.find((element) => element.id === 'hero');
    expect(hero?.animation).toMatchObject({ preset: 'slide-up', durationMs: 900, delayMs: 120, easing: 'ease-in-out', loop: true });
    expect(core.inspect().elements.find((element: any) => element.id === 'hero')?.animation?.preset).toBe('slide-up');

    const invalid = core.execute({ type: 'animation.set', payload: { id: 'hero', preset: 'not-a-preset' } });
    expect(invalid.ok).toBe(false);
    expect(core.getDocument().elements.find((element) => element.id === 'hero')?.animation?.preset).toBe('slide-up');

    expect(core.undo()).toBe(true);
    expect(core.getDocument().elements.find((element) => element.id === 'hero')?.animation).toBeUndefined();
    expect(core.redo()).toBe(true);
    expect(core.getDocument().elements.find((element) => element.id === 'hero')?.animation?.preset).toBe('slide-up');
    const cleared = core.execute({ type: 'animation.clear', payload: { id: 'hero' } });
    expect(cleared.ok).toBe(true);
    expect(core.getDocument().elements.find((element) => element.id === 'hero')?.animation).toBeUndefined();
  });

});
