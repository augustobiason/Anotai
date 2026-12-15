import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth, FIREBASE_CONFIGURED } from '../../../lib/firebase';
import { useFinance } from '../context/FinanceContext';
import {
  deleteShoppingCatalogCloud,
  deleteShoppingCategoryCloud,
  deleteShoppingItemCloud,
  deleteShoppingItemsBatchCloud,
  deleteShoppingListCloud,
  resolveCoupleSpaceForShopping,
  subscribePersonalShopping,
  subscribeSharedShopping,
  upsertShoppingCatalogCloud,
  upsertShoppingCategoryCloud,
  upsertShoppingItemCloud,
  upsertShoppingListCloud,
} from '../services/shoppingSync';
import { ShoppingIdbStore } from '../storage/shoppingIdbStore';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingList,
  ShoppingPendingOp,
} from '../types/shopping';
import {
  DEFAULT_CATEGORY_ID,
  DEFAULT_PRIVATE_LIST_ID,
  buildShoppingCatalogId,
  buildShoppingCategoryId,
  buildShoppingItemId,
  buildShoppingListId,
  cleanDisplayShoppingName,
  mergeCategoriesWithDefaults,
  mergeListsWithDefaults,
  normalizeShoppingName,
  resolveItemListId,
} from '../utils/shoppingHelpers';

function mergeScopeWithPending<T extends { id: string; isShared: boolean }>(
  cloudList: T[],
  localAll: T[],
  isShared: boolean,
  entity: ShoppingPendingOp['entity'],
  pendingOps: ShoppingPendingOp[],
  tombstonedIds: string[] = []
): T[] {
  const scope = isShared ? 'shared' : 'personal';
  const deletedIds = new Set([
    ...tombstonedIds,
    ...pendingOps
      .filter((op) => op.entity === entity && op.scope === scope && op.action === 'delete')
      .map((op) => op.docId),
  ]);
  const upsertIds = new Set(
    pendingOps
      .filter((op) => op.entity === entity && op.scope === scope && op.action === 'upsert')
      .map((op) => op.docId)
  );

  const byId = new Map<string, T>();
  for (const row of cloudList) {
    if (!deletedIds.has(row.id)) {
      byId.set(row.id, row);
    }
  }
  for (const localRow of localAll) {
    if (localRow.isShared === isShared && upsertIds.has(localRow.id) && !deletedIds.has(localRow.id)) {
      byId.set(localRow.id, localRow);
    }
  }
  return Array.from(byId.values());
}

