import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, serializeDocument, parseDocument } from '../../src/editor/models/document';

export const CORE_COMMAND_TYPES = [
  'data.apply', 'bulk.generate', 'design.generate', 'template.apply', 'document.create', 'document.open', 'document.save',
  'document.rename', 'document.resize', 'document.background', 'page.add', 'page.select', 'page.rename', 'page.duplicate',
  'page.delete', 'element.create', 'element.update', 'element.style', 'style.set', 'transform.move', 'transform.resize',
  'transform.rotate', 'style.apply', 'style.copy', 'transform.flip', 'animation.set', 'animation.clear', 'element.delete',
  'element.duplicate', 'element.group', 'element.ungroup', 'asset.import', 'asset.list', 'asset.inspect', 'layer.forward',
  'layer.backward', 'layer.reorder', 'layout.center', 'layout.align', 'layout.distribute', 'query.find', 'query.get', 'query.list',
  'query.bounds', 'document.inspect', 'validate.document', 'validate.layout', 'validate.overflow', 'history.undo', 'history.redo',
] as const;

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
      { type: 'document.create', payload: { width: 1000, height: 800, name: 'Coverage' } },
      { type: 'document.rename', payload: { name: 'Coverage renamed' } },
      { type: 'document.resize', payload: { width: 1080, height: 900 } },
      { type: 'document.background', payload: { color: '#F8FAFC' } },
      { type: 'page.add', payload: { id: 'page_2', name: 'Second' } },
      { type: 'page.select', payload: { id: 'page_1' } },
      { type: 'page.rename', payload: { id: 'page_1', name: 'First renamed' } },
      { type: 'asset.import', payload: { asset: { id: 'asset_coverage', name: 'pixel.png', mimeType: 'image/png', dataUrl: pixelDataUrl, width: 100, height: 80 } } },
      { type: 'element.create', payload: { id: 'headline', type: 'text', content: '{{headline}}', x: 80, y: 80, width: 500, height: 80, color: '#111827', fontSize: 42, role: 'headline' } },
      { type: 'element.create', payload: { id: 'shape_a', type: 'rectangle', x: 80, y: 220, width: 120, height: 90, fill: '#111111', role: 'decoration' } },
      { type: 'element.create', payload: { id: 'shape_b', type: 'ellipse', x: 280, y: 220, width: 120, height: 90, fill: '#222222', role: 'decoration' } },
      { type: 'element.create', payload: { id: 'shape_c', type: 'line', x: 680, y: 240, width: 140, height: 4, stroke: '#333333', strokeWidth: 4, role: 'decoration' } },
      { type: 'element.create', payload: { id: 'image', type: 'image', assetId: 'asset_coverage', x: 80, y: 380, width: 100, height: 80, cropX: 5, cropY: 5, cropWidth: 80, cropHeight: 60, role: 'image' } },
      { type: 'element.update', payload: { id: 'headline', x: 90 } },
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
      { type: 'layout.center', payload: { id: 'headline', axis: 'horizontal' } },
      { type: 'layout.align', payload: { ids: ['shape_a', 'shape_b'], edge: 'top' } },
      { type: 'layout.distribute', payload: { ids: ['shape_a', 'shape_b', 'shape_c'], axis: 'horizontal' } },
      { type: 'data.apply', payload: { row: { headline: 'BOUND HEADLINE' } } },
      { type: 'page.duplicate', payload: { id: 'page_1', newId: 'page_copy', name: 'Copied page' } },
      { type: 'page.delete', payload: { id: 'page_copy' } },
      { type: 'element.delete', payload: { id: 'shape_a_copy' } },
      { type: 'query.find', payload: { type: 'text' } },
      { type: 'query.get', payload: { id: 'headline' } },
      { type: 'query.list' },
      { type: 'query.bounds', payload: { id: 'headline' } },
      { type: 'asset.list' },
      { type: 'asset.inspect', payload: { id: 'asset_coverage' } },
      { type: 'document.inspect' },
      { type: 'validate.document' },
      { type: 'validate.layout' },
      { type: 'validate.overflow' },
      { type: 'document.save' },
      { type: 'document.open', payload: { document: opened } },
      { type: 'template.apply', payload: { template: 'promo', width: 1080, height: 1080, variables: { headline: 'TEMPLATE HEADLINE' } } },
      { type: 'design.generate', payload: { prompt: 'Create a coffee launch poster', width: 1080, height: 1080, name: 'Generated coverage' } },
      { type: 'bulk.generate', payload: { rows: 'headline,page\nOne,First\nTwo,Second' } },
      { type: 'history.undo' },
      { type: 'history.redo' },
    ];

    const executed = expectAllOk(core, commands);
    const expected = [...CORE_COMMAND_TYPES];
    expect(expected).toHaveLength(50);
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
