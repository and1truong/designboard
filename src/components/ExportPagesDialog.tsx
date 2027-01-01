import { useState } from 'react';
import { getActivePageId, getPageFrame } from '../editor/models/document';
import type { ExportFormat } from '../editor/services/ExportService';
import { useEditorStore } from '../stores/editorStore';
import { PageThumbnail } from './PageStrip';

type ExportMode = 'current' | 'all' | 'selected';

export function ExportPagesDialog({ onClose }: { onClose: () => void }) {
  const document = useEditorStore((state) => state.document);
  const exportPagesZip = useEditorStore((state) => state.exportPagesZip);
  const validateDesign = useEditorStore((state) => state.validateDesign);
  const activePageId = getActivePageId(document);
  const [mode, setMode] = useState<ExportMode>('all');
  const [format, setFormat] = useState<ExportFormat>('png');
  const [scale, setScale] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([activePageId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const validation = validateDesign();
  const warningCount = validation.issues.filter((issue) => issue.code === 'TEXT_OVERFLOW' || issue.code === 'OUTSIDE_SAFE_AREA').length;

  const toggle = (pageId: string) => {
    setSelectedIds((current) => current.includes(pageId) ? current.filter((id) => id !== pageId) : [...current, pageId]);
  };

  const exportIds = mode === 'all' ? undefined : mode === 'current' ? [activePageId] : selectedIds;
  const disabled = busy || (mode === 'selected' && !selectedIds.length);

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await exportPagesZip(format, scale, exportIds);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="format-dialog export-pages-dialog" role="dialog" aria-modal="true" aria-label="Export pages ZIP">
        <div className="format-dialog-header">
          <div>
            <h2>Export pages</h2>
            <p>Preview pages and download ordered PNG/JPEG files in one ZIP.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close export pages dialog">×</button>
        </div>

        <div className="export-options-row">
          <label>Scope
            <select value={mode} onChange={(event) => setMode(event.target.value as ExportMode)} aria-label="Export scope">
              <option value="current">Current page</option>
              <option value="all">All pages</option>
              <option value="selected">Selected pages</option>
            </select>
          </label>
          <label>Format
            <select value={format} onChange={(event) => setFormat(event.target.value as ExportFormat)} aria-label="ZIP image format">
              <option value="png">PNG</option>
              <option value="jpeg">JPEG</option>
            </select>
          </label>
          <label>Scale
            <select value={scale} onChange={(event) => setScale(Number(event.target.value))} aria-label="ZIP export scale">
              <option value={1}>1x</option>
              <option value={2}>2x</option>
              <option value={3}>3x</option>
            </select>
          </label>
        </div>

        {warningCount > 0 && <div className="export-warning" role="status">{warningCount} text overflow / safe-area warning{warningCount === 1 ? '' : 's'} need review before publishing.</div>}

        <div className="export-page-grid" aria-label="Page export previews">
          {document.pages.map((page, index) => {
            const frame = getPageFrame(document, page.id);
            const checked = mode === 'all' || (mode === 'current' ? page.id === activePageId : selectedIds.includes(page.id));
            return (
              <label key={page.id} className={`export-page-card${checked ? ' selected' : ''}`} data-page-id={page.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={mode !== 'selected'}
                  onChange={() => toggle(page.id)}
                  aria-label={`Export ${page.name}`}
                />
                <PageThumbnail document={document} page={page} />
                <strong>{index + 1}. {page.name}</strong>
                <span>{frame.width} × {frame.height}</span>
              </label>
            );
          })}
        </div>

        {error && <div className="format-error" role="alert">{error}</div>}
        <div className="format-actions">
          <button className="tool-button" onClick={onClose}>Cancel</button>
          <button className="tool-button primary-action" onClick={() => void confirm()} disabled={disabled}>{busy ? 'Exporting…' : 'Download ZIP'}</button>
        </div>
      </div>
    </div>
  );
}
