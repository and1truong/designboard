import Dexie, { type EntityTable } from 'dexie';
import type { DesignDocument } from '../models/document';

interface StoredDesign extends DesignDocument {
  locallySavedAt: string;
}

class WrivenStudioDatabase extends Dexie {
  designs!: EntityTable<StoredDesign, 'id'>;

  constructor() {
    super('wriven-studio');
    this.version(1).stores({
      designs: 'id, updatedAt, locallySavedAt',
    });
  }
}

const db = new WrivenStudioDatabase();

export class StorageService {
  async save(document: DesignDocument): Promise<void> {
    await db.designs.put({ ...structuredClone(document), locallySavedAt: new Date().toISOString() });
  }

  async load(id: string): Promise<DesignDocument | undefined> {
    const stored = await db.designs.get(id);
    if (!stored) return undefined;
    const { locallySavedAt: _locallySavedAt, ...document } = stored;
    return structuredClone(document);
  }

  async list(): Promise<Array<Pick<StoredDesign, 'id' | 'name' | 'updatedAt' | 'width' | 'height'>>> {
    const designs = await db.designs.orderBy('locallySavedAt').reverse().toArray();
    return designs.map(({ id, name, updatedAt, width, height }) => ({ id, name, updatedAt, width, height }));
  }

  async delete(id: string): Promise<void> {
    await db.designs.delete(id);
  }
}

export const storageService = new StorageService();
