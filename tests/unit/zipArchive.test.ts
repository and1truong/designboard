import { describe, expect, it } from 'vitest';
import { createZipArchive, crc32, sanitizeExportName } from '../../src/editor/services/zipArchive';

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

describe('ZIP archive service', () => {
  it('creates a valid uncompressed ZIP with ordered unique export names and correct CRC data', () => {
    const first = bytes('first-image');
    const second = bytes('second-image');
    const zip = createZipArchive([
      { name: '01-cover.png', data: first },
      { name: '02-cover.png', data: second },
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    expect(new TextDecoder().decode(zip)).toContain('01-cover.png');
    expect(new TextDecoder().decode(zip)).toContain('02-cover.png');
    expect(new TextDecoder().decode(zip)).toContain('first-image');
    expect(new TextDecoder().decode(zip)).toContain('second-image');
    expect(view.getUint32(14, true)).toBe(crc32(first));
  });

  it('sanitizes export filenames while preserving meaningful fallback names', () => {
    expect(sanitizeExportName('Instagram Post / Carousel · Square')).toBe('instagram-post-carousel-square');
    expect(sanitizeExportName('!!!')).toBe('page');
    expect(sanitizeExportName('Tết Sale')).toBe('t-t-sale');
  });
});
