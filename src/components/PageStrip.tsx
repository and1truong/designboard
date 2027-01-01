import { lazy, Suspense, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { getActivePageId, getPageElements, getPageFrame, type DesignDocument, type DesignPage } from '../editor/models/document';
import { useEditorStore } from '../stores/editorStore';

const FormatPresetDialog = lazy(() => import('./FormatPresetDialog').then((module) => ({ default: module.FormatPresetDialog })));

const THUMBNAIL_MAX_WIDTH = 86;
const THUMBNAIL_MAX_HEIGHT = 126;
const thumbnailCache = new Map<string, string>();

function assetFingerprint(dataUrl: string): string {
  return `${dataUrl.length}:${dataUrl.slice(0, 48)}:${dataUrl.slice(-48)}`;
}

function thumbnailKey(document: DesignDocument, page: DesignPage): string {
  return JSON.stringify({
    page,
    background: document.background,
    width: document.width,
    height: document.height,
    elements: getPageElements(document, page.id),
    assets: document.assets.map((asset) => [asset.id, asset.width, asset.height, asset.mimeType, assetFingerprint(asset.dataUrl)]),
  });
}

function rememberThumbnail(key: string, dataUrl: string): void {
  if (thumbnailCache.size >= 80) {
    const oldest = thumbnailCache.keys().next().value;
    if (oldest) thumbnailCache.delete(oldest);
  }
  thumbnailCache.set(key, dataUrl);
}

export function PageThumbnail({ document, page }: { document: DesignDocument; page: DesignPage }) {
  const frame = getPageFrame(document, page.id);
  const scale = Math.min(THUMBNAIL_MAX_WIDTH / frame.width, THUMBNAIL_MAX_HEIGHT / frame.height);
  const width = Math.max(24, frame.width * scale);
  const height = Math.max(24, frame.height * scale);
  const key = thumbnailKey(document, page);
  const [renderedThumbnail, setRenderedThumbnail] = useState<{ key: string; dataUrl: string } | undefined>();
  const dataUrl = thumbnailCache.get(key) ?? (renderedThumbnail?.key === key ? renderedThumbnail.dataUrl : undefined);

  useEffect(() => {
    if (thumbnailCache.has(key)) return;
    let cancelled = false;
    void (window.document.fonts?.ready ?? Promise.resolve())
      .then(() => import('../editor/services/ExportService'))
      .then(({ exportService }) => exportService.render(document, 'png', scale, page.id))
      .then((rendered) => {
        rememberThumbnail(key, rendered);
        if (!cancelled) setRenderedThumbnail({ key, dataUrl: rendered });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [document, key, page.id, scale]);

  return (
    <div
      className="page-thumbnail"
      style={{ width, height, background: frame.background }}
      aria-hidden="true"
    >
      {dataUrl && <img className="page-thumb-render" src={dataUrl} alt="" draggable={false} />}
    </div>
  );
}

export function PageStrip() {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const [draggingPageId, setDraggingPageId] = useState<string | undefined>();
  const [formatDialogOpen, setFormatDialogOpen] = useState(false);
  const activePageId = getActivePageId(document);

  return (
    <div className="page-strip" aria-label="Pages">
      {document.pages.map((page, index) => {
        const frame = getPageFrame(document, page.id);
        return (
          <div
            key={page.id}
            data-page-id={page.id}
            className={`page-card ${page.id === activePageId ? 'active' : ''} ${draggingPageId === page.id ? 'dragging' : ''}`}
            role="button"
            tabIndex={0}
            draggable
            aria-label={`Select ${page.name}`}
            onClick={() => execute({ type: 'page.select', payload: { id: page.id } })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                execute({ type: 'page.select', payload: { id: page.id } });
              }
            }}
            onDragStart={(event) => {
              setDraggingPageId(page.id);
              event.dataTransfer.setData('text/wriven-page-id', page.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={() => setDraggingPageId(undefined)}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }}
            onDrop={(event) => {
              event.preventDefault();
              const draggedId = event.dataTransfer.getData('text/wriven-page-id') || draggingPageId;
              setDraggingPageId(undefined);
              if (draggedId && draggedId !== page.id) {
                execute({ type: 'page.reorder', payload: { id: draggedId, index } });
              }
            }}
          >
            <PageThumbnail document={document} page={page} />
            <div className="page-card-meta">
              <strong title={page.name}>{index + 1}. {page.name}</strong>
              <span>{frame.width} × {frame.height}</span>
            </div>
          </div>
        );
      })}
      <button
        className="page-add-card"
        title="Create page"
        onClick={() => setFormatDialogOpen(true)}
      ><Plus size={16} /> Page</button>
      {formatDialogOpen && <Suspense fallback={null}><FormatPresetDialog mode="add-page" onClose={() => setFormatDialogOpen(false)} onApply={(selection) => execute({ type: 'preset.addPage', payload: { ...selection } as Record<string, unknown> })} /></Suspense>}
    </div>
  );
}
