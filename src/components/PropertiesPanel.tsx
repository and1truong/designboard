import { useEffect, useState } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, BringToFront, FlipHorizontal2, FlipVertical2, SendToBack } from 'lucide-react';
import { animatedElements } from '../editor/animation';
import { parseDataRows } from '../editor/dataBinding';
import { getActivePageId, getPage, getPageFrame, type DesignElement, type ImageElement, type ShapeElement, type TextElement } from '../editor/models/document';
import type { ShapeGradient } from '../editor/models/paint';
import { cloudService, type CloudWorkspaceDetails, type CloudWorkspaceMember } from '../editor/services/CloudService';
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

function TextField({ label, value, onCommit, placeholder }: { label: string; value: string; onCommit: (value: string) => void; placeholder?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        key={value}
        defaultValue={value}
        placeholder={placeholder}
        onBlur={(event) => event.target.value !== value && onCommit(event.target.value)}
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
        <textarea
          key={element.content}
          defaultValue={element.content}
          rows={3}
          onBlur={(event) => event.target.value !== element.content && update({ content: event.target.value })}
        />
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
      <div className="field-grid">
        <label className="field compact">
          <span>Style</span>
          <select value={element.fontStyle} onChange={(event) => update({ fontStyle: event.target.value })}>
            <option value="normal">Normal</option>
            <option value="italic">Italic</option>
          </select>
        </label>
        <label className="field compact checkbox-field">
          <span>Underline</span>
          <input type="checkbox" checked={element.underline} onChange={(event) => update({ underline: event.target.checked })} />
        </label>
      </div>
      <div className="field-grid">
        <NumberField label="Line" value={element.lineHeight} min={0.5} step={0.05} onCommit={(lineHeight) => update({ lineHeight })} />
        <NumberField label="Spacing" value={element.letterSpacing} step={0.5} onCommit={(letterSpacing) => update({ letterSpacing })} />
      </div>
      <ColorField label="Text color" value={element.color} onCommit={(color) => update({ color })} />
      <p className="helper-text">Rich text: double-click text, select words, then Ctrl/Cmd+B bold, Ctrl/Cmd+I italic, Ctrl/Cmd+U underline.</p>
    </>
  );
}

function defaultGradient(element: ShapeElement): ShapeGradient {
  return {
    type: 'linear',
    angle: 0,
    stops: [
      { offset: 0, color: element.fill, opacity: 1 },
      { offset: 1, color: '#EC4899', opacity: 1 },
    ],
  };
}

function GradientProperties({ element, update }: { element: ShapeElement; update: (patch: Record<string, unknown>) => void }) {
  const gradient = element.gradient;
  const updateGradient = (next: ShapeGradient | undefined) => update({ gradient: next });
  const patchGradient = (patch: Partial<ShapeGradient>) => {
    if (!gradient) return;
    updateGradient({ ...gradient, ...patch } as ShapeGradient);
  };
  const patchStop = (index: number, patch: Record<string, unknown>) => {
    if (!gradient) return;
    updateGradient({
      ...gradient,
      stops: gradient.stops.map((stop, stopIndex) => stopIndex === index ? { ...stop, ...patch } : stop),
    } as ShapeGradient);
  };

  return (
    <section className="gradient-panel">
      <label className="check-field">
        <input
          type="checkbox"
          checked={Boolean(gradient)}
          onChange={(event) => updateGradient(event.target.checked ? (gradient ?? defaultGradient(element)) : undefined)}
        />
        <span>Gradient fill</span>
      </label>
      {gradient && (
        <>
          <div className="field-grid">
            <label className="field compact">
              <span>Gradient type</span>
              <select
                value={gradient.type}
                onChange={(event) => {
                  const type = event.target.value;
                  if (type === gradient.type) return;
                  updateGradient(type === 'linear'
                    ? { type: 'linear', angle: 0, stops: gradient.stops }
                    : { type: 'radial', centerX: 0.5, centerY: 0.5, radius: 0.5, stops: gradient.stops });
                }}
              >
                <option value="linear">Linear</option>
                <option value="radial">Radial</option>
              </select>
            </label>
            {gradient.type === 'linear' && (
              <NumberField label="Gradient angle" value={gradient.angle} step={5} onCommit={(angle) => patchGradient({ angle })} />
            )}
          </div>
          {gradient.type === 'radial' && (
            <>
              <div className="field-grid">
                <NumberField label="Center X" value={gradient.centerX} min={0} step={0.05} onCommit={(centerX) => patchGradient({ centerX: Math.min(1, centerX) })} />
                <NumberField label="Center Y" value={gradient.centerY} min={0} step={0.05} onCommit={(centerY) => patchGradient({ centerY: Math.min(1, centerY) })} />
              </div>
              <NumberField label="Gradient radius" value={gradient.radius} min={0.05} step={0.05} onCommit={(radius) => patchGradient({ radius: Math.min(2, radius) })} />
            </>
          )}
          <div className="gradient-stops">
            {gradient.stops.map((stop, index) => (
              <div className="gradient-stop-row" key={`${index}-${stop.offset}-${stop.color}`}>
                <input
                  aria-label={`Gradient stop ${index + 1} color`}
                  type="color"
                  value={stop.color.slice(0, 7)}
                  onChange={(event) => patchStop(index, { color: event.target.value.toUpperCase() })}
                />
                <NumberField label="Offset" value={stop.offset} min={0} step={0.05} onCommit={(offset) => patchStop(index, { offset: Math.min(1, offset) })} />
                <NumberField label="Opacity" value={stop.opacity} min={0} step={0.05} onCommit={(opacity) => patchStop(index, { opacity: Math.min(1, opacity) })} />
                <button
                  className="mini-button danger"
                  aria-label={`Remove gradient stop ${index + 1}`}
                  disabled={gradient.stops.length <= 2}
                  onClick={() => updateGradient({ ...gradient, stops: gradient.stops.filter((_, stopIndex) => stopIndex !== index) } as ShapeGradient)}
                >×</button>
              </div>
            ))}
          </div>
          <button
            className="mini-button"
            disabled={gradient.stops.length >= 16}
            onClick={() => {
              const last = gradient.stops[gradient.stops.length - 1];
              updateGradient({
                ...gradient,
                stops: [...gradient.stops, { offset: Math.min(1, last.offset + 0.25), color: element.fill, opacity: 1 }],
              } as ShapeGradient);
            }}
          >Add stop</button>
        </>
      )}
    </section>
  );
}

