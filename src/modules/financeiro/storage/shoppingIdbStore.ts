import { localRepo } from '../../../db/indexedDb';
import { buildUserIndexedDbName, SANDBOX_TEST_UID } from '../../../utils/rbac';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingPendingOp,
} from '../types/shopping';
import {
  buildSandboxShoppingSeed,
  mergeCategoriesWithDefaults,
} from '../utils/shoppingHelpers';

const STORE_CATS = 'shopping_categories';
const STORE_ITEMS = 'shopping_items';
const STORE_CATALOG = 'shopping_catalog';
const STORE_META = 'meta';

const META_PENDING_OPS_KEY = 'fin_shopping_pending_ops';
const META_COUPLE_ID_KEY = 'fin_shopping_couple_id';
const META_SANDBOX_SEEDED_KEY = 'fin_shopping_sandbox_seeded';

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function readMetaVal<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'object') return fallback;
  if ('value' in raw) {
    const v = (raw as { value?: T }).value;
    return v === undefined || v === null ? fallback : v;
  }
  return fallback;
}

export class ShoppingIdbStore {
  private db: IDBDatabase | null = null;
  private effectiveUid: string;
  private dbName: string;
  private isTestMode: boolean;

  constructor(uid: string, isTestMode: boolean) {
    this.isTestMode = isTestMode;
    this.effectiveUid = isTestMode ? SANDBOX_TEST_UID : uid;
    this.dbName = buildUserIndexedDbName(this.effectiveUid);
  }

  get name(): string {
    return this.dbName;
  }

  async open(): Promise<void> {
    if (this.db) return;
    this.db = await localRepo.openForUid(this.effectiveUid);
    if (this.isTestMode) {
      await this.seedSandboxIfNeeded();
    }
  }

  close(): void {
    this.db = null;
  }

  private async ensureDb(): Promise<IDBDatabase> {
    if (!this.db) await this.open();
    return this.db!;
  }

  private async seedSandboxIfNeeded(): Promise<void> {
    const db = this.db!;
    const txRead = db.transaction([STORE_META, STORE_ITEMS, STORE_CATALOG], 'readonly');
    const [seededMeta, existingItems, existingCatalog] = await Promise.all([
      reqPromise<unknown>(txRead.objectStore(STORE_META).get(META_SANDBOX_SEEDED_KEY)),
      reqPromise<ShoppingItem[]>(txRead.objectStore(STORE_ITEMS).getAll()),
      reqPromise<ShoppingCatalogEntry[]>(txRead.objectStore(STORE_CATALOG).getAll()),
    ]);
    await txDone(txRead);

    const alreadySeeded = readMetaVal<boolean>(seededMeta, false);
    if (alreadySeeded || existingItems.length > 0 || existingCatalog.length > 0) return;

    const seed = buildSandboxShoppingSeed(this.effectiveUid);
    const txWrite = db.transaction(
      [STORE_CATS, STORE_ITEMS, STORE_CATALOG, STORE_META],
      'readwrite'
    );
    seed.categories.forEach((c) => txWrite.objectStore(STORE_CATS).put(c));
    seed.items.forEach((i) => txWrite.objectStore(STORE_ITEMS).put(i));
    seed.catalog.forEach((e) => txWrite.objectStore(STORE_CATALOG).put(e));
    txWrite.objectStore(STORE_META).put({ key: META_SANDBOX_SEEDED_KEY, value: true });
    txWrite
      .objectStore(STORE_META)
      .put({ key: META_COUPLE_ID_KEY, value: 'couple_sandbox_casal' });
    await txDone(txWrite);
  }

