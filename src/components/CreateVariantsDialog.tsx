import { useMemo, useState } from 'react';
import type { FormatPreset } from '../editor/presets';
import { useEditorStore } from '../stores/editorStore';

interface CreateVariantsDialogProps {
  sourcePageId: string;
  onClose: () => void;
}

export function CreateVariantsDialog({ sourcePageId, onClose }: CreateVariantsDialogProps) {
  const execute = useEditorStore((state) => state.execute);
  const listResult = useMemo(() => execute({ type: 'preset.list', payload: {} }), [execute]);
  const presets = ((listResult.data as { presets?: FormatPreset[] } | undefined)?.presets ?? []) as FormatPreset[];
  const [selectedIds, setSelectedIds] = useState<string[]>(['x-post', 'facebook-cover']);
  const [error, setError] = useState('');

  const toggle = (presetId: string) => {
    setSelectedIds((current) => current.includes(presetId) ? current.filter((id) => id !== presetId) : [...current, presetId]);
  };

  const confirm = () => {
    const result = execute({ type: 'preset.createVariants', payload: { id: sourcePageId, presetIds: selectedIds } });
    if (!result.ok) {
      setError(result.error ?? 'Could not create variants');
      return;
    }
    onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="format-dialog" role="dialog" aria-modal="true" aria-label="Create format variants">
        <div className="format-dialog-header">
          <div>
            <h2>Create format variants</h2>
            <p>Copy this source page to multiple social presets in one undoable step.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close variant picker">×</button>
        </div>

        <div className="format-preset-grid variant-preset-grid" aria-label="Variant format presets">
          {presets.map((preset) => {
            const scale = Math.min(58 / preset.width, 58 / preset.height);
            const checked = selectedIds.includes(preset.id);
            return (
              <label key={preset.id} className={`format-preset-card variant-preset-card${checked ? ' selected' : ''}`}>
                <input type="checkbox" checked={checked} onChange={() => toggle(preset.id)} aria-label={`Select ${preset.name}`} />
                <span className="format-mini-frame" style={{ width: Math.max(18, preset.width * scale), height: Math.max(18, preset.height * scale) }} />
                <strong>{preset.name}</strong>
                <span>{preset.width} × {preset.height} · {preset.aspectRatio}</span>
              </label>
            );
          })}
        </div>

        <p className="muted-copy">The source page stays unchanged. Copied images keep their aspect ratio, and crop fields remain editable independently on each variant. Undo once removes the whole batch.</p>
        {error && <div className="format-error" role="alert">{error}</div>}
        <div className="format-actions">
          <button className="tool-button" onClick={onClose}>Cancel</button>
          <button className="tool-button primary-action" onClick={confirm} disabled={!selectedIds.length}>Create {selectedIds.length || ''} variants</button>
        </div>
      </div>
    </div>
  );
}
