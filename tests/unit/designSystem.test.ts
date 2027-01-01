import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument, validateDocument, type ComponentDefinition, type DesignElement, type LayoutElement, type TextElement } from '../../src/editor/models/document';

function seedCore(): EditorCore {
  const core = new EditorCore(createEmptyDocument(900, 700, 'Design system test'));
  for (const command of [
    { type: 'element.create', payload: { id: 'card_bg', type: 'rectangle', x: 80, y: 80, width: 260, height: 180, fill: '#FFFFFF', stroke: '#111827', strokeWidth: 2, radius: 16 } },
    { type: 'element.create', payload: { id: 'headline', type: 'text', x: 104, y: 112, width: 210, height: 52, content: 'Khuyến mãi', fontSize: 32, fontWeight: 700, color: '#111827' } },
    { type: 'element.create', payload: { id: 'cta', type: 'rectangle', x: 104, y: 190, width: 120, height: 44, fill: '#6366F1', radius: 22 } },
  ]) {
    const result = core.execute(command);
    expect(result.ok, result.error).toBe(true);
  }
  return core;
}

function element(core: EditorCore, id: string): DesignElement {
  const found = core.getDocument().elements.find((item) => item.id === id);
  expect(found, id).toBeTruthy();
  return found!;
}

function text(element: DesignElement): TextElement {
  expect(element.type).toBe('text');
  return element as TextElement;
}

function component(core: EditorCore, id = 'component_card'): ComponentDefinition {
  const found = core.getDocument().components.find((item) => item.id === id);
  expect(found, id).toBeTruthy();
  return found!;
}

function instanceElements(core: EditorCore, instanceId: string): DesignElement[] {
  return core.getDocument().elements.filter((item) => item.componentInstanceId === instanceId);
}