function ShapeProperties({ element, update }: { element: ShapeElement; update: (patch: Record<string, unknown>) => void }) {
  return (
    <>
      <ColorField label="Fill" value={element.fill} onCommit={(fill) => update({ fill })} />
      <GradientProperties element={element} update={update} />
      <ColorField label="Stroke" value={element.stroke} onCommit={(stroke) => update({ stroke })} />
      <div className="field-grid">
        <NumberField label="Stroke" value={element.strokeWidth} min={0} onCommit={(strokeWidth) => update({ strokeWidth })} />
        {element.type === 'rectangle' && <NumberField label="Radius" value={element.radius} min={0} onCommit={(radius) => update({ radius })} />}
      </div>
      <label className="field compact opacity-field">
        <span>Stroke opacity</span>
        <input type="range" min="0" max="100" value={Math.round(element.strokeOpacity * 100)} onChange={(event) => update({ strokeOpacity: Number(event.target.value) / 100 })} />
        <code>{Math.round(element.strokeOpacity * 100)}%</code>
      </label>
    </>
  );
}

function ImageProperties({ element, update }: { element: ImageElement; update: (patch: Record<string, unknown>) => void }) {
  const assets = useEditorStore((state) => state.document.assets);
  const asset = assets.find((item) => item.id === element.assetId);
  const sourceWidth = asset?.width ?? element.width;
  const sourceHeight = asset?.height ?? element.height;
  const cropWidth = element.cropWidth ?? sourceWidth;
  const cropHeight = element.cropHeight ?? sourceHeight;
  const cropX = element.cropX ?? 0;
  const cropY = element.cropY ?? 0;
  return (
    <>
      <div className="asset-card">
        <span>Asset</span>
        <strong>{asset?.name ?? 'Missing asset'}</strong>
        {asset?.width && asset.height && <small>{asset.width} × {asset.height}px source</small>}
      </div>
      <div className="field-grid">
        <NumberField label="Crop X" value={cropX} min={0} onCommit={(value) => {
          const nextX = Math.min(value, Math.max(0, sourceWidth - 1));
          update({ cropX: nextX, cropWidth: Math.min(cropWidth, sourceWidth - nextX) });
        }} />
        <NumberField label="Crop Y" value={cropY} min={0} onCommit={(value) => {
          const nextY = Math.min(value, Math.max(0, sourceHeight - 1));
          update({ cropY: nextY, cropHeight: Math.min(cropHeight, sourceHeight - nextY) });
        }} />
      </div>
      <div className="field-grid">
        <NumberField label="Crop W" value={cropWidth} min={1} onCommit={(value) => update({ cropWidth: Math.min(value, Math.max(1, sourceWidth - cropX)) })} />
        <NumberField label="Crop H" value={cropHeight} min={1} onCommit={(value) => update({ cropHeight: Math.min(value, Math.max(1, sourceHeight - cropY)) })} />
      </div>
      <div className="field-grid">
        <NumberField label="Pan X" value={element.panX ?? 0} step={5} onCommit={(panX) => update({ panX })} />
        <NumberField label="Pan Y" value={element.panY ?? 0} step={5} onCommit={(panY) => update({ panY })} />
      </div>
      <p className="helper-text">Pan shifts the image inside its frame in frame pixels; saved crop values stay unchanged.</p>
      <div className="field-grid">
        <label className="field compact">
          <span>Mask</span>
          <select
            value={element.mask?.type ?? 'none'}
            onChange={(event) => {
              const type = event.target.value;
              update({ mask: type === 'none' ? undefined : type === 'ellipse' ? { type: 'ellipse' } : { type: 'rectangle', radius: element.mask?.type === 'rectangle' ? element.mask.radius : 0 } });
            }}
          >
            <option value="none">None</option>
            <option value="rectangle">Rectangle</option>
            <option value="ellipse">Ellipse</option>
          </select>
        </label>
        {element.mask?.type === 'rectangle' && (
          <NumberField label="Mask radius" value={element.mask.radius} min={0} onCommit={(radius) => update({ mask: { type: 'rectangle', radius } })} />
        )}
      </div>
      <div className="field-grid">
        <label className="field compact opacity-field">
          <span>Brightness</span>
          <input
            type="range"
            min="-100"
            max="100"
            value={Math.round((element.adjustments?.brightness ?? 0) * 100)}
            onChange={(event) => update({ adjustments: { brightness: Number(event.target.value) / 100, contrast: element.adjustments?.contrast ?? 0 } })}
          />
          <code>{Math.round((element.adjustments?.brightness ?? 0) * 100)}%</code>
        </label>
        <label className="field compact opacity-field">
          <span>Contrast</span>
          <input
            type="range"
            min="-100"
            max="100"
            value={Math.round((element.adjustments?.contrast ?? 0) * 100)}
            onChange={(event) => update({ adjustments: { brightness: element.adjustments?.brightness ?? 0, contrast: Number(event.target.value) / 100 } })}
          />
          <code>{Math.round((element.adjustments?.contrast ?? 0) * 100)}%</code>
        </label>
      </div>
      <div className="quick-row">
        <button className="mini-button" onClick={() => update({ panX: 0, panY: 0 })}>Reset pan</button>
        <button className="mini-button" onClick={() => update({ adjustments: undefined })}>Reset adjustments</button>
      </div>
    </>
  );
}

function ShadowProperties({ element, update }: { element: DesignElement; update: (patch: Record<string, unknown>) => void }) {
  const shadow = element.shadow;
  const current = shadow ?? { color: '#000000', opacity: 1, blur: 12, offsetX: 0, offsetY: 6 };
  const updateShadow = (patch: Record<string, unknown>) => update({ shadow: { ...current, ...patch } });
  return (
    <section>
      <h3>Effects</h3>
      <label className="check-field">
        <input
          type="checkbox"
          checked={Boolean(shadow)}
          onChange={(event) => update({ shadow: event.target.checked ? current : undefined })}
        />
        <span>Shadow</span>
      </label>
      {shadow && (
        <>
          <ColorField label="Shadow" value={current.color} onCommit={(color) => updateShadow({ color })} />
          <label className="field compact opacity-field">
            <span>Shadow opacity</span>
            <input type="range" min="0" max="100" value={Math.round(current.opacity * 100)} onChange={(event) => updateShadow({ opacity: Number(event.target.value) / 100 })} />
            <code>{Math.round(current.opacity * 100)}%</code>
          </label>
          <div className="field-grid">
            <NumberField label="Blur" value={current.blur} min={0} onCommit={(blur) => updateShadow({ blur })} />
            <NumberField label="Offset X" value={current.offsetX} onCommit={(offsetX) => updateShadow({ offsetX })} />
          </div>
          <div className="field-grid">
            <NumberField label="Offset Y" value={current.offsetY} onCommit={(offsetY) => updateShadow({ offsetY })} />
          </div>
        </>
      )}
    </section>
  );
}

