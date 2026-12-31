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
