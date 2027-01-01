import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

let directory: string;
let client: Client;
let transport: StdioClientTransport;

function payload(result: Awaited<ReturnType<Client['callTool']>>): any {
  const first = result.content[0];
  if (!first || first.type !== 'text') throw new Error('MCP tool did not return text JSON');
  return JSON.parse(first.text);
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wriven-mcp-'));
  transport = new StdioClientTransport({
    command: 'npx',
    args: ['tsx', 'src/mcp/designServer.ts'],
    cwd: process.cwd(),
    stderr: 'pipe',
  });
  client = new Client({ name: 'wriven-test-client', version: '0.0.1' });
  await client.connect(transport);
});

afterEach(async () => {
  await client.close();
  await rm(directory, { recursive: true, force: true });
});

describe('Wriven design MCP server', () => {
  it('creates, edits, inspects, validates, previews, and exports a design', async () => {
    const documentPath = join(directory, 'poster.design.json');
    const pngPath = join(directory, 'poster.png');

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      'create_document',
      'list_commands',
      'generate_design',
      'bulk_generate',
      'critique_design',
      'apply_transaction',
      'inspect_document',
      'validate_design',
      'render_preview',
      'export_png',
    ]));

    const registry = payload(await client.callTool({ name: 'list_commands', arguments: {} }));
    expect(registry).toHaveLength(80);
    expect(registry.find((item: { type: string }) => item.type === 'transform.flip')).toMatchObject({
      payloadJsonSchema: expect.objectContaining({ type: 'object' }),
      surfaces: expect.objectContaining({ mcp: expect.objectContaining({ support: 'generic' }) }),
    });

    const generatedPath = join(directory, 'generated.design.json');
    const generated = payload(await client.callTool({
      name: 'generate_design',
      arguments: { outputPath: generatedPath, prompt: 'Create a minimal product poster for Solar Lamp. Warm light for every room.', width: 800, height: 800 },
    }));
    expect(generated.ok).toBe(true);
    expect(generated.data ?? generated.inspection ?? generated.summary).toBeTruthy();
    const generatedDocument = JSON.parse(await readFile(generatedPath, 'utf8'));
    expect(generatedDocument.elements.length).toBeGreaterThanOrEqual(6);
    expect(generatedDocument.elements.every((element: { tags?: string[] }) => element.tags?.includes('editable-generation'))).toBe(true);

    const created = payload(await client.callTool({
      name: 'create_document',
      arguments: { outputPath: documentPath, width: 1080, height: 1080, name: 'MCP Poster' },
    }));
    expect(created.ok).toBe(true);

    const applied = payload(await client.callTool({
      name: 'apply_transaction',
      arguments: {
        documentPath,
        name: 'Create launch poster',
        commands: [
          { type: 'preset.list', payload: {} },
          { type: 'preset.addPage', payload: { presetId: 'x-post', id: 'page_2', name: 'MCP second page' } },
          { type: 'document.background', payload: { color: '#111827' } },
          { type: 'asset.import', payload: { asset: { id: 'mcp_asset', name: 'pixel.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', width: 100, height: 80 } } },
          { type: 'element.create', payload: { id: 'mcp_image', type: 'image', assetId: 'mcp_asset', x: 760, y: 740, width: 160, height: 120, cropX: 8, cropWidth: 72, panX: -12, panY: 9, mask: { type: 'rectangle', radius: 18 }, adjustments: { brightness: -0.2, contrast: 0.3 } } },
          { type: 'element.create', payload: { id: 'headline', type: 'text', content: 'MCP POSTER', x: 140, y: 420, width: 800, height: 110, fontSize: 72, fontWeight: 800, color: '#FFFFFF', align: 'center', role: 'headline' } },
          { type: 'element.create', payload: { id: 'mcp_vector', type: 'vector', x: 120, y: 120, width: 180, height: 120, points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.4 }, { x: 0.4, y: 0.9 }], closed: true, fill: '#AA44FF', strokeWidth: 4, role: 'decoration' } },
          { type: 'vector.addNode', payload: { id: 'mcp_vector', index: 1, x: 0.55, y: 0.5, outX: 0.12, outY: -0.12 } },
          { type: 'vector.setNodeHandles', payload: { id: 'mcp_vector', index: 0, out: { x: 0.18, y: 0.2 } } },
          { type: 'text.format', payload: { id: 'headline', start: 0, end: 3, style: { fontWeight: 700, fontStyle: 'italic' } } },
          { type: 'element.create', payload: { id: 'cta', type: 'rectangle', x: 420, y: 600, width: 240, height: 72, fill: '#6366F1', gradient: { type: 'radial', centerX: 0.5, centerY: 0.5, radius: 0.7, stops: [{ offset: 0, color: '#FFFFFF' }, { offset: 0.4, color: '#6366F1', opacity: 0.8 }, { offset: 1, color: '#312E81' }] }, strokeOpacity: 0.75, role: 'cta', shadow: { color: '#000000', opacity: 0.45, blur: 12, offsetX: 0, offsetY: 6 } } },
          { type: 'element.group', payload: { ids: ['headline', 'cta'], groupId: 'hero_group' } },
          { type: 'element.create', payload: { id: 'mcp_auto_title', type: 'text', content: 'MCP auto layout', x: 120, y: 760, width: 260, height: 48, fontSize: 28 } },
          { type: 'element.create', payload: { id: 'mcp_auto_cta', type: 'rectangle', x: 120, y: 830, width: 150, height: 54, fill: '#4F46E5' } },
          { type: 'element.create', payload: { id: 'mcp_component_bg', type: 'rectangle', x: 700, y: 80, width: 170, height: 100, fill: '#FFFFFF', radius: 14 } },
          { type: 'element.create', payload: { id: 'mcp_component_label', type: 'text', x: 722, y: 112, width: 300, height: 38, content: 'MCP component', fontSize: 22 } },
          { type: 'token.upsert', payload: { id: 'color.mcp', type: 'color', name: 'MCP color', value: '#2563EB' } },
          { type: 'token.upsert', payload: { id: 'type.mcp', type: 'textStyle', name: 'MCP type', value: { fontSize: 26, fontWeight: 800, lineHeight: 1.1 } } },
          { type: 'token.apply', payload: { id: 'mcp_component_bg', tokenId: 'color.mcp', target: 'fill' } },
          { type: 'token.apply', payload: { id: 'mcp_component_label', tokenId: 'type.mcp', target: 'textStyle' } },
          { type: 'component.create', payload: { id: 'component_mcp', name: 'MCP component', elementIds: ['mcp_component_bg', 'mcp_component_label'] } },
          { type: 'component.instantiate', payload: { componentId: 'component_mcp', x: 620, y: 220 } },
          { type: 'component.updateNode', payload: { componentId: 'component_mcp', nodeId: 'mcp_component_label', patch: { content: 'MCP master label', fontSize: 30, color: '#7C3AED' } } },
          { type: 'token.clear', payload: { id: 'mcp_component_label', target: 'textStyle' } },
          { type: 'component.detach', payload: { elementId: 'mcp_component_bg' } },
          { type: 'token.delete', payload: { id: 'color.mcp' } },
          { type: 'layout.apply', payload: { id: 'mcp_auto_layout', childIds: ['mcp_auto_title', 'mcp_auto_cta'], direction: 'vertical', padding: 18, gap: 12 } },
          { type: 'layout.updateChild', payload: { id: 'mcp_auto_layout', childId: 'mcp_auto_cta', mainAxis: 'fill', crossAxis: 'stretch' } },
          { type: 'layout.removeChild', payload: { id: 'mcp_auto_layout', childId: 'mcp_auto_cta' } },
          { type: 'layout.addChild', payload: { id: 'mcp_auto_layout', childId: 'mcp_auto_cta', index: 1, crossAxis: 'center' } },
          { type: 'layout.setChildren', payload: { id: 'mcp_auto_layout', children: [{ id: 'mcp_auto_title', crossAxis: 'stretch' }, { id: 'mcp_auto_cta', mainAxis: 'fixed', crossAxis: 'center' }] } },
          { type: 'svg.export', payload: {} },
          { type: 'svg.import', payload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect id="mcp_svg_box" x="20" y="20" width="30" height="20" fill="#00AAFF"/></svg>' } },
          { type: 'page.update', payload: { id: 'page_2', width: 900, height: 1200, background: '#0F172A' } },
          { type: 'page.reorder', payload: { id: 'page_2', index: 0 } },
        ],
      },
    }));
    expect(applied.ok).toBe(true);
    expect(applied.results).toHaveLength(35);

    const inspected = payload(await client.callTool({ name: 'inspect_document', arguments: { documentPath } }));
    expect(inspected.elementCount).toBe(12);
    expect(inspected).toMatchObject({ pageCount: 2, activePageId: 'page_2' });
    expect(inspected.elements.find((element: { id: string }) => element.id === 'headline')).toMatchObject({ id: 'headline', role: 'headline', groupId: 'hero_group' });
    expect(inspected.pages.find((page: { id: string }) => page.id === 'page_2')).toMatchObject({ width: 900, height: 1200, background: '#0F172A', effectiveWidth: 900, effectiveHeight: 1200, effectiveBackground: '#0F172A' });
    expect(inspected.pages[0].id).toBe('page_2');
    const persisted = JSON.parse(await readFile(documentPath, 'utf8'));
    expect(persisted.elements.find((element: { id: string }) => element.id === 'headline').styleRanges).toEqual([
      { start: 0, end: 3, style: { fontStyle: 'italic', fontWeight: 700 } },
    ]);
    expect(persisted.tokens).toHaveLength(1);
    expect(persisted.components).toHaveLength(1);
    expect(persisted.components[0]).toMatchObject({ id: 'component_mcp', name: 'MCP component' });
    expect(persisted.components[0].elements.find((element: { id: string }) => element.id === 'mcp_component_label')).toMatchObject({ content: 'MCP master label', fontSize: 30, color: '#7C3AED' });
    expect(persisted.elements.filter((element: { componentId?: string }) => element.componentId === 'component_mcp')).toHaveLength(2);
    expect(persisted.elements.find((element: { id: string }) => element.id === 'mcp_component_bg').componentId).toBeUndefined();
    const image = persisted.elements.find((element: { id: string }) => element.id === 'mcp_image');
    expect(image).toMatchObject({ cropX: 8, cropWidth: 72, panX: -12, panY: 9, mask: { type: 'rectangle', radius: 18 }, adjustments: { brightness: -0.2, contrast: 0.3 } });
    const cta = persisted.elements.find((element: { id: string }) => element.id === 'cta');
    expect(cta).toMatchObject({ strokeOpacity: 0.75, shadow: { opacity: 0.45, blur: 12, offsetX: 0, offsetY: 6 } });
    expect(cta.gradient).toMatchObject({ type: 'radial', centerX: 0.5, centerY: 0.5, radius: 0.7 });
    expect(cta.gradient.stops).toHaveLength(3);
    expect(persisted.elements.find((element: { id: string }) => element.id === 'svg_mcp_svg_box')).toMatchObject({ type: 'rectangle', x: 20, y: 20, width: 30, height: 20, fill: '#00AAFF' });
    const autoLayout = persisted.elements.find((element: { id: string }) => element.id === 'mcp_auto_layout');
    expect(autoLayout).toMatchObject({ type: 'layout', direction: 'vertical', gap: 12 });
    expect(autoLayout.children.map((child: { id: string }) => child.id)).toEqual(['mcp_auto_title', 'mcp_auto_cta']);
    const autoTitle = persisted.elements.find((element: { id: string }) => element.id === 'mcp_auto_title');
    expect(autoTitle.width).toBe(autoLayout.width - 36);
    const vector = persisted.elements.find((element: { id: string }) => element.id === 'mcp_vector');
    expect(vector).toMatchObject({ type: 'vector', closed: true, fill: '#AA44FF' });
    expect(vector.points).toHaveLength(4);
    expect(vector.points[0]).toMatchObject({ outX: 0.18, outY: 0.2 });
    expect(vector.points[1]).toMatchObject({ x: 0.55, y: 0.5, outX: 0.12, outY: -0.12 });

    const found = payload(await client.callTool({ name: 'find_elements', arguments: { documentPath, role: 'headline' } }));
    expect(found).toHaveLength(1);
    const foundGroup = payload(await client.callTool({ name: 'find_elements', arguments: { documentPath, groupId: 'hero_group' } }));
    expect(foundGroup).toHaveLength(2);
    const foundPage = payload(await client.callTool({ name: 'find_elements', arguments: { documentPath, pageId: 'page_2' } }));
    expect(foundPage).toHaveLength(12);

    const undone = payload(await client.callTool({ name: 'undo', arguments: { documentPath } }));
    expect(undone.changed).toBe(true);
    expect(payload(await client.callTool({ name: 'inspect_document', arguments: { documentPath } })).elementCount).toBe(0);
    const redone = payload(await client.callTool({ name: 'redo', arguments: { documentPath } }));
    expect(redone.changed).toBe(true);
    expect(payload(await client.callTool({ name: 'inspect_document', arguments: { documentPath } })).elementCount).toBe(12);

    const validated = payload(await client.callTool({ name: 'validate_design', arguments: { documentPath } }));
    expect(validated.valid).toBe(true);

    const preview = payload(await client.callTool({ name: 'render_preview', arguments: { documentPath, width: 256 } }));
    expect(preview.width).toBe(256);
    expect(preview.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const exported = payload(await client.callTool({
      name: 'export_png',
      arguments: { documentPath, outputPath: pngPath, scale: 1 },
    }));
    expect(exported.ok).toBe(true);
    expect((await stat(pngPath)).size).toBeGreaterThan(1000);
    expect((await readFile(pngPath)).subarray(1, 4).toString()).toBe('PNG');

    const bulked = payload(await client.callTool({
      name: 'bulk_generate',
      arguments: { documentPath, rows: 'headline,page\nBulk One,First bulk\nBulk Two,Second bulk' },
    }));
    expect(bulked.ok).toBe(true);
    expect(bulked.data.rowCount).toBe(2);
    const bulkDocument = JSON.parse(await readFile(documentPath, 'utf8'));
    expect(bulkDocument.pages).toHaveLength(2);
  }, 30000);

  it('critiques and repairs raster overflow atomically with a preview artifact', async () => {
    const documentPath = join(directory, 'visual-critique.design.json');
    const outputPath = join(directory, 'visual-critique-fixed.design.json');
    const previewPath = join(directory, 'visual-critique-preview.png');
    await client.callTool({ name: 'create_document', arguments: { outputPath: documentPath, width: 300, height: 200, name: 'MCP visual critique' } });
    const seeded = payload(await client.callTool({
      name: 'apply_transaction',
      arguments: {
        documentPath,
        commands: [
          { type: 'element.create', payload: { id: 'background', type: 'rectangle', x: 0, y: 0, width: 300, height: 200, fill: '#FFFFFF', stroke: '#FFFFFF', role: 'background', locked: true } },
          { type: 'element.create', payload: { id: 'headline', type: 'text', x: 30, y: 40, width: 100, height: 60, content: 'WWWWWW', fontSize: 40, fontWeight: 700, color: '#111827', role: 'headline' } },
        ],
      },
    }));
    expect(seeded.ok).toBe(true);

    const result = payload(await client.callTool({
      name: 'critique_design',
      arguments: { documentPath, outputPath, previewPath, maxRounds: 3, apply: true },
    }));
    expect(result).toMatchObject({ ok: true, provider: 'offline-visual-critique-v1', changed: true, rolledBack: false, rounds: 2, maxRounds: 3, outputPath, previewPath, rasterPassed: true });
    expect(result.preview).toMatchObject({ prefix: 'data:image/png;base64,' });
    expect(result.appliedCommands[0]).toMatchObject({ type: 'element.update', payload: { id: 'headline' } });
    const fixed = JSON.parse(await readFile(outputPath, 'utf8'));
    expect(fixed.elements.find((element: { id: string }) => element.id === 'headline').fontSize).toBeLessThan(40);
    const preview = await readFile(previewPath);
    expect(preview.subarray(1, 4).toString()).toBe('PNG');
  }, 30000);

  it('dry-runs transactions without writing them to disk', async () => {
    const documentPath = join(directory, 'dry-run.design.json');
    await client.callTool({ name: 'create_document', arguments: { outputPath: documentPath } });
    const before = await readFile(documentPath, 'utf8');

    const result = payload(await client.callTool({
      name: 'apply_transaction',
      arguments: {
        documentPath,
        dryRun: true,
        commands: [{ type: 'element.create', payload: { id: 'draft', type: 'rectangle' } }],
      },
    }));
    expect(result.ok).toBe(true);
    expect(await readFile(documentPath, 'utf8')).toBe(before);

    const failed = payload(await client.callTool({
      name: 'apply_transaction',
      arguments: {
        documentPath,
        commands: [
          { type: 'element.create', payload: { id: 'temporary', type: 'rectangle' } },
          { type: 'element.update', payload: { id: 'missing', x: 10 } },
        ],
      },
    }));
    expect(failed.ok).toBe(false);
    expect(failed.failedCommandIndex).toBe(1);
    expect(failed.errorCode).toBe('ELEMENT_NOT_FOUND');
    expect(failed.results).toHaveLength(2);
    expect(await readFile(documentPath, 'utf8')).toBe(before);
  }, 30000);
  it('creates multi-format variants atomically and exports a requested page ID', async () => {
    const documentPath = join(directory, 'variants.design.json');
    const pngPath = join(directory, 'variant-x.png');
    await client.callTool({ name: 'create_document', arguments: { outputPath: documentPath, width: 1080, height: 1080, name: 'MCP variants' } });
    const applied = payload(await client.callTool({
      name: 'apply_transaction',
      arguments: {
        documentPath,
        name: 'Create MCP format variants',
        commands: [
          { type: 'element.create', payload: { id: 'source_text', type: 'text', content: 'MCP variants', x: 100, y: 100, width: 600, height: 100, fontSize: 54, role: 'headline' } },
          { type: 'preset.createVariants', payload: { id: 'page_1', presetIds: ['x-post', 'facebook-cover'] } },
        ],
      },
    }));
    expect(applied.ok).toBe(true);
    const inspected = payload(await client.callTool({ name: 'inspect_document', arguments: { documentPath } }));
    expect(inspected.pageCount).toBe(3);
    expect(inspected.elementCount).toBe(3);
    expect(inspected.pages.map((page: { presetId?: string }) => page.presetId)).toEqual([undefined, 'x-post', 'facebook-cover']);
    const xPage = inspected.pages.find((page: { presetId?: string }) => page.presetId === 'x-post');

    const exported = payload(await client.callTool({
      name: 'export_png',
      arguments: { documentPath, outputPath: pngPath, scale: 1, pageId: xPage.id },
    }));
    expect(exported).toMatchObject({ ok: true, pageId: xPage.id });
    const png = await readFile(pngPath);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1600, 900]);

    const undone = payload(await client.callTool({ name: 'undo', arguments: { documentPath } }));
    expect(undone.changed).toBe(true);
    expect(payload(await client.callTool({ name: 'inspect_document', arguments: { documentPath } }))).toMatchObject({ pageCount: 1, elementCount: 0 });
  }, 30000);

});