function AnimationProperties({ element, update }: { element: DesignElement; update: (patch: Record<string, unknown>) => void }) {
  const playAnimation = useEditorStore((state) => state.playAnimation);
  const stopAnimation = useEditorStore((state) => state.stopAnimation);
  const animation = element.animation;
  const current = animation ?? { preset: 'fade' as const, durationMs: 700, delayMs: 0, easing: 'ease-out' as const, loop: false };
  const updateAnimation = (patch: Record<string, unknown>) => update({ animation: { ...current, ...patch } });
  const [status, setStatus] = useState('');

  return (
    <section className="animation-panel">
      <h3>Animation</h3>
      <label className="check-field">
        <input
          type="checkbox"
          checked={Boolean(animation)}
          onChange={(event) => update({ animation: event.target.checked ? current : undefined })}
        />
        <span>Enable animation</span>
      </label>
      {animation && (
        <>
          <label className="field compact">
            <span>Preset</span>
            <select value={animation.preset} onChange={(event) => updateAnimation({ preset: event.target.value })}>
              <option value="fade">Fade in</option>
              <option value="slide-up">Slide up</option>
              <option value="slide-down">Slide down</option>
              <option value="slide-left">Slide left</option>
              <option value="slide-right">Slide right</option>
              <option value="zoom">Zoom in</option>
              <option value="spin">Spin in</option>
            </select>
          </label>
          <div className="field-grid">
            <NumberField label="Duration" value={animation.durationMs} min={100} step={100} onCommit={(durationMs) => updateAnimation({ durationMs })} />
            <NumberField label="Delay" value={animation.delayMs} min={0} step={100} onCommit={(delayMs) => updateAnimation({ delayMs })} />
          </div>
          <div className="field-grid">
            <label className="field compact">
              <span>Easing</span>
              <select value={animation.easing} onChange={(event) => updateAnimation({ easing: event.target.value })}>
                <option value="linear">Linear</option>
                <option value="ease-in">Ease in</option>
                <option value="ease-out">Ease out</option>
                <option value="ease-in-out">Ease in-out</option>
              </select>
            </label>
            <label className="check-field animation-loop-field">
              <input type="checkbox" checked={animation.loop} onChange={(event) => updateAnimation({ loop: event.target.checked })} />
              <span>Loop</span>
            </label>
          </div>
          <div className="quick-row">
            <button className="mini-button" onClick={() => {
              const duration = playAnimation([element.id]);
              setStatus(duration ? `Previewing ${Math.round(duration)}ms timeline.` : 'No animation to preview.');
            }}>Preview object</button>
            <button className="mini-button" onClick={() => { stopAnimation(); setStatus(''); }}>Stop</button>
          </div>
          {status && <p className="generation-status">{status}</p>}
        </>
      )}
    </section>
  );
}

function SemanticProperties({ element, update }: { element: DesignElement; update: (patch: Record<string, unknown>) => void }) {
  const hasMetadata = Boolean(element.role || element.description || element.tags.length);
  const [open, setOpen] = useState(hasMetadata);
  return (
    <details className="semantic-panel" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Semantic metadata</summary>
      <TextField label="Name" value={element.name ?? ''} placeholder="Meaningful object name" onCommit={(name) => update({ name })} />
      <label className="field">
        <span>Role</span>
        <select aria-label="Role" value={element.role ?? 'unknown'} onChange={(event) => update({ role: event.target.value })}>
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



function GenerateSection() {
  const generateDesign = useEditorStore((state) => state.generateDesign);
  const documentWidth = useEditorStore((state) => state.document.width);
  const documentHeight = useEditorStore((state) => state.document.height);
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('current');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const generate = () => {
    const dimensions: Record<string, [number | undefined, number | undefined]> = {
      current: [undefined, undefined],
      square: [1080, 1080],
      portrait: [1080, 1350],
      landscape: [1920, 1080],
    };
    const [width, height] = dimensions[size] ?? [undefined, undefined];
    const result = generateDesign(prompt, width, height);
    if (result.ok) {
      const summary = (result.data as { summary?: { kind: string; palette: string; editableElements: number; provider?: string; quality?: { rounds: number } } } | undefined)?.summary;
      setError('');
      setStatus(summary ? `Generated ${summary.kind} · ${summary.palette} palette · ${summary.editableElements} editable objects · ${summary.provider ?? 'offline-rules-v1'} · quality pass in ${summary.quality?.rounds ?? 1} round${(summary.quality?.rounds ?? 1) === 1 ? '' : 's'}` : 'Generated editable design');
      return;
    }
    setStatus('');
    setError(result.error ?? 'Could not generate design');
  };

  return (
    <section className="generate-panel">
      <h3>Generate design</h3>
      <p className="muted-copy">Prompt tạo layout editable từ text/shape. Thao tác này thay document hiện tại nhưng có thể Undo.</p>
      <label className="field">
        <span>Prompt</span>
        <textarea
          rows={3}
          value={prompt}
          placeholder="Ví dụ: Create a luxury poster for Aurora Coffee launch. Small batch roasted beans."
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <label className="field compact">
        <span>Size</span>
        <select value={size} onChange={(event) => setSize(event.target.value)}>
          <option value="current">Current ({documentWidth} × {documentHeight})</option>
          <option value="square">Square 1080 × 1080</option>
          <option value="portrait">Portrait 1080 × 1350</option>
          <option value="landscape">Landscape 1920 × 1080</option>
        </select>
      </label>
      {error && <p className="cloud-error">{error}</p>}
      {status && <p className="generation-status">{status}</p>}
      <button className="mini-button primary generate-button" disabled={!prompt.trim()} onClick={generate}>Generate editable design</button>
    </section>
  );
}


function BulkSection() {
  const execute = useEditorStore((state) => state.execute);
  const [dataText, setDataText] = useState('headline,cta,page\nAurora Coffee,SHOP NOW,First variant\nSolar Lamp,LEARN MORE,Second variant');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const rows = () => parseDataRows(dataText);
  const showError = (cause: unknown) => {
    setStatus('');
    setError(cause instanceof Error ? cause.message : String(cause));
  };

  const applyFirst = () => {
    try {
      const first = rows()[0];
      if (!first) throw new Error('Chưa có data row nào');
      const result = execute({ type: 'data.apply', payload: { row: first } });
      if (!result.ok) throw new Error(result.error);
      setError('');
      setStatus('Applied first row to active page. Undo để quay lại template token.');
    } catch (cause) {
      showError(cause);
    }
  };

  const generatePages = () => {
    try {
      const parsed = rows();
      if (!parsed.length) throw new Error('Chưa có data row nào');
      const result = execute({ type: 'bulk.generate', payload: { rows: parsed } });
      if (!result.ok) throw new Error(result.error);
      setError('');
      setStatus(`Generated ${parsed.length} data-bound pages from active page template.`);
    } catch (cause) {
      showError(cause);
    }
  };

  return (
    <section className="bulk-panel">
      <h3>Bulk generation</h3>
      <p className="muted-copy">Dùng active page làm template với token <code>{'{{field}}'}</code>. Paste CSV có header hoặc JSON array.</p>
      <label className="field">
        <span>Data rows</span>
        <textarea rows={5} value={dataText} onChange={(event) => setDataText(event.target.value)} />
      </label>
      {error && <p className="cloud-error">{error}</p>}
      {status && <p className="generation-status">{status}</p>}
      <div className="quick-row">
        <button className="mini-button" onClick={applyFirst}>Preview first row</button>
        <button className="mini-button primary" onClick={generatePages}>Generate pages</button>
      </div>
    </section>
  );
}

function WorkspaceRenameControl({ workspaceId, name, onDone }: { workspaceId: string; name: string; onDone: () => void }) {
  const renameWorkspace = useEditorStore((state) => state.renameWorkspace);
  const [draft, setDraft] = useState(name);
  const clean = draft.trim();
  return (
    <div className="workspace-operation-row">
      <input aria-label="Workspace name" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <button className="mini-button" disabled={clean.length < 2 || clean === name} onClick={() => {
        void renameWorkspace(workspaceId, clean).then((ok) => { if (ok) onDone(); });
      }}>Rename</button>
    </div>
  );
}

function WorkspaceTransferControl({ workspaceId, members, onDone }: { workspaceId: string; members: CloudWorkspaceMember[]; onDone: () => void }) {
  const transferWorkspaceOwnership = useEditorStore((state) => state.transferWorkspaceOwnership);
  const [targetUserId, setTargetUserId] = useState('');
  const candidates = members.filter((member) => member.role !== 'owner');
  if (!candidates.length) return null;
  return (
    <div className="workspace-operation-row">
      <select aria-label="Transfer ownership to" value={targetUserId} onChange={(event) => setTargetUserId(event.target.value)}>
        <option value="">Transfer ownership…</option>
        {candidates.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.role}</option>)}
      </select>
      <button className="mini-button danger" disabled={!targetUserId} onClick={() => {
        const target = candidates.find((member) => member.id === targetUserId);
        if (!target || !window.confirm(`Transfer workspace ownership to ${target.email}? You will become an editor.`)) return;
        void transferWorkspaceOwnership(workspaceId, targetUserId).then((ok) => {
          if (ok) {
            setTargetUserId('');
            onDone();
          }
        });
      }}>Transfer</button>
    </div>
  );
}

