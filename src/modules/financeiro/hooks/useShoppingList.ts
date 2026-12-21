import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { useAuth } from '../../../context/AuthContext';
import { auth, FIREBASE_CONFIGURED } from '../../../lib/firebase';
import { SANDBOX_TEST_UID } from '../../../utils/rbac';
import { fetchPartnerLinkHint } from '../../alimentacao/services/mealSync';
import type { PartnerLink } from '../types/finance';
import { PARTNER_LINK_CHANGED_EVENT } from '../services/unifiedFinanceSync';
import {
  deleteShoppingCatalogCloud,
  deleteShoppingCategoryCloud,
  deleteShoppingItemCloud,
  deleteShoppingItemsBatchCloud,
  fetchShoppingServerSnapshot,
  resolveCoupleSpaceForShopping,
  resolveUserDocCoupleId,
  subscribeCoupleSpaceForShopping,
  subscribePersonalShopping,
  subscribeSharedShopping,
  upsertShoppingCatalogCloud,
  upsertShoppingCategoryCloud,
  upsertShoppingItemCloud,
} from '../services/shoppingSync';
import { ShoppingIdbStore } from '../storage/shoppingIdbStore';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingPendingOp,
} from '../types/shopping';
import {
  DEFAULT_CATEGORY_ID,
  DEFAULT_PRIVATE_LIST_ID,
  DEFAULT_SHARED_LIST_ID,
  buildShoppingCatalogId,
  buildShoppingCategoryId,
  buildShoppingItemId,
  cleanDisplayShoppingName,
  mergeCategoriesWithDefaults,
  normalizeShoppingName,
  resolveItemListId,
} from '../utils/shoppingHelpers';

type SyncedShoppingRow = {
  id: string;
  isShared: boolean;
  clientCreatedAt?: string;
  clientUpdatedAt?: string;
  deletedAt?: number | null;
};

function shoppingRowEffMs(row: SyncedShoppingRow): number {
  const stampMs = Date.parse(String(row.clientUpdatedAt || row.clientCreatedAt || ''));
  const delMs =
    typeof row.deletedAt === 'number' && Number.isFinite(row.deletedAt) ? row.deletedAt : 0;
  return Math.max(Number.isFinite(stampMs) ? stampMs : 0, delMs);
}

