import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument } from '../../src/editor/models/document';
import { SVG_SUPPORT_SUMMARY, exportDocumentToSvg, importSvgToElements } from '../../src/editor/models/svgDocument';

describe('SVG import/export subset', () => {
  it('publishes the initial supported subset and security boundaries', () => {
    expect(SVG_SUPPORT_SUMMARY).toContain('rect, circle, ellipse, line');
    expect(SVG_SUPPORT_SUMMARY).toContain('M/L/H/V/C/S/Q/T/A/Z vector paths');
    expect(SVG_SUPPORT_SUMMARY).toContain('single-style text');
    expect(SVG_SUPPORT_SUMMARY).toContain('groups');
    expect(SVG_SUPPORT_SUMMARY).toContain('translate/scale/rotate');
    expect(SVG_SUPPORT_SUMMARY).toContain('scripts');
    expect(SVG_SUPPORT_SUMMARY).toContain('external references');
  });

  it('round-trips exported shapes, text, groups and transforms as editable layers', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'SVG roundtrip'));
    expect(core.execute({ type: 'element.create', payload: { id: 'rect', type: 'rectangle', x: 20, y: 30, width: 100, height: 50, radius: 8, fill: '#FF0000', stroke: '#000000', strokeWidth: 2, rotation: 15 } }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'oval', type: 'ellipse', x: 150, y: 40, width: 80, height: 50, fill: '#00FF00' } }).ok).toBe(true);
    expect(core.execute({ type: 'element.group', payload: { ids: ['rect', 'oval'], groupId: 'art' } }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'copy', type: 'text', x: 30, y: 140, width: 180, height: 45, content: 'Xin chào', fontSize: 28, fontWeight: 700, color: '#123456' } }).ok).toBe(true);

    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported).toMatchObject({ ok: true });
    expect(exported.data?.svg).toContain('<svg');
    expect(exported.data?.svg).toContain('<g id="art"');
    expect(exported.data?.svg).toContain('transform="rotate(15 20 30)"');

    const beforeCount = core.getDocument().elements.length;
    const imported = core.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(imported).toMatchObject({ ok: true });
    expect(imported.data?.elementIds).toEqual(['svg_rect', 'svg_oval', 'svg_copy']);
    expect(imported.data?.warnings).toEqual([]);
    expect(core.getDocument().elements).toHaveLength(beforeCount + 3);

    const rect = core.getDocument().elements.find((element) => element.id === 'svg_rect');
    expect(rect).toMatchObject({ type: 'rectangle', x: 20, y: 30, rotation: 15, radius: 8, groupId: 'svg_art', fill: '#FF0000', strokeWidth: 2 });
    expect(rect?.width).toBeCloseTo(100, 4);
    const text = core.getDocument().elements.find((element) => element.id === 'svg_copy');
    expect(text).toMatchObject({ type: 'text', x: 30, y: 140, width: 180, height: 45, content: 'Xin chào', fontSize: 28, fontWeight: 700, color: '#123456' });

    expect(core.execute({ type: 'element.update', payload: { id: 'svg_rect', x: 44, fill: '#0000FF' } }).ok).toBe(true);
    expect(core.execute({ type: 'element.update', payload: { id: 'svg_copy', content: 'Đã sửa' } }).ok).toBe(true);
    expect(core.getDocument().elements.find((element) => element.id === 'svg_rect')).toMatchObject({ x: 44, fill: '#0000FF' });
    expect(core.getDocument().elements.find((element) => element.id === 'svg_copy')).toMatchObject({ content: 'Đã sửa' });

    const reopened = parseDocument(serializeDocument(core.getDocument()));
    expect(reopened.elements.find((element) => element.id === 'svg_rect')).toMatchObject({ type: 'rectangle', groupId: 'svg_art' });
    expect(core.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(core.execute({ type: 'history.redo' }).ok).toBe(true);
  });

  it('round-trips component linkage and design-token metadata through SVG', () => {
    const core = new EditorCore(createEmptyDocument(300, 200, 'SVG design system'));
    expect(core.execute({ type: 'element.create', payload: { id: 'card', type: 'rectangle', x: 20, y: 20, width: 100, height: 70, fill: '#FFFFFF' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.upsert', payload: { id: 'color.brand', type: 'color', value: '#2563EB' } }).ok).toBe(true);
    expect(core.execute({ type: 'token.apply', payload: { id: 'card', tokenId: 'color.brand', target: 'fill' } }).ok).toBe(true);
    expect(core.execute({ type: 'component.create', payload: { id: 'component_card', elementIds: ['card'] } }).ok).toBe(true);

    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.ok).toBe(true);
    expect(exported.data?.warnings.join('\n')).not.toContain('component-instance metadata');
    expect(exported.data?.svg).toContain('fill="#2563EB"');
    expect(exported.data?.svg).toContain('data-wriven-fill-token="color.brand"');
    expect(exported.data?.svg).toContain('data-wriven-component-id="component_card"');
    expect(exported.data?.svg).toContain('data-wriven-tokens=');
    expect(exported.data?.svg).toContain('data-wriven-components=');

    const target = new EditorCore(createEmptyDocument(300, 200, 'SVG design system target'));
    const imported = target.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(imported.ok).toBe(true);
    // Token definition and component definition restored.
    expect(target.getDocument().tokens).toHaveLength(1);
    expect(target.getDocument().tokens[0]).toMatchObject({ id: 'color.brand', type: 'color' });
    expect(target.getDocument().components).toHaveLength(1);
    expect(target.getDocument().components[0].id).toBe('component_card');
    // Element linkage restored on the imported layer.
    const card = target.getDocument().elements.find((element) => element.id === 'svg_card');
    expect(card).toMatchObject({ fill: '#2563EB', fillTokenId: 'color.brand', componentId: 'component_card' });
    expect(card?.componentNodeId).toBeTruthy();
    // Imported document passes strict validation.
    expect(() => parseDocument(serializeDocument(target.getDocument()))).not.toThrow();
  });

  it('drops dangling token and component references with warnings instead of corrupting the document', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" data-wriven-version="1"><rect id="ghost" x="10" y="10" width="50" height="30" fill="#FF0000" data-wriven-fill-token="missing.token" data-wriven-component-id="missing_component" data-wriven-component-node="n1"/></svg>`;
    const core = new EditorCore(createEmptyDocument(200, 150, 'Dangling'));
    const result = core.execute<{ warnings: string[] }>({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(true);
    const element = core.getDocument().elements.find((item) => item.id === 'svg_ghost');
    expect(element).toBeTruthy();
    expect(element?.fillTokenId).toBeUndefined();
    expect(element?.componentId).toBeUndefined();
    expect(result.data?.warnings.join('\n')).toContain('missing token');
    expect(result.data?.warnings.join('\n')).toContain('missing component');
    expect(() => parseDocument(serializeDocument(core.getDocument()))).not.toThrow();
  });

  it('round-trips auto-layout frames with remapped children through SVG metadata', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'SVG auto layout'));
    expect(core.execute({ type: 'element.create', payload: { id: 'title', type: 'text', x: 40, y: 40, width: 180, height: 40, content: 'Editable child' } }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'cta', type: 'rectangle', x: 40, y: 100, width: 100, height: 42 } }).ok).toBe(true);
    expect(core.execute({ type: 'layout.apply', payload: { id: 'layout_main', childIds: ['title', 'cta'], padding: 16, gap: 10 } }).ok).toBe(true);
    expect(core.execute({ type: 'layout.setChildren', payload: { id: 'layout_main', children: [
      { id: 'title', mainAxis: 'fill', crossAxis: 'start' },
      { id: 'cta', mainAxis: 'fixed', crossAxis: 'center' },
    ] } }).ok).toBe(true);

    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.ok).toBe(true);
    expect(exported.data?.warnings.join('\n')).not.toContain('persistent auto-layout containers');
    expect(exported.data?.svg).toContain('id="layout_main"');
    expect(exported.data?.svg).toContain('data-wriven-layout="true"');
    expect(exported.data?.svg).toContain('id="title"');

    const target = new EditorCore(createEmptyDocument(400, 300, 'SVG auto layout target'));
    const imported = target.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(imported.ok).toBe(true);
    expect(imported.data?.elementIds).toEqual(['svg_layout_main', 'svg_title', 'svg_cta']);

    const layout = target.getDocument().elements.find((element) => element.id === 'svg_layout_main');
    expect(layout).toBeTruthy();
    expect(layout?.type).toBe('layout');
    if (layout?.type === 'layout') {
      expect(layout.direction).toBe('vertical');
      expect(layout.gap).toBe(10);
      expect(layout.padding).toEqual({ top: 16, right: 16, bottom: 16, left: 16 });
      // Children references remapped to sanitized import ids with constraints intact.
      expect(layout.children).toEqual([
        { id: 'svg_title', mainAxis: 'fill', crossAxis: 'start' },
        { id: 'svg_cta', mainAxis: 'fixed', crossAxis: 'center' },
      ]);
    }
    // Imported document passes strict validation (no dangling child references).
    expect(() => parseDocument(serializeDocument(target.getDocument()))).not.toThrow();
    // Imported layout remains fully editable: child updates reflow through the solver.
    expect(target.execute({ type: 'element.update', payload: { id: 'svg_title', content: 'Still editable' } }).ok).toBe(true);
    expect(target.execute({ type: 'layout.setChildren', payload: { id: 'svg_layout_main', children: [
      { id: 'svg_cta', mainAxis: 'fixed' },
      { id: 'svg_title', mainAxis: 'fill' },
    ] } }).ok).toBe(true);
  });

  it('imports generic SVG group transforms into semantic editable geometry', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'Generic SVG'));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(40 20)"><rect id="box" x="10" y="10" width="50" height="30" fill="rgb(255, 0, 0)"/><circle id="dot" cx="100" cy="80" r="10" fill="blue"/></g></svg>`;
    const result = core.execute<{ elementIds: string[] }>({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(true);
    const box = core.getDocument().elements.find((element) => element.id === 'svg_box');
    const dot = core.getDocument().elements.find((element) => element.id === 'svg_dot');
    expect(box).toMatchObject({ type: 'rectangle', x: 50, y: 30, width: 50, height: 30, fill: '#FF0000' });
    expect(box?.groupId).toBe(dot?.groupId);
    expect(dot).toMatchObject({ type: 'ellipse', x: 130, y: 90, width: 20, height: 20, fill: '#0000FF' });
  });

  it('applies viewBox aspect-ratio mapping, visibility, metadata and negative-slope lines', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'SVG details'));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 100"><rect id="box" x="10" y="10" width="20" height="20" visibility="hidden"/><line id="diag" x1="80" y1="30" x2="90" y2="10" stroke="black"/></svg>`;
    const result = core.execute<{ warnings: string[] }>({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(true);
    expect(result.data?.warnings).toEqual([]);
    expect(core.getDocument().elements.find((element) => element.id === 'svg_box')).toMatchObject({ x: 60, y: 10, width: 20, height: 20, visible: false });
    expect(core.getDocument().elements.find((element) => element.id === 'svg_diag')).toMatchObject({ type: 'line', flipY: true });
  });

  it('restores Wriven background metadata on exported SVG import', () => {
    const core = new EditorCore(createEmptyDocument(200, 100, 'Background'));
    expect(core.execute({ type: 'document.background', payload: { color: '#112233' } }).ok).toBe(true);
    expect(core.execute({ type: 'element.create', payload: { id: 'box', type: 'rectangle', x: 5, y: 5, width: 20, height: 20 } }).ok).toBe(true);
    const exported = core.execute<{ svg: string }>({ type: 'svg.export', payload: {} });
    const target = new EditorCore(createEmptyDocument(200, 100, 'Target'));
    const imported = target.execute({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(imported.ok).toBe(true);
    expect(target.getDocument().background).toBe('#FFFFFF');
    expect(target.getDocument().pages.find((page) => page.id === target.getDocument().activePageId)?.background).toBe('#112233');
  });

  it('uses SVG paint defaults, round-trips letter spacing and warns for unsupported transform functions', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'SVG details 2'));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><rect id="plain" x="1" y="1" width="10" height="10"/><text id="spaced" x="20" y="40" font-size="20" letter-spacing="2">ABC</text><rect id="skewed" x="50" y="50" width="10" height="10" transform="skewX(20)"/></svg>`;
    const result = core.execute<{ warnings: string[] }>({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(true);
    expect(core.getDocument().elements.find((element) => element.id === 'svg_plain')).toMatchObject({ fill: '#000000', strokeWidth: 0 });
    expect(core.getDocument().elements.find((element) => element.id === 'svg_spaced')).toMatchObject({ letterSpacing: 2 });
    expect(result.data?.warnings.join('\n')).toContain('unsupported transform function "skewX" ignored');
  });

  it('warns for unsupported elements and attributes instead of silently pretending support', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'Warnings'));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><rect id="box" x="1" y="2" width="20" height="10" stroke-dasharray="2 2"/><path d="M0 0Q10 10 20 0"/><image href="data:image/png;base64,AAAA"/></svg>`;
    const result = core.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(true);
    expect(result.data?.elementIds.length).toBe(3); // rect + quadratic path (#32) + embedded image (#58)
    expect(result.data?.warnings.join('\n')).toContain('unsupported rect attribute "stroke-dasharray" ignored');
    expect(result.data?.warnings.join('\n')).not.toContain('SVG path command Q is outside');
    expect(result.data?.warnings.join('\n')).not.toContain('unsupported SVG element <image> skipped'); // images supported since #58
  });

  it.each([
    ['script element', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>', 'script'],
    ['foreignObject element', '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject><rect width="10" height="10"/></svg>', 'foreignobject'],
    ['event handler', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" onload="alert(1)"/></svg>', 'event handler'],
    ['external href', '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>', 'external reference'],
    ['external paint url', '<svg xmlns="https://www.w3.org/2000/svg"><rect width="10" height="10" fill="url(https://evil.example/p.svg#x)"/></svg>', 'external paint'],
    ['external stylesheet content', '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x.css)</style><rect width="10" height="10"/></svg>', 'external or script reference'],
    ['doctype/entity', '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>', 'doctype/entity'],
  ])('blocks unsafe SVG input: %s', (_label, svg, message) => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'Unsafe'));
    const before = core.getDocument();
    const result = core.execute({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(false);
    expect(result.error).toContain(message);
    expect(core.getDocument()).toEqual(before);
  });

  it('is atomic when imported semantic elements fail document validation', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'Atomic'));
    const before = core.getDocument();
    const result = core.execute({ type: 'svg.import', payload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>', scale: -1 } });
    expect(result.ok).toBe(false);
    expect(core.getDocument()).toEqual(before);
  });
});