function WorkspaceExportControl({ workspaceId, name, onDone }: { workspaceId: string; name: string; onDone: () => void }) {
  const exportWorkspaceBackup = useEditorStore((state) => state.exportWorkspaceBackup);
  return (
    <div className="workspace-operation-row">
      <small>Export workspace data as a redacted JSON backup.</small>
      <button className="mini-button" onClick={() => {
        void exportWorkspaceBackup(workspaceId).then((backup) => {
          if (!backup) return;
          const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace'}-backup.json`;
          document.body.append(anchor);
          anchor.click();
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          onDone();
        });
      }}>Export backup</button>
    </div>
  );
}

function WorkspaceImportControl() {
  const importWorkspaceBackup = useEditorStore((state) => state.importWorkspaceBackup);
  const [restoredName, setRestoredName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="workspace-import-control">
      <small>Restore a redacted backup as a new workspace. Members, invites and share links are not restored.</small>
      <div className="workspace-operation-row">
        <input aria-label="Restore name override" value={restoredName} onChange={(event) => setRestoredName(event.target.value)} placeholder="Optional restored name" />
        <label className="mini-button workspace-import-label">
          {busy ? 'Importing…' : 'Import backup'}
          <input
            aria-label="Workspace backup file"
            className="workspace-import-file"
            type="file"
            accept="application/json,.json"
            disabled={busy}
            onChange={(event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = '';
              if (!file) return;
              setBusy(true);
              void (async () => {
                try {
                  let backup: unknown;
                  try {
                    backup = JSON.parse(await file.text());
                  } catch {
                    window.alert('Backup file is not valid JSON');
                    return;
                  }
                  const ok = await importWorkspaceBackup(backup, restoredName.trim() || undefined);
                  if (ok) setRestoredName('');
                } finally {
                  setBusy(false);
                }
              })();
            }}
          />
        </label>
      </div>
    </div>
  );
}

function WorkspaceDeleteControl({ workspaceId, name }: { workspaceId: string; name: string }) {
  const deleteWorkspace = useEditorStore((state) => state.deleteWorkspace);
  const [confirmation, setConfirmation] = useState('');
  return (
    <div className="workspace-delete-control">
      <small>Type <strong>{name}</strong> to permanently delete this workspace and its cloud designs.</small>
      <div className="workspace-operation-row">
        <input aria-label="Delete workspace confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={name} />
        <button className="mini-button danger" disabled={confirmation.trim() !== name} onClick={() => {
          void deleteWorkspace(workspaceId, confirmation.trim()).then((ok) => { if (ok) setConfirmation(''); });
        }}>Delete workspace</button>
      </div>
    </div>
  );
}

