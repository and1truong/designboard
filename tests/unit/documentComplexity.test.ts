import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import {
  DOCUMENT_COMPLEXITY_LIMITS,
  createEmptyDocument,
  inspectDocumentComplexity,
  validateDocument,
  type DesignDocument,
} from '../../src/editor/models/document';

function rectangle(id: string) {
  return { id, type: 'rectangle' as const, x: 0, y: 0, width: 10, height: 10 };
}

function documentWith(mutate: (document: DesignDocument) => void): DesignDocument {
  const document = createEmptyDocument(400, 300, 'Complexity');
  mutate(document);
  return validateDocument(document);
}

function issueCodes(document: DesignDocument): string[] {
  return inspectDocumentComplexity(document).map((issue) => issue.code);
}

describe('document complexity limits', () => {
  it('accepts documents at element/page/asset count limits and rejects one over', () => {
    const atElements = documentWith((document) => {
      document.elements = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.elements }, (_, index) => rectangle(`shape_${index}`));
    });
    expect(issueCodes(atElements)).not.toContain('DOCUMENT_TOO_MANY_ELEMENTS');
    const overElements = documentWith((document) => {
      document.elements = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.elements + 1 }, (_, index) => rectangle(`shape_${index}`));
    });
    expect(issueCodes(overElements)).toContain('DOCUMENT_TOO_MANY_ELEMENTS');

    const atPages = documentWith((document) => {
      document.pages = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.pages }, (_, index) => ({ id: `page_${index + 1}`, name: `Page ${index + 1}` }));
    });
    expect(issueCodes(atPages)).not.toContain('DOCUMENT_TOO_MANY_PAGES');
    const overPages = documentWith((document) => {
      document.pages = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.pages + 1 }, (_, index) => ({ id: `page_${index + 1}`, name: `Page ${index + 1}` }));
    });
    expect(issueCodes(overPages)).toContain('DOCUMENT_TOO_MANY_PAGES');

    const makeAssets = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `asset_${index}`, name: 'pixel.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 }));
    const atAssets = documentWith((document) => { document.assets = makeAssets(DOCUMENT_COMPLEXITY_LIMITS.assets); });
    expect(issueCodes(atAssets)).not.toContain('DOCUMENT_TOO_MANY_ASSETS');
    const overAssets = documentWith((document) => { document.assets = makeAssets(DOCUMENT_COMPLEXITY_LIMITS.assets + 1); });
    expect(issueCodes(overAssets)).toContain('DOCUMENT_TOO_MANY_ASSETS');
  });

  it('accepts text/style/asset-byte limits at the boundary and rejects one over', () => {
    const atText = documentWith((document) => {
      document.elements = [{ id: 'text', type: 'text', content: 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.textLength), x: 0, y: 0, width: 100, height: 50 }];
    });
    expect(issueCodes(atText)).not.toContain('DOCUMENT_TEXT_TOO_LONG');
    const overText = documentWith((document) => {
      document.elements = [{ id: 'text', type: 'text', content: 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.textLength + 1), x: 0, y: 0, width: 100, height: 50 }];
    });
    expect(issueCodes(overText)).toContain('DOCUMENT_TEXT_TOO_LONG');

    const ranges = (count: number) => Array.from({ length: count }, (_, index) => ({ start: index, end: index + 1, style: { fontWeight: index % 2 === 0 ? 700 : 800 } }));
    const atRanges = documentWith((document) => {
      document.elements = [{ id: 'text', type: 'text', content: 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.styleRangesPerText), x: 0, y: 0, width: 100, height: 50, styleRanges: ranges(DOCUMENT_COMPLEXITY_LIMITS.styleRangesPerText) }];
    });
    expect(issueCodes(atRanges)).not.toContain('DOCUMENT_TOO_MANY_STYLE_RANGES');
    const overRanges = documentWith((document) => {
      document.elements = [{ id: 'text', type: 'text', content: 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.styleRangesPerText + 1), x: 0, y: 0, width: 100, height: 50, styleRanges: ranges(DOCUMENT_COMPLEXITY_LIMITS.styleRangesPerText + 1) }];
    });
    expect(issueCodes(overRanges)).toContain('DOCUMENT_TOO_MANY_STYLE_RANGES');

    const prefix = 'data:text/plain,';
    const atAsset = documentWith((document) => {
      document.assets = [{ id: 'asset', name: 'large.txt', mimeType: 'text/plain', dataUrl: prefix + 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.totalAssetBytes - new TextEncoder().encode(prefix).length) }];
    });
    expect(issueCodes(atAsset)).not.toContain('DOCUMENT_ASSETS_TOO_LARGE');
    const overAsset = documentWith((document) => {
      document.assets = [{ id: 'asset', name: 'large.txt', mimeType: 'text/plain', dataUrl: prefix + 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.totalAssetBytes - new TextEncoder().encode(prefix).length + 1) }];
    });
    expect(issueCodes(overAsset)).toContain('DOCUMENT_ASSETS_TOO_LARGE');
  });

  it('counts component master nodes and their text payloads toward shared complexity limits', () => {
    const atLimit = documentWith((document) => {
      document.components = Array.from({ length: 5 }, (_, componentIndex) => ({
        id: `component_${componentIndex}`,
        name: `Component ${componentIndex}`,
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        elements: Array.from({ length: 200 }, (__, nodeIndex) => rectangle(`node_${componentIndex}_${nodeIndex}`)),
      }));
    });
    expect(issueCodes(atLimit)).not.toContain('DOCUMENT_TOO_MANY_ELEMENTS');

    const overLimit = documentWith((document) => {
      document.components = Array.from({ length: 5 }, (_, componentIndex) => ({
        id: `component_${componentIndex}`,
        name: `Component ${componentIndex}`,
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        elements: Array.from({ length: 200 }, (__, nodeIndex) => rectangle(`node_${componentIndex}_${nodeIndex}`)),
      }));
      document.elements = [rectangle('one_too_many')];
    });
    expect(issueCodes(overLimit)).toContain('DOCUMENT_TOO_MANY_ELEMENTS');

    const componentText = documentWith((document) => {
      document.components = [{
        id: 'component_text',
        name: 'Text component',
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        elements: [{ id: 'component_text_node', type: 'text', content: 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.textLength + 1), x: 0, y: 0, width: 100, height: 50 }],
      }];
    });
    expect(issueCodes(componentText)).toContain('DOCUMENT_TEXT_TOO_LONG');
  });

  it('accepts a document exactly at serialized size and rejects one byte over', () => {
    const exact = createEmptyDocument(400, 300, '');
    const baseBytes = new TextEncoder().encode(JSON.stringify(exact)).length;
    exact.name = 'x'.repeat(DOCUMENT_COMPLEXITY_LIMITS.serializedDocumentBytes - baseBytes);
    const exactDocument = validateDocument(exact);
    expect(new TextEncoder().encode(JSON.stringify(exactDocument)).length).toBeLessThanOrEqual(DOCUMENT_COMPLEXITY_LIMITS.serializedDocumentBytes);
    expect(issueCodes(exactDocument)).not.toContain('DOCUMENT_SERIALIZED_TOO_LARGE');

    const over = structuredClone(exactDocument);
    over.name += 'x';
    expect(issueCodes(validateDocument(over))).toContain('DOCUMENT_SERIALIZED_TOO_LARGE');
  });

  it('rejects core mutations that cross a limit atomically and allows transaction-based repair of legacy documents', () => {
    const atLimit = documentWith((document) => {
      document.elements = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.elements }, (_, index) => rectangle(`shape_${index}`));
    });
    const core = new EditorCore(atLimit);
    const revision = core.revision;
    const rejected = core.execute({ type: 'element.create', payload: { id: 'one_too_many', type: 'rectangle' } });
    expect(rejected).toMatchObject({ ok: false, errorCode: 'DOCUMENT_TOO_MANY_ELEMENTS' });
    expect(core.revision).toBe(revision);
    expect(core.getDocument().elements).toHaveLength(DOCUMENT_COMPLEXITY_LIMITS.elements);

    const legacyOverLimit = documentWith((document) => {
      document.elements = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.elements + 1 }, (_, index) => rectangle(`legacy_${index}`));
    });
    const repairCore = new EditorCore(legacyOverLimit);
    const repaired = repairCore.transaction('Remove excess legacy elements', [
      { type: 'element.delete', payload: { id: `legacy_${DOCUMENT_COMPLEXITY_LIMITS.elements}` } },
    ]);
    expect(repaired.ok).toBe(true);
    expect(repairCore.getDocument().elements).toHaveLength(DOCUMENT_COMPLEXITY_LIMITS.elements);
  });
});
