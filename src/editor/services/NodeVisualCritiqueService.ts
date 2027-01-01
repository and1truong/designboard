import { renderDocumentImage } from './HeadlessDesignService';
import { evaluateGeneratedDesignVisual } from './VisualGenerationQualityService';
import type { VisualCritiqueEnvironment } from '../visualCritique';
import type { DesignDocument } from '../models/document';

export const nodeVisualCritiqueEnvironment: VisualCritiqueEnvironment = {
  async renderPreview(document: DesignDocument): Promise<string> {
    const png = await renderDocumentImage(document, 'png', 1);
    return `data:image/png;base64,${png.toString('base64')}`;
  },
  evaluateRaster: (document: DesignDocument) => evaluateGeneratedDesignVisual(document),
};
