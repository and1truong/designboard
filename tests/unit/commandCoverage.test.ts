import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { COMMAND_REGISTRY } from '../../src/editor/core/commandRegistry';
import { createEmptyDocument, serializeDocument, parseDocument } from '../../src/editor/models/document';

export const CORE_COMMAND_TYPES = COMMAND_REGISTRY.map((definition) => definition.type);

const pixelDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function expectAllOk(core: EditorCore, commands: Array<{ type: string; payload?: Record<string, unknown> }>): string[] {
  const executed: string[] = [];
  for (const command of commands) {
    const result = core.execute(command);
    expect(result, `${command.type}: ${result.error ?? ''}`).toMatchObject({ ok: true });
    executed.push(command.type);
  }
  return executed;
}

describe('EditorCore command coverage audit', () => {
  it('executes every command type exposed by the core switch', () => {
    const core = new EditorCore(createEmptyDocument(1000, 800, 'Coverage seed'));
    const opened = createEmptyDocument(640, 480, 'Opened coverage document');
    const commands: Array<{ type: string; payload?: Record<string, unknown> }> = [
      { type: 'preset.list' },
      { type: 'preset.createDocument', payload: { presetId: 'instagram-square', template: 'blank', name: 'Preset coverage' } },
      { type: 'document.create', payload: { width: 1000, height: 800, name: 'Coverage' } },
      { type: 'document.rename', payload: { name: 'Coverage renamed' } },
      { type: 'document.resize', payload: { width: 1080, height: 900 } },
      { type: 'document.background', payload: { color: '#F8FAFC' } },
      { type: 'page.add', payload: { id: 'page_2', name: 'Second' } },
      { type: 'page.select', payload: { id: 'page_1' } },
      { type: 'page.rename', payload: { id: 'page_1', name: 'First renamed' } },
      { type: 'page.update', payload: { id: 'page_2', width: 700, height: 500, background: '#111827' } },
      { type: 'page.reorder', payload: { id: 'page_2', index: 0 } },
      { type: 'asset.import', payload: { asset: { id: 'asset_coverage', name: 'pixel.png', mimeType: 'image/png', dataUrl: pixelDataUrl, width: 100, height: 80 } } },
      { type: 'element.create', payload: { id: 'headline', type: 'text', content: '{{headline}}', x: 80, y: 80, width: 500, height: 80, color: '#111827', fontSize: 42, role: 'headline' } },
      { type: 'element.create', payload: { id: 'shape_a', type: 'rectangle', x: 80, y: 220, width: 120, height: 90, fill: '#111111', gradient: { type: 'linear', angle: 20, stops: [{ offset: 0, color: '#111111' }, { offset: 1, color: '#6366F1' }] }, strokeOpacity: 0.7, role: 'decoration' } },
      { type: 'element.create', payload: { id: 'shape_b', type: 'ellipse', x: 280, y: 220, width: 120, height: 90, fill: '#222222', role: 'decoration' } },
      { type: 'element.create', payload: { id: 'shape_c', type: 'line', x: 680, y: 240, width: 140, height: 4, stroke: '#333333', strokeWidth: 4, role: 'decoration' } },
      { type: 'element.create', payload: { id: 'image', type: 'image', assetId: 'asset_coverage', x: 80, y: 380, width: 100, height: 80, cropX: 5, cropY: 5, cropWidth: 80, cropHeight: 60, panX: 12, panY: -6, mask: { type: 'ellipse' }, adjustments: { brightness: 0.2, contrast: -0.1 }, role: 'image' } },
      { type: 'element.create', payload: { id: 'vector_1', type: 'vector', x: 480, y: 380, width: 160, height: 100, closed: true, points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.4 }, { x: 0.4, y: 0.9 }], role: 'decoration' } },
      { type: 'element.create', payload: { id: 'auto_title', type: 'text', content: 'Auto title', x: 520, y: 520, width: 180, height: 40, fontSize: 24 } },
      { type: 'element.create', payload: { id: 'auto_cta', type: 'rectangle', x: 520, y: 580, width: 120, height: 48, fill: '#4F46E5' } },
      { type: 'element.update', payload: { id: 'headline', x: 90 } },
      { type: 'text.format', payload: { id: 'headline', start: 0, end: 2, style: { fontWeight: 700, color: '#4F46E5' } } },
      { type: 'vector.addNode', payload: { id: 'vector_1', index: 1, x: 0.5, y: 0.5, outX: 0.1, outY: -0.1 } },
      { type: 'vector.moveNode', payload: { id: 'vector_1', index: 0, x: 0.2, y: 0.2 } },
      { type: 'vector.setNodeHandles', payload: { id: 'vector_1', index: 1, in: { x: -0.2, y: 0.1 }, out: { x: 0.2, y: -0.1 } } },
      { type: 'vector.setClosed', payload: { id: 'vector_1', closed: false } },
      { type: 'vector.setClosed', payload: { id: 'vector_1', closed: true } },
      { type: 'vector.deleteNode', payload: { id: 'vector_1', index: 1 } },
      { type: 'element.style', payload: { id: 'shape_a', fill: '#123456' } },
      { type: 'style.set', payload: { id: 'shape_a', opacity: 0.9 } },
      { type: 'transform.move', payload: { id: 'shape_a', x: 100, y: 230 } },
      { type: 'transform.resize', payload: { id: 'shape_a', width: 130, height: 95 } },
      { type: 'transform.rotate', payload: { id: 'shape_a', rotation: 12 } },
      { type: 'style.apply', payload: { ids: ['shape_b'], style: { opacity: 0.8 } } },
      { type: 'style.copy', payload: { sourceId: 'shape_a', targetId: 'shape_b' } },
      { type: 'transform.flip', payload: { id: 'shape_b', axis: 'both' } },
      { type: 'animation.set', payload: { id: 'headline', preset: 'fade', durationMs: 500 } },
      { type: 'animation.clear', payload: { id: 'headline' } },
      { type: 'element.duplicate', payload: { id: 'shape_a', newId: 'shape_a_copy' } },
      { type: 'element.group', payload: { ids: ['shape_a', 'shape_b'], groupId: 'group_shapes' } },
      { type: 'element.ungroup', payload: { groupId: 'group_shapes' } },
      { type: 'layer.forward', payload: { id: 'shape_a' } },
      { type: 'layer.backward', payload: { id: 'shape_a' } },
      { type: 'layer.reorder', payload: { id: 'shape_a', index: 1 } },
      { type: 'element.create', payload: { id: 'component_bg', type: 'rectangle', x: 760, y: 380, width: 160, height: 100, fill: '#FFFFFF', radius: 12 } },
      { type: 'element.create', payload: { id: 'component_label', type: 'text', x: 780, y: 410, width: 120, height: 40, content: 'Component label', fontSize: 24 } },
      { type: 'token.upsert', payload: { id: 'color.coverage', type: 'color', name: 'Coverage color', value: '#2563EB' } },
      { type: 'token.upsert', payload: { id: 'type.coverage', type: 'textStyle', name: 'Coverage type', value: { fontSize: 28, fontWeight: 800, lineHeight: 1.1 } } },
      { type: 'token.apply', payload: { id: 'component_bg', tokenId: 'color.coverage', target: 'fill' } },
      { type: 'token.apply', payload: { id: 'component_label', tokenId: 'type.coverage', target: 'textStyle' } },
      { type: 'component.create', payload: { id: 'component_coverage', name: 'Coverage component', elementIds: ['component_bg', 'component_label'] } },
      { type: 'component.instantiate', payload: { componentId: 'component_coverage', x: 500, y: 500 } },
      { type: 'component.updateNode', payload: { componentId: 'component_coverage', nodeId: 'component_label', patch: { content: 'Master label', fontSize: 30, color: '#7C3AED' } } },
      { type: 'token.clear', payload: { id: 'component_label', target: 'textStyle' } },
      { type: 'element.update', payload: { id: 'component_bg', fill: '#000000' } },
      { type: 'component.resetOverrides', payload: { elementId: 'component_bg' } },
      { type: 'component.update', payload: { componentId: 'component_coverage', name: 'Renamed coverage component' } },
      { type: 'component.detach', payload: { elementId: 'component_bg' } },
      { type: 'component.delete', payload: { componentId: 'component_coverage' } },
      { type: 'token.delete', payload: { id: 'color.coverage' } },
      { type: 'layout.apply', payload: { id: 'auto_layout', childIds: ['auto_title', 'auto_cta'], direction: 'vertical', padding: 16, gap: 10 } },
      { type: 'layout.addChild', payload: { id: 'auto_layout', childId: 'shape_c', index: 2, crossAxis: 'center' } },
      { type: 'layout.updateChild', payload: { id: 'auto_layout', childId: 'shape_c', mainAxis: 'fill', crossAxis: 'stretch' } },
      { type: 'layout.removeChild', payload: { id: 'auto_layout', childId: 'shape_c' } },
      { type: 'layout.setChildren', payload: { id: 'auto_layout', children: [{ id: 'auto_title', crossAxis: 'stretch' }, { id: 'auto_cta', mainAxis: 'fill' }] } },
      { type: 'layout.center', payload: { id: 'headline', axis: 'horizontal' } },
      { type: 'layout.align', payload: { ids: ['shape_a', 'shape_b'], edge: 'top' } },
      { type: 'layout.distribute', payload: { ids: ['shape_a', 'shape_b', 'shape_c'], axis: 'horizontal' } },
      { type: 'data.apply', payload: { row: { headline: 'BOUND HEADLINE' } } },
      { type: 'preset.addPage', payload: { presetId: 'x-post', template: 'blank', id: 'page_x' } },
      { type: 'preset.duplicatePage', payload: { presetId: 'facebook-cover', id: 'page_1', newId: 'page_cover' } },
      { type: 'preset.createVariants', payload: { id: 'page_1', presetIds: ['instagram-portrait', 'social-story'] } },
      { type: 'page.duplicate', payload: { id: 'page_1', newId: 'page_copy', name: 'Copied page' } },
      { type: 'page.delete', payload: { id: 'page_copy' } },
      { type: 'element.delete', payload: { id: 'shape_a_copy' } },
      { type: 'query.find', payload: { type: 'text' } },
      { type: 'query.get', payload: { id: 'headline' } },
      { type: 'query.list' },
      { type: 'query.bounds', payload: { id: 'headline' } },
      { type: 'asset.list' },
      { type: 'asset.inspect', payload: { id: 'asset_coverage' } },
      { type: 'svg.export' },
      { type: 'svg.import', payload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect id="imported_box" x="10" y="10" width="40" height="30" fill="#FF0000"/></svg>' } },
      { type: 'document.inspect' },
      { type: 'validate.document' },
      { type: 'validate.layout' },
      { type: 'validate.overflow' },
      { type: 'document.save' },
      { type: 'document.open', payload: { document: opened } },
      { type: 'template.apply', payload: { template: 'promo', width: 1080, height: 1080, variables: { headline: 'TEMPLATE HEADLINE' } } },
      { type: 'design.generate', payload: { prompt: 'Create a coffee launch poster', width: 1080, height: 1080, name: 'Generated coverage' } },
      { type: 'design.critique', payload: {} },
      { type: 'bulk.generate', payload: { rows: 'headline,page\nOne,First\nTwo,Second' } },
      { type: 'history.undo' },
      { type: 'history.redo' },
    ];

    const executed = expectAllOk(core, commands);
    const expected = [...CORE_COMMAND_TYPES];
    expect(expected).toHaveLength(82);
    expect(new Set(executed)).toEqual(new Set(expected));
  });

  it('round-trips command results through the semantic document format', () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080, 'Roundtrip'));
    expect(core.execute({ type: 'element.create', payload: { id: 'roundtrip_text', type: 'text', content: 'Tiếng Việt có dấu', x: 100, y: 100, width: 600, height: 100, role: 'headline' } }).ok).toBe(true);
    const roundTripped = parseDocument(serializeDocument(core.getDocument()));
    expect(roundTripped.elements[0]).toMatchObject({ id: 'roundtrip_text', content: 'Tiếng Việt có dấu', role: 'headline' });
  });

  it('keeps the audit command list synchronized with the core switch', () => {
    const source = readFileSync('src/editor/core/EditorCore.ts', 'utf8');
    const switchCommands = [...new Set([...source.matchAll(/case '([^']+)'/g)].map((match) => match[1]))];
    expect(new Set(CORE_COMMAND_TYPES)).toEqual(new Set(switchCommands));
  });
});
