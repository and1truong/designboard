import { describe, expect, it } from 'vitest';
import { EditorCore, type EditorCommand } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, validateDocument, type DesignDocument } from '../../src/editor/models/document';

function critiqueFixture(): DesignDocument {
  const document = createEmptyDocument(300, 200, 'Critique fixture');
  document.elements = [
    { id: 'background', type: 'rectangle', x: 0, y: 0, width: 300, height: 200, fill: '#FFFFFF', stroke: '#FFFFFF', strokeWidth: 0, role: 'background', locked: true },
    { id: 'headline', type: 'text', x: 280, y: 20, width: 100, height: 30, content: 'Một tiêu đề rất dài cần được sửa tự động', fontSize: 40, fontWeight: 800, color: '#FFFFFF', role: 'headline' },
  ];
  return validateDocument(document);
}

describe('design critique', () => {
  it('returns element-linked findings and canonical repair commands without mutating the document', () => {
    const core = new EditorCore(critiqueFixture());
    const before = core.getDocument();
    const result = core.execute({ type: 'design.critique', payload: {} });
    expect(result.ok).toBe(true);
    expect(core.revision).toBe(before.revision);
    expect(core.getDocument()).toEqual(before);

    const data = result.data as {
      critique: {
        passed: boolean;
        findings: Array<{ code: string; elementId?: string; severity: string; suggestions: EditorCommand[] }>;
        summary: { suggestionCount: number };
      };
    };
    expect(data.critique.passed).toBe(false);
    expect(data.critique.summary.suggestionCount).toBeGreaterThanOrEqual(3);
    expect(data.critique.findings.map((finding) => finding.code)).toEqual(expect.arrayContaining(['OUT_OF_BOUNDS', 'TEXT_OVERFLOW', 'LOW_CONTRAST']));
    for (const finding of data.critique.findings) {
      expect(finding.elementId).toBe('headline');
      expect(finding.severity).toBe('error');
      expect(finding.suggestions.length).toBeGreaterThan(0);
      expect(finding.suggestions[0].type).toBe('element.update');
      expect(finding.suggestions[0].payload?.id).toBe('headline');
    }
  });

  it('repairs deterministic structural findings through the suggested canonical commands', () => {
    const core = new EditorCore(critiqueFixture());
    const first = core.execute({ type: 'design.critique', payload: {} });
    const critique = (first.data as { critique: { findings: Array<{ suggestions: EditorCommand[] }> } }).critique;
    const commands = critique.findings.flatMap((finding) => finding.suggestions);
    const repair = core.transaction('Apply structural critique fixes', commands);
    expect(repair.ok).toBe(true);
    const second = core.execute({ type: 'design.critique', payload: {} });
    const secondCritique = (second.data as { critique: { passed: boolean; findings: Array<{ code: string; severity: string }> } }).critique;
    expect(secondCritique.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
    expect(secondCritique.passed).toBe(true);
    expect(core.undo()).toBe(true);
    expect(core.getDocument().elements.find((element) => element.id === 'headline')).toMatchObject({ x: 280, fontSize: 40, color: '#FFFFFF' });
  });
});
