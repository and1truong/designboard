import type { TemplateId, TemplateVariables } from './templates';
import { createTemplateDocument } from './templates';
import type { DesignDocument, DesignElement, DesignPage, PageFrame } from './models/document';
import { createUniqueId, validateDocument } from './models/document';

export interface SafeAreaSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  basis: 'platform' | 'editor-heuristic';
}

export interface PresetSource {
  label: string;
  url: string;
  kind: 'official' | 'secondary' | 'editor-heuristic';
}

export interface FormatPreset {
  id: string;
  version: string;
  platform: 'instagram' | 'facebook' | 'x' | 'cross-platform';
  name: string;
  width: number;
  height: number;
  aspectRatio: string;
  layoutHint: string;
  safeArea?: SafeAreaSpec;
  sources: PresetSource[];
  checkedAt: string;
}

const checkedAt = '2027-01-01';
const instagramHelp: PresetSource = {
  label: 'Instagram Help Center: image resolution of photos you share on Instagram',
  url: 'https://help.instagram.com/1631821640426723',
  kind: 'official',
};
const instagramPublishing: PresetSource = {
  label: 'Meta Instagram Platform content publishing image specifications',
  url: 'https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media',
  kind: 'official',
};
const facebookLinkShare: PresetSource = {
  label: 'Meta for Developers: Images in Link Shares',
  url: 'https://developers.facebook.com/documentation/sharing/webmasters/images',
  kind: 'official',
};
const facebookCoverHelp: PresetSource = {
  label: 'Facebook Help: Page profile picture and cover photo dimensions',
  url: 'https://www.facebook.com/help/125379114252045',
  kind: 'official',
};
const facebookCoverGuide: PresetSource = {
  label: 'One Design Facebook image size guide, high-resolution cover canvas recommendation',
  url: 'https://one.design/guides/facebook-image-sizes',
  kind: 'secondary',
};
const xHelp: PresetSource = {
  label: 'X Help Center: How to post photos or GIFs on X',
  url: 'https://help.x.com/en/using-x/posting-gifs-and-pictures',
  kind: 'official',
};
const xCanvasGuide: PresetSource = {
  label: 'Media Cheat Sheet X in-feed image canvas recommendation',
  url: 'https://mediacheatsheet.com/platform/x-twitter/',
  kind: 'secondary',
};
const storyGuide: PresetSource = {
  label: 'Buffer Instagram image size guide, 1080×1920 Story recommendation',
  url: 'https://buffer.com/resources/instagram-image-size/',
  kind: 'secondary',
};

export const FORMAT_PRESETS: FormatPreset[] = [
  {
    id: 'instagram-square',
    version: '2027-01-01',
    platform: 'instagram',
    name: 'Instagram Post / Carousel · Square',
    width: 1080,
    height: 1080,
    aspectRatio: '1:1',
    layoutHint: 'Cover, content and call-to-action cards',
    sources: [instagramHelp, instagramPublishing],
    checkedAt,
  },
  {
    id: 'instagram-portrait',
    version: '2027-01-01',
    platform: 'instagram',
    name: 'Instagram Post · Portrait',
    width: 1080,
    height: 1350,
    aspectRatio: '4:5',
    layoutHint: 'Vertical feed cover, details and CTA',
    sources: [instagramPublishing, instagramHelp],
    checkedAt,
  },
  {
    id: 'social-story',
    version: '2027-01-01',
    platform: 'cross-platform',
    name: 'Instagram / Facebook Story',
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
    layoutHint: 'Full-screen vertical image, headline and action inside the safe area',
    safeArea: { x: 72, y: 214, width: 936, height: 1420, label: 'Story text safe area', basis: 'editor-heuristic' },
    sources: [storyGuide],
    checkedAt,
  },
  {
    id: 'x-post',
    version: '2027-01-01',
    platform: 'x',
    name: 'X Post · Landscape',
    width: 1600,
    height: 900,
    aspectRatio: '16:9',
    layoutHint: 'Landscape visual and short headline',
    sources: [xHelp, xCanvasGuide],
    checkedAt,
  },
  {
    id: 'facebook-cover',
    version: '2027-01-01',
    platform: 'facebook',
    name: 'Facebook Page Cover / Banner',
    width: 1640,
    height: 624,
    aspectRatio: '2.63:1',
    layoutHint: 'Logo and headline centered; preview desktop/mobile crop',
    safeArea: { x: 220, y: 72, width: 1200, height: 480, label: 'Cover central safe area', basis: 'editor-heuristic' },
    sources: [facebookCoverHelp, facebookCoverGuide],
    checkedAt,
  },
  {
    id: 'facebook-square',
    version: '2027-01-01',
    platform: 'facebook',
    name: 'Facebook Photo / Post · Square',
    width: 1080,
    height: 1080,
    aspectRatio: '1:1',
    layoutHint: 'Main photo, caption and offer',
    sources: [facebookCoverGuide],
    checkedAt,
  },
  {
    id: 'facebook-portrait',
    version: '2027-01-01',
    platform: 'facebook',
    name: 'Facebook Photo / Post · Portrait',
    width: 1080,
    height: 1350,
    aspectRatio: '4:5',
    layoutHint: 'Vertical main photo and caption',
    sources: [facebookCoverGuide],
    checkedAt,
  },
  {
    id: 'facebook-link-post',
    version: '2027-01-01',
    platform: 'facebook',
    name: 'Facebook Post / Link Preview',
    width: 1200,
    height: 630,
    aspectRatio: '1.91:1',
    layoutHint: 'Product image, offer and call to action',
    sources: [facebookLinkShare],
    checkedAt,
  },
];

