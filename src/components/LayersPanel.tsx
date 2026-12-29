import { ChevronDown, ChevronUp, Eye, EyeOff, Lock, Unlock } from 'lucide-react';
import { getPageElements, type DesignElement } from '../editor/models/document';
import { useEditorStore } from '../stores/editorStore';

function labelFor(element: DesignElement): string {
  if (element.name) return element.name;
  if (element.type === 'text') return element.content.slice(0, 28) || 'Text';
  return element.type[0].toUpperCase() + element.type.slice(1);
}

export function LayersPanel() {
  const document = useEditorStore((state) => state.document);
  const elements = getPageElements(document);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const selectElements = useEditorStore((state) => state.selectElements);
  const updateElement = useEditorStore((state) => state.updateElement);
  const execute = useEditorStore((state) => state.execute);
  const reversed = [...elements].reverse();

  if (!elements.length) {
    return <div className="empty-panel">Chưa có layer nào. Thêm text, shape hoặc image để bắt đầu.</div>;
  }

  return (
    <div className="layers-list">
      {reversed.map((element) => {
        const selected = selectedIds.includes(element.id);
        return (
          <div
            key={element.id}
            className={`layer-row ${selected ? 'selected' : ''} ${element.visible ? '' : 'hidden-layer'}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey) {
                selectElements(selected ? selectedIds.filter((id) => id !== element.id) : [...selectedIds, element.id]);
              } else {
                selectElements([element.id]);
              }
            }}
          >
            <div className="layer-label">
              <span className={`layer-type type-${element.type}`}>{element.type.slice(0, 1).toUpperCase()}</span>
              <span className="layer-name" title={labelFor(element)}>{labelFor(element)}</span>
              {element.groupId && <span className="group-badge" title={`Group ${element.groupId}`}>G</span>}
            </div>
            <div className="layer-actions" onClick={(event) => event.stopPropagation()}>
              <button
                className="tiny-icon"
                title="Bring forward"
                onClick={() => execute({ type: 'layer.forward', payload: { id: element.id } })}
              ><ChevronUp size={13} /></button>
              <button
                className="tiny-icon"
                title="Send backward"
                onClick={() => execute({ type: 'layer.backward', payload: { id: element.id } })}
              ><ChevronDown size={13} /></button>
              <button
                className="tiny-icon"
                title={element.visible ? 'Hide layer' : 'Show layer'}
                onClick={() => updateElement(element.id, { visible: !element.visible })}
              >{element.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
              <button
                className="tiny-icon"
                title={element.locked ? 'Unlock layer' : 'Lock layer'}
                onClick={() => updateElement(element.id, { locked: !element.locked })}
              >{element.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