describe('SVG fidelity expansion (#32)', () => {
  it('imports polygon and polyline as vector elements', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <polygon id="tri" points="10,10 110,10 60,100" fill="#FF0000"/>
      <polyline id="zig" points="10,120 60,150 110,120 160,150" fill="none" stroke="#0000FF" stroke-width="2"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const tri = result.elements.find((element) => element.id === 'svg_tri');
    const zig = result.elements.find((element) => element.id === 'svg_zig');
    expect(tri?.type).toBe('vector');
    expect(zig?.type).toBe('vector');
    if (tri?.type === 'vector') {
      expect(tri.closed).toBe(true);
      expect(tri.points.length).toBe(3);
      expect(tri.fill).toBe('#FF0000');
    }
    if (zig?.type === 'vector') {
      expect(zig.closed).toBe(false);
      expect(zig.points.length).toBe(4);
      expect(zig.strokeWidth).toBe(2);
    }
    expect(result.warnings.filter((warning) => warning.includes('skipped')).length).toBe(0);
  });

  it('imports extended path commands H/V/Q/T/S with correct geometry', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <path id="hv" d="M 10 10 H 110 V 60 H 10 Z" fill="#00FF00"/>
      <path id="curve" d="M 10 150 Q 60 100 110 150 T 210 150" fill="none" stroke="#111111" stroke-width="2"/>
      <path id="smooth" d="M 10 180 C 30 160 50 160 70 180 S 110 200 130 180" fill="none" stroke="#111111"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const hv = result.elements.find((element) => element.id === 'svg_hv');
    expect(hv?.type).toBe('vector');
    // H/V rectangle: 100 wide, 50 tall
    expect(hv?.width).toBeCloseTo(100, 0);
    expect(hv?.height).toBeCloseTo(50, 0);
    const curve = result.elements.find((element) => element.id === 'svg_curve');
    expect(curve?.type).toBe('vector');
    // quadratic segments are converted to cubic — control points exist
    if (curve?.type === 'vector') {
      expect(curve.points.some((point) => point.inX !== undefined || point.outX !== undefined)).toBe(true);
    }
    const smooth = result.elements.find((element) => element.id === 'svg_smooth');
    expect(smooth?.type).toBe('vector');
    expect(result.warnings.filter((warning) => warning.includes('path command') || warning.includes('vector subset')).length).toBe(0);
  });

  it('converts arc commands to cubic Bézier segments (#58)', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <path id="arc" d="M 10 10 A 30 30 0 0 1 50 50" fill="#FF0000"/>
      <path id="circ" d="M 60 100 A 40 40 0 1 0 140 100 A 40 40 0 1 0 60 100" fill="#00FF00"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const arc = result.elements.find((element) => element.id === 'svg_arc');
    expect(arc).toBeDefined();
    expect(arc?.type).toBe('vector');
    expect(result.warnings.some((warning) => warning.includes('arc command'))).toBe(false);
    // full circle from two relative arcs: exact 80x80 bbox
    const circ = result.elements.find((element) => element.id === 'svg_circ');
    expect(circ).toBeDefined();
    expect(circ?.width).toBeCloseTo(80, 1);
    expect(circ?.height).toBeCloseTo(80, 1);
    if (circ?.type === 'vector') { expect(circ.closed).toBe(true); expect(circ.points.length).toBeGreaterThanOrEqual(4); } // SVG fill semantics implicitly close subpaths returning to start
  });

  it('round-trips rich text style ranges as tspans and imports third-party tspans (#60)', () => {
    const core = new EditorCore(createEmptyDocument(400, 200, 'Tspans'));
    expect(core.execute({
      type: 'element.create',
      payload: { id: 'txt', type: 'text', x: 20, y: 20, width: 300, height: 50, content: 'Hello beautiful world', fontSize: 24, color: '#111111' },
    }).ok).toBe(true);
    expect(core.execute({ type: 'text.format', payload: { id: 'txt', start: 6, end: 15, style: { color: '#FF0000', fontWeight: 700, underline: true } } }).ok).toBe(true);
    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.data?.svg).toContain('<tspan');
    expect(exported.data?.warnings).toEqual([]);
    const target = new EditorCore(createEmptyDocument(400, 200, 'Tspans round-trip'));
    const reimported = target.execute<{ warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(reimported.data?.warnings).toEqual([]);
    const copy = target.getDocument().elements.find((element) => element.type === 'text');
    expect(copy && 'content' in copy ? copy.content : '').toBe('Hello beautiful world');
    expect(copy && 'styleRanges' in copy ? copy.styleRanges : []).toEqual([
      { start: 6, end: 15, style: expect.objectContaining({ color: '#FF0000', fontWeight: 700, underline: true }) },
    ]);
    // third-party tspans map to correct character offsets
    const external = `<svg xmlns="http://www.w3.org/2000/svg"><text x="10" y="40" font-size="20" fill="#000000">Plain <tspan fill="#0000FF" font-weight="700">blue bold</tspan> end</text></svg>`;
    const third = target.execute<{ warnings: string[] }>({ type: 'svg.import', payload: { svg: external } });
    expect(third.data?.warnings).toEqual([]);
    const ext = target.getDocument().elements.filter((element) => element.type === 'text').pop();
    expect(ext && 'styleRanges' in ext ? ext.styleRanges : []).toEqual([
      { start: 6, end: 15, style: expect.objectContaining({ color: '#0000FF', fontWeight: 700 }) },
    ]);
  });

  it('round-trips flips and rotation exactly with native transform parity (#59)', () => {
    const core = new EditorCore(createEmptyDocument(300, 200, 'Flips'));
    expect(core.execute({
      type: 'element.create',
      payload: { id: 'shape', type: 'rectangle', x: 40, y: 40, width: 100, height: 80, fill: '#3366FF', flipX: true, rotation: 15 },
    }).ok).toBe(true);
    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.data?.warnings).toEqual([]);
    expect(exported.data?.svg).toContain('scale(-1 1)'); // native external-viewer parity
    const target = new EditorCore(createEmptyDocument(300, 200, 'Flips round-trip'));
    const reimported = target.execute<{ warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(reimported.data?.warnings).toEqual([]);
    const copy = target.getDocument().elements.find((element) => element.type === 'rectangle');
    expect(copy).toMatchObject({ x: 40, y: 40, width: 100, height: 80, flipX: true, rotation: 15 });
  });

  it('round-trips shadows exactly and exports native feDropShadow filters (#59)', () => {
    const core = new EditorCore(createEmptyDocument(300, 200, 'Shadows'));
    expect(core.execute({
      type: 'element.create',
      payload: { id: 'box', type: 'rectangle', x: 40, y: 40, width: 100, height: 80, fill: '#3366FF', shadow: { color: '#102030', opacity: 0.5, blur: 10, offsetX: 4, offsetY: 8 } },
    }).ok).toBe(true);
    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.data?.warnings).toEqual([]);
    expect(exported.data?.svg).toContain('<feDropShadow');
    expect(exported.data?.svg).toContain('stdDeviation="5"'); // blur/2 approximation for native viewers
    const target = new EditorCore(createEmptyDocument(300, 200, 'Shadows round-trip'));
    const reimported = target.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(reimported.ok).toBe(true);
    expect(reimported.data?.warnings).toEqual([]);
    const copy = target.getDocument().elements.find((element) => element.type === 'rectangle');
    expect(copy?.shadow).toEqual({ color: '#102030', opacity: 0.5, blur: 10, offsetX: 4, offsetY: 8 });
  });

  it('round-trips embedded bitmap images with editable crop/pan metadata (#58)', () => {
    const core = new EditorCore(createEmptyDocument(300, 200, 'Images'));
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const imported = core.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: `<svg xmlns="http://www.w3.org/2000/svg"><image id="pic" x="20" y="30" width="100" height="80" href="${png}"/></svg>` } });
    expect(imported.ok).toBe(true);
    expect(core.getDocument().assets).toHaveLength(1);
    const image = core.getDocument().elements.find((element) => element.type === 'image');
    expect(image).toMatchObject({ x: 20, y: 30, width: 100, height: 80 });
    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.data?.svg).toContain('<image');
    expect(exported.data?.svg).toContain(png.slice(0, 60));
    const target = new EditorCore(createEmptyDocument(300, 200, 'Images round-trip'));
    const reimported = target.execute<{ elementIds: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(reimported.ok).toBe(true);
    const copy = target.getDocument().elements.find((element) => element.type === 'image');
    expect(copy).toMatchObject({ x: 20, y: 30, width: 100, height: 80 });
    expect(target.getDocument().assets).toHaveLength(1);
    // non-data hrefs stay blocked by the security scanner
    const blocked = target.execute({ type: 'svg.import', payload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>' } });
    expect(blocked.ok).toBe(false);
  });
  it('round-trips gradients exactly through export and import', () => {
    const core = new EditorCore(createEmptyDocument(400, 300, 'Gradient roundtrip'));
    expect(core.execute({
      type: 'element.create',
      payload: {
        id: 'grad_rect', type: 'rectangle', x: 40, y: 40, width: 200, height: 120,
        gradient: { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#6366F1', opacity: 1 }, { offset: 0.5, color: '#EC4899', opacity: 0.8 }, { offset: 1, color: '#F59E0B', opacity: 1 }] },
      },
    }).ok).toBe(true);
    expect(core.execute({
      type: 'element.create',
      payload: {
        id: 'grad_circle', type: 'ellipse', x: 100, y: 180, width: 100, height: 100,
        gradient: { type: 'radial', centerX: 0.3, centerY: 0.7, radius: 0.8, stops: [{ offset: 0, color: '#FFFFFF', opacity: 1 }, { offset: 1, color: '#000000', opacity: 1 }] },
      },
    }).ok).toBe(true);
    const exported = exportDocumentToSvg(core.getDocument());
    // native gradient defs present for external viewers
    expect(exported.svg).toContain('<linearGradient');
    expect(exported.svg).toContain('<radialGradient');
    expect(exported.svg).toContain('url(#wriven-gradient-grad_rect)');
    expect(exported.warnings.filter((warning) => warning.includes('gradient')).length).toBe(0);
    const imported = importSvgToElements(exported.svg, { pageId: 'page_1' });
    const rect = imported.elements.find((element) => element.id === 'svg_grad_rect');
    const circle = imported.elements.find((element) => element.id === 'svg_grad_circle');
    expect(rect && 'gradient' in rect && rect.gradient).toBeTruthy();
    if (rect && 'gradient' in rect && rect.gradient?.type === 'linear') {
      expect(rect.gradient.angle).toBeCloseTo(45, 1);
      expect(rect.gradient.stops.length).toBe(3);
      expect(rect.gradient.stops[1]?.opacity).toBeCloseTo(0.8, 2);
    }
    if (circle && 'gradient' in circle && circle.gradient?.type === 'radial') {
      expect(circle.gradient.centerX).toBeCloseTo(0.3, 2);
      expect(circle.gradient.centerY).toBeCloseTo(0.7, 2);
      expect(circle.gradient.radius).toBeCloseTo(0.8, 2);
    } else {
      throw new Error('radial gradient not restored');
    }
  });

  it('imports third-party native SVG gradients approximately', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#87CEEB"/>
          <stop offset="1" stop-color="#000080"/>
        </linearGradient>
      </defs>
      <rect id="skybox" x="10" y="10" width="180" height="80" fill="url(#sky)"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const box = result.elements.find((element) => element.id === 'svg_skybox');
    expect(box && 'gradient' in box && box.gradient?.type).toBe('linear');
    if (box && 'gradient' in box && box.gradient?.type === 'linear') {
      expect(box.gradient.angle).toBeCloseTo(90, 0);
      expect(box.gradient.stops[0]?.color).toBe('#87CEEB');
      expect(box.gradient.stops[1]?.color).toBe('#000080');
    }
  });
});