  async loadAll(): Promise<{
    categories: ShoppingCategory[];
    items: ShoppingItem[];
    catalog: ShoppingCatalogEntry[];
    pendingOps: ShoppingPendingOp[];
    cachedCoupleId: string;
  }> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATS, STORE_ITEMS, STORE_CATALOG, STORE_META], 'readonly');
    const [rawCats, rawItems, rawCatalog, pendingMeta, coupleMeta] = await Promise.all([
      reqPromise<ShoppingCategory[]>(tx.objectStore(STORE_CATS).getAll()),
      reqPromise<ShoppingItem[]>(tx.objectStore(STORE_ITEMS).getAll()),
      reqPromise<ShoppingCatalogEntry[]>(tx.objectStore(STORE_CATALOG).getAll()),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_PENDING_OPS_KEY)),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_COUPLE_ID_KEY)),
    ]);
    await txDone(tx);

    const cachedCoupleId = readMetaVal<string>(coupleMeta, '');
    const pendingOps = readMetaVal<ShoppingPendingOp[]>(pendingMeta, []);

    return {
      categories: mergeCategoriesWithDefaults(rawCats || [], this.effectiveUid, cachedCoupleId),
      items: rawItems || [],
      catalog: rawCatalog || [],
      pendingOps: Array.isArray(pendingOps) ? pendingOps : [],
      cachedCoupleId: typeof cachedCoupleId === 'string' ? cachedCoupleId : '',
    };
  }

  async saveCategory(category: ShoppingCategory): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATS], 'readwrite');
    tx.objectStore(STORE_CATS).put(category);
    await txDone(tx);
  }

  async deleteCategory(categoryId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATS], 'readwrite');
    tx.objectStore(STORE_CATS).delete(categoryId);
    await txDone(tx);
  }

  async replaceScopeCategories(isShared: boolean, categories: ShoppingCategory[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATS], 'readwrite');
    const store = tx.objectStore(STORE_CATS);
    const all = await reqPromise<ShoppingCategory[]>(store.getAll());
    for (const existing of all) {
      if (existing.isShared === isShared) {
        store.delete(existing.id);
      }
    }
    for (const cat of categories) {
      store.put(cat);
    }
    await txDone(tx);
  }

  async saveItem(item: ShoppingItem): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_ITEMS], 'readwrite');
    tx.objectStore(STORE_ITEMS).put(item);
    await txDone(tx);
  }

  async deleteItem(itemId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_ITEMS], 'readwrite');
    tx.objectStore(STORE_ITEMS).delete(itemId);
    await txDone(tx);
  }

  async deleteItemsBatch(itemIds: string[]): Promise<void> {
    if (itemIds.length === 0) return;
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_ITEMS], 'readwrite');
    const store = tx.objectStore(STORE_ITEMS);
    for (const id of itemIds) {
      store.delete(id);
    }
    await txDone(tx);
  }

  async replaceScopeItems(isShared: boolean, items: ShoppingItem[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_ITEMS], 'readwrite');
    const store = tx.objectStore(STORE_ITEMS);
    const all = await reqPromise<ShoppingItem[]>(store.getAll());
    for (const existing of all) {
      if (existing.isShared === isShared) {
        store.delete(existing.id);
      }
    }
    for (const item of items) {
      store.put(item);
    }
    await txDone(tx);
  }

  async saveCatalogEntry(entry: ShoppingCatalogEntry): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATALOG], 'readwrite');
    tx.objectStore(STORE_CATALOG).put(entry);
    await txDone(tx);
  }

  async deleteCatalogEntry(catalogId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATALOG], 'readwrite');
    tx.objectStore(STORE_CATALOG).delete(catalogId);
    await txDone(tx);
  }

  async replaceScopeCatalog(isShared: boolean, entries: ShoppingCatalogEntry[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATALOG], 'readwrite');
    const store = tx.objectStore(STORE_CATALOG);
    const all = await reqPromise<ShoppingCatalogEntry[]>(store.getAll());
    for (const existing of all) {
      if (existing.isShared === isShared) {
        store.delete(existing.id);
      }
    }
    for (const entry of entries) {
      store.put(entry);
    }
    await txDone(tx);
  }

  async savePendingOps(ops: ShoppingPendingOp[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_PENDING_OPS_KEY, value: ops });
    await txDone(tx);
  }

  async saveCachedCoupleId(coupleId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_COUPLE_ID_KEY, value: coupleId });
    await txDone(tx);
  }

  async clearShoppingStores(): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CATS, STORE_ITEMS, STORE_CATALOG, STORE_META], 'readwrite');
    tx.objectStore(STORE_CATS).clear();
    tx.objectStore(STORE_ITEMS).clear();
    tx.objectStore(STORE_CATALOG).clear();
    tx.objectStore(STORE_META).delete(META_PENDING_OPS_KEY);
    tx.objectStore(STORE_META).delete(META_COUPLE_ID_KEY);
    tx.objectStore(STORE_META).delete(META_SANDBOX_SEEDED_KEY);
    await txDone(tx);
  }
}
