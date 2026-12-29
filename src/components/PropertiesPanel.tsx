import { useEffect, useState } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, BringToFront, SendToBack } from 'lucide-react';
import type { DesignElement, ImageElement, ShapeElement, TextElement } from '../editor/models/document';
import { useEditorStore } from '../stores/editorStore';

function NumberField({ label, value, onCommit, step = 1, min }: { label: string; value: number; onCommit: (value: number) => void; step?: number; min?: number }) {
  const [draft, setDraft] = useState(String(Math.round(value * 100) / 100));
  useEffect(() => setDraft(String(Math.round(value * 100) / 100)), [value]);
  const commit = () => {
    const next = Number(draft);
    if (Number.isFinite(next) && next !== value) onCommit(min === undefined ? next : Math.max(min, next));
  };
  return (
    <label className="field compact">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </label>
  );
}

function TextField({ label, value, onCommit, placeholder }: { label: string; value: string; onCommit: (value: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => draft !== value && onCommit(draft)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </label>
  );
}

function ColorField({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  return (
    <label className="field color-field">
      <span>{label}</span>
      <input type="color" value={value} onChange={(event) => onCommit(event.target.value)} />
      <code>{value}</code>
    </label>
  );
}

function TextProperties({ element, update }: { element: TextElement; update: (patch: Record<string, unknown>) => void }) {
  return (
    <>
      <label className="field">
        <span>Content</span>
        <textarea value={element.content} rows={3} onChange={(event) => update({ content: event.target.value })} />
      </label>
      <div className="field-grid">
        <NumberField label="Font" value={element.fontSize} min={4} onCommit={(fontSize) => update({ fontSize })} />
        <NumberField label="Weight" value={element.fontWeight} min={100} step={100} onCommit={(fontWeight) => update({ fontWeight })} />
      </div>
      <div className="field-grid">
        <label className="field compact">
          <span>Align</span>
          <select value={element.align} onChange={(event) => update({ align: event.target.value })}>
            <option value="left">Left</option>
            <option value="center">Center</option>
            <option value="right">Right</option>
          </select>
        </label>
        <label className="field compact">
          <span>Family</span>
          <select value={element.fontFamily} onChange={(event) => update({ fontFamily: event.target.value })}>
            <option value="Inter">Inter</option>
            <option value="Arial">Arial</option>
            <option value="Georgia">Georgia</option>
            <option value="Courier New">Courier New</option>
          </select>
        </label>
      </div>
      <ColorField label="Text color" value={element.color} onCommit={(color) => update({ color })} />
    </>
  );
}

function ShapeProperties({ element, update }: { element: ShapeElement; update: (patch: Record<string, unknown>) => void }) {
  return (
    <>
      <ColorField label="Fill" value={element.fill} onCommit={(fill) => update({ fill })} />
      <ColorField label="Stroke" value={element.stroke} onCommit={(stroke) => update({ stroke })} />
      <div className="field-grid">
        <NumberField label="Stroke" value={element.strokeWidth} min={0} onCommit={(strokeWidth) => update({ strokeWidth })} />
        {element.type === 'rectangle' && <NumberField label="Radius" value={element.radius} min={0} onCommit={(radius) => update({ radius })} />}
      </div>
    </>
  );
}

function ImageProperties({ element }: { element: ImageElement }) {
  const assets = useEditorStore((state) => state.document.assets);
  const asset = assets.find((item) => item.id === element.assetId);
  return (
    <div className="asset-card">
      <span>Asset</span>
      <strong>{asset?.name ?? 'Missing asset'}</strong>
      {asset?.width && asset.height && <small>{asset.width} × {asset.height}px source</small>}
    </div>
  );
}

function SemanticProperties({ element, update }: { element: DesignElement; update: (patch: Record<string, unknown>) => void }) {
  return (
    <details className="semantic-panel" open={Boolean(element.role || element.description || element.tags.length)}>
      <summary>Semantic metadata</summary>
      <TextField label="Name" value={element.name ?? ''} placeholder="Meaningful object name" onCommit={(name) => update({ name })} />
      <label className="field">
        <span>Role</span>
        <select value={element.role ?? 'unknown'} onChange={(event) => update({ role: event.target.value })}>
          <option value="unknown">Unknown</option>
          <option value="headline">Headline</option>
          <option value="subheadline">Subheadline</option>
          <option value="body">Body</option>
          <option value="cta">CTA</option>
          <option value="logo">Logo</option>
          <option value="image">Image</option>
          <option value="background">Background</option>
          <option value="decoration">Decoration</option>
        </select>
      </label>
      <TextField label="Description" value={element.description ?? ''} placeholder="What this object means" onCommit={(description) => update({ description })} />
      <TextField label="Tags" value={element.tags.join(', ')} placeholder="promotion, hero" onCommit={(tags) => update({ tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean) })} />
    </details>
  );
}

function DocumentProperties() {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const [agentOutput, setAgentOutput] = useState('');
  const showInspection = () => {
    setAgentOutput(JSON.stringify(useEditorStore.getState().inspect(), null, 2));
  };
  const showValidation = () => {
    setAgentOutput(JSON.stringify(useEditorStore.getState().validateDesign(), null, 2));
  };
  return (
    <div className="properties-content">
      <h2>Document</h2>
      <div className="field-grid">
        <NumberField label="Width" value={document.width} min={100} onCommit={(width) => execute({ type: 'document.resize', payload: { width, height: document.height } })} />
        <NumberField label="Height" value={document.height} min={100} onCommit={(height) => execute({ type: 'document.resize', payload: { width: document.width, height } })} />
      </div>
      <ColorField label="Background" value={document.background} onCommit={(color) => execute({ type: 'document.background', payload: { color } })} />
      <div className="hint-card">
        <strong>Agent-first editor</strong>
        <p>Console API: <code>window.wrivenStudio.inspect()</code>, <code>execute()</code>, <code>transaction()</code>, <code>validate()</code>.</p>
        <div className="quick-row agent-actions">
          <button className="mini-button" onClick={showInspection}>Inspect</button>
          <button className="mini-button" onClick={showValidation}>Validate</button>
        </div>
        {agentOutput && <pre className="agent-output">{agentOutput}</pre>}
      </div>
    </div>
  );
}

export function PropertiesPanel() {
  const document = useEditorStore((state) => state.document);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const updateElement = useEditorStore((state) => state.updateElement);
  const centerSelected = useEditorStore((state) => state.centerSelected);
  const reorderSelected = useEditorStore((state) => state.reorderSelected);
  const selected = document.elements.find((element) => element.id === selectedIds[0]);

  if (!selected) {
    return (
      <aside className="properties-panel">
        <DocumentProperties />
      </aside>
    );
  }

  const update = (patch: Record<string, unknown>) => updateElement(selected.id, patch);

  return (
    <aside className="properties-panel">
      <div className="properties-content">
        <div className="properties-title">
          <h2>Properties</h2>
          <span>{selectedIds.length > 1 ? `${selectedIds.length} selected` : selected.type}</span>
        </div>

        <div className="quick-row">
          <button className="mini-button" onClick={() => centerSelected('horizontal')} title="Center horizontally"><AlignCenterHorizontal size={14} /> H</button>
          <button className="mini-button" onClick={() => centerSelected('vertical')} title="Center vertically"><AlignCenterVertical size={14} /> V</button>
          <button className="mini-button" onClick={() => reorderSelected('forward')} title="Bring forward"><BringToFront size={14} /></button>
          <button className="mini-button" onClick={() => reorderSelected('backward')} title="Send backward"><SendToBack size={14} /></button>
        </div>

        <section>
          <h3>Position</h3>
          <div className="field-grid">
            <NumberField label="X" value={selected.x} onCommit={(x) => update({ x })} />
            <NumberField label="Y" value={selected.y} onCommit={(y) => update({ y })} />
          </div>
        </section>

        <section>
          <h3>Size</h3>
          <div className="field-grid">
            <NumberField label="W" value={selected.width} min={1} onCommit={(width) => update({ width })} />
            <NumberField label="H" value={selected.height} min={1} onCommit={(height) => update({ height })} />
          </div>
        </section>

        <section>
          <h3>Transform</h3>
          <div className="field-grid">
            <NumberField label="Rotate" value={selected.rotation} onCommit={(rotation) => update({ rotation })} />
            <label className="field compact opacity-field">
              <span>Opacity</span>
              <input type="range" min="0" max="100" value={Math.round(selected.opacity * 100)} onChange={(event) => update({ opacity: Number(event.target.value) / 100 })} />
              <code>{Math.round(selected.opacity * 100)}%</code>
            </label>
          </div>
        </section>

        <section>
          <h3>Style</h3>
          {selected.type === 'text' && <TextProperties element={selected} update={update} />}
          {selected.type !== 'text' && selected.type !== 'image' && <ShapeProperties element={selected} update={update} />}
          {selected.type === 'image' && <ImageProperties element={selected} />}
        </section>

        <SemanticProperties element={selected} update={update} />
      </div>
    </aside>
  );
}
