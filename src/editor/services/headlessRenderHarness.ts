import { exportService } from './ExportService';
import type { DesignDocument } from '../models/document';

declare global {
  interface Window {
    __wrivenRenderDocument?: (document: DesignDocument, format: 'png' | 'jpeg', multiplier: number) => Promise<string>;
  }
}

window.__wrivenRenderDocument = (document, format, multiplier) => exportService.render(document, format, multiplier);