describe('design tokens and component instances', () => {
  it('opens legacy documents without token or component collections', () => {
    const legacy = JSON.parse(serializeDocument(createEmptyDocument(300, 200, 'Legacy')));
    delete legacy.tokens;
    delete legacy.components;
    const parsed = parseDocument(JSON.stringify(legacy));
    expect(parsed.tokens).toEqual([]);
    expect(parsed.components).toEqual([]);
  });

  it('applies color and typography tokens, propagates token edits and preserves direct overrides', () => {
    const core = seedCore();
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.primary', type: 'color', name: 'Primary', value: '#4F46E5' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.upsert', payload: { id: 'type.heading', type: 'textStyle', name: 'Heading', value: { fontFamily: 'Inter', fontSize: 36, fontWeight: 800, lineHeight: 1.1, letterSpacing: -0.5 } } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: 'cta', tokenId: 'color.primary', target: 'fill' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: 'headline', tokenId: 'type.heading', target: 'textStyle' } }).ok).toBe(true);
    expect(element(core, 'cta')).toMatchObject({ fill: '#4F46E5', fillTokenId: 'color.primary' });
    expect(text(element(core, 'headline'))).toMatchObject({ fontSize: 36, fontWeight: 800, lineHeight: 1.1, letterSpacing: -0.5, textStyleTokenId: 'type.heading' });

    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.primary', type: 'color', value: '#DC2626' } }).ok).toBe(true);
    expect(element(core, 'cta').type === 'rectangle' && element(core, 'cta').fill).toBe('#DC2626');
    expect(core.execute({ type: 'element.update', payload: { id: 'cta', fill: '#059669' } }).ok).toBe(true);
    expect(element(core, 'cta')).toMatchObject({ fill: '#059669' });
    expect(element(core, 'cta').fillTokenId).toBeUndefined();
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.primary', type: 'color', value: '#7C3AED' } }).ok).toBe(true);
    expect(element(core, 'cta')).toMatchObject({ fill: '#059669' });

    expect(core.execute({ type: 'token.upsert', payload: { id: 'type.heading', type: 'textStyle', value: { fontSize: 40, fontWeight: 900 } } }).ok).toBe(true);
    expect(text(element(core, 'headline'))).toMatchObject({ fontSize: 40, fontWeight: 900 });

    const roundtrip = parseDocument(serializeDocument(core.getDocument()));
    expect(roundtrip.tokens).toHaveLength(2);
    expect(roundtrip.components).toEqual([]);
    expect(roundtrip.elements.find((item) => item.id === 'headline')).toMatchObject({ textStyleTokenId: 'type.heading' });
  });

  it('creates linked instances, propagates master edits and preserves per-instance overrides', () => {
    const core = seedCore();
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.brand', type: 'color', value: '#2563EB' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: 'cta', tokenId: 'color.brand', target: 'fill' } }).ok).toBe(true);
    const created = core.execute<{ instanceId: string }>({ type: 'component.create', payload: { id: 'component_card', name: 'Promo card', elementIds: ['card_bg', 'headline', 'cta'] } });
    expect(created.ok, created.error).toBe(true);
    const firstInstanceId = created.data!.instanceId;
    expect(instanceElements(core, firstInstanceId)).toHaveLength(3);
    expect(element(core, 'headline')).toMatchObject({ componentId: 'component_card', componentNodeId: 'headline', componentInstanceId: firstInstanceId });

    const second = core.execute<{ instanceId: string; elements: DesignElement[] }>({ type: 'component.instantiate', payload: { componentId: 'component_card', x: 430, y: 80 } });
    expect(second.ok, second.error).toBe(true);
    expect(second.data!.elements).toHaveLength(3);
    expect(second.data!.instanceId).not.toBe(firstInstanceId);
    const secondHeadline = second.data!.elements.find((item) => item.componentNodeId === 'headline')!;
    const secondCta = second.data!.elements.find((item) => item.componentNodeId === 'cta')!;
    expect(secondHeadline.x - element(core, 'headline').x).toBe(350);
    expect(secondCta.componentInstanceId).toBe(second.data!.instanceId);

    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'headline', patch: { content: 'Siêu khuyến mãi', fontSize: 40, color: '#7C3AED' } } }).ok).toBe(true);
    for (const item of [element(core, 'headline'), element(core, secondHeadline.id)]) {
      expect(text(item)).toMatchObject({ content: 'Siêu khuyến mãi', fontSize: 40, color: '#7C3AED' });
    }

    expect(core.execute({ type: 'element.update', payload: { id: secondHeadline.id, content: 'Riêng instance hai', color: '#111111', width: 230 } }).ok).toBe(true);
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'headline', patch: { content: 'Master mới', fontSize: 44, color: '#F97316', width: 240 } } }).ok).toBe(true);
    expect(text(element(core, 'headline'))).toMatchObject({ content: 'Master mới', fontSize: 44, color: '#F97316', width: 240 });
    expect(text(element(core, secondHeadline.id))).toMatchObject({ content: 'Riêng instance hai', fontSize: 44, color: '#111111', width: 230 });

    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.brand', type: 'color', value: '#16A34A' } }).ok).toBe(true);
    expect(element(core, 'cta')).toMatchObject({ fill: '#16A34A' });
    expect(element(core, secondCta.id)).toMatchObject({ fill: '#16A34A' });

    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(element(core, 'cta')).toMatchObject({ fill: '#2563EB' });
    expect(element(core, secondCta.id)).toMatchObject({ fill: '#2563EB' });
    expect(core.execute({ type: 'history.redo' }).ok).toBe(true);
    expect(element(core, secondCta.id)).toMatchObject({ fill: '#16A34A' });

    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.accent', type: 'color', value: '#F59E0B' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: secondCta.id, tokenId: 'color.accent', target: 'fill' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.brand', type: 'color', value: '#0F766E' } }).ok).toBe(true);
    expect(element(core, 'cta')).toMatchObject({ fill: '#0F766E' });
    expect(element(core, secondCta.id)).toMatchObject({ fill: '#F59E0B' });
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.accent', type: 'color', value: '#111827' } }).ok).toBe(true);
    expect(element(core, secondCta.id)).toMatchObject({ fill: '#111827' });
  });

  it('resets overridden fields back to master values selectively or fully with undo', () => {
    const core = seedCore();
    expect(core.execute({ type: 'component.create', payload: { id: 'component_card', name: 'Promo card', elementIds: ['headline'] } }).ok).toBe(true);
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'headline', patch: { content: 'Master copy', fontSize: 40, color: '#7C3AED' } } }).ok).toBe(true);

    // Override three fields on the instance.
    expect(core.execute({ type: 'element.update', payload: { id: 'headline', content: 'Instance copy', fontSize: 22, color: '#111111' } }).ok).toBe(true);
    const overridden = element(core, 'headline');
    expect(overridden.componentOverrides).toEqual(expect.arrayContaining(['content', 'fontSize', 'color']));

    // Selective reset of one field: color returns to master, others stay overridden.
    const selective = core.execute<{ resetFields: string[]; remainingOverrides: string[] }>({ type: 'component.resetOverrides', payload: { elementId: 'headline', fields: ['color'] } });
    expect(selective.ok, selective.error).toBe(true);
    expect(selective.data!.resetFields).toEqual(expect.arrayContaining(['color', 'colorTokenId']));
    expect(text(element(core, 'headline'))).toMatchObject({ content: 'Instance copy', fontSize: 22, color: '#7C3AED' });
    expect(element(core, 'headline').componentOverrides).toEqual(expect.arrayContaining(['content', 'fontSize']));
    expect(element(core, 'headline').componentOverrides).not.toContain('color');

    // Reset-all restores remaining fields and clears override metadata.
    const all = core.execute<{ resetFields: string[] }>({ type: 'component.resetOverrides', payload: { elementId: 'headline' } });
    expect(all.ok, all.error).toBe(true);
    expect(text(element(core, 'headline'))).toMatchObject({ content: 'Master copy', fontSize: 40, color: '#7C3AED' });
    expect(element(core, 'headline').componentOverrides).toBeUndefined();

    // One undo restores the pre-reset state exactly.
    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(text(element(core, 'headline'))).toMatchObject({ content: 'Instance copy', fontSize: 22, color: '#7C3AED' });

    // Master edits propagate again into reset fields.
    expect(core.execute({ type: 'history.redo' }).ok).toBe(true);
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'headline', patch: { fontSize: 48 } } }).ok).toBe(true);
    expect(text(element(core, 'headline')).fontSize).toBe(48);

    // Errors: unlinked element and no matching fields.
    expect(core.execute({ type: 'component.resetOverrides', payload: { elementId: 'cta' } }).ok).toBe(false);
    const noMatch = core.execute({ type: 'component.resetOverrides', payload: { elementId: 'headline', fields: ['strokeWidth'] } });
    expect(noMatch.ok).toBe(false);
    expect(noMatch.error).toMatch(/no matching overridden fields/);
  });

  it('propagates master-internal rearrangement to instances without moving their placement', () => {
    const core = seedCore();
    expect(core.execute({ type: 'component.create', payload: { id: 'component_card', name: 'Promo card', elementIds: ['card_bg', 'headline', 'cta'] } }).ok).toBe(true);
    const second = core.execute<{ instanceId: string; elements: DesignElement[] }>({ type: 'component.instantiate', payload: { componentId: 'component_card', x: 430, y: 80 } });
    expect(second.ok, second.error).toBe(true);
    const secondHeadline = second.data!.elements.find((item) => item.componentNodeId === 'headline')!;
    const secondCta = second.data!.elements.find((item) => item.componentNodeId === 'cta')!;
    const beforeHeadlineX = element(core, secondHeadline.id).x;
    const beforeCtaX = element(core, secondCta.id).x;

    // Rearranging the master internally (cta moves right relative to other nodes)
    // propagates the same internal offset into every instance without shifting the
    // instance placement of untouched nodes.
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'cta', patch: { x: 150 } } }).ok).toBe(true);
    const masterCta = core.getDocument().components[0].elements.find((node) => node.id === 'cta')!;
    const component = core.getDocument().components[0];
    const relCtaX = masterCta.x - component.x;
    expect(element(core, secondCta.id).x).toBeCloseTo((element(core, secondCta.id).componentOriginX ?? 0) + relCtaX, 5);
    // headline did not move in the master, so instance headline placement is unchanged.
    expect(element(core, secondHeadline.id).x).toBe(beforeHeadlineX);
    // first instance (at master position) cta follows the master exactly.
    expect(element(core, 'cta').x).toBeCloseTo(masterCta.x, 5);

    // Direct movement of an instance element is an arrangement override:
    // further master rearrangement no longer moves that element.
    expect(core.execute({ type: 'element.update', payload: { id: secondCta.id, x: beforeCtaX + 5 } }).ok).toBe(true);
    expect(element(core, secondCta.id).componentOverrides).toContain('x');
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'cta', patch: { x: 190 } } }).ok).toBe(true);
    expect(element(core, secondCta.id).x).toBe(beforeCtaX + 5);
    // but the first instance (not overridden) still follows.
    expect(element(core, 'cta').x).toBeCloseTo(190, 5);

    // Resetting the arrangement override snaps back to propagated layout.
    expect(core.execute({ type: 'component.resetOverrides', payload: { elementId: secondCta.id, fields: ['x', 'y'] } }).ok).toBe(true);
    const masterCtaAfter = core.getDocument().components[0].elements.find((node) => node.id === 'cta')!;
    const componentAfter = core.getDocument().components[0];
    expect(element(core, secondCta.id).x).toBeCloseTo((element(core, secondCta.id).componentOriginX ?? 0) + (masterCtaAfter.x - componentAfter.x), 5);

    // Duplicating an instance element keeps the pasted copy at its pasted position
    // after propagation because anchors shift with the copy offset.
    const dup = core.execute<{ id: string }>({ type: 'element.duplicate', payload: { id: secondCta.id, newId: 'cta_dup', offsetX: 24, offsetY: 24 } });
    expect(dup.ok, dup.error).toBe(true);
    const dupElement = element(core, 'cta_dup');
    const sourceX = element(core, secondCta.id).x;
    expect(dupElement.x).toBeCloseTo(sourceX + 24, 5);

    expect(() => parseDocument(serializeDocument(core.getDocument()))).not.toThrow();
  });

  it('unlinks a master token reference when the master concrete paint is edited', () => {
    const core = seedCore();
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.brand', type: 'color', value: '#2563EB' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: 'cta', tokenId: 'color.brand', target: 'fill' } }).ok).toBe(true);
    expect(core.execute({ type: 'component.create', payload: { id: 'component_card', elementIds: ['cta'] } }).ok).toBe(true);
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'cta', patch: { fill: '#123456' } } }).ok).toBe(true);
    const masterCta = component(core).elements.find((item) => item.id === 'cta')!;
    expect(masterCta).toMatchObject({ fill: '#123456' });
    expect(masterCta.fillTokenId).toBeUndefined();
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.brand', type: 'color', value: '#16A34A' } }).ok).toBe(true);
    expect(component(core).elements.find((item) => item.id === 'cta')).toMatchObject({ fill: '#123456' });
    expect(element(core, 'cta')).toMatchObject({ fill: '#123456' });
  });

  it('refreshes component bounds and validates hidden master image/page metadata', () => {
    const core = seedCore();
    expect(core.execute({ type: 'component.create', payload: { id: 'component_card', elementIds: ['card_bg', 'cta'] } }).ok).toBe(true);
    expect(component(core)).toMatchObject({ x: 80, y: 80, width: 260, height: 180 });
    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'cta', patch: { x: 300, width: 200 } } }).ok).toBe(true);
    expect(component(core)).toMatchObject({ x: 80, y: 80, width: 420, height: 180 });

    const invalidPage = structuredClone(core.getDocument());
    invalidPage.components[0].elements[0].pageId = 'page_1';
    expect(() => validateDocument(invalidPage)).toThrow(/cannot belong to a page/);
    const missingAsset = structuredClone(core.getDocument());
    missingAsset.components[0].elements[0] = { ...missingAsset.components[0].elements[0], type: 'image', assetId: 'missing_asset' } as never;
    expect(() => validateDocument(missingAsset)).toThrow(/references missing asset/);
  });

  it('detaches a whole instance atomically and keeps current editable values', () => {
    const core = seedCore();
    expect(core.execute({ type: 'component.create', payload: { id: 'component_card', elementIds: ['card_bg', 'headline'] } }).ok).toBe(true);
    const second = core.execute<{ instanceId: string; elements: DesignElement[] }>({ type: 'component.instantiate', payload: { componentId: 'component_card', x: 430, y: 80 } });
    const secondHeadline = second.data!.elements.find((item) => item.componentNodeId === 'headline')!;
    expect(core.execute({ type: 'component.detach', payload: { elementId: secondHeadline.id } }).ok).toBe(true);
    expect(instanceElements(core, second.data!.instanceId)).toHaveLength(0);
    expect(element(core, secondHeadline.id).componentId).toBeUndefined();

    expect(core.execute({ type: 'component.updateNode', payload: { componentId: 'component_card', nodeId: 'headline', patch: { content: 'Chỉ master' } } }).ok).toBe(true);
    expect(text(element(core, 'headline')).content).toBe('Chỉ master');
    expect(text(element(core, secondHeadline.id)).content).toBe('Khuyến mãi');
    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(element(core, secondHeadline.id).componentId).toBeUndefined();
    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(element(core, secondHeadline.id)).toMatchObject({ componentId: 'component_card', componentInstanceId: second.data!.instanceId });
  });

  it('copies auto-layout component structure with remapped child references and independent instance ids', () => {
    const core = seedCore();
    expect(core.execute({ type: 'layout.apply', payload: { id: 'card_layout', childIds: ['headline', 'cta'], padding: 16, gap: 10 } }).ok).toBe(true);
    const created = core.execute({ type: 'component.create', payload: { id: 'component_card', elementIds: ['card_layout', 'headline', 'cta'] } });
    expect(created.ok, created.error).toBe(true);
    const second = core.execute<{ elements: DesignElement[]; instanceId: string }>({ type: 'component.instantiate', payload: { componentId: 'component_card', x: 420, y: 120 } });
    expect(second.ok, second.error).toBe(true);
    const copiedLayout = second.data!.elements.find((item) => item.type === 'layout') as LayoutElement;
    expect(copiedLayout.children).toHaveLength(2);
    for (const child of copiedLayout.children) {
      expect(second.data!.elements.some((item) => item.id === child.id)).toBe(true);
    }
    expect(copiedLayout.componentInstanceId).toBe(second.data!.instanceId);

    expect(core.execute({ type: 'page.duplicate', payload: { id: 'page_1', newId: 'page_copy' } }).ok).toBe(true);
    const copiedInstances = new Set(core.getDocument().elements.filter((item) => item.pageId === 'page_copy' && item.componentInstanceId).map((item) => item.componentInstanceId));
    const sourceInstances = new Set(core.getDocument().elements.filter((item) => item.pageId === 'page_1' && item.componentInstanceId).map((item) => item.componentInstanceId));
    for (const instanceId of copiedInstances) expect(sourceInstances.has(instanceId)).toBe(false);
  });

  it('deletes tokens by detaching references while keeping concrete values and validates dangling references', () => {
    const core = seedCore();
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.primary', type: 'color', value: '#2563EB' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: 'cta', tokenId: 'color.primary', target: 'fill' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.delete', payload: { id: 'color.primary' } }).ok).toBe(true);
    expect(core.getDocument().tokens).toHaveLength(0);
    expect(element(core, 'cta')).toMatchObject({ fill: '#2563EB' });
    expect(element(core, 'cta').fillTokenId).toBeUndefined();

    const invalid = structuredClone(core.getDocument());
    const cta = invalid.elements.find((item) => item.id === 'cta')!;
    cta.fillTokenId = 'missing.token';
    expect(() => validateDocument(invalid)).toThrow(/missing fill token/);
    const invalidComponent = structuredClone(core.getDocument());
    invalidComponent.elements.find((item) => item.id === 'cta')!.componentId = 'missing_component';
    invalidComponent.elements.find((item) => item.id === 'cta')!.componentNodeId = 'missing_node';
    invalidComponent.elements.find((item) => item.id === 'cta')!.componentInstanceId = 'missing_instance';
    expect(() => validateDocument(invalidComponent)).toThrow(/missing component/);
  });

  it('is atomic for invalid component creation and token target mismatches', () => {
    const core = seedCore();
    const before = serializeDocument(core.getDocument());
    expect(core.execute({ type: 'component.create', payload: { id: 'bad_component', elementIds: ['missing'] } }).ok).toBe(false);
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.primary', type: 'color', value: '#2563EB' } }).ok).toBe(true);
    const afterToken = serializeDocument(core.getDocument());
    expect(core.execute({ type: 'token.apply', payload: { id: 'headline', tokenId: 'color.primary', target: 'textStyle' } }).ok).toBe(false);
    expect(serializeDocument(core.getDocument())).toBe(afterToken);
    expect(serializeDocument(core.getDocument())).not.toBe(before);
  });
});

