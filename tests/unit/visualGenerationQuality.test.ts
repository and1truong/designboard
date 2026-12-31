import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { evaluateGeneratedDesign, generateEditableDesign, type DesignGenerationProvider } from '../../src/editor/generation';
import { createEmptyDocument, validateDocument, type DesignDocument } from '../../src/editor/models/document';
import { evaluateGeneratedDesignVisual, generateVisuallyCheckedDesign } from '../../src/editor/services/VisualGenerationQualityService';

function wideTextDocument(fontSize = 40): DesignDocument {
  const document = createEmptyDocument(500, 400, 'Raster visual defect fixture');
  document.elements = [
    {
      id: 'background',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 500,
      height: 400,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      tags: [],
      fill: '#FFFFFF',
      stroke: '#FFFFFF',
      strokeWidth: 0,
      radius: 0,
      role: 'background',
      name: 'Background',
    },
    {
      id: 'wide_headline',
      type: 'text',
      content: 'WWWWWWWWWW',
      x: 100,
      y: 100,
      width: 100,
      height: 150,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      tags: [],
      fontFamily: 'Inter',
      fontSize,
      fontWeight: 700,
      color: '#111111',
      align: 'left',
      lineHeight: 1.2,
      role: 'headline',
      name: 'Wide headline',
    },
  ];
  return validateDocument(document);
}


function narrowLowContrastDocument(): DesignDocument {
  const document = createEmptyDocument(300, 160, 'Raster contrast fixture');
  document.background = '#FFFFFF';
  document.elements = [
    {
      id: 'backing',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 199,
      height: 160,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      tags: [],
      fill: '#111827',
      stroke: '#111827',
      strokeWidth: 0,
      radius: 0,
      role: 'background',
      name: 'Backing',
    },
    {
      id: 'narrow_text',
      type: 'text',
      content: 'I',
      x: 100,
      y: 50,
      width: 200,
      height: 60,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      locked: false,
      visible: true,
      tags: [],
      fontFamily: 'Inter',
      fontSize: 40,
      fontWeight: 700,
      color: '#111827',
      align: 'left',
      lineHeight: 1.2,
      role: 'headline',
      name: 'Narrow text',
    },
  ];
  return validateDocument(document);
}

function narrowLowContrastProvider(): DesignGenerationProvider {
  return {
    id: 'mock-raster-low-contrast',
    generate: () => ({
      document: narrowLowContrastDocument(),
      metadata: { kind: 'promo', palette: 'minimal', headline: 'Narrow text' },
    }),
  };
}

function wideTextProvider(): DesignGenerationProvider {
  return {
    id: 'mock-raster-wide-text',
    generate: () => ({
      document: wideTextDocument(),
      metadata: { kind: 'promo', palette: 'minimal', headline: 'Wide headline' },
    }),
  };
}

