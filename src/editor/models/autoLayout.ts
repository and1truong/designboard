import type { DesignDocument, DesignElement, LayoutChild, LayoutElement, LayoutPadding } from './document';

export type LayoutChildInput = string | {
  id: string;
  mainAxis?: 'fixed' | 'fill';
  crossAxis?: 'start' | 'center' | 'end' | 'stretch';
};

export interface LayoutPatch {
  x: number;
  y: number;
  width: number;
  height: number;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizeLayoutChildren(input: readonly LayoutChildInput[]): LayoutChild[] {
  return input.map((item) => {
    if (typeof item === 'string') return { id: item, mainAxis: 'fixed' as const };
    return {
      id: String(item.id),
      mainAxis: item.mainAxis ?? 'fixed',
      ...(item.crossAxis ? { crossAxis: item.crossAxis } : {}),
    };
  });
}

export function layoutForChild(document: Pick<DesignDocument, 'elements'>, childId: string): LayoutElement | undefined {
  return document.elements.find((element): element is LayoutElement => element.type === 'layout' && element.children.some((child) => child.id === childId));
}

export function layoutContainsDeep(document: Pick<DesignDocument, 'elements'>, rootLayoutId: string, targetId: string): boolean {
  const byId = new Map(document.elements.map((element) => [element.id, element]));
  const queue = [rootLayoutId];
  const seen = new Set<string>();
  while (queue.length) {
    const current = queue.shift() as string;
    if (seen.has(current)) continue;
    seen.add(current);
    const element = byId.get(current);
    if (!element || element.type !== 'layout') continue;
    for (const child of element.children) {
      if (child.id === targetId) return true;
      queue.push(child.id);
    }
  }
  return false;
}

export function validateLayoutChildSelection(document: Pick<DesignDocument, 'elements'>, childIds: readonly string[], pageId?: string, existingLayoutId?: string): DesignElement[] {
  const unique = [...new Set(childIds.map(String))];
  if (!unique.length) throw new Error('Auto layout requires at least one child element');
  const byId = new Map(document.elements.map((element) => [element.id, element]));
  const children = unique.map((childId) => {
    const child = byId.get(childId);
    if (!child) throw new Error(`Element not found: ${childId}`);
    if (child.groupId) throw new Error(`Element ${childId} belongs to group ${child.groupId}; ungroup it before adding it to an auto layout`);
    if (child.type === 'layout' && existingLayoutId) {
      if (childId === existingLayoutId) throw new Error(`Auto layout ${existingLayoutId} cannot contain itself`);
      if (layoutContainsDeep(document, childId, existingLayoutId)) {
        throw new Error(`Auto layout ${existingLayoutId} is already nested inside ${childId}; adding it would create a cycle`);
      }
    }
    const owner = layoutForChild(document, childId);
    if (owner && owner.id !== existingLayoutId) throw new Error(`Element ${childId} already belongs to auto layout ${owner.id}`);
    if (pageId && child.pageId !== pageId) throw new Error(`Auto layout child ${childId} must be on the same page as its container`);
    return child;
  });
  return children;
}

export function autoLayoutFrameForChildren(children: readonly DesignElement[], direction: LayoutElement['direction'], padding: LayoutPadding, gap: number): { x: number; y: number; width: number; height: number } {
  const minX = Math.min(...children.map((child) => child.x));
  const minY = Math.min(...children.map((child) => child.y));
  const maxMain = children.reduce((sum, child) => sum + (direction === 'vertical' ? child.height : child.width), 0) + Math.max(0, children.length - 1) * gap;
  const maxCross = Math.max(...children.map((child) => direction === 'vertical' ? child.width : child.height));
  return {
    x: round(minX - padding.left),
    y: round(minY - padding.top),
    width: round(direction === 'vertical' ? maxCross + padding.left + padding.right : maxMain + padding.left + padding.right),
    height: round(direction === 'vertical' ? maxMain + padding.top + padding.bottom : maxCross + padding.top + padding.bottom),
  };
}

export function solveAutoLayout(document: Pick<DesignDocument, 'elements'>, layout: LayoutElement): Map<string, LayoutPatch> {
  const byId = new Map(document.elements.map((element) => [element.id, element]));
  const children = layout.children
    .map((entry) => ({ entry, element: byId.get(entry.id) }))
    .filter((item): item is { entry: LayoutChild; element: DesignElement } => Boolean(item.element));
  const patches = new Map<string, LayoutPatch>();
  if (!children.length) return patches;

  const horizontal = layout.direction === 'horizontal';
  const innerMain = Math.max(0, (horizontal ? layout.width : layout.height) - (horizontal ? layout.padding.left + layout.padding.right : layout.padding.top + layout.padding.bottom));
  const innerCross = Math.max(0, (horizontal ? layout.height : layout.width) - (horizontal ? layout.padding.top + layout.padding.bottom : layout.padding.left + layout.padding.right));
  const baseGap = layout.gap * Math.max(0, children.length - 1);
  const fixedMain = children.reduce((sum, item) => sum + (item.entry.mainAxis === 'fill' ? 0 : (horizontal ? item.element.width : item.element.height)), 0);
  const fillCount = children.filter((item) => item.entry.mainAxis === 'fill').length;
  const fillShare = fillCount ? Math.max(1, (innerMain - fixedMain - baseGap) / fillCount) : 0;

  const sizes = children.map((item) => item.entry.mainAxis === 'fill' ? fillShare : (horizontal ? item.element.width : item.element.height));
  const usedMain = sizes.reduce((sum, size) => sum + size, 0) + baseGap;
  let extra = Math.max(0, innerMain - usedMain);
  let cursor = horizontal ? layout.x + layout.padding.left : layout.y + layout.padding.top;
  if (layout.justify === 'center') cursor += extra / 2;
  if (layout.justify === 'end') cursor += extra;
  const gap = layout.gap + (layout.justify === 'space-between' && children.length > 1 ? extra / (children.length - 1) : 0);
  if (layout.justify === 'space-between') extra = 0;

  const crossStart = horizontal ? layout.y + layout.padding.top : layout.x + layout.padding.left;
  children.forEach((item, index) => {
    const mainSize = sizes[index];
    const align = item.entry.crossAxis ?? layout.align;
    const fixedCross = horizontal ? item.element.height : item.element.width;
    const crossSize = align === 'stretch' ? innerCross : fixedCross;
    let crossPosition = crossStart;
    if (align === 'center') crossPosition += Math.max(0, (innerCross - crossSize) / 2);
    if (align === 'end') crossPosition += Math.max(0, innerCross - crossSize);

    const patch: LayoutPatch = horizontal
      ? { x: round(cursor), y: round(crossPosition), width: round(mainSize), height: round(crossSize) }
      : { x: round(crossPosition), y: round(cursor), width: round(crossSize), height: round(mainSize) };
    patches.set(item.element.id, patch);
    cursor += mainSize + gap;
  });
  return patches;
}

function layoutDepth(document: Pick<DesignDocument, 'elements'>, layoutId: string): number {
  let depth = 0;
  let current = layoutId;
  const seen = new Set<string>();
  while (true) {
    if (seen.has(current)) break;
    seen.add(current);
    const owner = layoutForChild(document, current);
    if (!owner) break;
    depth += 1;
    current = owner.id;
  }
  return depth;
}

export function applyAutoLayoutPatches(document: DesignDocument): boolean {
  let changed = false;
  // Nested containers must be solved outer-first: the parent solve positions/sizes the
  // nested frame, and the inner solve arranges its children relative to that frame.
  const layouts = document.elements
    .filter((element): element is LayoutElement => element.type === 'layout')
    .sort((a, b) => layoutDepth(document, a.id) - layoutDepth(document, b.id));
  for (const layout of layouts) {
    const patches = solveAutoLayout(document, layout);
    for (const [id, patch] of patches) {
      const element = document.elements.find((item) => item.id === id);
      if (!element) continue;
      if (element.x !== patch.x || element.y !== patch.y || element.width !== patch.width || element.height !== patch.height) {
        element.x = patch.x;
        element.y = patch.y;
        element.width = patch.width;
        element.height = patch.height;
        changed = true;
      }
    }
  }
  return changed;
}

export function moveLayoutBehindChildren(document: DesignDocument, layout: LayoutElement): void {
  const currentIndex = document.elements.findIndex((element) => element.id === layout.id);
  if (currentIndex < 0 || !layout.children.length) return;
  const childIndexes = layout.children
    .map((child) => document.elements.findIndex((element) => element.id === child.id))
    .filter((index) => index >= 0);
  if (!childIndexes.length) return;
  const targetIndex = Math.min(...childIndexes);
  if (currentIndex <= targetIndex) return;
  const [item] = document.elements.splice(currentIndex, 1);
  document.elements.splice(targetIndex, 0, item);
}

export function removeLayoutChildReferences(document: DesignDocument, elementId: string): void {
  for (const element of document.elements) {
    if (element.type !== 'layout') continue;
    element.children = element.children.filter((child) => child.id !== elementId);
  }
}

export function remapLayoutChildIds(elements: readonly DesignElement[], idMap: ReadonlyMap<string, string>): void {
  for (const element of elements) {
    if (element.type !== 'layout') continue;
    element.children = element.children
      .map((child) => ({ ...child, id: idMap.get(child.id) ?? child.id }))
      .filter((child) => idMap.has(child.id) || elements.some((candidate) => candidate.id === child.id));
  }
}

export interface LayoutDropSlot {
  index: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function layoutDropSlot(
  document: Pick<DesignDocument, 'elements'>,
  layout: LayoutElement,
  childId: string,
  centerX: number,
  centerY: number,
): LayoutDropSlot | undefined {
  const horizontal = layout.direction === 'horizontal';
  const siblings = layout.children
    .filter((entry) => entry.id !== childId)
    .map((entry) => document.elements.find((element) => element.id === entry.id))
    .filter((element): element is DesignElement => Boolean(element));
  if (!siblings.length) return undefined;
  const centers = siblings.map((element) => horizontal ? element.x + element.width / 2 : element.y + element.height / 2);
  const dropCenter = horizontal ? centerX : centerY;
  const index = centers.filter((center) => center < dropCenter).length;
  const gap = layout.gap;
  let position: number;
  if (index === 0) {
    const first = siblings[0];
    position = (horizontal ? first.x : first.y) - gap / 2;
  } else if (index >= siblings.length) {
    const last = siblings[siblings.length - 1];
    position = (horizontal ? last.x + last.width : last.y + last.height) + gap / 2;
  } else {
    const previous = siblings[index - 1];
    const next = siblings[index];
    const previousEnd = horizontal ? previous.x + previous.width : previous.y + previous.height;
    const nextStart = horizontal ? next.x : next.y;
    position = (previousEnd + nextStart) / 2;
  }
  const inset = 4;
  if (horizontal) {
    return { index, x1: position, y1: layout.y + inset, x2: position, y2: layout.y + layout.height - inset };
  }
  return { index, x1: layout.x + inset, y1: position, x2: layout.x + layout.width - inset, y2: position };
}