describe('component lifecycle management (#53)', () => {
  function lifecycleCore() {
    const core = new EditorCore(createEmptyDocument(800, 600, 'Lifecycle'));
    const created = core.execute({ type: 'element.create', payload: { id: 'lc_shape', type: 'rectangle', x: 100, y: 100, width: 120, height: 80, fill: '#6366F1' } });
    expect(created.ok).toBe(true);
    const component = core.execute({ type: 'component.create', payload: { elementIds: ['lc_shape'], id: 'lc_component', name: 'Original name' } });
    expect(component.ok).toBe(true);
    return core;
  }

  it('renames a component definition with undo and rejects empty names', () => {
    const core = lifecycleCore();
    const result = core.execute({ type: 'component.update', payload: { componentId: 'lc_component', name: 'Renamed card' } });
    expect(result.ok).toBe(true);
    expect(core.getDocument().components[0]?.name).toBe('Renamed card');
    core.undo();
    expect(core.getDocument().components[0]?.name).toBe('Original name');
    core.redo();
    expect(core.getDocument().components[0]?.name).toBe('Renamed card');
    const empty = core.execute({ type: 'component.update', payload: { componentId: 'lc_component', name: '   ' } });
    expect(empty.ok).toBe(false);
  });

  it('deletes a component definition after detaching all instances atomically', () => {
    const core = lifecycleCore();
    const inst = core.execute({ type: 'component.instantiate', payload: { componentId: 'lc_component', x: 400, y: 100 } });
    expect(inst.ok).toBe(true);
    expect(core.getDocument().elements.filter((element) => element.componentId === 'lc_component').length).toBe(2);
    const before = serializeDocument(core.getDocument());
    const result = core.execute({ type: 'component.delete', payload: { componentId: 'lc_component' } });
    expect(result.ok).toBe(true);
    const document = core.getDocument();
    expect(document.components.length).toBe(0);
    // both instance elements survive as plain editable elements
    expect(document.elements.length).toBe(2);
    for (const element of document.elements) {
      expect(element.componentId).toBeUndefined();
      expect(element.componentNodeId).toBeUndefined();
      expect(element.componentInstanceId).toBeUndefined();
    }
    expect(core.validate().valid).toBe(true);
    // undo restores the definition and linkage exactly
    core.undo();
    const stripVolatile = (serialized: string) => {
      const parsed = JSON.parse(serialized) as Record<string, unknown>;
      delete parsed.revision;
      delete parsed.updatedAt;
      return parsed;
    };
    expect(stripVolatile(serializeDocument(core.getDocument()))).toEqual(stripVolatile(before));
    // missing component rejected
    const missing = core.execute({ type: 'component.delete', payload: { componentId: 'nope' } });
    expect(missing.ok).toBe(false);
  });

  it('propagation stops affecting elements after their component is deleted', () => {
    const core = lifecycleCore();
    core.execute({ type: 'component.instantiate', payload: { componentId: 'lc_component', x: 400, y: 100 } });
    core.execute({ type: 'component.delete', payload: { componentId: 'lc_component' } });
    // elements keep last values and remain editable
    const shape = core.getDocument().elements.find((element) => element.id === 'lc_shape');
    expect(shape?.fill).toBe('#6366F1');
    const edit = core.execute({ type: 'element.update', payload: { id: 'lc_shape', fill: '#FF0000' } });
    expect(edit.ok).toBe(true);
    expect(core.validate().valid).toBe(true);
  });
});

