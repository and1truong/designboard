import { lazy, Suspense, useState } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, BringToFront, FlipHorizontal2, FlipVertical2, SendToBack } from 'lucide-react';
import { animatedElements } from '../editor/animation';
import { parseDataRows } from '../editor/dataBinding';
import { createId, getActivePageId, getPage, getPageFrame, type ComponentDefinition, type DesignDocument, type DesignElement, type DesignToken, type ImageElement, type LayoutElement, type ShapeElement, type TextElement, type VectorElement } from '../editor/models/document';
import type { CommandResult, EditorCommand } from '../editor/core/EditorCore';
import type { ShapeGradient } from '../editor/models/paint';
import type { RichTextStyle } from '../editor/models/textStyles';
import { useEditorStore } from '../stores/editorStore';
import { GradientStopBar } from './GradientStopBar';
import { browserVisualCritiqueEnvironment } from '../editor/services/BrowserVisualCritiqueService';
import { repairDesignVisually } from '../editor/visualCritique';
import type { DesignCritiqueFinding } from '../editor/critique';

const VectorNodeDialog = lazy(() => import('./VectorNodeDialog').then((module) => ({ default: module.VectorNodeDialog })));
const CloudSection = lazy(() => import('./AdvancedPanels').then((module) => ({ default: module.CloudSection })));
const ShareSection = lazy(() => import('./AdvancedPanels').then((module) => ({ default: module.ShareSection })));
const CollaborationSection = lazy(() => import('./AdvancedPanels').then((module) => ({ default: module.CollaborationSection })));

import { fullBoxVectorMask } from './MaskEditingOverlay';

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
        aria-label={label}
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
      <input type="color" aria-label={label} value={value} onChange={(event) => onCommit(event.target.value)} />
      <code>{value}</code>
    </label>
  );
}