function mergeScopeWithPending<T extends SyncedShoppingRow>(
  cloudList: T[],
  localAll: T[],
  isShared: boolean,
  entity: ShoppingPendingOp['entity'],
  pendingOps: ShoppingPendingOp[],
  tombstonedIds: string[] = []
): T[] {
  const scope = isShared ? 'shared' : 'personal';
  const pendingDeleteIds = new Set([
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
    byId.set(row.id, row);
  }

  for (const localRow of localAll) {
    if (localRow.isShared !== isShared) continue;
    const cloudRow = byId.get(localRow.id);
    if (!cloudRow) {
      if (
        upsertIds.has(localRow.id) ||
        pendingDeleteIds.has(localRow.id) ||
        typeof localRow.deletedAt === 'number'
      ) {
        byId.set(localRow.id, localRow);
      }
      continue;
    }

    const localEff = shoppingRowEffMs(localRow);
    const cloudEff = shoppingRowEffMs(cloudRow);
    const localDeleted = typeof localRow.deletedAt === 'number';
    const cloudDeleted = typeof cloudRow.deletedAt === 'number';

    if (localEff > cloudEff) {
      byId.set(localRow.id, localRow);
    } else if (
      localEff === cloudEff &&
      ((localDeleted && !cloudDeleted) || upsertIds.has(localRow.id) || pendingDeleteIds.has(localRow.id))
    ) {
      byId.set(localRow.id, localRow);
    }
  }

  const fallbackDelTs = Date.now();
  for (const id of pendingDeleteIds) {
    const existing = byId.get(id);
    if (existing && typeof existing.deletedAt !== 'number') {
      byId.set(id, { ...existing, deletedAt: fallbackDelTs });
    }
  }

  return Array.from(byId.values());
}

export function useShoppingList(onToast?: (message: string) => void) {
  const { user: authUser, userProfile, authReady, profileReady, isTestMode } = useAuth();
  const effectiveUid = isTestMode ? SANDBOX_TEST_UID : authUser?.uid || '';
  const profileCoupleId = !isTestMode ? String(userProfile?.coupleId || '').trim() : '';
  const user = useMemo(
    () => ({
      uid: effectiveUid,
      displayName: authUser?.displayName || authUser?.email || 'Usuário',
      email: authUser?.email || '',
    }),
    [authUser?.displayName, authUser?.email, effectiveUid]
  );
  const showToast = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast]
  );

  const [ready, setReady] = useState(false);
  const [coupleResolved, setCoupleResolved] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState('');
  const [syncError, setSyncError] = useState('');
  const [listenerGeneration, setListenerGeneration] = useState(0);
  const [partnerLink, setPartnerLink] = useState<PartnerLink | null>(null);
  const [rawCategories, setRawCategories] = useState<ShoppingCategory[]>([]);
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [catalog, setCatalog] = useState<ShoppingCatalogEntry[]>([]);
  const [deletedCategoryIds, setDeletedCategoryIds] = useState<string[]>([]);
  const [coupleId, setCoupleId] = useState('');

  const storeRef = useRef<ShoppingIdbStore | null>(null);
  const categoriesRef = useRef<ShoppingCategory[]>([]);
  const itemsRef = useRef<ShoppingItem[]>([]);
  const catalogRef = useRef<ShoppingCatalogEntry[]>([]);
  const pendingOpsRef = useRef<ShoppingPendingOp[]>([]);
  const deletedCategoryIdsRef = useRef<string[]>([]);
  const coupleIdRef = useRef<string>('');
  const coupleResolvedRef = useRef<boolean>(false);
  const coupleResolutionPromiseRef = useRef<Promise<string> | null>(null);
  const flushingRef = useRef(false);

  categoriesRef.current = rawCategories;
  itemsRef.current = items;
  catalogRef.current = catalog;
  deletedCategoryIdsRef.current = deletedCategoryIds;
  coupleIdRef.current = coupleId;
  coupleResolvedRef.current = coupleResolved;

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

  const stampOrphanedSharedRowsWithCoupleId = useCallback(async (resolvedCoupleId: string) => {
    if (!resolvedCoupleId) return;

    let catsChanged = false;
    const nextCats = categoriesRef.current.map((cat) => {
      if (cat.isShared && !cat.coupleId) {
        catsChanged = true;
        return { ...cat, coupleId: resolvedCoupleId };
      }
      return cat;
    });
    if (catsChanged) {
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      for (const c of nextCats) {
        if (c.isShared && c.coupleId === resolvedCoupleId) {
          await storeRef.current?.saveCategory(c);
        }
      }
    }

    let itemsChanged = false;
    const nextItems = itemsRef.current.map((item) => {
      if (item.isShared && !item.coupleId) {
        itemsChanged = true;
        return { ...item, coupleId: resolvedCoupleId };
      }
      return item;
    });
    if (itemsChanged) {
      itemsRef.current = nextItems;
      setItems(nextItems);
      for (const it of nextItems) {
        if (it.isShared && it.coupleId === resolvedCoupleId) {
          await storeRef.current?.saveItem(it);
        }
      }
    }

    let catalogChanged = false;
    const nextCatalog = catalogRef.current.map((entry) => {
      if (entry.isShared && !entry.coupleId) {
        catalogChanged = true;
        return { ...entry, coupleId: resolvedCoupleId };
      }
      return entry;
    });
    if (catalogChanged) {
      catalogRef.current = nextCatalog;
      setCatalog(nextCatalog);
      for (const entry of nextCatalog) {
        if (entry.isShared && entry.coupleId === resolvedCoupleId) {
          await storeRef.current?.saveCatalogEntry(entry);
        }
      }
    }

    let opsChanged = false;
    const nextOps = pendingOpsRef.current.map((op) => {
      if (op.scope === 'shared' && !op.coupleId) {
        opsChanged = true;
        return { ...op, coupleId: resolvedCoupleId };
      }
      return op;
    });
    if (opsChanged) {
      pendingOpsRef.current = nextOps;
      await storeRef.current?.savePendingOps(nextOps);
    }
  }, []);

  const flushPendingOps = useCallback(async () => {
    if (isTestMode || !FIREBASE_CONFIGURED || flushingRef.current) return;
    if (!coupleResolvedRef.current) return;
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
          if (op.entity === 'category') {
            const cat = categoriesRef.current.find((c) => c.id === op.docId);
            if (op.action === 'delete') {
              await deleteShoppingCategoryCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.scope === 'shared',
                isTestMode,
                typeof cat?.deletedAt === 'number' ? cat.deletedAt : Date.now(),
                cat
              );
            } else if (cat) {
              await upsertShoppingCategoryCloud(
                user.uid,
                targetCoupleId,
                { ...cat, coupleId: targetCoupleId },
                isTestMode
              );
            }
          } else if (op.entity === 'item') {
            const item = itemsRef.current.find((i) => i.id === op.docId);
            if (op.action === 'delete') {
              await deleteShoppingItemCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.listId || '',
                op.scope === 'shared',
                isTestMode,
                typeof item?.deletedAt === 'number' ? item.deletedAt : Date.now(),
                item
              );
            } else if (item) {
              await upsertShoppingItemCloud(
                user.uid,
                targetCoupleId,
                { ...item, coupleId: targetCoupleId },
                isTestMode
              );
            }
          } else if (op.entity === 'catalog') {
            const entry = catalogRef.current.find((e) => e.id === op.docId);
            if (op.action === 'delete') {
              await deleteShoppingCatalogCloud(
                user.uid,
                targetCoupleId,
                op.docId,
                op.scope === 'shared',
                isTestMode,
                typeof entry?.deletedAt === 'number' ? entry.deletedAt : Date.now(),
                entry
              );
            } else if (entry) {
              await upsertShoppingCatalogCloud(
                user.uid,
                targetCoupleId,
                { ...entry, coupleId: targetCoupleId },
                isTestMode
              );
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

  const waitForCoupleResolution = useCallback(async () => {
    if (isTestMode || coupleResolvedRef.current) return;
    if (coupleResolutionPromiseRef.current) {
      try {
        await coupleResolutionPromiseRef.current;
      } catch {
        // non-blocking fallback
      }
    }
  }, [isTestMode]);

  const ensureSharedWriteReady = useCallback(
    async (isShared: boolean): Promise<boolean> => {
      if (!isShared || isTestMode) return true;
      await waitForCoupleResolution();
      if (coupleIdRef.current) return true;
      showToast(
        'Vincule o parceiro(a) em Configurações → Pessoas & Grupos antes de alterar a lista compartilhada.'
      );
      return false;
    },
    [isTestMode, showToast, waitForCoupleResolution]
  );

  const applyCloudSnapshot = useCallback(
    <T extends SyncedShoppingRow>(
      isShared: boolean,
      entity: ShoppingPendingOp['entity'],
      cloudList: T[],
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      currentRef: React.MutableRefObject<T[]>,
      persistFn: (store: ShoppingIdbStore, sharedFlag: boolean, nextScopeItems: T[]) => Promise<void>,
      tombstonedIds: string[] = []
    ) => {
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
      if (storeRef.current) {
        void persistFn(storeRef.current, isShared, mergedScope);
      }
    },
    []
  );

  // Effect 1: Initialize IndexedDB cache only (listeners wait for coupleId resolution)
  useEffect(() => {
    if (!user.uid) return;
    let active = true;

    setReady(false);
    setCoupleResolved(false);
    setSyncError('');
    if (storeRef.current) {
      storeRef.current.close();
      storeRef.current = null;
    }

    const store = new ShoppingIdbStore(user.uid, isTestMode);
    storeRef.current = store;

    (async () => {
      await store.open();
      const loaded = await store.loadAll();
      if (!active) return;

      pendingOpsRef.current = loaded.pendingOps;
      deletedCategoryIdsRef.current = loaded.deletedCategoryIds;
      setDeletedCategoryIds(loaded.deletedCategoryIds);

      const initialCouple = isTestMode
        ? 'couple_sandbox_casal'
        : profileCoupleId || loaded.cachedCoupleId || '';
      coupleIdRef.current = initialCouple;
      setCoupleId(initialCouple);

      categoriesRef.current = loaded.categories;
      itemsRef.current = loaded.items;
      catalogRef.current = loaded.catalog;
      setRawCategories(loaded.categories);
      setItems(loaded.items);
      setCatalog(loaded.catalog);
      setReady(true);
    })().catch((err) => {
      console.error('Erro ao inicializar Lista de Compras:', err);
      if (active) setReady(true);
    });

    return () => {
      active = false;
      store.close();
      if (storeRef.current === store) {
        storeRef.current = null;
      }
    };
  }, [isTestMode, profileCoupleId, user.uid]);

  // Effect 2: Resolve coupleId from users/{uid} + shared_finances BEFORE opening shopping listeners/writes
  useEffect(() => {
    if (!ready || !user.uid) return;
    if (isTestMode) {
      coupleIdRef.current = 'couple_sandbox_casal';
      setCoupleId('couple_sandbox_casal');
      setPartnerLink(null);
      coupleResolvedRef.current = true;
      setCoupleResolved(true);
      return;
    }
    if (!FIREBASE_CONFIGURED) {
      coupleResolvedRef.current = true;
      setCoupleResolved(true);
      return;
    }
    if (!authReady || !profileReady) {
      return;
    }

    let active = true;
    let unsubSpace: (() => void) | null = null;
    let activeHint: PartnerLink | null = partnerLink;

    const purgeSharedStateForCouple = (targetCoupleId: string) => {
      const nextCats = categoriesRef.current.filter(
        (c) => !c.isShared || (Boolean(targetCoupleId) && (!c.coupleId || c.coupleId === targetCoupleId))
      );
      const nextItems = itemsRef.current.filter(
        (i) => !i.isShared || (Boolean(targetCoupleId) && (!i.coupleId || i.coupleId === targetCoupleId))
      );
      const nextCatalog = catalogRef.current.filter(
        (e) => !e.isShared || (Boolean(targetCoupleId) && (!e.coupleId || e.coupleId === targetCoupleId))
      );
      categoriesRef.current = nextCats;
      itemsRef.current = nextItems;
      catalogRef.current = nextCatalog;
      setRawCategories(nextCats);
      setItems(nextItems);
      setCatalog(nextCatalog);
      void storeRef.current?.purgeMismatchedSharedScope(targetCoupleId);
    };

    const applyCoupleId = (nextId: string | null) => {
      if (!active) return;
      if (nextId) {
        const changed = coupleIdRef.current !== nextId;
        coupleIdRef.current = nextId;
        if (changed) {
          setCoupleId(nextId);
          void storeRef.current?.saveCachedCoupleId(nextId);
          purgeSharedStateForCouple(nextId);
        }
        void stampOrphanedSharedRowsWithCoupleId(nextId);
      } else if (!activeHint && !profileCoupleId) {
        if (coupleIdRef.current !== '') {
          coupleIdRef.current = '';
          setCoupleId('');
          void storeRef.current?.saveCachedCoupleId('');
          purgeSharedStateForCouple('');
        }
      }
    };

    const resolveNow = async (forceServer = false, forceRebind = false): Promise<string> => {
      if (!active) return coupleIdRef.current;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineCouple = profileCoupleId || coupleIdRef.current;
        if (offlineCouple) applyCoupleId(offlineCouple);
        if (active) {
          coupleResolvedRef.current = true;
          setCoupleResolved(true);
        }
        return offlineCouple;
      }

      if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
        const fallbackCouple = profileCoupleId || coupleIdRef.current;
        if (fallbackCouple) applyCoupleId(fallbackCouple);
        if (active) {
          coupleResolvedRef.current = true;
          setCoupleResolved(true);
        }
        return fallbackCouple;
      }

      try {
        const [docCoupleId, remotePartner] = await Promise.all([
          resolveUserDocCoupleId(user.uid, false, forceServer).then(
            (id) => id || profileCoupleId
          ),
          fetchPartnerLinkHint(user.uid, false),
        ]);
        if (!active) return coupleIdRef.current;

        activeHint = remotePartner ?? null;
        setPartnerLink(remotePartner ?? null);

        if (forceRebind && unsubSpace) {
          unsubSpace();
          unsubSpace = null;
        }
        if (!unsubSpace) {
          unsubSpace = subscribeCoupleSpaceForShopping(user.uid, activeHint, false, applyCoupleId);
        }

        const resolved = await resolveCoupleSpaceForShopping(
          user.uid,
          activeHint,
          false,
          docCoupleId
        );
        if (!active) return coupleIdRef.current;

        if (resolved) {
          applyCoupleId(resolved);
        } else if (!docCoupleId && !activeHint) {
          applyCoupleId(null);
        } else if (docCoupleId) {
          applyCoupleId(docCoupleId);
        }
        return resolved || docCoupleId || '';
      } catch {
        return profileCoupleId || coupleIdRef.current;
      } finally {
        if (active) {
          coupleResolvedRef.current = true;
          setCoupleResolved(true);
        }
      }
    };

    const initialPromise = resolveNow(false, false);
    coupleResolutionPromiseRef.current = initialPromise;

    const onPartnerLinkChanged = () => {
      coupleResolutionPromiseRef.current = resolveNow(true, true);
    };
    window.addEventListener(PARTNER_LINK_CHANGED_EVENT, onPartnerLinkChanged);

    const unsubToken = onIdTokenChanged(auth, (fbUser) => {
      if (active && fbUser && fbUser.uid === user.uid) {
        coupleResolutionPromiseRef.current = resolveNow(false, false);
      }
    });

    return () => {
      active = false;
      window.removeEventListener(PARTNER_LINK_CHANGED_EVENT, onPartnerLinkChanged);
      unsubToken();
      if (unsubSpace) unsubSpace();
    };
  }, [
    authReady,
    isTestMode,
    profileCoupleId,
    profileReady,
    ready,
    stampOrphanedSharedRowsWithCoupleId,
    user.uid,
  ]);

  // Effect 3: Subscribe to personal and couple-shared shopping collections ONLY after coupleId resolves
  useEffect(() => {
    if (!ready || !coupleResolved || isTestMode || !FIREBASE_CONFIGURED || !user.uid) return;

    let active = true;
    let unsubPersonal: (() => void) | null = null;
    let unsubShared: (() => void) | null = null;

    const handleSyncEvent = (info: {
      source: 'categories' | 'items' | 'catalog';
      ok: boolean;
      error?: string;
    }) => {
      if (!active) return;
      if (info.ok) {
        setSyncError('');
        setLastSyncAt(new Date().toISOString());
      } else if (info.error) {
        setSyncError(info.error);
      }
    };

    const bindListeners = () => {
      if (!active || !auth.currentUser || auth.currentUser.uid !== user.uid) return;

      if (!unsubPersonal) {
        unsubPersonal = subscribePersonalShopping(user.uid, false, {
          onLists: () => {},
          onCategories: (cloudCats) => {
            if (!active) return;
            applyCloudSnapshot(
              false,
              'category',
              cloudCats,
              setRawCategories,
              categoriesRef,
              (s, flag, list) => s.replaceScopeCategories(flag, list),
              deletedCategoryIdsRef.current
            );
          },
          onItems: (cloudItems) => {
            if (!active) return;
            applyCloudSnapshot(
              false,
              'item',
              cloudItems,
              setItems,
              itemsRef,
              (s, flag, list) => s.replaceScopeItems(flag, list)
            );
          },
          onCatalog: (cloudCatalog) => {
            if (!active) return;
            applyCloudSnapshot(
              false,
              'catalog',
              cloudCatalog,
              setCatalog,
              catalogRef,
              (s, flag, list) => s.replaceScopeCatalog(flag, list)
            );
          },
          onSyncEvent: handleSyncEvent,
        });
      }

      if (coupleId && !unsubShared) {
        unsubShared = subscribeSharedShopping(user.uid, coupleId, false, {
          onLists: () => {},
          onCategories: (cloudCats) => {
            if (!active) return;
            applyCloudSnapshot(
              true,
              'category',
              cloudCats,
              setRawCategories,
              categoriesRef,
              (s, flag, list) => s.replaceScopeCategories(flag, list),
              deletedCategoryIdsRef.current
            );
          },
          onItems: (cloudItems) => {
            if (!active) return;
            applyCloudSnapshot(
              true,
              'item',
              cloudItems,
              setItems,
              itemsRef,
              (s, flag, list) => s.replaceScopeItems(flag, list)
            );
          },
          onCatalog: (cloudCatalog) => {
            if (!active) return;
            applyCloudSnapshot(
              true,
              'catalog',
              cloudCatalog,
              setCatalog,
              catalogRef,
              (s, flag, list) => s.replaceScopeCatalog(flag, list)
            );
          },
          onSyncEvent: handleSyncEvent,
        });
      }

      void flushPendingOps();
    };

    bindListeners();

    const onOnline = () => {
      bindListeners();
      void flushPendingOps();
    };
    window.addEventListener('online', onOnline);

    const unsubToken = onIdTokenChanged(auth, (fbUser) => {
      if (active && fbUser && fbUser.uid === user.uid) {
        bindListeners();
      }
    });

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      unsubToken();
      if (unsubPersonal) unsubPersonal();
      if (unsubShared) unsubShared();
    };
  }, [
    applyCloudSnapshot,
    coupleId,
    coupleResolved,
    flushPendingOps,
    isTestMode,
    listenerGeneration,
    ready,
    user.uid,
  ]);

  const refreshNow = useCallback(async () => {
    if (!user.uid || syncingNow) return;
    if (isTestMode) {
      setLastSyncAt(new Date().toISOString());
      showToast('Lista local atualizada.');
      return;
    }
    if (!FIREBASE_CONFIGURED) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast('Sem conexão no momento. Alterações ficam salvas neste dispositivo.');
      return;
    }

    setSyncingNow(true);
    setSyncError('');
    try {
      const [docCoupleId, remotePartner] = await Promise.all([
        resolveUserDocCoupleId(user.uid, false, true).then((id) => id || profileCoupleId),
        fetchPartnerLinkHint(user.uid, false),
      ]);
      setPartnerLink(remotePartner ?? null);

      const resolvedCoupleId =
        (await resolveCoupleSpaceForShopping(user.uid, remotePartner ?? null, false, docCoupleId)) ||
        docCoupleId ||
        '';

      if (resolvedCoupleId && resolvedCoupleId !== coupleIdRef.current) {
        coupleIdRef.current = resolvedCoupleId;
        setCoupleId(resolvedCoupleId);
        await storeRef.current?.saveCachedCoupleId(resolvedCoupleId);
      }
      if (resolvedCoupleId) {
        await stampOrphanedSharedRowsWithCoupleId(resolvedCoupleId);
      }

      coupleResolvedRef.current = true;
      setCoupleResolved(true);

      await flushPendingOps();

      const snapshot = await fetchShoppingServerSnapshot({
        uid: user.uid,
        coupleId: resolvedCoupleId,
        isTestMode: false,
      });

      if (snapshot) {
        applyCloudSnapshot(
          false,
          'category',
          snapshot.personalCategories,
          setRawCategories,
          categoriesRef,
          (s, flag, list) => s.replaceScopeCategories(flag, list),
          deletedCategoryIdsRef.current
        );
        applyCloudSnapshot(
          false,
          'item',
          snapshot.personalItems,
          setItems,
          itemsRef,
          (s, flag, list) => s.replaceScopeItems(flag, list)
        );
        applyCloudSnapshot(
          false,
          'catalog',
          snapshot.personalCatalog,
          setCatalog,
          catalogRef,
          (s, flag, list) => s.replaceScopeCatalog(flag, list)
        );

        if (resolvedCoupleId) {
          applyCloudSnapshot(
            true,
            'category',
            snapshot.sharedCategories,
            setRawCategories,
            categoriesRef,
            (s, flag, list) => s.replaceScopeCategories(flag, list),
            deletedCategoryIdsRef.current
          );
          applyCloudSnapshot(
            true,
            'item',
            snapshot.sharedItems,
            setItems,
            itemsRef,
            (s, flag, list) => s.replaceScopeItems(flag, list)
          );
          applyCloudSnapshot(
            true,
            'catalog',
            snapshot.sharedCatalog,
            setCatalog,
            catalogRef,
            (s, flag, list) => s.replaceScopeCatalog(flag, list)
          );
        }
      }

      setListenerGeneration((g) => g + 1);
      setLastSyncAt(new Date().toISOString());
      showToast(
        resolvedCoupleId
          ? 'Lista sincronizada com o casal.'
          : 'Lista atualizada (vincule o casal para sincronizar listas compartilhadas).'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao sincronizar com o servidor.';
      setSyncError(msg);
      showToast('Não foi possível atualizar agora. Tente novamente.');
    } finally {
      setSyncingNow(false);
    }
  }, [
    applyCloudSnapshot,
    flushPendingOps,
    isTestMode,
    profileCoupleId,
    showToast,
    stampOrphanedSharedRowsWithCoupleId,
    syncingNow,
    user.uid,
  ]);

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
            usageCount: typeof existing.deletedAt === 'number' ? 1 : existing.usageCount + 1,
            deletedAt: null,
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
            deletedAt: null,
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
        const scope = nextEntry.isShared ? 'shared' : 'personal';
        const opKey = `catalog:upsert:${scope}:${nextEntry.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'catalog',
          action: 'upsert',
          scope,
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

  const addItem = useCallback(
    async (rawName: string, categoryId?: string): Promise<boolean> => {
      const cleanName = cleanDisplayShoppingName(rawName);
      const normalized = normalizeShoppingName(cleanName);
      if (!cleanName || !normalized) return false;

      const targetCategory =
        categories.find((c) => c.id === categoryId) ||
        categories.find((c) => c.id === DEFAULT_CATEGORY_ID) ||
        categories[0];
      if (!targetCategory) return false;

      const scopeIsShared = targetCategory.isShared;
      if (!(await ensureSharedWriteReady(scopeIsShared))) return false;

      const nowIso = new Date().toISOString();
      const activeCoupleId = scopeIsShared ? coupleIdRef.current : '';
      const resolvedListId = scopeIsShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID;

      const existingPending = itemsRef.current.find(
        (item) =>
          typeof item.deletedAt !== 'number' &&
          !item.checked &&
          item.categoryId === targetCategory.id &&
          normalizeShoppingName(item.name) === normalized
      );
      if (existingPending) {
        showToast(`"${cleanName}" já está pendente em ${targetCategory.name}.`);
        return false;
      }

      const existingChecked = itemsRef.current.find(
        (item) =>
          typeof item.deletedAt !== 'number' &&
          item.checked &&
          item.categoryId === targetCategory.id &&
          item.isShared === scopeIsShared &&
          normalizeShoppingName(item.name) === normalized
      );

      const nextItem: ShoppingItem = existingChecked
        ? {
            ...existingChecked,
            listId: resolvedListId,
            name: cleanName,
            normalizedName: normalized,
            categoryName: targetCategory.name,
            coupleId: activeCoupleId,
            isShared: scopeIsShared,
            checked: false,
            checkedByUid: '',
            checkedAt: '',
            deletedAt: null,
            clientUpdatedAt: nowIso,
          }
        : {
            id: buildShoppingItemId(),
            listId: resolvedListId,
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
            createdBy: user.uid,
            deletedAt: null,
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
        const scope = nextItem.isShared ? 'shared' : 'personal';
        const opKey = `item:upsert:${scope}:${nextItem.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'item',
          action: 'upsert',
          scope,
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
      categories,
      enqueuePendingOp,
      ensureSharedWriteReady,
      isTestMode,
      removePendingOp,
      showToast,
      upsertCatalogForAddedItem,
      user.displayName,
      user.email,
      user.uid,
    ]
  );

  const updateItem = useCallback(
    async (
      itemId: string,
      updates: { name: string; categoryId: string }
    ): Promise<boolean> => {
      const target = itemsRef.current.find(
        (item) => item.id === itemId && typeof item.deletedAt !== 'number'
      );
      const cleanName = cleanDisplayShoppingName(updates.name);
      const nextNorm = normalizeShoppingName(cleanName);
      const targetCategory = categories.find((c) => c.id === updates.categoryId);
      if (!target || !cleanName || !nextNorm || !targetCategory) return false;
      if (!(await ensureSharedWriteReady(target.isShared || targetCategory.isShared))) return false;

      if (!target.checked) {
        const duplicate = itemsRef.current.find(
          (item) =>
            typeof item.deletedAt !== 'number' &&
            item.id !== itemId &&
            !item.checked &&
            item.categoryId === targetCategory.id &&
            normalizeShoppingName(item.name) === nextNorm
        );
        if (duplicate) {
          showToast(`"${cleanName}" já existe em ${targetCategory.name}.`);
          return false;
        }
      }

      const deletedTs = Date.now();
      const nowIso = new Date(deletedTs).toISOString();
      const oldIsShared = target.isShared;
      const nextIsShared = targetCategory.isShared;
      const scopeChanged = oldIsShared !== nextIsShared;
      const oldScope: 'personal' | 'shared' = oldIsShared ? 'shared' : 'personal';
      const newScope: 'personal' | 'shared' = nextIsShared ? 'shared' : 'personal';
      const oldCoupleId = oldIsShared ? target.coupleId || coupleIdRef.current : '';
      const nextCoupleId = nextIsShared ? coupleIdRef.current : '';
      const oldListId = resolveItemListId(target);
      const nextListId = nextIsShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID;

      const updated: ShoppingItem = {
        ...target,
        listId: nextListId,
        ownerUid: scopeChanged ? user.uid : target.ownerUid || user.uid,
        coupleId: nextCoupleId,
        name: cleanName,
        normalizedName: nextNorm,
        categoryId: targetCategory.id,
        categoryName: targetCategory.name,
        isShared: nextIsShared,
        addedByUid: scopeChanged ? user.uid : target.addedByUid || user.uid,
        addedByName: target.addedByName || user.displayName || user.email || 'Você',
        deletedAt: null,
        clientUpdatedAt: nowIso,
      };

      const nextItems = itemsRef.current.map((item) => (item.id === itemId ? updated : item));
      itemsRef.current = nextItems;
      setItems(nextItems);
      await storeRef.current?.saveItem(updated);

      if (!isTestMode) {
        if (scopeChanged) {
          await clearPendingOpsWhere(
            (op) => op.entity === 'item' && op.docId === itemId && op.scope === oldScope
          );
          const delOldKey = `item:delete:${oldScope}:${itemId}`;
          await enqueuePendingOp({
            opKey: delOldKey,
            entity: 'item',
            action: 'delete',
            scope: oldScope,
            docId: itemId,
            listId: oldListId,
            coupleId: oldCoupleId,
            queuedAt: nowIso,
          });
          const upsertNewKey = `item:upsert:${newScope}:${itemId}`;
          await enqueuePendingOp({
            opKey: upsertNewKey,
            entity: 'item',
            action: 'upsert',
            scope: newScope,
            docId: itemId,
            listId: nextListId,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });

          if (!nextIsShared || nextCoupleId) {
            try {
              await upsertShoppingItemCloud(user.uid, nextCoupleId, updated, false);
              await removePendingOp(upsertNewKey);
            } catch {
              // remains queued in IndexedDB
            }
          }
          if (!oldIsShared || oldCoupleId) {
            try {
              await deleteShoppingItemCloud(
                user.uid,
                oldCoupleId,
                itemId,
                oldListId,
                oldIsShared,
                false,
                deletedTs
              );
              await removePendingOp(delOldKey);
            } catch {
              // remains queued in IndexedDB
            }
          }
        } else {
          const opKey = `item:upsert:${newScope}:${itemId}`;
          await enqueuePendingOp({
            opKey,
            entity: 'item',
            action: 'upsert',
            scope: newScope,
            docId: itemId,
            listId: nextListId,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });
          if (!nextIsShared || nextCoupleId) {
            try {
              await upsertShoppingItemCloud(user.uid, nextCoupleId, updated, false);
              await removePendingOp(opKey);
            } catch {
              // stays queued
            }
          }
        }
      }

      return true;
    },
    [
      categories,
      clearPendingOpsWhere,
      enqueuePendingOp,
      ensureSharedWriteReady,
      isTestMode,
      removePendingOp,
      showToast,
      user.displayName,
      user.email,
      user.uid,
    ]
  );

  const toggleItemChecked = useCallback(
    async (itemId: string) => {
      const target = itemsRef.current.find(
        (item) => item.id === itemId && typeof item.deletedAt !== 'number'
      );
      if (!target) return;
      if (!(await ensureSharedWriteReady(target.isShared))) return;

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
        const scope = updated.isShared ? 'shared' : 'personal';
        const opKey = `item:upsert:${scope}:${updated.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'item',
          action: 'upsert',
          scope,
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
    [enqueuePendingOp, ensureSharedWriteReady, isTestMode, removePendingOp, user.uid]
  );

  const deleteItem = useCallback(
    async (itemId: string) => {
      const target = itemsRef.current.find(
        (item) => item.id === itemId && typeof item.deletedAt !== 'number'
      );
      if (!target) return;
      if (!(await ensureSharedWriteReady(target.isShared))) return;

      const deletedTs = Date.now();
      const nowIso = new Date(deletedTs).toISOString();
      const resolvedListId = resolveItemListId(target);
      const tombstoned: ShoppingItem = {
        ...target,
        deletedAt: deletedTs,
        clientUpdatedAt: nowIso,
      };
      const nextItems = itemsRef.current.map((item) => (item.id === itemId ? tombstoned : item));
      itemsRef.current = nextItems;
      setItems(nextItems);
      await storeRef.current?.saveItem(tombstoned);

      if (!isTestMode) {
        const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
        const scope = target.isShared ? 'shared' : 'personal';
        await clearPendingOpsWhere(
          (op) => op.entity === 'item' && op.docId === itemId && op.scope === scope
        );
        const opKey = `item:delete:${scope}:${itemId}`;
        await enqueuePendingOp({
          opKey,
          entity: 'item',
          action: 'delete',
          scope,
          docId: itemId,
          listId: resolvedListId,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!target.isShared || activeCoupleId) {
          try {
            await deleteShoppingItemCloud(
              user.uid,
              activeCoupleId,
              itemId,
              resolvedListId,
              target.isShared,
              false,
              deletedTs,
              tombstoned
            );
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }
    },
    [clearPendingOpsWhere, enqueuePendingOp, ensureSharedWriteReady, isTestMode, removePendingOp, user.uid]
  );

  const clearCheckedItems = useCallback(
    async (selectedCategoryId: string | 'all') => {
      const toRemove = itemsRef.current.filter(
        (item) =>
          typeof item.deletedAt !== 'number' &&
          item.checked &&
          (selectedCategoryId === 'all' || item.categoryId === selectedCategoryId)
      );
      if (toRemove.length === 0) return;
      if (toRemove.some((item) => item.isShared) && !(await ensureSharedWriteReady(true))) {
        return;
      }

      const deletedTs = Date.now();
      const nowIso = new Date(deletedTs).toISOString();
      const tombstonedMap = new Map<string, ShoppingItem>(
        toRemove.map((item) => [
          item.id,
          { ...item, deletedAt: deletedTs, clientUpdatedAt: nowIso },
        ])
      );
      const nextItems = itemsRef.current.map((item) => tombstonedMap.get(item.id) || item);
      itemsRef.current = nextItems;
      setItems(nextItems);
      await Promise.all(
        Array.from(tombstonedMap.values()).map((tombstoned) =>
          storeRef.current?.saveItem(tombstoned)
        )
      );

      if (!isTestMode) {
        const activeCoupleId = coupleIdRef.current;
        for (const item of toRemove) {
          const scope = item.isShared ? 'shared' : 'personal';
          await enqueuePendingOp({
            opKey: `item:delete:${scope}:${item.id}`,
            entity: 'item',
            action: 'delete',
            scope,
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
              deletedAt: deletedTs,
              item: tombstonedMap.get(i.id),
            })),
            false
          );
          for (const item of toRemove) {
            if (!item.isShared || activeCoupleId) {
              const scope = item.isShared ? 'shared' : 'personal';
              await removePendingOp(`item:delete:${scope}:${item.id}`);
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
    [enqueuePendingOp, ensureSharedWriteReady, isTestMode, removePendingOp, showToast, user.uid]
  );

  const createCategory = useCallback(
    async (rawName: string, isShared: boolean): Promise<ShoppingCategory | null> => {
      const cleanName = cleanDisplayShoppingName(rawName).slice(0, 80);
      const normName = normalizeShoppingName(cleanName);
      if (!cleanName || !normName) return null;
      if (!(await ensureSharedWriteReady(isShared))) return null;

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
      const nextOrder = Math.min(999, maxOrder + 10);
      const created: ShoppingCategory = {
        id: buildShoppingCategoryId(cleanName, isShared),
        ownerUid: user.uid,
        coupleId: activeCoupleId,
        name: cleanName,
        isShared,
        isDefault: false,
        sortOrder: nextOrder,
        order: nextOrder,
        createdBy: user.uid,
        deletedAt: null,
        clientCreatedAt: nowIso,
        clientUpdatedAt: nowIso,
      };

      const nextCats = [...categoriesRef.current, created];
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      await storeRef.current?.saveCategory(created);

      if (!isTestMode) {
        const scope = created.isShared ? 'shared' : 'personal';
        const opKey = `category:upsert:${scope}:${created.id}`;
        await enqueuePendingOp({
          opKey,
          entity: 'category',
          action: 'upsert',
          scope,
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
    [
      categories,
      enqueuePendingOp,
      ensureSharedWriteReady,
      isTestMode,
      removePendingOp,
      showToast,
      user.uid,
    ]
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
      if (!(await ensureSharedWriteReady(target.isShared || updates.isShared))) return false;

      const duplicate = categories.find(
        (cat) => cat.id !== categoryId && normalizeShoppingName(cat.name) === normName
      );
      if (duplicate) {
        showToast(`Já existe outra categoria chamada "${duplicate.name}".`);
        return false;
      }

      const ts = Date.now();
      const nowIso = new Date(ts).toISOString();
      const oldIsShared = target.isShared;
      const nextIsShared = updates.isShared;
      const scopeChanged = oldIsShared !== nextIsShared;
      const nameChanged = target.name !== cleanName;
      const oldScope: 'personal' | 'shared' = oldIsShared ? 'shared' : 'personal';
      const newScope: 'personal' | 'shared' = nextIsShared ? 'shared' : 'personal';
      const oldCoupleId = oldIsShared ? target.coupleId || coupleIdRef.current : '';
      const nextCoupleId = nextIsShared ? coupleIdRef.current : '';

      const updatedCat: ShoppingCategory = {
        ...target,
        ownerUid: scopeChanged ? user.uid : target.ownerUid || user.uid,
        name: cleanName,
        isShared: nextIsShared,
        coupleId: nextCoupleId,
        deletedAt: null,
        clientUpdatedAt: nowIso,
      };

      const nextCats = [
        ...categoriesRef.current.filter((c) => c.id !== categoryId),
        updatedCat,
      ];
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      await storeRef.current?.saveCategory(updatedCat);

      // Migrate active items & catalog entries on name or sharing scope change
      const affectedItems =
        scopeChanged || nameChanged
          ? itemsRef.current.filter(
              (i) => typeof i.deletedAt !== 'number' && i.categoryId === categoryId
            )
          : [];
      const movedItems: ShoppingItem[] = affectedItems.map((item) => ({
        ...item,
        listId: nextIsShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID,
        ownerUid: scopeChanged ? user.uid : item.ownerUid || user.uid,
        addedByUid: scopeChanged ? user.uid : item.addedByUid || user.uid,
        addedByName: item.addedByName || user.displayName || user.email || 'Você',
        categoryName: cleanName,
        isShared: nextIsShared,
        coupleId: nextCoupleId,
        deletedAt: null,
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

      const affectedCatalog =
        scopeChanged || nameChanged
          ? catalogRef.current.filter(
              (e) => typeof e.deletedAt !== 'number' && e.categoryId === categoryId
            )
          : [];
      const movedCatalog: ShoppingCatalogEntry[] = affectedCatalog.map((entry) => ({
        ...entry,
        ownerUid: scopeChanged ? user.uid : entry.ownerUid || user.uid,
        categoryName: cleanName,
        isShared: nextIsShared,
        coupleId: nextCoupleId,
        deletedAt: null,
        clientUpdatedAt: nowIso,
      }));

      if (movedCatalog.length > 0) {
        const movedCatMap = new Map(movedCatalog.map((m) => [m.id, m]));
        const nextCatalog = catalogRef.current.map((e) => movedCatMap.get(e.id) || e);
        catalogRef.current = nextCatalog;
        setCatalog(nextCatalog);
        for (const movedEntry of movedCatalog) {
          await storeRef.current?.saveCatalogEntry(movedEntry);
        }
      }

      if (!isTestMode) {
        if (scopeChanged) {
          const itemIdSet = new Set(affectedItems.map((i) => i.id));
          const catIdSet = new Set(affectedCatalog.map((e) => e.id));
          await clearPendingOpsWhere(
            (op) =>
              op.scope === oldScope &&
              ((op.entity === 'category' && op.docId === categoryId) ||
                (op.entity === 'item' && itemIdSet.has(op.docId)) ||
                (op.entity === 'catalog' && catIdSet.has(op.docId)))
          );

          const delCatKey = `category:delete:${oldScope}:${categoryId}`;
          await enqueuePendingOp({
            opKey: delCatKey,
            entity: 'category',
            action: 'delete',
            scope: oldScope,
            docId: categoryId,
            coupleId: oldCoupleId,
            queuedAt: nowIso,
          });
          const upsertCatKey = `category:upsert:${newScope}:${categoryId}`;
          await enqueuePendingOp({
            opKey: upsertCatKey,
            entity: 'category',
            action: 'upsert',
            scope: newScope,
            docId: categoryId,
            coupleId: nextCoupleId,
            queuedAt: nowIso,
          });

          for (const oldItem of affectedItems) {
            await enqueuePendingOp({
              opKey: `item:delete:${oldScope}:${oldItem.id}`,
              entity: 'item',
              action: 'delete',
              scope: oldScope,
              docId: oldItem.id,
              listId: resolveItemListId(oldItem),
              coupleId: oldCoupleId,
              queuedAt: nowIso,
            });
          }
          for (const moved of movedItems) {
            await enqueuePendingOp({
              opKey: `item:upsert:${newScope}:${moved.id}`,
              entity: 'item',
              action: 'upsert',
              scope: newScope,
              docId: moved.id,
              listId: moved.listId,
              coupleId: nextCoupleId,
              queuedAt: nowIso,
            });
          }

          for (const oldEntry of affectedCatalog) {
            await enqueuePendingOp({
              opKey: `catalog:delete:${oldScope}:${oldEntry.id}`,
              entity: 'catalog',
              action: 'delete',
              scope: oldScope,
              docId: oldEntry.id,
              coupleId: oldCoupleId,
              queuedAt: nowIso,
            });
          }
          for (const movedEntry of movedCatalog) {
            await enqueuePendingOp({
              opKey: `catalog:upsert:${newScope}:${movedEntry.id}`,
              entity: 'catalog',
              action: 'upsert',
              scope: newScope,
              docId: movedEntry.id,
              coupleId: nextCoupleId,
              queuedAt: nowIso,
            });
          }

          if (!nextIsShared || nextCoupleId) {
            try {
              await upsertShoppingCategoryCloud(user.uid, nextCoupleId, updatedCat, false);
              await removePendingOp(upsertCatKey);
              for (const moved of movedItems) {
                await upsertShoppingItemCloud(user.uid, nextCoupleId, moved, false);
                await removePendingOp(`item:upsert:${newScope}:${moved.id}`);
              }
              for (const movedEntry of movedCatalog) {
                await upsertShoppingCatalogCloud(user.uid, nextCoupleId, movedEntry, false);
                await removePendingOp(`catalog:upsert:${newScope}:${movedEntry.id}`);
              }
            } catch {
              // remains queued in IndexedDB
            }
          }

          if (!oldIsShared || oldCoupleId) {
            try {
              await deleteShoppingCategoryCloud(
                user.uid,
                oldCoupleId,
                categoryId,
                oldIsShared,
                false,
                ts
              );
              await removePendingOp(delCatKey);
              for (const oldItem of affectedItems) {
                await deleteShoppingItemCloud(
                  user.uid,
                  oldCoupleId,
                  oldItem.id,
                  resolveItemListId(oldItem),
                  oldIsShared,
                  false,
                  ts
                );
                await removePendingOp(`item:delete:${oldScope}:${oldItem.id}`);
              }
              for (const oldEntry of affectedCatalog) {
                await deleteShoppingCatalogCloud(
                  user.uid,
                  oldCoupleId,
                  oldEntry.id,
                  oldIsShared,
                  false,
                  ts
                );
                await removePendingOp(`catalog:delete:${oldScope}:${oldEntry.id}`);
              }
            } catch {
              // remains queued in IndexedDB
            }
          }
        } else {
          const catOpKey = `category:upsert:${newScope}:${categoryId}`;
          await enqueuePendingOp({
            opKey: catOpKey,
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
              await removePendingOp(catOpKey);
            } catch {
              // stays queued
            }
          }

          for (const moved of movedItems) {
            const itemOpKey = `item:upsert:${newScope}:${moved.id}`;
            await enqueuePendingOp({
              opKey: itemOpKey,
              entity: 'item',
              action: 'upsert',
              scope: newScope,
              docId: moved.id,
              listId: moved.listId,
              coupleId: nextCoupleId,
              queuedAt: nowIso,
            });
            if (!moved.isShared || nextCoupleId) {
              try {
                await upsertShoppingItemCloud(user.uid, nextCoupleId, moved, false);
                await removePendingOp(itemOpKey);
              } catch {
                // stays queued
              }
            }
          }

          for (const movedEntry of movedCatalog) {
            const entryOpKey = `catalog:upsert:${newScope}:${movedEntry.id}`;
            await enqueuePendingOp({
              opKey: entryOpKey,
              entity: 'catalog',
              action: 'upsert',
              scope: newScope,
              docId: movedEntry.id,
              coupleId: nextCoupleId,
              queuedAt: nowIso,
            });
            if (!movedEntry.isShared || nextCoupleId) {
              try {
                await upsertShoppingCatalogCloud(user.uid, nextCoupleId, movedEntry, false);
                await removePendingOp(entryOpKey);
              } catch {
                // stays queued
              }
            }
          }
        }
      }

      showToast(
        scopeChanged
          ? `Categoria "${cleanName}" atualizada (${nextIsShared ? 'Compartilhada com o casal' : 'Privada'}).`
          : `Categoria atualizada para "${cleanName}".`
      );
      return true;
    },
    [
      categories,
      clearPendingOpsWhere,
      enqueuePendingOp,
      ensureSharedWriteReady,
      isTestMode,
      removePendingOp,
      showToast,
      user.displayName,
      user.email,
      user.uid,
    ]
  );

  const deleteCategory = useCallback(
    async (categoryId: string) => {
      const target = categories.find((c) => c.id === categoryId);
      if (!target) return;

      const remainingCats = categories.filter((c) => c.id !== categoryId);
      const fallbackCat =
        remainingCats.find((c) => c.isShared === target.isShared) ||
        remainingCats[0] ||
        null;
      const nextIsShared = fallbackCat ? fallbackCat.isShared : false;
      if (!(await ensureSharedWriteReady(target.isShared || nextIsShared))) return;

      const deletedTs = Date.now();
      const nowIso = new Date(deletedTs).toISOString();

      const nextDeleted = Array.from(new Set([...deletedCategoryIdsRef.current, categoryId]));
      deletedCategoryIdsRef.current = nextDeleted;
      setDeletedCategoryIds(nextDeleted);
      await storeRef.current?.saveDeletedCategoryIds(nextDeleted);

      const nextCatId = fallbackCat ? fallbackCat.id : 'cat_pessoal';
      const nextCatName = fallbackCat ? fallbackCat.name : 'Pessoal';
      const scopeChanged = nextIsShared !== target.isShared;

      const affectedItems = itemsRef.current.filter(
        (i) => typeof i.deletedAt !== 'number' && i.categoryId === categoryId
      );
      if (affectedItems.length > 0) {
        const nextCoupleId = nextIsShared ? coupleIdRef.current : '';
        const oldScope = target.isShared ? 'shared' : 'personal';
        const newScope = nextIsShared ? 'shared' : 'personal';
        const oldCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';

        const updatedItems = itemsRef.current.map((i) =>
          typeof i.deletedAt !== 'number' && i.categoryId === categoryId
            ? {
                ...i,
                categoryId: nextCatId,
                categoryName: nextCatName,
                isShared: nextIsShared,
                coupleId: nextCoupleId,
                listId: nextIsShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID,
                ownerUid: scopeChanged ? user.uid : i.ownerUid || user.uid,
                addedByUid: scopeChanged ? user.uid : i.addedByUid || user.uid,
                clientUpdatedAt: nowIso,
              }
            : i
        );
        itemsRef.current = updatedItems;
        setItems(updatedItems);
        for (const item of affectedItems) {
          const movedItem = updatedItems.find((u) => u.id === item.id)!;
          await storeRef.current?.saveItem(movedItem);
          if (!isTestMode) {
            if (scopeChanged && (!target.isShared || oldCoupleId)) {
              void deleteShoppingItemCloud(
                user.uid,
                oldCoupleId,
                item.id,
                resolveItemListId(item),
                target.isShared,
                false,
                deletedTs
              ).catch(() => {});
            }
            const opKey = `item:upsert:${newScope}:${movedItem.id}`;
            await enqueuePendingOp({
              opKey,
              entity: 'item',
              action: 'upsert',
              scope: newScope,
              docId: movedItem.id,
              listId: movedItem.listId,
              coupleId: nextCoupleId,
              queuedAt: nowIso,
            });
            if (!nextIsShared || nextCoupleId) {
              try {
                await upsertShoppingItemCloud(user.uid, nextCoupleId, movedItem, false);
                await removePendingOp(opKey);
              } catch {
                // stays queued
              }
            }
            if (scopeChanged && (!target.isShared || oldCoupleId)) {
              await clearPendingOpsWhere(
                (op) => op.entity === 'item' && op.docId === item.id && op.scope === oldScope
              );
            }
          }
        }
      }

      const tombstonedCat: ShoppingCategory = {
        ...target,
        deletedAt: deletedTs,
        clientUpdatedAt: nowIso,
      };
      const nextCats = [
        ...categoriesRef.current.filter((c) => c.id !== categoryId),
        tombstonedCat,
      ];
      categoriesRef.current = nextCats;
      setRawCategories(nextCats);
      await storeRef.current?.saveCategory(tombstonedCat);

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
              false,
              deletedTs,
              tombstonedCat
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
      ensureSharedWriteReady,
      isTestMode,
      removePendingOp,
      showToast,
      user.uid,
    ]
  );

  const deleteCatalogSuggestion = useCallback(
    async (catalogId: string) => {
      const target = catalogRef.current.find(
        (e) => e.id === catalogId && typeof e.deletedAt !== 'number'
      );
      if (!target) return;
      if (!(await ensureSharedWriteReady(target.isShared))) return;

      const deletedTs = Date.now();
      const nowIso = new Date(deletedTs).toISOString();
      const tombstoned: ShoppingCatalogEntry = {
        ...target,
        deletedAt: deletedTs,
        clientUpdatedAt: nowIso,
      };
      const nextCatalog = catalogRef.current.map((e) => (e.id === catalogId ? tombstoned : e));
      catalogRef.current = nextCatalog;
      setCatalog(nextCatalog);
      await storeRef.current?.saveCatalogEntry(tombstoned);

      if (!isTestMode) {
        const activeCoupleId = target.isShared ? target.coupleId || coupleIdRef.current : '';
        const scope = target.isShared ? 'shared' : 'personal';
        const opKey = `catalog:delete:${scope}:${catalogId}`;
        await enqueuePendingOp({
          opKey,
          entity: 'catalog',
          action: 'delete',
          scope,
          docId: catalogId,
          coupleId: activeCoupleId,
          queuedAt: nowIso,
        });
        if (!target.isShared || activeCoupleId) {
          try {
            await deleteShoppingCatalogCloud(
              user.uid,
              activeCoupleId,
              catalogId,
              target.isShared,
              false,
              deletedTs,
              tombstoned
            );
            await removePendingOp(opKey);
          } catch {
            // stays queued
          }
        }
      }
    },
    [enqueuePendingOp, ensureSharedWriteReady, isTestMode, removePendingOp, user.uid]
  );

  const activeItems = useMemo(
    () => items.filter((item) => typeof item.deletedAt !== 'number'),
    [items]
  );
  const activeCatalog = useMemo(
    () => catalog.filter((entry) => typeof entry.deletedAt !== 'number'),
    [catalog]
  );
  const sharedCategoryCount = useMemo(
    () => categories.filter((c) => c.isShared).length,
    [categories]
  );

  return {
    ready,
    coupleResolved,
    syncingNow,
    lastSyncAt,
    syncError,
    sharedCategoryCount,
    categories,
    items: activeItems,
    catalog: activeCatalog,
    coupleId,
    hasCoupleSpace: Boolean(coupleId) || isTestMode,
    partnerName: partnerLink?.partnerName || '',
    refreshNow,
    addItem,
    updateItem,
    toggleItemChecked,
    deleteItem,
    clearCheckedItems,
    createCategory,
    updateCategory,
    deleteCategory,
    deleteCatalogSuggestion,
  };
}
