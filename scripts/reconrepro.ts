import { chromium } from 'playwright';
import { createEmptyDocument } from '../src/editor/models/document';

const base = 'http://localhost:4264';
const run = async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const email = `repro${Date.now()}@example.com`;
  // signup + create design via API in page context (cookies shared)
  await page.goto(base);
  const doc = createEmptyDocument(800, 600, 'Repro');
  (doc as any).id = 'design_repro_' + Date.now();
  await page.evaluate((document) => { (window as any).__reproDoc = document; }, doc as never);
  const designId = await page.evaluate(async (email) => {
    const signup = await fetch('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', name: 'Repro' }) });
    if (!signup.ok) throw new Error('signup failed ' + signup.status);
    const saved = await fetch('/api/designs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ document: (window as any).__reproDoc }) });
    if (!saved.ok) { const t = await saved.text(); throw new Error('save failed ' + saved.status + ' ' + t.slice(0, 200)); }
    return ((window as any).__reproDoc).id;
  }, email);
  console.log('design created', designId);

  const logs1: string[] = [];
  const logs2: string[] = [];
  const openTab = async (logs: string[]) => {
    const tab = await ctx.newPage();
    tab.on('console', (msg) => { if (msg.text().includes('[recon]')) logs.push(msg.text()); });
    await tab.goto(base);
    await tab.waitForTimeout(2500);
    const row = tab.locator('.cloud-design-row', { hasText: 'Repro' }).first();
    await row.locator('button', { hasText: 'Load' }).click();
    await tab.waitForTimeout(2500);
    return tab;
  };
  const tab1 = await openTab(logs1);
  const tab2 = await openTab(logs2);
  await tab2.waitForTimeout(1500);

  // edit in tab1
  await tab1.evaluate(() => {
    (window as any).wrivenStudio.execute({ type: 'element.create', payload: { id: 'repro_rect', type: 'rectangle', x: 100, y: 100, width: 100, height: 80, fill: '#FF0000' } });
  });
  await tab1.waitForTimeout(1500);
  // near-simultaneous edit in tab2 (interleaving like real collaboration)
  await tab2.evaluate(() => {
    (window as any).wrivenStudio.execute({ type: 'element.create', payload: { id: 'repro_rect2', type: 'rectangle', x: 300, y: 300, width: 100, height: 80, fill: '#00FF00' } });
  });
  await tab1.waitForTimeout(1200);
  // both edit again quickly
  await Promise.all([
    tab1.evaluate(() => (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'repro_rect', x: 150 } })),
    tab2.evaluate(() => (window as any).wrivenStudio.execute({ type: 'element.update', payload: { id: 'repro_rect2', x: 350 } })),
  ]);
  await tab1.waitForTimeout(2000);
  // GUI mouse drags like the testing agent: click-select then drag the rectangles in both tabs
  const dragOn = async (tab: import('playwright').Page, sx: number, sy: number, dx: number, dy: number) => {
    // convert scene coords to client coords through the fabric canvas upper element position
    const point = await tab.evaluate(({ sx, sy }) => {
      const canvas = (window as any).__wrivenCanvas;
      if (!canvas) return { x: sx, y: sy };
      const upper = canvas.upperCanvasEl as HTMLCanvasElement;
      const rect = upper.getBoundingClientRect();
      const vp = canvas.viewportTransform;
      return { x: rect.left + sx * vp[0] + vp[4], y: rect.top + sy * vp[3] + vp[5] };
    }, { sx, sy });
    await tab.mouse.move(point.x, point.y);
    await tab.mouse.down();
    await tab.mouse.move(point.x + dx, point.y + dy, { steps: 5 });
    await tab.mouse.up();
  };
  await dragOn(tab1, 200, 140, 45, 30);   // inside repro_rect after move to x=150
  await tab1.waitForTimeout(900);
  await dragOn(tab2, 420, 340, 45, 30);   // inside repro_rect2 after move to x=350
  await tab1.waitForTimeout(4000);

  // undo detection: tab1 undoes its last synced op — divergence banner should appear in tab1 only
  await tab1.evaluate(() => (window as any).wrivenStudio.undo());
  await tab1.waitForTimeout(2500);
  const undoBanner1 = await tab1.evaluate(() => document.querySelector('.divergence-banner')?.textContent ?? null);
  const undoBanner2 = await tab2.evaluate(() => document.querySelector('.divergence-banner')?.textContent ?? null);
  console.log('after undo — banner tab1:', undoBanner1, '| tab2:', undoBanner2);
  // resync clears it
  if (undoBanner1) {
    await tab1.click('.divergence-banner');
    await tab1.waitForTimeout(2000);
    const afterBanner = await tab1.evaluate(() => document.querySelector('.divergence-banner')?.textContent ?? null);
    console.log('after resync click — banner tab1:', afterBanner);
  }
  const banner1 = await tab1.evaluate(() => document.querySelector('.divergence-banner')?.textContent ?? null);
  const banner2 = await tab2.evaluate(() => document.querySelector('.divergence-banner')?.textContent ?? null);
  console.log('banner tab1:', banner1, '| tab2:', banner2);
  console.log('--- tab1 recon logs:'); logs1.slice(-6).forEach((l) => console.log(l));
  console.log('--- tab2 recon logs:'); logs2.slice(-6).forEach((l) => console.log(l));
  // compare fingerprints directly
  const fp = await tab1.evaluate(async () => {
    const doc = (window as any).wrivenStudio.getDocument();
    return JSON.stringify({ revision: doc.revision, elements: doc.elements.length, activePageId: doc.activePageId });
  });
  console.log('tab1 doc state:', fp);
  const fp2 = await tab2.evaluate(async () => {
    const doc = (window as any).wrivenStudio.getDocument();
    return JSON.stringify({ revision: doc.revision, elements: doc.elements.length, activePageId: doc.activePageId });
  });
  console.log('tab2 doc state:', fp2);
  await browser.close();
};
run().catch((error) => { console.error(error); process.exit(1); });
