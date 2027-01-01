import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, serializeDocument, validateDocument } from '../../src/editor/models/document';

const execFileAsync = promisify(execFile);
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wriven-cli-audit-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function runCli(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('npx', ['tsx', 'src/cli/design.ts', ...args], { cwd: process.cwd() });
}

describe('design CLI audit surface', () => {
  it('exports the canonical machine-readable command registry', async () => {
    const result = await runCli(['commands']);
    const registry = JSON.parse(result.stdout);
    expect(registry).toHaveLength(80);
    expect(registry.find((item: { type: string }) => item.type === 'layout.distribute')).toMatchObject({
      description: expect.any(String),
      payloadJsonSchema: expect.objectContaining({ type: 'object' }),
      surfaces: expect.objectContaining({ cli: expect.objectContaining({ support: 'generic' }) }),
    });
  }, 30000);

  it('applies generic core commands transactionally and preserves dry-run state', async () => {
    const input = join(directory, 'audit.design.json');
    const commandsPath = join(directory, 'commands.json');
    await writeFile(input, serializeDocument(createEmptyDocument(900, 600, 'CLI audit')), 'utf8');
    await writeFile(commandsPath, JSON.stringify({
      transaction: true,
      name: 'CLI audit transaction',
      commands: [
        { type: 'element.create', payload: { id: 'headline', type: 'text', content: 'CLI rich text', x: 100, y: 20, width: 300, height: 60, fontSize: 28 } },
        { type: 'asset.import', payload: { asset: { id: 'cli_asset', name: 'pixel.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', width: 100, height: 80 } } },
        { type: 'element.create', payload: { id: 'cli_image', type: 'image', assetId: 'cli_asset', x: 500, y: 200, width: 120, height: 90, cropX: 10, cropWidth: 70, panX: 15, panY: -5, mask: { type: 'ellipse' }, adjustments: { brightness: 0.2, contrast: -0.1 } } },
        { type: 'element.create', payload: { id: 'cli_vector', type: 'vector', x: 620, y: 320, width: 160, height: 100, points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.4 }, { x: 0.4, y: 0.9 }], closed: true, fill: '#8855FF', strokeWidth: 3 } },
        { type: 'vector.addNode', payload: { id: 'cli_vector', index: 1, x: 0.5, y: 0.55, outX: 0.1, outY: -0.1 } },
        { type: 'vector.moveNode', payload: { id: 'cli_vector', index: 0, x: 0.15, y: 0.2 } },
        { type: 'vector.setNodeHandles', payload: { id: 'cli_vector', index: 1, in: { x: -0.2, y: 0.1 }, out: null } },
        { type: 'vector.setClosed', payload: { id: 'cli_vector', closed: false } },
        { type: 'text.format', payload: { id: 'headline', start: 4, end: 8, style: { fontFamily: 'Georgia', fontSize: 32, fontWeight: 700, color: '#FF00FF' } } },
        { type: 'element.create', payload: { id: 'cli_style_target', type: 'text', content: 'Target text', x: 100, y: 300, width: 220, height: 44, fontSize: 22 } },
        { type: 'style.copy', payload: { sourceId: 'headline', targetId: 'cli_style_target' } },
        { type: 'element.create', payload: { id: 'a', type: 'rectangle', x: 100, y: 100, width: 100, height: 80, fill: '#111111', gradient: { type: 'linear', angle: 30, stops: [{ offset: 0, color: '#111111' }, { offset: 0.5, color: '#6366F1', opacity: 0.8 }, { offset: 1, color: '#EC4899' }] }, strokeOpacity: 0.6, shadow: { color: '#000000', opacity: 0.4, blur: 8, offsetX: 3, offsetY: 4 } } },
        { type: 'element.create', payload: { id: 'b', type: 'rectangle', x: 250, y: 100, width: 100, height: 80, fill: '#222222' } },
        { type: 'element.create', payload: { id: 'c', type: 'rectangle', x: 700, y: 100, width: 100, height: 80, fill: '#333333' } },
        { type: 'style.copy', payload: { sourceId: 'a', targetId: 'b' } },
        { type: 'transform.flip', payload: { id: 'b', axis: 'both' } },
        { type: 'layout.distribute', payload: { ids: ['a', 'b', 'c'], axis: 'horizontal' } },
        { type: 'element.create', payload: { id: 'cli_auto_title', type: 'text', content: 'CLI auto layout', x: 100, y: 360, width: 220, height: 44, fontSize: 24 } },
        { type: 'element.create', payload: { id: 'cli_auto_cta', type: 'rectangle', x: 100, y: 430, width: 130, height: 52, fill: '#4F46E5' } },
        { type: 'element.create', payload: { id: 'cli_component_bg', type: 'rectangle', x: 520, y: 360, width: 150, height: 90, fill: '#FFFFFF', radius: 12 } },
        { type: 'element.create', payload: { id: 'cli_component_label', type: 'text', x: 540, y: 388, width: 300, height: 36, content: 'CLI component', fontSize: 22 } },
        { type: 'token.upsert', payload: { id: 'color.cli', type: 'color', name: 'CLI color', value: '#2563EB' } },
        { type: 'token.upsert', payload: { id: 'type.cli', type: 'textStyle', name: 'CLI type', value: { fontSize: 26, fontWeight: 800, lineHeight: 1.1 } } },
        { type: 'token.apply', payload: { id: 'cli_component_bg', tokenId: 'color.cli', target: 'fill' } },
        { type: 'token.apply', payload: { id: 'cli_component_label', tokenId: 'type.cli', target: 'textStyle' } },
        { type: 'component.create', payload: { id: 'component_cli', name: 'CLI component', elementIds: ['cli_component_bg', 'cli_component_label'] } },
        { type: 'component.instantiate', payload: { componentId: 'component_cli', x: 620, y: 440 } },
        { type: 'component.updateNode', payload: { componentId: 'component_cli', nodeId: 'cli_component_label', patch: { content: 'CLI master label', fontSize: 30, color: '#7C3AED' } } },
        { type: 'token.clear', payload: { id: 'cli_component_label', target: 'textStyle' } },
        { type: 'component.detach', payload: { elementId: 'cli_component_bg' } },
        { type: 'token.delete', payload: { id: 'color.cli' } },
        { type: 'layout.apply', payload: { id: 'cli_auto_layout', childIds: ['cli_auto_title', 'cli_auto_cta'], direction: 'vertical', padding: 16, gap: 10 } },
        { type: 'layout.updateChild', payload: { id: 'cli_auto_layout', childId: 'cli_auto_cta', mainAxis: 'fill', crossAxis: 'stretch' } },
        { type: 'layout.removeChild', payload: { id: 'cli_auto_layout', childId: 'cli_auto_cta' } },
        { type: 'layout.addChild', payload: { id: 'cli_auto_layout', childId: 'cli_auto_cta', index: 1, crossAxis: 'center' } },
        { type: 'layout.setChildren', payload: { id: 'cli_auto_layout', children: [{ id: 'cli_auto_title', crossAxis: 'stretch' }, { id: 'cli_auto_cta', mainAxis: 'fixed', crossAxis: 'center' }] } },
        { type: 'svg.export', payload: {} },
        { type: 'svg.import', payload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(20 10)"><rect id="cli_svg_box" x="10" y="10" width="40" height="30" fill="#00AAFF"/></g></svg>' } },
        { type: 'page.add', payload: { id: 'page_tall', name: 'Tall page', width: 450, height: 700, background: '#111827' } },
        { type: 'page.update', payload: { id: 'page_tall', width: 500 } },
        { type: 'page.reorder', payload: { id: 'page_tall', index: 0 } },
      ],
    }), 'utf8');

    const before = await readFile(input, 'utf8');
    const dryRun = await runCli(['apply', input, commandsPath, '--dry-run']);
    const dryResult = JSON.parse(dryRun.stdout);
    expect(dryResult.ok).toBe(true);
    expect(dryResult.revision).toBe(0);
    expect(await readFile(input, 'utf8')).toBe(before);

    const applied = await runCli(['apply', input, commandsPath]);
    const result = JSON.parse(applied.stdout);
    expect(result.ok).toBe(true);
    expect(result.results.map((item: { commandIndex?: number }) => item.commandIndex)).toEqual(Array.from({ length: 41 }, (_, index) => index));
    const output = JSON.parse(await readFile(input, 'utf8'));
    const cliImage = output.elements.find((element: { id: string }) => element.id === 'cli_image');
    expect(cliImage).toMatchObject({ cropX: 10, cropWidth: 70, panX: 15, panY: -5, mask: { type: 'ellipse' }, adjustments: { brightness: 0.2, contrast: -0.1 } });
    const cliStyleTarget = output.elements.find((element: { id: string }) => element.id === 'cli_style_target');
    expect(cliStyleTarget.styleRanges).toEqual([{ start: 3, end: 7, style: { fontFamily: 'Georgia', fontSize: 32, fontWeight: 700, color: '#FF00FF' } }]);
    const cliVector = output.elements.find((element: { id: string }) => element.id === 'cli_vector');
    expect(cliVector).toMatchObject({ type: 'vector', closed: false, fill: '#8855FF' });
    expect(cliVector.points).toHaveLength(4);
    expect(cliVector.points[0]).toMatchObject({ x: 0.15, y: 0.2 });
    expect(cliVector.points[1]).toMatchObject({ inX: -0.2, inY: 0.1 });
    expect(cliVector.points[1].outX).toBeUndefined();
    const cliSvgBox = output.elements.find((element: { id: string }) => element.id === 'svg_cli_svg_box');
    expect(cliSvgBox).toMatchObject({ type: 'rectangle', x: 30, y: 20, width: 40, height: 30, fill: '#00AAFF' });
    expect(cliSvgBox.groupId).toBeTruthy();
    const b = output.elements.find((element: { id: string }) => element.id === 'b');
    expect(b).toMatchObject({ fill: '#111111', flipX: true, flipY: true, strokeOpacity: 0.6 });
    expect(b.gradient).toMatchObject({ type: 'linear', angle: 30 });
    expect(b.gradient.stops).toHaveLength(3);
    expect(b.shadow).toMatchObject({ opacity: 0.4, blur: 8, offsetX: 3, offsetY: 4 });
    const headline = output.elements.find((element: { id: string }) => element.id === 'headline');
    expect(headline.styleRanges).toEqual([{ start: 4, end: 8, style: { fontFamily: 'Georgia', fontSize: 32, color: '#FF00FF', fontWeight: 700 } }]);
    expect(output.tokens).toHaveLength(1);
    expect(output.tokens[0]).toMatchObject({ id: 'type.cli', type: 'textStyle' });
    expect(output.components).toHaveLength(1);
    expect(output.components[0]).toMatchObject({ id: 'component_cli', name: 'CLI component' });
    expect(output.components[0].elements.find((element: { id: string }) => element.id === 'cli_component_label')).toMatchObject({ content: 'CLI master label', fontSize: 30, color: '#7C3AED' });
    expect(output.elements.filter((element: { componentId?: string }) => element.componentId === 'component_cli')).toHaveLength(2);
    expect(output.elements.find((element: { id: string }) => element.id === 'cli_component_bg').componentId).toBeUndefined();
    expect(output.elements.find((element: { id: string }) => element.id === 'cli_component_bg').fill).toBe('#2563EB');
    const cliAutoLayout = output.elements.find((element: { id: string }) => element.id === 'cli_auto_layout');
    expect(cliAutoLayout).toMatchObject({ type: 'layout', direction: 'vertical', gap: 10 });
    expect(cliAutoLayout.children.map((child: { id: string }) => child.id)).toEqual(['cli_auto_title', 'cli_auto_cta']);
    const cliAutoTitle = output.elements.find((element: { id: string }) => element.id === 'cli_auto_title');
    expect(cliAutoTitle.width).toBe(cliAutoLayout.width - 32);
    expect(output.pages.find((page: { id: string }) => page.id === 'page_tall')).toMatchObject({ width: 500, height: 700, background: '#111827' });
    expect(output.pages[0].id).toBe('page_tall');
    expect(output.revision).toBe(1);
  }, 30000);

  it('repairs raster visual overflow through the critique command with preview output', async () => {
    const input = join(directory, 'visual-critique.design.json');
    const output = join(directory, 'visual-critique-fixed.design.json');
    const preview = join(directory, 'visual-critique-preview.png');
    const document = createEmptyDocument(300, 200, 'CLI visual critique');
    document.elements = [
      { id: 'background', type: 'rectangle', x: 0, y: 0, width: 300, height: 200, fill: '#FFFFFF', stroke: '#FFFFFF', strokeWidth: 0, role: 'background', locked: true },
      { id: 'headline', type: 'text', x: 30, y: 40, width: 100, height: 60, content: 'WWWWWW', fontSize: 40, fontWeight: 700, color: '#111827', role: 'headline' },
    ];
    await writeFile(input, serializeDocument(validateDocument(document)), 'utf8');

    const result = await runCli(['critique', input, '--output', output, '--preview-output', preview, '--max-rounds', '3']);
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toMatchObject({ ok: true, provider: 'offline-visual-critique-v1', changed: true, rolledBack: false, rounds: 2, maxRounds: 3, output, previewOutput: preview, rasterPassed: true });
    expect(parsed.preview).toMatchObject({ prefix: 'data:image/png;base64,' });
    expect(parsed.appliedCommands[0]).toMatchObject({ type: 'element.update', payload: { id: 'headline' } });
    const fixed = JSON.parse(await readFile(output, 'utf8'));
    expect(fixed.elements.find((element: { id: string }) => element.id === 'headline').fontSize).toBeLessThan(40);
    const previewBytes = await readFile(preview);
    expect(previewBytes.subarray(1, 4).toString()).toBe('PNG');
  }, 30000);

  it('returns structured failure position and leaves the input unchanged after rollback', async () => {
    const input = join(directory, 'failure.design.json');
    const commandsPath = join(directory, 'failure-commands.json');
    await writeFile(input, serializeDocument(createEmptyDocument(900, 600, 'CLI failure')), 'utf8');
    await writeFile(commandsPath, JSON.stringify({
      transaction: true,
      commands: [
        { type: 'element.create', payload: { id: 'temporary', type: 'rectangle' } },
        { type: 'element.update', payload: { id: 'missing', x: 10 } },
      ],
    }), 'utf8');
    const before = await readFile(input, 'utf8');
    await expect(runCli(['apply', input, commandsPath])).rejects.toMatchObject({
      code: 2,
      stdout: expect.stringContaining('"failedCommandIndex": 1'),
    });
    expect(await readFile(input, 'utf8')).toBe(before);
  }, 30000);

  it('supports read-only and history commands through sequential generic apply', async () => {
    const input = join(directory, 'history.design.json');
    const commandsPath = join(directory, 'history-commands.json');
    await writeFile(input, serializeDocument(createEmptyDocument(900, 600, 'CLI history')), 'utf8');
    await writeFile(commandsPath, JSON.stringify([
      { type: 'element.create', payload: { id: 'temporary', type: 'rectangle' } },
      { type: 'document.inspect' },
      { type: 'history.undo' },
      { type: 'query.list' },
    ]), 'utf8');

    const applied = await runCli(['apply', input, commandsPath]);
    const result = JSON.parse(applied.stdout);
    expect(result.ok).toBe(true);
    expect(result.results.map((item: { command?: string }) => item.command)).toEqual(['element.create', 'document.inspect', 'history.undo', 'query.list']);
    expect(result.results[3].data).toEqual([]);
    const output = JSON.parse(await readFile(input, 'utf8'));
    expect(output.elements).toEqual([]);
  }, 30000);

  it('renders reordered mixed-size pages headlessly with per-page dimensions', async () => {
    const input = join(directory, 'mixed-pages.design.json');
    const commandsPath = join(directory, 'mixed-page-commands.json');
    const outputDir = join(directory, 'page-renders');
    await writeFile(input, serializeDocument(createEmptyDocument(800, 600, 'CLI mixed pages')), 'utf8');
    await writeFile(commandsPath, JSON.stringify({
      transaction: true,
      name: 'Create mixed pages',
      commands: [
        { type: 'element.create', payload: { id: 'base_box', type: 'rectangle', pageId: 'page_1', x: 20, y: 20, width: 100, height: 80, fill: '#6366F1' } },
        { type: 'page.add', payload: { id: 'page_tall', name: 'Tall page', width: 400, height: 700, background: '#102030' } },
        { type: 'element.create', payload: { id: 'tall_box', type: 'rectangle', pageId: 'page_tall', x: 30, y: 30, width: 120, height: 90, fill: '#EF4444' } },
        { type: 'page.reorder', payload: { id: 'page_tall', index: 0 } },
        { type: 'page.select', payload: { id: 'page_1' } },
      ],
    }), 'utf8');

    const applied = await runCli(['apply', input, commandsPath]);
    expect(JSON.parse(applied.stdout).ok).toBe(true);
    const rendered = await runCli(['render', input, '--all-pages', '--output-dir', outputDir]);
    const result = JSON.parse(rendered.stdout);
    expect(result).toMatchObject({ ok: true, pages: 2 });
    const outputs = result.outputs as string[];
    expect(outputs.map((output) => output.split('/').pop())).toEqual(['01-tall-page.png', '02-page-1.png']);
    const dimensions = [];
    for (const output of outputs) {
      const png = await readFile(output);
      dimensions.push([png.readUInt32BE(16), png.readUInt32BE(20)]);
    }
    expect(dimensions).toEqual([[400, 700], [800, 600]]);
    expect(await readdir(outputDir)).toHaveLength(2);

    const pageOutput = join(directory, 'tall-by-id.png');
    const byId = await runCli(['render', input, '--output', pageOutput, '--page-id', 'page_tall']);
    expect(JSON.parse(byId.stdout)).toMatchObject({ ok: true, pageId: 'page_tall' });
    const pagePng = await readFile(pageOutput);
    expect([pagePng.readUInt32BE(16), pagePng.readUInt32BE(20)]).toEqual([400, 700]);
  }, 60000);


  it('creates a reordered five-page Instagram carousel through preset commands and renders ordered outputs', async () => {
    const input = join(directory, 'carousel.design.json');
    const commandsPath = join(directory, 'carousel-commands.json');
    const outputDir = join(directory, 'carousel-renders');
    await writeFile(input, serializeDocument(createEmptyDocument(800, 600, 'CLI carousel')), 'utf8');
    await writeFile(commandsPath, JSON.stringify({
      transaction: true,
      name: 'Create carousel presets',
      commands: [
        { type: 'preset.createDocument', payload: { presetId: 'instagram-square', template: 'blank', name: 'CLI carousel' } },
        { type: 'page.rename', payload: { id: 'page_1', name: 'Slide 1' } },
        { type: 'preset.addPage', payload: { presetId: 'instagram-square', template: 'blank', id: 'slide_2', name: 'Slide 2' } },
        { type: 'preset.addPage', payload: { presetId: 'instagram-square', template: 'blank', id: 'slide_3', name: 'Slide 3' } },
        { type: 'preset.addPage', payload: { presetId: 'instagram-square', template: 'blank', id: 'slide_4', name: 'Slide 4' } },
        { type: 'preset.addPage', payload: { presetId: 'instagram-square', template: 'blank', id: 'slide_5', name: 'Slide 5' } },
        { type: 'page.reorder', payload: { id: 'slide_5', index: 0 } },
        { type: 'element.create', payload: { id: 'slide_2_headline', type: 'text', pageId: 'slide_2', content: 'Trang ba đã chỉnh', x: 180, y: 480, width: 720, height: 120, fontSize: 64, color: '#111827' } },
      ],
    }), 'utf8');

    const applied = await runCli(['apply', input, commandsPath]);
    expect(JSON.parse(applied.stdout).ok).toBe(true);
    const persisted = JSON.parse(await readFile(input, 'utf8'));
    expect(persisted.pages.map((page: { id: string }) => page.id)).toEqual(['slide_5', 'page_1', 'slide_2', 'slide_3', 'slide_4']);
    expect(persisted.pages.every((page: { width?: number; height?: number; presetId?: string }) => page.width === 1080 && page.height === 1080 && page.presetId === 'instagram-square')).toBe(true);

    const rendered = await runCli(['render', input, '--all-pages', '--output-dir', outputDir]);
    const result = JSON.parse(rendered.stdout);
    expect(result).toMatchObject({ ok: true, pages: 5 });
    const outputs = result.outputs as string[];
    expect(outputs.map((output) => output.split('/').pop())).toEqual(['01-slide-5.png', '02-slide-1.png', '03-slide-2.png', '04-slide-3.png', '05-slide-4.png']);
    for (const output of outputs) {
      const png = await readFile(output);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1080]);
    }
  }, 90000);


});