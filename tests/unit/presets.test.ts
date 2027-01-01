import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, getPageElements, parseDocument, serializeDocument } from '../../src/editor/models/document';
import { FORMAT_PRESETS, getFormatPreset, safeAreaForPage } from '../../src/editor/presets';

describe('format presets', () => {
  it('publishes stable catalog metadata, dimensions, versions and checked sources', () => {
    expect(FORMAT_PRESETS.length).toBeGreaterThanOrEqual(8);
    for (const preset of FORMAT_PRESETS) {
      expect(preset.id).toMatch(/^[a-z0-9-]+$/);
      expect(preset.version).toBe('2027-01-01');
      expect(preset.width).toBeGreaterThan(0);
      expect(preset.height).toBeGreaterThan(0);
      expect(preset.aspectRatio).toBeTruthy();
      expect(preset.checkedAt).toBe('2027-01-01');
      expect(preset.sources.length).toBeGreaterThan(0);
      expect(new Set(FORMAT_PRESETS.map((item) => item.id)).size).toBe(FORMAT_PRESETS.length);
    }
    expect(getFormatPreset('instagram-square')).toMatchObject({ width: 1080, height: 1080, aspectRatio: '1:1' });
    expect(getFormatPreset('facebook-link-post')).toMatchObject({ width: 1200, height: 630 });
    expect(getFormatPreset('social-story').safeArea).toMatchObject({ basis: 'editor-heuristic' });
  });

  it('lists presets through a read-only canonical command', () => {
    const core = new EditorCore(createEmptyDocument(500, 400, 'Preset list'));
    const result = core.execute({ type: 'preset.list' });
    expect(result).toMatchObject({ ok: true });
    expect((result.data as { presets: unknown[] }).presets).toHaveLength(FORMAT_PRESETS.length);
    expect(core.revision).toBe(0);
    expect(core.undo()).toBe(false);
  });

  it('creates documents and pages from presets with editable template layers and persisted actual dimensions', () => {
    const core = new EditorCore(createEmptyDocument(500, 400, 'Before'));
    expect(core.execute({
      type: 'preset.createDocument',
      payload: { presetId: 'instagram-square', template: 'promo', variables: { headline: 'Tết Sale 50%' }, name: 'Campaign' },
    }).ok).toBe(true);
    const created = core.getDocument();
    expect(created).toMatchObject({ width: 1080, height: 1080, name: 'Campaign' });
    expect(created.pages[0]).toMatchObject({ width: 1080, height: 1080, presetId: 'instagram-square', presetVersion: '2027-01-01' });
    expect(created.elements.some((element) => element.type === 'text' && element.content.includes('Tết Sale'))).toBe(true);

    expect(core.execute({ type: 'preset.addPage', payload: { presetId: 'x-post', template: 'quote', id: 'page_x' } }).ok).toBe(true);
    expect(core.execute({ type: 'preset.addPage', payload: { presetId: 'x-post', template: 'quote', id: 'page_x_second' } }).ok).toBe(true);
    const document = core.getDocument();
    const first = getPageElements(document, 'page_x');
    const second = getPageElements(document, 'page_x_second');
    expect(document.pages.find((page) => page.id === 'page_x')).toMatchObject({ width: 1600, height: 900, presetId: 'x-post' });
    expect(first.length).toBeGreaterThan(0);
    expect(second.length).toBe(first.length);
    expect(new Set([...first, ...second].map((element) => element.id)).size).toBe(first.length + second.length);

    const roundTripped = parseDocument(serializeDocument(document));
    expect(roundTripped.pages.find((page) => page.id === 'page_x')).toMatchObject({ width: 1600, height: 900, presetId: 'x-post' });
  });

  it('duplicates a page into another ratio with independent ids, uniform scale, centering and preserved crop semantics', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080, 'Campaign'));
    core.execute({ type: 'asset.import', payload: { asset: { id: 'asset_1', name: 'pixel.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', width: 100, height: 80 } } });
    core.execute({ type: 'element.create', payload: { id: 'image_1', type: 'image', assetId: 'asset_1', x: 100, y: 200, width: 400, height: 300, cropX: 5, cropY: 6, cropWidth: 70, cropHeight: 60, shadow: { color: '#000000', opacity: 0.4, blur: 12, offsetX: 6, offsetY: 8 } } });
    core.execute({ type: 'element.create', payload: { id: 'text_1', type: 'text', content: 'Khuyến mãi Tết', x: 200, y: 600, width: 600, height: 100, fontSize: 60 } });
    core.execute({ type: 'text.format', payload: { id: 'text_1', start: 0, end: 7, style: { fontSize: 72 } } });
    core.execute({ type: 'element.group', payload: { ids: ['image_1', 'text_1'], groupId: 'group_campaign' } });

    const result = core.execute({ type: 'preset.duplicatePage', payload: { presetId: 'x-post', id: 'page_1', newId: 'page_x' } });
    expect(result).toMatchObject({ ok: true });
    const document = core.getDocument();
    const copy = document.pages.find((page) => page.id === 'page_x');
    expect(copy).toMatchObject({ width: 1600, height: 900, presetId: 'x-post', presetVersion: '2027-01-01' });
    const elements = getPageElements(document, 'page_x');
    expect(elements).toHaveLength(2);
    expect(elements.map((element) => element.id)).not.toContain('image_1');
    expect(elements.map((element) => element.id)).not.toContain('text_1');
    expect(new Set(elements.map((element) => element.groupId)).size).toBe(1);
    expect(elements[0].groupId).not.toBe('group_campaign');
    const image = elements.find((element) => element.type === 'image');
    const text = elements.find((element) => element.type === 'text');
    expect(image).toMatchObject({ cropX: 5, cropY: 6, cropWidth: 70, cropHeight: 60 });
    expect(image?.width).toBeCloseTo(400 * (900 / 1080), 2);
    expect(image?.x).toBeCloseTo(350 + 100 * (900 / 1080), 2);
    expect(text && 'fontSize' in text ? text.fontSize : 0).toBeCloseTo(50, 2);
    expect(image?.shadow).toMatchObject({ blur: 10, offsetX: 5, offsetY: 6.67 });
    expect(text?.styleRanges?.[0]?.style).toMatchObject({ fontSize: 60 });

    expect(core.undo()).toBe(true);
    expect(core.getDocument().pages.some((page) => page.id === 'page_x')).toBe(false);
  });

  it('supports custom width and height in the same canonical format commands', () => {
    const core = new EditorCore(createEmptyDocument(500, 400, 'Custom'));
    expect(core.execute({ type: 'preset.createDocument', payload: { width: 700, height: 900, template: 'blank', name: 'Custom doc' } }).ok).toBe(true);
    expect(core.getDocument().pages[0]).toMatchObject({ width: 700, height: 900 });
    expect(core.getDocument().pages[0].presetId).toBeUndefined();
    expect(core.execute({ type: 'preset.addPage', payload: { width: 300, height: 500, id: 'custom_page' } }).ok).toBe(true);
    expect(core.getDocument().pages.find((page) => page.id === 'custom_page')).toMatchObject({ width: 300, height: 500 });
    expect(core.execute({ type: 'preset.duplicatePage', payload: { width: 600, height: 300, id: 'custom_page', newId: 'custom_copy' } }).ok).toBe(true);
    const copy = core.getDocument().pages.find((page) => page.id === 'custom_copy');
    expect(copy).toMatchObject({ width: 600, height: 300 });
    expect(copy?.presetId).toBeUndefined();
    expect(core.execute({ type: 'preset.addPage', payload: { template: 'blank' } })).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
  });

  it('warns when an Instagram-only carousel mixes aspect ratios but not for cross-platform campaigns', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080, 'Carousel'));
    core.execute({ type: 'preset.createDocument', payload: { presetId: 'instagram-square', template: 'blank' } });
    core.execute({ type: 'preset.addPage', payload: { presetId: 'instagram-square', id: 'square_2' } });
    expect(core.validate().issues.some((issue) => issue.code === 'MIXED_CAROUSEL_RATIO')).toBe(false);
    core.execute({ type: 'preset.addPage', payload: { presetId: 'instagram-portrait', id: 'portrait_1' } });
    expect(core.validate().issues.some((issue) => issue.code === 'MIXED_CAROUSEL_RATIO')).toBe(true);

    const campaign = new EditorCore(createEmptyDocument(1080, 1080, 'Campaign'));
    campaign.execute({ type: 'preset.createDocument', payload: { presetId: 'instagram-square', template: 'blank' } });
    campaign.execute({ type: 'preset.duplicatePage', payload: { presetId: 'x-post', newId: 'x_page' } });
    expect(campaign.validate().issues.some((issue) => issue.code === 'MIXED_CAROUSEL_RATIO')).toBe(false);
  });

  it('keeps safe-area metadata editor-only and clears preset metadata when dimensions diverge', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080, 'Safe area'));
    core.execute({ type: 'preset.addPage', payload: { presetId: 'social-story', id: 'story' } });
    const page = core.getDocument().pages.find((item) => item.id === 'story');
    expect(page && safeAreaForPage(page)).toMatchObject({ label: 'Story text safe area' });
    expect(core.getDocument().elements).toHaveLength(0);

    expect(core.execute({ type: 'page.update', payload: { id: 'story', width: 1080, height: 1920 } }).ok).toBe(true);
    expect(core.getDocument().pages.find((item) => item.id === 'story')).toMatchObject({ presetId: 'social-story' });
    expect(core.execute({ type: 'page.update', payload: { id: 'story', width: 1000 } }).ok).toBe(true);
    const changed = core.getDocument().pages.find((item) => item.id === 'story');
    expect(changed?.presetId).toBeUndefined();
    expect(changed?.presetVersion).toBeUndefined();
  });
});