describe('nested component instances (#53)', () => {
  function nestedCore() {
    const core = new EditorCore(createEmptyDocument(900, 700, 'Nested components'));
    // inner component B: a badge rectangle
    expect(core.execute({ type: 'element.create', payload: { id: 'badge_rect', type: 'rectangle', x: 100, y: 100, width: 60, height: 30, fill: '#6366F1' } }).ok).toBe(true);
    expect(core.execute({ type: 'component.create', payload: { elementIds: ['badge_rect'], id: 'inner_badge', name: 'Badge' } }).ok).toBe(true);
    return core;
  }

  it('creates a component whose definition nests an instance of another component', () => {
    const core = nestedCore();
    // place a fresh instance of the badge, then combine it with a title into a card component
    const inst = core.execute({ type: 'component.instantiate', payload: { componentId: 'inner_badge', x: 300, y: 300 } });
    expect(inst.ok).toBe(true);
    const instElements = (inst.data as { elements: Array<{ id: string }> }).elements;
    expect(core.execute({ type: 'element.create', payload: { id: 'card_title', type: 'text', content: 'Card', x: 300, y: 250, width: 120, height: 40, fontSize: 24 } }).ok).toBe(true);
    const created = core.execute({
      type: 'component.create',
      payload: { elementIds: ['card_title', ...instElements.map((element) => element.id)], id: 'outer_card', name: 'Card' },
    });
    expect(created.ok).toBe(true);
    const definition = core.getDocument().components.find((component) => component.id === 'outer_card');
    expect(definition).toBeTruthy();
    const nestedNode = definition?.elements.find((node) => node.componentId === 'inner_badge');
    expect(nestedNode).toBeTruthy();
    expect(core.validate().valid).toBe(true);
    // the first instance of the card is flattened — elements link to outer_card, not inner_badge
    for (const element of core.getDocument().elements.filter((item) => item.componentId)) {
      if (element.id === 'badge_rect') continue; // original inner instance element keeps its own linkage
    }
    const cardInstanceElements = core.getDocument().elements.filter((element) => element.componentInstanceId === (created.data as { instanceId: string }).instanceId);
    expect(cardInstanceElements.length).toBe(2);
    for (const element of cardInstanceElements) expect(element.componentId).toBe('outer_card');
  });

  it('cascades inner master updates through the outer definition into outer instances', () => {
    const core = nestedCore();
    const inst = core.execute({ type: 'component.instantiate', payload: { componentId: 'inner_badge', x: 300, y: 300 } });
    const instElements = (inst.data as { elements: Array<{ id: string }> }).elements;
    expect(core.execute({ type: 'element.create', payload: { id: 'card_title', type: 'text', content: 'Card', x: 300, y: 250, width: 120, height: 40, fontSize: 24 } }).ok).toBe(true);
    expect(core.execute({ type: 'component.create', payload: { elementIds: ['card_title', ...instElements.map((element) => element.id)], id: 'outer_card', name: 'Card' } }).ok).toBe(true);
    // instantiate the card elsewhere
    const cardInst = core.execute({ type: 'component.instantiate', payload: { componentId: 'outer_card', x: 550, y: 400 } });
    expect(cardInst.ok).toBe(true);
    // update inner badge master fill
    const update = core.execute({ type: 'component.updateNode', payload: { componentId: 'inner_badge', nodeId: 'badge_rect', patch: { fill: '#FF0000' } } });
    expect(update.ok).toBe(true);
    const document = core.getDocument();
    // nested node inside outer_card definition updated
    const outerDef = document.components.find((component) => component.id === 'outer_card');
    const nestedNode = outerDef?.elements.find((node) => node.componentId === 'inner_badge');
    expect(nestedNode?.fill).toBe('#FF0000');
    // first card instance element (flattened) updated
    const firstCardBadge = document.elements.find((element) => element.componentId === 'outer_card' && element.type === 'rectangle');
    expect(firstCardBadge?.fill).toBe('#FF0000');
    // second card instance element updated too
    const secondInstanceBadges = document.elements.filter((element) => element.componentId === 'outer_card' && element.type === 'rectangle' && element.fill === '#FF0000');
    expect(secondInstanceBadges.length).toBe(2);
    expect(core.validate().valid).toBe(true);
  });

  it('preserves nested-node overrides inside the outer definition when the inner master updates', () => {
    const core = nestedCore();
    const inst = core.execute({ type: 'component.instantiate', payload: { componentId: 'inner_badge', x: 300, y: 300 } });
    const instElements = (inst.data as { elements: Array<{ id: string }> }).elements;
    expect(core.execute({ type: 'element.create', payload: { id: 'card_title', type: 'text', content: 'Card', x: 300, y: 250, width: 120, height: 40, fontSize: 24 } }).ok).toBe(true);
    expect(core.execute({ type: 'component.create', payload: { elementIds: ['card_title', ...instElements.map((element) => element.id)], id: 'outer_card', name: 'Card' } }).ok).toBe(true);
    // customize the nested node inside the outer master — strokeWidth override against inner master
    const outerDef = core.getDocument().components.find((component) => component.id === 'outer_card');
    const nestedNode = outerDef?.elements.find((node) => node.componentId === 'inner_badge');
    expect(nestedNode).toBeTruthy();
    const customize = core.execute({ type: 'component.updateNode', payload: { componentId: 'outer_card', nodeId: nestedNode?.id, patch: { strokeWidth: 9 } } });
    expect(customize.ok).toBe(true);
    const afterCustom = core.getDocument().components.find((component) => component.id === 'outer_card')?.elements.find((node) => node.id === nestedNode?.id);
    expect(afterCustom?.strokeWidth).toBe(9);
    expect(afterCustom?.componentOverrides).toContain('strokeWidth');
    // inner master strokeWidth update does NOT clobber the override, but fill still cascades
    core.execute({ type: 'component.updateNode', payload: { componentId: 'inner_badge', nodeId: 'badge_rect', patch: { strokeWidth: 2, fill: '#00FF00' } } });
    const finalNode = core.getDocument().components.find((component) => component.id === 'outer_card')?.elements.find((node) => node.id === nestedNode?.id);
    expect(finalNode?.strokeWidth).toBe(9);
    expect(finalNode?.fill).toBe('#00FF00');
  });

  it('flattens nested nodes when the inner component is deleted', () => {
    const core = nestedCore();
    const inst = core.execute({ type: 'component.instantiate', payload: { componentId: 'inner_badge', x: 300, y: 300 } });
    const instElements = (inst.data as { elements: Array<{ id: string }> }).elements;
    expect(core.execute({ type: 'element.create', payload: { id: 'card_title', type: 'text', content: 'Card', x: 300, y: 250, width: 120, height: 40, fontSize: 24 } }).ok).toBe(true);
    expect(core.execute({ type: 'component.create', payload: { elementIds: ['card_title', ...instElements.map((element) => element.id)], id: 'outer_card', name: 'Card' } }).ok).toBe(true);
    const result = core.execute({ type: 'component.delete', payload: { componentId: 'inner_badge' } });
    expect(result.ok).toBe(true);
    expect((result.data as { flattenedNestedNodes: number }).flattenedNestedNodes).toBe(1);
    const outerDef = core.getDocument().components.find((component) => component.id === 'outer_card');
    const flattened = outerDef?.elements.find((node) => node.type === 'rectangle');
    expect(flattened?.componentId).toBeUndefined();
    expect(flattened?.fill).toBe('#6366F1'); // content survives
    expect(core.validate().valid).toBe(true);
  });

  it('rejects hand-edited cyclic nested containment in validateDocument', () => {
    const core = nestedCore();
    const document = structuredClone(core.getDocument());
    // hand-craft a cycle: inner_badge definition contains an instance of itself
    const badge = document.components.find((component) => component.id === 'inner_badge');
    badge?.elements.push({
      ...structuredClone(badge.elements[0]),
      id: 'evil_node',
      componentId: 'inner_badge',
      componentNodeId: 'badge_rect',
      componentInstanceId: 'evil_instance',
    } as never);
    expect(() => validateDocument(document)).toThrow(/own component|Cyclic/);
  });
});
