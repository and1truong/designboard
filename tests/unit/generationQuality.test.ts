import { describe, expect, it } from 'vitest';
import { evaluateGeneratedDesign, generateEditableDesign, type DesignGenerationFeedback, type DesignGenerationProvider, type DesignProviderDraft } from '../../src/editor/generation';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument } from '../../src/editor/models/document';

function promoFixture() {
  return generateEditableDesign({
    prompt: 'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.',
    width: 1080,
    height: 1080,
  });
}

function brokenPromoDraft(): DesignProviderDraft {
  const source = promoFixture();
  const document = structuredClone(source.document);
  const headline = document.elements.find((element) => element.role === 'headline' && element.type === 'text');
  if (!headline || headline.type !== 'text') throw new Error('fixture headline missing');
  headline.x = -120;
  headline.fontSize = 180;
  headline.color = '#111827';
  return {
    document,
    metadata: { kind: 'promo', palette: 'luxury', headline: 'Broken fixture' },
  };
}

describe('generation provider quality loop', () => {
  it('uses the offline rule-based provider and reports quality metadata', () => {
    const result = promoFixture();
    expect(result.summary.provider).toBe('offline-rules-v1');
    expect(result.summary.quality).toMatchObject({ passed: true, rounds: 1, maxRounds: 3, repairActions: [] });
    expect(evaluateGeneratedDesign(result.document).passed).toBe(true);
    expect(result.document.elements.every((element) => element.tags.includes('editable-generation'))).toBe(true);
  });

  it('repairs a faulty offline mock draft and re-evaluates it in a second round', () => {
    const provider: DesignGenerationProvider = {
      id: 'mock-offline-broken',
      generate: () => brokenPromoDraft(),
    };

    const result = generateEditableDesign(
      { prompt: 'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.', width: 1080, height: 1080 },
      { provider, maxRounds: 3 },
    );

    expect(result.summary.provider).toBe('mock-offline-broken');
    expect(result.summary.quality.rounds).toBe(2);
    expect(result.summary.quality.attempts).toHaveLength(2);
    expect(result.summary.quality.attempts[0].issueCodes).toEqual(expect.arrayContaining(['OUT_OF_BOUNDS', 'TEXT_OVERFLOW', 'LOW_CONTRAST']));
    expect(result.summary.quality.repairActions.join(' ')).toContain('clamped');
    expect(result.summary.quality.repairActions.join(' ')).toContain('reduced');
    expect(result.summary.quality.repairActions.join(' ')).toContain('contrast');
    expect(evaluateGeneratedDesign(result.document).passed).toBe(true);
  });

  it('passes evaluation feedback to a provider revision hook', () => {
    const goodDraft = (): DesignProviderDraft => ({
      document: promoFixture().document,
      metadata: { kind: 'promo', palette: 'luxury', headline: 'Provider revised fixture' },
    });
    const feedbackSeen: DesignGenerationFeedback[] = [];
    const provider: DesignGenerationProvider = {
      id: 'mock-offline-reviser',
      generate: () => brokenPromoDraft(),
      revise: (_input, feedback) => {
        feedbackSeen.push(feedback);
        return goodDraft();
      },
    };

    const result = generateEditableDesign(
      { prompt: 'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.', width: 1080, height: 1080 },
      { provider, maxRounds: 3 },
    );

    expect(result.summary.quality.rounds).toBe(2);
    expect(result.summary.quality.repairActions).toEqual([]);
    expect(feedbackSeen).toHaveLength(1);
    expect(feedbackSeen[0].round).toBe(1);
    expect(feedbackSeen[0].issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(['OUT_OF_BOUNDS', 'TEXT_OVERFLOW', 'LOW_CONTRAST']));
  });


  it('lets EditorCore inject an offline mock provider for the same undoable command', () => {
    const provider: DesignGenerationProvider = {
      id: 'mock-offline-core',
      generate: () => brokenPromoDraft(),
    };
    const core = new EditorCore(createEmptyDocument(1080, 1080), { designProvider: provider, generationMaxRounds: 3 });
    const result = core.execute({
      type: 'design.generate',
      payload: { prompt: 'Create a luxury poster for Aurora Coffee launch. Small batch roasted beans.', width: 1080, height: 1080 },
    });

    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      summary: {
        provider: 'mock-offline-core',
        quality: { passed: true, rounds: 2 },
      },
    });
    expect(evaluateGeneratedDesign(core.getDocument()).passed).toBe(true);
    expect(core.undo()).toBe(true);
    expect(core.getDocument().elements).toHaveLength(0);
  });

  it('stops atomically at max rounds when a mock draft cannot be repaired', () => {
    const provider: DesignGenerationProvider = {
      id: 'mock-offline-unrepairable',
      generate: () => ({
        document: createEmptyDocument(800, 600, 'Empty mock'),
        metadata: { kind: 'promo', palette: 'minimal', headline: 'Empty mock' },
      }),
    };

    expect(() => generateEditableDesign(
      { prompt: 'Create a poster that cannot be repaired', width: 800, height: 600 },
      { provider, maxRounds: 2 },
    )).toThrow(/did not pass quality evaluation after 2 rounds.*MISSING_TEXT/);
  });


  it('rolls back the core command atomically when max rounds are exhausted', () => {
    const provider: DesignGenerationProvider = {
      id: 'mock-offline-core-unrepairable',
      generate: () => ({
        document: createEmptyDocument(800, 600, 'Empty mock'),
        metadata: { kind: 'promo', palette: 'minimal', headline: 'Empty mock' },
      }),
    };
    const core = new EditorCore(createEmptyDocument(800, 600), { designProvider: provider, generationMaxRounds: 2 });
    expect(core.execute({ type: 'element.create', payload: { id: 'seed', type: 'rectangle', x: 20, y: 20 } }).ok).toBe(true);
    const before = core.getDocument();

    const result = core.execute({ type: 'design.generate', payload: { prompt: 'Create an unrepairable poster', width: 800, height: 600 } });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/did not pass quality evaluation after 2 rounds/);
    expect(core.getDocument()).toEqual(before);
    expect(core.find({ id: 'seed' })).toHaveLength(1);
  });

  it('uses the loop for the built-in offline quote rules instead of shipping overflow', () => {
    const result = generateEditableDesign({ prompt: 'Create a quote poster for Keep going.', width: 1080, height: 1080 });
    expect(result.summary.kind).toBe('quote');
    expect(result.summary.quality.rounds).toBe(2);
    expect(result.summary.quality.repairActions.join(' ')).toContain('Quote mark');
    expect(evaluateGeneratedDesign(result.document).passed).toBe(true);
  });
});
