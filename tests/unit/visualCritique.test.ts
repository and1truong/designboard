import { describe, expect, it } from 'vitest';
import { createEmptyDocument, validateDocument, type DesignDocument } from '../../src/editor/models/document';
import { nodeVisualCritiqueEnvironment } from '../../src/editor/services/NodeVisualCritiqueService';
import { offlineVisualCritiqueProvider, repairDesignVisually, type DesignVisualCritiqueProvider, type RasterDesignQualityReport, type VisualCritiqueEnvironment } from '../../src/editor/visualCritique';

function simpleDocument(fontSize = 30): DesignDocument {
  const document = createEmptyDocument(300, 200, 'Visual critique fixture');
  document.elements = [
    { id: 'background', type: 'rectangle', x: 0, y: 0, width: 300, height: 200, fill: '#FFFFFF', stroke: '#FFFFFF', strokeWidth: 0, role: 'background', locked: true },
    { id: 'headline', type: 'text', x: 30, y: 40, width: 100, height: 60, content: 'WWWWWW', fontSize, fontWeight: 700, color: '#111827', role: 'headline' },
  ];
  return validateDocument(document);
}

function rasterOverflow(fontSize: number): RasterDesignQualityReport {
  return {
    passed: false,
    issues: [{
      code: 'TEXT_OVERFLOW',
      severity: 'error',
      elementId: 'headline',
      message: 'headline rendered glyph ink outside its semantic text box',
      details: { source: 'raster', axis: 'horizontal', overflowXPx: 80, overflowYPx: 0, semanticInkWidth: fontSize * 10, semanticInkHeight: fontSize * 1.2, inkWidth: fontSize * 10, inkHeight: fontSize * 1.2 },
    }],
    metrics: { evaluatedTexts: 1 },
  };
}

function fakeEnvironment(alwaysFail = false): VisualCritiqueEnvironment & { renders: string[] } {
  const renders: string[] = [];
  return {
    renders,
    async renderPreview(document) {
      renders.push(document.revision ? `rev${document.revision}` : 'rev0');
      return 'data:image/png;base64,mock-preview';
    },
    async evaluateRaster(document) {
      const headline = document.elements.find((element) => element.id === 'headline');
      if (!alwaysFail && headline?.type === 'text' && headline.fontSize <= 10) return { passed: true, issues: [], metrics: { evaluatedTexts: 1 } };
      const size = headline?.type === 'text' ? headline.fontSize : 30;
      return rasterOverflow(size);
    },
  };
}

describe('visual design critique service', () => {
  it('uses raster preview findings and provider interface to repair within bounded rounds', async () => {
    const environment = fakeEnvironment();
    const calls: Array<{ round: number; hasPreview: boolean; previous: number }> = [];
    const provider: DesignVisualCritiqueProvider = {
      id: 'mock-visual-critic',
      critique(input) {
        calls.push({ round: input.round, hasPreview: input.previewDataUrl.startsWith('data:image/png'), previous: input.previousFindings.length });
        return offlineVisualCritiqueProvider.critique(input);
      },
    };
    const result = await repairDesignVisually(simpleDocument(), environment, { provider });
    expect(result.ok).toBe(true);
    expect(result.provider).toBe('mock-visual-critic');
    expect(result.rounds).toBe(2);
    expect(result.attempts).toEqual([
      { round: 1, passed: false, issueCodes: ['TEXT_OVERFLOW'], commandCount: 1 },
      { round: 2, passed: true, issueCodes: [], commandCount: 0 },
    ]);
    expect(result.appliedCommands).toHaveLength(1);
    const headline = result.document.elements.find((element) => element.id === 'headline');
    expect(headline).toMatchObject({ fontSize: 10 });
    expect(calls).toEqual([
      { round: 1, hasPreview: true, previous: 0 },
      { round: 2, hasPreview: true, previous: 1 },
    ]);
    expect(environment.renders.length).toBe(2);
  });

  it('rolls back by isolation and returns the original document when repair cannot converge', async () => {
    const input = simpleDocument();
    const before = structuredClone(input);
    const result = await repairDesignVisually(input, fakeEnvironment(true), { maxRounds: 3 });
    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.document).toEqual(before);
    expect(result.appliedCommands.length).toBeGreaterThan(0);
    expect(result.error).toMatch(/no safe repair|no repair commands|did not converge/i);
  });

  it('rejects unsafe provider commands instead of applying them', async () => {
    const provider: DesignVisualCritiqueProvider = {
      id: 'unsafe-mock-critic',
      critique: () => ({
        findings: [{
          id: 'unsafe-1',
          code: 'TEXT_OVERFLOW',
          severity: 'error',
          elementId: 'headline',
          message: 'unsafe suggestion',
          source: 'provider',
          suggestions: [{ type: 'document.create', payload: { width: 100, height: 100 } }],
        }],
      }),
    };
    const result = await repairDesignVisually(simpleDocument(), fakeEnvironment(), { provider });
    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.error).toContain('not an allowed visual repair command');
  });

  it('lets evaluated raster contrast supersede structural artboard contrast false positives', async () => {
    const input = simpleDocument();
    const headline = input.elements.find((element) => element.id === 'headline');
    if (headline?.type !== 'text') throw new Error('fixture missing headline');
    headline.content = 'Hi';
    headline.color = '#F8FAFC';
    const environment: VisualCritiqueEnvironment = {
      renderPreview: async () => 'data:image/png;base64,mock-preview',
      evaluateRaster: async () => ({
        passed: true,
        issues: [],
        metrics: { evaluatedTexts: 1, texts: [{ elementId: 'headline', contrastEvaluated: true, contrastRatio: 16.9 }] },
      }),
    };
    const result = await repairDesignVisually(validateDocument(input), environment, { maxRounds: 3 });
    expect(result.ok).toBe(true);
    expect(result.rounds).toBe(1);
    expect(result.changed).toBe(false);
    expect(result.finalAnalysis?.critique.findings.some((finding) => finding.code === 'LOW_CONTRAST')).toBe(false);
  });

  it('repairs a real raster-only horizontal overflow through headless Chromium', async () => {
    const input = simpleDocument(40);
    const result = await repairDesignVisually(input, nodeVisualCritiqueEnvironment, { maxRounds: 3 });
    expect(result.ok).toBe(true);
    expect(result.rounds).toBeGreaterThanOrEqual(2);
    expect(result.finalAnalysis?.previewDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(result.finalAnalysis?.raster.passed).toBe(true);
    const headline = result.document.elements.find((element) => element.id === 'headline');
    expect(headline?.type === 'text' && headline.fontSize < 40).toBe(true);
  }, 20000);
});
