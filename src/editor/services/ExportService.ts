import { StaticCanvas } from 'fabric';
import { getPageElements, type DesignDocument } from '../models/document';
import { createFabricObject } from '../renderer/fabricObjects';

export type ExportFormat = 'png' | 'jpeg';

export class ExportService {
  async render(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1): Promise<string> {
    const host = window.document.createElement('canvas');
    host.width = document.width;
    host.height = document.height;
    const canvas = new StaticCanvas(host, {
      width: document.width,
      height: document.height,
      backgroundColor: document.background,
      enableRetinaScaling: false,
      renderOnAddRemove: false,
    });

    for (const element of getPageElements(document)) {
      if (!element.visible) continue;
      canvas.add(await createFabricObject(element, document));
    }
    canvas.renderAll();
    const dataUrl = canvas.toDataURL({
      format,
      quality: format === 'jpeg' ? 0.92 : 1,
      multiplier,
    });
    canvas.dispose();
    host.remove();
    return dataUrl;
  }

  async exportFile(document: DesignDocument, format: ExportFormat = 'png', multiplier = 1): Promise<void> {
    const dataUrl = await this.render(document, format, multiplier);
    const anchor = window.document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = `${document.name.replace(/[^a-z0-9-_]+/gi, '-').replace(/-+/g, '-').toLowerCase() || 'wriven-design'}@${multiplier}x.${format === 'jpeg' ? 'jpg' : 'png'}`;
    anchor.click();
  }
}

export const exportService = new ExportService();