function CloudSection() {
  const user = useEditorStore((state) => state.cloudUser);
  const designs = useEditorStore((state) => state.cloudDesigns);
  const billing = useEditorStore((state) => state.cloudBilling);
  const workspaces = useEditorStore((state) => state.cloudWorkspaces);
  const workspaceId = useEditorStore((state) => state.cloudWorkspaceId);
  const documentId = useEditorStore((state) => state.document.id);
  const error = useEditorStore((state) => state.cloudError);
  const cloudSignup = useEditorStore((state) => state.cloudSignup);
  const cloudLogin = useEditorStore((state) => state.cloudLogin);
  const cloudLogout = useEditorStore((state) => state.cloudLogout);
  const saveCloud = useEditorStore((state) => state.saveCloud);
  const loadCloudDesign = useEditorStore((state) => state.loadCloudDesign);
  const deleteCloudDesign = useEditorStore((state) => state.deleteCloudDesign);
  const cloudAutoSync = useEditorStore((state) => state.cloudAutoSync);
  const setCloudAutoSync = useEditorStore((state) => state.setCloudAutoSync);
  const openBillingCheckout = useEditorStore((state) => state.openBillingCheckout);
  const openBillingPortal = useEditorStore((state) => state.openBillingPortal);
  const selectCloudWorkspace = useEditorStore((state) => state.selectCloudWorkspace);
  const createWorkspace = useEditorStore((state) => state.createWorkspace);
  const createWorkspaceInvite = useEditorStore((state) => state.createWorkspaceInvite);
  const updateWorkspaceMemberRole = useEditorStore((state) => state.updateWorkspaceMemberRole);
  const refreshWorkspaces = useEditorStore((state) => state.refreshWorkspaces);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [workspaceName, setWorkspaceName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [inviteLink, setInviteLink] = useState('');
  const [workspaceDetailsState, setWorkspaceDetailsState] = useState<{ workspaceId: string; details: CloudWorkspaceDetails } | undefined>();
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === workspaceId);
  const ownedWorkspaceCount = workspaces.filter((workspace) => workspace.role === 'owner').length;
  const ownedWorkspaceLimit = billing?.plan === 'pro' ? 10 : 1;
  const currentCloudDesign = designs.find((design) => design.id === documentId);
  const effectiveCloudRole = currentCloudDesign?.workspaceRole ?? selectedWorkspace?.role ?? 'owner';

  useEffect(() => {
    let cancelled = false;
    if (!user || !workspaceId || !selectedWorkspace) return;
    cloudService.workspaceDetails(workspaceId)
      .then((details) => { if (!cancelled) setWorkspaceDetailsState({ workspaceId, details }); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [user, workspaceId, selectedWorkspace]);
  const workspaceDetails = workspaceDetailsState?.workspaceId === workspaceId ? workspaceDetailsState.details : undefined;
  const setWorkspaceDetails = (details: CloudWorkspaceDetails) => {
    if (workspaceId) setWorkspaceDetailsState({ workspaceId, details });
  };
  const inviteLinkVisible = Boolean(inviteLink && workspaceDetails?.invites.some((invite) => !invite.acceptedAt && inviteLink.includes(invite.token)));

  if (!user) {
    return (
      <section className="cloud-panel">
        <h3>Cloud storage</h3>
        <p className="muted-copy">Đăng nhập để sync document lên backend. Local autosave vẫn hoạt động khi offline.</p>
        <label className="field">
          <span>Email</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
        </label>
        {mode === 'signup' && (
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Tên hiển thị" />
          </label>
        )}
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Ít nhất 8 ký tự" />
        </label>
        {error && <p className="cloud-error">{error}</p>}
        <div className="quick-row">
          <button className="mini-button primary" onClick={() => void (mode === 'login' ? cloudLogin(email, password) : cloudSignup(email, password, name))}>
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
          <button className="mini-button" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
            {mode === 'login' ? 'Need account?' : 'Have account?'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="cloud-panel">
      <h3>Cloud storage</h3>
      <div className="cloud-user-row">
        <div>
          <strong>{user.name}</strong>
          <small>{user.email}</small>
        </div>
        <button className="mini-button" onClick={() => void cloudLogout()}>Sign out</button>
      </div>
      {billing && (
        <div className="billing-summary">
          <div>
            <strong>{billing.plan === 'pro' ? 'Pro plan' : 'Free plan'}</strong>
            <small>
              {billing.usage.cloudDesigns}/{billing.limits.cloudDesigns} cloud designs
              {billing.subscriptionStatus !== 'none' ? ` · ${billing.subscriptionStatus}` : ''}
            </small>
          </div>
          {billing.plan === 'free' && (
            <button className="mini-button primary" disabled={!billing.stripe.checkoutConfigured} onClick={() => void openBillingCheckout()}>
              Upgrade Pro
            </button>
          )}
          {billing.subscriptionStatus !== 'none' && billing.hasStripeCustomer && billing.stripe.portalConfigured && (
            <button className="mini-button" onClick={() => void openBillingPortal()}>Manage billing</button>
          )}
        </div>
      )}
      {billing && billing.plan === 'free' && !billing.stripe.checkoutConfigured && (
        <p className="muted-copy billing-note">Stripe checkout chưa cấu hình trên deployment này.</p>
      )}
      <div className="workspace-panel">
        <div className="workspace-heading">
          <strong>Workspaces</strong>
          <small>{ownedWorkspaceCount}/{ownedWorkspaceLimit} owned · {workspaces.length ? `${workspaces.length} workspace${workspaces.length === 1 ? '' : 's'}` : 'personal only'}</small>
        </div>
        <label className="field compact">
          <span>Scope for new saves</span>
          <select value={workspaceId ?? ''} onChange={(event) => selectCloudWorkspace(event.target.value || null)}>
            <option value="">Personal</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>{workspace.name} ({workspace.role})</option>
            ))}
          </select>
        </label>
        <div className="workspace-create-row">
          <input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="New team workspace" />
          <button className="mini-button" disabled={workspaceName.trim().length < 2} onClick={() => {
            void createWorkspace(workspaceName.trim()).then((ok) => { if (ok) setWorkspaceName(''); });
          }}>Create</button>
        </div>
        <WorkspaceImportControl />
        {selectedWorkspace && workspaceDetails && (
          <div className="workspace-details">
            <div className="workspace-heading">
              <strong>Members</strong>
              {workspaceDetails.usage && <small>{workspaceDetails.usage.seats}/{workspaceDetails.usage.limits.seatsPerWorkspace} seats</small>}
            </div>
            {selectedWorkspace.role === 'owner' && (
              <div className="workspace-owner-tools">
                <WorkspaceRenameControl
                  key={`rename-${selectedWorkspace.id}`}
                  workspaceId={selectedWorkspace.id}
                  name={selectedWorkspace.name}
                  onDone={() => {
                    void cloudService.workspaceDetails(selectedWorkspace.id).then((details) => setWorkspaceDetails(details)).catch(() => undefined);
                  }}
                />
                <WorkspaceTransferControl
                  key={`transfer-${selectedWorkspace.id}`}
                  workspaceId={selectedWorkspace.id}
                  members={workspaceDetails.members}
                  onDone={() => {
                    void cloudService.workspaceDetails(selectedWorkspace.id).then((details) => setWorkspaceDetails(details)).catch(() => undefined);
                  }}
                />
                <WorkspaceExportControl
                  workspaceId={selectedWorkspace.id}
                  name={selectedWorkspace.name}
                  onDone={() => {
                    void cloudService.workspaceDetails(selectedWorkspace.id).then((details) => setWorkspaceDetails(details)).catch(() => undefined);
                  }}
                />
                <WorkspaceDeleteControl key={`delete-${selectedWorkspace.id}-${selectedWorkspace.name}`} workspaceId={selectedWorkspace.id} name={selectedWorkspace.name} />
              </div>
            )}
            {workspaceDetails.members.map((member) => (
              <div className="workspace-member-row" key={member.id}>
                <div>
                  <strong>{member.name}</strong>
                  <small>{member.email} · {member.role}</small>
                </div>
                {selectedWorkspace.role === 'owner' && member.role !== 'owner' && (
                  <div className="workspace-member-actions">
                    <select aria-label={`Role for ${member.email}`} value={member.role} onChange={(event) => {
                      const role = event.target.value as 'editor' | 'viewer';
                      void updateWorkspaceMemberRole(selectedWorkspace.id, member.id, role).then(async (ok) => {
                        if (ok) setWorkspaceDetails(await cloudService.workspaceDetails(selectedWorkspace.id));
                      });
                    }}>
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <button className="mini-button danger" onClick={() => {
                      void cloudService.removeWorkspaceMember(selectedWorkspace.id, member.id).then(async () => {
                        setWorkspaceDetails(await cloudService.workspaceDetails(selectedWorkspace.id));
                        await refreshWorkspaces();
                      }).catch((removeError) => window.alert(removeError instanceof Error ? removeError.message : String(removeError)));
                    }}>Remove</button>
                  </div>
                )}
              </div>
            ))}
            {selectedWorkspace.role === 'owner' && (
              <div className="workspace-invite-form">
                <input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="invite@example.com" />
                <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as 'editor' | 'viewer')}>
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button className="mini-button" disabled={!inviteEmail.includes('@')} onClick={() => {
                  void createWorkspaceInvite(selectedWorkspace.id, inviteEmail.trim(), inviteRole).then(async (link) => {
                    if (link) {
                      setInviteLink(link);
                      setInviteEmail('');
                      setWorkspaceDetails(await cloudService.workspaceDetails(selectedWorkspace.id).catch(() => workspaceDetails));
                    }
                  });
                }}>Invite</button>
              </div>
            )}
            {inviteLinkVisible && (
              <div className="workspace-invite-link">
                <input readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} />
                <button className="mini-button" onClick={() => void navigator.clipboard?.writeText(inviteLink)}>Copy</button>
              </div>
            )}
            {selectedWorkspace.role === 'owner' && workspaceDetails.auditLogs.length > 0 && (
              <div className="workspace-audit-list">
                <strong>Activity</strong>
                {workspaceDetails.auditLogs.slice(0, 10).map((entry) => (
                  <div className="workspace-audit-row" key={entry.id}>
                    <span>{entry.action.replaceAll('.', ' ')}</span>
                    <small>{entry.actorEmail ?? 'system'} · {new Date(entry.createdAt).toLocaleString()}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {error && <p className="cloud-error">{error}</p>}
      <div className="quick-row cloud-save-row">
        <button className="mini-button primary" disabled={effectiveCloudRole === 'viewer'} onClick={() => void saveCloud()}>Save current to cloud</button>
        <label className="check-field autosync-field">
          <input type="checkbox" checked={cloudAutoSync} onChange={(event) => setCloudAutoSync(event.target.checked)} />
          <span>Auto-sync</span>
        </label>
      </div>
      <div className="cloud-design-list">
        {designs.length === 0 && <p className="muted-copy">Chưa có cloud document nào.</p>}
        {designs.map((design) => (
          <div className="cloud-design-row" key={design.id}>
            <div>
              <strong title={design.name}>{design.name}</strong>
              <small>
                {design.workspaceName ? `${design.workspaceName} · ${design.workspaceRole}` : 'Personal'} · r{design.revision} · {new Date(design.updatedAt).toLocaleString()}
              </small>
            </div>
            <button className="mini-button" onClick={() => void loadCloudDesign(design.id)}>Load</button>
            <button className="mini-button danger" disabled={Boolean(design.workspaceId) && design.workspaceRole !== 'owner'} onClick={() => {
              if (window.confirm(`Xóa cloud document "${design.name}"?`)) void deleteCloudDesign(design.id);
            }}>Delete</button>
          </div>
        ))}
      </div>
    </section>
  );
}

function AnimationPlaybackSection() {
  const document = useEditorStore((state) => state.document);
  const playAnimation = useEditorStore((state) => state.playAnimation);
  const stopAnimation = useEditorStore((state) => state.stopAnimation);
  const exportAnimation = useEditorStore((state) => state.exportAnimationWebm);
  const count = animatedElements(document).length;
  const [status, setStatus] = useState('');

  return (
    <section className="bulk-panel animation-playback-panel">
      <h3>Animation playback</h3>
      <p className="muted-copy">{count ? `${count} animated object${count === 1 ? '' : 's'} trên active page.` : 'Chưa có object nào bật animation trên active page.'}</p>
      <div className="quick-row">
        <button className="mini-button primary" disabled={!count} onClick={() => {
          const duration = playAnimation();
          setStatus(duration ? `Playing ${Math.round(duration)}ms animation timeline.` : 'No animation to play.');
        }}>Play page</button>
        <button className="mini-button" onClick={() => { stopAnimation(); setStatus(''); }}>Stop</button>
        <button className="mini-button" disabled={!count} onClick={() => {
          setStatus('Exporting WebM…');
          void exportAnimation().then((ok) => setStatus(ok ? 'WebM exported.' : 'WebM export failed in this browser.'));
        }}>Export WebM</button>
      </div>
      {status && <p className="generation-status">{status}</p>}
    </section>
  );
}

function ShareSection() {
  const user = useEditorStore((state) => state.cloudUser);
  const documentId = useEditorStore((state) => state.document.id);
  const cloudDesigns = useEditorStore((state) => state.cloudDesigns);
  const shares = useEditorStore((state) => state.cloudShares);
  const createShareLink = useEditorStore((state) => state.createShareLink);
  const refreshShareLinks = useEditorStore((state) => state.refreshShareLinks);
  const revokeShareLink = useEditorStore((state) => state.revokeShareLink);
  const [feedback, setFeedback] = useState<{ documentId: string; latestLink: string; status: string } | undefined>();
  const currentCloudDesign = cloudDesigns.find((design) => design.id === documentId);

  useEffect(() => {
    if (user) void refreshShareLinks();
  }, [user, documentId, currentCloudDesign?.id, currentCloudDesign?.workspaceId, currentCloudDesign?.workspaceRole, refreshShareLinks]);

  if (!user) return null;

  if (currentCloudDesign?.workspaceId && currentCloudDesign.workspaceRole !== 'owner') {
    return (
      <section className="cloud-panel share-panel">
        <h3>Sharing</h3>
        <p className="muted-copy">Only the workspace owner can manage share links for this design.</p>
      </section>
    );
  }

  const createLink = async (role: 'viewer' | 'editor') => {
    setFeedback({ documentId, latestLink: '', status: 'Đang tạo share link…' });
    const link = await createShareLink(role);
    if (link) {
      setFeedback({ documentId, latestLink: link, status: `${role === 'editor' ? 'Editor' : 'Viewer'} link đã sẵn sàng.` });
      void navigator.clipboard?.writeText(link).catch(() => undefined);
    } else {
      setFeedback(undefined);
    }
  };

  const shareUrl = (token: string) => `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(token)}`;
  const visibleFeedback = feedback?.documentId === documentId ? feedback : undefined;
  const latestLinkActive = Boolean(visibleFeedback?.latestLink && shares.some((share) => visibleFeedback.latestLink.includes(share.token)));

  return (
    <section className="cloud-panel share-panel">
      <h3>Sharing</h3>
      <p className="muted-copy">Tạo link viewer/editor cho cloud document hiện tại. Ai có link đều mở được cho tới khi revoke.</p>
      <div className="quick-row">
        <button className="mini-button" onClick={() => void createLink('viewer')}>Copy viewer link</button>
        <button className="mini-button primary" onClick={() => void createLink('editor')}>Copy editor link</button>
      </div>
      {visibleFeedback?.status && (!visibleFeedback.latestLink || latestLinkActive) && <p className="generation-status">{visibleFeedback.status}</p>}
      {visibleFeedback?.latestLink && latestLinkActive && <input className="share-link-input" readOnly value={visibleFeedback.latestLink} onFocus={(event) => event.currentTarget.select()} />}
      <div className="share-list">
        {shares.map((share) => (
          <div className="share-row" key={share.token}>
            <div>
              <strong>{share.role}</strong>
              <small>{new Date(share.createdAt).toLocaleString()}</small>
            </div>
            <button className="mini-button" onClick={() => {
              const link = shareUrl(share.token);
              setFeedback({ documentId, latestLink: link, status: '' });
              void navigator.clipboard?.writeText(link).catch(() => undefined);
            }}>Copy</button>
            <button className="mini-button danger" onClick={() => void revokeShareLink(share.token)}>Revoke</button>
          </div>
        ))}
      </div>
    </section>
  );
}

function CollaborationSection() {
  const sharedToken = useEditorStore((state) => state.sharedToken);
  const role = useEditorStore((state) => state.sharedRole);
  const serverRevision = useEditorStore((state) => state.sharedServerRevision);
  const comments = useEditorStore((state) => state.sharedComments);
  const presence = useEditorStore((state) => state.sharedPresence);
  const conflict = useEditorStore((state) => state.sharedConflict);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const guestName = useEditorStore((state) => state.sharedGuestName);
  const cloudUser = useEditorStore((state) => state.cloudUser);
  const addSharedComment = useEditorStore((state) => state.addSharedComment);
  const setResolved = useEditorStore((state) => state.setSharedCommentResolved);
  const reloadSharedDocument = useEditorStore((state) => state.reloadSharedDocument);
  const overwriteSharedDocument = useEditorStore((state) => state.overwriteSharedDocument);
  const syncSharedNow = useEditorStore((state) => state.syncSharedNow);
  const setSharedGuestName = useEditorStore((state) => state.setSharedGuestName);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');

  if (!sharedToken) return null;

  const submit = async () => {
    if (!draft.trim()) return;
    const ok = await addSharedComment(draft, selectedIds[0]);
    if (ok) {
      setDraft('');
      setStatus('Comment đã gửi.');
    }
  };

  return (
    <section className="cloud-panel collaboration-panel">
      <h3>Collaboration</h3>
      <div className="collaboration-summary">
        <span className={`role-badge ${role === 'editor' ? 'editor' : 'viewer'}`}>{role === 'editor' ? 'Editor link' : 'View-only link'}</span>
        <small>server r{serverRevision ?? '?'}</small>
      </div>
      {role === 'viewer' && <p className="muted-copy">Link này read-only: server sẽ từ chối save, các thao tác edit trong UI cũng bị chặn.</p>}
      {conflict && (
        <div className="conflict-card">
          <strong>Sync conflict</strong>
          <p>{conflict}</p>
          <div className="quick-row">
            <button className="mini-button" onClick={() => void reloadSharedDocument()}>Reload server version</button>
            {role === 'editor' && <button className="mini-button danger" onClick={() => void overwriteSharedDocument()}>Overwrite server</button>}
          </div>
        </div>
      )}
      {role === 'editor' && (
        <button className="mini-button" onClick={() => void syncSharedNow().then((ok) => setStatus(ok ? 'Đã sync lên shared document.' : ''))}>Sync now</button>
      )}
      {!cloudUser && (
        <label className="field">
          <span>Guest display name</span>
          <input value={guestName} onChange={(event) => setSharedGuestName(event.target.value)} placeholder="Guest" />
        </label>
      )}
      <div className="presence-list">
        <strong>Online now</strong>
        {presence.length === 0 && <small>Chưa có ai khác đang mở link.</small>}
        {presence.map((person) => (
          <span key={person.clientId}>{person.name}{person.pageId ? ` · ${person.pageId}` : ''}</span>
        ))}
      </div>
      <div className="comments-list">
        <strong>Comments</strong>
        {comments.length === 0 && <small>Chưa có comment nào.</small>}
        {comments.map((comment) => (
          <div className={`comment-row ${comment.resolvedAt ? 'resolved' : ''}`} key={comment.id}>
            <div>
              <strong>{comment.authorName}</strong>
              <small>{new Date(comment.createdAt).toLocaleString()}{comment.elementId ? ` · ${comment.elementId}` : comment.pageId ? ` · ${comment.pageId}` : ''}</small>
              <p>{comment.body}</p>
            </div>
            <button className="mini-button" onClick={() => void setResolved(comment.id, !comment.resolvedAt)}>{comment.resolvedAt ? 'Reopen' : 'Resolve'}</button>
          </div>
        ))}
      </div>
      <label className="field">
        <span>{selectedIds[0] ? `Comment on ${selectedIds[0]}` : 'Comment on current page'}</span>
        <textarea rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Viết feedback cho collaborator…" />
      </label>
      {status && <p className="generation-status">{status}</p>}
      <button className="mini-button primary" onClick={() => void submit()}>Add comment</button>
    </section>
  );
}

function DocumentProperties() {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const insertAsset = useEditorStore((state) => state.insertAsset);
  const [agentOutput, setAgentOutput] = useState('');
  const showInspection = () => {
    setAgentOutput(JSON.stringify(useEditorStore.getState().inspect(), null, 2));
  };
  const showValidation = () => {
    setAgentOutput(JSON.stringify(useEditorStore.getState().validateDesign(), null, 2));
  };
  const activePageId = getActivePageId(document);
  const activePage = getPage(document, activePageId);
  const activeFrame = getPageFrame(document, activePageId);
  return (
    <div className="properties-content">
      <h2>Document defaults</h2>
      <div className="field-grid">
        <NumberField label="Width" value={document.width} min={100} onCommit={(width) => execute({ type: 'document.resize', payload: { width, height: document.height } })} />
        <NumberField label="Height" value={document.height} min={100} onCommit={(height) => execute({ type: 'document.resize', payload: { width: document.width, height } })} />
      </div>
      <ColorField label="Background" value={document.background} onCommit={(color) => execute({ type: 'document.background', payload: { color } })} />
      <section className="page-settings">
        <h3>Active page</h3>
        <p className="helper-text"><strong>{activePage.name}</strong> · effective {activeFrame.width} × {activeFrame.height}px{activePage.width === undefined && activePage.height === undefined && activePage.background === undefined ? ' · inheriting document defaults' : ' · custom override'}</p>
        <div className="field-grid">
          <NumberField label="Page width" value={activeFrame.width} min={100} onCommit={(width) => execute({ type: 'page.update', payload: { id: activePageId, width } })} />
          <NumberField label="Page height" value={activeFrame.height} min={100} onCommit={(height) => execute({ type: 'page.update', payload: { id: activePageId, height } })} />
        </div>
        <ColorField label="Page background" value={activeFrame.background} onCommit={(background) => execute({ type: 'page.update', payload: { id: activePageId, background } })} />
        <div className="quick-row">
          <button className="mini-button" onClick={() => execute({ type: 'page.update', payload: { id: activePageId, width: null, height: null } })}>Inherit size</button>
          <button className="mini-button" onClick={() => execute({ type: 'page.update', payload: { id: activePageId, background: null } })}>Inherit background</button>
        </div>
      </section>
      <GenerateSection />
      <BulkSection />
      <AnimationPlaybackSection />
      <section>
        <h3>Assets</h3>
        {document.assets.length === 0 && <p className="muted-copy">Chưa có asset nào. Import image để tái sử dụng ở nhiều page.</p>}
        <div className="asset-list">
          {document.assets.map((asset) => (
            <div className="asset-row" key={asset.id}>
              <img src={asset.dataUrl} alt="" />
              <div>
                <strong title={asset.name}>{asset.name}</strong>
                <small>{asset.width ?? '?'} × {asset.height ?? '?'}px</small>
              </div>
              <button className="mini-button" onClick={() => insertAsset(asset.id)}>Insert</button>
            </div>
          ))}
        </div>
      </section>
      <CloudSection />
      <ShareSection />
      <CollaborationSection />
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
  const execute = useEditorStore((state) => state.execute);
  const [styleSourceId, setStyleSourceId] = useState<string | null>(null);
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
          <button className="mini-button" onClick={() => execute({ type: 'transform.flip', payload: { id: selected.id, axis: 'horizontal' } })} title="Flip horizontal"><FlipHorizontal2 size={14} /></button>
          <button className="mini-button" onClick={() => execute({ type: 'transform.flip', payload: { id: selected.id, axis: 'vertical' } })} title="Flip vertical"><FlipVertical2 size={14} /></button>
        </div>

        <section>
          <h3>Arrange</h3>
          <div className="quick-row">
            <button className="mini-button" onClick={() => execute({ type: 'layout.align', payload: { ids: selectedIds, edge: 'left' } })} title="Align left">Left</button>
            <button className="mini-button" onClick={() => execute({ type: 'layout.align', payload: { ids: selectedIds, edge: 'centerX' } })} title="Align center X">Center X</button>
            <button className="mini-button" onClick={() => execute({ type: 'layout.align', payload: { ids: selectedIds, edge: 'right' } })} title="Align right">Right</button>
            <button className="mini-button" onClick={() => execute({ type: 'layout.align', payload: { ids: selectedIds, edge: 'top' } })} title="Align top">Top</button>
            <button className="mini-button" onClick={() => execute({ type: 'layout.align', payload: { ids: selectedIds, edge: 'centerY' } })} title="Align center Y">Center Y</button>
            <button className="mini-button" onClick={() => execute({ type: 'layout.align', payload: { ids: selectedIds, edge: 'bottom' } })} title="Align bottom">Bottom</button>
          </div>
          <div className="quick-row">
            <button className="mini-button" disabled={selectedIds.length < 3} onClick={() => execute({ type: 'layout.distribute', payload: { ids: selectedIds, axis: 'horizontal' } })} title="Distribute horizontally">Distribute H</button>
            <button className="mini-button" disabled={selectedIds.length < 3} onClick={() => execute({ type: 'layout.distribute', payload: { ids: selectedIds, axis: 'vertical' } })} title="Distribute vertically">Distribute V</button>
          </div>
        </section>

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
          <div className="quick-row">
            <button className="mini-button" onClick={() => setStyleSourceId(selected.id)} title="Copy style">Copy style</button>
            <button
              className="mini-button"
              disabled={!styleSourceId || !selectedIds.some((id) => id !== styleSourceId)}
              onClick={() => {
                if (!styleSourceId) return;
                execute({ type: 'style.copy', payload: { sourceId: styleSourceId, targetIds: selectedIds.filter((id) => id !== styleSourceId) } });
              }}
              title={styleSourceId ? `Paste style from ${styleSourceId}` : 'Copy a style first'}
            >Paste style</button>
          </div>
          {selected.type === 'text' && <TextProperties element={selected} update={update} />}
          {selected.type !== 'text' && selected.type !== 'image' && <ShapeProperties element={selected} update={update} />}
          {selected.type === 'image' && <ImageProperties element={selected} update={update} />}
        </section>

        <ShadowProperties element={selected} update={update} />
        <AnimationProperties element={selected} update={update} />
        <SemanticProperties key={selected.id} element={selected} update={update} />
        <CollaborationSection />
      </div>
    </aside>
  );
}