describe('raster visual generation quality', () => {
  it('passes the default offline generated promo in headless Chromium', async () => {
    const generated = generateEditableDesign({ prompt: 'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.', width: 800, height: 800 });
    const visual = await evaluateGeneratedDesignVisual(generated.document);

    expect(visual.passed).toBe(true);
    expect(visual.issues).toEqual([]);
    expect(visual.metrics.evaluatedTexts).toBeGreaterThanOrEqual(4);
  }, 20000);

  it('detects horizontal glyph overflow that the structural evaluator misses', async () => {
    const document = wideTextDocument();
    const structural = evaluateGeneratedDesign(document);
    const visual = await evaluateGeneratedDesignVisual(document);

    expect(structural.passed).toBe(true);
    expect(visual.passed).toBe(false);
    expect(visual.issues).toHaveLength(1);
    expect(visual.issues[0]).toMatchObject({
      code: 'TEXT_OVERFLOW',
      severity: 'error',
      elementId: 'wide_headline',
    });
    expect(visual.issues[0].details).toMatchObject({ source: 'raster', axis: 'horizontal' });
    expect(Number(visual.issues[0].details?.overflowXPx)).toBeGreaterThan(100);
  }, 20000);


  it('detects rotation-aware glyph overflow instead of skipping rotated text', async () => {
    const document = wideTextDocument();
    const headline = document.elements.find((element) => element.id === 'wide_headline');
    if (!headline) throw new Error('missing headline fixture');
    headline.rotation = 30;
    validateDocument(document);

    const visual = await evaluateGeneratedDesignVisual(document);

    expect(visual.passed).toBe(false);
    expect(visual.issues).toHaveLength(1);
    expect(visual.issues[0]).toMatchObject({
      code: 'TEXT_OVERFLOW',
      severity: 'error',
      elementId: 'wide_headline',
    });
    expect(visual.issues[0].details).toMatchObject({ source: 'raster', axis: 'horizontal', rotation: 30 });
    expect(Number(visual.issues[0].details?.overflowXPx)).toBeGreaterThan(100);
    expect(visual.metrics.texts[0]?.overflowEvaluated).toBe(true);
  }, 20000);

  it('detects glyph ink beyond the artboard edge when the semantic box ends at the edge', async () => {
    const document = wideTextDocument();
    const headline = document.elements.find((element) => element.id === 'wide_headline');
    if (!headline) throw new Error('missing headline fixture');
    headline.x = 350;
    headline.y = 100;
    headline.width = 150;
    headline.height = 120;
    validateDocument(document);

    const visual = await evaluateGeneratedDesignVisual(document);

    expect(visual.passed).toBe(false);
    expect(visual.issues).toHaveLength(1);
    expect(visual.issues[0]).toMatchObject({
      code: 'TEXT_OVERFLOW',
      severity: 'error',
      elementId: 'wide_headline',
    });
    expect(visual.issues[0].details).toMatchObject({ source: 'raster', axis: 'horizontal', outsideArtboard: true });
    expect(Number(visual.issues[0].details?.overflowXPx)).toBeGreaterThan(20);
    expect(visual.metrics.texts[0]?.right).toBeGreaterThan(500);
    expect(visual.metrics.texts[0]?.measurementClipped).toBe(false);
  }, 20000);

  it('feeds raster findings into the bounded revision loop and repairs them', async () => {
    const result = await generateVisuallyCheckedDesign(
      { prompt: 'wide visual defect', width: 500, height: 400 },
      { provider: wideTextProvider(), maxRounds: 3 },
    );

    expect(result.summary.provider).toBe('mock-raster-wide-text');
    expect(result.summary.quality.passed).toBe(true);
    expect(result.summary.quality.rounds).toBe(2);
    expect(result.summary.quality.attempts).toEqual([
      { round: 1, passed: false, issueCodes: ['TEXT_OVERFLOW'] },
      { round: 2, passed: true, issueCodes: [] },
    ]);
    expect(result.summary.quality.repairActions.join(' ')).toContain('raster ink measurement');
    const headline = result.document.elements.find((element) => element.id === 'wide_headline');
    expect(headline?.type).toBe('text');
    if (headline?.type === 'text') expect(headline.fontSize).toBeLessThan(40);
    expect(result.visualMetrics.evaluatedTexts).toBe(1);
  }, 30000);



  it('detects raster low contrast that semantic backing inference misses', async () => {
    const document = narrowLowContrastDocument();
    const structural = evaluateGeneratedDesign(document);
    const visual = await evaluateGeneratedDesignVisual(document);

    expect(structural.passed).toBe(true);
    expect(visual.passed).toBe(false);
    expect(visual.issues).toHaveLength(1);
    expect(visual.issues[0]).toMatchObject({
      code: 'LOW_CONTRAST',
      severity: 'error',
      elementId: 'narrow_text',
    });
    expect(visual.issues[0].details).toMatchObject({
      source: 'raster',
      textColor: '#111827',
      backgroundColor: '#111827',
    });
    expect(Number(visual.issues[0].details?.contrastRatio)).toBeLessThan(1.1);
    expect(visual.metrics.texts[0]).toMatchObject({ contrastEvaluated: true, contrastRatio: 1 });
  }, 20000);

  it('skips raster contrast scoring on non-uniform backing instead of guessing', async () => {
    const document = narrowLowContrastDocument();
    const backing = document.elements.find((element) => element.id === 'backing');
    if (!backing) throw new Error('missing backing fixture');
    document.elements = document.elements.filter((element) => element.id !== 'backing');
    for (let x = 0; x < 199; x += 2) {
      document.elements.unshift({
        id: `stripe_${x}`,
        type: 'rectangle',
        x,
        y: 0,
        width: 1,
        height: 160,
        rotation: 0,
        flipX: false,
        flipY: false,
        opacity: 1,
        locked: false,
        visible: true,
        tags: [],
        fill: x % 4 === 0 ? '#111827' : '#F8FAFC',
        stroke: x % 4 === 0 ? '#111827' : '#F8FAFC',
        strokeWidth: 0,
        radius: 0,
        role: 'background',
        name: `Stripe ${x}`,
      });
    }
    validateDocument(document);

    const visual = await evaluateGeneratedDesignVisual(document);

    expect(visual.issues.filter((issue) => issue.code === 'LOW_CONTRAST')).toEqual([]);
    expect(visual.metrics.texts[0]?.contrastEvaluated).toBe(false);
    expect(visual.metrics.texts[0]?.contrastSkippedReason).toBe('non-uniform-raster-backing');
  }, 20000);

  it('repairs raster low contrast through the bounded generation loop', async () => {
    const result = await generateVisuallyCheckedDesign(
      { prompt: 'low contrast visual defect', width: 300, height: 160 },
      { provider: narrowLowContrastProvider(), maxRounds: 3 },
    );

    expect(result.summary.provider).toBe('mock-raster-low-contrast');
    expect(result.summary.quality.passed).toBe(true);
    expect(result.summary.quality.rounds).toBe(2);
    expect(result.summary.quality.attempts).toEqual([
      { round: 1, passed: false, issueCodes: ['LOW_CONTRAST'] },
      { round: 2, passed: true, issueCodes: [] },
    ]);
    expect(result.summary.quality.repairActions.join(' ')).toContain('raster contrast measurement');
    const text = result.document.elements.find((element) => element.id === 'narrow_text');
    expect(text?.type).toBe('text');
    if (text?.type === 'text') expect(text.color).toBe('#F8FAFC');
  }, 30000);

  it('exposes raster-checked generation through the CLI', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wriven-visual-cli-'));
    try {
      const output = join(directory, 'visual.design.json');
      const execFileAsync = promisify(execFile);
      const { stdout } = await execFileAsync('npx', [
        'tsx',
        'src/cli/design.ts',
        'generate',
        '--visual',
        '--prompt',
        'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.',
        '--width',
        '800',
        '--height',
        '800',
        '--output',
        output,
      ], { cwd: resolve(import.meta.dirname, '../..'), timeout: 20000 });
      const result = JSON.parse(stdout) as {
        ok: boolean;
        mode?: string;
        data?: { summary?: { provider?: string; quality?: { passed?: boolean; maxRounds?: number } }; visualMetrics?: { evaluatedTexts?: number } };
      };
      expect(result.ok).toBe(true);
      expect(result.mode).toBe('visual');
      expect(result.data?.summary?.provider).toBe('offline-rules-v1');
      expect(result.data?.summary?.quality?.passed).toBe(true);
      expect(result.data?.summary?.quality?.maxRounds).toBe(3);
      expect(result.data?.visualMetrics?.evaluatedTexts).toBeGreaterThanOrEqual(4);
      await expect(readFile(output, 'utf8')).resolves.toContain('editable-generation');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30000);

  it('stops atomically at max rounds when raster overflow cannot be repaired', async () => {
    const provider: DesignGenerationProvider = {
      id: 'mock-raster-unrepairable',
      generate: () => ({
        document: (() => {
          const document = wideTextDocument(24);
          const headline = document.elements.find((element) => element.id === 'wide_headline');
          if (headline) {
            headline.width = 24;
            headline.height = 40;
          }
          return validateDocument(document);
        })(),
        metadata: { kind: 'promo', palette: 'minimal', headline: 'Unrepairable wide headline' },
      }),
    };

    await expect(generateVisuallyCheckedDesign(
      { prompt: 'unrepairable visual defect', width: 500, height: 400 },
      { provider, maxRounds: 2 },
    )).rejects.toThrow(/did not pass visual quality evaluation after 2 rounds: TEXT_OVERFLOW/);
  }, 30000);
});