describe('SVG clipPath / vector masks (#61)', () => {
  const triangleMask = {
    type: 'vector' as const,
    closed: true,
    points: [
      { x: 0.5, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
  };

  it('exports vector masks as objectBoundingBox clipPath and round-trips exactly', () => {
    const core = new EditorCore(createEmptyDocument());
    expect(core.execute({
      type: 'element.create',
      payload: { id: 'clip_shape', type: 'rectangle', x: 40, y: 60, width: 200, height: 100, fill: '#FF0000', mask: triangleMask },
    }).ok).toBe(true);
    const exported = exportDocumentToSvg(core.getDocument());
    expect(exported.svg).toContain('<clipPath id="wriven-clip-clip_shape" clipPathUnits="objectBoundingBox">');
    expect(exported.svg).toContain('clip-path="url(#wriven-clip-clip_shape)"');
    expect(exported.svg).toContain('data-wriven-mask=');
    const imported = importSvgToElements(exported.svg, { pageId: 'page_1' });
    const shape = imported.elements.find((element) => element.id === 'svg_clip_shape');
    expect(shape?.mask).toBeTruthy();
    expect(shape?.mask?.type).toBe('vector');
    if (shape?.mask?.type === 'vector') {
      expect(shape.mask.points.length).toBe(3);
      expect(shape.mask.points[0]?.x).toBeCloseTo(0.5, 3);
      expect(shape.mask.points[0]?.y).toBeCloseTo(0, 3);
      expect(shape.mask.closed).toBe(true);
    }
  });

  it('round-trips rectangle and ellipse masks exactly', () => {
    const core = new EditorCore(createEmptyDocument());
    core.execute({ type: 'element.create', payload: { id: 'mrect', type: 'rectangle', x: 0, y: 0, width: 100, height: 80, mask: { type: 'rectangle', radius: 12 } } });
    core.execute({ type: 'element.create', payload: { id: 'mtext', type: 'text', x: 0, y: 200, width: 200, height: 40, content: 'clipped', mask: { type: 'ellipse' } } });
    const exported = exportDocumentToSvg(core.getDocument());
    const imported = importSvgToElements(exported.svg, { pageId: 'page_1' });
    const rect = imported.elements.find((element) => element.id === 'svg_mrect');
    const text = imported.elements.find((element) => element.id === 'svg_mtext');
    expect(rect?.mask).toMatchObject({ type: 'rectangle', radius: 12 });
    expect(text?.mask).toMatchObject({ type: 'ellipse' });
  });

  it('imports third-party userSpaceOnUse rect clipPath as normalized vector mask', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
      <defs>
        <clipPath id="half" clipPathUnits="userSpaceOnUse">
          <rect x="100" y="50" width="100" height="100"/>
        </clipPath>
      </defs>
      <rect id="clipped" x="100" y="50" width="200" height="100" fill="#00FF00" clip-path="url(#half)"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const shape = result.elements.find((element) => element.id === 'svg_clipped');
    expect(shape?.mask?.type).toBe('vector');
    if (shape?.mask?.type === 'vector') {
      // clip rect covers left half of the element: x 0..0.5, y 0..1
      const xs = shape.mask.points.map((point) => point.x);
      const ys = shape.mask.points.map((point) => point.y);
      expect(Math.min(...xs)).toBeCloseTo(0, 2);
      expect(Math.max(...xs)).toBeCloseTo(0.5, 2);
      expect(Math.min(...ys)).toBeCloseTo(0, 2);
      expect(Math.max(...ys)).toBeCloseTo(1, 2);
    }
  });

  it('imports full-box objectBoundingBox circle clip as semantic ellipse mask', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
      <defs>
        <clipPath id="circleclip">
          <circle cx="0.5" cy="0.5" r="0.5"/>
        </clipPath>
      </defs>
      <rect id="dot" x="10" y="10" width="100" height="100" fill="#0000FF" clip-path="url(#circleclip)"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const shape = result.elements.find((element) => element.id === 'svg_dot');
    expect(shape?.mask).toMatchObject({ type: 'ellipse' });
  });

  it('imports partial objectBoundingBox rect clip as normalized vector mask', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
      <defs>
        <clipPath id="quarter">
          <rect x="0.25" y="0" width="0.75" height="1"/>
        </clipPath>
      </defs>
      <rect id="partial" x="0" y="0" width="200" height="100" fill="#FF00FF" clip-path="url(#quarter)"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const shape = result.elements.find((element) => element.id === 'svg_partial');
    expect(shape?.mask?.type).toBe('vector');
    if (shape?.mask?.type === 'vector') {
      const xs = shape.mask.points.map((point) => point.x);
      expect(Math.min(...xs)).toBeCloseTo(0.25, 2);
      expect(Math.max(...xs)).toBeCloseTo(1, 2);
    }
  });

  it('warns and ignores unresolvable clip-path references without blocking import', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
      <rect id="broken" x="0" y="0" width="50" height="50" fill="#123456" clip-path="url(#missing)"/>
    </svg>`;
    const result = importSvgToElements(svg, { pageId: 'page_1' });
    const shape = result.elements.find((element) => element.id === 'svg_broken');
    expect(shape).toBeTruthy();
    expect(shape?.mask).toBeUndefined();
    expect(result.warnings.some((warning) => warning.includes('clip-path reference'))).toBe(true);
  });
});
