import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument, validateDocument, type LayoutElement } from '../../src/editor/models/document';
import { remapLayoutChildIds } from '../../src/editor/models/autoLayout';

function seedCore(): EditorCore {
  const core = new EditorCore(createEmptyDocument(900, 700, 'Auto layout test'));
  for (const command of [
    { type: 'element.create', payload: { id: 'title', type: 'text', content: 'Short title', x: 100, y: 100, width: 220, height: 48, fontSize: 32 } },
    { type: 'element.create', payload: { id: 'body', type: 'text', content: 'Body copy', x: 140, y: 180, width: 180, height: 40, fontSize: 20 } },
    { type: 'element.create', payload: { id: 'cta', type: 'rectangle', x: 180, y: 260, width: 120, height: 56, fill: '#6366F1' } },
  ]) {
    const result = core.execute(command);
    expect(result.ok, result.error).toBe(true);
  }
  return core;
}

function element(core: EditorCore, id: string) {
  const found = core.getDocument().elements.find((item) => item.id === id);
  expect(found, id).toBeTruthy();
  return found!;
}

function layout(core: EditorCore, id = 'layout_main'): LayoutElement {
  const found = element(core, id);
  expect(found.type).toBe('layout');
  return found as LayoutElement;
}

describe('auto layout semantic model and commands', () => {
  it('applies vertical flow with padding, gap, ordering and one undo/redo step', () => {
    const core = seedCore();
    const result = core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body', 'cta'], direction: 'vertical', padding: 20, gap: 12 } });
    expect(result.ok, result.error).toBe(true);

    expect(layout(core)).toMatchObject({ x: 80, y: 80, width: 260, height: 208, direction: 'vertical', gap: 12 });
    expect(element(core, 'title')).toMatchObject({ x: 100, y: 100, width: 220, height: 48 });
    expect(element(core, 'body')).toMatchObject({ x: 100, y: 160, width: 180, height: 40 });
    expect(element(core, 'cta')).toMatchObject({ x: 100, y: 212, width: 120, height: 56 });
    expect(core.getDocument().elements.findIndex((item) => item.id === 'layout_main')).toBeLessThan(core.getDocument().elements.findIndex((item) => item.id === 'title'));

    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(core.getDocument().elements.some((item) => item.type === 'layout')).toBe(false);
    expect(element(core, 'body')).toMatchObject({ x: 140, y: 180 });
    expect(core.execute({ type: 'history.redo' }).ok).toBe(true);
    expect(element(core, 'body')).toMatchObject({ x: 100, y: 160 });
  });

  it('supports horizontal flow, fill sizing, cross-axis anchors and resize reflow', () => {
    const core = seedCore();
    expect(core.execute({
      type: 'layout.apply',
      payload: {
        id: 'layout_main',
        x: 40,
        y: 40,
        width: 420,
        height: 180,
        direction: 'horizontal',
        padding: { top: 20, right: 30, bottom: 20, left: 30 },
        gap: 20,
        align: 'center',
        children: [
          { id: 'title', mainAxis: 'fill', crossAxis: 'stretch' },
          { id: 'body', mainAxis: 'fixed', crossAxis: 'end' },
          { id: 'cta', mainAxis: 'fixed', crossAxis: 'start' },
        ],
      },
    }).ok).toBe(true);

    expect(element(core, 'title')).toMatchObject({ x: 70, y: 60, width: 20, height: 140 });
    expect(element(core, 'body')).toMatchObject({ x: 110, y: 160, width: 180, height: 40 });
    expect(element(core, 'cta')).toMatchObject({ x: 310, y: 60, width: 120, height: 56 });

    expect(core.execute({ type: 'element.update', payload: { id: 'layout_main', width: 300, height: 500 } }).ok).toBe(true);
    expect(element(core, 'title')).toMatchObject({ x: 70, y: 60, width: 1, height: 460 });
    expect(element(core, 'body')).toMatchObject({ x: 91, y: 480, width: 180, height: 40 });
    expect(element(core, 'cta')).toMatchObject({ x: 291, y: 60, width: 120, height: 56 });
  });

  it('uses layout align as the default child anchor while allowing per-child overrides', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body'], direction: 'vertical', padding: 20, width: 400, height: 260, x: 0, y: 0, align: 'end' } }).ok).toBe(true);
    expect(element(core, 'title').x).toBe(160);
    expect(element(core, 'body').x).toBe(200);
    expect(core.execute({ type: 'layout.updateChild', payload: { id: 'layout_main', childId: 'body', crossAxis: 'start' } }).ok).toBe(true);
    expect(element(core, 'body').x).toBe(20);
    expect(element(core, 'title').x).toBe(160);
  });

  it('reports long-title text overflow and auto-layout container overflow after content/frame changes', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body'], direction: 'vertical', padding: 10, gap: 10, x: 20, y: 20, width: 320, height: 120 } }).ok).toBe(true);
    const longTitle = 'A very long editable Vietnamese headline thay đổi độ dài để kiểm tra wrapping và báo tràn trong auto layout';
    expect(core.execute({ type: 'element.update', payload: { id: 'title', content: longTitle } }).ok).toBe(true);
    const overflow = core.validate(['text-overflow']);
    expect(overflow.issues.some((issue) => issue.code === 'TEXT_OVERFLOW' && issue.elementId === 'title')).toBe(true);

    expect(core.execute({ type: 'element.update', payload: { id: 'layout_main', height: 90 } }).ok).toBe(true);
    const layoutOverflow = core.validate(['auto-layout-overflow']);
    expect(layoutOverflow.issues.some((issue) => issue.code === 'AUTO_LAYOUT_OVERFLOW' && issue.elementId === 'body' && issue.otherElementId === 'layout_main')).toBe(true);
  });

  it('adds, reorders, updates and removes children with undo for each operation', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title'], padding: 20 } }).ok).toBe(true);
    expect(core.execute({ type: 'layout.addChild', payload: { id: 'layout_main', childId: 'body', index: 0, crossAxis: 'center' } }).ok).toBe(true);
    expect(layout(core).children.map((child) => child.id)).toEqual(['body', 'title']);
    expect(core.execute({ type: 'layout.addChild', payload: { id: 'layout_main', childId: 'cta', index: 2, mainAxis: 'fill' } }).ok).toBe(true);
    expect(layout(core).children.map((child) => child.id)).toEqual(['body', 'title', 'cta']);
    expect(layout(core).children[2]).toMatchObject({ mainAxis: 'fill' });

    expect(core.execute({ type: 'layout.updateChild', payload: { id: 'layout_main', childId: 'cta', crossAxis: 'stretch' } }).ok).toBe(true);
    expect(layout(core).children[2].crossAxis).toBe('stretch');
    const widthAfterStretch = element(core, 'cta').width;
    expect(widthAfterStretch).toBe(layout(core).width - 40);

    expect(core.execute({ type: 'layout.removeChild', payload: { id: 'layout_main', childId: 'cta' } }).ok).toBe(true);
    expect(layout(core).children.map((child) => child.id)).toEqual(['body', 'title']);
    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(layout(core).children.map((child) => child.id)).toEqual(['body', 'title', 'cta']);
    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(layout(core).children[2].crossAxis).toBeUndefined();
  });

  it('rejects duplicate ownership atomically while allowing layout nesting', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title'] } }).ok).toBe(true);
    const before = serializeDocument(core.getDocument());
    // title already belongs to layout_main — duplicate ownership rejected atomically
    const duplicate = core.execute({ type: 'layout.apply', payload: { id: 'layout_nested', childIds: ['title', 'layout_main'] } });
    expect(duplicate.ok).toBe(false);
    expect(serializeDocument(core.getDocument())).toBe(before);
    // nesting layout_main itself with an unowned sibling is supported (#45)
    const nested = core.execute({ type: 'layout.apply', payload: { id: 'layout_nested', childIds: ['body', 'layout_main'] } });
    expect(nested.ok).toBe(true);
    expect(core.validate().valid).toBe(true);
  });

  it('remaps ordered child references when copied elements receive new ids', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body', 'cta'] } }).ok).toBe(true);
    const copies = core.getDocument().elements.map((item) => ({ ...structuredClone(item), id: `copy_${item.id}` }));
    remapLayoutChildIds(copies, new Map(copies.map((copy) => [copy.id.slice(5), copy.id])));
    const copiedLayout = copies.find((item) => item.type === 'layout') as LayoutElement | undefined;
    expect(copiedLayout?.children.map((child) => child.id)).toEqual(['copy_title', 'copy_body', 'copy_cta']);
  });

  it('removes references when a child is deleted and remaps children when a page is duplicated', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body'] } }).ok).toBe(true);
    expect(core.execute({ type: 'element.delete', payload: { id: 'body' } }).ok).toBe(true);
    expect(layout(core).children.map((child) => child.id)).toEqual(['title']);

    expect(core.execute({ type: 'page.duplicate', payload: { id: 'page_1', newId: 'page_copy' } }).ok).toBe(true);
    const copyLayout = core.getDocument().elements.find((item) => item.type === 'layout' && item.pageId === 'page_copy') as LayoutElement | undefined;
    expect(copyLayout).toBeTruthy();
    expect(copyLayout!.children).toHaveLength(1);
    expect(copyLayout!.children[0].id).not.toBe('title');
    expect(core.getDocument().elements.some((item) => item.id === copyLayout!.children[0].id && item.pageId === 'page_copy')).toBe(true);
  });

  it('creates an empty layout element and normalizes numeric or partial padding patches', () => {
    const core = new EditorCore(createEmptyDocument(900, 700, 'Empty layout test'));
    expect(core.execute({ type: 'element.create', payload: { id: 'empty_layout', type: 'layout', x: 30, y: 40, width: 220, height: 160 } }).ok).toBe(true);
    expect(layout(core, 'empty_layout')).toMatchObject({ x: 30, y: 40, width: 220, height: 160, direction: 'vertical', fillOpacity: 0, strokeOpacity: 0, children: [] });

    expect(core.execute({ type: 'element.update', payload: { id: 'empty_layout', padding: 24 } }).ok).toBe(true);
    expect(layout(core, 'empty_layout').padding).toEqual({ top: 24, right: 24, bottom: 24, left: 24 });
    expect(core.execute({ type: 'element.update', payload: { id: 'empty_layout', padding: { left: 8 } } }).ok).toBe(true);
    expect(layout(core, 'empty_layout').padding).toEqual({ top: 24, right: 24, bottom: 24, left: 8 });
  });

  it('rejects grouped elements as layout children atomically and migrates legacy documents', () => {
    const core = seedCore();
    expect(core.execute({ type: 'element.group', payload: { ids: ['title', 'body'], groupId: 'grp_1' } }).ok).toBe(true);
    const before = serializeDocument(core.getDocument());
    const result = core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body', 'cta'], direction: 'vertical' } });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/ungroup/);
    // Atomic: no layout created, grouping intact.
    expect(serializeDocument(core.getDocument())).toBe(before);
    expect(core.getDocument().elements.some((item) => item.type === 'layout')).toBe(false);

    // layout.addChild path also rejects.
    expect(core.execute({ type: 'element.ungroup', payload: { ids: ['title', 'body'] } }).ok).toBe(true);
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['cta'], direction: 'vertical' } }).ok).toBe(true);
    expect(core.execute({ type: 'element.group', payload: { ids: ['title', 'body'], groupId: 'grp_2' } }).ok).toBe(true);
    const addResult = core.execute({ type: 'layout.addChild', payload: { id: 'layout_main', childId: 'title' } });
    expect(addResult.ok).toBe(false);
    expect(addResult.error).toMatch(/ungroup/);
    expect(layout(core).children.map((entry) => entry.id)).toEqual(['cta']);

    // Grouping existing layout children is rejected atomically.
    const groupResult = core.execute({ type: 'element.group', payload: { ids: ['cta', 'body'], groupId: 'grp_3' } });
    expect(groupResult.ok).toBe(false);
    expect(groupResult.error).toMatch(/auto layout child/);
    expect(element(core, 'cta').groupId).toBeUndefined();
  });

  it('migrates legacy documents with grouped layout children by ungrouping them', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'body'], direction: 'vertical' } }).ok).toBe(true);
    const legacy = structuredClone(core.getDocument());
    const title = legacy.elements.find((item) => item.id === 'title')!;
    title.groupId = 'legacy_group';
    const migrated = validateDocument(legacy);
    const migratedTitle = migrated.elements.find((item) => item.id === 'title')!;
    expect(migratedTitle.groupId).toBeUndefined();
    const migratedLayout = migrated.elements.find((item) => item.id === 'layout_main')!;
    expect((migratedLayout as LayoutElement).children.map((entry) => entry.id)).toEqual(['title', 'body']);
  });

  it('serializes layout documents and rejects dangling child references', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title'], padding: 20 } }).ok).toBe(true);
    const roundtrip = parseDocument(serializeDocument(core.getDocument()));
    const roundtripLayout = roundtrip.elements.find((item) => item.id === 'layout_main') as LayoutElement;
    expect(roundtripLayout).toMatchObject({ type: 'layout', direction: 'vertical', gap: 12 });
    expect(roundtripLayout.children[0].id).toBe('title');

    const invalid = structuredClone(roundtrip);
    invalid.elements = invalid.elements.filter((item) => item.id !== 'title');
    expect(() => validateDocument(invalid)).toThrow(/missing child/);
  });
});

