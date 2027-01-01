import { createId, createUniqueId, getActivePageId, type ComponentDefinition, type DesignDocument, type DesignElement, type ElementPatch } from './document';
import { remapLayoutChildIds } from './autoLayout';
import { TEXT_STYLE_TOKEN_FIELDS } from './designTokens';

export const COMPONENT_PROPAGATED_FIELDS = [
  'name', 'role', 'description', 'tags',
  'content', 'fontFamily', 'fontSize', 'fontWeight', 'color', 'align', 'lineHeight', 'fontStyle', 'underline', 'letterSpacing', 'styleRanges',
  'fill', 'fillOpacity', 'gradient', 'stroke', 'strokeWidth', 'strokeOpacity', 'radius',
  'assetId', 'cropX', 'cropY', 'cropWidth', 'cropHeight', 'panX', 'panY', 'mask', 'adjustments',
  'points', 'closed', 'direction', 'padding', 'gap', 'justify', 'align',
  'x', 'y', 'width', 'height', 'rotation', 'flipX', 'flipY', 'opacity', 'shadow', 'animation', 'visible', 'locked',
  'fillTokenId', 'strokeTokenId', 'colorTokenId', 'textStyleTokenId',
] as const;

const propagated = new Set<string>(COMPONENT_PROPAGATED_FIELDS);

function cloneValue<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

function assignField(element: DesignElement, key: string, value: unknown): void {
  const target = element as unknown as Record<string, unknown>;
  if (value === undefined) delete target[key];
  else target[key] = cloneValue(value);
}

function masterNode(document: DesignDocument, element: DesignElement): DesignElement | undefined {
  if (!element.componentId || !element.componentNodeId) return undefined;
  return document.components.find((component) => component.id === element.componentId)?.elements.find((node) => node.id === element.componentNodeId);
}

export function normalizeComponentOverrides(input: readonly string[] | undefined): string[] | undefined {
  const values = [...new Set((input ?? []).filter((key) => propagated.has(key)))];
  return values.length ? values : undefined;
}

export function componentOverrideKeysForPatch(patch: ElementPatch | Record<string, unknown>): string[] {
  const keys = new Set<string>();
  for (const key of Object.keys(patch)) {
    if (propagated.has(key)) keys.add(key);
  }
  if ('fill' in patch) keys.add('fillTokenId');
  if ('fillTokenId' in patch) {
    keys.add('fillTokenId');
    keys.add('fill');
  }
  if ('stroke' in patch) keys.add('strokeTokenId');
  if ('strokeTokenId' in patch) {
    keys.add('strokeTokenId');
    keys.add('stroke');
  }
  if ('color' in patch) keys.add('colorTokenId');
  if ('colorTokenId' in patch) {
    keys.add('colorTokenId');
    keys.add('color');
  }
  if (TEXT_STYLE_TOKEN_FIELDS.some((key) => key in patch)) keys.add('textStyleTokenId');
  if ('textStyleTokenId' in patch) {
    keys.add('textStyleTokenId');
    for (const key of TEXT_STYLE_TOKEN_FIELDS) keys.add(key);
  }
  return [...keys].filter((key) => propagated.has(key));
}

export function markComponentOverrides(element: DesignElement, patch: ElementPatch | Record<string, unknown>): void {
  if (!element.componentId) return;
  const additions = componentOverrideKeysForPatch(patch);
  if (!additions.length) return;
  element.componentOverrides = normalizeComponentOverrides([...(element.componentOverrides ?? []), ...additions]);
}

export function applyComponentPatches(document: DesignDocument): void {
  if (!document.components.length) return;
  for (const element of document.elements) {
    if (!element.componentId || !element.componentNodeId) continue;
    const component = document.components.find((item) => item.id === element.componentId);
    const master = component?.elements.find((node) => node.id === element.componentNodeId);
    if (!component || !master) continue;
    const overrides = new Set(element.componentOverrides ?? []);
    for (const key of COMPONENT_PROPAGATED_FIELDS) {
      if (key === 'x' || key === 'y') continue;
      if (overrides.has(key)) continue;
      assignField(element, key, (master as unknown as Record<string, unknown>)[key]);
    }
    // Arrangement propagation: master-internal layout offsets propagate relative to the
    // instance's own placement anchor, so rearranging master nodes never shifts the whole
    // instance. Uniform movement of every master node is a no-op because component bounds
    // origin moves with it. Legacy instances without anchors capture their current
    // arrangement as the anchor on first propagation.
    const relX = master.x - component.x;
    const relY = master.y - component.y;
    if (element.componentOriginX === undefined) element.componentOriginX = element.x - relX;
    if (element.componentOriginY === undefined) element.componentOriginY = element.y - relY;
    if (!overrides.has('x')) assignField(element, 'x', element.componentOriginX + relX);
    if (!overrides.has('y')) assignField(element, 'y', element.componentOriginY + relY);
    element.componentOverrides = normalizeComponentOverrides(element.componentOverrides);
  }
}

