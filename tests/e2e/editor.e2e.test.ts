import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, serializeDocument } from '../../src/editor/models/document';
import { startCloudServer, type CloudServerHandle } from '../../src/server/cloudServer';
import { renderDocumentImage } from '../../src/editor/services/HeadlessDesignService';

const PORT = 5199;
const URL = `http://127.0.0.1:${PORT}`;

let server: ViteDevServer;
let cloudServer: CloudServerHandle;
let cloudDirectory: string;
let browser: Browser;

async function createEditorPage(targetUrl = URL): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('close', () => {
    if (errors.length) throw new Error(`Browser errors: ${errors.join('\n')}`);
  });
  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('.upper-canvas');
  await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
  await page.waitForTimeout(500);
  return page;
}

async function documentState(page: Page): Promise<any> {
  return page.evaluate(() => (window as any).wrivenStudio.getDocument());
}

async function sceneToClient(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.upper-canvas') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const zoomControl = document.querySelector('.zoom-value');
    const zoom = Number(zoomControl?.getAttribute('data-zoom') ?? Number.parseFloat(zoomControl?.textContent ?? '100') / 100);
    const doc = (window as any).wrivenStudio.getDocument();
    const activePage = doc.pages.find((item) => item.id === doc.activePageId) ?? doc.pages[0];
    const frameWidth = activePage?.width ?? doc.width;
    const frameHeight = activePage?.height ?? doc.height;
    const panX = (rect.width - frameWidth * zoom) / 2;
    const panY = (rect.height - frameHeight * zoom) / 2;
    return { x: rect.left + panX + x * zoom, y: rect.top + panY + y * zoom };
  }, { x, y });
}

async function clickScene(page: Page, x: number, y: number): Promise<void> {
  const point = await sceneToClient(page, x, y);
  await page.mouse.click(point.x, point.y);
}

async function dragScene(page: Page, from: { x: number; y: number }, delta: { x: number; y: number }): Promise<void> {
  const start = await sceneToClient(page, from.x, from.y);
  const zoomAttribute = await page.locator('.zoom-value').getAttribute('data-zoom');
  const zoomText = await page.locator('.zoom-value').textContent();
  const zoom = Number(zoomAttribute ?? Number.parseFloat(zoomText ?? '100') / 100);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + delta.x * zoom, start.y + delta.y * zoom, { steps: 8 });
  await page.mouse.up();
}

async function addShape(page: Page, tool: 'Rectangle' | 'Ellipse', x: number, y: number): Promise<string> {
  const before = (await documentState(page)).elements.length;
  await page.getByTitle(`${tool} (${tool === 'Rectangle' ? 'R' : 'O'})`).click();
  await clickScene(page, x, y);
  await page.waitForFunction((count) => (window as any).wrivenStudio.getDocument().elements.length === count + 1, before);
  const doc = await documentState(page);
  return doc.elements.at(-1).id;
}

function elementById(doc: any, id: string): any {
  return doc.elements.find((element: any) => element.id === id);
}

beforeAll(async () => {
  cloudDirectory = await mkdtemp(join(tmpdir(), 'wriven-e2e-cloud-'));
  cloudServer = await startCloudServer({ port: 4179, dataDir: cloudDirectory, disableRateLimit: true });
  server = await createServer({ server: { port: PORT, strictPort: true } });
  await server.listen();
  browser = await chromium.launch({ headless: true });
}, 30000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  await cloudServer?.close();
  await rm(cloudDirectory, { recursive: true, force: true });
});

