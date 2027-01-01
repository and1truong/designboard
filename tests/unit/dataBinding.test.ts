import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { parseCsvRows, parseDataRows } from '../../src/editor/dataBinding';
import { createEmptyDocument } from '../../src/editor/models/document';

describe('data binding and bulk generation', () => {
  it('parses CSV rows with quoted commas, quotes, and multiline values', () => {
    const rows = parseCsvRows('headline,subcopy,page\n"Hello, world","Line one\nLine ""two""",First\nSecond,Plain,Second page');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ headline: 'Hello, world', subcopy: 'Line one\nLine "two"', page: 'First' });
    expect(rows[1]).toMatchObject({ headline: 'Second', subcopy: 'Plain', page: 'Second page' });

    expect(parseDataRows('[{"headline":"JSON title","price":"$10"}]')[0]).toMatchObject({ headline: 'JSON title', price: '$10' });
    expect(parseDataRows([{ headline: 'Array title', price: 12 }])[0]).toMatchObject({ headline: 'Array title', price: '12' });
  });

  it('applies a data row to active-page text through an undoable command', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    expect(core.execute({ type: 'element.create', payload: { id: 'headline', type: 'text', content: '{{headline}}', width: 400, height: 80 } }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'other', type: 'text', content: 'Static copy', x: 10, y: 120, width: 300, height: 50 } }).ok).toBe(true);

    const result = core.execute({ type: 'data.apply', payload: { row: { headline: 'BOUND TITLE' } } });
    expect(result.ok).toBe(true);
    expect(core.find({ id: 'headline' })[0]).toMatchObject({ content: 'BOUND TITLE' });
    expect(core.find({ id: 'other' })[0]).toMatchObject({ content: 'Static copy' });

    expect(core.undo()).toBe(true);
    expect(core.find({ id: 'headline' })[0]).toMatchObject({ content: '{{headline}}' });
  });

  it('generates one page per CSV row with remapped elements, groups, and tokens', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    expect(core.transaction('Create bindable template', [
      { type: 'element.create', payload: { id: 'headline', type: 'text', content: '{{headline}}', width: 500, height: 90, role: 'headline' } },
      { type: 'element.create', payload: { id: 'cta_bg', type: 'rectangle', x: 100, y: 140, width: 240, height: 64, fill: '#111111', role: 'cta' } },
      { type: 'element.create', payload: { id: 'cta_text', type: 'text', content: '{{cta}}', x: 100, y: 150, width: 240, height: 40, role: 'cta' } },
      { type: 'element.group', payload: { ids: ['cta_bg', 'cta_text'], groupId: 'cta_group' } },
      { type: 'page.update', payload: { id: 'page_1', width: 500, height: 700, background: '#102030' } },
    ]).ok).toBe(true);

    const csv = 'headline,cta,page\nFirst Product,BUY FIRST,First\nSecond Product,BUY SECOND,Second\nThird Product,BUY THIRD,Third';
    const result = core.execute({ type: 'bulk.generate', payload: { rows: csv } });
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ rowCount: 3 });

    const document = core.getDocument();
    expect(document.pages.map((page) => page.name)).toEqual(['First', 'Second', 'Third']);
    expect(document.pages.every((page) => page.width === 500 && page.height === 700 && page.background === '#102030')).toBe(true);
    expect(document.activePageId).toBe('page_1');
    expect(document.elements).toHaveLength(9);
    expect(new Set(document.elements.map((element) => element.id)).size).toBe(9);
    expect(document.elements.every((element) => element.pageId?.startsWith('page_'))).toBe(true);
    expect(document.elements.filter((element) => element.pageId === 'page_2').some((element) => element.type === 'text' && element.content === 'Second Product')).toBe(true);
    expect(document.elements.filter((element) => element.pageId === 'page_3').some((element) => element.type === 'text' && element.content === 'BUY THIRD')).toBe(true);
    const groupIds = document.elements.filter((element) => element.groupId).map((element) => element.groupId);
    expect(new Set(groupIds).size).toBe(3);

    expect(core.undo()).toBe(true);
    expect(core.getDocument().pages).toHaveLength(1);
    expect(core.find({ id: 'headline' })[0]).toMatchObject({ content: '{{headline}}' });
  });

  it('rejects bulk generation without rows or template elements atomically', () => {
    const core = new EditorCore(createEmptyDocument(800, 600));
    const before = core.getDocument();
    expect(core.execute({ type: 'bulk.generate', payload: { rows: '' } }).ok).toBe(false);
    expect(core.getDocument()).toEqual(before);

    expect(core.execute({ type: 'element.create', payload: { id: 'headline', type: 'text', content: '{{headline}}' } }).ok).toBe(true);
    const withTemplate = core.getDocument();
    expect(core.execute({ type: 'bulk.generate', payload: { rows: 'headline' } }).ok).toBe(false);
    expect(core.getDocument()).toEqual(withTemplate);
  });
});
