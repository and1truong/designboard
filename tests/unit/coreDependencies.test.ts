import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const coreFiles = [
  'src/editor/core/EditorCore.ts',
  'src/editor/models/document.ts',
  'src/editor/dataBinding.ts',
  'src/editor/generation.ts',
  'src/editor/templates.ts',
];

describe('EditorCore dependency audit', () => {
  it('keeps the document core independent from UI, renderer, browser, and cloud APIs', () => {
    for (const file of coreFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source, `${file} must not import React`).not.toMatch(/from ['"]react/);
      expect(source, `${file} must not import Fabric`).not.toMatch(/from ['"]fabric/);
      expect(source, `${file} must not import renderer services`).not.toMatch(/renderer|ExportService|CloudService|StorageService/);
      expect(source, `${file} must not use browser globals`).not.toMatch(/\b(window|document\.createElement|localStorage|indexedDB|fetch|XMLHttpRequest)\b/);
    }
  });
});
