import { useState, type CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { getActivePageId, getPageElements, getPageFrame, type DesignDocument, type DesignElement, type DesignPage } from '../editor/models/document';
import { useEditorStore } from '../stores/editorStore';

const THUMBNAIL_MAX_WIDTH = 86;
const THUMBNAIL_MAX_HEIGHT = 126;

function elementThumbStyle(element: DesignElement, scale: number): CSSProperties {
  return {
    left: element.x * scale,
    top: element.y * scale,
    width: Math.max(1, element.width * scale),
    height: Math.max(1, element.height * scale),
    opacity: element.opacity,
  };
}

function PageThumbnail({ document, page }: { document: DesignDocument; page: DesignPage }) {
  const frame = getPageFrame(document, page.id);
  const scale = Math.min(THUMBNAIL_MAX_WIDTH / frame.width, THUMBNAIL_MAX_HEIGHT / frame.height);
  const width = Math.max(24, frame.width * scale);
  const height = Math.max(24, frame.height * scale);
  const elements = getPageElements(document, page.id).filter((element) => element.visible);

  return (
    <div
      className="page-thumbnail"
      style={{ width, height, background: frame.background }}
      aria-hidden="true"
    >
      {elements.map((element, zIndex) => {
        const style = { ...elementThumbStyle(element, scale), zIndex };
        if (element.type === 'text') {
          return (
            <div
              key={element.id}
              className="page-thumb-element page-thumb-text"
              style={{
                ...style,
                color: element.color,
                fontSize: Math.max(3, element.fontSize * scale),
                fontWeight: element.fontWeight,
                fontStyle: element.fontStyle,
                textDecoration: element.underline ? 'underline' : undefined,
                textAlign: element.align,
                lineHeight: element.lineHeight,
              }}
            >{element.content.split('\n')[0]}</div>
          );
        }
        if (element.type === 'image') {
          const asset = document.assets.find((item) => item.id === element.assetId);
          if (!asset) return null;
          return (
            <img
              key={element.id}
              className="page-thumb-element page-thumb-image"
              style={{ ...style, borderRadius: element.mask?.type === 'ellipse' ? '50%' : (element.mask?.radius ?? 0) * scale }}
              src={asset.dataUrl}
              alt=""
              draggable={false}
            />
          );
        }
        return (
          <div
            key={element.id}
            className="page-thumb-element page-thumb-shape"
            style={{
              ...style,
              background: element.fill,
              borderRadius: element.type === 'ellipse' ? '50%' : element.radius * scale,
              border: element.strokeWidth > 0 ? `${Math.max(0.5, element.strokeWidth * scale)}px solid ${element.stroke}` : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

export function PageStrip() {
  const document = useEditorStore((state) => state.document);
  const execute = useEditorStore((state) => state.execute);
  const [draggingPageId, setDraggingPageId] = useState<string | undefined>();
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
        onClick={() => execute({ type: 'page.add', payload: {} })}
      ><Plus size={16} /> Page</button>
    </div>
  );
}
