import type { DesignDocument, DesignElement } from '../models/document';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function transform(element: DesignElement): string {
  const scaleX = element.flipX ? -1 : 1;
  const scaleY = element.flipY ? -1 : 1;
  const flip = element.flipX || element.flipY
    ? ` translate(${element.width / 2} ${element.height / 2}) scale(${scaleX} ${scaleY}) translate(${-element.width / 2} ${-element.height / 2})`
    : '';
  return `translate(${element.x} ${element.y}) rotate(${element.rotation})${flip}`;
}

function renderElement(element: DesignElement, document: DesignDocument): string {
  if (!element.visible) return '';
  const opacity = `opacity="${element.opacity}"`;
  const transformAttribute = `transform="${transform(element)}"`;

  if (element.type === 'text') {
    const align = element.align === 'center' ? 'center' : element.align === 'right' ? 'right' : 'left';
    const justify = element.align === 'center' ? 'center' : element.align === 'right' ? 'flex-end' : 'flex-start';
    const html = `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${element.width}px;height:${element.height}px;overflow:hidden;display:flex;justify-content:${justify};align-items:flex-start;font-family:${escapeXml(element.fontFamily)},Arial,sans-serif;font-size:${element.fontSize}px;font-weight:${element.fontWeight};line-height:${element.lineHeight};color:${element.color};text-align:${align};white-space:pre-wrap;box-sizing:border-box;">${escapeXml(element.content)}</div>`;
    return `<g ${transformAttribute} ${opacity}><foreignObject x="0" y="0" width="${element.width}" height="${element.height}">${html}</foreignObject></g>`;
  }

  if (element.type === 'image') {
    const asset = document.assets.find((item) => item.id === element.assetId);
    if (!asset) {
      return `<g ${transformAttribute} ${opacity}><rect width="${element.width}" height="${element.height}" fill="#FEE2E2" stroke="#EF4444" stroke-width="2"/></g>`;
    }
    return `<g ${transformAttribute} ${opacity}><image href="${asset.dataUrl}" x="0" y="0" width="${element.width}" height="${element.height}" preserveAspectRatio="none"/></g>`;
  }

  if (element.type === 'ellipse') {
    return `<g ${transformAttribute} ${opacity}><ellipse cx="${element.width / 2}" cy="${element.height / 2}" rx="${element.width / 2}" ry="${element.height / 2}" fill="${element.fill}" stroke="${element.strokeWidth > 0 ? element.stroke : 'transparent'}" stroke-width="${element.strokeWidth}"/></g>`;
  }

  if (element.type === 'line') {
    return `<g ${transformAttribute} ${opacity}><line x1="0" y1="0" x2="${Math.max(1, element.width)}" y2="${Math.max(1, element.height)}" stroke="${element.stroke}" stroke-width="${Math.max(1, element.strokeWidth)}" stroke-linecap="round"/></g>`;
  }

  return `<g ${transformAttribute} ${opacity}><rect width="${element.width}" height="${element.height}" rx="${element.radius}" ry="${element.radius}" fill="${element.fill}" stroke="${element.strokeWidth > 0 ? element.stroke : 'transparent'}" stroke-width="${element.strokeWidth}"/></g>`;
}

export function renderDocumentToSvg(document: DesignDocument): string {
  const elements = document.elements.map((element) => renderElement(element, document)).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${document.width}" height="${document.height}" viewBox="0 0 ${document.width} ${document.height}"><rect width="100%" height="100%" fill="${document.background}"/>${elements}</svg>`;
}

export function renderDocumentToHtml(document: DesignDocument): string {
  const svg = renderDocumentToSvg(document);
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:${document.background};width:${document.width}px;height:${document.height}px;overflow:hidden}svg{display:block}</style></head><body>${svg}</body></html>`;
}