export function useShoppingList() {
  const { user, partnerLink, isTestMode, showToast } = useFinance();

  const [ready, setReady] = useState(false);
  const [rawLists, setRawLists] = useState<ShoppingList[]>([]);
  const [rawCategories, setRawCategories] = useState<ShoppingCategory[]>([]);
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [catalog, setCatalog] = useState<ShoppingCatalogEntry[]>([]);
  const [deletedListIds, setDeletedListIds] = useState<string[]>([]);
  const [deletedCategoryIds, setDeletedCategoryIds] = useState<string[]>([]);
  const [coupleId, setCoupleId] = useState('');
  const [activeListIdState, setActiveListIdState] = useState(DEFAULT_PRIVATE_LIST_ID);

  const storeRef = useRef<ShoppingIdbStore | null>(null);
  const listsRef = useRef<ShoppingList[]>([]);
  const categoriesRef = useRef<ShoppingCategory[]>([]);
  const itemsRef = useRef<ShoppingItem[]>([]);
  const catalogRef = useRef<ShoppingCatalogEntry[]>([]);
  const pendingOpsRef = useRef<ShoppingPendingOp[]>([]);
  const deletedListIdsRef = useRef<string[]>([]);
  const deletedCategoryIdsRef = useRef<string[]>([]);
  const coupleIdRef = useRef<string>('');
  const flushingRef = useRef(false);

  listsRef.current = rawLists;
  categoriesRef.current = rawCategories;
  itemsRef.current = items;
  catalogRef.current = catalog;
  deletedListIdsRef.current = deletedListIds;
  deletedCategoryIdsRef.current = deletedCategoryIds;
  coupleIdRef.current = coupleId;

  const lists = useMemo(
    () => mergeListsWithDefaults(rawLists, user.uid, coupleId, deletedListIds),
    [rawLists, user.uid, coupleId, deletedListIds]
  );

  const activeList = useMemo(
    () => lists.find((l) => l.id === activeListIdState) || lists[0] || null,
    [lists, activeListIdState]
  );

  const activeListId = activeList?.id || '';

  const setActiveListId = useCallback((listId: string) => {
    setActiveListIdState(listId);
    void storeRef.current?.saveActiveListId(listId);
  }, []);

  const categories = useMemo(
    () => mergeCategoriesWithDefaults(rawCategories, user.uid, coupleId, deletedCategoryIds),
    [rawCategories, user.uid, coupleId, deletedCategoryIds]
  );

  const enqueuePendingOp = useCallback(async (op: ShoppingPendingOp) => {
    const filtered = pendingOpsRef.current.filter((p) => p.opKey !== op.opKey);
    const next = [...filtered, op];
    pendingOpsRef.current = next;
    await storeRef.current?.savePendingOps(next);
  }, []);

  const removePendingOp = useCallback(async (opKey: string) => {
    const next = pendingOpsRef.current.filter((p) => p.opKey !== opKey);
    pendingOpsRef.current = next;
    await storeRef.current?.savePendingOps(next);
  }, []);

  const clearPendingOpsWhere = useCallback(
    async (predicate: (op: ShoppingPendingOp) => boolean) => {
      const next = pendingOpsRef.current.filter((op) => !predicate(op));
      if (next.length !== pendingOpsRef.current.length) {
        pendingOpsRef.current = next;
        await storeRef.current?.savePendingOps(next);
      }
    },
    []
  );

  const flushPendingOps = useCallback(async () => {
    if (isTestMode || !FIREBASE_CONFIGURED || flushingRef.current) return;
    if (!auth.currentUser || auth.currentUser.uid !== user.uid || !auth.currentUser.emailVerified) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (pendingOpsRef.current.length === 0) return;

    flushingRef.current = true;
    try {
      const ops = [...pendingOpsRef.current];
      const activeCoupleId = coupleIdRef.current;

      for (const op of ops) {
        if (op.scope === 'shared' && !activeCoupleId) continue;
        const targetCoupleId = op.scope === 'shared' ? activeCoupleId : '';

        try {
          if (op.entity === 'list') {
            if (op.action === 'delete') {
              await deleteShoppingListCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.scope === 'shared',
                isTestMode
              );
            } else {
              const lst = listsRef.current.find((l) => l.id === op.docId);
              if (lst) {
                await upsertShoppingListCloud(
                  user.uid,
                  targetCoupleId,
                  { ...lst, coupleId: targetCoupleId },
                  isTestMode
                );
              }
            }
          } else if (op.entity === 'category') {
            if (op.action === 'delete') {
              await deleteShoppingCategoryCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.scope === 'shared',
                isTestMode
              );
            } else {
              const cat = categoriesRef.current.find((c) => c.id === op.docId);
              if (cat) {
                await upsertShoppingCategoryCloud(
                  user.uid,
                  targetCoupleId,
                  { ...cat, coupleId: targetCoupleId },
                  isTestMode
                );
              }
            }
          } else if (op.entity === 'item') {
            if (op.action === 'delete') {
              await deleteShoppingItemCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.listId || '',
                op.scope === 'shared',
                isTestMode
              );
            } else {
              const item = itemsRef.current.find((i) => i.id === op.docId);
              if (item) {
                await upsertShoppingItemCloud(
                  user.uid,
                  targetCoupleId,
                  { ...item, coupleId: targetCoupleId },
                  isTestMode
                );
              }
            }
          } else if (op.entity === 'catalog') {
            if (op.action === 'delete') {
              await deleteShoppingCatalogCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.scope === 'shared',
                isTestMode
              );
            } else {
              const entry = catalogRef.current.find((e) => e.id === op.docId);
              if (entry) {
                await upsertShoppingCatalogCloud(
                  user.uid,
                  targetCoupleId,
                  { ...entry, coupleId: targetCoupleId },
                  isTestMode
                );
              }
            }
          }
          await removePendingOp(op.opKey);
        } catch {
          // Keep pending op in IndexedDB for next retry when online/authenticated
        }
      }
    } finally {
      flushingRef.current = false;
    }
  }, [isTestMode, removePendingOp, user.uid]);

  useEffect(() => {
    let active = true;
    let unsubPersonal: (() => void) | null = null;
    let unsubShared: (() => void) | null = null;

    setReady(false);
    if (storeRef.current) {
      storeRef.current.close();
      storeRef.current = null;
    }

    const store = new ShoppingIdbStore(user.uid, isTestMode);
    storeRef.current = store;

    const applyCloudSnapshot = <T extends { id: string; isShared: boolean }>(
      isShared: boolean,
      entity: ShoppingPendingOp['entity'],
      cloudList: T[],
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      currentRef: React.MutableRefObject<T[]>,
      persistFn: (sharedFlag: boolean, nextScopeItems: T[]) => Promise<void>,
      tombstonedIds: string[] = []
    ) => {
      if (!active) return;
      const mergedScope = mergeScopeWithPending(
        cloudList,
        currentRef.current,
        isShared,
        entity,
        pendingOpsRef.current,
        tombstonedIds
      );
      const otherScope = currentRef.current.filter((row) => row.isShared !== isShared);
      const combined = [...otherScope, ...mergedScope];
      currentRef.current = combined;
      setter(combined);
      void persistFn(isShared, mergedScope);
    };

    (async () => {
      await store.open();
      const loaded = await store.loadAll();
      if (!active) return;

      pendingOpsRef.current = loaded.pendingOps;
      deletedListIdsRef.current = loaded.deletedListIds;
      deletedCategoryIdsRef.current = loaded.deletedCategoryIds;
      setDeletedListIds(loaded.deletedListIds);
      setDeletedCategoryIds(loaded.deletedCategoryIds);

      const initialCouple = isTestMode ? 'couple_sandbox_casal' : loaded.cachedCoupleId;
      coupleIdRef.current = initialCouple;
      setCoupleId(initialCouple);

      listsRef.current = loaded.lists;
      categoriesRef.current = loaded.categories;
      itemsRef.current = loaded.items;
      catalogRef.current = loaded.catalog;
      setRawLists(loaded.lists);
      setRawCategories(loaded.categories);
      setItems(loaded.items);
      setCatalog(loaded.catalog);
      setActiveListIdState(loaded.activeListId);
      setReady(true);

      if (isTestMode) return;
      if (!FIREBASE_CONFIGURED || !auth.currentUser || auth.currentUser.uid !== user.uid) return;

      unsubPersonal = subscribePersonalShopping(user.uid, false, {
        onLists: (cloudLists) =>
          applyCloudSnapshot(
            false,
            'list',
            cloudLists,
            setRawLists,
            listsRef,
            (s, list) => store.replaceScopeLists(s, list),
            deletedListIdsRef.current
          ),
        onCategories: (cloudCats) =>
          applyCloudSnapshot(
            false,
            'category',
            cloudCats,
            setRawCategories,
            categoriesRef,
            (s, list) => store.replaceScopeCategories(s, list),
            deletedCategoryIdsRef.current
          ),
        onItems: (cloudItems) =>
          applyCloudSnapshot(
            false,
            'item',
            cloudItems,
            setItems,
            itemsRef,
            (s, list) => store.replaceScopeItems(s, list)
          ),
        onCatalog: (cloudCatalog) =>
          applyCloudSnapshot(
            false,
            'catalog',
            cloudCatalog,
            setCatalog,
            catalogRef,
            (s, list) => store.replaceScopeCatalog(s, list)
          ),
      });

      let resolvedCoupleId = initialCouple;
      try {
        const fetched = await resolveCoupleSpaceForShopping(user.uid, partnerLink, false);
        if (active && fetched) {
          resolvedCoupleId = fetched;
          coupleIdRef.current = fetched;
          setCoupleId(fetched);
          await store.saveCachedCoupleId(fetched);
        } else if (active && !fetched && !partnerLink) {
          resolvedCoupleId = '';
          coupleIdRef.current = '';
          setCoupleId('');
          await store.saveCachedCoupleId('');
        }
      } catch {
        // Offline or transient read failure: keep cached coupleId locally
      }

      if (active && resolvedCoupleId) {
        unsubShared = subscribeSharedShopping(user.uid, resolvedCoupleId, false, {
          onLists: (cloudLists) =>
            applyCloudSnapshot(
              true,
              'list',
              cloudLists,
              setRawLists,
              listsRef,
              (s, list) => store.replaceScopeLists(s, list),
              deletedListIdsRef.current
            ),
          onCategories: (cloudCats) =>
            applyCloudSnapshot(
              true,
              'category',
              cloudCats,
              setRawCategories,
              categoriesRef,
              (s, list) => store.replaceScopeCategories(s, list),
              deletedCategoryIdsRef.current
            ),
          onItems: (cloudItems) =>
            applyCloudSnapshot(
              true,
              'item',
              cloudItems,
              setItems,
              itemsRef,
              (s, list) => store.replaceScopeItems(s, list)
            ),
          onCatalog: (cloudCatalog) =>
            applyCloudSnapshot(
              true,
              'catalog',
              cloudCatalog,
              setCatalog,
              catalogRef,
              (s, list) => store.replaceScopeCatalog(s, list)
            ),
        });
      }

      if (active) {
        void flushPendingOps();
      }
    })().catch((err) => {
      console.error('Erro ao inicializar Lista de Compras:', err);
      if (active) setReady(true);
    });

    const onOnline = () => {
      void flushPendingOps();
    };
    window.addEventListener('online', onOnline);

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      if (unsubPersonal) unsubPersonal();
      if (unsubShared) unsubShared();
      store.close();
    };
  }, [user.uid, partnerLink, isTestMode, flushPendingOps]);

  const upsertCatalogForAddedItem = useCallback(
    async (name: string, category: ShoppingCategory, scopeIsShared: boolean) => {
      const cleanName = cleanDisplayShoppingName(name);
      const normalized = normalizeShoppingName(cleanName);
      if (!cleanName || !normalized) return;

      const nowIso = new Date().toISOString();
      const catalogId = buildShoppingCatalogId(category.id, normalized);
      const activeCoupleId = scopeIsShared ? coupleIdRef.current : '';
      const existing = catalogRef.current.find(
        (entry) =>
          entry.id === catalogId ||
          (entry.categoryId === category.id &&
            entry.isShared === scopeIsShared &&
            normalizeShoppingName(entry.name) === normalized)
      );

      const nextEntry: ShoppingCatalogEntry = existing
        ? {
            ...existing,
            name: cleanName,
            normalizedName: normalized,
            categoryId: category.id,
            categoryName: category.name,
            coupleId: activeCoupleId,
            isShared: scopeIsShared,
            usageCount: existing.usageCount + 1,
            lastAddedAt: nowIso,
            clientUpdatedAt: nowIso,
          }
        : {
            id: catalogId,
            ownerUid: user.uid,
            coupleId: activeCoupleId,
            name: cleanName,
            normalizedName: normalized,
            categoryId: category.id,
            categoryName: category.name,
            isShared: scopeIsShared,
            usageCount: 1,
            lastAddedAt: nowIso,
            clientCreatedAt: nowIso,
            clientUpdatedAt: nowIso,
          };

      const nextCatalog = [
        ...catalogRef.current.filter((e) => e.id !== nextEntry.id),
        nextEntry,
      ];
      catalogRef.current = nextCatalog;
      setCatalog(nextCatalog);
      await storeRef.current?.saveCatalogEntry(nextEntry);

      if (!isTestMode) {
        const opKey = `catalog:upsert:${nextEntry.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'catalog',
          action: 'upsert',
          scope: nextEntry.isShared ? 'shared' : 'personal',
          docId: nextEntry.id,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!nextEntry.isShared || activeCoupleId) {
          try {
            await upsertShoppingCatalogCloud(user.uid, activeCoupleId, nextEntry, false);
            await removePendingOp(opKey);
          } catch {
            // stays queued in IndexedDB
          }
        }
      }
    },
    [enqueuePendingOp, isTestMode, removePendingOp, user.uid]
  );

  const createList = useCallback(
    async (rawName: string, isShared: boolean): Promise<ShoppingList | null> => {
      const cleanName = cleanDisplayShoppingName(rawName).slice(0, 80);
      const normName = normalizeShoppingName(cleanName);
      if (!cleanName || !normName) return null;

      const duplicate = lists.find(
        (lst) => normalizeShoppingName(lst.name) === normName && lst.isShared === isShared
      );
      if (duplicate) {
        setActiveListId(duplicate.id);
        showToast(`A lista "${duplicate.name}" já existe.`);
        return duplicate;
      }

      const nowIso = new Date().toISOString();
      const activeCoupleId = isShared ? coupleIdRef.current : '';
      const maxOrder = lists.reduce((mx, l) => Math.max(mx, l.sortOrder), 20);
      const created: ShoppingList = {
        id: buildShoppingListId(cleanName, isShared),
        ownerUid: user.uid,
        coupleId: activeCoupleId,
        name: cleanName,
        isShared,
        isDefault: false,
        sortOrder: Math.min(999, maxOrder + 10),
        archived: false,
        clientCreatedAt: nowIso,
        clientUpdatedAt: nowIso,
      };

      const nextLists = [...listsRef.current, created];
      listsRef.current = nextLists;
      setRawLists(nextLists);
      setActiveListId(created.id);
      await storeRef.current?.saveList(created);

      if (!isTestMode) {
        const opKey = `list:upsert:${created.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'list',
          action: 'upsert',
          scope: created.isShared ? 'shared' : 'personal',
          docId: created.id,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!created.isShared || activeCoupleId) {
          try {
            await upsertShoppingListCloud(user.uid, activeCoupleId, created, false);
            await removePendingOp(opKey);
          } catch {
            // stays queued in IndexedDB
          }
        }
      }

      showToast(`Lista "${created.name}" criada.`);
      return created;
    },
    [enqueuePendingOp, isTestMode, lists, removePendingOp, setActiveListId, showToast, user.uid]
  );

  const updateList = useCallback(
    async (
      listId: string,
      updates: { name: string; isShared: boolean }
    ): Promise<boolean> => {
      const target = lists.find((l) => l.id === listId);
      const cleanName = cleanDisplayShoppingName(updates.name).slice(0, 80);
      const normName = normalizeShoppingName(cleanName);
      if (!target || !cleanName || !normName) return false;

      const duplicate = lists.find(
        (lst) =>
          lst.id !== listId &&
          normalizeShoppingName(lst.name) === normName &&
          lst.isShared === updates.isShared
      );
      if (duplicate) {
        showToast(`Já existe outra lista chamada "${duplicate.name}" nesse escopo.`);
        return false;
      }

      const nowIso = new Date().toISOString();
      const oldIsShared = target.isShared;
      const nextIsShared = updates.isShared;
      const scopeChanged = oldIsShared !== nextIsShared;
      const oldScope: 'personal' | 'shared' = oldIsShared ? 'shared' : 'personal';
      const newScope: 'personal' | 'shared' = nextIsShared ? 'shared' : 'personal';
      const oldCoupleId = oldIsShared ? target.coupleId || coupleIdRef.current : '';
      const nextCoupleId = nextIsShared ? coupleIdRef.current : '';

      const updatedList: ShoppingList = {
        ...target,
        ownerUid: user.uid,
        name: cleanName,
        isShared: nextIsShared,
        coupleId: nextCoupleId,
        clientUpdatedAt: nowIso,
      };

      const nextLists = [
        ...listsRef.current.filter((l) => l.id !== listId),
        updatedList,
      ];
      listsRef.current = nextLists;
      setRawLists(nextLists);
      await storeRef.current?.saveList(updatedList);

      const affectedItems = scopeChanged
        ? itemsRef.current.filter((i) => resolveItemListId(i) === listId)
        : [];
      const movedItems: ShoppingItem[] = affectedItems.map((i) => ({
        ...i,
        listId,
        ownerUid: user.uid,
        addedByUid: i.addedByUid || user.uid,
        isShared: nextIsShared,
        coupleId: nextCoupleId,
        clientUpdatedAt: nowIso,
      }));

      if (movedItems.length > 0) {
        const movedMap = new Map(movedItems.map((m) => [m.id, m]));
        const nextItems = itemsRef.current.map((i) => movedMap.get(i.id) || i);
        itemsRef.current = nextItems;
        setItems(nextItems);
        for (const moved of movedItems) {
          await storeRef.current?.saveItem(moved);
        }
      }

      if (!isTestMode) {
        if (scopeChanged) {
          const affectedItemIds = new Set(movedItems.map((m) => m.id));
          await clearPendingOpsWhere(
            (op) =>
              op.scope === oldScope &&
              ((op.entity === 'list' && op.docId === listId) ||
                (op.entity === 'item' &&
                  (op.listId === listId || affectedItemIds.has(op.docId))))
          );

          const delOldKey = `list:delete:${oldScope}:${listId}`;
          await enqueuePendingOp({
            opKey: delOldKey,
            entity: 'list',
            action: 'delete',
            scope: oldScope,
            docId: listId,
            coupleId: oldCoupleId,
            queuedAt: nowIso,
          });

          const upsertNewKey = `list:upsert:${newScope}:${listId}`;
          await enqueuePendingOp({
            opKey: upsertNewKey,
            entity: 'list',
            action: 'upsert',
            scope: newScope,
            docId: listId,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });

          for (const moved of movedItems) {
            await enqueuePendingOp({
              opKey: `item:upsert:${newScope}:${moved.id}`,
              entity: 'item',
              action: 'upsert',
              scope: newScope,
              docId: moved.id,
              listId,
              coupleId: nextCoupleId,
              queuedAt: nowIso,
            });
          }

          if (!nextIsShared || nextCoupleId) {
            try {
              await upsertShoppingListCloud(user.uid, nextCoupleId, updatedList, false);
              await removePendingOp(upsertNewKey);
              for (const moved of movedItems) {
                await upsertShoppingItemCloud(user.uid, nextCoupleId, moved, false);
                await removePendingOp(`item:upsert:${newScope}:${moved.id}`);
              }
            } catch {
              // remains queued in IndexedDB
            }
          }

          if (!oldIsShared || oldCoupleId) {
            try {
              await deleteShoppingListCloud(user.uid, oldCoupleId, listId, oldIsShared, false);
              await removePendingOp(delOldKey);
            } catch {
              // remains queued in IndexedDB
            }
          }
        } else {
          const opKey = `list:upsert:${newScope}:${updatedList.id}`;
          await enqueuePendingOp({
            opKey,
            entity: 'list',
            action: 'upsert',
            scope: newScope,
            docId: updatedList.id,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });
          if (!updatedList.isShared || nextCoupleId) {
            try {
              await upsertShoppingListCloud(user.uid, nextCoupleId, updatedList, false);
              await removePendingOp(opKey);
            } catch {
              // stays queued
            }
          }
        }
      }

      showToast(
        scopeChanged
          ? `Lista "${cleanName}" atualizada (${nextIsShared ? 'Compartilhada' : 'Privada'}).`
          : `Lista atualizada para "${cleanName}".`
      );
      return true;
    },
    [
      clearPendingOpsWhere,
      enqueuePendingOp,
      isTestMode,
      lists,
      removePendingOp,
      showToast,
      user.uid,
    ]
  );

  const renameList = useCallback(
    async (listId: string, rawName: string): Promise<boolean> => {
      const target = lists.find((l) => l.id === listId);
      if (!target) return false;
      return updateList(listId, { name: rawName, isShared: target.isShared });
    },
    [lists, updateList]
  );

  const deleteList = useCallback(
    async (listId: string) => {
      const target = lists.find((l) => l.id === listId);
      if (!target) return;

      const nextDeleted = Array.from(new Set([...deletedListIdsRef.current, listId]));
      deletedListIdsRef.current = nextDeleted;
      setDeletedListIds(nextDeleted);
      await storeRef.current?.saveDeletedListIds(nextDeleted);

      const remainingLists = lists.filter((l) => l.id !== listId);
      if (activeListId === listId) {
        setActiveListId(remainingLists[0]?.id || '');
      }

      const nextRawLists = listsRef.current.filter((l) => l.id !== listId);
      listsRef.current = nextRawLists;
      setRawLists(nextRawLists);

      const nextItems = itemsRef.current.filter((i) => resolveItemListId(i) !== listId);
      itemsRef.current = nextItems;
      setItems(nextItems);

      await storeRef.current?.deleteListAndItems(listId);

      if (!isTestMode) {
        await clearPendingOpsWhere(
          (op) =>
            (op.entity === 'list' && op.docId === listId) ||
            (op.entity === 'item' && op.listId === listId)
        );
        const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
        const scope = target.isShared ? 'shared' : 'personal';
        const opKey = `list:delete:${scope}:${listId}`;
        await enqueuePendingOp({
          opKey,
          entity: 'list',
          action: 'delete',
          scope,
          docId: listId,
          coupleId: activeCoupleId,
          queuedAt: new Date().toISOString(),
        });
        if (!target.isShared || activeCoupleId) {
          try {
            await deleteShoppingListCloud(
              user.uid,
              activeCoupleId,
              listId,
              target.isShared,
              false
            );
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }

      showToast(`Lista "${target.name}" removida.`);
    },
    [
      activeListId,
      clearPendingOpsWhere,
      enqueuePendingOp,
      isTestMode,
      lists,
      removePendingOp,
      setActiveListId,
      showToast,
      user.uid,
    ]
  );

  const addItem = useCallback(
    async (rawName: string, categoryId?: string, explicitListId?: string): Promise<boolean> => {
      const cleanName = cleanDisplayShoppingName(rawName);
      const normalized = normalizeShoppingName(cleanName);
      if (!cleanName || !normalized) return false;

      const targetList =
        lists.find((l) => l.id === (explicitListId || activeListId)) ||
        lists[0];
      const targetCategory =
        categories.find((c) => c.id === categoryId) ||
        categories.find((c) => c.id === DEFAULT_CATEGORY_ID) ||
        categories[0];
      if (!targetList || !targetCategory) return false;

      const nowIso = new Date().toISOString();
      const scopeIsShared = targetList.isShared;
      const activeCoupleId = scopeIsShared ? coupleIdRef.current : '';

      const existingPending = itemsRef.current.find(
        (item) =>
          !item.checked &&
          resolveItemListId(item) === targetList.id &&
          item.categoryId === targetCategory.id &&
          normalizeShoppingName(item.name) === normalized
      );
      if (existingPending) {
        showToast(
          `"${cleanName}" já está pendente em ${targetCategory.name} (${targetList.name}).`
        );
        return false;
      }

      const existingChecked = itemsRef.current.find(
        (item) =>
          item.checked &&
          resolveItemListId(item) === targetList.id &&
          item.categoryId === targetCategory.id &&
          normalizeShoppingName(item.name) === normalized
      );

      const nextItem: ShoppingItem = existingChecked
        ? {
            ...existingChecked,
            listId: targetList.id,
            name: cleanName,
            normalizedName: normalized,
            categoryName: targetCategory.name,
            coupleId: activeCoupleId,
            isShared: scopeIsShared,
            checked: false,
            checkedByUid: '',
            checkedAt: '',
            clientUpdatedAt: nowIso,
          }
        : {
            id: buildShoppingItemId(),
            listId: targetList.id,
            ownerUid: user.uid,
            coupleId: activeCoupleId,
            name: cleanName,
            normalizedName: normalized,
            categoryId: targetCategory.id,
            categoryName: targetCategory.name,
            isShared: scopeIsShared,
            checked: false,
            checkedByUid: '',
            checkedAt: '',
            addedByUid: user.uid,
            addedByName: user.displayName || user.email || 'Você',
            clientCreatedAt: nowIso,
            clientUpdatedAt: nowIso,
          };

      const nextItems = [
        nextItem,
        ...itemsRef.current.filter((item) => item.id !== nextItem.id),
      ];
      itemsRef.current = nextItems;
      setItems(nextItems);
      await storeRef.current?.saveItem(nextItem);

      if (!isTestMode) {
        const opKey = `item:upsert:${nextItem.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'item',
          action: 'upsert',
          scope: nextItem.isShared ? 'shared' : 'personal',
          docId: nextItem.id,
          listId: nextItem.listId,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!nextItem.isShared || activeCoupleId) {
          try {
            await upsertShoppingItemCloud(user.uid, activeCoupleId, nextItem, false);
            await removePendingOp(opKey);
          } catch {
            // stays queued in IndexedDB
          }
        }
      }

      await upsertCatalogForAddedItem(cleanName, targetCategory, scopeIsShared);
      return true;
    },
    [
      activeListId,
      categories,
      enqueuePendingOp,
      isTestMode,
      lists,
      removePendingOp,
      showToast,
      upsertCatalogForAddedItem,
      user.displayName,
      user.email,
      user.uid,
    ]
  );

  const toggleItemChecked = useCallback(
    async (itemId: string) => {
      const target = itemsRef.current.find((item) => item.id === itemId);
      if (!target) return;

      const nowIso = new Date().toISOString();
      const nextChecked = !target.checked;
      const resolvedListId = resolveItemListId(target);
      const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
      const updated: ShoppingItem = {
        ...target,
        listId: resolvedListId,
        coupleId: activeCoupleId,
        checked: nextChecked,
        checkedByUid: nextChecked ? user.uid : '',
        checkedAt: nextChecked ? nowIso : '',
        clientUpdatedAt: nowIso,
      };

      const nextItems = itemsRef.current.map((item) => (item.id === itemId ? updated : item));
      itemsRef.current = nextItems;
      setItems(nextItems);
      await storeRef.current?.saveItem(updated);

      if (!isTestMode) {
        const opKey = `item:upsert:${updated.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'item',
          action: 'upsert',
          scope: updated.isShared ? 'shared' : 'personal',
          docId: updated.id,
          listId: resolvedListId,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!updated.isShared || activeCoupleId) {
          try {
            await upsertShoppingItemCloud(user.uid, activeCoupleId, updated, false);
            await removePendingOp(opKey);
          } catch {
            // stays queued in IndexedDB
          }
        }
      }
    },
    [enqueuePendingOp, isTestMode, removePendingOp, user.uid]
  );

  const deleteItem = useCallback(
    async (itemId: string) => {
      const target = itemsRef.current.find((item) => item.id === itemId);
      if (!target) return;

      const resolvedListId = resolveItemListId(target);
      const nextItems = itemsRef.current.filter((item) => item.id !== itemId);
      itemsRef.current = nextItems;
      setItems(nextItems);
      await storeRef.current?.deleteItem(itemId);

      if (!isTestMode) {
        const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
        const opKey = `item:delete:${itemId}`;
        await enqueuePendingOp({
          opKey,
          entity: 'item',
          action: 'delete',
          scope: target.isShared ? 'shared' : 'personal',
          docId: itemId,
          listId: resolvedListId,
          coupleId: activeCoupleId,
          queuedAt: new Date().toISOString(),
        });
        if (!target.isShared || activeCoupleId) {
          try {
            await deleteShoppingItemCloud(
              user.uid,
              activeCoupleId,
              itemId,
              resolvedListId,
              target.isShared,
              false
            );
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }
    },
    [enqueuePendingOp, isTestMode, removePendingOp, user.uid]
  );

  const clearCheckedItems = useCallback(
    async (selectedCategoryId: string | 'all', explicitListId?: string) => {
      const targetListId = explicitListId || activeListId;
      const toRemove = itemsRef.current.filter(
        (item) =>
          item.checked &&
          resolveItemListId(item) === targetListId &&
          (selectedCategoryId === 'all' || item.categoryId === selectedCategoryId)
      );
      if (toRemove.length === 0) return;

      const removeIds = new Set(toRemove.map((i) => i.id));
      const nextItems = itemsRef.current.filter((item) => !removeIds.has(item.id));
      itemsRef.current = nextItems;
      setItems(nextItems);
      await storeRef.current?.deleteItemsBatch(toRemove.map((i) => i.id));

      if (!isTestMode) {
        const activeCoupleId = coupleIdRef.current;
        const nowIso = new Date().toISOString();
        for (const item of toRemove) {
          await enqueuePendingOp({
            opKey: `item:delete:${item.id}`,
            entity: 'item',
            action: 'delete',
            scope: item.isShared ? 'shared' : 'personal',
            docId: item.id,
            listId: resolveItemListId(item),
            coupleId: item.isShared ? activeCoupleId : '',
            queuedAt: nowIso,
          });
        }
        try {
          await deleteShoppingItemsBatchCloud(
            user.uid,
            activeCoupleId,
            toRemove.map((i) => ({
              id: i.id,
              listId: resolveItemListId(i),
              isShared: i.isShared,
            })),
            false
          );
          for (const item of toRemove) {
            if (!item.isShared || activeCoupleId) {
              await removePendingOp(`item:delete:${item.id}`);
            }
          }
        } catch {
          // remains queued
        }
      }

      showToast(
        `${toRemove.length} ${toRemove.length === 1 ? 'item removido' : 'itens removidos'} da lista.`
      );
    },
    [activeListId, enqueuePendingOp, isTestMode, removePendingOp, showToast, user.uid]
  );

  const createCategory = useCallback(
    async (rawName: string, isShared: boolean): Promise<ShoppingCategory | null> => {
      const cleanName = cleanDisplayShoppingName(rawName).slice(0, 80);
      const normName = normalizeShoppingName(cleanName);
      if (!cleanName || !normName) return null;

      const duplicate = categories.find(
        (cat) => normalizeShoppingName(cat.name) === normName
      );
      if (duplicate) {
        showToast(`A categoria "${duplicate.name}" já existe.`);
        return duplicate;
      }

      const nowIso = new Date().toISOString();
      const activeCoupleId = isShared ? coupleIdRef.current : '';
      const maxOrder = categories.reduce((mx, c) => Math.max(mx, c.sortOrder), 60);
      const created: ShoppingCategory = {
        id: buildShoppingCategoryId(cleanName, isShared),
        ownerUid: user.uid,
        coupleId: activeCoupleId,
        name: cleanName,
        isShared,
        isDefault: false,
        sortOrder: Math.min(999, maxOrder + 10),
        clientCreatedAt: nowIso,
        clientUpdatedAt: nowIso,
      };

      const nextCats = [...categoriesRef.current, created];
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      await storeRef.current?.saveCategory(created);

      if (!isTestMode) {
        const opKey = `category:upsert:${created.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'category',
          action: 'upsert',
          scope: created.isShared ? 'shared' : 'personal',
          docId: created.id,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!created.isShared || activeCoupleId) {
          try {
            await upsertShoppingCategoryCloud(user.uid, activeCoupleId, created, false);
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }

      showToast(`Categoria "${created.name}" criada.`);
      return created;
    },
    [categories, enqueuePendingOp, isTestMode, removePendingOp, showToast, user.uid]
  );

  const updateCategory = useCallback(
    async (
      categoryId: string,
      updates: { name: string; isShared: boolean }
    ): Promise<boolean> => {
      const target = categories.find((c) => c.id === categoryId);
      const cleanName = cleanDisplayShoppingName(updates.name).slice(0, 80);
      const normName = normalizeShoppingName(cleanName);
      if (!target || !cleanName || !normName) return false;

      const duplicate = categories.find(
        (cat) => cat.id !== categoryId && normalizeShoppingName(cat.name) === normName
      );
      if (duplicate) {
        showToast(`Já existe outra categoria chamada "${duplicate.name}".`);
        return false;
      }

      const nowIso = new Date().toISOString();
      const oldIsShared = target.isShared;
      const nextIsShared = updates.isShared;
      const scopeChanged = oldIsShared !== nextIsShared;
      const oldScope: 'personal' | 'shared' = oldIsShared ? 'shared' : 'personal';
      const newScope: 'personal' | 'shared' = nextIsShared ? 'shared' : 'personal';
      const oldCoupleId = oldIsShared ? target.coupleId || coupleIdRef.current : '';
      const nextCoupleId = nextIsShared ? coupleIdRef.current : '';

      const updatedCat: ShoppingCategory = {
        ...target,
        ownerUid: user.uid,
        name: cleanName,
        isShared: nextIsShared,
        coupleId: nextCoupleId,
        clientUpdatedAt: nowIso,
      };

      const nextCats = [
        ...categoriesRef.current.filter((c) => c.id !== categoryId),
        updatedCat,
      ];
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      await storeRef.current?.saveCategory(updatedCat);

      // Update categoryName label on local items and catalog entries when renamed
      if (target.name !== cleanName) {
        const affectedItems = itemsRef.current.filter((i) => i.categoryId === categoryId);
        if (affectedItems.length > 0) {
          const nextItems = itemsRef.current.map((i) =>
            i.categoryId === categoryId
              ? { ...i, categoryName: cleanName, clientUpdatedAt: nowIso }
              : i
          );
          itemsRef.current = nextItems;
          setItems(nextItems);
          for (const item of affectedItems) {
            const movedItem = nextItems.find((u) => u.id === item.id)!;
            await storeRef.current?.saveItem(movedItem);
            const itemCoupleId = movedItem.isShared
              ? movedItem.coupleId || coupleIdRef.current
              : '';
            if (!isTestMode && (!movedItem.isShared || itemCoupleId)) {
              void upsertShoppingItemCloud(user.uid, itemCoupleId, movedItem, false).catch(
                () => {}
              );
            }
          }
        }

        const affectedCatalog = catalogRef.current.filter((e) => e.categoryId === categoryId);
        if (affectedCatalog.length > 0) {
          const nextCatalog = catalogRef.current.map((e) =>
            e.categoryId === categoryId
              ? { ...e, categoryName: cleanName, clientUpdatedAt: nowIso }
              : e
          );
          catalogRef.current = nextCatalog;
          setCatalog(nextCatalog);
          for (const entry of affectedCatalog) {
            const updatedEntry = nextCatalog.find((u) => u.id === entry.id)!;
            await storeRef.current?.saveCatalogEntry(updatedEntry);
            const entryCoupleId = updatedEntry.isShared
              ? updatedEntry.coupleId || coupleIdRef.current
              : '';
            if (!isTestMode && (!updatedEntry.isShared || entryCoupleId)) {
              void upsertShoppingCatalogCloud(user.uid, entryCoupleId, updatedEntry, false).catch(
                () => {}
              );
            }
          }
        }
      }

      if (!isTestMode) {
        if (scopeChanged) {
          await clearPendingOpsWhere(
            (op) => op.entity === 'category' && op.docId === categoryId && op.scope === oldScope
          );
          const delOldKey = `category:delete:${oldScope}:${categoryId}`;
          await enqueuePendingOp({
            opKey: delOldKey,
            entity: 'category',
            action: 'delete',
            scope: oldScope,
            docId: categoryId,
            coupleId: oldCoupleId,
            queuedAt: nowIso,
          });
          const upsertNewKey = `category:upsert:${newScope}:${categoryId}`;
          await enqueuePendingOp({
            opKey: upsertNewKey,
            entity: 'category',
            action: 'upsert',
            scope: newScope,
            docId: categoryId,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });

          if (!nextIsShared || nextCoupleId) {
            try {
              await upsertShoppingCategoryCloud(user.uid, nextCoupleId, updatedCat, false);
              await removePendingOp(upsertNewKey);
            } catch {
              // stays queued
            }
          }
          if (!oldIsShared || oldCoupleId) {
            try {
              await deleteShoppingCategoryCloud(
                user.uid,
                oldCoupleId,
                categoryId,
                oldIsShared,
                false
              );
              await removePendingOp(delOldKey);
            } catch {
              // stays queued
            }
          }
        } else {
          const opKey = `category:upsert:${newScope}:${categoryId}`;
          await enqueuePendingOp({
            opKey,
            entity: 'category',
            action: 'upsert',
            scope: newScope,
            docId: categoryId,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });
          if (!updatedCat.isShared || nextCoupleId) {
            try {
              await upsertShoppingCategoryCloud(user.uid, nextCoupleId, updatedCat, false);
              await removePendingOp(opKey);
            } catch {
              // stays queued
            }
          }
        }
      }

      showToast(
        scopeChanged
          ? `Categoria "${cleanName}" atualizada (${nextIsShared ? 'Compartilhada' : 'Privada'}).`
          : `Categoria atualizada para "${cleanName}".`
      );
      return true;
    },
    [
      categories,
      clearPendingOpsWhere,
      enqueuePendingOp,
      isTestMode,
      removePendingOp,
      showToast,
      user.uid,
    ]
  );

  const deleteCategory = useCallback(
    async (categoryId: string) => {
      const target = categories.find((c) => c.id === categoryId);
      if (!target) return;

      const nextDeleted = Array.from(new Set([...deletedCategoryIdsRef.current, categoryId]));
      deletedCategoryIdsRef.current = nextDeleted;
      setDeletedCategoryIds(nextDeleted);
      await storeRef.current?.saveDeletedCategoryIds(nextDeleted);

      const remainingCats = categories.filter((c) => c.id !== categoryId);
      const fallbackCat =
        remainingCats.find((c) => c.id === (target.isShared ? 'cat_mercado' : 'cat_outros')) ||
        remainingCats[0] ||
        null;

      const nowIso = new Date().toISOString();

      const affectedItems = itemsRef.current.filter((i) => i.categoryId === categoryId);
      if (affectedItems.length > 0) {
        const nextCatId = fallbackCat ? fallbackCat.id : 'cat_outros';
        const nextCatName = fallbackCat ? fallbackCat.name : 'Outros';
        const updatedItems = itemsRef.current.map((i) =>
          i.categoryId === categoryId
            ? {
                ...i,
                categoryId: nextCatId,
                categoryName: nextCatName,
                clientUpdatedAt: nowIso,
              }
            : i
        );
        itemsRef.current = updatedItems;
        setItems(updatedItems);
        for (const item of affectedItems) {
          const movedItem = updatedItems.find((u) => u.id === item.id)!;
          const itemCoupleId = movedItem.isShared
            ? movedItem.coupleId || coupleIdRef.current
            : '';
          await storeRef.current?.saveItem(movedItem);
          if (!isTestMode && (!movedItem.isShared || itemCoupleId)) {
            void upsertShoppingItemCloud(user.uid, itemCoupleId, movedItem, false).catch(
              () => {}
            );
          }
        }
      }

      const nextCats = categoriesRef.current.filter((c) => c.id !== categoryId);
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      await storeRef.current?.deleteCategory(categoryId);

      if (!isTestMode) {
        await clearPendingOpsWhere((op) => op.entity === 'category' && op.docId === categoryId);
        const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
        const scope = target.isShared ? 'shared' : 'personal';
        const opKey = `category:delete:${scope}:${categoryId}`;
        await enqueuePendingOp({
          opKey,
          entity: 'category',
          action: 'delete',
          scope,
          docId: categoryId,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!target.isShared || activeCoupleId) {
          try {
            await deleteShoppingCategoryCloud(
              user.uid,
              activeCoupleId,
              categoryId,
              target.isShared,
              false
            );
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }

      showToast(`Categoria "${target.name}" removida.`);
    },
    [
      categories,
      clearPendingOpsWhere,
      enqueuePendingOp,
      isTestMode,
      removePendingOp,
      showToast,
      user.uid,
    ]
  );

  const deleteCatalogSuggestion = useCallback(
    async (catalogId: string) => {
      const target = catalogRef.current.find((e) => e.id === catalogId);
      if (!target) return;

      const nextCatalog = catalogRef.current.filter((e) => e.id !== catalogId);
      catalogRef.current = nextCatalog;
      setCatalog(nextCatalog);
      await storeRef.current?.deleteCatalogEntry(catalogId);

      if (!isTestMode) {
        const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
        const opKey = `catalog:delete:${catalogId}`;
        await enqueuePendingOp({
          opKey,
          entity: 'catalog',
          action: 'delete',
          scope: target.isShared ? 'shared' : 'personal',
          docId: catalogId,
          coupleId: activeCoupleId,
          queuedAt: new Date().toISOString(),
        });
        if (!target.isShared || activeCoupleId) {
          try {
            await deleteShoppingCatalogCloud(
              user.uid,
              activeCoupleId,
              catalogId,
              target.isShared,
              false
            );
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }
    },
    [enqueuePendingOp, isTestMode, removePendingOp, user.uid]
  );

  return {
    ready,
    lists,
    activeListId,
    activeList,
    setActiveListId,
    createList,
    updateList,
    renameList,
    deleteList,
    categories,
    items,
    catalog,
    coupleId,
    hasCoupleSpace: Boolean(coupleId) || isTestMode,
    partnerName: partnerLink?.partnerName || '',
    addItem,
    toggleItemChecked,
    deleteItem,
    clearCheckedItems,
    createCategory,
    updateCategory,
    deleteCategory,
    deleteCatalogSuggestion,
  };
}
