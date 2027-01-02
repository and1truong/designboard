import { XMLParser } from 'fast-xml-parser';
import { createId, getActivePageId, getPageElements, getPageFrame, type DesignDocument, type DesignElement, type ImageElement, type ShapeElement, type TextElement, type VectorElement } from './document';
import { vectorScenePathData, vectorUnitPathData, type VectorPoint } from './vector';
import { imageMaskSchema } from './imageEdit';
import { shapeGradientSchema, type ShapeGradient } from './paint';

export const SVG_SUPPORT_SUMMARY = 'Auto-layout containers, component-instance linkage and design-token definitions round-trip through data-wriven metadata. Supported SVG subset: rect, circle, ellipse, line, polygon/polyline, M/L/H/V/C/S/Q/T/A/Z vector paths with cubic Bézier handles (arcs converted), embedded data-image bitmaps, linear/radial gradients, drop shadows (feDropShadow + exact metadata), flip/rotation transforms (exact metadata round-trip), single-style text, nested groups, translate/scale/rotate transforms, solid hex/rgb/named colors. Unsupported SVG features are skipped with warnings; scripts, event handlers, foreignObject, doctype/entities and external references are rejected.';

export type SvgExportResult = {
  svg: string;
  warnings: string[];
};

export type SvgImportResult = {
  elements: DesignElement[];
  warnings: string[];
  background?: string;
  tokens?: DesignDocument['tokens'];
  components?: DesignDocument['components'];
  assets?: DesignDocument['assets'];
};

