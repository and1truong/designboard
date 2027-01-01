import { afterEach, describe, expect, it, vi } from 'vitest';
import { createId, createUniqueId, validateDocument } from '../../src/editor/models/document';

describe('document id generation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses full UUIDs and retries when a generated id is already taken', () => {
    const first = '11111111-1111-4111-8111-111111111111';
    const second = '22222222-2222-4222-8222-222222222222';
    let calls = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => (calls < 2 ? (calls += 1, first) : second) as `${string}-${string}-${string}-${string}-${string}`);

    expect(createUniqueId('shape', new Set([`shape_${first}`]))).toBe(`shape_${second}`);
    expect(createId('shape')).toBe(`shape_${second}`);
  });

  it('allocates a large unique batch and keeps legacy short ids readable', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => createId('shape')));
    expect(ids.size).toBe(1000);
    for (const id of ids) {
      expect(id).toMatch(/^shape_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }

    const legacy = validateDocument({
      id: 'design_legacy', version: 1, revision: 0, name: 'Legacy ids', width: 100, height: 100,
      background: '#FFFFFF', pages: [{ id: 'page_1', name: 'Page 1' }], activePageId: 'page_1', assets: [],
      elements: [{ id: 'shape_ab12cd34', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    expect(legacy.elements[0].id).toBe('shape_ab12cd34');
  });
});
