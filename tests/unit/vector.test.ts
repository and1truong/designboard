import { describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument } from '../../src/editor/models/document';
import { vectorScenePathData, vectorUnitPathData } from '../../src/editor/models/vector';

function createVectorCore() {
  const core = new EditorCore(createEmptyDocument(500, 400, 'Vector test'));
  expect(core.execute({
    type: 'element.create',
    payload: {
      id: 'vector_1', type: 'vector', x: 40, y: 50, width: 200, height: 120,
      points: [
        { x: 0.2, y: 0.1, outX: 0.15, outY: 0 },
        { x: 0.8, y: 0.4, inX: 0.1, inY: -0.2 },
        { x: 0.4, y: 0.9 },
      ],
      closed: true,
      fill: '#FF00AA', stroke: '#111111', strokeWidth: 3,
    },
  }).ok).toBe(true);
  return core;
}

describe('semantic vector paths', () => {
  it('creates normalized Bézier vector elements and serializes them losslessly', () => {
    const core = createVectorCore();
    const vector = core.getDocument().elements.find((element) => element.id === 'vector_1');
    expect(vector).toMatchObject({ type: 'vector', closed: true, fill: '#FF00AA', strokeWidth: 3 });
    expect(vector && 'points' in vector ? vector.points : []).toHaveLength(3);
    const reopened = parseDocument(serializeDocument(core.getDocument()));
    expect(reopened.elements.find((element) => element.id === 'vector_1')).toEqual(vector);
  });

  it('builds matching unit and scene path data with cubic handles', () => {
    const core = createVectorCore();
    const vector = core.getDocument().elements.find((element) => element.id === 'vector_1');
    if (!vector || vector.type !== 'vector') throw new Error('missing vector');
    expect(vectorUnitPathData(vector)).toBe('M 0.2 0.1 C 0.35 0.1 0.9 0.2 0.8 0.4 L 0.4 0.9 Z');
    expect(vectorScenePathData(vector)).toBe('M 80 62 C 110 62 220 74 200 98 L 120 158 Z');
  });

  it('supports add, move, handle, close/open and delete operations with one undo per operation', () => {
    const core = createVectorCore();
    const vectorPoints = () => {
      const vector = core.getDocument().elements.find((element) => element.id === 'vector_1');
      if (!vector || vector.type !== 'vector') throw new Error('missing vector');
      return vector;
    };

    expect(core.execute({ type: 'vector.addNode', payload: { id: 'vector_1', index: 2, x: 0.5, y: 0.7, outX: 0.1, outY: -0.1 } }).ok).toBe(true);
    expect(vectorPoints().points).toHaveLength(4);
    expect(core.undo()).toBe(true);
    expect(vectorPoints().points).toHaveLength(3);
    expect(core.redo()).toBe(true);
    expect(vectorPoints().points[2]).toMatchObject({ x: 0.5, y: 0.7, outX: 0.1, outY: -0.1 });

    expect(core.execute({ type: 'vector.moveNode', payload: { id: 'vector_1', index: 0, x: 0.1, y: 0.2 } }).ok).toBe(true);
    expect(vectorPoints().points[0]).toMatchObject({ x: 0.1, y: 0.2, outX: 0.15 });
    expect(core.undo()).toBe(true);
    expect(vectorPoints().points[0]).toMatchObject({ x: 0.2, y: 0.1 });

    expect(core.execute({ type: 'vector.setNodeHandles', payload: { id: 'vector_1', index: 2, in: { x: -0.2, y: 0.1 }, out: null } }).ok).toBe(true);
    expect(vectorPoints().points[2]).toMatchObject({ inX: -0.2, inY: 0.1 });
    expect(vectorPoints().points[2].outX).toBeUndefined();
    expect(core.undo()).toBe(true);
    expect(vectorPoints().points[2].inX).toBeUndefined();

    expect(core.execute({ type: 'vector.setClosed', payload: { id: 'vector_1', closed: false } }).ok).toBe(true);
    expect(vectorPoints().closed).toBe(false);
    expect(core.undo()).toBe(true);
    expect(vectorPoints().closed).toBe(true);

    expect(core.execute({ type: 'vector.deleteNode', payload: { id: 'vector_1', index: 2 } }).ok).toBe(true);
    expect(vectorPoints().points).toHaveLength(3);
    expect(core.undo()).toBe(true);
    expect(vectorPoints().points).toHaveLength(4);
  });

  it('rejects invalid vector operations atomically', () => {
    const core = createVectorCore();
    expect(core.execute({ type: 'vector.moveNode', payload: { id: 'vector_1', index: 99, x: 0.5, y: 0.5 } })).toMatchObject({ ok: false });
    expect(core.execute({ type: 'vector.addNode', payload: { id: 'vector_1', x: 0.5, y: 0.5 } }).ok).toBe(true);
    expect(core.execute({ type: 'vector.deleteNode', payload: { id: 'vector_1', index: 0 } })).toMatchObject({ ok: true });
    const afterDelete = core.getDocument();
    expect(core.execute({ type: 'vector.deleteNode', payload: { id: 'vector_1', index: 0 } })).toMatchObject({ ok: false });
    expect(core.getDocument()).toEqual(afterDelete);
    expect(core.execute({ type: 'vector.addNode', payload: { id: 'missing', x: 0.5, y: 0.5 } })).toMatchObject({ ok: false });
  });

  it('round-trips exported vector SVG geometry as editable Bézier nodes', () => {
    const core = createVectorCore();
    const exported = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    expect(exported.ok).toBe(true);
    expect(exported.data?.svg).toContain('<path');
    expect(exported.data?.svg).toContain('data-wriven-vector="true"');
    const target = new EditorCore(createEmptyDocument(500, 400, 'Vector import'));
    const imported = target.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: exported.data?.svg ?? '' } });
    expect(imported).toMatchObject({ ok: true });
    expect(imported.data?.warnings).toEqual([]);
    const copy = target.getDocument().elements.find((element) => element.id === 'svg_vector_1');
    expect(copy).toMatchObject({ type: 'vector', x: 40, y: 50, width: 200, height: 120, closed: true, fill: '#FF00AA' });
    expect(copy && 'points' in copy ? copy.points : []).toEqual([
      { x: 0.2, y: 0.1, outX: 0.15, outY: 0 },
      { x: 0.8, y: 0.4, inX: 0.1, inY: -0.2 },
      { x: 0.4, y: 0.9 },
    ]);
    expect(target.execute({ type: 'vector.moveNode', payload: { id: 'svg_vector_1', index: 1, x: 0.7, y: 0.5 } }).ok).toBe(true);
  });

  it('imports generic M/L/C/Z path geometry and skips unsupported path commands with a warning', () => {
    const core = new EditorCore(createEmptyDocument(300, 200, 'Generic paths'));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path id="curve" d="M 10 20 C 40 20 80 60 100 60 L 30 90 Z" fill="#00FF00" stroke="#000000" stroke-width="2"/><path id="quadratic" d="M0 0 Q 20 20 40 0"/></svg>`;
    const result = core.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg } });
    expect(result.ok).toBe(true);
    expect(result.data?.elementIds).toEqual(['svg_curve', 'svg_quadratic']); // quadratic Q elevated to cubic since #32
    expect(result.data?.warnings.join('\n')).not.toContain('SVG path command Q is outside');
    const curve = core.getDocument().elements.find((element) => element.id === 'svg_curve');
    expect(curve).toMatchObject({ type: 'vector', x: 10, y: 20, width: 90, height: 70, closed: true, fill: '#00FF00', strokeWidth: 2 });
    if (!curve || curve.type !== 'vector') throw new Error('missing curve');
    expect(curve.points).toHaveLength(3);
    expect(curve.points[0]).toMatchObject({ x: 0, y: 0 });
    expect(curve.points[1].inX).toBeCloseTo((80 - 100) / 90, 5);
    expect(curve.points[1].inY).toBeCloseTo((60 - 60) / 70, 5);
  });

  it('preserves the incoming control of an explicit SVG closing cubic endpoint', () => {
    const core = new EditorCore(createEmptyDocument(200, 200, 'Closed cubic'));
    const result = core.execute({ type: 'svg.import', payload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><path id="closed" d="M 10 10 C 40 10 90 40 90 90 C 90 130 10 130 10 10 Z" fill="#000000"/></svg>' } });
    expect(result).toMatchObject({ ok: true });
    const curve = core.getDocument().elements.find((element) => element.id === 'svg_closed');
    if (!curve || curve.type !== 'vector') throw new Error('missing closed curve');
    expect(curve.points).toHaveLength(2);
    expect(curve.points[0].inX).toBeCloseTo(0, 5);
    expect(curve.points[0].inY).toBeCloseTo((130 - 10) / 80, 5);
  });
});