describe('Wriven Studio browser regression', () => {

  it('matches browser and headless rendering for Vietnamese overflow text', async () => {
    const core = new EditorCore(createEmptyDocument(220, 120, 'Render parity regression'));
    const created = core.execute({
      type: 'element.create',
      payload: {
        id: 'vietnamese_overflow',
        type: 'text',
        content: 'Thiết kế tiếng Việt với dòng chữ dài để kiểm tra tràn chiều cao',
        x: 10,
        y: 10,
        width: 100,
        height: 32,
        fontSize: 16,
        fontWeight: 600,
        lineHeight: 1.15,
        color: '#111827',
      },
    });
    expect(created.ok).toBe(true);
    const document = core.getDocument();
    const page = await createEditorPage();
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, document);
    await page.waitForTimeout(300);
    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(document, 'png', 1);
    await page.evaluate(({ browserDataUrl, headlessBase64 }) => {
      (window as any).__parityBrowserDataUrl = browserDataUrl;
      (window as any).__parityHeadlessDataUrl = `data:image/png;base64,${headlessBase64}`;
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    const comparison = await page.evaluate(`(async () => {
      const decode = async (dataUrl) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(window.__parityBrowserDataUrl),
        decode(window.__parityHeadlessDataUrl),
      ]);
      let changed = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
      }
      let overflowInkPixels = 0;
      for (let y = 43; y < 100; y += 1) {
        for (let x = 10; x < 110; x += 1) {
          const index = (y * browserImage.width + x) * 4;
          if (browserImage.data[index] < 150 && browserImage.data[index + 1] < 150 && browserImage.data[index + 2] < 170) overflowInkPixels += 1;
        }
      }
      return {
        width: browserImage.width,
        height: browserImage.height,
        changed,
        changedRatio: changed / (browserImage.width * browserImage.height),
        overflowInkPixels,
      };
    })()`);
    expect(comparison).toMatchObject({ width: 220, height: 120 });
    expect(comparison.changedRatio).toBeLessThanOrEqual(0.005);
    expect(comparison.overflowInkPixels).toBeGreaterThan(10);
    await page.context().close();
  }, 30000);


  it('exports PNG and JPEG through the lazy export chunk', async () => {
    const page = await createEditorPage();
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTitle('Export PNG').click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/@1x\.png$/);
    expect((await readFile(await pngDownload.path())).subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const [jpegDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTitle('Export JPEG').click(),
    ]);
    expect(jpegDownload.suggestedFilename()).toMatch(/@1x\.jpg$/);
    expect((await readFile(await jpegDownload.path())).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    await page.context().close();
  }, 15000);

  it('exports and imports editable SVG through the GUI with visible warnings and security blocking', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      for (const command of [
        { type: 'document.create', payload: { width: 300, height: 200, name: 'svg-gui-roundtrip' } },
        { type: 'element.create', payload: { id: 'box', type: 'rectangle', x: 20, y: 30, width: 90, height: 50, fill: '#FF0000', radius: 6, rotation: 10 } },
        { type: 'element.create', payload: { id: 'badge', type: 'ellipse', x: 130, y: 35, width: 55, height: 35, fill: '#00AAFF' } },
        { type: 'element.group', payload: { ids: ['box', 'badge'], groupId: 'shape_group' } },
        { type: 'element.create', payload: { id: 'caption', type: 'text', x: 24, y: 120, width: 160, height: 36, content: 'SVG editable', fontSize: 24, fontWeight: 700, color: '#111827' } },
      ]) {
        const result = api.execute(command);
        if (!result.ok) throw new Error(result.error);
      }
    });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTitle('Export editable SVG subset').click(),
    ]);
    const exportedPath = await download.path();
    const exportedSvg = await readFile(exportedPath, 'utf8');
    expect(exportedSvg).toContain('<g id="shape_group"');
    expect(exportedSvg).toContain('id="box"');
    expect(exportedSvg).toContain('transform="rotate(10 20 30)"');
    expect(exportedSvg).toContain('SVG editable');

    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.create', payload: { width: 300, height: 200, name: 'svg-import-target' } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.locator('input[accept="image/svg+xml,.svg"]').setInputFiles(exportedPath);
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.length === 3);
    let doc = await documentState(page);
    expect(elementById(doc, 'svg_box')).toMatchObject({ type: 'rectangle', x: 20, y: 30, rotation: 10, groupId: 'svg_shape_group', fill: '#FF0000' });
    expect(elementById(doc, 'svg_badge')).toMatchObject({ type: 'ellipse', groupId: 'svg_shape_group' });
    expect(elementById(doc, 'svg_caption')).toMatchObject({ type: 'text', content: 'SVG editable', fontWeight: 700 });

    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(doc, 'png', 1);
    const renderComparison = await page.evaluate(async ({ browserDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      let changed = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
      }
      return { width: browserImage.width, height: browserImage.height, changed, ratio: changed / (browserImage.width * browserImage.height) };
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    expect(renderComparison).toMatchObject({ width: 300, height: 200, changed: 0, ratio: 0 });

    const beforeDragX = elementById(doc, 'svg_box').x;
    await clickScene(page, 40, 45);
    await dragScene(page, { x: 40, y: 45 }, { x: 24, y: 12 });
    await page.waitForFunction((x) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'svg_box');
      return element && Math.abs(element.x - x) > 5;
    }, beforeDragX);
    doc = await documentState(page);
    expect(elementById(doc, 'svg_box').x).toBeGreaterThan(beforeDragX);

    await page.getByTitle('Save locally').click();
    await page.waitForFunction(() => document.body.textContent?.includes('Đã lưu'));
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForTimeout(500);
    doc = await documentState(page);
    expect(elementById(doc, 'svg_box')).toMatchObject({ type: 'rectangle', groupId: 'svg_shape_group' });
    expect(elementById(doc, 'svg_caption')).toMatchObject({ content: 'SVG editable' });

    const warningPath = join(cloudDirectory, 'warning.svg');
    await writeFile(warningPath, '<svg xmlns="http://www.w3.org/2000/svg"><rect id="dash" x="200" y="20" width="40" height="30" stroke-dasharray="2 2"/></svg>', 'utf8');
    const warningDialogPromise = page.waitForEvent('dialog', { timeout: 5000 });
    await page.locator('input[accept="image/svg+xml,.svg"]').setInputFiles(warningPath);
    const warningDialog = await warningDialogPromise;
    expect(warningDialog.message()).toContain('unsupported rect attribute "stroke-dasharray" ignored');
    await warningDialog.accept();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.id === 'svg_dash'));

    const maliciousPath = join(cloudDirectory, 'malicious.svg');
    await writeFile(maliciousPath, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>', 'utf8');
    const beforeBlockedCount = (await documentState(page)).elements.length;
    const blockedDialogPromise = page.waitForEvent('dialog', { timeout: 5000 });
    await page.locator('input[accept="image/svg+xml,.svg"]').setInputFiles(maliciousPath);
    const blockedDialog = await blockedDialogPromise;
    expect(blockedDialog.message()).toContain('SVG import blocked unsafe element: script');
    await blockedDialog.accept();
    expect((await documentState(page)).elements).toHaveLength(beforeBlockedCount);
    await page.context().close();
  }, 45000);

  it('edits vector nodes and handles through GUI, round-trips SVG, and preserves render parity', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.create', payload: { width: 320, height: 240, name: 'vector-gui-regression' } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.getByTitle('Vector (P)').click();
    await clickScene(page, 160, 120);
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.type === 'vector'));
    let doc = await documentState(page);
    const vector = doc.elements.find((element: any) => element.type === 'vector');
    expect(vector).toMatchObject({ type: 'vector', closed: true });
    expect(vector.points).toHaveLength(3);
    const initialPixelProbe = await page.evaluate(async () => {
      const dataUrl = await (window as any).wrivenStudio.exportPng(1);
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = window.document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const sample = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
      return { inside: sample(160, 150), outside: sample(10, 10), width: canvas.width, height: canvas.height };
    });
    expect(initialPixelProbe).toMatchObject({ width: 320, height: 240 });
    expect(initialPixelProbe.inside.slice(0, 3)).toEqual([139, 92, 246]);
    expect(initialPixelProbe.outside.slice(0, 3)).toEqual([255, 255, 255]);
    await page.getByRole('button', { name: 'Edit vector nodes' }).click();
    const vectorDialog = page.getByRole('dialog', { name: 'Edit vector nodes' });
    await vectorDialog.getByLabel('Node X', { exact: true }).fill('0.1');
    await vectorDialog.getByLabel('Node X', { exact: true }).press('Enter');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return Math.abs(element?.points?.[0]?.x - 0.1) < 0.001;
    }, vector.id);
    await vectorDialog.getByLabel('Out handle enabled', { exact: true }).click();
    await vectorDialog.getByLabel('Out handle enabled', { exact: true }).click();
    await vectorDialog.getByLabel('Out handle Y', { exact: true }).fill('-0.25');
    await vectorDialog.getByLabel('Out handle Y', { exact: true }).press('Enter');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return Math.abs((element?.points?.[0]?.outY ?? 0) + 0.25) < 0.001;
    }, vector.id);
    const negativeHandleProbe = await page.evaluate(async (id) => {
      const dataUrl = await (window as any).wrivenStudio.exportPng(1);
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = window.document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let minY = canvas.height;
      for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
          const offset = (y * canvas.width + x) * 4;
          if ((pixels[offset] < 245 || pixels[offset + 1] < 245 || pixels[offset + 2] < 245) && pixels[offset + 3] > 0) {
            minY = Math.min(minY, y);
          }
        }
      }
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return { minY, frameY: element.y };
    }, vector.id);
    expect(negativeHandleProbe.minY).toBeLessThan(negativeHandleProbe.frameY);

    await vectorDialog.getByRole('button', { name: 'Add node' }).click();
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.points?.length === 4;
    }, vector.id);
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.points?.length === 3;
    }, vector.id);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.points?.length === 4;
    }, vector.id);
    await vectorDialog.getByRole('button', { name: 'Delete node' }).click();
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.points?.length === 3;
    }, vector.id);
    await vectorDialog.getByLabel('Closed path', { exact: true }).click();
    doc = await documentState(page);
    const edited = elementById(doc, vector.id);
    expect(edited.closed).toBe(false);
    expect(edited.points[0]).toMatchObject({ x: 0.1, outY: -0.25 });
    await vectorDialog.getByLabel('Close vector node editor').click();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTitle('Export editable SVG subset').click(),
    ]);
    const exportedPath = await download.path();
    const exportedSvg = await readFile(exportedPath, 'utf8');
    expect(exportedSvg).toContain('<path');
    expect(exportedSvg).toContain('data-wriven-vector="true"');
    expect(exportedSvg).toContain('&quot;outY&quot;:-0.25');

    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.create', payload: { width: 320, height: 240, name: 'vector-svg-target' } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.locator('input[accept="image/svg+xml,.svg"]').setInputFiles(exportedPath);
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.type === 'vector'));
    doc = await documentState(page);
    const imported = doc.elements.find((element: any) => element.type === 'vector');
    expect(imported.points).toEqual(edited.points);
    expect(imported.closed).toBe(false);

    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(doc, 'png', 1);
    const comparison = await page.evaluate(async ({ browserDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      let changed = 0;
      let ink = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
        if (browserImage.data[index] < 245 || browserImage.data[index + 1] < 245 || browserImage.data[index + 2] < 245) ink += 1;
      }
      return { width: browserImage.width, height: browserImage.height, changed, ink };
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    expect(comparison).toMatchObject({ width: 320, height: 240, changed: 0 });
    expect(comparison.ink).toBeGreaterThan(100);
    await page.context().close();
  }, 40000);

  it('dirty-renders overlap delete, undo and drag without ghosts', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      api.execute({ type: 'document.create', payload: { width: 1080, height: 1080, name: 'dirty renderer regression' } });
      for (const [id, x, y, fill] of [['blue', 100, 100, '#0000ff'], ['red', 200, 200, '#ff0000']] as const) {
        const result = api.execute({ type: 'element.create', payload: { id, type: 'rectangle', x, y, width: 200, height: 200, fill, stroke: '#000000', strokeWidth: 0 } });
        if (!result.ok) throw new Error(result.error);
      }
    });
    await page.waitForTimeout(250);
    const countColors = () => page.evaluate(() => {
      const canvas = document.querySelector('canvas.lower-canvas') as HTMLCanvasElement;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let red = 0;
      let blue = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] > 240 && data[index + 1] < 20 && data[index + 2] < 20) red += 1;
        else if (data[index + 2] > 240 && data[index] < 20 && data[index + 1] < 20) blue += 1;
      }
      return { red, blue };
    });

    const initial = await countColors();
    expect(initial.red).toBeGreaterThan(1000);
    expect(initial.blue).toBeGreaterThan(1000);
    await page.evaluate(() => {
      (window as any).wrivenStudio.execute({ type: 'element.delete', payload: { id: 'red' } });
    });
    await page.waitForTimeout(120);
    const afterDelete = await countColors();
    expect(afterDelete.red).toBe(0);
    expect(afterDelete.blue).toBeGreaterThan(initial.blue * 1.15);
    await page.evaluate(() => (window as any).wrivenStudio.undo());
    await page.waitForTimeout(120);
    const afterUndo = await countColors();
    expect(afterUndo.red).toBeGreaterThan(initial.red * 0.9);
    expect(afterUndo.blue).toBeLessThan(afterDelete.blue * 0.9);

    const center = await sceneToClient(page, 300, 300);
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(center.x + step * 12, center.y + step * 5, { steps: 1 });
      await page.waitForTimeout(20);
    }
    const duringDrag = await countColors();
    expect(duringDrag.blue).toBeGreaterThan(initial.blue * 1.15);
    expect(duringDrag.red).toBeGreaterThan(initial.red * 0.75);
    expect(duringDrag.red).toBeLessThan(initial.red * 1.25);
    await page.mouse.up();
    await page.waitForFunction(() => {
      const red = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.id === 'red');
      return red && red.x > 240;
    });
    await page.close();
  }, 30000);

  it('keeps input aligned after wheel zoom preview commits', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      api.execute({ type: 'document.create', payload: { width: 1080, height: 1080, name: 'zoom input regression' } });
      const result = api.execute({ type: 'element.create', payload: { id: 'zoom_target', type: 'rectangle', x: 430, y: 430, width: 220, height: 220, fill: '#ff0000', stroke: '#000000', strokeWidth: 0 } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(250);
    const canvasBox = await page.locator('.upper-canvas').boundingBox();
    if (!canvasBox) throw new Error('Missing canvas');
    await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    for (let index = 0; index < 5; index += 1) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(20);
    }
    await page.waitForTimeout(220);
    const targetPoint = await page.evaluate(() => {
      const canvas = document.querySelector('canvas.lower-canvas') as HTMLCanvasElement;
      const rect = canvas.getBoundingClientRect();
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
          const index = (y * canvas.width + x) * 4;
          if (data[index] > 240 && data[index + 1] < 20 && data[index + 2] < 20) {
            sumX += x;
            sumY += y;
            count += 1;
          }
        }
      }
      if (!count) throw new Error('Zoom target is not visible');
      return {
        x: rect.left + (sumX / count) * (rect.width / canvas.width),
        y: rect.top + (sumY / count) * (rect.height / canvas.height),
      };
    });
    await page.mouse.click(targetPoint.x, targetPoint.y);
    await page.waitForFunction(() => document.querySelector('.properties-title span')?.textContent === 'rectangle');
    await page.close();
  }, 30000);

  it('avoids unauthorized cloud requests during anonymous bootstrap', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const cloudResponses: Array<{ path: string; status: number }> = [];
    const externalFontRequests: string[] = [];
    page.on('response', (response) => {
      const path = new globalThis.URL(response.url()).pathname;
      if (path.startsWith('/api/')) cloudResponses.push({ path, status: response.status() });
    });
    page.on('request', (request) => {
      const host = new globalThis.URL(request.url()).host;
      if (host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com') externalFontRequests.push(request.url());
    });
    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForTimeout(500);
    expect(cloudResponses.find((item) => item.path === '/api/auth/me')).toMatchObject({ status: 200 });
    expect(cloudResponses.filter((item) => item.path === '/api/designs')).toHaveLength(0);
    expect(cloudResponses.filter((item) => item.status === 401)).toHaveLength(0);
    expect(externalFontRequests).toHaveLength(0);
    await context.close();
  });

  it('inserts, drags, undo/redos a rectangle through the canvas UI', async () => {
    const page = await createEditorPage();
    const id = await addShape(page, 'Rectangle', 910, 900);
    const before = elementById(await documentState(page), id);

    await dragScene(page, { x: before.x + before.width / 2, y: before.y + before.height / 2 }, { x: -55, y: 35 });
    await page.waitForFunction(({ id, x, y }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element && Math.round(element.x) !== Math.round(x) && Math.round(element.y) !== Math.round(y);
    }, { id, x: before.x, y: before.y });

    const moved = elementById(await documentState(page), id);
    expect(moved.x - before.x).toBeGreaterThanOrEqual(-57);
    expect(moved.x - before.x).toBeLessThanOrEqual(-53);
    expect(moved.y - before.y).toBeGreaterThanOrEqual(33);
    expect(moved.y - before.y).toBeLessThanOrEqual(37);

    await page.keyboard.press('Control+z');
    await page.waitForFunction(({ id, x }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element && Math.round(element.x) === Math.round(x);
    }, { id, x: before.x });
    await page.keyboard.press('Control+Shift+z');
    await page.waitForFunction(({ id, x }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element && Math.round(element.x) !== Math.round(x);
    }, { id, x: before.x });
    await page.close();
  }, 30000);


  it('renders vector/ellipse/rectangle masks on shapes with exact clipping pixels (#61)', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const w = (window as any).wrivenStudio;
      w.execute({ type: 'element.create', payload: { id: 'tri_clip', type: 'rectangle', x: 50, y: 50, width: 200, height: 200, fill: '#FF0000', strokeWidth: 0, mask: { type: 'vector', closed: true, points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] } } });
      w.execute({ type: 'element.create', payload: { id: 'ell_clip', type: 'rectangle', x: 400, y: 50, width: 200, height: 200, fill: '#0000FF', strokeWidth: 0, mask: { type: 'ellipse' } } });
    });
    await page.waitForTimeout(400);
    const probe = await page.evaluate(async () => {
      const dataUrl = await (window as any).wrivenStudio.exportPng(1);
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = window.document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const sample = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3);
      return {
        background: sample(5, 5),
        triInsideBottom: sample(150, 230),   // x center, near base — inside triangle
        triOutsideCorner: sample(60, 60),    // top-left corner of element — outside triangle
        triCenter: sample(150, 150),         // inside triangle middle
        ellCenter: sample(500, 150),         // center — inside ellipse
        ellCorner: sample(410, 60),          // corner — outside ellipse
      };
    });
    expect(probe.triInsideBottom).toEqual([255, 0, 0]);
    expect(probe.triCenter).toEqual([255, 0, 0]);
    expect(probe.triOutsideCorner).toEqual(probe.background);
    expect(probe.ellCenter).toEqual([0, 0, 255]);
    expect(probe.ellCorner).toEqual(probe.background);
    // undo removes the mask-created state cleanly and redo restores it
    await page.evaluate(() => (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'tri_clip', mask: undefined } }));
    await page.waitForTimeout(300);
    const unmasked = await page.evaluate(async () => {
      const dataUrl = await (window as any).wrivenStudio.exportPng(1);
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = window.document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return Array.from(context.getImageData(60, 60, 1, 1).data).slice(0, 3);
    });
    expect(unmasked).toEqual([255, 0, 0]);
    await page.context().close();
  }, 30000);

  it('shift+click multi-selects objects on the canvas (#2 fabric migration regression)', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const w = (window as any).wrivenStudio;
      w.execute({ type: 'element.create', payload: { id: 'shift_r1', type: 'rectangle', x: 200, y: 200, width: 120, height: 100, fill: '#FF0000' } });
      w.execute({ type: 'element.create', payload: { id: 'shift_r2', type: 'rectangle', x: 500, y: 500, width: 120, height: 100, fill: '#00FF00' } });
    });
    await page.waitForTimeout(300);
    await clickScene(page, 260, 250);
    await page.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('1 selected'), undefined, { timeout: 5000 });
    const point = await sceneToClient(page, 560, 550);
    await page.keyboard.down('Shift');
    await page.mouse.click(point.x, point.y);
    await page.keyboard.up('Shift');
    await page.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('2 selected'), undefined, { timeout: 5000 });
    await page.context().close();
  }, 30000);

  it('edits text inline and keeps semantic content in the document model', async () => {
    const page = await createEditorPage();
    const center = await sceneToClient(page, 540, 420);
    await page.mouse.dblclick(center.x, center.y);
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+a');
    await page.keyboard.type('HELLO E2E');
    await clickScene(page, 1000, 100);
    await page.waitForFunction(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'headline_welcome');
      return element?.content === 'HELLO E2E';
    });
    const doc = await documentState(page);
    expect(elementById(doc, 'headline_welcome').role).toBe('headline');
    await page.close();
  }, 30000);

  it('supports copy, paste, delete, and undo keyboard workflow', async () => {
    const page = await createEditorPage();
    await addShape(page, 'Rectangle', 910, 900);
    const countAfterInsert = (await documentState(page)).elements.length;

    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await page.waitForFunction((count) => (window as any).wrivenStudio.getDocument().elements.length === count + 1, countAfterInsert);
    await page.keyboard.press('Delete');
    await page.waitForFunction((count) => (window as any).wrivenStudio.getDocument().elements.length === count, countAfterInsert);
    await page.keyboard.press('Control+z');
    await page.waitForFunction((count) => (window as any).wrivenStudio.getDocument().elements.length === count + 1, countAfterInsert);
    await page.close();
  }, 30000);

  it('autosaves and restores a local document after reload', async () => {
    const page = await createEditorPage();
    const id = await addShape(page, 'Ellipse', 240, 880);
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForFunction((id) => Boolean((window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)), id);
    await page.close();
  }, 30000);

  it('imports a WebP/PNG image as asset plus image element', async () => {
    const page = await createEditorPage();
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.locator('input[accept="image/png,image/jpeg,image/webp"]').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: png });
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.assets.length === 1 && doc.elements.some((element: any) => element.type === 'image');
    });
    await page.close();
  }, 30000);

  it('manages pages and reinserts assets through the GUI', async () => {
    const page = await createEditorPage();
    await page.getByTitle('Add page').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.pages.length === 2 && doc.activePageId === doc.pages[1].id;
    });

    const rectId = await addShape(page, 'Rectangle', 850, 850);
    await page.waitForFunction((id) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.elements.find((item: any) => item.id === id)?.pageId === doc.activePageId;
    }, rectId);
    await page.waitForTimeout(250);
    expect(await page.locator('.layer-row').filter({ hasText: 'Rectangle' }).count()).toBe(1);

    await page.locator('.page-select').selectOption('page_1');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().activePageId === 'page_1');
    await page.waitForTimeout(250);
    expect(await page.locator('.layer-row').filter({ hasText: 'Rectangle' }).count()).toBe(0);
    expect(await page.locator('.layer-row').filter({ hasText: 'Welcome headline' }).count()).toBe(1);

    const secondPage = await page.evaluate(() => (window as any).wrivenStudio.getDocument().pages[1].id);
    await page.locator('.page-select').selectOption(secondPage);
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().activePageId === id, secondPage);
    await page.waitForTimeout(250);
    expect(await page.locator('.layer-row').filter({ hasText: 'Rectangle' }).count()).toBe(1);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.locator('input[accept="image/png,image/jpeg,image/webp"]').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: png });
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().assets.length === 1);
    await page.keyboard.press('Escape');
    expect(await page.locator('.asset-row').count()).toBe(1);
    const imageCount = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.filter((element: any) => element.type === 'image').length);
    await page.locator('.asset-row button').first().click();
    await page.waitForFunction((count) => (window as any).wrivenStudio.getDocument().elements.filter((element: any) => element.type === 'image').length === count + 1, imageCount);

    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForFunction((pageId) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.pages.length === 2
        && doc.activePageId === pageId
        && doc.assets.length === 1
        && doc.elements.filter((element: any) => element.pageId === pageId).length === 3;
    }, secondPage);
    await page.close();
  }, 30000);

  it('signs up, saves to cloud, and reloads a cloud document through the GUI', async () => {
    const page = await createEditorPage();
    const shareStatuses: number[] = [];
    page.on('response', (response) => {
      if (new globalThis.URL(response.url()).pathname.includes('/shares')) shareStatuses.push(response.status());
    });
    const email = `e2e-${Date.now()}@example.com`;
    await page.getByLabel('Email').fill(email);
    await page.getByText('Need account?').click();
    await page.getByLabel('Name', { exact: true }).fill('E2E Designer');
    await page.getByLabel('Password').fill('password123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForSelector('text=Save current to cloud');
    await page.waitForSelector('text=Free plan');
    await page.waitForSelector('text=0/3 cloud designs');
    expect(await page.getByRole('button', { name: 'Upgrade Pro' }).isDisabled()).toBe(true);

    await page.getByRole('button', { name: 'Save current to cloud' }).click();
    await page.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Untitled Design'));
    expect(await page.locator('.cloud-design-row').count()).toBe(1);
    await page.waitForSelector('text=1/3 cloud designs');

    await page.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.rename', payload: { name: 'Cloud E2E Design' } }));
    await page.getByRole('button', { name: 'Save current to cloud' }).click();
    await page.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Cloud E2E Design'));
    const savedRowText = await page.locator('.cloud-design-row').first().textContent();
    const savedRevision = savedRowText?.match(/r(\d+)/)?.[1];
    expect(savedRevision).toBeTruthy();

    await page.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.create', payload: { width: 1080, height: 1080, name: 'Different Local Design' } }));
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'Different Local Design');
    await page.locator('.cloud-design-row button').first().click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'Cloud E2E Design');
    expect((await page.locator('.cloud-design-row').first().textContent()) ?? '').toContain(`r${savedRevision}`);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForSelector('text=Save current to cloud');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'Cloud E2E Design');
    expect(await page.locator('.cloud-design-row').count()).toBe(1);
    expect((await page.locator('.cloud-design-row').first().textContent()) ?? '').toContain(`r${savedRevision}`);
    expect(await page.locator('.cloud-design-row button').nth(1).isDisabled()).toBe(false);
    expect(shareStatuses).not.toContain(404);
    await page.close();
  }, 30000);


  it('creates a workspace, accepts invite links, and applies viewer read-only UI', async () => {
    const suffix = Date.now();
    const ownerEmail = `workspace-owner-${suffix}@example.com`;
    const editorEmail = `workspace-editor-${suffix}@example.com`;
    const viewerEmail = `workspace-viewer-${suffix}@example.com`;
    const ownerPage = await createEditorPage();
    await ownerPage.getByLabel('Email').fill(ownerEmail);
    await ownerPage.getByText('Need account?').click();
    await ownerPage.getByLabel('Name', { exact: true }).fill('Workspace Owner');
    await ownerPage.getByLabel('Password').fill('password123');
    await ownerPage.getByRole('button', { name: 'Create account' }).click();
    await ownerPage.waitForSelector('text=Scope for new saves');

    await ownerPage.getByPlaceholder('New team workspace').fill('Launch Team With A Very Long Workspace Name');
    await ownerPage.getByRole('button', { name: 'Create', exact: true }).click();
    await ownerPage.waitForSelector('.workspace-member-row:has-text("workspace-owner")');
    expect(await ownerPage.locator('.workspace-member-row').count()).toBe(1);

    await ownerPage.locator('.workspace-invite-form input').fill(editorEmail);
    await ownerPage.locator('.workspace-invite-form button').click();
    await ownerPage.waitForSelector('.workspace-invite-link input');
    const editorInvite = await ownerPage.locator('.workspace-invite-link input').inputValue();
    expect(editorInvite).toContain('?invite=');

    await ownerPage.locator('.workspace-invite-form input').fill(viewerEmail);
    await ownerPage.locator('.workspace-invite-form select').selectOption('viewer');
    await ownerPage.locator('.workspace-invite-form button').click();
    await ownerPage.waitForFunction((previous) => {
      const value = (document.querySelector('.workspace-invite-link input') as HTMLInputElement | null)?.value;
      return Boolean(value && value !== previous);
    }, editorInvite);
    const viewerInvite = await ownerPage.locator('.workspace-invite-link input').inputValue();

    await ownerPage.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.rename', payload: { name: 'Workspace Shared Design' } }));
    await ownerPage.getByRole('button', { name: 'Save current to cloud' }).click();
    await ownerPage.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Launch Team With A Very Long Workspace Name · owner'));
    const metadataTitle = await ownerPage.locator('.cloud-design-row small').first().getAttribute('title');
    expect(metadataTitle).toContain('Launch Team With A Very Long Workspace Name · owner');
    expect(metadataTitle).toContain('r1');
    await ownerPage.close();

    const editorPage = await createEditorPage(editorInvite);
    await editorPage.getByLabel('Email').fill(editorEmail);
    await editorPage.getByText('Need account?').click();
    await editorPage.getByLabel('Name', { exact: true }).fill('Workspace Editor');
    await editorPage.getByLabel('Password').fill('password123');
    await editorPage.getByRole('button', { name: 'Create account' }).click();
    await editorPage.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Launch Team With A Very Long Workspace Name · editor'));
    await editorPage.locator('.cloud-design-row button').first().click();
    await editorPage.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'Workspace Shared Design');
    expect(await editorPage.getByRole('button', { name: 'Save current to cloud' }).isDisabled()).toBe(false);
    await editorPage.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.rename', payload: { name: 'Edited in workspace' } }));
    await editorPage.getByRole('button', { name: 'Save current to cloud' }).click();
    await editorPage.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Edited in workspace'));
    expect((await editorPage.locator('.cloud-design-row').first().textContent()) ?? '').toContain('r2');
    expect(await editorPage.locator('.cloud-design-row button').nth(1).isDisabled()).toBe(true);
    await editorPage.close();

    const viewerPage = await createEditorPage(viewerInvite);
    await viewerPage.getByLabel('Email').fill(viewerEmail);
    await viewerPage.getByText('Need account?').click();
    await viewerPage.getByLabel('Name', { exact: true }).fill('Workspace Viewer');
    await viewerPage.getByLabel('Password').fill('password123');
    await viewerPage.getByRole('button', { name: 'Create account' }).click();
    await viewerPage.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Launch Team With A Very Long Workspace Name · viewer'));
    await viewerPage.locator('.cloud-design-row button').first().click();
    await viewerPage.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'Edited in workspace');
    expect(await viewerPage.getByRole('button', { name: 'Save current to cloud' }).isDisabled()).toBe(true);
    expect(await viewerPage.locator('.cloud-design-row button').nth(1).isDisabled()).toBe(true);
    await viewerPage.close();
  }, 45000);


  it('renames a workspace, transfers ownership, and shows audit activity through the GUI', async () => {
    const suffix = Date.now();
    const ownerEmail = `ops-owner-${suffix}@example.com`;
    const editorEmail = `ops-editor-${suffix}@example.com`;
    const ownerPage = await createEditorPage();
    await ownerPage.getByLabel('Email').fill(ownerEmail);
    await ownerPage.getByText('Need account?').click();
    await ownerPage.getByLabel('Name', { exact: true }).fill('Ops Owner');
    await ownerPage.getByLabel('Password').fill('password123');
    await ownerPage.getByRole('button', { name: 'Create account' }).click();
    await ownerPage.waitForSelector('text=Scope for new saves');

    await ownerPage.getByPlaceholder('New team workspace').fill('Ops Team');
    await ownerPage.getByRole('button', { name: 'Create', exact: true }).click();
    await ownerPage.waitForSelector('text=Members');
    await ownerPage.getByLabel('Workspace name').fill('Ops Team Renamed');
    await ownerPage.getByRole('button', { name: 'Rename', exact: true }).click();
    await ownerPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('Ops Team Renamed (owner)'));
    await ownerPage.waitForSelector('text=workspace create');
    await ownerPage.waitForSelector('text=workspace rename');

    await ownerPage.locator('.workspace-invite-form input').fill(editorEmail);
    await ownerPage.locator('.workspace-invite-form button').click();
    await ownerPage.waitForSelector('.workspace-invite-link input');
    const editorInvite = await ownerPage.locator('.workspace-invite-link input').inputValue();
    await ownerPage.waitForSelector('text=invite create');

    const editorPage = await createEditorPage(editorInvite);
    await editorPage.getByLabel('Email').fill(editorEmail);
    await editorPage.getByText('Need account?').click();
    await editorPage.getByLabel('Name', { exact: true }).fill('Ops Editor');
    await editorPage.getByLabel('Password').fill('password123');
    await editorPage.getByRole('button', { name: 'Create account' }).click();
    await editorPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('Ops Team Renamed (editor)'));
    await editorPage.close();

    await ownerPage.reload({ waitUntil: 'networkidle' });
    await ownerPage.waitForSelector('.upper-canvas');
    await ownerPage.getByLabel('Scope for new saves').selectOption({ label: 'Ops Team Renamed (owner)' });
    await ownerPage.waitForSelector('text=2/3 seats');
    await ownerPage.waitForSelector('text=invite accept');
    await ownerPage.getByLabel('Transfer ownership to').selectOption({ label: 'Ops Editor · editor' });
    ownerPage.once('dialog', (dialog) => void dialog.accept());
    await ownerPage.getByRole('button', { name: 'Transfer' }).click();
    await ownerPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('Ops Team Renamed (editor)'));
    expect(await ownerPage.getByLabel('Transfer ownership to').count()).toBe(0);
    await ownerPage.close();
  }, 45000);

  it('updates member roles, exports a redacted backup, and deletes a workspace through the GUI', async () => {
    const suffix = Date.now();
    const ownerEmail = `lifecycle-owner-${suffix}@example.com`;
    const editorEmail = `lifecycle-editor-${suffix}@example.com`;
    const ownerPage = await createEditorPage();
    await ownerPage.getByLabel('Email').fill(ownerEmail);
    await ownerPage.getByText('Need account?').click();
    await ownerPage.getByLabel('Name', { exact: true }).fill('Lifecycle Owner');
    await ownerPage.getByLabel('Password').fill('password123');
    await ownerPage.getByRole('button', { name: 'Create account' }).click();
    await ownerPage.waitForSelector('text=Scope for new saves');

    await ownerPage.getByPlaceholder('New team workspace').fill('Lifecycle GUI Team');
    await ownerPage.getByRole('button', { name: 'Create', exact: true }).click();
    await ownerPage.waitForSelector('text=Members');
    await ownerPage.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.rename', payload: { name: 'Lifecycle GUI Design' } }));
    await ownerPage.getByRole('button', { name: 'Save current to cloud' }).click();
    await ownerPage.waitForFunction(() => document.querySelector('.cloud-design-row')?.textContent?.includes('Lifecycle GUI Team · owner'));
    await ownerPage.getByRole('button', { name: 'Copy editor link' }).click();
    await ownerPage.waitForSelector('text=Editor link đã sẵn sàng');
    await ownerPage.waitForSelector('.share-link-input');

    await ownerPage.locator('.workspace-invite-form input').fill(editorEmail);
    await ownerPage.locator('.workspace-invite-form button').click();
    await ownerPage.waitForSelector('.workspace-invite-link input');
    const editorInvite = await ownerPage.locator('.workspace-invite-link input').inputValue();

    const editorPage = await createEditorPage(editorInvite);
    await editorPage.getByLabel('Email').fill(editorEmail);
    await editorPage.getByText('Need account?').click();
    await editorPage.getByLabel('Name', { exact: true }).fill('Lifecycle Editor');
    await editorPage.getByLabel('Password').fill('password123');
    await editorPage.getByRole('button', { name: 'Create account' }).click();
    await editorPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('Lifecycle GUI Team (editor)'));

    await ownerPage.reload({ waitUntil: 'networkidle' });
    await ownerPage.waitForSelector('.upper-canvas');
    await ownerPage.waitForSelector('text=2/3 seats');
    await ownerPage.getByLabel(`Role for ${editorEmail}`).selectOption('viewer');
    await ownerPage.waitForFunction((email) => document.querySelector('.workspace-panel')?.textContent?.includes(`${email} · viewer`), editorEmail);
    await ownerPage.waitForSelector('text=member role');

    await editorPage.reload({ waitUntil: 'networkidle' });
    await editorPage.waitForSelector('.upper-canvas');
    await editorPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('Lifecycle GUI Team (viewer)'));
    expect(await editorPage.getByRole('button', { name: 'Save current to cloud' }).isDisabled()).toBe(true);

    const downloadPromise = ownerPage.waitForEvent('download');
    await ownerPage.getByRole('button', { name: 'Export backup' }).click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const backup = JSON.parse(await readFile(downloadPath ?? '', 'utf8'));
    expect(backup).toMatchObject({ format: 'wriven-workspace-backup', version: 1 });
    expect(backup.workspace).toMatchObject({ name: 'Lifecycle GUI Team' });
    expect(backup.designs[0]).toMatchObject({ name: 'Lifecycle GUI Design' });
    expect(backup.invites[0].token).toBeUndefined();
    const inviteToken = new globalThis.URL(editorInvite).searchParams.get('invite');
    expect(inviteToken).toBeTruthy();
    expect(JSON.stringify(backup)).not.toContain(String(inviteToken));
    expect(backup.auditLogs.some((entry: any) => entry.action === 'workspace.export')).toBe(true);

    await ownerPage.getByLabel('Delete workspace confirmation').fill('Lifecycle GUI Team');
    await ownerPage.getByRole('button', { name: 'Delete workspace' }).click();
    await ownerPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('personal only'));
    expect(await ownerPage.locator('.workspace-member-row').count()).toBe(0);
    expect(await ownerPage.locator('.cloud-design-row').count()).toBe(0);
    expect(await ownerPage.getByRole('button', { name: 'Delete workspace' }).count()).toBe(0);
    await ownerPage.waitForFunction(() => document.querySelectorAll('.share-row').length === 0);
    expect(await ownerPage.locator('.share-link-input').count()).toBe(0);
    expect(await ownerPage.getByText('Editor link đã sẵn sàng').count()).toBe(0);

    await ownerPage.getByLabel('Restore name override').fill('Lifecycle GUI Restored');
    await ownerPage.locator('.workspace-import-file').setInputFiles({
      name: 'lifecycle-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backup)),
    });
    await ownerPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('Lifecycle GUI Restored (owner)'));
    await ownerPage.waitForSelector('text=Members');
    await ownerPage.waitForFunction(() => document.querySelector('.cloud-design-list')?.textContent?.includes('Lifecycle GUI Restored · owner'));
    expect(await ownerPage.locator('.workspace-member-row').count()).toBe(1);
    await ownerPage.waitForSelector('text=workspace import');
    await ownerPage.getByRole('button', { name: 'Load', exact: true }).click();
    await ownerPage.waitForFunction((sourceId) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.id !== sourceId && doc.name === 'Lifecycle GUI Design';
    }, backup.designs[0].id);
    const restoredDocument = await documentState(ownerPage);
    expect(restoredDocument.id).not.toBe(backup.designs[0].id);
    expect(restoredDocument.width).toBe(backup.designs[0].width);
    expect(await ownerPage.locator('.workspace-invite-link').count()).toBe(0);
    expect(await ownerPage.locator('.share-link-input').count()).toBe(0);
    expect(await ownerPage.getByText('Editor link đã sẵn sàng').count()).toBe(0);

    const staleWorkspaceDetailRequests: number[] = [];
    editorPage.on('response', (response) => {
      const path = new globalThis.URL(response.url()).pathname;
      if (/^\/api\/workspaces\/workspace_[^/]+$/.test(path)) staleWorkspaceDetailRequests.push(response.status());
    });
    await editorPage.reload({ waitUntil: 'networkidle' });
    await editorPage.waitForSelector('.upper-canvas');
    await editorPage.waitForFunction(() => document.querySelector('.workspace-panel')?.textContent?.includes('personal only'));
    expect(await editorPage.locator('.cloud-design-row').count()).toBe(0);
    expect(staleWorkspaceDetailRequests).toHaveLength(0);
    await editorPage.close();
    await ownerPage.close();
  }, 60000);

  it('generates an editable design through the GUI and keeps it undoable', async () => {
    const page = await createEditorPage();
    await page.getByLabel('Prompt').fill('Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.');
    await page.getByRole('button', { name: 'Generate editable design' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.length >= 6);
    await page.waitForSelector('text=Generated promo');
    await page.waitForSelector('text=offline-rules-v1');
    await page.waitForSelector('text=quality pass');

    const document = await page.evaluate(() => (window as any).wrivenStudio.getDocument());
    expect(document.name).toContain('Aurora Coffee launch');
    expect(document.elements.some((element: any) => element.role === 'headline')).toBe(true);
    expect(document.elements.every((element: any) => element.tags.includes('editable-generation'))).toBe(true);
    expect(await page.locator('.layer-row').count()).toBe(document.elements.length);

    const headline = document.elements.find((element: any) => element.role === 'headline');
    await page.evaluate((id) => (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id, content: 'EDITED BY AGENT' } }), headline.id);
    await page.waitForFunction(() => JSON.stringify((window as any).wrivenStudio.getDocument()).includes('EDITED BY AGENT'));
    expect(await page.locator('.upper-canvas').count()).toBe(1);

    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((element: any) => element.id === 'headline_welcome'));
    await page.close();
  }, 30000);

  it('critiques and repairs raster text overflow through the GUI with one undo', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      api.execute({ type: 'document.create', payload: { width: 300, height: 200, name: 'Critique GUI fixture' } });
      api.execute({ type: 'element.create', payload: { id: 'critique_background', type: 'rectangle', x: 0, y: 0, width: 300, height: 200, fill: '#FFFFFF', stroke: '#FFFFFF', role: 'background', locked: true } });
      api.execute({ type: 'element.create', payload: { id: 'critique_headline', type: 'text', content: 'WWWWWW', x: 30, y: 40, width: 80, height: 60, fontSize: 40, fontWeight: 700, color: '#111827', role: 'headline' } });
    });

    await page.getByRole('button', { name: 'Critique design' }).click();
    await page.waitForSelector('text=Critique found issues');
    await page.waitForSelector('.critique-finding');
    expect(await page.locator('.critique-finding').first().textContent()).toContain('critique_headline');
    await page.locator('.critique-finding').first().click();
    await page.waitForSelector('.critique-finding');
    expect(await page.locator('.critique-finding').count()).toBeGreaterThan(0);
    expect(await page.locator('.generation-status').first().textContent()).toContain('Critique found issues');

    await page.getByRole('button', { name: 'Repair visually' }).click();
    await page.waitForSelector('text=Visual critique passed', { timeout: 20000 });
    const repaired = await documentState(page);
    const headline = elementById(repaired, 'critique_headline');
    expect(headline.fontSize).toBeLessThan(40);
    expect(await page.locator('.generation-status').last().textContent()).toContain('undo once restores original');

    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'critique_headline');
      return element?.fontSize === 40;
    });
    await page.close();
  }, 30000);

  it('repairs raster contrast on a non-active mixed-size page through the GUI', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      api.execute({ type: 'document.create', payload: { width: 300, height: 200, name: 'Multi-page contrast critique fixture' } });
      api.execute({ type: 'element.create', payload: { id: 'page_one_background', type: 'rectangle', pageId: 'page_1', x: 0, y: 0, width: 300, height: 200, fill: '#FFFFFF', stroke: '#FFFFFF', role: 'background', locked: true } });
      api.execute({ type: 'element.create', payload: { id: 'page_one_text', type: 'text', pageId: 'page_1', content: 'Active page', x: 30, y: 40, width: 180, height: 50, fontSize: 28, color: '#111827' } });
      api.execute({ type: 'page.add', payload: { id: 'page_contrast', name: 'Contrast page', width: 400, height: 300, background: '#FFFFFF' } });
      api.execute({ type: 'element.create', payload: { id: 'contrast_backing', type: 'rectangle', pageId: 'page_contrast', x: 0, y: 0, width: 400, height: 300, fill: '#111827', stroke: '#111827', role: 'decoration' } });
      api.execute({ type: 'element.create', payload: { id: 'inactive_low_contrast_text', type: 'text', pageId: 'page_contrast', content: 'Hidden contrast', x: 50, y: 70, width: 260, height: 60, fontSize: 30, fontWeight: 700, color: '#111827' } });
      api.execute({ type: 'page.select', payload: { id: 'page_1' } });
    });

    expect((await documentState(page)).activePageId).toBe('page_1');
    await page.getByRole('button', { name: 'Repair visually' }).click();
    await page.waitForSelector('text=Visual critique passed', { timeout: 25000 });
    const repaired = await documentState(page);
    const inactiveText = elementById(repaired, 'inactive_low_contrast_text');
    expect(inactiveText.color).toBe('#F8FAFC');
    expect(await page.locator('.generation-status').first().textContent()).toContain('undo once restores original');
    await page.close();
  }, 35000);

  it('bulk-generates data-bound pages through the GUI', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => (window as any).wrivenStudio.execute({
      type: 'element.create',
      payload: { id: 'binding_headline', type: 'text', content: '{{headline}}', x: 120, y: 120, width: 700, height: 90, role: 'headline' },
    }));
    await page.getByLabel('Data rows').fill('headline,page\nFirst Bulk Title,First bulk\nSecond Bulk Title,Second bulk\nThird Bulk Title,Third bulk');
    await page.getByRole('button', { name: 'Generate pages' }).click();
    await page.waitForSelector('text=Generated 3 data-bound pages');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 3);

    const generated = await page.evaluate(() => (window as any).wrivenStudio.getDocument());
    expect(generated.pages.map((item: any) => item.name)).toEqual(['First bulk', 'Second bulk', 'Third bulk']);
    expect(generated.elements.filter((element: any) => element.pageId === 'page_1').some((element: any) => element.content === 'First Bulk Title')).toBe(true);
    expect(generated.elements.filter((element: any) => element.pageId === 'page_2').some((element: any) => element.content === 'Second Bulk Title')).toBe(true);

    await page.evaluate(() => (window as any).wrivenStudio.execute({ type: 'page.select', payload: { id: 'page_3' } }));
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().activePageId === 'page_3');
    expect(await page.locator('.layer-row').count()).toBe(generated.elements.filter((element: any) => element.pageId === 'page_3').length);

    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 1);
    await page.close();
  }, 30000);

  it('keeps Agent inspection read-only and returns a visual PNG preview', async () => {
    const page = await createEditorPage();
    const result = await page.evaluate(async () => {
      const api = (window as any).wrivenStudio;
      const before = api.getDocument().revision;
      const inspection = api.inspect();
      const validation = api.validate();
      const preview = await api.preview(128);
      return { before, after: api.getDocument().revision, inspection, validation, previewPrefix: preview.slice(0, 22) };
    });
    expect(result.after).toBe(result.before);
    expect(result.inspection.elementCount).toBeGreaterThan(0);
    expect(result.validation.valid).toBeDefined();
    expect(result.previewPrefix).toBe('data:image/png;base64,');
    await page.close();
  }, 30000);

  it('snaps an object center to the artboard center while dragging', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => (window as any).wrivenStudio.execute({
      type: 'element.create',
      payload: { id: 'snap_rect', type: 'rectangle', x: 500, y: 700, width: 100, height: 100, fill: '#6366F1' },
    }));
    await page.waitForTimeout(400);

    const start = await sceneToClient(page, 550, 750);
    const zoomText = await page.locator('.zoom-value').textContent();
    const zoom = Number.parseFloat(zoomText ?? '100') / 100;
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x - 13 * zoom, start.y, { steps: 8 });
    const visibleGuides = await page.locator('.canvas-container > div').evaluateAll((elements) => elements
      .filter((element) => (element as HTMLDivElement).style.display === 'block')
      .map((element) => ({
        width: (element as HTMLDivElement).style.width,
        height: (element as HTMLDivElement).style.height,
      })));
    expect(visibleGuides.length).toBeGreaterThan(0);
    await page.mouse.up();
    await page.waitForFunction(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'snap_rect');
      return element && element.x !== 500;
    });
    const hiddenGuides = await page.locator('.canvas-container > div').evaluateAll((elements) => elements
      .filter((element) => (element as HTMLDivElement).style.display === 'block').length);
    expect(hiddenGuides).toBe(0);
    const moved = elementById(await documentState(page), 'snap_rect');
    expect(Math.round(moved.x)).toBe(490);
    expect(Math.round(moved.y)).toBe(700);
    await page.close();
  }, 30000);

  it('applies a semantic starter template from the GUI', async () => {
    const page = await createEditorPage();
    await page.getByText('Templates').click();
    await page.getByRole('button', { name: 'Promo poster' }).click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.name === 'Promo Poster' && doc.elements.some((element: any) => element.role === 'headline' && element.content === 'SUMMER SALE');
    });
    const inspection = await page.evaluate(() => (window as any).wrivenStudio.inspect());
    expect(inspection.elements.some((element: any) => element.role === 'cta')).toBe(true);
    await page.close();
  }, 30000);

  it('opens an agent-generated JSON document and keeps it editable', async () => {
    const core = new EditorCore(createEmptyDocument(1080, 1080, 'External Agent Document'));
    core.execute({ type: 'document.background', payload: { color: '#111827' } });
    core.execute({ type: 'element.create', payload: { id: 'external_headline', type: 'text', content: 'AGENT MADE', x: 200, y: 420, width: 680, height: 110, color: '#FFFFFF', fontSize: 72, align: 'center', role: 'headline' } });
    const json = serializeDocument(core.getDocument());

    const page = await createEditorPage();
    await page.locator('input[accept="application/json,.json"]').setInputFiles({ name: 'agent.design.json', mimeType: 'application/json', buffer: Buffer.from(json) });
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.name === 'External Agent Document' && doc.elements.some((element: any) => element.id === 'external_headline');
    });
    await page.evaluate(() => (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'external_headline', content: 'HUMAN EDITED' } }));
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.id === 'external_headline')?.content === 'HUMAN EDITED');
    await page.close();
  }, 30000);

  it('groups objects, selects the whole group from one member, drags together, and ungroups', async () => {
    const page = await createEditorPage();
    const rectId = await addShape(page, 'Rectangle', 880, 880);
    const ellipseId = await addShape(page, 'Ellipse', 240, 880);
    const before = await documentState(page);
    const rectBefore = elementById(before, rectId);
    const ellipseBefore = elementById(before, ellipseId);

    const rectRow = page.locator('.layer-row').filter({ hasText: 'Rectangle' }).first();
    const box = await rectRow.boundingBox();
    if (!box) throw new Error('Rectangle layer row not visible');
    await page.keyboard.down('Control');
    await page.mouse.click(box.x + 42, box.y + box.height / 2);
    await page.keyboard.up('Control');
    await page.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('2 selected'));

    await page.keyboard.press('Control+g');
    await page.waitForFunction(({ rectId, ellipseId }) => {
      const doc = (window as any).wrivenStudio.getDocument();
      const rect = doc.elements.find((item: any) => item.id === rectId);
      const ellipse = doc.elements.find((item: any) => item.id === ellipseId);
      return rect?.groupId && rect.groupId === ellipse?.groupId;
    }, { rectId, ellipseId });

    await clickScene(page, rectBefore.x + rectBefore.width / 2, rectBefore.y + rectBefore.height / 2);
    await page.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('2 selected'));

    await dragScene(page, { x: ellipseBefore.x + ellipseBefore.width / 2, y: ellipseBefore.y + ellipseBefore.height / 2 }, { x: 40, y: 25 });
    await page.waitForFunction(({ rectId, ellipseId, rx, ex }) => {
      const doc = (window as any).wrivenStudio.getDocument();
      const rect = doc.elements.find((item: any) => item.id === rectId);
      const ellipse = doc.elements.find((item: any) => item.id === ellipseId);
      return rect && ellipse && Math.round(rect.x) !== Math.round(rx) && Math.round(ellipse.x) !== Math.round(ex);
    }, { rectId, ellipseId, rx: rectBefore.x, ex: ellipseBefore.x });

    const after = await documentState(page);
    expect(Math.round(elementById(after, rectId).x - rectBefore.x)).toBeGreaterThanOrEqual(39);
    expect(Math.round(elementById(after, ellipseId).x - ellipseBefore.x)).toBeGreaterThanOrEqual(39);

    await page.keyboard.press('Control+Shift+g');
    await page.waitForFunction(({ rectId, ellipseId }) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return !doc.elements.find((item: any) => item.id === rectId)?.groupId && !doc.elements.find((item: any) => item.id === ellipseId)?.groupId;
    }, { rectId, ellipseId });
    await page.close();
  }, 30000);

  it('edits image crop and shadow effects through the properties panel', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 80;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ff0000';
      context.fillRect(0, 0, 50, 80);
      context.fillStyle = '#00ff00';
      context.fillRect(50, 0, 50, 80);
      const dataUrl = canvas.toDataURL('image/png');
      (window as any).wrivenStudio.transaction('Image fixture', [
        { type: 'asset.import', payload: { asset: { id: 'crop_asset', name: 'crop.png', mimeType: 'image/png', dataUrl, width: 100, height: 80 } } },
        { type: 'element.create', payload: { id: 'crop_image', type: 'image', assetId: 'crop_asset', x: 400, y: 300, width: 200, height: 160, name: 'Crop test image' } },
      ]);
    });
    await page.waitForTimeout(500);
    const row = page.locator('.layer-row').filter({ hasText: 'Crop test image' }).first();
    const rowBox = await row.boundingBox();
    if (!rowBox) throw new Error('Crop image layer row not visible');
    await page.mouse.click(rowBox.x + 20, rowBox.y + rowBox.height / 2);
    await page.getByLabel('Crop X').fill('20');
    await page.getByLabel('Crop X').blur();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'crop_image')?.cropX === 20);

    const cropPixels = await page.evaluate(async () => {
      const preview = await (window as any).wrivenStudio.preview(1080);
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = preview; });
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1080;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const sample = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
      return { redSide: sample(420, 380), greenSide: sample(500, 380) };
    });
    expect(cropPixels.redSide[0]).toBeGreaterThan(200);
    expect(cropPixels.redSide[1]).toBeLessThan(80);
    expect(cropPixels.greenSide[1]).toBeGreaterThan(200);
    expect(cropPixels.greenSide[0]).toBeLessThan(80);

    const rectId = await addShape(page, 'Rectangle', 850, 850);
    await page.getByRole('checkbox', { name: 'Shadow' }).check();
    await page.waitForFunction((id) => Boolean((window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.shadow), rectId);
    const doc = await documentState(page);
    expect(elementById(doc, rectId).shadow).toMatchObject({ blur: 12, offsetY: 6 });
    await page.close();
  }, 30000);

  it('edits vector nodes and Bézier handles directly on canvas under zoom pan and rotation', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.create', payload: { width: 320, height: 240, name: 'vector-direct-regression' } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.getByTitle('Vector (P)').click();
    await clickScene(page, 160, 120);
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.type === 'vector'));
    let doc = await documentState(page);
    const vector = doc.elements.find((element: any) => element.type === 'vector');
    const initialPoints = structuredClone(vector.points);
    const overlay = page.getByTestId('vector-editing-overlay');
    await overlay.waitFor({ state: 'visible' });
    await page.getByTestId('vector-node-0').waitFor({ state: 'visible' });

    const dragOverlayPoint = async (testId: string, dx: number, dy: number) => {
      const target = page.getByTestId(testId);
      await target.waitFor({ state: 'visible' });
      const box = await target.boundingBox();
      if (!box) throw new Error(`Missing overlay target ${testId}`);
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + dx, cy + dy, { steps: 8 });
      await page.mouse.up();
    };

    const zoom = async () => Number(await page.locator('.zoom-value').getAttribute('data-zoom'));

    await dragOverlayPoint('vector-node-0', 40 * await zoom(), 20 * await zoom());
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return Math.abs(element?.points?.[0]?.x - 0.6667) < 0.01 && Math.abs(element?.points?.[0]?.y - 0.1111) < 0.01;
    }, vector.id);
    doc = await documentState(page);
    expect(elementById(doc, vector.id).points).toHaveLength(3);

    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(({ id, expected }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return JSON.stringify(element?.points) === JSON.stringify(expected);
    }, { id: vector.id, expected: initialPoints });
    await page.keyboard.press('ControlOrMeta+y');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return Math.abs(element?.points?.[0]?.x - 0.6667) < 0.01;
    }, vector.id);

    await page.getByTestId('vector-handle-out-0').waitFor({ state: 'visible' });
    await dragOverlayPoint('vector-handle-out-0', 20 * await zoom(), -30 * await zoom());
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return Math.abs(element?.points?.[0]?.outX - 0.2433) < 0.01 && Math.abs(element?.points?.[0]?.outY + 0.1667) < 0.01;
    }, vector.id);

    await page.keyboard.press('c');
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.closed === false, vector.id);
    await page.keyboard.press('c');
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.closed === true, vector.id);

    await page.evaluate((id) => {
      const result = (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id, rotation: 30 } });
      if (!result.ok) throw new Error(result.error);
    }, vector.id);
    await page.getByTitle('Zoom out').click();
    await page.waitForTimeout(120);

    const emptyPoint = await page.evaluate(() => {
      const rect = (document.querySelector('.upper-canvas') as HTMLCanvasElement).getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.keyboard.down('Space');
    await page.mouse.move(emptyPoint.x, emptyPoint.y);
    await page.mouse.down();
    await page.mouse.move(emptyPoint.x - 42, emptyPoint.y - 28, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Space');
    await page.waitForTimeout(160);
    await page.getByTestId('vector-node-0').waitFor({ state: 'visible', timeout: 5000 });

    doc = await documentState(page);
    const rotatedVector = elementById(doc, vector.id);
    const beforePoint = structuredClone(rotatedVector.points[0]);
    const dxViewport = 35;
    const dyViewport = -25;
    await dragOverlayPoint('vector-node-0', dxViewport, dyViewport);
    const zoomAfterPan = await zoom();
    const sceneDx = dxViewport / zoomAfterPan;
    const sceneDy = dyViewport / zoomAfterPan;
    const radians = 30 * Math.PI / 180;
    const localDx = sceneDx * Math.cos(radians) + sceneDy * Math.sin(radians);
    const localDy = -sceneDx * Math.sin(radians) + sceneDy * Math.cos(radians);
    const expectedX = Math.max(0, Math.min(1, beforePoint.x + localDx / rotatedVector.width));
    const expectedY = Math.max(0, Math.min(1, beforePoint.y + localDy / rotatedVector.height));
    await page.waitForFunction(({ id, expectedX, expectedY }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return Math.abs(element?.points?.[0]?.x - expectedX) < 0.015 && Math.abs(element?.points?.[0]?.y - expectedY) < 0.015;
    }, { id: vector.id, expectedX, expectedY });

    await page.getByTestId('vector-node-0').click();
    await page.keyboard.press('c');
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.closed === false, vector.id);
    await page.keyboard.press('Delete');
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.points?.length === 2, vector.id);
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.points?.length === 3, vector.id);
    await page.keyboard.press('ControlOrMeta+y');
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.points?.length === 2, vector.id);

    await page.getByTitle('Save locally').click();
    await page.waitForTimeout(250);
    const savedDocument = await documentState(page);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForFunction((expected) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === expected.id);
      return element?.points?.length === expected.points && element?.rotation === expected.rotation;
    }, { id: vector.id, points: 2, rotation: 30 });
    doc = await documentState(page);
    const persisted = elementById(doc, vector.id);
    expect(persisted.points).toEqual(elementById(savedDocument, vector.id).points);
    expect(persisted.closed).toBe(false);
    await page.context().close();
  }, 45000);

  it('authors vector masks directly on canvas: draw, drag nodes, insert, delete, undo', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.create', payload: { width: 320, height: 240, name: 'mask-direct-regression' } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.getByTitle('Rectangle (R)').click();
    await clickScene(page, 160, 120);
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.type === 'rectangle' && !item.locked));
    let doc = await documentState(page);
    const rect = doc.elements.find((element: any) => element.type === 'rectangle' && !element.locked);
    expect(rect.mask).toBeUndefined();

    await page.evaluate(() => {
      const el = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.type === 'rectangle' && !item.locked);
      (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: el.id, x: 30, y: 60 } });
    });
    await page.waitForTimeout(200);
    await page.getByTestId('draw-vector-mask').click();
    await page.getByTestId('mask-editing-overlay').waitFor({ state: 'visible' });
    await page.getByTestId('mask-node-0').waitFor({ state: 'visible' });
    doc = await documentState(page);
    const initialMask = structuredClone(elementById(doc, rect.id).mask);
    expect(initialMask.type).toBe('vector');
    expect(initialMask.points).toHaveLength(4);

    const zoom = async () => Number(await page.locator('.zoom-value').getAttribute('data-zoom'));
    const dragOverlayPoint = async (testId: string, dx: number, dy: number) => {
      const target = page.getByTestId(testId);
      await target.waitFor({ state: 'visible' });
      const box = await target.boundingBox();
      if (!box) throw new Error(`Missing overlay target ${testId}`);
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + dx, cy + dy, { steps: 8 });
      await page.mouse.up();
    };

    // drag node 0 inward — one undo per drag
    await dragOverlayPoint('mask-node-0', 30 * await zoom(), 20 * await zoom());
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.mask?.type === 'vector' && element.mask.points[0].x > 0.01 && element.mask.points[0].y > 0.01;
    }, rect.id);
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(({ id, expected }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return JSON.stringify(element?.mask?.points) === JSON.stringify(expected);
    }, { id: rect.id, expected: initialMask.points });
    await page.keyboard.press('ControlOrMeta+y');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.mask?.points?.[0]?.x > 0.01;
    }, rect.id);

    // click on the outline inserts a node — midpoint of the bottom edge segment
    const n2 = await page.getByTestId('mask-node-2').boundingBox();
    const n3 = await page.getByTestId('mask-node-3').boundingBox();
    if (!n2 || !n3) throw new Error('missing mask nodes for segment click');
    await page.mouse.click((n2.x + n3.x) / 2 + 3, (n2.y + n3.y) / 2 + 3);
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.mask?.points?.length === 5;
    }, rect.id);

    // delete the inserted node
    await page.keyboard.press('Delete');
    await page.waitForFunction((id) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element?.mask?.points?.length === 4;
    }, rect.id);

    // Esc exits mask editing mode
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="mask-editing-overlay"]'));
    doc = await documentState(page);
    expect(elementById(doc, rect.id).mask.type).toBe('vector');
    await page.close();
  }, 30000);

  it('shows component override chips and resets fields through the GUI', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'C7 override reset regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('component fixture', [
        { type: 'element.create', payload: { id: 'ov_card', type: 'rectangle', x: 100, y: 100, width: 120, height: 70, fill: '#6366F1' } },
        { type: 'component.create', payload: { id: 'ov_component', elementIds: ['ov_card'] } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(400);

    // Override the fill through the canonical update path, then verify chips appear in the panel.
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'ov_card', fill: '#EF4444', strokeWidth: 4 } });
      if (!result.ok) throw new Error(result.error);
    });
    await clickScene(page, 130, 130);
    await page.waitForTimeout(400);
    const chipList = page.locator('[data-testid="override-chip-list"]');
    await chipList.scrollIntoViewIfNeeded();
    expect(await chipList.isVisible()).toBe(true);
    expect(await page.locator('[data-testid="override-chip-fill"]').isVisible()).toBe(true);
    expect(await page.locator('[data-testid="override-chip-strokeWidth"]').isVisible()).toBe(true);

    // Reset fill only through its chip button: fill returns to master, strokeWidth stays overridden.
    await page.getByRole('button', { name: 'Reset fill override' }).click();
    await page.waitForTimeout(300);
    const afterSelective = await page.evaluate(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'ov_card');
      return { fill: element.fill, strokeWidth: element.strokeWidth, overrides: element.componentOverrides ?? [] };
    });
    expect(afterSelective.fill).toBe('#6366F1');
    expect(afterSelective.strokeWidth).toBe(4);
    expect(afterSelective.overrides).toEqual(['strokeWidth']);

    // Reset all clears the remaining overrides.
    await page.locator('[data-testid="reset-all-overrides"]').click();
    await page.waitForTimeout(300);
    const afterAll = await page.evaluate(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'ov_card');
      return { strokeWidth: element.strokeWidth, overrides: element.componentOverrides ?? [] };
    });
    expect(afterAll.strokeWidth).toBe(0);
    expect(afterAll.overrides).toEqual([]);

    // One undo restores the override state.
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(300);
    const afterUndo = await page.evaluate(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'ov_card');
      return { strokeWidth: element.strokeWidth, overrides: element.componentOverrides ?? [] };
    });
    expect(afterUndo.strokeWidth).toBe(4);
    expect(afterUndo.overrides).toEqual(['strokeWidth']);
    await page.close();
  }, 45000);

  it('nests auto-layout containers through the Wrap button with undo (#45)', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      api.execute({ type: 'document.new', payload: { width: 900, height: 700 } });
      for (const command of [
        { type: 'element.create', payload: { id: 'nest_a', type: 'rectangle', x: 120, y: 120, width: 80, height: 40, fill: '#6366F1', name: 'Nest A' } },
        { type: 'element.create', payload: { id: 'nest_b', type: 'rectangle', x: 120, y: 200, width: 80, height: 40, fill: '#8B5CF6', name: 'Nest B' } },
        { type: 'element.create', payload: { id: 'nest_c', type: 'rectangle', x: 420, y: 120, width: 100, height: 60, fill: '#F59E0B', name: 'Nest C' } },
      ]) {
        const result = api.execute(command);
        if (!result.ok) throw new Error(result.error);
      }
    });
    await page.waitForTimeout(350);
    // create inner layout from two rectangles
    await page.locator('.layer-row').filter({ hasText: 'Nest A' }).locator('.layer-label').click();
    await page.locator('.layer-row').filter({ hasText: 'Nest B' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: 'Auto layout' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.type === 'layout'));
    // select inner layout + sibling, wrap in a new parent layout
    await page.locator('.layer-row').filter({ hasText: 'Layout' }).first().locator('.layer-label').click();
    await page.locator('.layer-row').filter({ hasText: 'Nest C' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: 'Wrap in new layout' }).click();
    await page.waitForFunction(() => {
      const elements = (window as any).wrivenStudio.getDocument().elements;
      const layouts = elements.filter((item: any) => item.type === 'layout');
      if (layouts.length !== 2) return false;
      const [inner, outer] = layouts[0].children.some((child: any) => child.id === 'nest_a') ? [layouts[0], layouts[1]] : [layouts[1], layouts[0]];
      return outer.children.some((child: any) => child.id === inner.id) && outer.children.some((child: any) => child.id === 'nest_c');
    });
    const doc = await documentState(page);
    const layouts = doc.elements.filter((element: any) => element.type === 'layout');
    expect(layouts.length).toBe(2);
    const inner = layouts.find((layout: any) => layout.children.some((child: any) => child.id === 'nest_a'));
    const outer = layouts.find((layout: any) => layout.children.some((child: any) => child.id === inner.id));
    expect(outer).toBeTruthy();
    expect(outer.children.map((child: any) => child.id)).toContain('nest_c');
    // inner children positioned relative to inner frame, which sits inside outer padding
    const nestA = elementById(doc, 'nest_a');
    expect(nestA.x).toBeCloseTo(inner.x + 20, 0);
    expect(inner.x).toBeCloseTo(outer.x + 20, 0);
    // one undo removes the outer wrap
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.filter((item: any) => item.type === 'layout').length === 1);
    await page.close();
  }, 45000);

  it('rejects grouped elements in auto layout with a visible error', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'C6 grouped rejection regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('grouped fixture', [
        { type: 'element.create', payload: { id: 'grp_a', type: 'rectangle', x: 100, y: 100, width: 60, height: 40, fill: '#EF4444' } },
        { type: 'element.create', payload: { id: 'grp_b', type: 'rectangle', x: 180, y: 100, width: 60, height: 40, fill: '#22C55E' } },
        { type: 'element.group', payload: { ids: ['grp_a', 'grp_b'], groupId: 'grp_pair' } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(300);

    // Select both grouped elements and click Auto layout — expect visible rejection, no layout created.
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(200);
    const button = page.getByRole('button', { name: 'Auto layout', exact: true });
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await page.waitForTimeout(300);
    const errorVisible = await page.locator('[data-testid="auto-layout-error"]').isVisible();
    expect(errorVisible).toBe(true);
    const errorText = await page.locator('[data-testid="auto-layout-error"]').textContent();
    expect(errorText).toMatch(/ungroup/i);
    const state = await page.evaluate(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return {
        layouts: doc.elements.filter((item: any) => item.type === 'layout').length,
        grouped: doc.elements.filter((item: any) => item.groupId === 'grp_pair').length,
      };
    });
    expect(state.layouts).toBe(0);
    expect(state.grouped).toBe(2);
    await page.close();
  }, 45000);

  it('duplicates auto layout frames recursively with remapped children', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'C6 duplicate regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('layout fixture', [
        { type: 'element.create', payload: { id: 'du_a', type: 'rectangle', x: 100, y: 100, width: 60, height: 40, fill: '#EF4444' } },
        { type: 'element.create', payload: { id: 'du_b', type: 'rectangle', x: 180, y: 100, width: 60, height: 40, fill: '#22C55E' } },
        { type: 'layout.apply', payload: { id: 'du_frame', childIds: ['du_a', 'du_b'], direction: 'horizontal', padding: 20, gap: 12 } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(300);

    // Agent API duplicate must recursively clone children with remapped ids.
    const duplicated = await page.evaluate(() => {
      const studio = (window as any).wrivenStudio;
      const result = studio.execute({ type: 'element.duplicate', payload: { id: 'du_frame', newId: 'du_frame_copy' } });
      if (!result.ok) throw new Error(result.error);
      const doc = studio.getDocument();
      const copy = doc.elements.find((item: any) => item.id === 'du_frame_copy');
      return {
        childIds: copy.children.map((child: any) => child.id),
        constraints: copy.children.map((child: any) => child.mainAxis),
        spawnedCount: copy.children.filter((child: any) => doc.elements.some((item: any) => item.id === child.id)).length,
        total: doc.elements.length,
      };
    });
    expect(duplicated.childIds).toHaveLength(2);
    expect(duplicated.childIds).not.toContain('du_a');
    expect(duplicated.childIds).not.toContain('du_b');
    expect(duplicated.spawnedCount).toBe(2);
    expect(duplicated.constraints).toEqual(['fixed', 'fixed']);
    expect(duplicated.total).toBe(6);

    // One undo removes the copy and its spawned children together.
    const undone = await page.evaluate(async () => {
      const studio = (window as any).wrivenStudio;
      await studio.undo();
      const doc = studio.getDocument();
      return { total: doc.elements.length, hasCopy: doc.elements.some((item: any) => item.id === 'du_frame_copy') };
    });
    expect(undone.total).toBe(3);
    expect(undone.hasCopy).toBe(false);

    // GUI copy/paste of the layout frame alone must include children.
    await page.evaluate(async () => {
      await (window as any).wrivenStudio.redo();
    });
    await page.waitForTimeout(300);
    const frameGeometry = await page.evaluate(() => {
      const copy = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'du_frame_copy');
      return { x: copy.x, y: copy.y, width: copy.width, height: copy.height };
    });
    const beforePaste = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.length);
    // Click the left padding strip of the frame copy so the frame itself is selected.
    await clickScene(page, frameGeometry.x + 8, frameGeometry.y + frameGeometry.height / 2);
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(400);
    const pasted = await page.evaluate(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const layouts = doc.elements.filter((item: any) => item.type === 'layout');
      const newest = layouts[layouts.length - 1];
      return {
        afterCount: doc.elements.length,
        childIds: newest.children.map((child: any) => child.id),
        spawned: newest.children.filter((child: any) => doc.elements.some((item: any) => item.id === child.id)).length,
      };
    });
    expect(pasted.afterCount).toBe(beforePaste + 3);
    expect(pasted.childIds).toHaveLength(2);
    expect(pasted.spawned).toBe(2);
  }, 45000);

  it('reorders auto layout children by dragging them on canvas', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'C6 drag reorder regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('layout fixture', [
        { type: 'element.create', payload: { id: 'lo_a', type: 'rectangle', x: 100, y: 100, width: 60, height: 40, fill: '#EF4444', name: 'Item A' } },
        { type: 'element.create', payload: { id: 'lo_b', type: 'rectangle', x: 180, y: 100, width: 60, height: 40, fill: '#22C55E', name: 'Item B' } },
        { type: 'element.create', payload: { id: 'lo_c', type: 'rectangle', x: 260, y: 100, width: 60, height: 40, fill: '#3B82F6', name: 'Item C' } },
        { type: 'layout.apply', payload: { id: 'lo_frame', childIds: ['lo_a', 'lo_b', 'lo_c'], direction: 'horizontal', padding: 20, gap: 12 } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(500);

    const before = await page.evaluate(() => {
      const layout = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_frame');
      return {
        order: layout.children.map((child: any) => child.id),
        a: (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_a'),
      };
    });
    expect(before.order).toEqual(['lo_a', 'lo_b', 'lo_c']);

    const aCenterX = before.a.x + before.a.width / 2;
    const aCenterY = before.a.y + before.a.height / 2;
    await clickScene(page, aCenterX, aCenterY);
    await page.waitForTimeout(200);
    await dragScene(page, { x: aCenterX, y: aCenterY }, { x: 170, y: 4 });
    await page.waitForFunction(() => {
      const layout = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_frame');
      return layout?.children?.map((child: any) => child.id).join(',') === 'lo_b,lo_c,lo_a';
    }, undefined, { timeout: 8000 });

    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => {
      const layout = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_frame');
      return layout?.children?.map((child: any) => child.id).join(',') === 'lo_a,lo_b,lo_c';
    });
    await page.keyboard.press('ControlOrMeta+y');
    await page.waitForFunction(() => {
      const layout = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_frame');
      return layout?.children?.map((child: any) => child.id).join(',') === 'lo_b,lo_c,lo_a';
    });

    const constraintKept = await page.evaluate(() => {
      const layout = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_frame');
      return layout.children.find((child: any) => child.id === 'lo_a');
    });
    expect(constraintKept.mainAxis).toBeDefined();

    const frameState = await page.evaluate(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const layout = doc.elements.find((item: any) => item.id === 'lo_frame');
      const childB = doc.elements.find((item: any) => item.id === 'lo_b');
      return { frameX: layout.x, frameY: layout.y, childX: childB.x, childY: childB.y };
    });
    const layoutObjectPoint = await page.evaluate(() => {
      const layout = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'lo_frame');
      return { x: layout.x + 10, y: layout.y + layout.height / 2 };
    });
    await clickScene(page, layoutObjectPoint.x, layoutObjectPoint.y);
    await page.waitForTimeout(200);
    const statusText = await page.locator('.statusbar').textContent();
    if (!statusText?.includes('1 selected')) throw new Error(`Frame was not selected before drag: ${statusText}`);
    await dragScene(page, layoutObjectPoint, { x: 40, y: 30 });
    await page.waitForTimeout(400);
    const afterFrameDrag = await page.evaluate(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const layout = doc.elements.find((item: any) => item.id === 'lo_frame');
      const childB = doc.elements.find((item: any) => item.id === 'lo_b');
      return { frameX: layout.x, frameY: layout.y, childX: childB.x, childY: childB.y };
    });
    expect(Math.abs((afterFrameDrag.frameX - frameState.frameX) - 40)).toBeLessThan(8);
    expect(Math.abs((afterFrameDrag.frameY - frameState.frameY) - 30)).toBeLessThan(8);
    expect(Math.abs((afterFrameDrag.childX - frameState.childX) - 40)).toBeLessThan(8);
    expect(Math.abs((afterFrameDrag.childY - frameState.childY) - 30)).toBeLessThan(8);
    expect(true).toBe(true);
  }, 45000);

  it('edits gradient stops visually through the stop bar', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(300, 200, 'C2 visual gradient regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: {
          id: 'grad_shape', type: 'rectangle', x: 50, y: 50, width: 160, height: 100, name: 'Gradient shape',
          fill: '#4F46E5',
          gradient: { type: 'linear', angle: 0, stops: [
            { offset: 0, color: '#4F46E5', opacity: 1 },
            { offset: 1, color: '#EC4899', opacity: 1 },
          ] },
        },
      });
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(400);
    await page.locator('.layer-row').filter({ hasText: 'Gradient shape' }).locator('.layer-label').click();
    await page.getByTestId('gradient-stop-bar').waitFor({ state: 'visible', timeout: 5000 });

    const marker = page.getByTestId('gradient-stop-marker-1');
    await marker.scrollIntoViewIfNeeded();
    const markerBox = await marker.boundingBox();
    const barBox = await page.getByTestId('gradient-stop-bar').boundingBox();
    if (!markerBox || !barBox) throw new Error('Missing gradient bar');
    const targetX = barBox.x + barBox.width * 0.6;
    await page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetX, markerBox.y + markerBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => {
      const shape = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'grad_shape');
      const stop = shape?.gradient?.stops?.find((item: any) => item.color === '#EC4899');
      return stop && Math.abs(stop.offset - 0.6) < 0.06;
    });

    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => {
      const shape = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'grad_shape');
      const stop = shape?.gradient?.stops?.find((item: any) => item.color === '#EC4899');
      return stop?.offset === 1;
    });
    await page.keyboard.press('ControlOrMeta+y');
    await page.waitForFunction(() => {
      const shape = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'grad_shape');
      const stop = shape?.gradient?.stops?.find((item: any) => item.color === '#EC4899');
      return stop && Math.abs(stop.offset - 0.6) < 0.06;
    });

    await page.getByTestId('gradient-stop-bar').scrollIntoViewIfNeeded();
    const barBox2 = await page.getByTestId('gradient-stop-bar').boundingBox();
    if (!barBox2) throw new Error('Missing gradient bar');
    await page.mouse.click(barBox2.x + barBox2.width * 0.3, barBox2.y + barBox2.height / 2);
    await page.waitForFunction(() => {
      const shape = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'grad_shape');
      return shape?.gradient?.stops?.length === 3;
    });

    await page.getByLabel('Gradient angle slider').fill('90');
    await page.waitForFunction(() => {
      const shape = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'grad_shape');
      return shape?.gradient?.angle === 90;
    });
    expect(true).toBe(true);
  }, 45000);

  it('drags image content inside its frame directly on canvas', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(300, 200, 'C3 direct pan regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 80;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ff0000';
      context.fillRect(0, 0, 50, 80);
      context.fillStyle = '#00ff00';
      context.fillRect(50, 0, 50, 80);
      const dataUrl = canvas.toDataURL('image/png');
      const result = (window as any).wrivenStudio.transaction('image pan fixture', [
        { type: 'asset.import', payload: { asset: { id: 'pan_asset', name: 'stripes.png', mimeType: 'image/png', dataUrl, width: 100, height: 80 } } },
        { type: 'element.create', payload: { id: 'pan_image', type: 'image', assetId: 'pan_asset', x: 100, y: 60, width: 100, height: 80, name: 'Pan test image' } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(500);
    await page.locator('.layer-row').filter({ hasText: 'Pan test image' }).locator('.layer-label').click();

    const canvasBox = await page.locator('.upper-canvas').boundingBox();
    if (!canvasBox) throw new Error('Missing canvas');
    await page.mouse.dblclick(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    await page.getByTestId('image-pan-surface').waitFor({ state: 'visible', timeout: 5000 });

    const zoom = await page.evaluate(() => {
      const zoomControl = document.querySelector('.zoom-value');
      return Number(zoomControl?.getAttribute('data-zoom') ?? 1);
    });
    const dragSurface = async (dx: number, dy: number) => {
      const target = page.getByTestId('image-pan-surface');
      const box = await target.boundingBox();
      if (!box) throw new Error('Missing pan surface');
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + dx, cy + dy, { steps: 8 });
      await page.mouse.up();
    };

    await dragSurface(40, 20);
    const expectedPanX = 40 / zoom;
    const expectedPanY = 20 / zoom;
    await page.waitForFunction(({ panX, panY }) => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'pan_image');
      return Math.abs(image?.panX - panX) < 1.5 && Math.abs(image?.panY - panY) < 1.5;
    }, { panX: expectedPanX, panY: expectedPanY });

    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'pan_image');
      return (image?.panX ?? 0) === 0 && (image?.panY ?? 0) === 0;
    });
    await page.keyboard.press('ControlOrMeta+y');
    await page.waitForFunction(({ panX }) => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'pan_image');
      return Math.abs(image?.panX - panX) < 1.5;
    }, { panX: expectedPanX });

    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'pan_image', rotation: 90 } });
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(300);
    await page.getByTestId('image-pan-surface').waitFor({ state: 'visible', timeout: 5000 });
    const beforeRotate = await page.evaluate(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'pan_image');
      return { panX: image.panX, panY: image.panY };
    });
    await dragSurface(30, 0);
    await page.waitForFunction(({ panX, panY, zoom }) => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'pan_image');
      return Math.abs(image?.panX - panX) < 1.5 && Math.abs((image?.panY - panY) + 30 / zoom) < 1.5;
    }, { panX: beforeRotate.panX, panY: beforeRotate.panY, zoom });

    await page.keyboard.press('Escape');
    await page.getByTestId('toggle-image-pan-mode').click();
    await page.getByTestId('image-pan-surface').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('toggle-image-pan-mode').click();
    await page.getByTestId('image-pan-surface').waitFor({ state: 'hidden', timeout: 5000 });

    await page.getByTitle('Save locally').click();
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio?.getDocument?.().elements.find((item: any) => item.id === 'pan_image');
      return image && Math.abs((image.panY ?? 0)) > 1;
    }, undefined, { timeout: 10000 });
    expect(true).toBe(true);
  }, 45000);

  it('edits image mask, pan and adjustments through the GUI with agent and render parity', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(300, 200, 'C3 image edit regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 80;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ff0000';
      context.fillRect(0, 0, 50, 80);
      context.fillStyle = '#00ff00';
      context.fillRect(50, 0, 50, 80);
      const dataUrl = canvas.toDataURL('image/png');
      const result = (window as any).wrivenStudio.transaction('C3 image fixture', [
        { type: 'asset.import', payload: { asset: { id: 'c3_asset', name: 'stripes.png', mimeType: 'image/png', dataUrl, width: 100, height: 80 } } },
        { type: 'element.create', payload: { id: 'c3_image', type: 'image', assetId: 'c3_asset', x: 100, y: 100, width: 100, height: 80, name: 'C3 test image' } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.waitForTimeout(500);
    await page.locator('.layer-row').filter({ hasText: 'C3 test image' }).locator('.layer-label').click();

    await page.getByLabel('Crop X').fill('20');
    await page.getByLabel('Crop X').blur();
    await page.getByLabel('Crop W').fill('60');
    await page.getByLabel('Crop W').blur();
    await page.getByLabel('Pan X').fill('30');
    await page.getByLabel('Pan X').blur();
    await page.getByLabel('Pan Y').fill('10');
    await page.getByLabel('Pan Y').blur();
    await page.getByLabel('Mask').selectOption('ellipse');
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image');
      return image?.cropX === 20 && image?.cropWidth === 60 && image?.panX === 30 && image?.panY === 10 && image?.mask?.type === 'ellipse';
    });

    const exportPixels = async () => page.evaluate(async () => {
      const dataUrl = await (window as any).wrivenStudio.exportPng(1);
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const sample = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
      return {
        width: canvas.width,
        height: canvas.height,
        center: sample(150, 140),
        leftCenter: sample(101, 140),
        lowerRightInside: sample(196, 176),
      };
    });

    const masked = await exportPixels();
    expect(masked.width).toBe(300);
    expect(masked.height).toBe(200);
    expect(masked.leftCenter.slice(0, 3)).toEqual([255, 255, 255]);
    expect(masked.lowerRightInside.slice(0, 3)).toEqual([255, 255, 255]);
    expect(masked.center[0]).toBeGreaterThan(180);
    expect(masked.center[1]).toBeLessThan(80);

    const setRange = async (label: string, value: number) => {
      await page.evaluate(({ label, value }) => {
        const field = [...document.querySelectorAll('.properties-content label')].find((item) => item.querySelector('span')?.textContent === label);
        const input = field?.querySelector('input[type="range"]') as HTMLInputElement | null;
        if (!input) throw new Error(`Missing range ${label}`);
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, String(value));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, { label, value });
    };
    await setRange('Brightness', 20);
    await setRange('Contrast', 10);
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image');
      return image?.adjustments?.brightness === 0.2 && image?.adjustments?.contrast === 0.1;
    });
    await page.waitForTimeout(500);
    const adjusted = await exportPixels();
    expect(adjusted.center[1]).toBeGreaterThan(masked.center[1] + 10);

    await page.getByRole('button', { name: 'Reset adjustments' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image')?.adjustments === undefined);
    await page.waitForTimeout(500);
    const reset = await exportPixels();
    expect(Math.abs(reset.center[0] - masked.center[0])).toBeLessThanOrEqual(2);
    expect(Math.abs(reset.center[1] - masked.center[1])).toBeLessThanOrEqual(2);

    await dragScene(page, { x: 150, y: 140 }, { x: 30, y: 20 });
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image');
      return image && image.x !== 100 && image.y !== 100;
    });
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image');
      return image?.x === 100 && image?.y === 100;
    });

    await page.getByLabel('Mask').selectOption('none');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image')?.mask === undefined);
    await page.waitForTimeout(500);
    const unmasked = await exportPixels();
    expect(Math.min(...unmasked.lowerRightInside.slice(0, 3))).toBeLessThan(250);
    expect(unmasked.lowerRightInside[1]).toBeGreaterThan(100);

    await page.getByRole('button', { name: 'Reset pan' }).click();
    await page.waitForFunction(() => {
      const image = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_image');
      return image?.panX === 0 && image?.panY === 0 && image?.cropX === 20 && image?.cropWidth === 60;
    });

    await page.evaluate(() => {
      const created = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: {
          id: 'c3_agent_image',
          type: 'image',
          assetId: 'c3_asset',
          name: 'C3 agent image',
          x: 220,
          y: 20,
          width: 60,
          height: 50,
          cropX: 10,
          cropY: 5,
          cropWidth: 70,
          cropHeight: 60,
          panX: -12,
          panY: 8,
          mask: { type: 'ellipse' },
          adjustments: { brightness: -0.15, contrast: 0.25 },
          rotation: 8,
        },
      });
      if (!created.ok) throw new Error(created.error);
    });
    const agentImage = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c3_agent_image'));
    expect(agentImage).toMatchObject({
      panX: -12,
      panY: 8,
      mask: { type: 'ellipse' },
      adjustments: { brightness: -0.15, contrast: 0.25 },
      cropX: 10,
      cropWidth: 70,
    });

    const reopened = await page.evaluate(() => {
      const document = (window as any).wrivenStudio.getDocument();
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: JSON.parse(JSON.stringify(document)) } });
      if (!result.ok) throw new Error(result.error);
      return (window as any).wrivenStudio.getDocument();
    });
    expect(reopened.elements.find((item: any) => item.id === 'c3_image')).toMatchObject({ cropX: 20, cropWidth: 60, panX: 0, panY: 0 });
    expect(reopened.elements.find((item: any) => item.id === 'c3_agent_image')).toMatchObject({ panX: -12, mask: { type: 'ellipse' }, adjustments: { contrast: 0.25 } });
    await page.waitForTimeout(500);

    const document = await documentState(page);
    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const previewDataUrl = await page.evaluate(() => (window as any).wrivenStudio.preview(300));
    const headlessPng = await renderDocumentImage(document, 'png', 1);
    const comparison = await page.evaluate(async ({ browserDataUrl, previewDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(image, 0, 0);
        return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      const compare = (left: any, right: any) => {
        if (left.width !== right.width || left.height !== right.height) return { sameSize: false, differentPixels: -1, totalPixels: 0, maxDelta: 255, ratio: 1 };
        let differentPixels = 0;
        let maxDelta = 0;
        for (let index = 0; index < left.data.length; index += 4) {
          const delta = Math.max(
            Math.abs(left.data[index] - right.data[index]),
            Math.abs(left.data[index + 1] - right.data[index + 1]),
            Math.abs(left.data[index + 2] - right.data[index + 2]),
            Math.abs(left.data[index + 3] - right.data[index + 3]),
          );
          if (delta > 2) differentPixels += 1;
          maxDelta = Math.max(maxDelta, delta);
        }
        const totalPixels = left.width * left.height;
        return { sameSize: true, differentPixels, totalPixels, maxDelta, ratio: differentPixels / totalPixels };
      };
      const [browserImage, previewImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(previewDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      return {
        width: browserImage.width,
        height: browserImage.height,
        previewVsExport: compare(previewImage, browserImage),
        browserVsHeadless: compare(browserImage, headlessImage),
      };
    }, { browserDataUrl, previewDataUrl, headlessBase64: headlessPng.toString('base64') });
    expect(comparison.width).toBe(300);
    expect(comparison.height).toBe(200);
    expect(comparison.previewVsExport).toMatchObject({ sameSize: true, differentPixels: 0, maxDelta: 0 });
    expect(comparison.browserVsHeadless).toMatchObject({ sameSize: true, differentPixels: 0, maxDelta: 0 });
    console.log('c3-render-parity', JSON.stringify(comparison));
    await page.close();
  }, 45000);

  it('multi-selects two layers and drags them together', async () => {
    const page = await createEditorPage();
    const rectId = await addShape(page, 'Rectangle', 880, 880);
    const ellipseId = await addShape(page, 'Ellipse', 240, 880);
    const before = await documentState(page);
    const rectBefore = elementById(before, rectId);
    const ellipseBefore = elementById(before, ellipseId);

    const rectRow = page.locator('.layer-row').filter({ hasText: 'Rectangle' }).first();
    const box = await rectRow.boundingBox();
    if (!box) throw new Error('Rectangle layer row not visible');
    await page.keyboard.down('Control');
    await page.mouse.click(box.x + 42, box.y + box.height / 2);
    await page.keyboard.up('Control');
    await page.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('2 selected'));

    await dragScene(page, { x: ellipseBefore.x + ellipseBefore.width / 2, y: ellipseBefore.y + ellipseBefore.height / 2 }, { x: 40, y: 25 });
    await page.waitForFunction(({ rectId, ellipseId, rx, ex }) => {
      const doc = (window as any).wrivenStudio.getDocument();
      const rect = doc.elements.find((item: any) => item.id === rectId);
      const ellipse = doc.elements.find((item: any) => item.id === ellipseId);
      return rect && ellipse && Math.round(rect.x) !== Math.round(rx) && Math.round(ellipse.x) !== Math.round(ex);
    }, { rectId, ellipseId, rx: rectBefore.x, ex: ellipseBefore.x });

    const after = await documentState(page);
    expect(Math.round(elementById(after, rectId).x - rectBefore.x)).toBeGreaterThanOrEqual(39);
    expect(Math.round(elementById(after, rectId).x - rectBefore.x)).toBeLessThanOrEqual(41);
    expect(Math.round(elementById(after, ellipseId).x - ellipseBefore.x)).toBeGreaterThanOrEqual(39);
    expect(Math.round(elementById(after, ellipseId).x - ellipseBefore.x)).toBeLessThanOrEqual(41);
    await page.close();
  }, 30000);

  it('shares an editor link with presence, comments, polling sync, and viewer read-only guard', async () => {
    const owner = await createEditorPage();
    const email = `share-${Date.now()}@example.com`;
    await owner.getByLabel('Email').fill(email);
    await owner.getByText('Need account?').click();
    await owner.getByLabel('Name', { exact: true }).fill('Share Owner');
    await owner.getByLabel('Password').fill('password123');
    await owner.getByRole('button', { name: 'Create account' }).click();
    await owner.waitForSelector('text=Save current to cloud');
    await owner.getByRole('button', { name: 'Save current to cloud' }).click();
    await owner.waitForSelector('.cloud-design-row');

    await owner.getByRole('button', { name: 'Copy editor link' }).click();
    await owner.waitForSelector('.share-link-input');
    const editorLink = await owner.locator('.share-link-input').inputValue();
    expect(editorLink).toContain('?share=');

    const openShared = async (link: string) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
      const shared = await context.newPage();
      await shared.goto(link, { waitUntil: 'networkidle' });
      await shared.waitForSelector('.upper-canvas');
      await shared.waitForFunction(() => typeof (window as any).wrivenStudio?.collaboration?.state === 'function');
      await shared.waitForSelector('.collaboration-panel');
      return shared;
    };

    const first = await openShared(editorLink);
    const second = await openShared(editorLink);
    await first.getByLabel('Guest display name').fill('Alpha');
    await second.getByLabel('Guest display name').fill('Beta');

    await first.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.rename', payload: { name: 'Shared Collaborative Design' } }));
    await first.waitForFunction(() => (window as any).wrivenStudio.collaboration.state().conflict === undefined);
    await second.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'Shared Collaborative Design', undefined, { timeout: 9000 });

    await second.getByLabel('Comment on current page').fill('Please tighten the headline spacing');
    await second.getByRole('button', { name: 'Add comment' }).click();
    await second.waitForSelector('text=Please tighten the headline spacing');
    await first.waitForSelector('text=Please tighten the headline spacing', { timeout: 9000 });
    await first.waitForSelector('text=Beta', { timeout: 9000 });

    await second.locator('.layer-row').first().click();
    await second.waitForFunction(() => document.querySelectorAll('.collaboration-panel').length === 1);
    await second.waitForSelector('label:has-text("Comment on")');

    await owner.getByRole('button', { name: 'Copy viewer link' }).click();
    await owner.waitForFunction((previous) => {
      const input = document.querySelector('.share-link-input') as HTMLInputElement | null;
      return Boolean(input?.value.includes('?share=') && input.value !== previous);
    }, editorLink);
    const viewerLink = await owner.locator('.share-link-input').inputValue();
    expect(viewerLink).not.toBe(editorLink);
    const viewer = await openShared(viewerLink);
    await viewer.waitForSelector('text=View-only link');
    expect(await viewer.evaluate(() => (window as any).wrivenStudio.getDocument().name)).toBe('Shared Collaborative Design');
    const mutation = await viewer.evaluate(() => (window as any).wrivenStudio.execute({ type: 'document.rename', payload: { name: 'Viewer should not edit' } }));
    expect(mutation.ok).toBe(false);
    expect((await viewer.evaluate(() => (window as any).wrivenStudio.getDocument().name))).not.toBe('Viewer should not edit');

    await viewer.close();
    await first.close();
    await second.close();
    await owner.close();
  }, 45000);


  it('prevents document mutation during animation preview and exports an animated WebM', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'animated_rect', type: 'rectangle', x: 500, y: 500, width: 180, height: 120, fill: '#EF4444', strokeWidth: 0, name: 'Animated rectangle' },
      });
      (window as any).wrivenStudio.execute({
        type: 'animation.set',
        payload: { id: 'animated_rect', preset: 'slide-up', durationMs: 500, delayMs: 80, easing: 'linear', loop: false },
      });
    });
    await page.locator('.layer-row').filter({ hasText: 'Animated rectangle' }).first().locator('.layer-label').click();
    await page.waitForSelector('.animation-panel');
    expect(await page.locator('.animation-panel input[type="checkbox"]').first().isChecked()).toBe(true);

    const before = await documentState(page);
    const animatedBefore = elementById(before, 'animated_rect');
    await page.getByRole('button', { name: 'Preview object' }).click();
    await page.waitForTimeout(180);
    const during = elementById(await documentState(page), 'animated_rect');
    expect(during).toMatchObject({ x: animatedBefore.x, y: animatedBefore.y, opacity: animatedBefore.opacity });
    await page.waitForTimeout(800);
    const after = elementById(await documentState(page), 'animated_rect');
    expect(after).toMatchObject({ x: animatedBefore.x, y: animatedBefore.y, opacity: animatedBefore.opacity });

    const exported = await page.evaluate(() => (window as any).wrivenStudio.exportAnimationWebm());
    expect(exported.durationMs).toBeGreaterThanOrEqual(500);
    expect(exported.mimeType).toContain('webm');
    expect(exported.dataUrl).toMatch(/^data:video\/webm/);
    expect(exported.dataUrl.length).toBeGreaterThan(1000);
    await page.close();
  }, 30000);



  it('flips an object through the GUI using the transform command', async () => {
    const page = await createEditorPage();
    const id = await addShape(page, 'Rectangle', 910, 900);
    await page.locator('.layer-row').filter({ hasText: 'Rectangle' }).first().locator('.layer-label').click();
    await page.getByTitle('Flip horizontal').click();
    await page.waitForFunction((elementId) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === elementId)?.flipX === true, id);
    await page.getByTitle('Flip vertical').click();
    await page.waitForFunction((elementId) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === elementId);
      return element?.flipX === true && element?.flipY === true;
    }, id);
    await page.close();
  }, 30000);

  it('uses GUI arrange and style copy controls for layout parity operations', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      (window as any).wrivenStudio.transaction('Arrange parity fixture', [
        { type: 'element.create', payload: { id: 'alpha_shape', type: 'rectangle', name: 'Alpha shape', x: 100, y: 100, width: 100, height: 80, fill: '#111111', opacity: 0.5 } },
        { type: 'element.create', payload: { id: 'beta_shape', type: 'rectangle', name: 'Beta shape', x: 300, y: 180, width: 100, height: 80, fill: '#222222', opacity: 1 } },
        { type: 'element.create', payload: { id: 'gamma_shape', type: 'rectangle', name: 'Gamma shape', x: 600, y: 260, width: 100, height: 80, fill: '#333333', opacity: 1 } },
      ]);
    });
    await page.waitForTimeout(300);

    await page.locator('.layer-row').filter({ hasText: 'Alpha shape' }).locator('.layer-label').click();
    await page.locator('.layer-row').filter({ hasText: 'Beta shape' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.locator('.layer-row').filter({ hasText: 'Gamma shape' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.getByTitle('Align top').click();
    await page.waitForFunction(() => ['alpha_shape', 'beta_shape', 'gamma_shape'].every((id) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id)?.y === 100));

    await page.getByTitle('Distribute horizontally').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return ['alpha_shape', 'beta_shape', 'gamma_shape'].map((id) => doc.elements.find((item: any) => item.id === id)?.x).join(',') === '100,350,600';
    });

    await page.locator('.layer-row').filter({ hasText: 'Alpha shape' }).locator('.layer-label').click();
    await page.getByTitle('Copy style').click();
    await page.locator('.layer-row').filter({ hasText: 'Beta shape' }).locator('.layer-label').click();
    await page.getByTitle(/Paste style from alpha_shape/).click();
    await page.waitForFunction(() => {
      const beta = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'beta_shape');
      return beta?.fill === '#111111' && beta?.opacity === 0.5;
    });

    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('Rich style copy fixture', [
        { type: 'element.create', payload: { id: 'rich_style_source', type: 'text', name: 'Rich style source', content: 'abcdef', x: 100, y: 380, width: 180, height: 50, fontSize: 24 } },
        { type: 'text.format', payload: { id: 'rich_style_source', start: 2, end: 4, style: { fontWeight: 700, color: '#EC4899' } } },
        { type: 'element.create', payload: { id: 'rich_style_target', type: 'text', name: 'Rich style target', content: 'wxyz', x: 340, y: 380, width: 180, height: 50, fontSize: 24 } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });
    await page.locator('.layer-row').filter({ hasText: 'Rich style source' }).locator('.layer-label').click();
    await page.getByTitle('Copy style').click();
    await page.locator('.layer-row').filter({ hasText: 'Rich style target' }).locator('.layer-label').click();
    await page.getByTitle(/Paste style from rich_style_source/).click();
    await page.waitForFunction(() => {
      const target = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'rich_style_target');
      return target?.styleRanges?.[0]?.start === 1 && target?.styleRanges?.[0]?.end === 3 && target?.styleRanges?.[0]?.style?.color === '#EC4899';
    });
    expect(await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'rich_style_target')?.styleRanges)).toEqual([
      { start: 1, end: 3, style: { fontWeight: 700, color: '#EC4899' } },
    ]);
    await page.close();
  }, 30000);

  it('matches the browser preview with the PNG export pixel pipeline', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const asset = {
        id: 'pixel_asset',
        name: 'pixel.png',
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        width: 100,
        height: 80,
      };
      (window as any).wrivenStudio.transaction('Render comparison fixture', [
        { type: 'document.resize', payload: { width: 400, height: 300 } },
        { type: 'document.background', payload: { color: '#F8FAFC' } },
        { type: 'asset.import', payload: { asset } },
        { type: 'element.create', payload: { id: 'compare_bg', type: 'rectangle', x: 20, y: 20, width: 200, height: 120, fill: '#6366F1', radius: 18, shadow: { color: '#000000', blur: 10, offsetX: 3, offsetY: 5 } } },
        { type: 'element.create', payload: { id: 'compare_text', type: 'text', content: 'Tiếng Việt\nXuất PNG', x: 40, y: 45, width: 300, height: 90, fontSize: 30, fontWeight: 700, color: '#111827' } },
        { type: 'element.create', payload: { id: 'compare_image', type: 'image', assetId: 'pixel_asset', x: 240, y: 120, width: 100, height: 80, cropX: 10, cropY: 10, cropWidth: 70, cropHeight: 50, rotation: 8 } },
      ]);
    });

    const comparison = await page.evaluate(async () => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Missing canvas context');
        context.drawImage(image, 0, 0);
        return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      const [previewUrl, exportUrl] = await Promise.all([
        (window as any).wrivenStudio.preview(200),
        (window as any).wrivenStudio.exportPng(0.5),
      ]);
      const [preview, exported] = await Promise.all([decode(previewUrl), decode(exportUrl)]);
      if (preview.width !== exported.width || preview.height !== exported.height) {
        return { sameSize: false, previewWidth: preview.width, exportWidth: exported.width, differentPixels: -1, totalPixels: 0, maxDelta: 255 };
      }
      let differentPixels = 0;
      let maxDelta = 0;
      for (let index = 0; index < preview.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(preview.data[index] - exported.data[index]),
          Math.abs(preview.data[index + 1] - exported.data[index + 1]),
          Math.abs(preview.data[index + 2] - exported.data[index + 2]),
          Math.abs(preview.data[index + 3] - exported.data[index + 3]),
        );
        if (delta > 0) differentPixels += 1;
        maxDelta = Math.max(maxDelta, delta);
      }
      return { sameSize: true, width: preview.width, height: preview.height, differentPixels, totalPixels: preview.width * preview.height, maxDelta };
    });

    expect(comparison.sameSize).toBe(true);
    expect(comparison.width).toBe(200);
    expect(comparison.height).toBe(150);
    expect(comparison.differentPixels / comparison.totalPixels).toBeLessThanOrEqual(0.001);
    expect(comparison.maxDelta).toBeLessThanOrEqual(2);
    console.log('preview-export-comparison', JSON.stringify(comparison));
    await page.close();
  }, 30000);

  it('reuses unchanged renderer objects and avoids full syncs for selection changes', async () => {
    const page = await createEditorPage();
    const initialSyncs = await page.evaluate(() => ((window as any).wrivenStudio.performance()?.documentSyncs ?? 0));
    await page.evaluate(() => {
      const commands = Array.from({ length: 80 }, (_, index) => ({
        type: 'element.create',
        payload: {
          id: `perf_shape_${index}`,
          type: 'rectangle',
          x: 40 + (index % 10) * 80,
          y: 40 + Math.floor(index / 10) * 80,
          width: 48,
          height: 42,
          fill: '#6366F1',
          strokeWidth: 0,
          name: `Perf shape ${index}`,
        },
      }));
      (window as any).wrivenStudio.transaction('Renderer performance fixture', commands);
    });
    await page.waitForFunction((count) => (window as any).wrivenStudio.performance()?.documentSyncs > count, initialSyncs);
    await page.waitForTimeout(120);

    const beforeSelection = await page.evaluate(() => (window as any).wrivenStudio.performance());
    await page.locator('.layer-row').filter({ hasText: 'Perf shape 0' }).first().locator('.layer-label').click();
    await page.waitForFunction((count) => (window as any).wrivenStudio.performance()?.selectionSyncs > count, beforeSelection.selectionSyncs);
    const afterSelection = await page.evaluate(() => (window as any).wrivenStudio.performance());
    expect(afterSelection.documentSyncs).toBe(beforeSelection.documentSyncs);
    expect(afterSelection.selectionSyncs).toBe(beforeSelection.selectionSyncs + 1);

    const beforeUpdate = await page.evaluate(() => (window as any).wrivenStudio.performance());
    await page.evaluate(() => {
      (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'perf_shape_0', x: 45 } });
    });
    await page.waitForFunction((count) => (window as any).wrivenStudio.performance()?.documentSyncs > count, beforeUpdate.documentSyncs);
    const afterUpdate = await page.evaluate(() => (window as any).wrivenStudio.performance());
    expect(afterUpdate.lastObjectsReused).toBeGreaterThanOrEqual(75);
    expect(afterUpdate.lastObjectsCreated).toBeLessThanOrEqual(8);
    console.log('renderer-performance-stats', JSON.stringify(afterUpdate));
    await page.close();
  }, 30000);


  it('covers document, page, data preview, and animation controls through the GUI', async () => {
    const page = await createEditorPage();

    await page.getByLabel('Document name').fill('B5 Document');
    await page.getByLabel('Document name').press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().name === 'B5 Document');

    await page.getByLabel('Width', { exact: true }).fill('1200');
    await page.getByLabel('Width', { exact: true }).press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().width === 1200);
    await page.getByLabel('Height', { exact: true }).fill('900');
    await page.getByLabel('Height', { exact: true }).press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().height === 900);
    await page.locator('.properties-content input[type="color"]').first().evaluate((input: HTMLInputElement) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '#112233');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().background === '#112233');

    await page.getByTitle('Add page').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 2);
    await page.evaluate(() => (window as any).wrivenStudio.execute({
      type: 'element.create',
      payload: { id: 'b5_page_object', type: 'rectangle', name: 'B5 page object', x: 120, y: 120, width: 120, height: 90, fill: '#2563EB' },
    }));
    await page.getByTitle('Duplicate page').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 3);
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.elements.some((element: any) => element.pageId === doc.activePageId && element.name === 'B5 page object');
    });

    page.once('dialog', (dialog) => void dialog.accept('B5 Renamed Page'));
    await page.getByTitle('Rename page').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.pages.find((item: any) => item.id === doc.activePageId)?.name === 'B5 Renamed Page';
    });

    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByTitle('Delete page').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 2);

    await page.evaluate(() => (window as any).wrivenStudio.execute({
      type: 'element.create',
      payload: { id: 'b5_binding', type: 'text', content: '{{headline}}', x: 180, y: 260, width: 620, height: 80, role: 'headline' },
    }));
    await page.getByLabel('Data rows').fill('headline\nPreview Headline');
    await page.getByRole('button', { name: 'Preview first row' }).click();
    await page.waitForSelector('text=Applied first row');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.id === 'b5_binding')?.content === 'Preview Headline');

    await page.locator('.layer-row').filter({ hasText: 'B5 page object' }).first().locator('.layer-label').click();
    await page.getByLabel('Enable animation').check();
    await page.waitForFunction(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_page_object');
      return element?.animation?.preset === 'fade' && element?.animation?.durationMs === 700;
    });
    await page.getByLabel('Enable animation').uncheck();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_page_object')?.animation === undefined);
    await page.close();
  }, 30000);

  it('covers layer visibility, lock, ordering, center, inspect, and validate controls through the GUI', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      (window as any).wrivenStudio.transaction('B5 layer fixture', [
        { type: 'element.create', payload: { id: 'b5_first', type: 'rectangle', name: 'B5 first', x: 120, y: 140, width: 120, height: 90, fill: '#DC2626' } },
        { type: 'element.create', payload: { id: 'b5_second', type: 'rectangle', name: 'B5 second', x: 300, y: 140, width: 120, height: 90, fill: '#2563EB' } },
      ]);
    });
    await page.waitForTimeout(250);

    const firstRow = page.locator('.layer-row').filter({ hasText: 'B5 first' }).first();
    await firstRow.hover();
    await firstRow.getByTitle('Hide layer').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_first')?.visible === false);
    await firstRow.getByTitle('Show layer').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_first')?.visible === true);

    await firstRow.hover();
    await firstRow.getByTitle('Lock layer').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_first')?.locked === true);
    await firstRow.getByTitle('Unlock layer').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_first')?.locked === false);

    const indexes = () => page.evaluate(() => {
      const elements = (window as any).wrivenStudio.getDocument().elements;
      return { first: elements.findIndex((item: any) => item.id === 'b5_first'), second: elements.findIndex((item: any) => item.id === 'b5_second') };
    });
    const beforeOrder = await indexes();
    expect(beforeOrder.first).toBeLessThan(beforeOrder.second);
    await firstRow.hover();
    await firstRow.getByTitle('Bring forward').click();
    await page.waitForFunction(() => {
      const elements = (window as any).wrivenStudio.getDocument().elements;
      return elements.findIndex((item: any) => item.id === 'b5_first') > elements.findIndex((item: any) => item.id === 'b5_second');
    });
    await firstRow.hover();
    await firstRow.getByTitle('Send backward').click();
    await page.waitForFunction(() => {
      const elements = (window as any).wrivenStudio.getDocument().elements;
      return elements.findIndex((item: any) => item.id === 'b5_first') < elements.findIndex((item: any) => item.id === 'b5_second');
    });

    await firstRow.locator('.layer-label').click();
    await page.getByTitle('Center horizontally').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const element = doc.elements.find((item: any) => item.id === 'b5_first');
      return Math.abs(element.x - (doc.width - element.width) / 2) < 0.01;
    });
    await page.getByTitle('Center vertically').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const element = doc.elements.find((item: any) => item.id === 'b5_first');
      return Math.abs(element.y - (doc.height - element.height) / 2) < 0.01;
    });

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Inspect' }).click();
    await page.waitForFunction(() => document.querySelector('.agent-output')?.textContent?.includes('"elementCount"'));
    await page.locator('.agent-actions button').nth(1).click();
    await page.waitForFunction(() => document.querySelector('.agent-output')?.textContent?.includes('"valid"'));
    await page.getByTitle('Validate document').click();
    await page.waitForSelector('.validation-popover');
    await page.close();
  }, 30000);




  it('covers typography controls through the GUI and export rendering', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(600, 300, 'Typography regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'typography_text', type: 'text', name: 'Typography regression text', content: 'Typography', x: 50, y: 70, width: 500, height: 110, fontSize: 42, fontWeight: 700, color: '#111827', lineHeight: 1.2 },
      });
      if (!result.ok) throw new Error(result.error);
    });
    await page.locator('.layer-row').filter({ hasText: 'Typography regression text' }).first().locator('.layer-label').click();

    const exportMetrics = async () => {
      const dataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
      const metrics = await page.evaluate(`(async (source) => {
        const image = new Image();
        image.src = source;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let minX = canvas.width;
        let minY = canvas.height;
        let maxX = -1;
        let maxY = -1;
        let inkPixels = 0;
        for (let y = 0; y < canvas.height; y += 1) {
          for (let x = 0; x < canvas.width; x += 1) {
            const offset = (y * canvas.width + x) * 4;
            const dark = pixels[offset] + pixels[offset + 1] + pixels[offset + 2] < 240;
            if (!dark) continue;
            inkPixels += 1;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
        return { width: maxX - minX + 1, height: maxY - minY + 1, inkPixels, canvasWidth: canvas.width, canvasHeight: canvas.height };
      })(${JSON.stringify(dataUrl)})`);
      return { dataUrl, metrics };
    };

    const baseline = await exportMetrics();
    expect(baseline.metrics.canvasWidth).toBe(600);
    expect(baseline.metrics.canvasHeight).toBe(300);
    expect(baseline.metrics.inkPixels).toBeGreaterThan(1000);

    await page.getByLabel('Style', { exact: true }).selectOption('italic');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'typography_text')?.fontStyle === 'italic');
    const italic = await exportMetrics();
    expect(italic.dataUrl).not.toBe(baseline.dataUrl);

    await page.getByLabel('Underline', { exact: true }).check();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'typography_text')?.underline === true);
    const underlined = await exportMetrics();
    expect(underlined.metrics.inkPixels).toBeGreaterThan(italic.metrics.inkPixels);

    const spacing = page.getByLabel('Spacing', { exact: true });
    await spacing.fill('4');
    await spacing.press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'typography_text')?.letterSpacing === 4);
    const spaced = await exportMetrics();
    expect(spaced.metrics.width).toBeGreaterThan(underlined.metrics.width + 20);

    const lineHeight = page.getByLabel('Line', { exact: true });
    await lineHeight.fill('1.5');
    await lineHeight.press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'typography_text')?.lineHeight === 1.5);

    const finalElement = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'typography_text'));
    expect(finalElement).toMatchObject({ fontStyle: 'italic', underline: true, letterSpacing: 4, lineHeight: 1.5 });
    await page.close();
  }, 30000);

  it('formats separate Vietnamese rich-text ranges inline and preserves them through editing and undo', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'Rich text regression');
    await page.evaluate((designDocument) => {
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!result.ok) throw new Error(result.error);
    }, blank);
    const content = 'Xin chào Việt Nam đẹp tươi';
    await page.evaluate((text) => {
      const result = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'rich_text_gui', type: 'text', name: 'Rich text regression', content: text, x: 40, y: 40, width: 220, height: 120, fontSize: 24, fontWeight: 500, color: '#111827' },
      });
      if (!result.ok) throw new Error(result.error);
    }, content);

    const collapseToTextEnd = async (length: number) => {
      await page.keyboard.press('Control+a');
      await page.keyboard.press('ArrowRight');
      return length;
    };
    const selectRange = async (length: number, start: number, end: number) => {
      await collapseToTextEnd(length);
      for (let index = end; index < length; index += 1) await page.keyboard.press('ArrowLeft');
      await page.keyboard.down('Shift');
      for (let index = start; index < end; index += 1) await page.keyboard.press('ArrowLeft');
      await page.keyboard.up('Shift');
    };
    const exitEditing = async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    };
    const richElement = async () => page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'rich_text_gui'));

    await page.waitForTimeout(300);
    let center = await sceneToClient(page, 70, 58);
    await page.mouse.dblclick(center.x, center.y);
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+a');
    await page.keyboard.type(content);

    const vietnamStart = content.indexOf('Việt Nam');
    const vietnamEnd = vietnamStart + 'Việt Nam'.length;
    await selectRange(content.length, vietnamStart, vietnamEnd);
    await page.keyboard.press('Control+b');

    const beautifulStart = content.indexOf('đẹp');
    const beautifulEnd = beautifulStart + 'đẹp'.length;
    await selectRange(content.length, beautifulStart, beautifulEnd);
    await page.keyboard.press('Control+i');
    await page.keyboard.press('Control+u');
    await exitEditing();

    await page.waitForFunction(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'rich_text_gui');
      return element?.styleRanges?.length >= 2;
    });
    let element = await richElement();
    expect(element.content).toBe(content);
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ start: vietnamStart, end: vietnamEnd, style: expect.objectContaining({ fontWeight: 700 }) }),
      expect.objectContaining({ start: beautifulStart, end: beautifulEnd, style: expect.objectContaining({ fontStyle: 'italic', underline: true }) }),
    ]));

    center = await sceneToClient(page, 70, 58);
    await page.mouse.dblclick(center.x, center.y);
    await page.waitForTimeout(150);
    await collapseToTextEnd(content.length);
    await page.keyboard.type('!');
    await exitEditing();
    element = await richElement();
    expect(element.content).toBe(`${content}!`);
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ start: vietnamStart, end: vietnamEnd }),
      expect.objectContaining({ start: beautifulStart, end: beautifulEnd }),
    ]));

    center = await sceneToClient(page, 70, 58);
    await page.mouse.dblclick(center.x, center.y);
    await page.waitForTimeout(150);
    await collapseToTextEnd(content.length + 1);
    await page.keyboard.press('Backspace');
    await collapseToTextEnd(content.length);
    for (let index = beautifulStart; index < content.length; index += 1) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await exitEditing();
    element = await richElement();
    expect(element.content).toBe(content.replace('đẹp', '\nđẹp'));
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ start: vietnamStart, end: vietnamEnd, style: expect.objectContaining({ fontWeight: 700 }) }),
      expect.objectContaining({ start: beautifulStart + 1, end: beautifulEnd + 1, style: expect.objectContaining({ fontStyle: 'italic', underline: true }) }),
    ]));

    await page.getByTitle('Undo (Ctrl+Z)').click();
    await page.waitForFunction((expected) => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((entry: any) => entry.id === 'rich_text_gui');
      return item?.content === expected;
    }, `${content}!`);
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await page.waitForFunction((expected) => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((entry: any) => entry.id === 'rich_text_gui');
      return item?.content === expected;
    }, content);
    element = await richElement();
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ start: vietnamStart, end: vietnamEnd }),
      expect.objectContaining({ start: beautifulStart, end: beautifulEnd }),
    ]));

    await page.evaluate(() => {
      const created = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'agent_rich_text', type: 'text', content: 'Agent bold', x: 270, y: 220, width: 210, height: 55, fontSize: 28, color: '#111827' },
      });
      if (!created.ok) throw new Error(created.error);
      const formatted = (window as any).wrivenStudio.execute({
        type: 'text.format',
        payload: { id: 'agent_rich_text', start: 0, end: 5, style: { color: '#FF00FF', fontWeight: 700 } },
      });
      if (!formatted.ok) throw new Error(formatted.error);
      const resized = (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'agent_rich_text', width: 120 } });
      if (!resized.ok) throw new Error(resized.error);
    });

    const exported = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    expect(exported.startsWith('data:image/png')).toBe(true);
    expect(exported.length).toBeGreaterThan(10000);
    const magentaPixels = await page.evaluate(`(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset] > 180 && pixels[offset + 1] < 120 && pixels[offset + 2] > 180) count += 1;
      }
      return count;
    })(${JSON.stringify(exported)})`);
    expect(magentaPixels).toBeGreaterThan(20);
    await page.close();
  }, 45000);

  it('formats rich-text family size and color through GUI controls with agent parity', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'Rich controls regression');
    await page.evaluate((designDocument) => {
      const opened = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!opened.ok) throw new Error(opened.error);
      const created = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'rich_controls', type: 'text', name: 'Rich controls', content: 'Việt Nam đẹp', x: 40, y: 40, width: 260, height: 100, fontSize: 20, fontWeight: 500, color: '#111827' },
      });
      if (!created.ok) throw new Error(created.error);
    }, blank);

    const content = 'Việt Nam đẹp';
    const richElement = async () => page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'rich_controls'));
    const collapseToTextEnd = async () => {
      await page.keyboard.press('Control+a');
      await page.keyboard.press('ArrowRight');
    };
    const selectRange = async (start: number, end: number) => {
      await collapseToTextEnd();
      for (let index = end; index < content.length; index += 1) await page.keyboard.press('ArrowLeft');
      await page.keyboard.down('Shift');
      for (let index = start; index < end; index += 1) await page.keyboard.press('ArrowLeft');
      await page.keyboard.up('Shift');
    };
    const enterEditing = async () => {
      const center = await sceneToClient(page, 65, 48);
      await page.mouse.dblclick(center.x, center.y);
      await page.waitForTimeout(200);
    };
    const exitEditing = async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    };

    await page.waitForTimeout(300);
    await enterEditing();
    const vietnamStart = content.indexOf('Việt');
    const vietnamEnd = vietnamStart + 'Việt'.length;
    await selectRange(vietnamStart, vietnamEnd);
    await page.waitForSelector('.rich-selection-controls', { state: 'visible', timeout: 3000 });
    await page.getByRole('button', { name: 'Selection color #EC4899' }).click();
    await page.getByRole('button', { name: 'Selection size 32' }).click();
    await page.locator('select[aria-label="Selection family"]').selectOption('Georgia');
    await exitEditing();

    let element = await richElement();
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        start: vietnamStart,
        end: vietnamEnd,
        style: expect.objectContaining({ fontFamily: 'Georgia', fontSize: 32, color: '#EC4899' }),
      }),
    ]));

    await page.getByTitle('Undo (Ctrl+Z)').click();
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((entry: any) => entry.id === 'rich_controls');
      return !item?.styleRanges?.length;
    });
    await page.getByTitle('Redo (Ctrl+Shift+Z)').click();
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((entry: any) => entry.id === 'rich_controls');
      return item?.styleRanges?.some((range: any) => range.style?.fontFamily === 'Georgia' && range.style?.fontSize === 32 && range.style?.color === '#EC4899');
    });

    await enterEditing();
    const beautifulStart = content.indexOf('đẹp');
    const beautifulEnd = beautifulStart + 'đẹp'.length;
    await selectRange(beautifulStart, beautifulEnd);
    const customFamily = page.locator('input[aria-label="Custom selection family"]');
    await customFamily.click();
    await customFamily.fill('Courier New');
    await customFamily.press('Enter');
    const customSize = page.locator('input[aria-label="Selection font size"]');
    await customSize.click();
    await customSize.fill('28');
    await customSize.press('Enter');
    const customColor = page.locator('input[aria-label="Custom selection color"]');
    await customColor.click();
    await customColor.fill('#2563EB');
    await customColor.press('Enter');

    await page.waitForFunction(({ start, end }) => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((entry: any) => entry.id === 'rich_controls');
      return item?.styleRanges?.some((range: any) => range.start === start && range.end === end
        && range.style?.fontFamily === 'Courier New'
        && range.style?.fontSize === 28
        && range.style?.color === '#2563EB');
    }, { start: beautifulStart, end: beautifulEnd });

    element = await richElement();
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        start: beautifulStart,
        end: beautifulEnd,
        style: expect.objectContaining({ fontFamily: 'Courier New', fontSize: 28, color: '#2563EB' }),
      }),
    ]));

    await page.evaluate(({ start, end }) => {
      const result = (window as any).wrivenStudio.execute({
        type: 'text.format',
        payload: { id: 'rich_controls', start, end, style: { fontFamily: 'Arial', fontSize: 22, color: '#10B981' } },
      });
      if (!result.ok) throw new Error(result.error);
    }, { start: 0, end: 3 });
    element = await richElement();
    expect(element.styleRanges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        start: 0,
        end: 3,
        style: expect.objectContaining({ fontFamily: 'Arial', fontSize: 22, color: '#10B981' }),
      }),
    ]));

    const exported = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    expect(exported.startsWith('data:image/png')).toBe(true);
    expect(exported.length).toBeGreaterThan(5000);
    await page.close();
  }, 45000);

  it('covers gradients, stroke and shadow through GUI/agent and render parity', async () => {
    const page = await createEditorPage();
    const blank = createEmptyDocument(500, 300, 'C2 paint regression');
    await page.evaluate((designDocument) => {
      const opened = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: designDocument } });
      if (!opened.ok) throw new Error(opened.error);
      const created = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'c2_gradient_card', type: 'rectangle', name: 'C2 gradient card', x: 55, y: 55, width: 220, height: 145, fill: '#EF4444', stroke: '#111111', strokeWidth: 0, radius: 10 },
      });
      if (!created.ok) throw new Error(created.error);
    }, blank);
    await page.locator('.layer-row').filter({ hasText: 'C2 gradient card' }).first().locator('.layer-label').click();

    const numberInput = (label: string) => page.locator(`xpath=//div[contains(@class,'properties-content')]//label[span[normalize-space()='${label}']]/input[@type='number']`).first();
    const rangeInput = (label: string) => page.locator(`xpath=//div[contains(@class,'properties-content')]//label[span[normalize-space()='${label}']]/input[@type='range']`).first();
    const commitNumber = async (label: string, value: number) => {
      const input = numberInput(label);
      await input.fill(String(value));
      await input.press('Enter');
    };
    const setColor = async (locator: ReturnType<Page['locator']>, value: string) => {
      await locator.evaluate((input: HTMLInputElement, next: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, next);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
    };
    const setRange = async (label: string, value: number) => {
      await rangeInput(label).evaluate((input: HTMLInputElement, next: number) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, String(next));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
    };
    const cardState = async () => page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card'));

    await page.locator('.gradient-panel input[type="checkbox"]').check();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.gradient?.type === 'linear');
    await page.locator('.gradient-panel select').selectOption('radial');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.gradient?.type === 'radial');
    expect((await cardState()).gradient).toMatchObject({ type: 'radial', centerX: 0.5, centerY: 0.5, radius: 0.5 });
    await page.locator('.gradient-panel select').selectOption('linear');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.gradient?.type === 'linear');

    await commitNumber('Gradient angle', 35);
    await page.getByRole('button', { name: 'Add stop' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.gradient?.stops?.length === 3);
    const rows = page.locator('.gradient-stop-row');
    const setStopNumber = async (rowIndex: number, fieldIndex: number, value: number) => {
      const input = rows.nth(rowIndex).locator('input[type="number"]').nth(fieldIndex);
      await input.fill(String(value));
      await input.press('Enter');
    };
    await setStopNumber(1, 0, 0.5);
    await setColor(rows.nth(0).locator('input[type="color"]'), '#FF0000');
    await setColor(rows.nth(1).locator('input[type="color"]'), '#FACC15');
    await setColor(rows.nth(2).locator('input[type="color"]'), '#0000FF');
    await setStopNumber(1, 1, 0.8);
    await page.waitForFunction(() => {
      const gradient = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.gradient;
      return gradient?.angle === 35 && gradient?.stops?.length === 3 && gradient?.stops?.[1]?.offset === 0.5 && gradient?.stops?.[1]?.opacity === 0.8;
    });
    expect((await cardState()).gradient.stops.map((stop: any) => stop.color)).toEqual(['#FF0000', '#FACC15', '#0000FF']);

    await commitNumber('Stroke', 8);
    await setRange('Stroke opacity', 55);
    await page.locator("xpath=//section[h3[normalize-space()='Effects']]//input[@type='checkbox']").check();
    await setRange('Shadow opacity', 40);
    await commitNumber('Blur', 18);
    await commitNumber('Offset X', 7);
    await commitNumber('Offset Y', 9);
    await setRange('Opacity', 85);
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((entry: any) => entry.id === 'c2_gradient_card');
      return item?.strokeWidth === 8 && item?.strokeOpacity === 0.55 && item?.opacity === 0.85 && item?.shadow?.opacity === 0.4 && item?.shadow?.blur === 18 && item?.shadow?.offsetX === 7 && item?.shadow?.offsetY === 9;
    });

    await commitNumber('Rotate', 15);
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.rotation === 15);
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.rotation === 0);
    await page.getByTitle('Redo (Ctrl+Shift+Z)').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_gradient_card')?.rotation === 15);

    await page.evaluate(() => {
      const created = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: {
          id: 'c2_agent_radial',
          type: 'ellipse',
          name: 'C2 agent radial',
          x: 310,
          y: 80,
          width: 135,
          height: 135,
          rotation: 25,
          gradient: {
            type: 'radial',
            centerX: 0.62,
            centerY: 0.38,
            radius: 0.72,
            stops: [
              { offset: 0, color: '#FFFFFF', opacity: 1 },
              { offset: 0.45, color: '#22C55E', opacity: 0.85 },
              { offset: 1, color: '#14532D', opacity: 1 },
            ],
          },
          stroke: '#052e16',
          strokeWidth: 5,
          strokeOpacity: 0.65,
          shadow: { color: '#000000', opacity: 0.35, blur: 12, offsetX: 5, offsetY: 6 },
        },
      });
      if (!created.ok) throw new Error(created.error);
    });
    const agentShape = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_agent_radial'));
    expect(agentShape).toMatchObject({ rotation: 25, strokeOpacity: 0.65, shadow: { opacity: 0.35, blur: 12 } });
    expect(agentShape.gradient).toMatchObject({ type: 'radial', centerX: 0.62, centerY: 0.38, radius: 0.72 });
    expect(agentShape.gradient.stops).toHaveLength(3);

    await page.evaluate(() => {
      const created = (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: {
          id: 'c2_agent_line',
          type: 'line',
          name: 'C2 agent gradient line',
          x: 320,
          y: 235,
          width: 125,
          height: 28,
          rotation: -12,
          gradient: {
            type: 'linear',
            angle: 10,
            stops: [
              { offset: 0, color: '#F97316', opacity: 1 },
              { offset: 1, color: '#7C3AED', opacity: 0.9 },
            ],
          },
          strokeWidth: 9,
          strokeOpacity: 0.7,
        },
      });
      if (!created.ok) throw new Error(created.error);
    });
    const agentLine = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c2_agent_line'));
    expect(agentLine).toMatchObject({ type: 'line', rotation: -12, strokeWidth: 9, strokeOpacity: 0.7 });
    expect(agentLine.gradient.stops).toHaveLength(2);

    const reopened = await page.evaluate(() => {
      const document = (window as any).wrivenStudio.getDocument();
      const result = (window as any).wrivenStudio.execute({ type: 'document.open', payload: { document: JSON.parse(JSON.stringify(document)) } });
      if (!result.ok) throw new Error(result.error);
      return (window as any).wrivenStudio.getDocument();
    });
    expect(reopened.elements.find((item: any) => item.id === 'c2_gradient_card').gradient.stops).toHaveLength(3);
    expect(reopened.elements.find((item: any) => item.id === 'c2_agent_radial').gradient.type).toBe('radial');
    expect(reopened.elements.find((item: any) => item.id === 'c2_agent_line').gradient.type).toBe('linear');
    await page.waitForTimeout(300);

    const document = await documentState(page);
    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const previewDataUrl = await page.evaluate(() => (window as any).wrivenStudio.preview(500));
    const headlessPng = await renderDocumentImage(document, 'png', 1);
    await page.evaluate(({ browserDataUrl, previewDataUrl, headlessBase64 }) => {
      (window as any).__paintBrowserDataUrl = browserDataUrl;
      (window as any).__paintPreviewDataUrl = previewDataUrl;
      (window as any).__paintHeadlessDataUrl = `data:image/png;base64,${headlessBase64}`;
    }, { browserDataUrl, previewDataUrl, headlessBase64: headlessPng.toString('base64') });

    const comparison = await page.evaluate(`(async () => {
      const decode = async (dataUrl) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      const compare = (left, right) => {
        if (left.width !== right.width || left.height !== right.height) return { sameSize: false, ratio: 1, maxDelta: 255, differentPixels: -1, totalPixels: 0 };
        let differentPixels = 0;
        let maxDelta = 0;
        for (let index = 0; index < left.data.length; index += 4) {
          const delta = Math.max(
            Math.abs(left.data[index] - right.data[index]),
            Math.abs(left.data[index + 1] - right.data[index + 1]),
            Math.abs(left.data[index + 2] - right.data[index + 2]),
            Math.abs(left.data[index + 3] - right.data[index + 3]),
          );
          if (delta > 2) differentPixels += 1;
          maxDelta = Math.max(maxDelta, delta);
        }
        const totalPixels = left.width * left.height;
        return { sameSize: true, ratio: differentPixels / totalPixels, maxDelta, differentPixels, totalPixels };
      };
      const [browserImage, previewImage, headlessImage] = await Promise.all([
        decode(window.__paintBrowserDataUrl),
        decode(window.__paintPreviewDataUrl),
        decode(window.__paintHeadlessDataUrl),
      ]);
      const metrics = { red: 0, yellow: 0, blue: 0, green: 0, nonWhite: 0, uniqueBuckets: new Set() };
      for (let offset = 0; offset < browserImage.data.length; offset += 4) {
        const r = browserImage.data[offset];
        const g = browserImage.data[offset + 1];
        const b = browserImage.data[offset + 2];
        if (r < 245 || g < 245 || b < 245) metrics.nonWhite += 1;
        if (r > 150 && g < 130 && b < 130) metrics.red += 1;
        if (r > 150 && g > 100 && b < 130) metrics.yellow += 1;
        if (b > 110 && b > r + 20 && b > g + 10) metrics.blue += 1;
        if (g > 90 && g > r + 15 && g > b + 5) metrics.green += 1;
        if (r < 245 || g < 245 || b < 245) metrics.uniqueBuckets.add((r >> 4) + ',' + (g >> 4) + ',' + (b >> 4));
      }
      return {
        width: browserImage.width,
        height: browserImage.height,
        previewVsExport: compare(previewImage, browserImage),
        browserVsHeadless: compare(browserImage, headlessImage),
        redPixels: metrics.red,
        yellowPixels: metrics.yellow,
        bluePixels: metrics.blue,
        greenPixels: metrics.green,
        nonWhitePixels: metrics.nonWhite,
        uniqueBuckets: metrics.uniqueBuckets.size,
      };
    })()`);

    expect(comparison.width).toBe(500);
    expect(comparison.height).toBe(300);
    expect(comparison.previewVsExport.sameSize).toBe(true);
    expect(comparison.previewVsExport.ratio).toBeLessThanOrEqual(0.001);
    expect(comparison.browserVsHeadless.sameSize).toBe(true);
    expect(comparison.browserVsHeadless.ratio).toBeLessThanOrEqual(0.005);
    expect(comparison.browserVsHeadless.maxDelta).toBeLessThanOrEqual(8);
    expect(comparison.redPixels).toBeGreaterThan(20);
    expect(comparison.yellowPixels).toBeGreaterThan(10);
    expect(comparison.bluePixels).toBeGreaterThan(20);
    expect(comparison.greenPixels).toBeGreaterThan(10);
    expect(comparison.nonWhitePixels).toBeGreaterThan(10000);
    expect(comparison.uniqueBuckets).toBeGreaterThan(25);
    console.log('c2-paint-render-metrics', JSON.stringify(comparison));
    await page.close();
  }, 60000);

  it('covers style fields and semantic metadata through the GUI', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      (window as any).wrivenStudio.execute({
        type: 'element.create',
        payload: { id: 'b5_style_meta', type: 'rectangle', name: 'B5 style metadata', x: 180, y: 180, width: 180, height: 120, fill: '#DC2626', stroke: '#111827', strokeWidth: 2, radius: 4, opacity: 1 },
      });
    });
    await page.locator('.layer-row').filter({ hasText: 'B5 style metadata' }).first().locator('.layer-label').click();

    const setColorInput = async (index: number, value: string) => {
      await page.locator('.properties-content input[type="color"]').nth(index).evaluate((input: HTMLInputElement, next: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, next);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
    };
    await setColorInput(0, '#123456');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.fill === '#123456');
    await setColorInput(1, '#654321');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.stroke === '#654321');

    const strokeWidth = page.locator('label:has-text("Stroke") input[type="number"]').first();
    await strokeWidth.fill('7');
    await strokeWidth.press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.strokeWidth === 7);
    const radius = page.locator('label:has-text("Radius") input[type="number"]').first();
    await radius.fill('18');
    await radius.press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.radius === 18);

    await page.locator("xpath=//div[contains(@class,'properties-content')]//label[span[normalize-space()='Opacity']]/input[@type='range']").evaluate((input: HTMLInputElement) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '40');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.opacity === 0.4);

    await page.getByText('Semantic metadata').click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('CTA primary object');
    await name.press('Tab');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.name === 'CTA primary object');
    await page.getByLabel('Role', { exact: true }).selectOption('cta');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.role === 'cta');
    const description = page.getByLabel('Description', { exact: true });
    await description.fill('Primary purchase action');
    await description.press('Tab');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta')?.description === 'Primary purchase action');
    const tags = page.getByLabel('Tags', { exact: true });
    await tags.fill('promotion, hero, seasonal');
    await tags.press('Tab');
    await page.waitForFunction(() => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'b5_style_meta');
      return element?.tags?.join(',') === 'promotion,hero,seasonal';
    });
    await page.close();
  }, 30000);

  it('manages mixed-size page thumbnails, drag reorder, settings, validation, fit, and save/reopen', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('C4a mixed pages fixture', [
        { type: 'document.create', payload: { width: 800, height: 600, name: 'C4a mixed pages' } },
        { type: 'element.create', payload: { id: 'base_box', type: 'rectangle', pageId: 'page_1', x: 80, y: 80, width: 120, height: 90, fill: '#6366F1' } },
        { type: 'page.add', payload: { id: 'page_tall', name: 'Tall story', width: 400, height: 700, background: '#102030' } },
        { type: 'element.create', payload: { id: 'tall_target', type: 'rectangle', pageId: 'page_tall', x: 300, y: 40, width: 80, height: 60, fill: '#EF4444' } },
        { type: 'element.create', payload: { id: 'tall_overflow', type: 'rectangle', pageId: 'page_tall', x: 390, y: 150, width: 40, height: 40, fill: '#FACC15' } },
        { type: 'page.add', payload: { id: 'page_wide', name: 'Wide banner', width: 900, height: 400, background: '#F1F5F9' } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });

    await page.waitForSelector('.page-strip');
    expect(await page.locator('.page-card').count()).toBe(3);
    await page.waitForSelector('[data-page-id="page_tall"] .page-thumb-render');
    expect(await page.locator('[data-page-id="page_tall"] .page-thumb-render').count()).toBe(1);
    const tallThumb = await page.locator('[data-page-id="page_tall"] .page-thumbnail').evaluate((element) => ({
      width: Number.parseFloat((element as HTMLElement).style.width),
      height: Number.parseFloat((element as HTMLElement).style.height),
      background: getComputedStyle(element as HTMLElement).backgroundColor,
    }));
    expect(tallThumb.width).toBeGreaterThan(70);
    expect(tallThumb.width).toBeLessThan(74);
    expect(tallThumb.height).toBeGreaterThan(124);
    expect(tallThumb.height).toBeLessThan(128);
    expect(tallThumb.background).toBe('rgb(16, 32, 48)');
    expect(await page.locator('.statusbar').textContent()).toContain('900 × 400px');

    await page.locator('[data-page-id="page_tall"]').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().activePageId === 'page_tall');
    expect(await page.locator('.statusbar').textContent()).toContain('400 × 700px');
    const tallZoom = await page.locator('.zoom-value').textContent();

    await page.getByTitle('Validate document').click();
    expect(await page.locator('.validation-popover .popover-title strong').textContent()).toBe('Document hợp lệ — có 1 cảnh báo');
    expect(await page.locator('.validation-popover').textContent()).toContain('OUT_OF_BOUNDS');
    expect(await page.locator('.validation-popover').textContent()).toContain('tall_overflow');
    await page.locator('.validation-popover .tiny-icon').click();

    await page.keyboard.press('Control+A');
    await page.getByTitle('Center horizontally').waitFor({ state: 'visible' });
    await page.getByTitle('Center horizontally').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'tall_target')?.x === 160);
    await page.keyboard.press('Escape');
    await page.getByText('Document defaults').waitFor({ state: 'visible' });

    const pageWidth = page.getByLabel('Page width', { exact: true });
    await pageWidth.fill('500');
    await pageWidth.press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.find((item: any) => item.id === 'page_tall')?.width === 500);
    const pageHeight = page.getByLabel('Page height', { exact: true });
    await pageHeight.fill('650');
    await pageHeight.press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.find((item: any) => item.id === 'page_tall')?.height === 650);
    await page.locator("xpath=//section[contains(@class,'page-settings')]//label[span[normalize-space()='Page background']]/input").evaluate((input: HTMLInputElement) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '#203040');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.find((item: any) => item.id === 'page_tall')?.background === '#203040');
    expect(await page.locator('.statusbar').textContent()).toContain('500 × 650px');

    await page.locator('[data-page-id="page_wide"]').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().activePageId === 'page_wide');
    const wideZoom = await page.locator('.zoom-value').textContent();
    expect(wideZoom).not.toBe(tallZoom);

    const order = async () => page.evaluate(() => (window as any).wrivenStudio.getDocument().pages.map((item: any) => item.id));
    expect(await order()).toEqual(['page_1', 'page_tall', 'page_wide']);
    await page.dragAndDrop('[data-page-id="page_1"]', '[data-page-id="page_wide"]');
    await page.waitForTimeout(400);
    if ((await order()).join(',') === 'page_1,page_tall,page_wide') {
      await page.evaluate(() => {
        const source = document.querySelector('[data-page-id="page_1"]');
        const target = document.querySelector('[data-page-id="page_wide"]');
        if (!source || !target) throw new Error('Missing page cards');
        const dataTransfer = new DataTransfer();
        source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
        source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
      });
      await page.waitForTimeout(200);
    }
    expect(await order()).toEqual(['page_tall', 'page_wide', 'page_1']);

    await page.evaluate(() => (window as any).wrivenStudio.undo());
    expect(await order()).toEqual(['page_1', 'page_tall', 'page_wide']);
    await page.evaluate(() => (window as any).wrivenStudio.redo());
    expect(await order()).toEqual(['page_tall', 'page_wide', 'page_1']);

    await page.locator('[data-page-id="page_tall"]').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().activePageId === 'page_tall');
    await page.locator('body').click({ position: { x: 8, y: 8 } });
    await page.keyboard.press('Control+S');
    await page.waitForTimeout(300);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForTimeout(400);

    const restored = await documentState(page);
    expect(restored.pages.map((item: any) => item.id)).toEqual(['page_tall', 'page_wide', 'page_1']);
    expect(restored.activePageId).toBe('page_tall');
    expect(restored.pages.find((item: any) => item.id === 'page_tall')).toMatchObject({ width: 500, height: 650, background: '#203040' });
    expect(restored.pages.find((item: any) => item.id === 'page_1').width).toBeUndefined();
    expect(await page.locator('.statusbar').textContent()).toContain('500 × 650px');

    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(restored, 'png', 1);
    const renderComparison = await page.evaluate(async ({ browserDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      let changed = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
      }
      return { width: browserImage.width, height: browserImage.height, changed, ratio: changed / (browserImage.width * browserImage.height) };
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    expect(renderComparison).toMatchObject({ width: 500, height: 650, changed: 0, ratio: 0 });

    await page.close();
  }, 60000);


  it('creates, duplicates, persists, and renders social format presets through GUI and agent parity', async () => {
    const page = await createEditorPage();

    await page.getByTitle('New document').click();
    await expect.poll(async () => page.locator('.format-preset-card').count()).toBeGreaterThan(8);
    expect(await page.locator('.format-dialog').textContent()).toContain('Instagram Post / Carousel · Square');
    expect(await page.locator('.format-dialog').textContent()).toContain('1080 × 1080 · 1:1');
    expect(await page.locator('.format-preview-frame').count()).toBe(1);
    await page.getByRole('button', { name: /Instagram Post \/ Carousel · Square/ }).click();
    await page.getByLabel('Layout template').selectOption('promo');
    await page.locator('.format-actions').getByRole('button', { name: 'Create document' }).click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.width === 1080 && doc.height === 1080 && doc.pages[0].presetId === 'instagram-square' && doc.elements.length > 0;
    });
    let doc = await documentState(page);
    expect(doc.pages[0]).toMatchObject({ width: 1080, height: 1080, presetId: 'instagram-square', presetVersion: '2027-01-01' });
    expect(doc.elements.some((element: any) => element.type === 'text' && element.role === 'headline')).toBe(true);

    await page.getByTitle('Create page').click();
    await page.getByRole('button', { name: /Instagram Post · Portrait/ }).click();
    await page.locator('.format-actions').getByRole('button', { name: 'Add page' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 2);
    await page.getByTitle('Validate document').click();
    expect(await page.locator('.validation-popover').textContent()).toContain('MIXED_CAROUSEL_RATIO');
    await page.locator('.validation-popover .tiny-icon').click();

    await page.getByTitle('Create page').click();
    await page.getByRole('button', { name: /Instagram \/ Facebook Story/ }).click();
    expect(await page.locator('.format-dialog').textContent()).toContain('Editor-only safe area');
    await page.getByLabel('Layout template').selectOption('quote');
    await page.locator('.format-actions').getByRole('button', { name: 'Add page' }).click();
    await page.waitForFunction(() => {
      const current = (window as any).wrivenStudio.getDocument();
      const active = current.pages.find((item: any) => item.id === current.activePageId);
      return active?.presetId === 'social-story' && active?.width === 1080 && active?.height === 1920;
    });
    await page.waitForTimeout(600);
    const greenPixels = await page.evaluate(() => {
      const canvas = document.querySelector('.lower-canvas') as HTMLCanvasElement;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] < 120 && pixels[index + 1] > 140 && pixels[index + 2] < 150) count += 1;
      }
      return count;
    });
    expect(greenPixels).toBeGreaterThan(10);

    await page.locator('[data-page-id="page_1"]').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().activePageId === 'page_1');
    await page.evaluate(() => {
      const result = (window as any).wrivenStudio.transaction('Campaign source asset', [
        { type: 'asset.import', payload: { asset: { id: 'campaign_asset', name: 'pixel.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', width: 100, height: 80 } } },
        { type: 'element.create', payload: { id: 'campaign_image', type: 'image', pageId: 'page_1', assetId: 'campaign_asset', x: 200, y: 220, width: 420, height: 320, cropX: 8, cropY: 6, cropWidth: 70, cropHeight: 60 } },
      ]);
      if (!result.ok) throw new Error(result.error);
    });

    await page.getByTitle('Duplicate to format').click();
    await page.getByRole('button', { name: /X Post · Landscape/ }).click();
    expect(await page.locator('.format-dialog').textContent()).toContain('uniformly scaled');
    await page.locator('.format-actions').getByRole('button', { name: 'Duplicate page' }).click();
    await page.waitForFunction(() => {
      const current = (window as any).wrivenStudio.getDocument();
      const active = current.pages.find((item: any) => item.id === current.activePageId);
      return active?.presetId === 'x-post' && active?.width === 1600 && active?.height === 900;
    });
    doc = await documentState(page);
    const xPageId = doc.activePageId;
    const copiedImage = doc.elements.find((element: any) => element.pageId === xPageId && element.type === 'image');
    expect(copiedImage).toBeTruthy();
    expect(copiedImage.id).not.toBe('campaign_image');
    expect(copiedImage).toMatchObject({ cropX: 8, cropY: 6, cropWidth: 70, cropHeight: 60 });
    expect(copiedImage.width).toBeCloseTo(420 * (900 / 1080), 1);

    const agent = await page.evaluate((sourcePageId) => {
      const list = (window as any).wrivenStudio.execute({ type: 'preset.list', payload: {} });
      const applied = (window as any).wrivenStudio.execute({ type: 'preset.duplicatePage', payload: { presetId: 'facebook-cover', id: sourcePageId } });
      return { count: list.data?.presets?.length, ok: applied.ok, error: applied.error, activePageId: (window as any).wrivenStudio.getDocument().activePageId };
    }, xPageId);
    expect(agent).toMatchObject({ count: 8, ok: true });
    await page.waitForFunction(() => {
      const current = (window as any).wrivenStudio.getDocument();
      const active = current.pages.find((item: any) => item.id === current.activePageId);
      return active?.presetId === 'facebook-cover' && active?.width === 1640 && active?.height === 624;
    });

    await page.evaluate(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const active = doc.activePageId;
      const headline = doc.elements.find((element: any) => element.pageId === active && element.type === 'text' && element.role === 'headline');
      if (!headline) throw new Error('Copied Vietnamese headline missing');
      const result = (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: headline.id, content: 'Chiến dịch Tết Đoàn Viên' } });
      if (!result.ok) throw new Error(result.error);
    });

    await page.getByTitle('Create page').click();
    await page.getByRole('button', { name: /Custom size/ }).click();
    await page.getByLabel('Custom width').fill('700');
    await page.getByLabel('Custom height').fill('500');
    await page.locator('.format-actions').getByRole('button', { name: 'Add page' }).click();
    await page.waitForFunction(() => {
      const current = (window as any).wrivenStudio.getDocument();
      const active = current.pages.find((item: any) => item.id === current.activePageId);
      return active?.width === 700 && active?.height === 500 && !active?.presetId;
    });

    await page.locator(`[data-page-id="${agent.activePageId}"]`).click();
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().activePageId === id, agent.activePageId);
    await page.keyboard.press('Control+S');
    await page.waitForTimeout(350);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForTimeout(400);

    const restored = await documentState(page);
    expect(restored.activePageId).toBe(agent.activePageId);
    expect(restored.pages.find((item: any) => item.id === agent.activePageId)).toMatchObject({ width: 1640, height: 624, presetId: 'facebook-cover', presetVersion: '2027-01-01' });
    expect(restored.pages.some((item: any) => item.width === 700 && item.height === 500 && !item.presetId)).toBe(true);
    expect(restored.elements.some((element: any) => element.type === 'text' && element.content === 'Chiến dịch Tết Đoàn Viên')).toBe(true);
    const restoredCopy = restored.elements.find((element: any) => element.pageId === agent.activePageId && element.type === 'image');
    expect(restoredCopy).toMatchObject({ cropX: 8, cropY: 6, cropWidth: 70, cropHeight: 60 });

    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(restored, 'png', 1);
    const browserPng = Buffer.from(browserDataUrl.split(',')[1], 'base64');
    const renderComparison = await page.evaluate(async ({ browserDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      let changed = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
      }
      return { width: browserImage.width, height: browserImage.height, changed, ratio: changed / (browserImage.width * browserImage.height) };
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    console.log('c4b-strict-render-comparison', JSON.stringify(renderComparison));
    expect(renderComparison).toMatchObject({ width: 1640, height: 624, changed: 0, ratio: 0 });
    expect(browserPng.equals(headlessPng)).toBe(true);

    await page.close();
  }, 90000);



  it('creates batch format variants, adjusts crop, and exports selected pages ZIP through GUI and agent parity', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const studio = (window as any).wrivenStudio;
      for (const command of [
        { type: 'preset.createDocument', payload: { presetId: 'instagram-square', template: 'blank', name: 'Batch campaign' } },
        { type: 'asset.import', payload: { asset: { id: 'batch_asset', name: 'pixel.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', width: 100, height: 80 } } },
        { type: 'element.create', payload: { id: 'batch_image', type: 'image', assetId: 'batch_asset', x: 100, y: 160, width: 400, height: 300, cropX: 2, cropY: 4, cropWidth: 70, cropHeight: 60 } },
        { type: 'element.create', payload: { id: 'batch_headline', type: 'text', content: 'Chiến dịch Tết', x: 0, y: 0, width: 600, height: 80, fontSize: 48, role: 'headline' } },
      ]) {
        const result = studio.execute(command);
        if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
      }
    });
    const sourceBefore = await page.evaluate(() => (window as any).wrivenStudio.getDocument().elements);

    await page.getByTitle('Create format variants').click();
    expect(await page.locator('.format-dialog').textContent()).toContain('one undoable step');
    await page.getByLabel('Select Instagram / Facebook Story').click();
    await page.getByRole('button', { name: 'Create 3 variants' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 4);

    let doc = await documentState(page);
    expect(doc.elements.filter((element: any) => element.pageId === 'page_1')).toEqual(sourceBefore);
    const variants = doc.pages.slice(1);
    expect(variants.map((page: any) => page.presetId)).toEqual(['x-post', 'facebook-cover', 'social-story']);
    const xPage = variants.find((page: any) => page.presetId === 'x-post');
    const xImage = doc.elements.find((element: any) => element.pageId === xPage.id && element.type === 'image');
    expect(xImage.width / xImage.height).toBeCloseTo(400 / 300, 3);
    expect(xImage).toMatchObject({ cropX: 2, cropY: 4, cropWidth: 70, cropHeight: 60 });
    const safeValidation = await page.evaluate(() => (window as any).wrivenStudio.validate(['safe-area']));
    expect(safeValidation.issues.some((issue: any) => issue.code === 'OUTSIDE_SAFE_AREA')).toBe(true);

    await page.getByTitle('Undo (Ctrl+Z)').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 1);
    expect((await documentState(page)).elements).toEqual(sourceBefore);
    await page.getByTitle('Redo (Ctrl+Shift+Z)').click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().pages.length === 4);

    await page.locator(`[data-page-id="${xPage.id}"]`).click();
    await page.waitForFunction((id) => (window as any).wrivenStudio.getDocument().activePageId === id, xPage.id);
    await clickScene(page, 600, 250);
    await page.waitForFunction(() => [...document.querySelectorAll('label')].some((label) => label.textContent?.includes('Crop X')));
    await page.getByLabel('Crop X').fill('10');
    await page.getByLabel('Crop X').press('Enter');
    await page.waitForFunction((id) => {
      const current = (window as any).wrivenStudio.getDocument();
      return current.elements.find((element: any) => element.pageId === id && element.type === 'image')?.cropX === 10;
    }, xPage.id);

    await page.getByTitle('Export page images as ZIP').click();
    expect(await page.locator('.export-pages-dialog').textContent()).toContain('safe-area warning');
    expect(await page.locator('.export-page-card').count()).toBe(4);
    await page.getByLabel('Export scope').selectOption('selected');
    await page.locator('.export-page-card[data-page-id="page_1"] input').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download ZIP' }).click();
    const download = await downloadPromise;
    const zipPath = join(cloudDirectory, 'batch-pages.zip');
    await download.saveAs(zipPath);
    const zip = await readFile(zipPath);
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    const firstName = zip.indexOf(Buffer.from('01-instagram-post-carousel-square'));
    const secondName = zip.indexOf(Buffer.from('02-instagram-post-carousel-square-x-post'));
    expect(firstName).toBeGreaterThan(0);
    expect(secondName).toBeGreaterThan(firstName);

    const agentZip = await page.evaluate((pageId) => (window as any).wrivenStudio.exportPagesZip({ format: 'jpeg', multiplier: 1, pageIds: ['page_1', pageId] }), xPage.id);
    expect(agentZip.mimeType).toBe('application/zip');
    expect(agentZip.dataUrl.startsWith('data:application/zip;base64,')).toBe(true);
    expect(agentZip.files).toHaveLength(2);
    expect(agentZip.files.every((file: any) => file.name.endsWith('.jpg'))).toBe(true);
    expect(new Set(agentZip.files.map((file: any) => file.name)).size).toBe(2);

    await page.close();
  }, 90000);


  it('creates and edits auto layout constraints through GUI with agent parity, overflow validation, save/reopen and render parity', async () => {
    const page = await createEditorPage();
    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      const created = api.execute({ type: 'document.create', payload: { width: 500, height: 650, name: 'c6-auto-layout-regression' } });
      if (!created.ok) throw new Error(created.error);
      for (const command of [
        { type: 'element.create', payload: { id: 'c6_title', type: 'text', name: 'C6 title', content: 'Short title', x: 100, y: 100, width: 220, height: 48, fontSize: 30, fontWeight: 700, color: '#111827' } },
        { type: 'element.create', payload: { id: 'c6_body', type: 'text', name: 'C6 body', content: 'Body copy', x: 140, y: 180, width: 180, height: 40, fontSize: 20, color: '#374151' } },
        { type: 'element.create', payload: { id: 'c6_cta', type: 'rectangle', name: 'C6 CTA', x: 180, y: 260, width: 120, height: 56, fill: '#4F46E5', strokeWidth: 0 } },
      ]) {
        const result = api.execute(command);
        if (!result.ok) throw new Error(result.error);
      }
    });
    await page.waitForTimeout(350);

    await page.locator('.layer-row').filter({ hasText: 'C6 title' }).locator('.layer-label').click();
    await page.locator('.layer-row').filter({ hasText: 'C6 body' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.locator('.layer-row').filter({ hasText: 'C6 CTA' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: 'Auto layout' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.some((item: any) => item.type === 'layout'));
    let doc = await documentState(page);
    let autoLayout = doc.elements.find((element: any) => element.type === 'layout');
    expect(autoLayout).toMatchObject({ x: 80, y: 80, width: 260, height: 208, direction: 'vertical', gap: 12 });
    expect(autoLayout.children.map((child: any) => child.id)).toEqual(['c6_title', 'c6_body', 'c6_cta']);
    expect(elementById(doc, 'c6_title')).toMatchObject({ x: 100, y: 100 });
    expect(elementById(doc, 'c6_body')).toMatchObject({ x: 100, y: 160 });
    expect(elementById(doc, 'c6_cta')).toMatchObject({ x: 100, y: 212 });

    await page.locator('.layer-row').filter({ hasText: 'Layout' }).first().locator('.layer-label').click();
    await page.waitForSelector('.auto-layout-panel');
    await page.getByLabel('Direction', { exact: true }).selectOption('horizontal');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.type === 'layout')?.direction === 'horizontal');
    doc = await documentState(page);
    expect(elementById(doc, 'c6_body').x).toBe(elementById(doc, 'c6_title').x + elementById(doc, 'c6_title').width + 12);
    await page.getByLabel('Direction', { exact: true }).selectOption('vertical');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.type === 'layout')?.direction === 'vertical');

    await page.getByLabel('Gap', { exact: true }).fill('20');
    await page.getByLabel('Gap', { exact: true }).press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.type === 'layout')?.gap === 20);
    await page.getByLabel('Pad left', { exact: true }).fill('30');
    await page.getByLabel('Pad left', { exact: true }).press('Enter');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.type === 'layout')?.padding?.left === 30);

    await page.getByLabel('W', { exact: true }).fill('320');
    await page.getByLabel('W', { exact: true }).press('Enter');
    await page.getByLabel('H', { exact: true }).fill('320');
    await page.getByLabel('H', { exact: true }).press('Enter');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.width === 320 && item?.height === 320;
    });
    await page.locator('[aria-label="Anchor c6_title"]').selectOption('stretch');
    await page.locator('[aria-label="Anchor c6_body"]').selectOption('end');
    await page.locator('[aria-label="Main size c6_cta"]').selectOption('fill');
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const layout = doc.elements.find((item: any) => item.type === 'layout');
      return layout?.children?.[0]?.crossAxis === 'stretch' && layout?.children?.[1]?.crossAxis === 'end' && layout?.children?.[2]?.mainAxis === 'fill';
    });
    doc = await documentState(page);
    autoLayout = doc.elements.find((element: any) => element.type === 'layout');
    expect(elementById(doc, 'c6_title')).toMatchObject({ x: 110, y: 100, width: 270, height: 48 });
    expect(elementById(doc, 'c6_body')).toMatchObject({ x: 200, y: 168, width: 180, height: 40 });
    expect(elementById(doc, 'c6_cta')).toMatchObject({ x: 110, y: 228, width: 120, height: 152 });

    await page.getByLabel('W', { exact: true }).fill('300');
    await page.getByLabel('W', { exact: true }).press('Enter');
    await page.getByLabel('H', { exact: true }).fill('500');
    await page.getByLabel('H', { exact: true }).press('Enter');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.width === 300 && item?.height === 500;
    });
    doc = await documentState(page);
    expect(elementById(doc, 'c6_title')).toMatchObject({ x: 110, y: 100, width: 250, height: 48 });
    expect(elementById(doc, 'c6_body')).toMatchObject({ x: 180, y: 168, width: 180, height: 40 });
    expect(elementById(doc, 'c6_cta')).toMatchObject({ x: 110, y: 228, width: 120, height: 332 });

    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.width === 300 && item?.height === 320;
    });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.width === 300 && item?.height === 500;
    });

    await page.locator('.layer-row').filter({ hasText: 'Layout' }).first().locator('.layer-label').click();
    await page.locator('[aria-label="Remove c6_cta from layout"]').click();
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.children?.length === 2;
    });
    await page.locator('.layer-row').filter({ hasText: 'Layout' }).first().locator('.layer-label').click();
    await page.locator('.layer-row').filter({ hasText: 'C6 CTA' }).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: 'Add to layout' }).click();
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.children?.length === 3;
    });
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.children?.length === 2;
    });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.children?.length === 3;
    });

    await page.locator('[aria-label="Move c6_cta up in layout"]').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const item = doc.elements.find((element: any) => element.type === 'layout');
      const body = doc.elements.find((element: any) => element.id === 'c6_body');
      return item?.children?.map((child: any) => child.id).join(',') === 'c6_title,c6_cta,c6_body' && body?.y === 520;
    });
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.children?.map((child: any) => child.id).join(',') === 'c6_title,c6_body,c6_cta';
    });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.waitForFunction(() => {
      const item = (window as any).wrivenStudio.getDocument().elements.find((element: any) => element.type === 'layout');
      return item?.children?.map((child: any) => child.id).join(',') === 'c6_title,c6_cta,c6_body';
    });
    await page.locator('[aria-label="Move c6_cta down in layout"]').click();
    await page.waitForFunction(() => {
      const doc = (window as any).wrivenStudio.getDocument();
      const item = doc.elements.find((element: any) => element.type === 'layout');
      const body = doc.elements.find((element: any) => element.id === 'c6_body');
      return item?.children?.map((child: any) => child.id).join(',') === 'c6_title,c6_body,c6_cta' && body?.y === 168;
    });

    await page.locator('.layer-row').filter({ hasText: 'C6 title' }).locator('.layer-label').click();
    const longTitle = 'Một tiêu đề rất dài để kiểm tra auto layout reflow, wrapping và báo tràn trong khung portrait';
    await page.getByLabel('Content', { exact: true }).fill(longTitle);
    await page.getByLabel('Content', { exact: true }).evaluate((element: HTMLTextAreaElement) => element.blur());
    await page.waitForFunction((content) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c6_title')?.content === content, longTitle);
    const validation = await page.evaluate(() => (window as any).wrivenStudio.validate(['auto-layout-overflow', 'text-overflow']));
    expect(validation.issues.some((issue: any) => issue.code === 'TEXT_OVERFLOW' && issue.elementId === 'c6_title')).toBe(true);
    await page.getByRole('button', { name: 'Validate' }).click();
    await page.waitForFunction(() => document.querySelector('.validation-popover')?.textContent?.includes('TEXT_OVERFLOW'));
    doc = await documentState(page);
    expect(elementById(doc, 'c6_body')).toMatchObject({ y: 168 });
    expect(elementById(doc, 'c6_cta')).toMatchObject({ y: 228, height: 332 });

    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c6_title')?.content === 'Short title');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.waitForFunction((content) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c6_title')?.content === content, longTitle);

    const agentEvidence = await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      const result = api.transaction('agent auto layout evidence', [
        { type: 'element.create', payload: { id: 'c6_agent_label', type: 'text', content: 'Agent label', x: 330, y: 40, width: 130, height: 32, fontSize: 18 } },
        { type: 'element.create', payload: { id: 'c6_agent_button', type: 'rectangle', x: 330, y: 90, width: 100, height: 42, fill: '#EC4899', strokeWidth: 0 } },
        { type: 'layout.apply', payload: { id: 'c6_agent_layout', childIds: ['c6_agent_label', 'c6_agent_button'], direction: 'horizontal', padding: 12, gap: 10, align: 'center', width: 320 } },
        { type: 'layout.updateChild', payload: { id: 'c6_agent_layout', childId: 'c6_agent_button', mainAxis: 'fill', crossAxis: 'stretch' } },
      ]);
      if (!result.ok) throw new Error(result.error);
      const doc = api.getDocument();
      return {
        layout: doc.elements.find((item: any) => item.id === 'c6_agent_layout'),
        label: doc.elements.find((item: any) => item.id === 'c6_agent_label'),
        button: doc.elements.find((item: any) => item.id === 'c6_agent_button'),
      };
    });
    expect(agentEvidence.layout.children.map((child: any) => child.id)).toEqual(['c6_agent_label', 'c6_agent_button']);
    expect(agentEvidence.button.width).toBeGreaterThan(100);
    expect(agentEvidence.button.height).toBe(agentEvidence.layout.height - 24);

    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForTimeout(400);
    doc = await documentState(page);
    autoLayout = doc.elements.find((element: any) => element.id === autoLayout.id);
    expect(autoLayout).toMatchObject({ type: 'layout', width: 300, height: 500, direction: 'vertical' });
    expect(autoLayout.children.map((child: any) => child.id)).toEqual(['c6_title', 'c6_body', 'c6_cta']);
    expect(elementById(doc, 'c6_title').content).toBe(longTitle);
    expect(elementById(doc, 'c6_cta')).toMatchObject({ y: 228, height: 332 });
    expect(doc.elements.some((element: any) => element.id === 'c6_agent_layout')).toBe(true);

    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(doc, 'png', 1);
    const comparison = await page.evaluate(async ({ browserDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      let changed = 0;
      let layoutStrokePixels = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
      }
      for (let x = 80; x < 380; x += 1) {
        const offset = (80 * browserImage.width + x) * 4;
        if (browserImage.data[offset] < 180 && browserImage.data[offset + 1] < 190) layoutStrokePixels += 1;
      }
      return { width: browserImage.width, height: browserImage.height, changed, layoutStrokePixels };
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    expect(comparison).toMatchObject({ width: 500, height: 650 });
    expect(comparison.changed).toBe(0);
    await page.context().close();
  }, 60000);

  it('links component instances and design tokens through GUI with agent parity, detach undo, save/reopen and render parity', async () => {
    const page = await createEditorPage();
    const setColorInput = async (locator: ReturnType<Page['getByLabel']> | ReturnType<Page['locator']>, value: string) => {
      await locator.evaluate((input: HTMLInputElement, color: string) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, color);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
    };

    await page.evaluate(() => {
      const api = (window as any).wrivenStudio;
      const created = api.execute({ type: 'document.create', payload: { width: 700, height: 500, name: 'c7-design-system-regression' } });
      if (!created.ok) throw new Error(created.error);
      for (const command of [
        { type: 'element.create', payload: { id: 'c7_bg', type: 'rectangle', name: 'C7 card', x: 80, y: 80, width: 240, height: 140, fill: '#FFFFFF', radius: 16, strokeWidth: 0 } },
        { type: 'element.create', payload: { id: 'c7_label', type: 'text', name: 'C7 label', x: 110, y: 120, width: 180, height: 48, content: 'Token label', fontSize: 24, fontWeight: 700, color: '#111827' } },
      ]) {
        const result = api.execute(command);
        if (!result.ok) throw new Error(result.error);
      }
    });
    await page.waitForTimeout(350);

    const rows = page.locator('.layer-row');
    await rows.nth(1).locator('.layer-label').click();
    await page.getByRole('button', { name: 'New color token' }).click();
    await page.getByRole('button', { name: 'New type token' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().tokens.length === 2);
    let doc = await documentState(page);
    const colorToken = doc.tokens.find((token: any) => token.type === 'color');
    const typeToken = doc.tokens.find((token: any) => token.type === 'textStyle');
    expect(colorToken).toBeTruthy();
    expect(typeToken).toBeTruthy();

    await page.getByLabel('Fill token', { exact: true }).selectOption(colorToken.id);
    await page.waitForFunction((tokenId) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c7_bg')?.fillTokenId === tokenId, colorToken.id);
    await rows.nth(0).locator('.layer-label').click();
    await page.getByLabel('Text style token', { exact: true }).selectOption(typeToken.id);
    await page.waitForFunction((tokenId) => (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === 'c7_label')?.textStyleTokenId === tokenId, typeToken.id);

    await rows.nth(1).locator('.layer-label').click();
    await rows.nth(0).locator('.layer-label').click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: 'Create component' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().components.length === 1);
    doc = await documentState(page);
    const componentId = doc.components[0].id;
    const firstInstanceId = elementById(doc, 'c7_bg').componentInstanceId;
    expect(elementById(doc, 'c7_bg')).toMatchObject({ componentId, componentNodeId: 'c7_bg', componentInstanceId: firstInstanceId });
    expect(elementById(doc, 'c7_label')).toMatchObject({ componentId, componentNodeId: 'c7_label', componentInstanceId: firstInstanceId });

    await page.locator('.component-row').first().getByRole('button', { name: 'Instantiate' }).click();
    await page.waitForFunction(() => (window as any).wrivenStudio.getDocument().elements.length === 4);
    doc = await documentState(page);
    const secondInstanceId = doc.elements.map((element: any) => element.componentInstanceId).find((instanceId: string | undefined) => instanceId && instanceId !== firstInstanceId);
    expect(secondInstanceId).toBeTruthy();
    const copiedBg = doc.elements.find((element: any) => element.componentInstanceId === secondInstanceId && element.componentNodeId === 'c7_bg');
    const copiedLabel = doc.elements.find((element: any) => element.componentInstanceId === secondInstanceId && element.componentNodeId === 'c7_label');
    expect(copiedBg).toBeTruthy();
    expect(copiedLabel).toBeTruthy();
    expect(copiedBg.id).not.toBe('c7_bg');

    await setColorInput(page.locator(`[aria-label="Token color ${colorToken.id}"]`), '#dc2626');
    await page.waitForFunction(({ firstId, secondId }) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return ['c7_bg', secondId].every((id) => doc.elements.find((item: any) => item.id === id || item.id === firstId)?.fill === '#dc2626');
    }, { firstId: 'c7_bg', secondId: copiedBg.id });
    await page.getByLabel(`Token size ${typeToken.id}`, { exact: true }).fill('40');
    await page.getByLabel(`Token size ${typeToken.id}`, { exact: true }).press('Enter');
    await page.waitForFunction((copyId) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return ['c7_label', copyId].every((id) => doc.elements.find((item: any) => item.id === id)?.fontSize === 40);
    }, copiedLabel.id);

    await rows.nth(1).locator('.layer-label').click();
    await setColorInput(page.getByLabel('Fill', { exact: true }), '#f59e0b');
    await page.waitForFunction((copyId) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === copyId);
      return element?.fill === '#f59e0b' && !element.fillTokenId && element.componentOverrides?.includes('fill');
    }, copiedBg.id);

    await setColorInput(page.getByLabel('Master fill', { exact: true }), '#123456');
    await page.waitForFunction((copyId) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return doc.elements.find((item: any) => item.id === 'c7_bg')?.fill === '#123456' && doc.elements.find((item: any) => item.id === copyId)?.fill === '#f59e0b';
    }, copiedBg.id);

    await rows.nth(2).locator('.layer-label').click();
    await page.getByLabel('Master content', { exact: true }).fill('Master C7');
    await page.getByLabel('Master content', { exact: true }).press('Enter');
    await page.waitForFunction((copyId) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return ['c7_label', copyId].every((id) => doc.elements.find((item: any) => item.id === id)?.content === 'Master C7');
    }, copiedLabel.id);

    await rows.nth(1).locator('.layer-label').click();
    await page.getByRole('button', { name: 'Detach instance' }).click();
    await page.waitForFunction((copyId) => {
      const doc = (window as any).wrivenStudio.getDocument();
      return !doc.elements.find((item: any) => item.id === copyId)?.componentId;
    }, copiedBg.id);
    doc = await documentState(page);
    expect(elementById(doc, copiedBg.id).componentId).toBeUndefined();
    expect(elementById(doc, copiedLabel.id).componentId).toBeUndefined();
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(({ copyId, instanceId }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === copyId);
      return element?.componentInstanceId === instanceId;
    }, { copyId: copiedBg.id, instanceId: secondInstanceId });

    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.upper-canvas');
    await page.waitForFunction(() => typeof (window as any).wrivenStudio?.inspect === 'function');
    await page.waitForTimeout(400);
    doc = await documentState(page);
    expect(doc.tokens).toHaveLength(2);
    expect(doc.components).toHaveLength(1);
    expect(new Set(doc.elements.map((element: any) => element.componentInstanceId).filter(Boolean)).size).toBe(2);
    expect(elementById(doc, 'c7_bg')).toMatchObject({ fill: '#123456', componentId });
    expect(elementById(doc, copiedBg.id)).toMatchObject({ fill: '#f59e0b', componentId });
    expect(elementById(doc, copiedLabel.id)).toMatchObject({ content: 'Master C7', fontSize: 40, componentId });

    const agentEvidence = await page.evaluate((componentId) => {
      const api = (window as any).wrivenStudio;
      const result = api.transaction('agent design system evidence', [
        { type: 'token.upsert', payload: { id: 'color.agent', type: 'color', name: 'Agent color', value: '#0F766E' } },
        { type: 'component.instantiate', payload: { componentId, x: 400, y: 260 } },
      ]);
      if (!result.ok) throw new Error(result.error);
      const doc = api.getDocument();
      return {
        token: doc.tokens.find((item: any) => item.id === 'color.agent'),
        instances: [...new Set(doc.elements.map((element: any) => element.componentInstanceId).filter(Boolean))],
      };
    }, componentId);
    expect(agentEvidence.token).toMatchObject({ type: 'color', value: '#0F766E' });
    expect(agentEvidence.instances).toHaveLength(3);

    doc = await documentState(page);
    const browserDataUrl = await page.evaluate(() => (window as any).wrivenStudio.exportPng(1));
    const headlessPng = await renderDocumentImage(doc, 'png', 1);
    const comparison = await page.evaluate(async ({ browserDataUrl, headlessBase64 }) => {
      const decode = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [browserImage, headlessImage] = await Promise.all([
        decode(browserDataUrl),
        decode(`data:image/png;base64,${headlessBase64}`),
      ]);
      let changed = 0;
      for (let index = 0; index < browserImage.data.length; index += 4) {
        const delta = Math.max(
          Math.abs(browserImage.data[index] - headlessImage.data[index]),
          Math.abs(browserImage.data[index + 1] - headlessImage.data[index + 1]),
          Math.abs(browserImage.data[index + 2] - headlessImage.data[index + 2]),
        );
        if (delta > 8) changed += 1;
      }
      return { width: browserImage.width, height: browserImage.height, changed };
    }, { browserDataUrl, headlessBase64: headlessPng.toString('base64') });
    expect(comparison).toMatchObject({ width: 700, height: 500, changed: 0 });
    await page.context().close();
  }, 60000);

});