function stripComponentMetadata(element: DesignElement): void {
  delete element.componentId;
  delete element.componentNodeId;
  delete element.componentInstanceId;
  delete element.componentOverrides;
  delete element.componentOriginX;
  delete element.componentOriginY;
}

export function refreshComponentDefinitionBounds(component: ComponentDefinition): void {
  const minX = Math.min(...component.elements.map((element) => element.x));
  const minY = Math.min(...component.elements.map((element) => element.y));
  const maxX = Math.max(...component.elements.map((element) => element.x + element.width));
  const maxY = Math.max(...component.elements.map((element) => element.y + element.height));
  component.x = minX;
  component.y = minY;
  component.width = Math.max(0, maxX - minX);
  component.height = Math.max(0, maxY - minY);
}

export function createComponentDefinition(document: DesignDocument, elementIds: readonly string[], id = createId('component'), name = 'Component'): { definition: ComponentDefinition; instanceId: string; elements: DesignElement[] } {
  if (!elementIds.length) throw new Error('component.create requires at least one source element');
  const uniqueIds = [...new Set(elementIds)];
  const sources = uniqueIds.map((elementId) => {
    const element = document.elements.find((item) => item.id === elementId);
    if (!element) throw new Error(`Element not found: ${elementId}`);
    if (element.componentId) throw new Error(`Component source element ${elementId} is already linked to component ${element.componentId}`);
    return element;
  });
  const pageIds = new Set(sources.map((element) => element.pageId ?? getActivePageId(document)));
  if (pageIds.size !== 1) throw new Error('Component source elements must be on the same page');
  const selected = new Set(sources.map((element) => element.id));
  const layouts = sources.filter((element) => element.type === 'layout');
  for (const layout of layouts) {
    if (layout.type !== 'layout') continue;
    for (const child of layout.children) {
      if (!selected.has(child.id)) throw new Error(`Component source layout ${layout.id} requires child ${child.id} in the same selection`);
    }
  }
  for (const element of sources) {
    if (element.type === 'layout') continue;
    const owner = document.elements.find((candidate) => candidate.type === 'layout' && candidate.children.some((child) => child.id === element.id));
    if (owner && !selected.has(owner.id)) throw new Error(`Component source element ${element.id} requires its auto-layout container ${owner.id}`);
  }

  const nodes = sources.map((source) => {
    const node = structuredClone(source);
    stripComponentMetadata(node);
    delete node.pageId;
    return node;
  });
  const definition: ComponentDefinition = {
    id,
    name,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    elements: nodes,
  };
  refreshComponentDefinitionBounds(definition);
  return { definition, instanceId: createId('component_instance'), elements: sources };
}

export function linkComponentInstance(elements: readonly DesignElement[], componentId: string, instanceId: string): void {
  for (const element of elements) {
    element.componentId = componentId;
    element.componentNodeId = element.id;
    element.componentInstanceId = instanceId;
    delete element.componentOverrides;
  }
}

export function instantiateComponent(document: DesignDocument, component: ComponentDefinition, options: { pageId?: string; x?: number; y?: number } = {}): DesignElement[] {
  const instanceId = createId('component_instance');
  const taken = new Set(document.elements.map((element) => element.id));
  const idMap = new Map<string, string>();
  const groupMap = new Map<string, string>();
  const dx = (options.x ?? component.x) - component.x;
  const dy = (options.y ?? component.y) - component.y;
  const copies = component.elements.map((node) => {
    const copy = structuredClone(node);
    const nextId = createUniqueId(node.type, taken);
    taken.add(nextId);
    idMap.set(node.id, nextId);
    copy.id = nextId;
    copy.x += dx;
    copy.y += dy;
    copy.pageId = options.pageId ?? getActivePageId(document);
    copy.componentId = component.id;
    copy.componentNodeId = node.id;
    copy.componentInstanceId = instanceId;
    copy.componentOriginX = options.x ?? component.x;
    copy.componentOriginY = options.y ?? component.y;
    delete copy.componentOverrides;
    if (copy.groupId) {
      const nextGroup = groupMap.get(copy.groupId) ?? createId('group');
      groupMap.set(copy.groupId, nextGroup);
      copy.groupId = nextGroup;
    }
    return copy;
  });
  remapLayoutChildIds(copies, idMap);
  return copies;
}

export function detachComponentInstance(document: DesignDocument, instanceId: string): string[] {
  const detached: string[] = [];
  for (const element of document.elements) {
    if (element.componentInstanceId !== instanceId) continue;
    stripComponentMetadata(element);
    detached.push(element.id);
  }
  if (!detached.length) throw new Error(`Component instance not found: ${instanceId}`);
  return detached;
}

export function remapComponentInstanceIds(elements: DesignElement[]): void {
  const ids = new Map<string, string>();
  for (const element of elements) {
    if (!element.componentInstanceId) continue;
    const next = ids.get(element.componentInstanceId) ?? createId('component_instance');
    ids.set(element.componentInstanceId, next);
    element.componentInstanceId = next;
  }
}

export function componentForElement(document: DesignDocument, element: DesignElement): ComponentDefinition | undefined {
  return element.componentId ? document.components.find((component) => component.id === element.componentId) : undefined;
}
