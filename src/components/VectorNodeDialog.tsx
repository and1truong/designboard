import { useState } from 'react';
import type { VectorElement } from '../editor/models/document';
import { useEditorStore } from '../stores/editorStore';

function NumberField({ label, value, onCommit, step = 1, min }: { label: string; value: number; onCommit: (value: number) => void; step?: number; min?: number }) {
  const display = String(Math.round(value * 100) / 100);
  const commit = (draft: string) => {
    const next = Number(draft);
    if (Number.isFinite(next) && next !== value) onCommit(min === undefined ? next : Math.max(min, next));
  };
  return (
    <label className="field compact">
      <span>{label}</span>
      <input
        key={display}
        type="number"
        step={step}
        defaultValue={display}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </label>
  );
}

export function VectorNodeDialog({ element, onClose }: { element: VectorElement; onClose: () => void }) {
  const execute = useEditorStore((state) => state.execute);
  const [selectedNode, setSelectedNode] = useState(0);
  const nodeIndex = Math.min(selectedNode, element.points.length - 1);
  const node = element.points[nodeIndex];
  const run = (type: string, payload: Record<string, unknown>) => {
    const result = execute({ type, payload });
    if (!result.ok) window.alert(result.error ?? 'Vector operation failed');
    return result;
  };
  const patchHandle = (side: 'in' | 'out', patch: { x?: number; y?: number } | null) => {
    run('vector.setNodeHandles', { id: element.id, index: nodeIndex, [side]: patch });
  };
  const handleFields = (side: 'in' | 'out') => {
    const x = node[`${side}X` as 'inX' | 'outX'];
    const y = node[`${side}Y` as 'inY' | 'outY'];
    const enabled = x !== undefined || y !== undefined;
    const label = side === 'in' ? 'In handle' : 'Out handle';
    return (
      <section className="vector-handle-panel">
        <label className="check-field">
          <input
            aria-label={`${label} enabled`}
            type="checkbox"
            checked={enabled}
            onChange={(event) => patchHandle(side, event.target.checked ? { x: x ?? 0.15, y: y ?? 0 } : null)}
          />
          <span>{label}</span>
        </label>
        {enabled && (
          <div className="field-grid">
            <NumberField label={`${label} X`} value={x ?? 0} step={0.05} onCommit={(nextX) => patchHandle(side, { x: nextX, y: y ?? 0 })} />
            <NumberField label={`${label} Y`} value={y ?? 0} step={0.05} onCommit={(nextY) => patchHandle(side, { x: x ?? 0, y: nextY })} />
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="format-dialog vector-node-dialog" role="dialog" aria-modal="true" aria-label="Edit vector nodes">
        <div className="format-dialog-header">
          <div>
            <h2>Edit vector nodes</h2>
            <p>Add, move, delete and adjust Bézier handles. Every operation is independently undoable.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close vector node editor">×</button>
        </div>
        <label className="field compact checkbox-field">
          <span>Closed path</span>
          <input
            aria-label="Closed path"
            type="checkbox"
            checked={element.closed}
            onChange={(event) => run('vector.setClosed', { id: element.id, closed: event.target.checked })}
          />
        </label>
        <div className="quick-row">
          <label className="field compact">
            <span>Node</span>
            <select aria-label="Vector node" value={nodeIndex} onChange={(event) => setSelectedNode(Number(event.target.value))}>
              {element.points.map((_, index) => <option key={index} value={index}>Node {index + 1}</option>)}
            </select>
          </label>
          <button className="mini-button" onClick={() => {
            const result = run('vector.addNode', { id: element.id, index: nodeIndex + 1, x: Math.min(1, node.x + 0.18), y: Math.min(1, node.y + 0.18) });
            if (result.ok) setSelectedNode(nodeIndex + 1);
          }}>Add node</button>
          <button className="mini-button danger" disabled={element.points.length <= (element.closed ? 3 : 2)} onClick={() => {
            const result = run('vector.deleteNode', { id: element.id, index: nodeIndex });
            if (result.ok) setSelectedNode(Math.max(0, nodeIndex - 1));
          }}>Delete node</button>
        </div>
        <div className="field-grid">
          <NumberField label="Node X" value={node.x} min={0} step={0.05} onCommit={(x) => run('vector.moveNode', { id: element.id, index: nodeIndex, x: Math.min(1, x), y: node.y })} />
          <NumberField label="Node Y" value={node.y} min={0} step={0.05} onCommit={(y) => run('vector.moveNode', { id: element.id, index: nodeIndex, x: node.x, y: Math.min(1, y) })} />
        </div>
        {handleFields('in')}
        {handleFields('out')}
        <p className="helper-text">Node coordinates are normalized 0–1 frame coordinates; Bézier handles are normalized frame-relative offsets. Resizing the vector scales the geometry.</p>
      </div>
    </div>
  );
}