function RichTextSelectionControls({ element }: { element: TextElement }) {
  const active = useEditorStore((state) => state.richTextTargetId === element.id);
  const formatSelection = useEditorStore((state) => state.formatActiveTextSelection);
  if (!active) return null;
  const apply = (style: RichTextStyle) => {
    formatSelection(style);
  };
  const commitText = (input: HTMLInputElement, applyValue: (value: string) => void) => {
    const value = input.value.trim();
    if (value) applyValue(value);
    input.value = '';
  };
  return (
    <section className="rich-selection-controls" aria-label="Selected rich text formatting">
      <strong>Selected text range</strong>
      <p className="helper-text">Format the current canvas text selection. If focus moves here, the last selected range is used.</p>
      <div className="field-grid">
        <label className="field compact">
          <span>Range family</span>
          <select aria-label="Selection family" defaultValue="" onChange={(event) => {
            if (event.target.value) apply({ fontFamily: event.target.value });
            event.target.value = '';
          }}>
            <option value="" disabled>Choose…</option>
            <option value="Inter">Inter</option>
            <option value="Arial">Arial</option>
            <option value="Georgia">Georgia</option>
            <option value="Times New Roman">Times New Roman</option>
            <option value="Courier New">Courier New</option>
          </select>
        </label>
        <label className="field compact">
          <span>Range size</span>
          <input
            type="number"
            aria-label="Selection font size"
            min={4}
            placeholder="px"
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              const value = Number(event.currentTarget.value);
              if (Number.isFinite(value) && value >= 4) apply({ fontSize: value });
              event.currentTarget.value = '';
            }}
            onBlur={(event) => {
              const value = Number(event.currentTarget.value);
              if (Number.isFinite(value) && value >= 4) apply({ fontSize: value });
              event.currentTarget.value = '';
            }}
          />
        </label>
      </div>
      <div className="rich-size-presets" aria-label="Selection font size presets">
        {[18, 24, 32, 48].map((fontSize) => (
          <button
            key={fontSize}
            type="button"
            className="mini-action"
            aria-label={`Selection size ${fontSize}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => apply({ fontSize })}
          >{fontSize}</button>
        ))}
      </div>
      <label className="field compact">
        <span>Custom range family</span>
        <input
          aria-label="Custom selection family"
          placeholder="Font family"
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitText(event.currentTarget, (fontFamily) => apply({ fontFamily }));
          }}
          onBlur={(event) => commitText(event.currentTarget, (fontFamily) => apply({ fontFamily }))}
        />
      </label>
      <div className="rich-color-presets" aria-label="Selection color presets">
        {['#111827', '#EF4444', '#F59E0B', '#10B981', '#2563EB', '#EC4899', '#FFFFFF'].map((color) => (
          <button
            key={color}
            type="button"
            className="rich-color-swatch"
            aria-label={`Selection color ${color}`}
            title={color}
            style={{ background: color }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => apply({ color })}
          />
        ))}
      </div>
      <label className="field compact">
        <span>Custom range color</span>
        <input
          aria-label="Custom selection color"
          placeholder="#RRGGBB"
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            commitText(event.currentTarget, (color) => {
              if (/^#[0-9a-f]{6}$/i.test(color)) apply({ color });
            });
          }}
          onBlur={(event) => commitText(event.currentTarget, (color) => {
            if (/^#[0-9a-f]{6}$/i.test(color)) apply({ color });
          })}
        />
      </label>
    </section>
  );
}

function TextProperties({ element, update }: { element: TextElement; update: (patch: Record<string, unknown>) => void }) {
  return (
    <>
      <label className="field">
        <span>Content</span>
        <textarea
          aria-label="Content"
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
          <select aria-label="Align" value={element.align} onChange={(event) => update({ align: event.target.value })}>
            <option value="left">Left</option>
            <option value="center">Center</option>
            <option value="right">Right</option>
          </select>
        </label>
        <label className="field compact">
          <span>Family</span>
          <select aria-label="Family" value={element.fontFamily} onChange={(event) => update({ fontFamily: event.target.value })}>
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
          <select aria-label="Style" value={element.fontStyle} onChange={(event) => update({ fontStyle: event.target.value })}>
            <option value="normal">Normal</option>
            <option value="italic">Italic</option>
          </select>
        </label>
        <label className="field compact checkbox-field">
          <span>Underline</span>
          <input type="checkbox" aria-label="Underline" checked={element.underline} onChange={(event) => update({ underline: event.target.checked })} />
        </label>
      </div>
      <div className="field-grid">
        <NumberField label="Line" value={element.lineHeight} min={0.5} step={0.05} onCommit={(lineHeight) => update({ lineHeight })} />
        <NumberField label="Spacing" value={element.letterSpacing} step={0.5} onCommit={(letterSpacing) => update({ letterSpacing })} />
      </div>
      <ColorField label="Text color" value={element.color} onCommit={(color) => update({ color })} />
      <RichTextSelectionControls element={element} />
      <p className="helper-text">Rich text: double-click text, select words, then use Selected text range controls or Ctrl/Cmd+B/I/U.</p>
    </>
  );
}

function defaultGradient(element: ShapeElement | VectorElement): ShapeGradient {
  return {
    type: 'linear',
    angle: 0,
    stops: [
      { offset: 0, color: element.fill, opacity: 1 },
      { offset: 1, color: '#EC4899', opacity: 1 },
    ],
  };
}

function GradientProperties({ element, update }: { element: ShapeElement | VectorElement; update: (patch: Record<string, unknown>) => void }) {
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
          <GradientStopBar elementId={element.id} gradient={gradient} onCommit={(next) => updateGradient(next)} />
          {gradient.type === 'linear' && (
            <label className="field compact opacity-field">
              <span>Angle</span>
              <input
                type="range"
                min="0"
                max="360"
                aria-label="Gradient angle slider"
                value={Math.round(((gradient.angle % 360) + 360) % 360)}
                onChange={(event) => patchGradient({ angle: Number(event.target.value) })}
              />
              <code>{Math.round(((gradient.angle % 360) + 360) % 360)}°</code>
            </label>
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

function ShapeProperties({ element, update }: { element: ShapeElement | VectorElement; update: (patch: Record<string, unknown>) => void }) {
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
      <MaskProperties element={element} update={update} />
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
        <button
          className="mini-button"
          data-testid="toggle-image-pan-mode"
          onClick={() => useEditorStore.getState().setImagePanMode(useEditorStore.getState().imagePanModeId === element.id ? undefined : element.id)}
        >
          {useEditorStore((state) => state.imagePanModeId === element.id) ? 'Finish image drag' : 'Drag image in frame'}
        </button>
        <p className="helper-text">Double-click the image on canvas to drag its content inside the frame; Esc exits.</p>
        <button className="mini-button" onClick={() => update({ adjustments: undefined })}>Reset adjustments</button>
      </div>
    </>
  );
}

function LayoutProperties({ element, update }: { element: LayoutElement; update: (patch: Record<string, unknown>) => void }) {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const updatePadding = (key: 'top' | 'right' | 'bottom' | 'left', value: number) => update({ padding: { ...element.padding, [key]: value } });
  const childRows = element.children.map((child, index) => ({
    child,
    index,
    element: document.elements.find((candidate) => candidate.id === child.id),
  })).filter((row) => row.element);
  const moveChild = (childId: string, delta: -1 | 1) => {
    const entries = element.children.map((child) => ({ ...child }));
    const index = entries.findIndex((child) => child.id === childId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= entries.length) return;
    [entries[index], entries[target]] = [entries[target], entries[index]];
    execute({ type: 'layout.setChildren', payload: { id: element.id, children: entries } });
  };

  return (
    <section className="auto-layout-panel">
      <h3>Auto layout</h3>
      <div className="field-grid">
        <label className="field compact">
          <span>Direction</span>
          <select aria-label="Direction" value={element.direction} onChange={(event) => update({ direction: event.target.value })}>
            <option value="vertical">Vertical</option>
            <option value="horizontal">Horizontal</option>
          </select>
        </label>
        <NumberField label="Gap" value={element.gap} min={0} onCommit={(gap) => update({ gap })} />
      </div>
      <div className="field-grid">
        <NumberField label="Pad top" value={element.padding.top} min={0} onCommit={(value) => updatePadding('top', value)} />
        <NumberField label="Pad right" value={element.padding.right} min={0} onCommit={(value) => updatePadding('right', value)} />
      </div>
      <div className="field-grid">
        <NumberField label="Pad bottom" value={element.padding.bottom} min={0} onCommit={(value) => updatePadding('bottom', value)} />
        <NumberField label="Pad left" value={element.padding.left} min={0} onCommit={(value) => updatePadding('left', value)} />
      </div>
      <div className="field-grid">
        <label className="field compact">
          <span>Justify</span>
          <select aria-label="Justify" value={element.justify} onChange={(event) => update({ justify: event.target.value })}>
            <option value="start">Start</option>
            <option value="center">Center</option>
            <option value="end">End</option>
            <option value="space-between">Space between</option>
          </select>
        </label>
        <label className="field compact">
          <span>Align</span>
          <select aria-label="Align" value={element.align} onChange={(event) => update({ align: event.target.value })}>
            <option value="start">Start</option>
            <option value="center">Center</option>
            <option value="end">End</option>
            <option value="stretch">Stretch</option>
          </select>
        </label>
      </div>
      <div className="field-grid">
        <NumberField label="Fill opacity" value={element.fillOpacity * 100} min={0} onCommit={(value) => update({ fillOpacity: Math.min(100, value) / 100 })} />
        <NumberField label="Stroke opacity" value={element.strokeOpacity * 100} min={0} onCommit={(value) => update({ strokeOpacity: Math.min(100, value) / 100 })} />
      </div>
      <NumberField label="Stroke width" value={element.strokeWidth} min={0} onCommit={(strokeWidth) => update({ strokeWidth })} />
      <ColorField label="Frame fill" value={element.fill} onCommit={(fill) => update({ fill })} />
      <ColorField label="Frame stroke" value={element.stroke} onCommit={(stroke) => update({ stroke })} />
      <h3>Layout children</h3>
      {!childRows.length && <p className="helper-text">Empty frame. Select this frame plus other elements, then choose Auto layout to add children.</p>}
      {childRows.map(({ child, index, element: childElement }) => childElement && (
        <div className="layout-child-row" key={child.id}>
          <strong title={childElement.name ?? child.id}>{childElement.name ?? child.id}</strong>
          <div className="layout-order-actions">
            <button className="tiny-icon" aria-label={`Move ${child.id} up in layout`} disabled={index === 0} onClick={() => moveChild(child.id, -1)}>↑</button>
            <button className="tiny-icon" aria-label={`Move ${child.id} down in layout`} disabled={index === element.children.length - 1} onClick={() => moveChild(child.id, 1)}>↓</button>
          </div>
          <label>
            <span>Size</span>
            <select aria-label={`Main size ${child.id}`} value={child.mainAxis} onChange={(event) => execute({ type: 'layout.updateChild', payload: { id: element.id, childId: child.id, mainAxis: event.target.value } })}>
              <option value="fixed">Fixed</option>
              <option value="fill">Fill</option>
            </select>
          </label>
          <label>
            <span>Anchor</span>
            <select aria-label={`Anchor ${child.id}`} value={child.crossAxis ?? element.align} onChange={(event) => execute({ type: 'layout.updateChild', payload: { id: element.id, childId: child.id, crossAxis: event.target.value } })}>
              <option value="start">Start</option>
              <option value="center">Center</option>
              <option value="end">End</option>
              <option value="stretch">Stretch</option>
            </select>
          </label>
          <button className="mini-button" aria-label={`Remove ${child.id} from layout`} onClick={() => execute({ type: 'layout.removeChild', payload: { id: element.id, childId: child.id } })}>Remove</button>
        </div>
      ))}
      <p className="helper-text">Children are ordered in flow. Fill uses remaining main-axis space; anchors pin the cross axis when the frame resizes.</p>
    </section>
  );
}

function MaskProperties({ element, update }: { element: DesignElement; update: (patch: Record<string, unknown>) => void }) {
  return (
    <div className="field-grid">
      <label className="field compact">
        <span>Mask</span>
        <select
          aria-label="Mask type"
          value={element.mask?.type ?? 'none'}
          onChange={(event) => {
            const type = event.target.value;
            if (type === 'none') update({ mask: undefined });
            else if (type === 'ellipse') update({ mask: { type: 'ellipse' } });
            else if (type === 'rectangle') update({ mask: { type: 'rectangle', radius: element.mask?.type === 'rectangle' ? element.mask.radius : 0 } });
            // Vector masks are created through the API/SVG import; the select cannot
            // author them, so choosing the current vector value is a no-op.
          }}
        >
          <option value="none">None</option>
          <option value="rectangle">Rectangle</option>
          <option value="ellipse">Ellipse</option>
          {element.mask?.type === 'vector' && <option value="vector">Vector</option>}
        </select>
      </label>
      {element.mask?.type === 'rectangle' && (
        <NumberField label="Mask radius" value={element.mask.radius} min={0} onCommit={(radius) => update({ mask: { type: 'rectangle', radius } })} />
      )}
      {element.mask?.type === 'vector' && (
        <>
          <p className="helper-text">Vector clip ({element.mask.points.length} nodes) — click a mask outline segment to insert a node, drag nodes/handles to shape, Delete removes the selected node, Esc exits.</p>
          <button className="mini-button" data-testid="edit-mask-nodes" onClick={() => useEditorStore.getState().setMaskEditing(element.id)}>
            Edit vector mask nodes
          </button>
        </>
      )}
      {!element.mask && (
        <button
          className="mini-button"
          data-testid="draw-vector-mask"
          onClick={() => {
            update({ mask: fullBoxVectorMask() });
            useEditorStore.getState().setMaskEditing(element.id);
          }}
        >
          Draw vector mask
        </button>
      )}
    </div>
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


function CritiqueSection() {
  const execute = useEditorStore((state) => state.execute);
  const selectElements = useEditorStore((state) => state.selectElements);
  const [findings, setFindings] = useState<DesignCritiqueFinding[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);

  const critiqueDesign = () => {
    const result = execute({ type: 'design.critique', payload: {} });
    if (!result.ok) {
      setStatus('');
      setError(result.error ?? 'Could not critique design');
      return;
    }
    const critique = (result.data as { critique?: { passed: boolean; findings: DesignCritiqueFinding[]; summary: { errorCount: number; warningCount: number; suggestionCount: number } } } | undefined)?.critique;
    const nextFindings = critique?.findings ?? [];
    setFindings(nextFindings);
    setError('');
    setStatus(critique
      ? `${critique.passed ? 'Critique passed' : 'Critique found issues'} · ${critique.summary.errorCount} errors · ${critique.summary.warningCount} warnings · ${critique.summary.suggestionCount} suggested commands`
      : 'Critique finished');
  };

  const repairVisually = async () => {
    setRunning(true);
    setError('');
    setStatus('Rendering preview and critiquing layout…');
    try {
      const source = useEditorStore.getState().document;
      const result = await repairDesignVisually(source, browserVisualCritiqueEnvironment, { maxRounds: 3 });
      if (!result.ok) {
        setStatus('');
        setError(result.error ?? 'Visual critique could not repair this layout');
        return;
      }
      setFindings(result.finalAnalysis?.critique.findings ?? []);
      if (result.changed) {
        const opened = execute({ type: 'document.open', payload: { document: result.document } });
        if (!opened.ok) throw new Error(opened.error ?? 'Could not apply repaired document');
      }
      setStatus(`Visual critique passed in ${result.rounds} round${result.rounds === 1 ? '' : 's'} · ${result.appliedCommands.length} repair command${result.appliedCommands.length === 1 ? '' : 's'}${result.changed ? ' · undo once restores original' : ' · no changes needed'}`);
    } catch (cause) {
      setStatus('');
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="bulk-panel critique-panel">
      <h3>AI critique</h3>
      <p className="muted-copy">Offline preview critique trả findings gắn element ID và canonical repair commands. External LLM chỉ bật sau khi có quyết định/credentials.</p>
      {error && <p className="cloud-error">{error}</p>}
      {status && <p className="generation-status">{status}</p>}
      <div className="quick-row">
        <button className="mini-button" disabled={running} onClick={critiqueDesign}>Critique design</button>
        <button className="mini-button primary" disabled={running} onClick={() => { void repairVisually(); }}>{running ? 'Critiquing…' : 'Repair visually'}</button>
      </div>
      {findings.length > 0 && (
        <div className="critique-findings" aria-label="Critique findings">
          {findings.slice(0, 6).map((finding) => (
            <button key={finding.id} className={`critique-finding ${finding.severity}`} onClick={() => finding.elementId && selectElements([finding.elementId])}>
              <strong>{finding.code}</strong>
              <span>{finding.message}</span>
              <small>{finding.elementId ?? 'document'}{finding.suggestions.length ? ` · ${finding.suggestions.length} fix${finding.suggestions.length === 1 ? '' : 'es'}` : ' · manual review'}</small>
            </button>
          ))}
          {findings.length > 6 && <small>{findings.length - 6} more findings hidden</small>}
        </div>
      )}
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
      <Suspense fallback={null}><CloudSection /></Suspense>
      <Suspense fallback={null}><ShareSection /></Suspense>
      <Suspense fallback={null}><CollaborationSection /></Suspense>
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

type ExecuteCommand = (command: EditorCommand) => CommandResult;

function tokenReferenceValue(element: DesignElement, target: 'fill' | 'stroke' | 'color' | 'textStyle'): string {
  if (target === 'fill') return element.fillTokenId ?? '';
  if (target === 'stroke') return element.strokeTokenId ?? '';
  if (target === 'color') return element.colorTokenId ?? '';
  return element.textStyleTokenId ?? '';
}

function tokensForTarget(tokens: DesignToken[], target: 'fill' | 'stroke' | 'color' | 'textStyle'): DesignToken[] {
  return tokens.filter((token) => target === 'textStyle' ? token.type === 'textStyle' : token.type === 'color');
}

function TokenEditor({ document, execute }: { document: DesignDocument; execute: ExecuteCommand }) {
  const createToken = (type: 'color' | 'textStyle') => {
    const id = createId(type === 'color' ? 'color_token' : 'type_token');
    execute({
      type: 'token.upsert',
      payload: type === 'color'
        ? { id, type, name: 'New color token', value: '#6366F1' }
        : { id, type, name: 'New type token', value: { fontFamily: 'Inter', fontSize: 32, fontWeight: 700, lineHeight: 1.2, color: '#111827' } },
    });
  };

  return (
    <>
      <div className="quick-row">
        <button className="mini-button" onClick={() => createToken('color')}>New color token</button>
        <button className="mini-button" onClick={() => createToken('textStyle')}>New type token</button>
      </div>
      {!document.tokens.length && <p className="helper-text">Create reusable color/type tokens, then link them to the selected element.</p>}
      {document.tokens.map((token) => (
        <div className="token-row" key={token.id}>
          <div className="token-row-title">
            <strong title={token.id}>{token.name}</strong>
            <button className="tiny-icon" aria-label={`Delete token ${token.id}`} onClick={() => execute({ type: 'token.delete', payload: { id: token.id } })}>×</button>
          </div>
          <TextField label={`Token name ${token.id}`} value={token.name} onCommit={(name) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, name } })} />
          {token.type === 'color' ? (
            <ColorField label={`Token color ${token.id}`} value={token.value} onCommit={(value) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, value } })} />
          ) : (
            <>
              <div className="field-grid">
                <label className="field compact">
                  <span>Family</span>
                  <select aria-label={`Token family ${token.id}`} value={token.value.fontFamily} onChange={(event) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, value: { fontFamily: event.target.value } } })}>
                    <option value="Inter">Inter</option>
                    <option value="Arial">Arial</option>
                    <option value="Georgia">Georgia</option>
                    <option value="Courier New">Courier New</option>
                  </select>
                </label>
                <NumberField label={`Token size ${token.id}`} value={token.value.fontSize} min={4} onCommit={(fontSize) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, value: { fontSize } } })} />
              </div>
              <div className="field-grid">
                <NumberField label={`Token weight ${token.id}`} value={token.value.fontWeight} min={100} step={100} onCommit={(fontWeight) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, value: { fontWeight } } })} />
                <NumberField label={`Token line ${token.id}`} value={token.value.lineHeight} min={0.5} step={0.05} onCommit={(lineHeight) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, value: { lineHeight } } })} />
              </div>
              <ColorField label={`Token text color ${token.id}`} value={token.value.color ?? '#111827'} onCommit={(color) => execute({ type: 'token.upsert', payload: { id: token.id, type: token.type, value: { color } } })} />
            </>
          )}
        </div>
      ))}
    </>
  );
}

function TokenApplyControls({ element, tokens, execute }: { element: DesignElement; tokens: DesignToken[]; execute: ExecuteCommand }) {
  const paint = element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector' || element.type === 'layout';
  const targets: Array<{ target: 'fill' | 'stroke' | 'color' | 'textStyle'; label: string }> = [
    ...(paint ? [{ target: 'fill' as const, label: 'Fill token' }, { target: 'stroke' as const, label: 'Stroke token' }] : []),
    ...(element.type === 'text' ? [{ target: 'color' as const, label: 'Color token' }, { target: 'textStyle' as const, label: 'Text style token' }] : []),
  ];
  if (!targets.length) return <p className="helper-text">Images do not support token-linked paint yet.</p>;
  return (
    <>
      {targets.map(({ target, label }) => {
        const options = tokensForTarget(tokens, target);
        const value = tokenReferenceValue(element, target);
        return (
          <label className="field" key={target}>
            <span>{label}</span>
            <select
              aria-label={label}
              value={value}
              onChange={(event) => {
                const tokenId = event.target.value;
                if (tokenId) execute({ type: 'token.apply', payload: { id: element.id, tokenId, target } });
                else execute({ type: 'token.clear', payload: { id: element.id, target } });
              }}
            >
              <option value="">No token</option>
              {options.map((token) => <option key={token.id} value={token.id}>{token.name}</option>)}
            </select>
          </label>
        );
      })}
    </>
  );
}

function ComponentControls({ document, selected, selectedIds, execute, selectElements }: { document: DesignDocument; selected: DesignElement; selectedIds: string[]; execute: ExecuteCommand; selectElements: (ids: string[]) => void }) {
  const [renamingComponentId, setRenamingComponentId] = useState<string | undefined>(undefined);
  const [chosenNodeId, setChosenNodeId] = useState('');
  const selectedElements = selectedIds.map((id) => document.elements.find((element) => element.id === id)).filter((element): element is DesignElement => Boolean(element));
  const canCreate = selectedElements.length > 0 && selectedElements.every((element) => !element.componentId);
  const linkedComponent = selected.componentId ? document.components.find((component) => component.id === selected.componentId) : undefined;
  const masterNodeId = linkedComponent?.elements.some((node) => node.id === chosenNodeId) ? chosenNodeId : (selected.componentNodeId ?? linkedComponent?.elements[0]?.id ?? '');
  const masterNode = linkedComponent?.elements.find((node) => node.id === masterNodeId);
  const updateMaster = (patch: Record<string, unknown>) => {
    if (!linkedComponent || !masterNode) return;
    execute({ type: 'component.updateNode', payload: { componentId: linkedComponent.id, nodeId: masterNode.id, patch } });
  };
  const instantiate = (component: ComponentDefinition) => {
    const instanceCount = new Set(document.elements.filter((element) => element.componentId === component.id).map((element) => element.componentInstanceId)).size;
    const offset = 32 + instanceCount * 24;
    const result = execute({ type: 'component.instantiate', payload: { componentId: component.id, x: component.x + offset, y: component.y + offset } });
    const elements = (result.data as { elements?: DesignElement[] } | undefined)?.elements;
    if (result.ok && elements?.length) selectElements(elements.map((element) => element.id));
  };

  return (
    <>
      <div className="quick-row">
        <button
          className="mini-button primary"
          disabled={!canCreate}
          title="Create a reusable component from the current selection"
          onClick={() => execute({ type: 'component.create', payload: { name: `Component ${document.components.length + 1}`, elementIds: selectedIds } })}
        >Create component</button>
      </div>
      {linkedComponent && (
        <div className="component-instance-panel">
          <p className="helper-text">Instance of <strong>{linkedComponent.name}</strong>{selected.componentOverrides?.length ? ` · ${selected.componentOverrides.length} override fields` : ' · no overrides'}</p>
          {selected.componentOverrides?.length ? (
            <div className="override-chip-list" data-testid="override-chip-list">
              {selected.componentOverrides.filter((field) => {
                // Hide token-companion chips when their concrete parent field is also overridden —
                // they reset together, so a separate chip would be redundant noise.
                const companions: Record<string, string> = { fillTokenId: 'fill', strokeTokenId: 'stroke', colorTokenId: 'color' };
                const parent = companions[field];
                return !(parent && selected.componentOverrides?.includes(parent));
              }).map((field) => (
                <span key={field} className="override-chip" data-testid={`override-chip-${field}`}>
                  {field}
                  <button
                    type="button"
                    className="override-chip-reset"
                    aria-label={`Reset ${field} override`}
                    title={`Reset ${field} to the master value`}
                    onClick={() => execute({ type: 'component.resetOverrides', payload: { elementId: selected.id, fields: [field] } })}
                  >×</button>
                </span>
              ))}
              <button
                type="button"
                className="mini-button"
                data-testid="reset-all-overrides"
                onClick={() => execute({ type: 'component.resetOverrides', payload: { elementId: selected.id } })}
              >Reset all</button>
            </div>
          ) : undefined}
          <label className="field">
            <span>Master node</span>
            <select aria-label="Master node" value={masterNodeId} onChange={(event) => setChosenNodeId(event.target.value)}>
              {linkedComponent.elements.map((node) => <option key={node.id} value={node.id}>{node.name ?? node.id}</option>)}
            </select>
          </label>
          {masterNode?.type === 'text' && (
            <>
              <TextField label="Master content" value={masterNode.content} onCommit={(content) => updateMaster({ content })} />
              <div className="field-grid">
                <NumberField label="Master font" value={masterNode.fontSize} min={4} onCommit={(fontSize) => updateMaster({ fontSize })} />
                <NumberField label="Master weight" value={masterNode.fontWeight} min={100} step={100} onCommit={(fontWeight) => updateMaster({ fontWeight })} />
              </div>
              <ColorField label="Master text color" value={masterNode.color} onCommit={(color) => updateMaster({ color })} />
            </>
          )}
          {masterNode && (masterNode.type === 'rectangle' || masterNode.type === 'ellipse' || masterNode.type === 'line' || masterNode.type === 'vector' || masterNode.type === 'layout') && (
            <>
              <ColorField label="Master fill" value={masterNode.fill} onCommit={(fill) => updateMaster({ fill })} />
              <NumberField label="Master stroke" value={masterNode.strokeWidth} min={0} onCommit={(strokeWidth) => updateMaster({ strokeWidth })} />
            </>
          )}
          <button className="mini-button danger" onClick={() => execute({ type: 'component.detach', payload: { elementId: selected.id } })}>Detach instance</button>
        </div>
      )}
      {document.components.length > 0 && (
        <div className="component-list">
          <h4>Components</h4>
          {document.components.map((component) => (
            <div className="component-row" key={component.id}>
              <span title={component.id}>{component.name}</span>
              <small>{component.elements.length} nodes</small>
              <button className="mini-button" onClick={() => instantiate(component)}>Instantiate</button>
              <button
                className="mini-button"
                aria-label={`Rename ${component.name}`}
                title="Rename this component"
                onClick={() => setRenamingComponentId(component.id)}
              >✎</button>
              <button
                className="mini-button danger"
                aria-label={`Delete ${component.name}`}
                title="Delete this component definition — instances become plain editable elements"
                onClick={() => execute({ type: 'component.delete', payload: { componentId: component.id } })}
              >×</button>
              {renamingComponentId === component.id && (
                <input
                  aria-label="Component name"
                  defaultValue={component.name}
                  autoFocus
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setRenamingComponentId(undefined);
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                  }}
                  onBlur={(event) => {
                    const name = event.target.value.trim();
                    if (name && name !== component.name) {
                      execute({ type: 'component.update', payload: { componentId: component.id, name } });
                    }
                    setRenamingComponentId(undefined);
                  }}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function DesignSystemSection({ document, selected, selectedIds, execute, selectElements }: { document: DesignDocument; selected: DesignElement; selectedIds: string[]; execute: ExecuteCommand; selectElements: (ids: string[]) => void }) {
  return (
    <section className="design-system-panel">
      <h3>Design system</h3>
      <h4>Tokens</h4>
      <TokenEditor document={document} execute={execute} />
      <h4>Token links</h4>
      <TokenApplyControls element={selected} tokens={document.tokens} execute={execute} />
      <h4>Components</h4>
      <ComponentControls document={document} selected={selected} selectedIds={selectedIds} execute={execute} selectElements={selectElements} />
    </section>
  );
}

export function PropertiesPanel() {
  const document = useEditorStore((state) => state.document);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const updateElement = useEditorStore((state) => state.updateElement);
  const centerSelected = useEditorStore((state) => state.centerSelected);
  const reorderSelected = useEditorStore((state) => state.reorderSelected);
  const execute = useEditorStore((state) => state.execute);
  const transaction = useEditorStore((state) => state.transaction);
  const [autoLayoutError, setAutoLayoutError] = useState<string | undefined>(undefined);
  const selectElements = useEditorStore((state) => state.selectElements);
  const [styleSourceId, setStyleSourceId] = useState<string | null>(null);
  const [vectorEditorOpen, setVectorEditorOpen] = useState(false);
  const selected = document.elements.find((element) => element.id === selectedIds[0]);

  if (!selected) {
    return (
      <aside className="properties-panel">
        <CritiqueSection />
        <DocumentProperties />
      </aside>
    );
  }

  const update = (patch: Record<string, unknown>) => updateElement(selected.id, patch);

  return (
    <aside className="properties-panel">
      <CritiqueSection />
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
          {(() => {
            const selectedElements = selectedIds.map((id) => document.elements.find((element) => element.id === id)).filter((element): element is DesignElement => Boolean(element));
            const layoutSelections = selectedElements.filter((element) => element.type === 'layout');
            const existingLayout = layoutSelections.length === 1 ? layoutSelections[0] : undefined;
            // Layout frames are valid candidates too — selecting them nests one auto layout
            // inside another (#45); cycle prevention is enforced by the command layer.
            const childCandidates = selectedElements.filter((element) => element.id !== existingLayout?.id);
            const canApply = existingLayout ? childCandidates.length > 0 : childCandidates.length >= 2;
            return (
              <div className="quick-row">
                <button
                  className="mini-button primary"
                  disabled={!canApply}
                  title={existingLayout ? 'Add selected elements to this auto layout' : 'Create an auto-layout frame around the selection'}
                  onClick={() => {
                    if (!canApply) return;
                    if (existingLayout) {
                      const added = transaction('Add to auto layout', childCandidates.map((child) => ({ type: 'layout.addChild', payload: { id: existingLayout.id, childId: child.id } })));
                      if (added.ok) {
                        setAutoLayoutError(undefined);
                        selectElements([existingLayout.id]);
                      } else {
                        setAutoLayoutError(added.error ?? 'Could not add elements to auto layout');
                      }
                      return;
                    }
                    const result = execute({ type: 'layout.apply', payload: { childIds: childCandidates.map((element) => element.id), direction: 'vertical', padding: 20, gap: 12 } });
                    const layout = (result.data as { layout?: LayoutElement } | undefined)?.layout;
                    if (result.ok && layout) {
                      setAutoLayoutError(undefined);
                      selectElements([layout.id]);
                    } else if (!result.ok) {
                      setAutoLayoutError(result.error ?? 'Could not create auto layout');
                    }
                  }}
                >{existingLayout ? 'Add to layout' : 'Auto layout'}</button>
                {existingLayout && childCandidates.length > 0 && (
                  <button
                    className="mini-button"
                    title="Wrap the whole selection — including this layout frame — in a new parent auto layout (nesting)"
                    onClick={() => {
                      const result = execute({ type: 'layout.apply', payload: { childIds: selectedElements.map((element) => element.id), direction: 'vertical', padding: 20, gap: 12 } });
                      const layout = (result.data as { layout?: LayoutElement } | undefined)?.layout;
                      if (result.ok && layout) {
                        setAutoLayoutError(undefined);
                        selectElements([layout.id]);
                      } else if (!result.ok) {
                        setAutoLayoutError(result.error ?? 'Could not create nested auto layout');
                      }
                    }}
                  >Wrap in new layout</button>
                )}
                {autoLayoutError && <p className="helper-text error-text" data-testid="auto-layout-error" role="alert">{autoLayoutError}</p>}
              </div>
            );
          })()}
        </section>

        <DesignSystemSection document={document} selected={selected} selectedIds={selectedIds} execute={execute} selectElements={selectElements} />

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
          {['rectangle','ellipse','line','vector'].includes(selected.type) && <ShapeProperties element={selected as ShapeElement | VectorElement} update={update} />}
          {selected.type === 'vector' && (
            <>
              <label className="field compact checkbox-field">
                <span>Closed path</span>
                <input aria-label="Closed path" type="checkbox" checked={selected.closed} onChange={(event) => execute({ type: 'vector.setClosed', payload: { id: selected.id, closed: event.target.checked } })} />
              </label>
              <button className="mini-button" onClick={() => setVectorEditorOpen(true)}>Edit vector nodes</button>
              <p className="helper-text">Canvas: drag nodes directly. Click a node for Bézier handles; Delete removes the selected node; C toggles open/closed.</p>
            </>
          )}
          {selected.type === 'image' && <ImageProperties element={selected} update={update} />}
        </section>

        {selected.type === 'layout' && <LayoutProperties element={selected} update={update} />}
        {selected.type !== 'image' && (
          <section>
            <h3>Mask</h3>
            <MaskProperties element={selected} update={update} />
          </section>
        )}
        <ShadowProperties element={selected} update={update} />
        <AnimationProperties element={selected} update={update} />
        <SemanticProperties key={selected.id} element={selected} update={update} />
        <Suspense fallback={null}><CollaborationSection /></Suspense>
      </div>
      {selected.type === 'vector' && vectorEditorOpen && (
        <Suspense fallback={null}>
          <VectorNodeDialog element={selected} onClose={() => setVectorEditorOpen(false)} />
        </Suspense>
      )}
    </aside>
  );
}
