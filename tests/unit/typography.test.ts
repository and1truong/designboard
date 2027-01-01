import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument, validateDocument } from '../../src/editor/models/document';

describe('typography phase 1 document semantics', () => {
  it('defaults legacy text documents to normal style, no underline, and zero letter spacing', () => {
    const document = createEmptyDocument(400, 300, 'Legacy typography');
    const legacy = JSON.parse(serializeDocument(document)) as Record<string, unknown>;
    legacy.elements = [{
      id: 'legacy_text',
      type: 'text',
      content: 'Legacy text',
      x: 20,
      y: 20,
      width: 200,
      height: 60,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      fontFamily: 'Inter',
      fontSize: 32,
      fontWeight: 500,
      color: '#111827',
      align: 'left',
      lineHeight: 1.2,
      tags: [],
    }];

    const parsed = validateDocument(legacy);
    const text = parsed.elements[0];
    expect(text.type).toBe('text');
    if (text.type === 'text') {
      expect(text.fontStyle).toBe('normal');
      expect(text.underline).toBe(false);
      expect(text.letterSpacing).toBe(0);
      expect(text.styleRanges).toEqual([]);
    }
    expect(parseDocument(JSON.stringify(legacy)).revision).toBe(document.revision);
  });

  it('creates, updates, copies, and undoes typography fields through core commands', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Typography commands'));
    expect(core.execute({
      type: 'element.create',
      payload: {
        id: 'source_text',
        type: 'text',
        content: 'Styled text',
        x: 40,
        y: 40,
        width: 320,
        height: 80,
        fontSize: 32,
        fontStyle: 'italic',
        underline: true,
        letterSpacing: 2.5,
        lineHeight: 1.4,
      },
    }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'target_text', type: 'text', content: 'Target', x: 40, y: 150, width: 320, height: 80 } }).ok).toBe(true);
    expect(core.execute({
      type: 'text.format',
      payload: { id: 'source_text', start: 0, end: 6, style: { fontWeight: 700, color: '#4F46E5' } },
    }).ok).toBe(true);

    const copied = core.execute({ type: 'style.copy', payload: { sourceId: 'source_text', targetId: 'target_text' } });
    expect(copied.ok).toBe(true);
    const target = core.getDocument().elements.find((element) => element.id === 'target_text');
    expect(target?.type).toBe('text');
    if (target?.type === 'text') {
      expect(target.fontStyle).toBe('italic');
      expect(target.underline).toBe(true);
      expect(target.letterSpacing).toBe(2.5);
      expect(target.lineHeight).toBe(1.4);
    }

    expect(core.execute({ type: 'element.update', payload: { id: 'target_text', fontStyle: 'normal', underline: false, letterSpacing: -1 } }).ok).toBe(true);
    const updated = core.getDocument().elements.find((element) => element.id === 'target_text');
    if (updated?.type === 'text') {
      expect(updated.fontStyle).toBe('normal');
      expect(updated.underline).toBe(false);
      expect(updated.letterSpacing).toBe(-1);
    }
    expect(core.undo()).toBe(true);
    const undone = core.getDocument().elements.find((element) => element.id === 'target_text');
    if (undone?.type === 'text') {
      expect(undone.fontStyle).toBe('italic');
      expect(undone.underline).toBe(true);
      expect(undone.letterSpacing).toBe(2.5);
    }
  });

  it('scales rich text style ranges proportionally when style.copy target length differs', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Rich style copy'));
    expect(core.execute({ type: 'element.create', payload: { id: 'range_source', type: 'text', content: 'abcdef', x: 20, y: 20, width: 200, height: 50 } }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'range_target', type: 'text', content: 'wxyz', x: 20, y: 100, width: 200, height: 50 } }).ok).toBe(true);
    expect(core.execute({
      type: 'text.format',
      payload: { id: 'range_source', start: 2, end: 4, style: { fontWeight: 700, color: '#EC4899' } },
    }).ok).toBe(true);
    expect(core.execute({ type: 'style.copy', payload: { sourceId: 'range_source', targetId: 'range_target' } }).ok).toBe(true);
    const target = core.getDocument().elements.find((element) => element.id === 'range_target');
    if (target?.type !== 'text') throw new Error('missing target text');
    expect(target.styleRanges).toEqual([{ start: 1, end: 3, style: { fontWeight: 700, color: '#EC4899' } }]);

    expect(core.execute({ type: 'element.update', payload: { id: 'range_target', content: '' } }).ok).toBe(true);
    expect(core.execute({ type: 'style.copy', payload: { sourceId: 'range_source', targetId: 'range_target' } }).ok).toBe(true);
    const emptyTarget = core.getDocument().elements.find((element) => element.id === 'range_target');
    if (emptyTarget?.type !== 'text') throw new Error('missing empty target text');
    expect(emptyTarget.styleRanges).toEqual([]);
  });

  it('formats separate Vietnamese phrases and preserves ranges across edits, newline, resize, and undo', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Rich typography'));
    const content = 'Xin chào Việt Nam đẹp tươi';
    expect(core.execute({
      type: 'element.create',
      payload: { id: 'rich_text', type: 'text', content, x: 40, y: 40, width: 260, height: 90, fontSize: 28 },
    }).ok).toBe(true);

    const vietnamStart = content.indexOf('Việt Nam');
    const vietnamEnd = vietnamStart + 'Việt Nam'.length;
    const beautifulStart = content.indexOf('đẹp');
    const beautifulEnd = beautifulStart + 'đẹp'.length;
    expect(core.execute({
      type: 'text.format',
      payload: { id: 'rich_text', start: vietnamStart, end: vietnamEnd, style: { fontWeight: 700, color: '#4F46E5' } },
    }).ok).toBe(true);
    expect(core.execute({
      type: 'text.format',
      payload: { id: 'rich_text', start: beautifulStart, end: beautifulEnd, style: { fontStyle: 'italic', underline: true } },
    }).ok).toBe(true);

    const formatted = core.getDocument().elements.find((element) => element.id === 'rich_text');
    if (formatted?.type !== 'text') throw new Error('missing rich text');
    expect(formatted.styleRanges).toEqual([
      { start: vietnamStart, end: vietnamEnd, style: { color: '#4F46E5', fontWeight: 700 } },
      { start: beautifulStart, end: beautifulEnd, style: { fontStyle: 'italic', underline: true } },
    ]);

    const inserted = content.replace('đẹp', 'rất đẹp');
    expect(core.execute({ type: 'element.update', payload: { id: 'rich_text', content: inserted } }).ok).toBe(true);
    let text = core.getDocument().elements.find((element) => element.id === 'rich_text');
    if (text?.type !== 'text') throw new Error('missing rich text');
    expect(text.content).toBe(inserted);
    expect(text.styleRanges[0]).toMatchObject({ start: vietnamStart, end: vietnamEnd });
    expect(text.styleRanges[1]).toMatchObject({
      start: beautifulStart + 'rất '.length,
      end: beautifulEnd + 'rất '.length,
      style: { fontStyle: 'italic', underline: true },
    });

    const withNewline = inserted.replace('Nam ', 'Nam\n');
    expect(core.execute({ type: 'element.update', payload: { id: 'rich_text', content: withNewline, width: 180 } }).ok).toBe(true);
    text = core.getDocument().elements.find((element) => element.id === 'rich_text');
    if (text?.type !== 'text') throw new Error('missing rich text');
    expect(text.content).toContain('Việt Nam\nrất đẹp');
    expect(text.styleRanges[1].start).toBe(beautifulStart + 'rất '.length);

    const deleted = withNewline.replace('rất ', '');
    expect(core.execute({ type: 'element.update', payload: { id: 'rich_text', content: deleted } }).ok).toBe(true);
    text = core.getDocument().elements.find((element) => element.id === 'rich_text');
    if (text?.type !== 'text') throw new Error('missing rich text');
    expect(text.content).toBe(deleted);
    expect(text.styleRanges[1]).toMatchObject({
      start: deleted.indexOf('đẹp'),
      end: deleted.indexOf('đẹp') + 'đẹp'.length,
      style: { fontStyle: 'italic', underline: true },
    });

    expect(core.undo()).toBe(true);
    text = core.getDocument().elements.find((element) => element.id === 'rich_text');
    if (text?.type !== 'text') throw new Error('missing rich text');
    expect(text.content).toBe(withNewline);
    expect(text.styleRanges[1].style).toEqual({ fontStyle: 'italic', underline: true });
  });

  it('normalizes overlapping direct style ranges and supports removing one rich-text attribute', () => {
    const core = new EditorCore(createEmptyDocument(500, 300, 'Normalize rich text'));
    expect(core.execute({
      type: 'element.create',
      payload: {
        id: 'overlap_text', type: 'text', content: 'abcdef', x: 20, y: 20, width: 200, height: 60,
        styleRanges: [
          { start: 0, end: 4, style: { fontWeight: 700 } },
          { start: 2, end: 6, style: { fontStyle: 'italic' } },
        ],
      },
    }).ok).toBe(true);
    const created = core.getDocument().elements.find((element) => element.id === 'overlap_text');
    if (created?.type !== 'text') throw new Error('missing overlap text');
    expect(created.styleRanges).toEqual([
      { start: 0, end: 2, style: { fontWeight: 700 } },
      { start: 2, end: 4, style: { fontStyle: 'italic', fontWeight: 700 } },
      { start: 4, end: 6, style: { fontStyle: 'italic' } },
    ]);

    expect(core.execute({
      type: 'text.format',
      payload: { id: 'overlap_text', start: 1, end: 5, remove: ['fontWeight'] },
    }).ok).toBe(true);
    const cleared = core.getDocument().elements.find((element) => element.id === 'overlap_text');
    if (cleared?.type !== 'text') throw new Error('missing overlap text');
    expect(cleared.styleRanges).toEqual([
      { start: 0, end: 1, style: { fontWeight: 700 } },
      { start: 2, end: 6, style: { fontStyle: 'italic' } },
    ]);
  });


  it('uses the shared hex color schema for rich text style ranges', () => {
    const document = createEmptyDocument(400, 300, 'Rich text color schema');
    const raw = JSON.parse(serializeDocument(document)) as Record<string, any>;
    raw.elements = [{
      id: 'rich_color_text', type: 'text', content: 'Color', x: 20, y: 20, width: 200, height: 60,
      styleRanges: [{ start: 0, end: 2, style: { color: '#1234' } }],
    }];
    expect(validateDocument(raw).elements[0]).toMatchObject({ styleRanges: [{ style: { color: '#1234' } }] });

    raw.elements[0].styleRanges = [{ start: 0, end: 2, style: { color: '#12345' } }];
    expect(() => validateDocument(raw)).toThrow();
  });

  it('rejects invalid typography values at document validation', () => {
    const document = createEmptyDocument(400, 300, 'Invalid typography');
    const raw = JSON.parse(serializeDocument(document)) as Record<string, unknown>;
    raw.elements = [{
      id: 'invalid_text',
      type: 'text',
      content: 'Invalid',
      x: 20,
      y: 20,
      width: 200,
      height: 60,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      fontFamily: 'Inter',
      fontSize: 32,
      fontWeight: 500,
      color: '#111827',
      align: 'left',
      lineHeight: 1.2,
      fontStyle: 'oblique',
      underline: false,
      letterSpacing: 0,
      tags: [],
    }];
    expect(() => validateDocument(raw)).toThrow();
  });
});
