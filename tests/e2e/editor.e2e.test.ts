import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

const PORT = 5199;
const URL = `http://127.0.0.1:${PORT}`;

let server: ViteDevServer;
let browser: Browser;

async function createEditorPage(): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('close', () => {
    if (errors.length) throw new Error(`Browser errors: ${errors.join('\n')}`);
  });
  await page.goto(URL, { waitUntil: 'networkidle' });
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
    const zoomText = document.querySelector('.zoom-value')?.textContent ?? '100%';
    const zoom = Number.parseFloat(zoomText) / 100;
    const doc = (window as any).wrivenStudio.getDocument();
    const panX = (rect.width - doc.width * zoom) / 2;
    const panY = (rect.height - doc.height * zoom) / 2;
    return { x: rect.left + panX + x * zoom, y: rect.top + panY + y * zoom };
  }, { x, y });
}

async function clickScene(page: Page, x: number, y: number): Promise<void> {
  const point = await sceneToClient(page, x, y);
  await page.mouse.click(point.x, point.y);
}

async function dragScene(page: Page, from: { x: number; y: number }, delta: { x: number; y: number }): Promise<void> {
  const start = await sceneToClient(page, from.x, from.y);
  const zoomText = await page.locator('.zoom-value').textContent();
  const zoom = Number.parseFloat(zoomText ?? '100') / 100;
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
  server = await createServer({ server: { port: PORT, strictPort: true } });
  await server.listen();
  browser = await chromium.launch({ headless: true });
}, 30000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('Wriven Studio browser regression', () => {
  it('inserts, drags, undo/redos a rectangle through the canvas UI', async () => {
    const page = await createEditorPage();
    const id = await addShape(page, 'Rectangle', 910, 900);
    const before = elementById(await documentState(page), id);

    await dragScene(page, { x: before.x + before.width / 2, y: before.y + before.height / 2 }, { x: 55, y: 35 });
    await page.waitForFunction(({ id, x, y }) => {
      const element = (window as any).wrivenStudio.getDocument().elements.find((item: any) => item.id === id);
      return element && Math.round(element.x) !== Math.round(x) && Math.round(element.y) !== Math.round(y);
    }, { id, x: before.x, y: before.y });

    const moved = elementById(await documentState(page), id);
    expect(Math.round(moved.x - before.x)).toBeGreaterThanOrEqual(54);
    expect(Math.round(moved.x - before.x)).toBeLessThanOrEqual(56);
    expect(Math.round(moved.y - before.y)).toBeGreaterThanOrEqual(34);
    expect(Math.round(moved.y - before.y)).toBeLessThanOrEqual(36);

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
});
