import { useMemo, useState } from 'react';
import type { FormatPreset } from '../editor/presets';
import { templateLabels, type TemplateId } from '../editor/templates';
import { useEditorStore } from '../stores/editorStore';

export type FormatPresetDialogMode = 'document' | 'add-page' | 'duplicate-page';

export interface FormatPresetSelection {
  presetId?: string;
  width?: number;
  height?: number;
  template?: TemplateId;
}

interface FormatPresetDialogProps {
  mode: FormatPresetDialogMode;
  onApply: (selection: FormatPresetSelection) => { ok: boolean; error?: string };
  onClose: () => void;
}

const templateEntries = Object.entries(templateLabels) as Array<[TemplateId, string]>;

function modeCopy(mode: FormatPresetDialogMode): { title: string; confirm: string } {
  if (mode === 'document') return { title: 'Create document', confirm: 'Create document' };
  if (mode === 'add-page') return { title: 'Create page', confirm: 'Add page' };
  return { title: 'Duplicate to format', confirm: 'Duplicate page' };
}

function aspectRatio(width: number, height: number): string {
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
  const divisor = gcd(Math.round(width), Math.round(height)) || 1;
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}

export function FormatPresetDialog({ mode, onApply, onClose }: FormatPresetDialogProps) {
  const execute = useEditorStore((state) => state.execute);
  const copy = modeCopy(mode);
  const listResult = useMemo(() => execute({ type: 'preset.list', payload: {} }), [execute]);
  const presets = ((listResult.data as { presets?: FormatPreset[] } | undefined)?.presets ?? []) as FormatPreset[];
  const [presetId, setPresetId] = useState('instagram-square');
  const [customWidth, setCustomWidth] = useState(1080);
  const [customHeight, setCustomHeight] = useState(1080);
  const [template, setTemplate] = useState<TemplateId>('blank');
  const [error, setError] = useState('');
  const selectedPreset = presets.find((preset) => preset.id === presetId);
  const custom = presetId === 'custom';
  const width = custom ? customWidth : selectedPreset?.width ?? 1080;
  const height = custom ? customHeight : selectedPreset?.height ?? 1080;
  const previewScale = Math.min(112 / width, 112 / height);
  const previewWidth = Math.max(22, width * previewScale);
  const previewHeight = Math.max(22, height * previewScale);

  const confirm = () => {
    const selection: FormatPresetSelection = custom
      ? { width: Math.round(customWidth), height: Math.round(customHeight), template }
      : { presetId, template };
    const result = onApply(selection);
    if (!result.ok) {
      setError(result.error ?? 'Could not apply format');
      return;
    }
    onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="format-dialog" role="dialog" aria-modal="true" aria-label={copy.title}>
        <div className="format-dialog-header">
          <div>
            <h2>{copy.title}</h2>
            <p>Choose a social format, custom size, and editable starter layout.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close format picker">×</button>
        </div>

        <div className="format-dialog-body">
          <div className="format-preset-grid" aria-label="Format presets">
            {presets.map((preset) => {
              const scale = Math.min(58 / preset.width, 58 / preset.height);
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`format-preset-card${presetId === preset.id ? ' selected' : ''}`}
                  onClick={() => setPresetId(preset.id)}
                >
                  <span className="format-mini-frame" style={{ width: Math.max(18, preset.width * scale), height: Math.max(18, preset.height * scale) }} />
                  <strong>{preset.name}</strong>
                  <span>{preset.width} × {preset.height} · {preset.aspectRatio}</span>
                </button>
              );
            })}
            <button type="button" className={`format-preset-card${custom ? ' selected' : ''}`} onClick={() => setPresetId('custom')}>
              <span className="format-mini-frame custom">Aa</span>
              <strong>Custom size</strong>
              <span>{customWidth} × {customHeight} · {aspectRatio(customWidth, customHeight)}</span>
            </button>
          </div>

          <div className="format-preview-panel">
            <div className="format-preview-stage">
              <div className="format-preview-frame" style={{ width: previewWidth, height: previewHeight }}>
                <span className="preview-image-placeholder" />
                <span className="preview-text-line" />
                <span className="preview-text-line short" />
                {selectedPreset?.safeArea && !custom && (
                                  <span
                    className="preview-safe-area"
                    style={{
                      left: `${(selectedPreset.safeArea.x / selectedPreset.width) * 100}%`,
                      top: `${(selectedPreset.safeArea.y / selectedPreset.height) * 100}%`,
                      width: `${(selectedPreset.safeArea.width / selectedPreset.width) * 100}%`,
                      height: `${(selectedPreset.safeArea.height / selectedPreset.height) * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
            <div className="format-preview-meta">
              <strong>{custom ? 'Custom size' : selectedPreset?.name ?? 'Format'}</strong>
              <span>{width} × {height} px · {custom ? aspectRatio(width, height) : selectedPreset?.aspectRatio}</span>
              {selectedPreset?.safeArea && !custom && <span className="safe-area-note">Editor-only safe area: {selectedPreset.safeArea.label}</span>}
            </div>

            {custom && (
              <div className="format-custom-fields">
                <label>Custom width<input type="number" min={1} max={4096} value={customWidth} onChange={(event) => setCustomWidth(Number(event.target.value))} /></label>
                <label>Custom height<input type="number" min={1} max={4096} value={customHeight} onChange={(event) => setCustomHeight(Number(event.target.value))} /></label>
              </div>
            )}

            {mode !== 'duplicate-page' && (
              <label className="format-template-label">Layout template
                <select value={template} onChange={(event) => setTemplate(event.target.value as TemplateId)} aria-label="Layout template">
                  {templateEntries.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            )}
            {mode === 'duplicate-page' && <p className="muted-copy">Content is copied, independently remapped, uniformly scaled, and centered in the new frame.</p>}
          </div>
        </div>

        {error && <div className="format-error" role="alert">{error}</div>}
        <div className="format-actions">
          <button className="tool-button" onClick={onClose}>Cancel</button>
          <button className="tool-button primary-action" onClick={confirm}>{copy.confirm}</button>
        </div>
      </div>
    </div>
  );
}
