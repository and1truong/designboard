import { remapLayoutChildIds } from './models/autoLayout';
import { remapComponentInstanceIds } from './models/components';
import { createUniqueId, getActivePageId, getPageElements, validateDocument, type DesignDocument, type DesignElement } from './models/document';

export type DataRow = Record<string, string>;

const MAX_BULK_ROWS = 200;

function sanitizeKey(key: string): string {
  return key.trim().replace(/^\uFEFF/, '');
}

function safeValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

function normalizeRow(input: Record<string, unknown>): DataRow {
  const row: DataRow = {};
  for (const [rawKey, value] of Object.entries(input)) {
    const key = sanitizeKey(rawKey);
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    row[key] = safeValue(value);
  }
  return row;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value.trim())) rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += character;
      }
      continue;
    }

    if (character === '"') quoted = true;
    else if (character === ',') endCell();
    else if (character === '\n') endRow();
    else if (character === '\r') {
      if (text[index + 1] === '\n') index += 1;
      endRow();
    } else cell += character;
  }
  if (cell.trim() || row.length) endRow();
  return rows;
}

export function parseCsvRows(text: string): DataRow[] {
  const records = parseCsv(text);
  if (records.length < 2) return [];
  const headers = records[0].map(sanitizeKey);
  return records.slice(1).map((cells) => {
    const row: Record<string, string> = {};
    headers.forEach((key, index) => {
      if (key) row[key] = cells[index] ?? '';
    });
    return normalizeRow(row);
  }).filter((row) => Object.values(row).some((value) => value.trim()));
}

export function parseDataRows(input: unknown): DataRow[] {
  if (Array.isArray(input)) {
    return input.filter((row) => row && typeof row === 'object' && !Array.isArray(row)).map((row) => normalizeRow(row as Record<string, unknown>));
  }
  if (input && typeof input === 'object') return [normalizeRow(input as Record<string, unknown>)];
  const text = String(input ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) throw new Error('JSON data must be an array of row objects');
    return parseDataRows(parsed);
  }
  return parseCsvRows(text);
}

export function replaceDataTokens(value: string, row: DataRow): string {
  return value.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (match, key) => row[key] ?? match);
}

function bindElement(element: DesignElement, row: DataRow): DesignElement {
  const copy = structuredClone(element);
  if (copy.type === 'text') copy.content = replaceDataTokens(copy.content, row);
  if (copy.name) copy.name = replaceDataTokens(copy.name, row);
  if (copy.description) copy.description = replaceDataTokens(copy.description, row);
  return copy;
}

export function applyDataRowToDocument(document: DesignDocument, row: DataRow, pageId = getActivePageId(document)): DesignDocument {
  const next = structuredClone(document);
  next.name = replaceDataTokens(next.name, row);
  next.elements = next.elements.map((element) => element.pageId === pageId ? bindElement(element, row) : element);
  return validateDocument(next);
}

function bulkPageName(row: DataRow, index: number): string {
  const candidate = row.page ?? row.title ?? row.headline ?? row.name ?? `Page ${index + 1}`;
  return candidate.length > 60 ? `${candidate.slice(0, 57)}...` : candidate;
}

export function generateBulkDocument(document: DesignDocument, rows: DataRow[]): DesignDocument {
  if (!rows.length) throw new Error('Bulk generation requires at least one data row');
  if (rows.length > MAX_BULK_ROWS) throw new Error(`Bulk generation is limited to ${MAX_BULK_ROWS} rows`);
  const sourcePageId = getActivePageId(document);
  const sourceElements = getPageElements(document, sourcePageId);
  if (!sourceElements.length) throw new Error('Active page has no elements to use as a data-bound template');

  const next = structuredClone(document);
  const sourcePage = document.pages.find((page) => page.id === sourcePageId) ?? document.pages[0];
  next.name = `${replaceDataTokens(document.name, rows[0])} Bulk`;
  next.pages = rows.map((row, index) => ({
    id: `page_${index + 1}`,
    name: bulkPageName(row, index),
    ...(sourcePage?.width === undefined ? {} : { width: sourcePage.width }),
    ...(sourcePage?.height === undefined ? {} : { height: sourcePage.height }),
    ...(sourcePage?.background === undefined ? {} : { background: sourcePage.background }),
  }));
  next.activePageId = next.pages[0].id;
  next.elements = [];

  const takenElementIds = new Set<string>();
  const takenGroupIds = new Set(document.elements.flatMap((element) => element.groupId ? [element.groupId] : []));
  rows.forEach((row, rowIndex) => {
    const pageId = next.pages[rowIndex].id;
    const groupMap = new Map<string, string>();
    const copies = sourceElements.map((source) => {
      const copy = bindElement(source, row);
      copy.id = createUniqueId(source.type, takenElementIds);
      takenElementIds.add(copy.id);
      copy.pageId = pageId;
      if (copy.groupId) {
        if (!groupMap.has(copy.groupId)) {
          const groupId = createUniqueId('group', takenGroupIds);
          takenGroupIds.add(groupId);
          groupMap.set(copy.groupId, groupId);
        }
        copy.groupId = groupMap.get(copy.groupId);
      }
      return copy;
    });
    const idMap = new Map(sourceElements.map((source, index) => [source.id, copies[index].id]));
    remapLayoutChildIds(copies, idMap);
    remapComponentInstanceIds(copies);
    next.elements.push(...copies);
  });

  return validateDocument(next);
}