export function listFormatPresets(): FormatPreset[] {
  return FORMAT_PRESETS.map((preset) => structuredClone(preset));
}

export function findFormatPreset(id: string): FormatPreset | undefined {
  return FORMAT_PRESETS.find((item) => item.id === id);
}

export function getFormatPreset(id: string): FormatPreset {
  const preset = FORMAT_PRESETS.find((item) => item.id === id);
  if (!preset) throw new Error(`Unknown format preset: ${id}`);
  return preset;
}

function presetMetadata(preset: FormatPreset): Pick<DesignPage, 'width' | 'height' | 'presetId' | 'presetVersion'> {
  return { width: preset.width, height: preset.height, presetId: preset.id, presetVersion: preset.version };
}

export function createPresetDocument(presetId: string, template: TemplateId = 'blank', variables: TemplateVariables = {}, name?: string): DesignDocument {
  const preset = getFormatPreset(presetId);
  const document = createTemplateDocument(template, preset.width, preset.height, variables);
  document.name = name?.trim() || preset.name;
  document.pages[0].name = preset.name;
  Object.assign(document.pages[0], presetMetadata(preset));
  return validateDocument(document);
}

export function instantiateTemplateElements(source: DesignDocument, targetPageId: string, existingIds: readonly string[]): DesignElement[] {
  const taken = new Set(existingIds);
  return source.elements.map((element) => {
    const copy = structuredClone(element);
    copy.id = createUniqueId(element.type, taken);
    taken.add(copy.id);
    copy.pageId = targetPageId;
    return copy;
  });
}

export function createPresetPagePayload(presetId: string, id: string, name: string): DesignPage {
  const preset = getFormatPreset(presetId);
  return { id, name, ...presetMetadata(preset) };
}

export function scaleElementsToFrame(elements: readonly DesignElement[], source: PageFrame, target: PageFrame): DesignElement[] {
  const scale = Math.min(target.width / source.width, target.height / source.height);
  const offsetX = (target.width - source.width * scale) / 2;
  const offsetY = (target.height - source.height * scale) / 2;
  return elements.map((element) => {
    const copy = structuredClone(element);
    copy.x = Math.round((copy.x * scale + offsetX) * 100) / 100;
    copy.y = Math.round((copy.y * scale + offsetY) * 100) / 100;
    copy.width = Math.max(1, Math.round(copy.width * scale * 100) / 100);
    copy.height = Math.max(1, Math.round(copy.height * scale * 100) / 100);
    if (copy.type === 'text') {
      copy.fontSize = Math.max(4, Math.round(copy.fontSize * scale * 100) / 100);
      copy.letterSpacing = Math.round(copy.letterSpacing * scale * 100) / 100;
      copy.styleRanges = copy.styleRanges.map((range) => ({
        ...range,
        style: {
          ...range.style,
          ...(range.style.fontSize !== undefined ? { fontSize: Math.max(4, Math.round(range.style.fontSize * scale * 100) / 100) } : {}),
        },
      }));
    }
    if (copy.shadow) {
      copy.shadow.blur = Math.round(copy.shadow.blur * scale * 100) / 100;
      copy.shadow.offsetX = Math.round(copy.shadow.offsetX * scale * 100) / 100;
      copy.shadow.offsetY = Math.round(copy.shadow.offsetY * scale * 100) / 100;
    }
    if (copy.type === 'image') {
      copy.panX = Math.round(copy.panX * scale * 100) / 100;
      copy.panY = Math.round(copy.panY * scale * 100) / 100;
    }
    if (copy.type === 'layout') {
      copy.gap = Math.round(copy.gap * scale * 100) / 100;
      copy.padding = {
        top: Math.round(copy.padding.top * scale * 100) / 100,
        right: Math.round(copy.padding.right * scale * 100) / 100,
        bottom: Math.round(copy.padding.bottom * scale * 100) / 100,
        left: Math.round(copy.padding.left * scale * 100) / 100,
      };
    }
    if (copy.type !== 'text' && copy.type !== 'image') {
      copy.strokeWidth = Math.round(copy.strokeWidth * scale * 100) / 100;
      if (copy.type !== 'vector' && copy.type !== 'layout') copy.radius = Math.round(copy.radius * scale * 100) / 100;
    }
    return copy;
  });
}

export function presetDimensionsMatch(page: DesignPage, preset: FormatPreset): boolean {
  return page.width === preset.width && page.height === preset.height && page.presetId === preset.id;
}

export function safeAreaForPage(page: DesignPage): SafeAreaSpec | undefined {
  if (!page.presetId) return undefined;
  const preset = findFormatPreset(page.presetId);
  if (!preset?.safeArea || !presetDimensionsMatch(page, preset)) return undefined;
  return preset.safeArea;
}