type XmlNode = Record<string, unknown>;
type XmlAttributes = Record<string, string>;
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function numberText(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function transformAttribute(element: DesignElement): string {
  const parts: string[] = [];
  if (element.rotation) parts.push(`rotate(${numberText(element.rotation)} ${numberText(element.x)} ${numberText(element.y)})`);
  if (element.flipX || element.flipY) {
    const cx = element.x + element.width / 2;
    const cy = element.y + element.height / 2;
    parts.push(`translate(${numberText(cx)} ${numberText(cy)}) scale(${element.flipX ? -1 : 1} ${element.flipY ? -1 : 1}) translate(${numberText(-cx)} ${numberText(-cy)})`);
  }
  return parts.length ? ` transform="${parts.join(' ')}"` : '';
}

function commonAttributes(element: DesignElement): string {
  const opacity = element.opacity < 1 ? ` opacity="${numberText(element.opacity)}"` : '';
  let linkage = '';
  if (element.fillTokenId) linkage += ` data-wriven-fill-token="${escapeXml(element.fillTokenId)}"`;
  if (element.strokeTokenId) linkage += ` data-wriven-stroke-token="${escapeXml(element.strokeTokenId)}"`;
  if (element.colorTokenId) linkage += ` data-wriven-color-token="${escapeXml(element.colorTokenId)}"`;
  if (element.textStyleTokenId) linkage += ` data-wriven-textstyle-token="${escapeXml(element.textStyleTokenId)}"`;
  if (element.componentId) linkage += ` data-wriven-component-id="${escapeXml(element.componentId)}"`;
  if (element.componentNodeId) linkage += ` data-wriven-component-node="${escapeXml(element.componentNodeId)}"`;
  if (element.componentInstanceId) linkage += ` data-wriven-component-instance="${escapeXml(element.componentInstanceId)}"`;
  if (element.componentOverrides?.length) linkage += ` data-wriven-component-overrides="${escapeXml(JSON.stringify(element.componentOverrides))}"`;
  const shadow = element.shadow
    ? ` filter="url(#wriven-shadow-${escapeXml(element.id)})" data-wriven-shadow="${escapeXml(JSON.stringify(element.shadow))}"`
    : '';
  const flip = `${element.flipX ? ' data-wriven-flip-x="true"' : ''}${element.flipY ? ' data-wriven-flip-y="true"' : ''}`;
  const rotationMeta = element.rotation || element.flipX || element.flipY ? ` data-wriven-rotation="${numberText(element.rotation)}"` : '';
  const frameMeta = ` data-wriven-x="${numberText(element.x)}" data-wriven-y="${numberText(element.y)}" data-wriven-width="${numberText(element.width)}" data-wriven-height="${numberText(element.height)}"`;
  const clip = element.mask
    ? ` clip-path="url(#wriven-clip-${escapeXml(element.id)})" data-wriven-mask="${escapeXml(JSON.stringify(element.mask))}"`
    : '';
  return ` id="${escapeXml(element.id)}"${opacity}${linkage}${shadow}${flip}${rotationMeta}${frameMeta}${clip}`;
}

function linearGradientSvgCoords(angle: number): { x1: number; y1: number; x2: number; y2: number } {
  const radians = (angle * Math.PI) / 180;
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  const projections = [0, dx, dy, dx + dy];
  const centerProjection = (Math.min(...projections) + Math.max(...projections)) / 2;
  const halfRange = (Math.max(...projections) - Math.min(...projections)) / 2;
  const centerDot = 0.5 * dx + 0.5 * dy;
  const startT = centerProjection - halfRange - centerDot;
  const endT = centerProjection + halfRange - centerDot;
  return {
    x1: 0.5 + startT * dx,
    y1: 0.5 + startT * dy,
    x2: 0.5 + endT * dx,
    y2: 0.5 + endT * dy,
  };
}

function gradientDefinition(gradient: ShapeGradient, id: string): string {
  const stops = gradient.stops.map((stop) => {
    const opacity = stop.opacity < 1 ? ` stop-opacity="${numberText(stop.opacity)}"` : '';
    return `<stop offset="${numberText(stop.offset)}" stop-color="${escapeXml(stop.color)}"${opacity}/>`;
  }).join('');
  if (gradient.type === 'linear') {
    const coords = linearGradientSvgCoords(gradient.angle);
    return `<linearGradient id="${id}" x1="${numberText(coords.x1)}" y1="${numberText(coords.y1)}" x2="${numberText(coords.x2)}" y2="${numberText(coords.y2)}">${stops}</linearGradient>`;
  }
  return `<radialGradient id="${id}" cx="${numberText(gradient.centerX)}" cy="${numberText(gradient.centerY)}" r="${numberText(gradient.radius)}" fx="${numberText(gradient.centerX)}" fy="${numberText(gradient.centerY)}">${stops}</radialGradient>`;
}

function paintAttributes(element: ShapeElement | VectorElement): string {
  const fill = element.gradient ? `url(#wriven-gradient-${element.id})` : element.fill;
  const stroke = element.strokeWidth > 0 ? ` stroke="${element.stroke}" stroke-width="${numberText(element.strokeWidth)}"` : ' stroke="none"';
  const strokeOpacity = element.strokeWidth > 0 && element.strokeOpacity < 1 ? ` stroke-opacity="${numberText(element.strokeOpacity)}"` : '';
  const gradientMetadata = element.gradient ? ` data-wriven-gradient="${escapeXml(JSON.stringify(element.gradient))}"` : '';
  return ` fill="${fill}"${stroke}${strokeOpacity}${gradientMetadata}`;
}

function exportElement(element: DesignElement, warnings: string[], indent: string, assets?: DesignDocument['assets']): string {
  if (element.visible === false) warnings.push(`${element.id}: hidden element exported with SVG visibility="hidden"`);
  const hidden = element.visible === false ? ' visibility="hidden"' : '';
  if (element.animation) warnings.push(`${element.id}: SVG export subset does not support animation metadata`);
  if (element.type === 'image') {
    const asset = assets?.find((item) => item.id === element.assetId);
    if (!asset) {
      warnings.push(`${element.id}: image asset is missing; image layer skipped`);
      return '';
    }
    const imageMetadata = ` data-wriven-image="${escapeXml(JSON.stringify({ assetName: asset.name, cropX: element.cropX, cropY: element.cropY, cropWidth: element.cropWidth, cropHeight: element.cropHeight, panX: element.panX, panY: element.panY, mask: element.mask, adjustments: element.adjustments }))}"`;
    return `${indent}<image${commonAttributes(element)}${hidden} x="${numberText(element.x)}" y="${numberText(element.y)}" width="${numberText(element.width)}" height="${numberText(element.height)}" href="${asset.dataUrl}"${imageMetadata}${transformAttribute(element)}/>`;
  }
  if (element.type === 'text') {
    if (element.content.includes('\n')) warnings.push(`${element.id}: multiline text is exported as one SVG text node with escaped newline semantics`);
    let textBody = escapeXml(element.content);
    if (element.styleRanges.length) {
      // Emit representable style ranges as tspans in document order.
      const boundaries = new Set<number>([0, element.content.length]);
      for (const range of element.styleRanges) {
        boundaries.add(Math.max(0, Math.min(element.content.length, range.start)));
        boundaries.add(Math.max(0, Math.min(element.content.length, range.end)));
      }
      const points = [...boundaries].sort((a, b) => a - b);
      const attrsFor = (pos: number): string => {
        const covering = element.styleRanges.filter((range) => range.start <= pos && pos < range.end);
        if (!covering.length) return '';
        const merged: Record<string, unknown> = {};
        for (const range of covering) Object.assign(merged, range.style);
        let attrs = '';
        if (typeof merged.color === 'string') attrs += ` fill="${merged.color}"`;
        if (typeof merged.fontWeight === 'number') attrs += ` font-weight="${numberText(merged.fontWeight)}"`;
        if (typeof merged.fontSize === 'number') attrs += ` font-size="${numberText(merged.fontSize)}"`;
        if (typeof merged.fontFamily === 'string') attrs += ` font-family="${escapeXml(merged.fontFamily)}"`;
        if (merged.fontStyle === 'italic') attrs += ' font-style="italic"';
        if (merged.underline === true) attrs += ' text-decoration="underline"';
        return attrs;
      };
      const parts: string[] = [];
      for (let i = 0; i + 1 < points.length; i += 1) {
        const slice = element.content.slice(points[i], points[i + 1]);
        if (!slice) continue;
        const attrs = attrsFor(points[i]);
        parts.push(attrs ? `<tspan${attrs}>${escapeXml(slice)}</tspan>` : escapeXml(slice));
      }
      textBody = parts.join('');
    }
    const anchor = element.align === 'center' ? 'middle' : element.align === 'right' ? 'end' : 'start';
    const x = element.align === 'center' ? element.x + element.width / 2 : element.align === 'right' ? element.x + element.width : element.x;
    return `${indent}<text${commonAttributes(element)}${hidden} x="${numberText(x)}" y="${numberText(element.y + element.fontSize)}" font-family="${escapeXml(element.fontFamily)}" font-size="${numberText(element.fontSize)}" font-weight="${numberText(element.fontWeight)}" font-style="${element.fontStyle}" text-anchor="${anchor}" fill="${element.color}" data-wriven-line-height="${numberText(element.lineHeight)}"${element.underline ? ' text-decoration="underline"' : ''}${element.letterSpacing ? ` letter-spacing="${numberText(element.letterSpacing)}"` : ''}${transformAttribute(element)}>${textBody}</text>`;
  }
  if (element.type === 'layout') {
    const paint = paintAttributes(element as unknown as ShapeElement);
    const layoutMetadata = ` data-wriven-layout="true" data-wriven-direction="${element.direction}" data-wriven-padding="${escapeXml(JSON.stringify(element.padding))}" data-wriven-gap="${numberText(element.gap)}" data-wriven-justify="${element.justify}" data-wriven-align="${element.align}" data-wriven-fill-opacity="${numberText(element.fillOpacity)}" data-wriven-children="${escapeXml(JSON.stringify(element.children))}"`;
    return `${indent}<rect${commonAttributes(element)}${hidden} x="${numberText(element.x)}" y="${numberText(element.y)}" width="${numberText(element.width)}" height="${numberText(element.height)}"${paint}${layoutMetadata}${transformAttribute(element)}/>`;
  }
  if (element.type === 'vector') {
    const fillAttribute = element.closed ? ` fill="${element.gradient ? `url(#wriven-gradient-${element.id})` : element.fill}"` : ' fill="none"';
    const stroke = element.strokeWidth > 0 ? ` stroke="${element.stroke}" stroke-width="${numberText(element.strokeWidth)}"` : ' stroke="none"';
    const strokeOpacity = element.strokeWidth > 0 && element.strokeOpacity < 1 ? ` stroke-opacity="${numberText(element.strokeOpacity)}"` : '';
    const metadata = ` data-wriven-vector="true" data-wriven-fill="${element.fill}" data-wriven-closed="${element.closed ? 'true' : 'false'}" data-wriven-points="${escapeXml(JSON.stringify(element.points))}"${element.gradient ? ` data-wriven-gradient="${escapeXml(JSON.stringify(element.gradient))}"` : ''}`;
    return `${indent}<path${commonAttributes(element)}${hidden} d="${escapeXml(vectorScenePathData(element))}"${fillAttribute}${stroke}${strokeOpacity}${metadata}${transformAttribute(element)}/>`;
  }
  const paint = paintAttributes(element);
  if (element.type === 'rectangle') {
    const radius = element.radius > 0 ? ` rx="${numberText(element.radius)}" ry="${numberText(element.radius)}"` : '';
    return `${indent}<rect${commonAttributes(element)}${hidden} x="${numberText(element.x)}" y="${numberText(element.y)}" width="${numberText(element.width)}" height="${numberText(element.height)}"${radius}${paint}${transformAttribute(element)}/>`;
  }
  if (element.type === 'ellipse') {
    return `${indent}<ellipse${commonAttributes(element)}${hidden} cx="${numberText(element.x + element.width / 2)}" cy="${numberText(element.y + element.height / 2)}" rx="${numberText(element.width / 2)}" ry="${numberText(element.height / 2)}"${paint}${transformAttribute(element)}/>`;
  }
  return `${indent}<line${commonAttributes(element)}${hidden} x1="${numberText(element.x)}" y1="${numberText(element.y)}" x2="${numberText(element.x + element.width)}" y2="${numberText(element.y + element.height)}"${paint}${transformAttribute(element)}/>`;
}


function clipPathDefinition(element: DesignElement): string | undefined {
  const mask = element.mask;
  if (!mask) return undefined;
  const id = `wriven-clip-${escapeXml(element.id)}`;
  // objectBoundingBox units make the clip independent of the element's own
  // transform (rotation/flip) and map directly onto normalized mask coordinates.
  if (mask.type === 'ellipse') {
    return `    <clipPath id="${id}" clipPathUnits="objectBoundingBox"><ellipse cx="0.5" cy="0.5" rx="0.5" ry="0.5"/></clipPath>`;
  }
  if (mask.type === 'vector') {
    const d = escapeXml(vectorUnitPathData({ points: mask.points, closed: mask.closed }));
    return `    <clipPath id="${id}" clipPathUnits="objectBoundingBox"><path d="${d}"/></clipPath>`;
  }
  const rx = element.width > 0 ? Math.min(mask.radius, element.width / 2) / element.width : 0;
  const ry = element.height > 0 ? Math.min(mask.radius, element.height / 2) / element.height : 0;
  const corners = rx || ry ? ` rx="${numberText(rx)}" ry="${numberText(ry)}"` : '';
  return `    <clipPath id="${id}" clipPathUnits="objectBoundingBox"><rect x="0" y="0" width="1" height="1"${corners}/></clipPath>`;
}

export function exportDocumentToSvg(document: DesignDocument, pageId?: string): SvgExportResult {
  const warnings: string[] = [];
  const activePageId = pageId ?? getActivePageId(document);
  const elements = getPageElements(document, activePageId);
  const groupIds = [...new Set(elements.map((element) => element.groupId).filter((value): value is string => Boolean(value)))];
  for (const groupId of groupIds) {
    const indexes = elements.map((element, index) => element.groupId === groupId ? index : -1).filter((index) => index >= 0);
    if (indexes.length && Math.max(...indexes) - Math.min(...indexes) + 1 !== indexes.length) {
      warnings.push(`${groupId}: non-contiguous logical group z-order is normalized inside one SVG group`);
    }
  }
  const grouped = new Set<string>();
  const body: string[] = [];
  for (const element of elements) {
    if (element.groupId && groupIds.includes(element.groupId)) {
      if (grouped.has(element.groupId)) continue;
      grouped.add(element.groupId);
      const members = elements.filter((item) => item.groupId === element.groupId);
      body.push(`  <g id="${escapeXml(element.groupId)}" data-wriven-group="true">`);
      for (const member of members) body.push(exportElement(member, warnings, '    ', document.assets));
      body.push('  </g>');
      continue;
    }
    body.push(exportElement(element, warnings, '  ', document.assets));
  }
  const frame = getPageFrame(document, activePageId);
  let definitionMetadata = '';
  if (document.tokens.length) definitionMetadata += ` data-wriven-tokens="${escapeXml(JSON.stringify(document.tokens))}"`;
  if (document.components.length) definitionMetadata += ` data-wriven-components="${escapeXml(JSON.stringify(document.components))}"`;
  const gradientDefs = elements
    .filter((element) => 'gradient' in element && element.gradient)
    .map((element) => `    ${gradientDefinition((element as unknown as ShapeElement).gradient as ShapeGradient, `wriven-gradient-${element.id}`)}`);
  const shadowDefs = elements
    .filter((element) => element.shadow)
    .map((element) => {
      const shadow = element.shadow!;
      return `    <filter id="wriven-shadow-${escapeXml(element.id)}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${numberText(shadow.offsetX)}" dy="${numberText(shadow.offsetY)}" stdDeviation="${numberText(shadow.blur / 2)}" flood-color="${shadow.color}" flood-opacity="${numberText(shadow.opacity)}"/></filter>`;
    });
  const clipDefs = elements
    .map((element) => clipPathDefinition(element))
    .filter((value): value is string => Boolean(value));
  const allDefs = [...gradientDefs, ...shadowDefs, ...clipDefs];
  const defsBlock = allDefs.length ? `  <defs>\n${allDefs.join('\n')}\n  </defs>\n` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${numberText(frame.width)}" height="${numberText(frame.height)}" viewBox="0 0 ${numberText(frame.width)} ${numberText(frame.height)}" data-wriven-version="1"${definitionMetadata}>\n${defsBlock}  <rect id="wriven_background" x="0" y="0" width="${numberText(frame.width)}" height="${numberText(frame.height)}" fill="${frame.background}" data-wriven-background="true"/>\n${body.filter(Boolean).join('\n')}\n</svg>\n`;
  return { svg, warnings: [...new Set(warnings)] };
}

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = left;
  const [a2, b2, c2, d2, e2, f2] = right;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function applyPoint(matrix: Matrix, x: number, y: number): { x: number; y: number } {
  return {
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  };
}

function parseNumbers(value: string): number[] {
  return value.trim().split(/[\s,]+/).filter(Boolean).map(Number);
}

function parseTransform(value: string | undefined): Matrix {
  if (!value) return IDENTITY;
  let matrix = IDENTITY;
  const pattern = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
  for (const match of value.matchAll(pattern)) {
    const numbers = parseNumbers(match[2]);
    let next = IDENTITY;
    if (match[1] === 'matrix' && numbers.length >= 6) {
      next = [numbers[0], numbers[1], numbers[2], numbers[3], numbers[4], numbers[5]];
    } else if (match[1] === 'translate') {
      next = [1, 0, 0, 1, numbers[0] ?? 0, numbers[1] ?? 0];
    } else if (match[1] === 'scale') {
      next = [numbers[0] ?? 1, 0, 0, numbers[1] ?? numbers[0] ?? 1, 0, 0];
    } else if (match[1] === 'rotate') {
      const angle = (numbers[0] ?? 0) * Math.PI / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rotation: Matrix = [cos, sin, -sin, cos, 0, 0];
      if (numbers.length >= 3) {
        next = multiply(multiply([1, 0, 0, 1, numbers[1], numbers[2]], rotation), [1, 0, 0, 1, -numbers[1], -numbers[2]]);
      } else {
        next = rotation;
      }
    }
    matrix = multiply(matrix, next);
  }
  return matrix;
}

function decompose(matrix: Matrix): { rotation: number; scaleX: number; scaleY: number; approximate: boolean } {
  const [a, b, c, d] = matrix;
  const scaleX = Math.hypot(a, b) || 1;
  const determinant = a * d - b * c;
  const scaleY = (determinant || scaleX) / scaleX;
  const rotation = Math.atan2(b, a) * 180 / Math.PI;
  const shear = Math.abs((a * c + b * d) / Math.max(0.000001, scaleX * scaleY));
  return { rotation, scaleX, scaleY, approximate: shear > 0.01 || scaleX < 0 || scaleY < 0 };
}

function tagName(node: XmlNode): string | undefined {
  return Object.keys(node).find((key) => key !== ':@');
}

function nodeChildren(node: XmlNode, tag: string): XmlNode[] {
  const value = node[tag];
  return Array.isArray(value) ? value as XmlNode[] : [];
}

function nodeAttributes(node: XmlNode): XmlAttributes {
  return (node[':@'] ?? {}) as XmlAttributes;
}

function attr(attrs: XmlAttributes, name: string): string | undefined {
  const value = attrs[`@_${name}`];
  return value === undefined ? undefined : String(value);
}

function parseStyle(style: string | undefined): Record<string, string> {
  if (!style) return {};
  return Object.fromEntries(style.split(';').map((part) => {
    const [key, ...rest] = part.split(':');
    return [key.trim(), rest.join(':').trim()];
  }).filter(([key]) => key));
}

function scanSecurity(nodes: XmlNode[], path = 'svg'): void {
  for (const node of nodes) {
    const tag = tagName(node);
    if (!tag) continue;
    const lower = tag.toLowerCase();
    if (lower === 'script' || lower === 'foreignobject') throw new Error(`SVG import blocked unsafe element: ${lower}`);
    const textValue = typeof node['#text'] === 'string' ? String(node['#text']).toLowerCase() : '';
    if (textValue.includes('javascript:') || textValue.includes('@import') || [...textValue.matchAll(/url\(([^)]*)\)/g)].some((match) => !match[1].replace(/['"\s]/g, '').startsWith('#'))) {
      throw new Error(`SVG import blocked external or script reference in <${lower}> content`);
    }
    const attrs = nodeAttributes(node);
    for (const [rawKey, rawValue] of Object.entries(attrs)) {
      const key = rawKey.toLowerCase();
      const value = String(rawValue).trim().toLowerCase();
      if (key.startsWith('@_on')) throw new Error(`SVG import blocked event handler attribute: ${rawKey.slice(2)}`);
      if (value.includes('javascript:')) throw new Error('SVG import blocked javascript: reference');
      if ((key.endsWith('href') || key === '@_href') && value && !value.startsWith('#') && !value.startsWith('data:image/')) {
        throw new Error(`SVG import blocked external reference in ${rawKey.slice(2)}`);
      }
      const urls = [...value.matchAll(/url\(([^)]*)\)/g)].map((match) => match[1].replace(/['"\s]/g, ''));
      if (urls.some((url) => !url.startsWith('#'))) throw new Error(`SVG import blocked external paint/reference URL in ${rawKey.slice(2)}`);
    }
    scanSecurity(nodeChildren(node, tag), `${path}/${lower}`);
  }
}

function extractText(nodes: XmlNode[]): string {
  let output = '';
  for (const node of nodes) {
    if (typeof node['#text'] === 'string') output += node['#text'] as string;
    const tag = tagName(node);
    if (tag && tag !== '#text') output += extractText(nodeChildren(node, tag));
  }
  return output;
}

const namedColors: Record<string, string> = {
  black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00', purple: '#800080', orange: '#FFA500', gray: '#808080', grey: '#808080', transparent: '#FFFFFF',
};

function parseColor(value: string | undefined, fallback: string, warnings: string[], context: string): string {
  if (!value || value === 'none') return fallback;
  const input = value.trim();
  // url(#id) paint servers are resolved as gradients separately — no false color warning.
  if (/^url\(/i.test(input)) return fallback;
  const shortHex = input.match(/^#([0-9a-fA-F]{3})$/);
  if (shortHex) return `#${shortHex[1].split('').map((character) => character + character).join('').toUpperCase()}`;
  if (/^#[0-9a-fA-F]{6}$/.test(input)) return input.toUpperCase();
  const rgb = input.match(/^rgba?\(([^)]*)\)$/i);
  if (rgb) {
    const parts = rgb[1].split(',').map((part) => Number.parseFloat(part));
    if (parts.length >= 3 && parts.every((part) => Number.isFinite(part))) {
      return `#${parts.slice(0, 3).map((part) => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    }
  }
  const named = namedColors[input.toLowerCase()];
  if (named) return named;
  warnings.push(`${context}: unsupported color "${value}"; fallback ${fallback} used`);
  return fallback;
}

function numberAttr(attrs: XmlAttributes, name: string, fallback = 0): number {
  const value = attr(attrs, name);
  const parsed = value === undefined ? Number.NaN : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function transformedFrame(x: number, y: number, width: number, height: number, matrix: Matrix, warnings: string[], id: string): { x: number; y: number; width: number; height: number; rotation: number } {
  const point = applyPoint(matrix, x, y);
  const parts = decompose(matrix);
  if (parts.approximate) warnings.push(`${id}: non-uniform/negative/sheared transform approximated into semantic frame`);
  return {
    x: point.x,
    y: point.y,
    width: Math.max(0.1, width * Math.abs(parts.scaleX)),
    height: Math.max(0.1, height * Math.abs(parts.scaleY)),
    rotation: Math.round(parts.rotation * 1000) / 1000,
  };
}

function sanitizeId(value: string | undefined, prefix: string, used: Set<string>): string {
  const base = (value ?? '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || createId(prefix);
  let id = `svg_${base}`;
  let suffix = 2;
  while (used.has(id)) {
    id = `svg_${base}_${suffix}`;
    suffix += 1;
  }
  used.add(id);
  return id;
}

function warnUnsupportedTransform(value: string | undefined, context: string, warnings: string[]): void {
  if (!value) return;
  for (const match of value.matchAll(/([a-zA-Z]+)\s*\(/g)) {
    if (!['matrix', 'translate', 'scale', 'rotate'].includes(match[1])) {
      warnings.push(`${context}: unsupported transform function "${match[1]}" ignored`);
    }
  }
}

function unsupportedAttrs(tag: string, attrs: XmlAttributes, warnings: string[], id: string): void {
  const supported: Record<string, Set<string>> = {
    rect: new Set(['id', 'x', 'y', 'width', 'height', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'fill-opacity', 'transform', 'style', 'visibility', 'filter', 'data-wriven-shadow', 'data-wriven-gradient', 'data-wriven-flip-x', 'data-wriven-flip-y', 'data-wriven-rotation', 'data-wriven-x', 'data-wriven-y', 'data-wriven-width', 'data-wriven-height', 'data-wriven-layout', 'data-wriven-direction', 'data-wriven-padding', 'data-wriven-gap', 'data-wriven-justify', 'data-wriven-align', 'data-wriven-fill-opacity', 'data-wriven-children', 'data-wriven-fill-token', 'data-wriven-stroke-token', 'data-wriven-color-token', 'data-wriven-textstyle-token', 'data-wriven-component-id', 'data-wriven-component-node', 'data-wriven-component-instance', 'data-wriven-component-overrides']),
    circle: new Set(['id', 'cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'fill-opacity', 'transform', 'style', 'visibility', 'filter', 'data-wriven-shadow', 'data-wriven-gradient', 'data-wriven-flip-x', 'data-wriven-flip-y', 'data-wriven-rotation', 'data-wriven-x', 'data-wriven-y', 'data-wriven-width', 'data-wriven-height', 'data-wriven-fill-token', 'data-wriven-stroke-token', 'data-wriven-color-token', 'data-wriven-textstyle-token', 'data-wriven-component-id', 'data-wriven-component-node', 'data-wriven-component-instance', 'data-wriven-component-overrides']),
    ellipse: new Set(['id', 'cx', 'cy', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'fill-opacity', 'transform', 'style', 'visibility', 'filter', 'data-wriven-shadow', 'data-wriven-gradient', 'data-wriven-flip-x', 'data-wriven-flip-y', 'data-wriven-rotation', 'data-wriven-x', 'data-wriven-y', 'data-wriven-width', 'data-wriven-height', 'data-wriven-fill-token', 'data-wriven-stroke-token', 'data-wriven-color-token', 'data-wriven-textstyle-token', 'data-wriven-component-id', 'data-wriven-component-node', 'data-wriven-component-instance', 'data-wriven-component-overrides']),
    line: new Set(['id', 'x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'transform', 'style', 'visibility', 'filter', 'data-wriven-shadow', 'data-wriven-gradient', 'data-wriven-flip-x', 'data-wriven-flip-y', 'data-wriven-rotation', 'data-wriven-x', 'data-wriven-y', 'data-wriven-width', 'data-wriven-height', 'data-wriven-fill-token', 'data-wriven-stroke-token', 'data-wriven-color-token', 'data-wriven-textstyle-token', 'data-wriven-component-id', 'data-wriven-component-node', 'data-wriven-component-instance', 'data-wriven-component-overrides']),
    polygon: new Set(['id', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'fill-opacity', 'transform', 'style', 'visibility']),
    polyline: new Set(['id', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'fill-opacity', 'transform', 'style', 'visibility']),
    path: new Set(['id', 'd', 'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'fill-opacity', 'transform', 'style', 'visibility', 'data-wriven-vector', 'data-wriven-gradient', 'data-wriven-shadow', 'filter', 'data-wriven-x', 'data-wriven-y', 'data-wriven-width', 'data-wriven-height', 'data-wriven-fill', 'data-wriven-closed', 'data-wriven-points', 'data-wriven-fill-token', 'data-wriven-stroke-token', 'data-wriven-color-token', 'data-wriven-textstyle-token', 'data-wriven-component-id', 'data-wriven-component-node', 'data-wriven-component-instance', 'data-wriven-component-overrides']),
    text: new Set(['id', 'x', 'y', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'text-decoration', 'letter-spacing', 'fill', 'opacity', 'transform', 'style', 'data-wriven-gradient', 'data-wriven-shadow', 'filter', 'data-wriven-x', 'data-wriven-y', 'data-wriven-width', 'data-wriven-height', 'data-wriven-line-height', 'visibility', 'data-wriven-fill-token', 'data-wriven-stroke-token', 'data-wriven-color-token', 'data-wriven-textstyle-token', 'data-wriven-component-id', 'data-wriven-component-node', 'data-wriven-component-instance', 'data-wriven-component-overrides']),
  };
  for (const key of Object.keys(attrs)) {
    const name = key.slice(2);
    if (name === 'clip-path') continue; // clipPath references are resolved through maskFromImport
    if (!supported[tag]?.has(name) && !name.startsWith('data-wriven-')) warnings.push(`${id}: unsupported ${tag} attribute "${name}" ignored`);
  }
}

function opacityFrom(attrs: XmlAttributes, style: Record<string, string>, warnings?: string[], context?: string): number {
  const opacity = Number.parseFloat(style.opacity ?? attr(attrs, 'opacity') ?? '1');
  const fillOpacity = Number.parseFloat(style['fill-opacity'] ?? attr(attrs, 'fill-opacity') ?? '1');
  if (warnings && context && Number.isFinite(fillOpacity) && fillOpacity !== 1) {
    warnings.push(`${context}: fill-opacity is approximated as whole-element opacity`);
  }
  return Math.max(0, Math.min(1, (Number.isFinite(opacity) ? opacity : 1) * (Number.isFinite(fillOpacity) ? fillOpacity : 1)));
}

function visibilityFrom(attrs: XmlAttributes, style: Record<string, string>): boolean {
  return (style.visibility ?? attr(attrs, 'visibility') ?? 'visible') !== 'hidden';
}

function shapeBase(tag: string, attrs: XmlAttributes, style: Record<string, string>, frame: ReturnType<typeof transformedFrame>, groupId: string | undefined, pageId: string, used: Set<string>, warnings: string[]): ShapeElement {
  const id = sanitizeId(attr(attrs, 'id'), tag, used);
  unsupportedAttrs(tag, attrs, warnings, id);
  const fillValue = style.fill ?? attr(attrs, 'fill');
  const strokeValue = style.stroke ?? attr(attrs, 'stroke');
  const fillFallback = fillValue === 'none' ? '#FFFFFF' : '#000000';
  if (fillValue === 'none') warnings.push(`${id}: transparent fill="none" is outside the initial solid-fill subset; white fallback used`);
  const fill = fillValue === 'none' ? '#FFFFFF' : parseColor(fillValue, fillFallback, warnings, id);
  const stroke = parseColor(strokeValue, '#111827', warnings, id);
  const strokeWidthRaw = Number.parseFloat(style['stroke-width'] ?? attr(attrs, 'stroke-width') ?? (strokeValue && strokeValue !== 'none' ? '1' : '0'));
  const strokeOpacityRaw = Number.parseFloat(style['stroke-opacity'] ?? attr(attrs, 'stroke-opacity') ?? '1');
  return {
    id,
    type: tag === 'line' ? 'line' : tag === 'rect' ? 'rectangle' : 'ellipse',
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
    rotation: frame.rotation,
    flipX: false,
    flipY: false,
    opacity: opacityFrom(attrs, style, warnings, id),
    locked: false,
    visible: visibilityFrom(attrs, style),
    groupId,
    pageId,
    fill,
    stroke,
    strokeWidth: Math.max(0, Number.isFinite(strokeWidthRaw) ? strokeWidthRaw : 0),
    strokeOpacity: Math.max(0, Math.min(1, Number.isFinite(strokeOpacityRaw) ? strokeOpacityRaw : 1)),
    radius: tag === 'rect' ? Math.max(0, numberAttr(attrs, 'rx', numberAttr(attrs, 'ry', 0))) : 0,
    tags: ['svg-import'],
  } as ShapeElement;
}

type AbsoluteVectorNode = {
  x: number;
  y: number;
  inControl?: { x: number; y: number };
  outControl?: { x: number; y: number };
};

function transformVectorControl(point: { x: number; y: number } | undefined, matrix: Matrix): { x: number; y: number } | undefined {
  return point ? applyPoint(matrix, point.x, point.y) : undefined;
}

function arcToCubics(
  start: { x: number; y: number },
  rxInput: number,
  ryInput: number,
  phiDegrees: number,
  largeArc: number,
  sweep: number,
  end: { x: number; y: number },
): { c1: { x: number; y: number }; c2: { x: number; y: number }; end: { x: number; y: number } }[] {
  // SVG spec F.6.5 endpoint-to-center conversion, then cubic approximation per <=90deg segment.
  if ((rxInput === 0 || ryInput === 0) || (start.x === end.x && start.y === end.y)) {
    return [];
  }
  const phi = (phiDegrees * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  let rx = Math.abs(rxInput);
  let ry = Math.abs(ryInput);
  const dx = (start.x - end.x) / 2;
  const dy = (start.y - end.y) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const factor = Math.sqrt(Math.max(0, num / den)) * (largeArc === sweep ? -1 : 1);
  const cxp = (factor * rx * y1p) / ry;
  const cyp = (-factor * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (start.x + end.x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (start.y + end.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(Math.max(-1, Math.min(1, dot / len)));
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dtheta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dtheta > 0) dtheta -= 2 * Math.PI;
  if (sweep && dtheta < 0) dtheta += 2 * Math.PI;
  const segments = Math.max(1, Math.ceil(Math.abs(dtheta) / (Math.PI / 2)));
  const delta = dtheta / segments;
  const cubics: { c1: { x: number; y: number }; c2: { x: number; y: number }; end: { x: number; y: number } }[] = [];
  for (let i = 0; i < segments; i++) {
    const t1 = theta1 + i * delta;
    const t2 = t1 + delta;
    const alpha = (4 / 3) * Math.tan((t2 - t1) / 4);
    const p = (t: number) => ({
      x: cx + rx * Math.cos(t) * cosPhi - ry * Math.sin(t) * sinPhi,
      y: cy + rx * Math.cos(t) * sinPhi + ry * Math.sin(t) * cosPhi,
    });
    const d = (t: number) => ({
      x: -rx * Math.sin(t) * cosPhi - ry * Math.cos(t) * sinPhi,
      y: -rx * Math.sin(t) * sinPhi + ry * Math.cos(t) * cosPhi,
    });
    const p1 = i === 0 ? { ...start } : p(t1);
    const p2 = i === segments - 1 ? { ...end } : p(t2);
    const d1 = d(t1);
    const d2 = d(t2);
    cubics.push({
      c1: { x: p1.x + alpha * d1.x, y: p1.y + alpha * d1.y },
      c2: { x: p2.x - alpha * d2.x, y: p2.y - alpha * d2.y },
      end: p2,
    });
  }
  return cubics;
}

function parseSvgPathData(data: string, matrix: Matrix, warnings: string[], id: string): { points: VectorPoint[]; closed: boolean; x: number; y: number; width: number; height: number } | undefined {
  const tokens = data.match(/[AaCcHhLlMmQqSsTtVvZz]|-?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens?.length) return undefined;
  const nodes: AbsoluteVectorNode[] = [];
  let cursor = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  let index = 0;
  let command = '';
  let closed = false;
  let lastQuadraticControl: { x: number; y: number } | undefined;
  const number = () => Number.parseFloat(tokens[index++]);
  const hasNumber = () => index < tokens.length && !/^[A-Za-z]$/.test(tokens[index]);
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index])) command = tokens[index++];
    if (!command) return undefined;
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    if (upper === 'Z') {
      closed = true;
      command = '';
      continue;
    }
    if (!hasNumber()) break;
    if (upper === 'M') {
      if (nodes.length) {
        warnings.push(`${id}: multiple SVG subpaths are outside the initial vector subset; path skipped`);
        return undefined;
      }
      const x = number();
      const y = number();
      cursor = { x: relative ? cursor.x + x : x, y: relative ? cursor.y + y : y };
      start = { ...cursor };
      nodes.push({ ...cursor });
      command = relative ? 'l' : 'L';
      continue;
    }
    if (upper === 'L') {
      const x = number();
      const y = number();
      cursor = { x: relative ? cursor.x + x : x, y: relative ? cursor.y + y : y };
      nodes.push({ ...cursor });
      lastQuadraticControl = undefined;
      continue;
    }
    if (upper === 'C') {
      const c1 = { x: number(), y: number() };
      const c2 = { x: number(), y: number() };
      const end = { x: number(), y: number() };
      if (relative) {
        c1.x += cursor.x; c1.y += cursor.y;
        c2.x += cursor.x; c2.y += cursor.y;
        end.x += cursor.x; end.y += cursor.y;
      }
      nodes[nodes.length - 1].outControl = c1;
      nodes.push({ ...end, inControl: c2 });
      cursor = end;
      lastQuadraticControl = undefined;
      continue;
    }
    if (upper === 'H' || upper === 'V') {
      const value = number();
      const end = upper === 'H'
        ? { x: relative ? cursor.x + value : value, y: cursor.y }
        : { x: cursor.x, y: relative ? cursor.y + value : value };
      cursor = end;
      nodes.push({ ...end });
      lastQuadraticControl = undefined;
      continue;
    }
    if (upper === 'A') {
      const rx = number();
      const ry = number();
      const rotation = number();
      const largeArc = number();
      const sweep = number();
      const end = { x: number(), y: number() };
      if (relative) {
        end.x += cursor.x;
        end.y += cursor.y;
      }
      const cubics = arcToCubics(cursor, rx, ry, rotation, largeArc, sweep, end);
      if (!cubics.length) {
        // Degenerate arc collapses to a straight line per the SVG spec.
        cursor = end;
        nodes.push({ ...end });
      } else {
        for (const cubic of cubics) {
          nodes[nodes.length - 1].outControl = cubic.c1;
          nodes.push({ ...cubic.end, inControl: cubic.c2 });
        }
        cursor = end;
      }
      lastQuadraticControl = undefined;
      continue;
    }
    if (upper === 'Q' || upper === 'T' || upper === 'S') {
      // Quadratic segments are elevated to cubics; smooth commands reflect the previous
      // control point per the SVG spec.
      let control: { x: number; y: number };
      let end: { x: number; y: number };
      let c1: { x: number; y: number };
      let c2: { x: number; y: number };
      if (upper === 'Q' || upper === 'T') {
        if (upper === 'Q') {
          control = { x: number(), y: number() };
          end = { x: number(), y: number() };
          if (relative) {
            control.x += cursor.x; control.y += cursor.y;
            end.x += cursor.x; end.y += cursor.y;
          }
        } else {
          const previousControl = lastQuadraticControl;
          control = previousControl
            ? { x: 2 * cursor.x - previousControl.x, y: 2 * cursor.y - previousControl.y }
            : { ...cursor };
          end = { x: number(), y: number() };
          if (relative) {
            end.x += cursor.x; end.y += cursor.y;
          }
        }
        lastQuadraticControl = control;
        c1 = { x: cursor.x + (2 / 3) * (control.x - cursor.x), y: cursor.y + (2 / 3) * (control.y - cursor.y) };
        c2 = { x: end.x + (2 / 3) * (control.x - end.x), y: end.y + (2 / 3) * (control.y - end.y) };
      } else {
        const previousNode = nodes[nodes.length - 1];
        c1 = previousNode?.outControl
          ? { x: 2 * cursor.x - previousNode.outControl.x, y: 2 * cursor.y - previousNode.outControl.y }
          : { ...cursor };
        c2 = { x: number(), y: number() };
        end = { x: number(), y: number() };
        if (relative) {
          c2.x += cursor.x; c2.y += cursor.y;
          end.x += cursor.x; end.y += cursor.y;
        }
        lastQuadraticControl = undefined;
      }
      nodes[nodes.length - 1].outControl = c1;
      nodes.push({ ...end, inControl: c2 });
      cursor = end;
      continue;
    }
    return undefined;
  }
  // SVG fill semantics implicitly close every subpath; when the geometry returns to
  // its start point we treat the path as closed even without an explicit Z command.
  if (nodes.length > 1) {
    const last = nodes[nodes.length - 1];
    if (Math.hypot(last.x - start.x, last.y - start.y) < 0.001) {
      closed = true;
      if (last.inControl) nodes[0].inControl = last.inControl;
      nodes.pop();
    }
  }
  if (nodes.length < 2) return undefined;
  for (const node of nodes) {
    const transformed = applyPoint(matrix, node.x, node.y);
    node.x = transformed.x;
    node.y = transformed.y;
    node.inControl = transformVectorControl(node.inControl, matrix);
    node.outControl = transformVectorControl(node.outControl, matrix);
  }
  const clampHandle = (value: number) => Math.max(-2, Math.min(2, value));
  const minX = Math.min(...nodes.map((node) => node.x));
  const minY = Math.min(...nodes.map((node) => node.y));
  const maxX = Math.max(...nodes.map((node) => node.x));
  const maxY = Math.max(...nodes.map((node) => node.y));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const points = nodes.map((node) => ({
    x: Math.max(0, Math.min(1, (node.x - minX) / width)),
    y: Math.max(0, Math.min(1, (node.y - minY) / height)),
    ...(node.inControl ? { inX: clampHandle((node.inControl.x - node.x) / width), inY: clampHandle((node.inControl.y - node.y) / height) } : {}),
    ...(node.outControl ? { outX: clampHandle((node.outControl.x - node.x) / width), outY: clampHandle((node.outControl.y - node.y) / height) } : {}),
  }));
  return { points, closed, x: minX, y: minY, width, height };
}

function vectorBase(attrs: XmlAttributes, style: Record<string, string>, frame: ReturnType<typeof transformedFrame> | { x: number; y: number; width: number; height: number; rotation: number }, points: VectorPoint[], closed: boolean, groupId: string | undefined, pageId: string, used: Set<string>, warnings: string[], tag: 'path' | 'polygon' | 'polyline' = 'path'): VectorElement {
  const id = sanitizeId(attr(attrs, 'id'), tag, used);
  unsupportedAttrs(tag, attrs, warnings, id);
  const fillValue = style.fill ?? attr(attrs, 'data-wriven-fill') ?? attr(attrs, 'fill');
  const fillFallback = fillValue === 'none' ? '#FFFFFF' : '#000000';
  if (fillValue === 'none' && attr(attrs, 'data-wriven-fill') === undefined) warnings.push(`${id}: transparent fill="none" is outside the initial solid-fill subset; white fallback used`);
  const strokeValue = style.stroke ?? attr(attrs, 'stroke');
  const strokeWidthRaw = Number.parseFloat(style['stroke-width'] ?? attr(attrs, 'stroke-width') ?? (strokeValue && strokeValue !== 'none' ? '1' : '0'));
  const strokeOpacityRaw = Number.parseFloat(style['stroke-opacity'] ?? attr(attrs, 'stroke-opacity') ?? '1');
  return {
    id,
    type: 'vector',
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
    rotation: frame.rotation,
    flipX: false,
    flipY: false,
    opacity: opacityFrom(attrs, style, warnings, id),
    locked: false,
    visible: visibilityFrom(attrs, style),
    groupId,
    pageId,
    points,
    closed,
    fill: parseColor(fillValue, fillFallback, warnings, id),
    stroke: parseColor(strokeValue, '#111827', warnings, id),
    strokeWidth: Math.max(0, Number.isFinite(strokeWidthRaw) ? strokeWidthRaw : 0),
    strokeOpacity: Math.max(0, Math.min(1, Number.isFinite(strokeOpacityRaw) ? strokeOpacityRaw : 1)),
    tags: ['svg-import'],
  };
}

type ImportedGradientMap = Map<string, ShapeGradient>;

function collectGradientDefinitions(nodes: XmlNode[], output: ImportedGradientMap): void {
  for (const node of nodes) {
    const tag = tagName(node)?.toLowerCase();
    if (!tag || tag === '#text') continue;
    if (tag === 'lineargradient' || tag === 'radialgradient') {
      const attrs = nodeAttributes(node);
      const id = attr(attrs, 'id');
      if (id) {
        const stops: Array<{ offset: number; color: string; opacity: number }> = [];
        for (const child of nodeChildren(node, tagName(node) ?? tag)) {
          if (tagName(child)?.toLowerCase() !== 'stop') continue;
          const stopAttrs = nodeAttributes(child);
          const stopStyle = parseStyle(attr(stopAttrs, 'style'));
          const offsetRaw = attr(stopAttrs, 'offset') ?? '0';
          const offset = offsetRaw.trim().endsWith('%') ? Number.parseFloat(offsetRaw) / 100 : Number.parseFloat(offsetRaw);
          const colorRaw = stopStyle['stop-color'] ?? attr(stopAttrs, 'stop-color') ?? '#000000';
          const opacityRaw = Number.parseFloat(stopStyle['stop-opacity'] ?? attr(stopAttrs, 'stop-opacity') ?? '1');
          const hexMatch = colorRaw.trim().match(/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)$/);
          stops.push({
            offset: Math.max(0, Math.min(1, Number.isFinite(offset) ? offset : 0)),
            color: hexMatch ? colorRaw.trim().toUpperCase() : '#000000',
            opacity: Math.max(0, Math.min(1, Number.isFinite(opacityRaw) ? opacityRaw : 1)),
          });
        }
        if (stops.length >= 2) {
          if (tag === 'lineargradient') {
            const x1 = Number.parseFloat(attr(attrs, 'x1') ?? '0');
            const y1 = Number.parseFloat(attr(attrs, 'y1') ?? '0');
            const x2 = Number.parseFloat(attr(attrs, 'x2') ?? '1');
            const y2 = Number.parseFloat(attr(attrs, 'y2') ?? '0');
            const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
            output.set(id, { type: 'linear', angle: Math.round(angle * 100) / 100, stops });
          } else {
            const cx = Number.parseFloat(attr(attrs, 'cx') ?? '0.5');
            const cy = Number.parseFloat(attr(attrs, 'cy') ?? '0.5');
            const r = Number.parseFloat(attr(attrs, 'r') ?? '0.5');
            output.set(id, {
              type: 'radial',
              centerX: Math.max(0, Math.min(1, cx)),
              centerY: Math.max(0, Math.min(1, cy)),
              radius: Math.max(0.01, Math.min(2, r)),
              stops,
            });
          }
        }
      }
      continue;
    }
    collectGradientDefinitions(nodeChildren(node, tagName(node) ?? tag), output);
  }
}

function gradientForElement(attrs: XmlAttributes, style: Record<string, string>, gradients: ImportedGradientMap | undefined, warnings: string[], id: string): ShapeGradient | undefined {
  const metadata = attr(attrs, 'data-wriven-gradient');
  if (metadata) {
    try {
      const parsed = shapeGradientSchema.safeParse(JSON.parse(metadata));
      if (parsed.success) return parsed.data;
      warnings.push(`${id}: embedded gradient metadata is invalid; gradient ignored`);
    } catch {
      warnings.push(`${id}: embedded gradient metadata is invalid; gradient ignored`);
    }
    return undefined;
  }
  const fillValue = style.fill ?? attr(attrs, 'fill') ?? '';
  const urlMatch = fillValue.match(/^url\(#([^)]+)\)$/);
  if (urlMatch && gradients?.has(urlMatch[1])) return gradients.get(urlMatch[1]);
  return undefined;
}

type ImportedClipMap = Map<string, { units: 'objectBoundingBox' | 'userSpaceOnUse'; shapes: Array<{ tag: string; attrs: XmlAttributes }> }>;

function collectClipPathDefinitions(nodes: XmlNode[], output: ImportedClipMap): void {
  for (const node of nodes) {
    const tag = tagName(node)?.toLowerCase();
    if (!tag || tag === '#text') continue;
    if (tag === 'clippath') {
      const attrs = nodeAttributes(node);
      const id = attr(attrs, 'id');
      if (id) {
        const shapes: Array<{ tag: string; attrs: XmlAttributes }> = [];
        for (const child of nodeChildren(node, tagName(node) ?? tag)) {
          const childTag = tagName(child)?.toLowerCase();
          if (childTag && ['rect', 'circle', 'ellipse', 'path', 'polygon', 'polyline'].includes(childTag)) {
            shapes.push({ tag: childTag, attrs: nodeAttributes(child) });
          }
        }
        if (shapes.length) {
          output.set(id, {
            units: attr(attrs, 'clipPathUnits') === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox',
            shapes,
          });
        }
      }
      continue;
    }
    collectClipPathDefinitions(nodeChildren(node, tagName(node) ?? tag), output);
  }
}

// Normalize one clip-space point into element-frame normalized coordinates.
function clipNormalizer(units: 'objectBoundingBox' | 'userSpaceOnUse', frame: { x: number; y: number; width: number; height: number }) {
  const fx = units === 'objectBoundingBox' ? 0 : frame.x;
  const fy = units === 'objectBoundingBox' ? 0 : frame.y;
  const fw = units === 'objectBoundingBox' ? 1 : Math.max(1e-6, frame.width);
  const fh = units === 'objectBoundingBox' ? 1 : Math.max(1e-6, frame.height);
  return {
    x: (value: number) => (value - fx) / fw,
    y: (value: number) => (value - fy) / fh,
    scaleX: (value: number) => value / fw,
    scaleY: (value: number) => value / fh,
  };
}

function maskFromClipShape(
  shape: { tag: string; attrs: XmlAttributes },
  units: 'objectBoundingBox' | 'userSpaceOnUse',
  frame: { x: number; y: number; width: number; height: number },
  warnings: string[],
  id: string,
): NonNullable<DesignElement['mask']> | undefined {
  const norm = clipNormalizer(units, frame);
  if (attr(shape.attrs, 'transform')) {
    warnings.push(`${id}: transforms inside clipPath shapes are outside the supported subset; clip ignored`);
    return undefined;
  }
  const isFullBox = (x: number, y: number, width: number, height: number) =>
    Math.abs(norm.x(x)) < 0.001 && Math.abs(norm.y(y)) < 0.001
    && Math.abs(norm.x(x + width) - 1) < 0.001 && Math.abs(norm.y(y + height) - 1) < 0.001;
  if (shape.tag === 'rect') {
    const x = numberAttr(shape.attrs, 'x', 0);
    const y = numberAttr(shape.attrs, 'y', 0);
    const width = numberAttr(shape.attrs, 'width', units === 'objectBoundingBox' ? 1 : frame.width);
    const height = numberAttr(shape.attrs, 'height', units === 'objectBoundingBox' ? 1 : frame.height);
    if (width <= 0 || height <= 0) return undefined;
    if (isFullBox(x, y, width, height)) {
      const rx = numberAttr(shape.attrs, 'rx', 0);
      return { type: 'rectangle', radius: Math.max(0, Math.round(rx * (units === 'objectBoundingBox' ? frame.width : 1) * 100) / 100) };
    }
    return {
      type: 'vector',
      closed: true,
      points: [
        { x: norm.x(x), y: norm.y(y) },
        { x: norm.x(x + width), y: norm.y(y) },
        { x: norm.x(x + width), y: norm.y(y + height) },
        { x: norm.x(x), y: norm.y(y + height) },
      ],
    };
  }
  if (shape.tag === 'circle' || shape.tag === 'ellipse') {
    const cx = numberAttr(shape.attrs, 'cx', 0);
    const cy = numberAttr(shape.attrs, 'cy', 0);
    const rx = shape.tag === 'circle' ? numberAttr(shape.attrs, 'r', 0) : numberAttr(shape.attrs, 'rx', 0);
    const ry = shape.tag === 'circle' ? numberAttr(shape.attrs, 'r', 0) : numberAttr(shape.attrs, 'ry', 0);
    if (rx <= 0 || ry <= 0) return undefined;
    if (isFullBox(cx - rx, cy - ry, rx * 2, ry * 2)) return { type: 'ellipse' };
    // Four-node cubic Bézier approximation of the ellipse (kappa ≈ 0.5523),
    // counterclockwise: right → bottom → left → top. Handles are relative offsets
    // rescaled into element-normalized units.
    const k = 0.5523;
    const kx = norm.scaleX(rx * k);
    const ky = norm.scaleY(ry * k);
    const points = [
      { x: norm.x(cx + rx), y: norm.y(cy), inX: 0, inY: ky, outX: 0, outY: -ky },
      { x: norm.x(cx), y: norm.y(cy + ry), inX: kx, inY: 0, outX: -kx, outY: 0 },
      { x: norm.x(cx - rx), y: norm.y(cy), inX: 0, inY: -ky, outX: 0, outY: ky },
      { x: norm.x(cx), y: norm.y(cy - ry), inX: -kx, inY: 0, outX: kx, outY: 0 },
    ];
    return { type: 'vector', closed: true, points };
  }
  if (shape.tag === 'polygon' || shape.tag === 'polyline') {
    const numbers = parseNumbers(attr(shape.attrs, 'points') ?? '');
    if (numbers.length < 6 || numbers.length % 2 !== 0) return undefined;
    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: norm.x(numbers[i]), y: norm.y(numbers[i + 1]) });
    return { type: 'vector', closed: shape.tag === 'polygon', points };
  }
  if (shape.tag === 'path') {
    const data = attr(shape.attrs, 'd') ?? '';
    const parsed = parseSvgPathData(data, IDENTITY, warnings, id);
    if (!parsed) return undefined;
    // parseSvgPathData normalizes to the path bounding box; rescale into element-frame units.
    const points = parsed.points.map((point) => {
      const sceneX = parsed.x + point.x * parsed.width;
      const sceneY = parsed.y + point.y * parsed.height;
      const result: { x: number; y: number; inX?: number; inY?: number; outX?: number; outY?: number } = {
        x: norm.x(sceneX),
        y: norm.y(sceneY),
      };
      if (point.inX !== undefined || point.inY !== undefined) {
        result.inX = (point.inX ?? 0) * norm.scaleX(parsed.width);
        result.inY = (point.inY ?? 0) * norm.scaleY(parsed.height);
      }
      if (point.outX !== undefined || point.outY !== undefined) {
        result.outX = (point.outX ?? 0) * norm.scaleX(parsed.width);
        result.outY = (point.outY ?? 0) * norm.scaleY(parsed.height);
      }
      return result;
    });
    if (points.length < 3) return undefined;
    return { type: 'vector', closed: parsed.closed, points };
  }
  return undefined;
}

function maskFromImport(attrs: XmlAttributes, frame: { x: number; y: number; width: number; height: number }, clipDefs: ImportedClipMap | undefined, warnings: string[], id: string): NonNullable<DesignElement['mask']> | undefined {
  const metadata = attr(attrs, 'data-wriven-mask');
  if (metadata) {
    try {
      const parsed = imageMaskSchema.safeParse(JSON.parse(metadata));
      if (parsed.success) return parsed.data;
      warnings.push(`${id}: embedded mask metadata is invalid; mask ignored`);
    } catch {
      warnings.push(`${id}: embedded mask metadata is invalid JSON; mask ignored`);
    }
    return undefined;
  }
  const clipRef = (attr(attrs, 'clip-path') ?? '').match(/^url\(#([^)]+)\)$/);
  if (!clipRef) return undefined;
  const definition = clipDefs?.get(clipRef[1]);
  if (!definition) {
    warnings.push(`${id}: clip-path reference #${clipRef[1]} could not be resolved; clip ignored`);
    return undefined;
  }
  if (definition.shapes.length > 1) {
    warnings.push(`${id}: multi-shape clipPath is outside the supported subset; first shape used`);
  }
  return maskFromClipShape(definition.shapes[0], definition.units, frame, warnings, id);
}

function importNodes(nodes: XmlNode[], context: {
  matrix: Matrix;
  placement: Matrix;
  groupId?: string;
  pageId: string;
  used: Set<string>;
  warnings: string[];
  output: DesignElement[];
  gradients?: ImportedGradientMap;
  clipDefs?: ImportedClipMap;
  assets?: DesignDocument['assets'];
}): void {
  for (const node of nodes) {
    const tag = tagName(node)?.toLowerCase();
    if (!tag || tag === '#text') continue;
    if (tag === 'svg' || tag === 'g') {
      const attrs = nodeAttributes(node);
      const ownGroup = tag === 'g' ? sanitizeId(attr(attrs, 'id'), 'group', context.used) : context.groupId;
      warnUnsupportedTransform(attr(attrs, 'transform'), attr(attrs, 'id') ?? tag, context.warnings);
      importNodes(nodeChildren(node, tagName(node) ?? tag), {
        ...context,
        matrix: multiply(context.matrix, parseTransform(attr(attrs, 'transform'))),
        groupId: ownGroup,
      });
      continue;
    }
    if (tag === 'defs' || tag === 'metadata' || tag === 'title' || tag === 'desc' || tag === 'lineargradient' || tag === 'radialgradient' || tag === 'stop' || tag === 'filter' || tag === 'fedropshadow' || tag === 'fegaussianblur') continue;
    if (!['rect', 'circle', 'ellipse', 'line', 'path', 'polygon', 'polyline', 'text', 'image'].includes(tag)) {
      context.warnings.push(`unsupported SVG element <${tag}> skipped`);
      continue;
    }
    const attrs = nodeAttributes(node);
    const style = parseStyle(attr(attrs, 'style'));
    const rawElementId = attr(attrs, 'id') ?? tag;
    warnUnsupportedTransform(attr(attrs, 'transform') ?? style.transform, rawElementId, context.warnings);
    const matrix = multiply(context.placement, multiply(context.matrix, parseTransform(attr(attrs, 'transform') ?? style.transform)));
    let frame: ReturnType<typeof transformedFrame>;
    let element: DesignElement | undefined;
    const rawId = attr(attrs, 'id') ?? tag;
    if (tag === 'image') {
      const href = attr(attrs, 'href') ?? attr(attrs, 'xlink:href') ?? attr(attrs, '@_xlink:href') ?? '';
      if (!href.startsWith('data:image/')) {
        context.warnings.push(`${rawId}: only embedded data-image SVG bitmaps are supported; image skipped`);
        continue;
      }
      frame = transformedFrame(numberAttr(attrs, 'x'), numberAttr(attrs, 'y'), numberAttr(attrs, 'width', 1), numberAttr(attrs, 'height', 1), matrix, context.warnings, rawId);
      const id = sanitizeId(attr(attrs, 'id'), 'image', context.used);
      const assetId = `${id}_asset`;
      const mimeMatch = href.match(/^data:([^;,]+)/);
      let cropX: number | undefined;
      let cropY: number | undefined;
      let cropWidth: number | undefined;
      let cropHeight: number | undefined;
      let panX = 0;
      let panY = 0;
      let mask: ImageElement['mask'];
      let adjustments: ImageElement['adjustments'];
      const metadataRaw = attr(attrs, 'data-wriven-image');
      if (metadataRaw) {
        try {
          const meta = JSON.parse(metadataRaw);
          if (Number.isFinite(Number(meta.cropX))) cropX = Number(meta.cropX);
          if (Number.isFinite(Number(meta.cropY))) cropY = Number(meta.cropY);
          if (Number.isFinite(Number(meta.cropWidth))) cropWidth = Number(meta.cropWidth);
          if (Number.isFinite(Number(meta.cropHeight))) cropHeight = Number(meta.cropHeight);
          if (Number.isFinite(Number(meta.panX))) panX = Number(meta.panX);
          if (Number.isFinite(Number(meta.panY))) panY = Number(meta.panY);
          if (meta.mask && typeof meta.mask === 'object') mask = meta.mask;
          if (meta.adjustments && typeof meta.adjustments === 'object') adjustments = meta.adjustments;
        } catch {
          context.warnings.push(`${id}: embedded image metadata is invalid JSON and was ignored`);
        }
      }
      context.assets?.push({ id: assetId, name: `${id}.png`, mimeType: mimeMatch?.[1] ?? 'image/png', dataUrl: href });
      element = {
        id,
        type: 'image',
        assetId,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        rotation: frame.rotation,
        flipX: false,
        flipY: false,
        opacity: opacityFrom(attrs, style, context.warnings, id),
        visible: style.visibility === 'hidden' || attr(attrs, 'visibility') === 'hidden' ? false : true,
        pageId: context.pageId,
        ...(context.groupId ? { groupId: context.groupId } : {}),
        ...(cropX !== undefined ? { cropX } : {}),
        ...(cropY !== undefined ? { cropY } : {}),
        ...(cropWidth !== undefined ? { cropWidth } : {}),
        ...(cropHeight !== undefined ? { cropHeight } : {}),
        panX,
        panY,
        ...(mask ? { mask } : {}),
        ...(adjustments ? { adjustments } : {}),
      } as ImageElement;
      if (!element.mask) {
        const importedMask = maskFromImport(attrs, { x: element.x, y: element.y, width: element.width, height: element.height }, context.clipDefs, context.warnings, id);
        if (importedMask) element.mask = importedMask;
      }
      context.output.push(element);
      continue;
    }
    if (tag === 'rect') {
      if (attr(attrs, 'data-wriven-background') === 'true') continue;
      frame = transformedFrame(numberAttr(attrs, 'x'), numberAttr(attrs, 'y'), numberAttr(attrs, 'width', 1), numberAttr(attrs, 'height', 1), matrix, context.warnings, rawId);
      element = shapeBase(tag, attrs, style, frame, context.groupId, context.pageId, context.used, context.warnings);
      if (attr(attrs, 'data-wriven-layout') === 'true') {
        try {
          const padding = JSON.parse(attr(attrs, 'data-wriven-padding') ?? '{}');
          const children = JSON.parse(attr(attrs, 'data-wriven-children') ?? '[]');
          const direction = attr(attrs, 'data-wriven-direction') === 'horizontal' ? 'horizontal' : 'vertical';
          const validPadding = typeof padding === 'object' && padding !== null
            && ['top', 'right', 'bottom', 'left'].every((key) => Number.isFinite(Number(padding[key])));
          const validChildren = Array.isArray(children) && children.every((entry) => entry && typeof entry.id === 'string' && (entry.mainAxis === 'fixed' || entry.mainAxis === 'fill'));
          if (!validPadding || !validChildren) throw new Error('invalid layout metadata');
          const justifyRaw = attr(attrs, 'data-wriven-justify') ?? 'start';
          const alignRaw = attr(attrs, 'data-wriven-align') ?? 'start';
          element = {
            ...element,
            type: 'layout',
            direction,
            padding: { top: Number(padding.top), right: Number(padding.right), bottom: Number(padding.bottom), left: Number(padding.left) },
            gap: Math.max(0, numberAttr(attrs, 'data-wriven-gap', 0)),
            justify: ['start', 'center', 'end', 'space-between'].includes(justifyRaw) ? justifyRaw : 'start',
            align: ['start', 'center', 'end', 'stretch'].includes(alignRaw) ? alignRaw : 'start',
            fillOpacity: Math.max(0, Math.min(1, numberAttr(attrs, 'data-wriven-fill-opacity', 0))),
            children: children.map((entry) => ({
              id: entry.id,
              mainAxis: entry.mainAxis,
              ...(entry.crossAxis ? { crossAxis: entry.crossAxis } : {}),
            })),
          } as DesignElement;
        } catch {
          context.warnings.push(`${rawId}: embedded auto-layout metadata is invalid; imported as a plain rectangle`);
        }
      }
    } else if (tag === 'circle' || tag === 'ellipse') {
      const cx = numberAttr(attrs, 'cx');
      const cy = numberAttr(attrs, 'cy');
      const rx = tag === 'circle' ? numberAttr(attrs, 'r', 1) : numberAttr(attrs, 'rx', 1);
      const ry = tag === 'circle' ? numberAttr(attrs, 'r', 1) : numberAttr(attrs, 'ry', 1);
      frame = transformedFrame(cx - rx, cy - ry, rx * 2, ry * 2, matrix, context.warnings, rawId);
      element = shapeBase(tag, attrs, style, frame, context.groupId, context.pageId, context.used, context.warnings);
    } else if (tag === 'line') {
      const x1 = numberAttr(attrs, 'x1');
      const y1 = numberAttr(attrs, 'y1');
      const x2 = numberAttr(attrs, 'x2');
      const y2 = numberAttr(attrs, 'y2');
      const negativeSlope = (x2 - x1) * (y2 - y1) < 0;
      frame = transformedFrame(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), matrix, context.warnings, rawId);
      element = shapeBase(tag, attrs, style, frame, context.groupId, context.pageId, context.used, context.warnings);
      if (negativeSlope) {
        element.flipY = true;
        if (Math.abs(frame.rotation) > 0.001) context.warnings.push(`${rawId}: transformed negative-slope line reflection is approximated`);
      }
    } else if (tag === 'polygon' || tag === 'polyline') {
      const coordinatePairs = (attr(attrs, 'points') ?? '').trim().split(/[\s,]+/).map(Number).filter((value) => Number.isFinite(value));
      if (coordinatePairs.length < 4 || coordinatePairs.length % 2 !== 0) {
        context.warnings.push(`${rawId}: invalid <${tag}> points list; element skipped`);
        continue;
      }
      const [firstX, firstY, ...rest] = coordinatePairs;
      let data = `M ${firstX} ${firstY}`;
      for (let index = 0; index < rest.length; index += 2) data += ` L ${rest[index]} ${rest[index + 1]}`;
      if (tag === 'polygon') data += ' Z';
      const parsedPath = parseSvgPathData(data, matrix, context.warnings, rawId);
      if (!parsedPath) continue;
      frame = { x: parsedPath.x, y: parsedPath.y, width: parsedPath.width, height: parsedPath.height, rotation: 0 };
      element = vectorBase(attrs, style, frame, parsedPath.points, tag === 'polygon', context.groupId, context.pageId, context.used, context.warnings, tag);
    } else if (tag === 'path') {
      const data = attr(attrs, 'd') ?? '';
      let points: VectorPoint[] | undefined;
      let closed = attr(attrs, 'data-wriven-closed') === 'true';
      const metadataPoints = attr(attrs, 'data-wriven-points');
      if (attr(attrs, 'data-wriven-vector') === 'true' && metadataPoints) {
        try {
          const parsed = JSON.parse(metadataPoints) as VectorPoint[];
          if (Array.isArray(parsed) && parsed.length >= 2) points = parsed;
        } catch {
          context.warnings.push(`${rawId}: embedded vector point metadata is invalid; path data fallback used`);
        }
      }
      if (points) {
        frame = transformedFrame(
          numberAttr(attrs, 'data-wriven-x'),
          numberAttr(attrs, 'data-wriven-y'),
          numberAttr(attrs, 'data-wriven-width', 1),
          numberAttr(attrs, 'data-wriven-height', 1),
          matrix,
          context.warnings,
          rawId,
        );
      } else {
        const parsedPath = parseSvgPathData(data, matrix, context.warnings, rawId);
        if (!parsedPath) continue;
        points = parsedPath.points;
        closed = parsedPath.closed;
        frame = { x: parsedPath.x, y: parsedPath.y, width: parsedPath.width, height: parsedPath.height, rotation: 0 };
      }
      element = vectorBase(attrs, style, frame, points, closed, context.groupId, context.pageId, context.used, context.warnings);
    } else {
      const children = nodeChildren(node, tagName(node) ?? 'text');
      const content = extractText(children).replace(/\s+$/g, '');
      if (!content.trim()) continue;
      const fontSize = Number.parseFloat(style['font-size'] ?? attr(attrs, 'font-size') ?? '48') || 48;
      const id = sanitizeId(attr(attrs, 'id'), 'text', context.used);
      const styleRanges: TextElement['styleRanges'] = [];
      let cursor = 0;
      let spansFlattened = false;
      for (const child of children) {
        const childTag = tagName(child);
        if (childTag === '#text') {
          cursor += String(child['#text'] ?? '').length;
          continue;
        }
        if (childTag !== 'tspan') {
          spansFlattened = true;
          continue;
        }
        const spanAttrs = nodeAttributes(child);
        const spanStyle = parseStyle(attr(spanAttrs, 'style'));
        const spanText = extractText(nodeChildren(child, 'tspan'));
        const start = cursor;
        cursor += spanText.length;
        const rangeStyle: Record<string, unknown> = {};
        const spanFill = spanStyle.fill ?? attr(spanAttrs, 'fill');
        if (spanFill) {
          const parsed = parseColor(spanFill, '', context.warnings, id);
          if (parsed) rangeStyle.color = parsed;
        }
        const spanWeight = Number.parseFloat(spanStyle['font-weight'] ?? attr(spanAttrs, 'font-weight') ?? '');
        if (Number.isFinite(spanWeight)) rangeStyle.fontWeight = spanWeight;
        const spanFontSize = Number.parseFloat(spanStyle['font-size'] ?? attr(spanAttrs, 'font-size') ?? '');
        if (Number.isFinite(spanFontSize)) rangeStyle.fontSize = spanFontSize;
        const spanFamily = (spanStyle['font-family'] ?? attr(spanAttrs, 'font-family') ?? '').replace(/['"]/g, '').split(',')[0].trim();
        if (spanFamily) rangeStyle.fontFamily = spanFamily;
        if ((spanStyle['font-style'] ?? attr(spanAttrs, 'font-style')) === 'italic') rangeStyle.fontStyle = 'italic';
        if ((spanStyle['text-decoration'] ?? attr(spanAttrs, 'text-decoration') ?? '').includes('underline')) rangeStyle.underline = true;
        if (attr(spanAttrs, 'x') !== undefined || attr(spanAttrs, 'y') !== undefined || attr(spanAttrs, 'dx') !== undefined || attr(spanAttrs, 'dy') !== undefined) spansFlattened = true;
        if (Object.keys(rangeStyle).length && spanText.length) {
          styleRanges.push({ start, end: start + spanText.length, style: rangeStyle as TextElement['styleRanges'][number]['style'] });
        }
      }
      if (spansFlattened) {
        context.warnings.push(`${id}: positioned text spans are flattened into one semantic text layer`);
      }
      unsupportedAttrs(tag, attrs, context.warnings, id);
      const width = numberAttr(attrs, 'data-wriven-width', Math.max(20, content.length * fontSize * 0.58));
      const height = numberAttr(attrs, 'data-wriven-height', fontSize * 1.2);
      const sourceX = attr(attrs, 'data-wriven-x') !== undefined ? numberAttr(attrs, 'data-wriven-x') : numberAttr(attrs, 'x');
      const sourceY = attr(attrs, 'data-wriven-y') !== undefined ? numberAttr(attrs, 'data-wriven-y') : numberAttr(attrs, 'y') - fontSize;
      frame = transformedFrame(sourceX, sourceY, width, height, matrix, context.warnings, rawId);
      const anchor = style['text-anchor'] ?? attr(attrs, 'text-anchor');
      const decoration = style['text-decoration'] ?? attr(attrs, 'text-decoration') ?? '';
      const weight = Number.parseFloat(style['font-weight'] ?? attr(attrs, 'font-weight') ?? '400');
      element = {
        id,
        type: 'text',
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        rotation: frame.rotation,
        flipX: false,
        flipY: false,
        opacity: opacityFrom(attrs, style, context.warnings, id),
        locked: false,
        visible: visibilityFrom(attrs, style),
        groupId: context.groupId,
        pageId: context.pageId,
        content,
        fontFamily: (style['font-family'] ?? attr(attrs, 'font-family') ?? 'Inter').replace(/['"]/g, '').split(',')[0].trim() || 'Inter',
        fontSize,
        fontWeight: Number.isFinite(weight) ? weight : 400,
        color: parseColor(style.fill ?? attr(attrs, 'fill'), '#111827', context.warnings, id),
        align: anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left',
        lineHeight: numberAttr(attrs, 'data-wriven-line-height', 1.2),
        fontStyle: (style['font-style'] ?? attr(attrs, 'font-style')) === 'italic' ? 'italic' : 'normal',
        underline: decoration.includes('underline'),
        letterSpacing: Number.parseFloat(style['letter-spacing'] ?? attr(attrs, 'letter-spacing') ?? '0') || 0,
        styleRanges,
        tags: ['svg-import'],
      } as TextElement;
    }
    if (element) {
      // Restore token references and component linkage from data-wriven metadata.
      const fillToken = attr(attrs, 'data-wriven-fill-token');
      const strokeToken = attr(attrs, 'data-wriven-stroke-token');
      const colorToken = attr(attrs, 'data-wriven-color-token');
      const textStyleToken = attr(attrs, 'data-wriven-textstyle-token');
      if (fillToken) element.fillTokenId = fillToken;
      if (strokeToken) element.strokeTokenId = strokeToken;
      if (colorToken) element.colorTokenId = colorToken;
      if (textStyleToken) element.textStyleTokenId = textStyleToken;
      const componentIdAttr = attr(attrs, 'data-wriven-component-id');
      const componentNodeAttr = attr(attrs, 'data-wriven-component-node');
      const componentInstanceAttr = attr(attrs, 'data-wriven-component-instance');
      if (componentIdAttr) element.componentId = componentIdAttr;
      if (componentNodeAttr) element.componentNodeId = componentNodeAttr;
      if (componentInstanceAttr) element.componentInstanceId = componentInstanceAttr;
      const overridesAttr = attr(attrs, 'data-wriven-component-overrides');
      if (overridesAttr) {
        try {
          const parsed = JSON.parse(overridesAttr);
          if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') && parsed.length <= 100) {
            element.componentOverrides = parsed;
          }
        } catch {
          context.warnings.push(`${element.id}: component override metadata is invalid and was dropped`);
        }
      }
      if (element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector' || element.type === 'layout') {
        const gradient = gradientForElement(attrs, style, context.gradients, context.warnings, element.id);
        if (gradient) {
          (element as unknown as ShapeElement).gradient = gradient;
          if (!element.fillTokenId) (element as unknown as ShapeElement).fill = gradient.stops[0]?.color ?? element.fill;
        }
      }
      const rotationMeta = attr(attrs, 'data-wriven-rotation');
      if (rotationMeta !== undefined && Number.isFinite(Number(rotationMeta))) {
        // Exact metadata supersedes the approximate matrix decomposition for this element.
        for (let w = context.warnings.length - 1; w >= 0; w -= 1) {
          if (context.warnings[w] === `${rawId}: non-uniform/negative/sheared transform approximated into semantic frame`) context.warnings.splice(w, 1);
        }
        element.rotation = Number(rotationMeta);
        element.x = numberAttr(attrs, 'data-wriven-x', element.x);
        element.y = numberAttr(attrs, 'data-wriven-y', element.y);
        element.width = numberAttr(attrs, 'data-wriven-width', element.width);
        element.height = numberAttr(attrs, 'data-wriven-height', element.height);
      }
      if (attr(attrs, 'data-wriven-flip-x') === 'true') element.flipX = true;
      if (attr(attrs, 'data-wriven-flip-y') === 'true') element.flipY = true;
      const shadowRaw = attr(attrs, 'data-wriven-shadow');
      if (shadowRaw && !element.shadow) {
        try {
          const parsed = JSON.parse(shadowRaw);
          if (parsed && typeof parsed === 'object' && typeof parsed.color === 'string') {
            element.shadow = {
              color: parsed.color,
              opacity: Number.isFinite(Number(parsed.opacity)) ? Math.max(0, Math.min(1, Number(parsed.opacity))) : 1,
              blur: Number.isFinite(Number(parsed.blur)) ? Math.max(0, Number(parsed.blur)) : 12,
              offsetX: Number.isFinite(Number(parsed.offsetX)) ? Number(parsed.offsetX) : 0,
              offsetY: Number.isFinite(Number(parsed.offsetY)) ? Number(parsed.offsetY) : 6,
            };
          }
        } catch {
          context.warnings.push(`${element.id}: shadow metadata is invalid JSON and was ignored`);
        }
      }
      if (!element.mask) {
        const importedMask = maskFromImport(attrs, { x: element.x, y: element.y, width: element.width, height: element.height }, context.clipDefs, context.warnings, element.id);
        if (importedMask) element.mask = importedMask;
      }
      context.output.push(element);
    }
  }
}

export function importSvgToElements(svg: string, options: { pageId: string; existingIds?: string[]; x?: number; y?: number; scale?: number }): SvgImportResult {
  if (/<!doctype|<!entity/i.test(svg)) throw new Error('SVG import blocked doctype/entity declarations');
  if (/<\s*script[\s>]/i.test(svg)) throw new Error('SVG import blocked unsafe element: script');
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    preserveOrder: true,
    trimValues: false,
    parseTagValue: false,
    parseAttributeValue: false,
  });
  const parsed = parser.parse(svg) as XmlNode[];
  scanSecurity(parsed);
  const root = parsed.find((node) => tagName(node)?.toLowerCase() === 'svg');
  if (!root) throw new Error('SVG import requires an <svg> root element');
  const used = new Set(options.existingIds ?? []);
  const scale = options.scale ?? 1;
  const placement: Matrix = [scale, 0, 0, scale, options.x ?? 0, options.y ?? 0];
  const output: DesignElement[] = [];
  const importedAssets: DesignDocument['assets'] = [];
  const warnings: string[] = [];
  const rootAttrs = nodeAttributes(root);
  let rootMatrix = IDENTITY;
  const viewBoxParts = parseNumbers(attr(rootAttrs, 'viewBox') ?? '');
  if (viewBoxParts.length === 4) {
    const [minX, minY, viewWidth, viewHeight] = viewBoxParts;
    const viewportWidth = Number.parseFloat(attr(rootAttrs, 'width') ?? '') || viewWidth;
    const viewportHeight = Number.parseFloat(attr(rootAttrs, 'height') ?? '') || viewHeight;
    if (viewWidth > 0 && viewHeight > 0) {
      const preserve = (attr(rootAttrs, 'preserveAspectRatio') ?? 'xMidYMid meet').trim();
      const [align = 'xMidYMid', meetOrSlice = 'meet'] = preserve.split(/\s+/);
      const scaleX = viewportWidth / viewWidth;
      const scaleY = viewportHeight / viewHeight;
      if (align === 'none') {
        rootMatrix = [scaleX, 0, 0, scaleY, -minX * scaleX, -minY * scaleY];
      } else {
        const scale = meetOrSlice === 'slice' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
        const extraX = viewportWidth - viewWidth * scale;
        const extraY = viewportHeight - viewHeight * scale;
        const offsetX = align.startsWith('xMin') ? 0 : align.startsWith('xMax') ? extraX : extraX / 2;
        const offsetY = align.includes('YMin') ? 0 : align.includes('YMax') ? extraY : extraY / 2;
        rootMatrix = [scale, 0, 0, scale, offsetX - minX * scale, offsetY - minY * scale];
      }
    }
  } else if (attr(rootAttrs, 'viewBox')) {
    warnings.push('SVG viewBox could not be parsed and was ignored');
  }
  let background: string | undefined;
  for (const child of nodeChildren(root, 'svg')) {
    if (tagName(child)?.toLowerCase() === 'rect' && attr(nodeAttributes(child), 'data-wriven-background') === 'true') {
      background = attr(nodeAttributes(child), 'fill');
    }
  }
  let tokens: DesignDocument['tokens'] | undefined;
  let components: DesignDocument['components'] | undefined;
  const tokensAttr = attr(rootAttrs, 'data-wriven-tokens');
  if (tokensAttr) {
    try {
      const parsed = JSON.parse(tokensAttr);
      if (Array.isArray(parsed) && parsed.length <= 500 && parsed.every((token) => token && typeof token.id === 'string' && typeof token.type === 'string')) {
        tokens = parsed as DesignDocument['tokens'];
      } else {
        warnings.push('embedded design-token metadata is malformed and was ignored');
      }
    } catch {
      warnings.push('embedded design-token metadata is invalid JSON and was ignored');
    }
  }
  const componentsAttr = attr(rootAttrs, 'data-wriven-components');
  if (componentsAttr) {
    try {
      const parsed = JSON.parse(componentsAttr);
      if (Array.isArray(parsed) && parsed.length <= 100 && parsed.every((component) => component && typeof component.id === 'string' && Array.isArray(component.elements))) {
        components = parsed as DesignDocument['components'];
      } else {
        warnings.push('embedded component metadata is malformed and was ignored');
      }
    } catch {
      warnings.push('embedded component metadata is invalid JSON and was ignored');
    }
  }
    const gradients: ImportedGradientMap = new Map();
  collectGradientDefinitions(nodeChildren(root, 'svg'), gradients);
  const clipDefs: ImportedClipMap = new Map();
  collectClipPathDefinitions(nodeChildren(root, 'svg'), clipDefs);
  importNodes(nodeChildren(root, 'svg'), {
    matrix: rootMatrix,
    placement,
    pageId: options.pageId,
    used,
    warnings,
    output,
    gradients,
    clipDefs,
    assets: importedAssets,
  });
  if (!output.length) throw new Error('SVG import did not contain any supported editable layers');
  // Remap auto-layout child references from original SVG ids to sanitized import ids.
  const outputIds = new Set(output.map((element) => element.id));
  const importIdFor = (rawId: string): string | undefined => {
    const base = rawId.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    if (!base) return undefined;
    const candidate = `svg_${base}`;
    if (outputIds.has(candidate)) return candidate;
    for (let suffix = 2; suffix <= output.length + 1; suffix += 1) {
      const suffixed = `${candidate}_${suffix}`;
      if (outputIds.has(suffixed)) return suffixed;
    }
    return undefined;
  };
  for (const element of output) {
    if (element.type !== 'layout') continue;
    const remapped: typeof element.children = [];
    for (const entry of element.children) {
      const resolved = importIdFor(entry.id);
      if (resolved) {
        remapped.push({ ...entry, id: resolved });
      } else {
        warnings.push(`${element.id}: auto-layout child ${entry.id} could not be resolved in the imported SVG and was dropped`);
      }
    }
    element.children = remapped;
    // An empty layout frame is still valid, but children pointing to non-imported elements are not.
  }
  return { elements: output, warnings: [...new Set(warnings)], ...(background ? { background } : {}), ...(tokens ? { tokens } : {}), ...(components ? { components } : {}), ...(importedAssets.length ? { assets: importedAssets } : {}) };
}
