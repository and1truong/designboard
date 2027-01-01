export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const encoder = new TextEncoder();
let crcTable: Uint32Array | undefined;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    crcTable[index] = value >>> 0;
  }
  return crcTable;
}

export function crc32(data: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint16(target: DataView, offset: number, value: number): void {
  target.setUint16(offset, value, true);
}

function writeUint32(target: DataView, offset: number, value: number): void {
  target.setUint32(offset, value >>> 0, true);
}

export function createZipArchive(entries: ZipEntryInput[]): Uint8Array {
  if (!entries.length) throw new Error('ZIP archive requires at least one entry');
  const encoded = entries.map((entry) => ({
    ...entry,
    nameBytes: encoder.encode(entry.name),
    crc: crc32(entry.data),
  }));
  let localSize = 0;
  for (const entry of encoded) localSize += 30 + entry.nameBytes.length + entry.data.length;
  let centralSize = 0;
  for (const entry of encoded) centralSize += 46 + entry.nameBytes.length;
  const output = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(output.buffer);
  let offset = 0;
  const centralRecords: Array<{ entry: (typeof encoded)[number]; offset: number }> = [];

  for (const entry of encoded) {
    const localOffset = offset;
    centralRecords.push({ entry, offset: localOffset });
    writeUint32(view, offset, 0x04034b50); offset += 4;
    writeUint16(view, offset, 20); offset += 2;
    writeUint16(view, offset, 0x0800); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0x21); offset += 2;
    writeUint32(view, offset, entry.crc); offset += 4;
    writeUint32(view, offset, entry.data.length); offset += 4;
    writeUint32(view, offset, entry.data.length); offset += 4;
    writeUint16(view, offset, entry.nameBytes.length); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    output.set(entry.nameBytes, offset); offset += entry.nameBytes.length;
    output.set(entry.data, offset); offset += entry.data.length;
  }

  const centralOffset = offset;
  for (const { entry, offset: localOffset } of centralRecords) {
    writeUint32(view, offset, 0x02014b50); offset += 4;
    writeUint16(view, offset, 20); offset += 2;
    writeUint16(view, offset, 20); offset += 2;
    writeUint16(view, offset, 0x0800); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0x21); offset += 2;
    writeUint32(view, offset, entry.crc); offset += 4;
    writeUint32(view, offset, entry.data.length); offset += 4;
    writeUint32(view, offset, entry.data.length); offset += 4;
    writeUint16(view, offset, entry.nameBytes.length); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint16(view, offset, 0); offset += 2;
    writeUint32(view, offset, 0); offset += 4;
    writeUint32(view, offset, localOffset); offset += 4;
    output.set(entry.nameBytes, offset); offset += entry.nameBytes.length;
  }

  writeUint32(view, offset, 0x06054b50); offset += 4;
  writeUint16(view, offset, 0); offset += 2;
  writeUint16(view, offset, 0); offset += 2;
  writeUint16(view, offset, encoded.length); offset += 2;
  writeUint16(view, offset, encoded.length); offset += 2;
  writeUint32(view, offset, centralSize); offset += 4;
  writeUint32(view, offset, centralOffset); offset += 4;
  writeUint16(view, offset, 0); offset += 2;
  return output;
}

export function sanitizeExportName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').replace(/-+/g, '-') || 'page';
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return btoa(chunks.join(''));
}