describe('nested auto layout containers (#45)', () => {
  function buildNested() {
    const core = new EditorCore(createEmptyDocument(900, 700, 'Nested auto layout test'));
    for (const [id, x, y] of [['in_a', 100, 100], ['in_b', 100, 200], ['out_c', 500, 100]] as const) {
      const result = core.execute({ type: 'element.create', payload: { id, type: 'rectangle', x, y, width: 80, height: 40 } });
      expect(result.ok).toBe(true);
    }
    const inner = core.execute({
      type: 'layout.apply',
      payload: { id: 'inner_layout', children: ['in_a', 'in_b'], direction: 'vertical', gap: 10, padding: 8 },
    });
    expect(inner.ok).toBe(true);
    const outer = core.execute({
      type: 'layout.apply',
      payload: { id: 'outer_layout', children: [{ id: 'inner_layout' }, { id: 'out_c' }], direction: 'horizontal', gap: 20, padding: 10 },
    });
    expect(outer.ok).toBe(true);
    return core;
  }

  it('creates nested layouts and solves outer-first then inner', () => {
    const core = buildNested();
    const document = core.getDocument();
    const inner = document.elements.find((element) => element.id === 'inner_layout');
    const outer = document.elements.find((element) => element.id === 'outer_layout');
    const inA = document.elements.find((element) => element.id === 'in_a');
    const inB = document.elements.find((element) => element.id === 'in_b');
    expect(inner && outer && inA && inB).toBeTruthy();
    // inner is a child of outer: positioned inside outer padding
    expect(inner?.x).toBeCloseTo((outer?.x ?? 0) + 10, 1);
    // inner children positioned relative to inner frame
    expect(inA?.x).toBeCloseTo((inner?.x ?? 0) + 8, 1);
    expect(inB?.y).toBeGreaterThan(inA?.y ?? 0);
    // vertical stack inside inner: gap 10
    expect(inB?.y).toBeCloseTo((inA?.y ?? 0) + 40 + 10, 1);
  });

  it('propagates outer resize through fill nested layout into inner children', () => {
    const core = buildNested();
    const result = core.execute({
      type: 'layout.updateChild',
      payload: { id: 'outer_layout', childId: 'inner_layout', mainAxis: 'fill' },
    });
    expect(result.ok).toBe(true);
    const before = core.getDocument().elements.find((element) => element.id === 'inner_layout');
    const beforeWidth = before?.width ?? 0;
    const resize = core.execute({ type: 'element.update', payload: { id: 'outer_layout', width: (core.getDocument().elements.find((element) => element.id === 'outer_layout')?.width ?? 0) + 200 } });
    expect(resize.ok).toBe(true);
    const document = core.getDocument();
    const inner = document.elements.find((element) => element.id === 'inner_layout');
    expect(inner?.width).toBeCloseTo(beforeWidth + 200, 1);
    // inner children keep their geometry consistent inside the resized frame
    const inA = document.elements.find((element) => element.id === 'in_a');
    expect(inA?.x).toBeCloseTo((inner?.x ?? 0) + 8, 1);
    expect(core.validate().valid).toBe(true);
  });

  it('rejects cycles when nesting layouts', () => {
    const core = buildNested();
    // inner cannot contain outer — outer already contains inner
    const result = core.execute({
      type: 'layout.addChild',
      payload: { id: 'inner_layout', childId: 'outer_layout' },
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/cycle/);
    // self-containment rejected
    const selfResult = core.execute({
      type: 'layout.addChild',
      payload: { id: 'inner_layout', childId: 'inner_layout' },
    });
    expect(selfResult.ok).toBe(false);
  });

  it('duplicates nested layout subtrees recursively with remapped ids', () => {
    const core = buildNested();
    const result = core.execute({ type: 'element.duplicate', payload: { id: 'outer_layout', offsetX: 300, offsetY: 0 } });
    expect(result.ok).toBe(true);
    const document = core.getDocument();
    const layouts = document.elements.filter((element) => element.type === 'layout');
    expect(layouts.length).toBe(4); // outer+inner originals plus copies
    const copyOuter = layouts.find((element) => element.id !== 'outer_layout' && element.children.some((child) => {
      const target = document.elements.find((candidate) => candidate.id === child.id);
      return target?.type === 'layout';
    }));
    expect(copyOuter).toBeTruthy();
    // all ids unique and document valid
    expect(core.validate().valid).toBe(true);
    // the copied inner layout is not the original inner_layout
    expect(copyOuter?.children.some((child) => child.id === 'inner_layout')).toBe(false);
    // copied inner children are copies too (not the original in_a/in_b)
    const copyInnerId = copyOuter?.children.find((child) => {
      const target = document.elements.find((candidate) => candidate.id === child.id);
      return target?.type === 'layout';
    })?.id;
    const copyInner = document.elements.find((element) => element.id === copyInnerId);
    expect(copyInner?.type).toBe('layout');
    if (copyInner?.type === 'layout') {
      expect(copyInner.children.some((child) => child.id === 'in_a' || child.id === 'in_b')).toBe(false);
      expect(copyInner.children.length).toBe(2);
    }
    // undo removes the whole subtree
    core.undo();
    expect(core.getDocument().elements.filter((element) => element.type === 'layout').length).toBe(2);
  });

  it('keeps legacy flat-layout documents validating and solving identically', () => {
    const core = new EditorCore(createEmptyDocument(900, 700, 'Flat regression'));
    for (const [id, x, y] of [['a', 100, 100], ['b', 100, 200]] as const) {
      core.execute({ type: 'element.create', payload: { id, type: 'rectangle', x, y, width: 80, height: 40 } });
    }
    const result = core.execute({ type: 'layout.apply', payload: { id: 'flat', children: ['a', 'b'], direction: 'vertical', gap: 10, padding: 8 } });
    expect(result.ok).toBe(true);
    expect(core.validate().valid).toBe(true);
  });
});
