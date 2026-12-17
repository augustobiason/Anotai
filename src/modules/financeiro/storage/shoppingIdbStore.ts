import { localRepo } from '../../../db/indexedDb';
import { buildUserIndexedDbName, SANDBOX_TEST_UID } from '../../../utils/rbac';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingList,
  ShoppingPendingOp,
} from '../types/shopping';
import {
  DEFAULT_PRIVATE_LIST_ID,
  buildSandboxShoppingSeed,
  mergeCategoriesWithDefaults,
  mergeListsWithDefaults,
  normalizeLegacyShoppingItem,
  resolveItemListId,
} from '../utils/shoppingHelpers';

const STORE_LISTS = 'shopping_lists';
const STORE_CATS = 'shopping_categories';
const STORE_ITEMS = 'shopping_items';
const STORE_CATALOG = 'shopping_catalog';
const STORE_META = 'meta';

const META_PENDING_OPS_KEY = 'fin_shopping_pending_ops';
const META_COUPLE_ID_KEY = 'fin_shopping_couple_id';
const META_ACTIVE_LIST_ID_KEY = 'fin_shopping_active_list_id';
const META_SANDBOX_SEEDED_KEY = 'fin_shopping_sandbox_seeded';
const META_DELETED_LISTS_KEY = 'fin_shopping_deleted_lists';
const META_DELETED_CATS_KEY = 'fin_shopping_deleted_categories';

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
    const txRead = db.transaction([STORE_META, STORE_ITEMS, STORE_CATALOG, STORE_LISTS], 'readonly');
    const [seededMeta, existingItems, existingCatalog, existingLists] = await Promise.all([
      reqPromise<unknown>(txRead.objectStore(STORE_META).get(META_SANDBOX_SEEDED_KEY)),
      reqPromise<ShoppingItem[]>(txRead.objectStore(STORE_ITEMS).getAll()),
      reqPromise<ShoppingCatalogEntry[]>(txRead.objectStore(STORE_CATALOG).getAll()),
      reqPromise<ShoppingList[]>(txRead.objectStore(STORE_LISTS).getAll()),
    ]);
    await txDone(txRead);

    const alreadySeeded = readMetaVal<boolean>(seededMeta, false);
    if (
      alreadySeeded ||
      existingItems.length > 0 ||
      existingCatalog.length > 0 ||
      existingLists.length > 0
    ) {
      return;
    }

    const seed = buildSandboxShoppingSeed(this.effectiveUid);
    const txWrite = db.transaction(
      [STORE_LISTS, STORE_CATS, STORE_ITEMS, STORE_CATALOG, STORE_META],
      'readwrite'
    );
    seed.lists.forEach((l) => txWrite.objectStore(STORE_LISTS).put(l));
    seed.categories.forEach((c) => txWrite.objectStore(STORE_CATS).put(c));
    seed.items.forEach((i) => txWrite.objectStore(STORE_ITEMS).put(i));
    seed.catalog.forEach((e) => txWrite.objectStore(STORE_CATALOG).put(e));
    txWrite.objectStore(STORE_META).put({ key: META_SANDBOX_SEEDED_KEY, value: true });
    txWrite
      .objectStore(STORE_META)
      .put({ key: META_COUPLE_ID_KEY, value: 'couple_sandbox_casal' });
    txWrite
      .objectStore(STORE_META)
      .put({ key: META_ACTIVE_LIST_ID_KEY, value: DEFAULT_PRIVATE_LIST_ID });
    await txDone(txWrite);
  }

  async loadAll(): Promise<{
    lists: ShoppingList[];
    categories: ShoppingCategory[];
    items: ShoppingItem[];
    catalog: ShoppingCatalogEntry[];
    pendingOps: ShoppingPendingOp[];
    deletedListIds: string[];
    deletedCategoryIds: string[];
    cachedCoupleId: string;
    activeListId: string;
  }> {
    const db = await this.ensureDb();
    const tx = db.transaction(
      [STORE_LISTS, STORE_CATS, STORE_ITEMS, STORE_CATALOG, STORE_META],
      'readonly'
    );
    const [
      rawLists,
      rawCats,
      rawItems,
      rawCatalog,
      pendingMeta,
      coupleMeta,
      activeListMeta,
      deletedListsMeta,
      deletedCatsMeta,
    ] = await Promise.all([
      reqPromise<ShoppingList[]>(tx.objectStore(STORE_LISTS).getAll()),
      reqPromise<ShoppingCategory[]>(tx.objectStore(STORE_CATS).getAll()),
      reqPromise<ShoppingItem[]>(tx.objectStore(STORE_ITEMS).getAll()),
      reqPromise<ShoppingCatalogEntry[]>(tx.objectStore(STORE_CATALOG).getAll()),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_PENDING_OPS_KEY)),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_COUPLE_ID_KEY)),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_ACTIVE_LIST_ID_KEY)),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_DELETED_LISTS_KEY)),
      reqPromise<unknown>(tx.objectStore(STORE_META).get(META_DELETED_CATS_KEY)),
    ]);
    await txDone(tx);

    const cachedCoupleId = readMetaVal<string>(coupleMeta, '');
    const pendingOps = readMetaVal<ShoppingPendingOp[]>(pendingMeta, []);
    const activeListId = readMetaVal<string>(activeListMeta, DEFAULT_PRIVATE_LIST_ID);
    const deletedListIds = readMetaVal<string[]>(deletedListsMeta, []);
    const deletedCategoryIds = readMetaVal<string[]>(deletedCatsMeta, []);

    const safeDeletedLists = Array.isArray(deletedListIds) ? deletedListIds : [];
    const safeDeletedCats = Array.isArray(deletedCategoryIds) ? deletedCategoryIds : [];

    const sanitizeScopeRow = <T extends { isShared: boolean; ownerUid?: string; coupleId?: string }>(
      rows: T[]
    ): T[] => {
      const kept: T[] = [];
      for (const row of rows) {
        if (!row) continue;
        if (!row.isShared) {
          if (row.ownerUid && row.ownerUid !== this.effectiveUid) {
            continue;
          }
          kept.push({ ...row, ownerUid: this.effectiveUid, coupleId: '' });
        } else {
          if (cachedCoupleId && row.coupleId && row.coupleId !== cachedCoupleId) {
            continue;
          }
          kept.push(row);
        }
      }
      return kept;
    };

    const scopedLists = sanitizeScopeRow(rawLists || []);
    const scopedCats = sanitizeScopeRow(rawCats || []);
    const scopedItems = sanitizeScopeRow((rawItems || []).map(normalizeLegacyShoppingItem));
    const scopedCatalog = sanitizeScopeRow(rawCatalog || []);

    // Persist any legacy items that were normalized with a default listId
    const migratedItems = scopedItems.filter((item, idx) => item !== (rawItems || [])[idx]);
    if (migratedItems.length > 0) {
      const txMigrate = db.transaction([STORE_ITEMS], 'readwrite');
      const store = txMigrate.objectStore(STORE_ITEMS);
      for (const item of migratedItems) {
        store.put(item);
      }
      await txDone(txMigrate);
    }

    return {
      lists: mergeListsWithDefaults(
        scopedLists,
        this.effectiveUid,
        cachedCoupleId,
        safeDeletedLists
      ),
      categories: mergeCategoriesWithDefaults(
        scopedCats,
        this.effectiveUid,
        cachedCoupleId,
        safeDeletedCats
      ),
      items: scopedItems,
      catalog: scopedCatalog,
      pendingOps: Array.isArray(pendingOps) ? pendingOps : [],
      deletedListIds: safeDeletedLists,
      deletedCategoryIds: safeDeletedCats,
      cachedCoupleId: typeof cachedCoupleId === 'string' ? cachedCoupleId : '',
      activeListId:
        typeof activeListId === 'string' && activeListId.trim()
          ? activeListId
          : DEFAULT_PRIVATE_LIST_ID,
    };
  }

  async saveList(list: ShoppingList): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_LISTS], 'readwrite');
    tx.objectStore(STORE_LISTS).put(list);
    await txDone(tx);
  }

  async deleteListAndItems(listId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_LISTS, STORE_ITEMS], 'readwrite');
    tx.objectStore(STORE_LISTS).delete(listId);
    const itemsStore = tx.objectStore(STORE_ITEMS);
    const allItems = await reqPromise<ShoppingItem[]>(itemsStore.getAll());
    for (const item of allItems) {
      if (resolveItemListId(item) === listId) {
        itemsStore.delete(item.id);
      }
    }
    await txDone(tx);
  }

  async replaceScopeLists(isShared: boolean, lists: ShoppingList[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_LISTS], 'readwrite');
    const store = tx.objectStore(STORE_LISTS);
    const all = await reqPromise<ShoppingList[]>(store.getAll());
    for (const existing of all) {
      if (existing.isShared === isShared) {
        store.delete(existing.id);
      }
    }
    for (const list of lists) {
      store.put(list);
    }
    await txDone(tx);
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

  async saveActiveListId(listId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_ACTIVE_LIST_ID_KEY, value: listId });
    await txDone(tx);
  }

  async saveDeletedListIds(ids: string[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_DELETED_LISTS_KEY, value: ids });
    await txDone(tx);
  }

  async saveDeletedCategoryIds(ids: string[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_DELETED_CATS_KEY, value: ids });
    await txDone(tx);
  }

  async purgeMismatchedSharedScope(activeCoupleId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(
      [STORE_LISTS, STORE_CATS, STORE_ITEMS, STORE_CATALOG],
      'readwrite'
    );
    const stores = [
      tx.objectStore(STORE_LISTS),
      tx.objectStore(STORE_CATS),
      tx.objectStore(STORE_ITEMS),
      tx.objectStore(STORE_CATALOG),
    ];
    await Promise.all(
      stores.map(async (store) => {
        const rows = await reqPromise<Array<{ id: string; isShared?: boolean; coupleId?: string }>>(
          store.getAll()
        );
        for (const row of rows) {
          if (row?.isShared && (!activeCoupleId || row.coupleId !== activeCoupleId)) {
            store.delete(row.id);
          }
        }
      })
    );
    await txDone(tx);
  }

  async clearShoppingStores(): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(
      [STORE_LISTS, STORE_CATS, STORE_ITEMS, STORE_CATALOG, STORE_META],
      'readwrite'
    );
    tx.objectStore(STORE_LISTS).clear();
    tx.objectStore(STORE_CATS).clear();
    tx.objectStore(STORE_ITEMS).clear();
    tx.objectStore(STORE_CATALOG).clear();
    tx.objectStore(STORE_META).delete(META_PENDING_OPS_KEY);
    tx.objectStore(STORE_META).delete(META_COUPLE_ID_KEY);
    tx.objectStore(STORE_META).delete(META_ACTIVE_LIST_ID_KEY);
    tx.objectStore(STORE_META).delete(META_SANDBOX_SEEDED_KEY);
    tx.objectStore(STORE_META).delete(META_DELETED_LISTS_KEY);
    tx.objectStore(STORE_META).delete(META_DELETED_CATS_KEY);
    await txDone(tx);
  }
}
