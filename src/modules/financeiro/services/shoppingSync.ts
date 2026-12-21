import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_CONFIGURED,
  handleFirestoreError,
  OperationType,
} from '../../../lib/firebase';
import type { PartnerLink } from '../types/finance';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingList,
} from '../types/shopping';
import {
  DEFAULT_PRIVATE_LIST_ID,
  DEFAULT_SHARED_LIST_ID,
  buildDeterministicCoupleId,
  cleanDisplayShoppingName,
  normalizeShoppingName,
  resolveItemListId,
  sanitizeFirestoreId,
} from '../utils/shoppingHelpers';

const SHOPPING_QUERY_LIMIT = 300;
const SHOPPING_LIST_LIMIT = 50;
const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;

function canUseShoppingFirestore(
  uid: string,
  isTestMode: boolean,
  requireVerified = false
): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

const parseDeletedAt = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isFinite(raw) ? raw : null;

function mapListDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): ShoppingList | null {
  const name = cleanDisplayShoppingName(String(data.name || '')).slice(0, 80);
  if (!name) return null;
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'lst'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    isShared: expectShared,
    isDefault: Boolean(data.isDefault),
    sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : 100,
    archived: Boolean(data.archived),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
    deletedAt: parseDeletedAt(data.deletedAt),
  };
}

function mapCategoryDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): ShoppingCategory | null {
  const name = cleanDisplayShoppingName(String(data.name || '')).slice(0, 80);
  if (!name) return null;
  const sortOrder = typeof data.sortOrder === 'number' ? data.sortOrder : 100;
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'cat'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    isShared: expectShared,
    isDefault: Boolean(data.isDefault),
    sortOrder,
    order: typeof data.order === 'number' ? data.order : sortOrder,
    createdBy: String(data.createdBy || data.ownerUid || ''),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
    deletedAt: parseDeletedAt(data.deletedAt),
  };
}

function mapItemDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean,
  fallbackListId?: string
): ShoppingItem | null {
  const name = cleanDisplayShoppingName(String(data.name || ''));
  if (!name) return null;
  const categoryId = sanitizeFirestoreId(String(data.categoryId || 'cat_pessoal'), 'cat');
  const rawListId = String(data.listId || fallbackListId || '').trim();
  const listId = rawListId
    ? sanitizeFirestoreId(rawListId, 'lst')
    : expectShared
      ? DEFAULT_SHARED_LIST_ID
      : DEFAULT_PRIVATE_LIST_ID;
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'shp'),
    listId,
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    normalizedName: normalizeShoppingName(String(data.normalizedName || name)),
    categoryId,
    categoryName: cleanDisplayShoppingName(String(data.categoryName || 'Pessoal')).slice(0, 80),
    isShared: expectShared,
    checked: Boolean(data.checked),
    checkedByUid: String(data.checkedByUid || ''),
    checkedAt: String(data.checkedAt || ''),
    addedByUid: String(data.addedByUid || data.ownerUid || ''),
    addedByName: cleanDisplayShoppingName(String(data.addedByName || 'Usuário')).slice(0, 120),
    createdBy: String(data.createdBy || data.addedByUid || data.ownerUid || ''),
    order: typeof data.order === 'number' ? data.order : undefined,
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
    deletedAt: parseDeletedAt(data.deletedAt),
  };
}

function mapCatalogDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): ShoppingCatalogEntry | null {
  const name = cleanDisplayShoppingName(String(data.name || ''));
  if (!name) return null;
  const categoryId = sanitizeFirestoreId(String(data.categoryId || 'cat_pessoal'), 'cat');
  const rawCount = Number(data.usageCount);
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'scat'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    normalizedName: normalizeShoppingName(String(data.normalizedName || name)),
    categoryId,
    categoryName: cleanDisplayShoppingName(String(data.categoryName || 'Pessoal')).slice(0, 80),
    isShared: expectShared,
    usageCount: Number.isFinite(rawCount) && rawCount >= 1 ? Math.round(rawCount) : 1,
    lastAddedAt: String(data.lastAddedAt || new Date().toISOString()),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
    deletedAt: parseDeletedAt(data.deletedAt),
  };
}

function listRef(uid: string, listId: string, isShared: boolean, coupleId: string) {
  return isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_lists', listId)
    : doc(db, 'users', uid, 'shopping_lists', listId);
}

function categoryRef(uid: string, category: ShoppingCategory, coupleId: string) {
  return category.isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_categories', category.id)
    : doc(db, 'users', uid, 'shopping_categories', category.id);
}

function itemRef(uid: string, item: ShoppingItem, coupleId: string) {
  return item.isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_items', item.id)
    : doc(db, 'users', uid, 'shopping_items', item.id);
}

function catalogRef(uid: string, entry: ShoppingCatalogEntry, coupleId: string) {
  return entry.isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_catalog', entry.id)
    : doc(db, 'users', uid, 'shopping_catalog', entry.id);
}

function listDocPath(uid: string, id: string, isShared: boolean, coupleId: string): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_lists/${id}`
    : `users/${uid}/shopping_lists/${id}`;
}

function categoryDocPath(uid: string, id: string, isShared: boolean, coupleId: string): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_categories/${id}`
    : `users/${uid}/shopping_categories/${id}`;
}

function itemDocPath(
  uid: string,
  _listId: string,
  id: string,
  isShared: boolean,
  coupleId: string
): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_items/${id}`
    : `users/${uid}/shopping_items/${id}`;
}

function catalogDocPath(uid: string, id: string, isShared: boolean, coupleId: string): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_catalog/${id}`
    : `users/${uid}/shopping_catalog/${id}`;
}

export async function resolveUserDocCoupleId(
  uid: string,
  isTestMode = false,
  preferServer = false
): Promise<string> {
  if (isTestMode) return 'couple_sandbox_casal';
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return '';
  try {
    const userRef = doc(db, 'users', uid);
    const snap = preferServer
      ? await getDocFromServer(userRef).catch(() => getDoc(userRef))
      : await getDoc(userRef);
    if (!snap.exists()) return '';
    const raw = snap.data()?.coupleId;
    if (typeof raw === 'string' && VALID_ID_RX.test(raw.trim())) {
      return raw.trim();
    }
    return '';
  } catch {
    return '';
  }
}

export async function persistUserDocCoupleId(
  uid: string,
  coupleId: string,
  isTestMode = false
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  try {
    await updateDoc(doc(db, 'users', uid), {
      coupleId: coupleId ? sanitizeFirestoreId(coupleId, 'couple') : '',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking: coupleId persistence on users/{uid} may wait for profile creation or online recovery
  }
}

export async function persistPartnerUserDocCoupleIdIfAdmin(
  partnerUid: string,
  coupleId: string,
  isTestMode = false
): Promise<void> {
  if (isTestMode || !FIREBASE_CONFIGURED || !auth.currentUser?.emailVerified) return;
  if (!partnerUid || !VALID_ID_RX.test(partnerUid)) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await updateDoc(doc(db, 'users', partnerUid), {
      coupleId: coupleId ? sanitizeFirestoreId(coupleId, 'couple') : '',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking: succeeds when caller is admin; silently skipped otherwise
  }
}

/**
 * Resolves (and provisions if partnerLink is set) the couple's shared_finances/{coupleId} document.
 * Both `admin` and `finance_only` members share the exact same coupleId when either links the other.
 */
export async function resolveCoupleSpaceForShopping(
  uid: string,
  partnerLink: PartnerLink | null,
  isTestMode: boolean,
  userDocCoupleId?: string
): Promise<string | null> {
  if (isTestMode) return 'couple_sandbox_casal';
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return null;

  try {
    const docCoupleId =
      typeof userDocCoupleId === 'string'
        ? userDocCoupleId.trim()
        : await resolveUserDocCoupleId(uid, false, false);

    const spacesQuery = query(
      collection(db, 'shared_finances'),
      where('members', 'array-contains', uid),
      limit(10)
    );
    const snap = await getDocs(spacesQuery);
    const existingSpaces = snap.docs.map((d) => ({
      id: d.id,
      members: Array.isArray(d.data()?.members) ? (d.data().members as string[]) : [],
      ownerUid: String(d.data()?.ownerUid || ''),
    }));

    const syncUserDocIfNeeded = (resolvedId: string | null) => {
      if (resolvedId && resolvedId !== docCoupleId) {
        void persistUserDocCoupleId(uid, resolvedId, false);
      }
    };

    if (partnerLink?.partnerUid) {
      const partnerUid = sanitizeFirestoreId(partnerLink.partnerUid, 'partner');
      const matched = existingSpaces.find((s) => s.members.includes(partnerUid));
      if (matched) {
        syncUserDocIfNeeded(matched.id);
        return matched.id;
      }

      if (docCoupleId && VALID_ID_RX.test(docCoupleId)) {
        const fromUserDoc = existingSpaces.find((s) => s.id === docCoupleId);
        if (fromUserDoc) {
          if (
            !fromUserDoc.members.includes(partnerUid) &&
            fromUserDoc.ownerUid === uid &&
            auth.currentUser?.emailVerified
          ) {
            await updateDoc(doc(db, 'shared_finances', docCoupleId), {
              members: Array.from(new Set([...fromUserDoc.members, partnerUid])).slice(0, 10),
              clientUpdatedAt: new Date().toISOString(),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
          return docCoupleId;
        }
      }

      const detId = buildDeterministicCoupleId(uid, partnerUid);
      const detRef = doc(db, 'shared_finances', detId);
      const detSnap = await getDoc(detRef).catch(() => null);
      if (detSnap && detSnap.exists()) {
        const data = detSnap.data();
        const members = Array.isArray(data?.members) ? (data.members as string[]) : [];
        if (
          !members.includes(partnerUid) &&
          data?.ownerUid === uid &&
          auth.currentUser?.emailVerified
        ) {
          await updateDoc(detRef, {
            members: Array.from(new Set([...members, partnerUid])).slice(0, 10),
            clientUpdatedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
        }
        syncUserDocIfNeeded(detId);
        return detId;
      }

      if (auth.currentUser?.emailVerified) {
        const nowIso = new Date().toISOString();
        await setDoc(detRef, {
          id: detId,
          name: 'Casal',
          ownerUid: uid,
          members: Array.from(new Set([uid, partnerUid])).slice(0, 10),
          clientCreatedAt: nowIso,
          clientUpdatedAt: nowIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        syncUserDocIfNeeded(detId);
        return detId;
      }
      return null;
    }

    if (docCoupleId && VALID_ID_RX.test(docCoupleId)) {
      const matchedDocSpace = existingSpaces.find((s) => s.id === docCoupleId);
      if (matchedDocSpace) return matchedDocSpace.id;
      const directSnap = await getDoc(doc(db, 'shared_finances', docCoupleId)).catch(() => null);
      if (directSnap && directSnap.exists()) {
        return docCoupleId;
      }
    }

    const sharedWithPartner = existingSpaces.find((s) => s.members.length >= 2);
    const resolved = sharedWithPartner ? sharedWithPartner.id : existingSpaces[0]?.id || null;
    syncUserDocIfNeeded(resolved);
    return resolved;
  } catch (err) {
    console.warn('Falha ao resolver espaço compartilhado do casal:', err);
    return null;
  }
}

export function subscribeCoupleSpaceForShopping(
  uid: string,
  partnerLink: PartnerLink | null,
  isTestMode: boolean,
  onCoupleId: (coupleId: string | null) => void
): Unsubscribe {
  if (isTestMode) {
    onCoupleId('couple_sandbox_casal');
    return () => {};
  }
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return () => {};

  const spacesQuery = query(
    collection(db, 'shared_finances'),
    where('members', 'array-contains', uid),
    limit(10)
  );

  let ensuredDet = false;
  return onSnapshot(
    spacesQuery,
    (snap) => {
      const spaces = snap.docs.map((d) => ({
        id: d.id,
        members: Array.isArray(d.data()?.members) ? (d.data().members as string[]) : [],
      }));

      if (partnerLink?.partnerUid) {
        const partnerUid = sanitizeFirestoreId(partnerLink.partnerUid, 'partner');
        const matched = spaces.find((s) => s.members.includes(partnerUid));
        if (matched) {
          onCoupleId(matched.id);
          return;
        }
        if (!ensuredDet) {
          ensuredDet = true;
          void resolveCoupleSpaceForShopping(uid, partnerLink, false).then((id) => {
            if (id) onCoupleId(id);
          });
        }
      }

      const sharedWithPartner = spaces.find((s) => s.members.length >= 2);
      onCoupleId(sharedWithPartner ? sharedWithPartner.id : spaces[0]?.id || null);
    },
    (err) => {
      console.warn('Listener de espaço compartilhado (shared_finances) falhou:', err);
    }
  );
}

export interface ShoppingSyncCallbacks {
  onLists: (lists: ShoppingList[]) => void;
  onCategories: (categories: ShoppingCategory[]) => void;
  onItems: (items: ShoppingItem[]) => void;
  onCatalog: (entries: ShoppingCatalogEntry[]) => void;
  onSyncEvent?: (info: {
    source: 'categories' | 'items' | 'catalog';
    ok: boolean;
    count?: number;
    error?: string;
  }) => void;
}

export function subscribePersonalShopping(
  uid: string,
  isTestMode: boolean,
  callbacks: ShoppingSyncCallbacks
): Unsubscribe {
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return () => {};

  const unsubs: Unsubscribe[] = [];
  const itemUnsubsByList = new Map<string, Unsubscribe>();
  const itemsByList = new Map<string, ShoppingItem[]>();
  let flatItems: ShoppingItem[] = [];
  let disposed = false;

  const emitMergedItems = () => {
    if (disposed) return;
    const byId = new Map<string, ShoppingItem>();
    for (const listItems of itemsByList.values()) {
      for (const item of listItems) {
        byId.set(item.id, item);
      }
    }
    // Canonical flat collection takes precedence over any legacy nested item doc
    for (const item of flatItems) {
      byId.set(item.id, item);
    }
    const merged = Array.from(byId.values());
    callbacks.onItems(merged);
    callbacks.onSyncEvent?.({ source: 'items', ok: true, count: merged.length });
  };

  const syncListItemListeners = (activeListIds: string[]) => {
    const desired = new Set([DEFAULT_PRIVATE_LIST_ID, ...activeListIds]);
    for (const [listId, unsub] of itemUnsubsByList.entries()) {
      if (!desired.has(listId)) {
        unsub();
        itemUnsubsByList.delete(listId);
        itemsByList.delete(listId);
      }
    }
    for (const listId of desired) {
      if (itemUnsubsByList.has(listId)) continue;
      const itemsPath = `users/${uid}/shopping_lists/${listId}/items`;
      const unsub = onSnapshot(
        query(
          collection(db, 'users', uid, 'shopping_lists', listId, 'items'),
          where('ownerUid', '==', uid),
          limit(SHOPPING_QUERY_LIMIT)
        ),
        (snap) => {
          const parsedList: ShoppingItem[] = [];
          snap.forEach((d) => {
            const parsed = mapItemDoc(d.id, d.data() as Record<string, unknown>, false, listId);
            if (parsed) parsedList.push(parsed);
          });
          itemsByList.set(listId, parsedList);
          emitMergedItems();
        },
        (err) => {
          console.warn(`Listener ${itemsPath} falhou:`, err);
        }
      );
      itemUnsubsByList.set(listId, unsub);
    }
  };

  syncListItemListeners([]);

  // Canonical top-level personal items collection
  const flatItemsPath = `users/${uid}/shopping_items`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'shopping_items'),
        where('ownerUid', '==', uid),
        limit(SHOPPING_QUERY_LIMIT)
      ),
      (snap) => {
        const list: ShoppingItem[] = [];
        snap.forEach((d) => {
          const parsed = mapItemDoc(
            d.id,
            d.data() as Record<string, unknown>,
            false,
            DEFAULT_PRIVATE_LIST_ID
          );
          if (parsed) list.push(parsed);
        });
        flatItems = list;
        emitMergedItems();
      },
      (err) => {
        console.warn(`Listener ${flatItemsPath} falhou:`, err);
        callbacks.onSyncEvent?.({
          source: 'items',
          ok: false,
          error: err instanceof Error ? err.message : 'Erro ao sincronizar itens pessoais',
        });
      }
    )
  );

  const listsPath = `users/${uid}/shopping_lists`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'shopping_lists'), where('ownerUid', '==', uid), limit(SHOPPING_LIST_LIMIT)),
      (snap) => {
        const list: ShoppingList[] = [];
        snap.forEach((d) => {
          const parsed = mapListDoc(d.id, d.data() as Record<string, unknown>, false);
          if (parsed && !parsed.archived) list.push(parsed);
        });
        callbacks.onLists(list);
        syncListItemListeners(list.map((l) => l.id));
      },
      (err) => {
        console.warn(`Listener ${listsPath} falhou:`, err);
      }
    )
  );

  const catPath = `users/${uid}/shopping_categories`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'shopping_categories'), where('ownerUid', '==', uid), limit(100)),
      (snap) => {
        const list: ShoppingCategory[] = [];
        snap.forEach((d) => {
          const parsed = mapCategoryDoc(d.id, d.data() as Record<string, unknown>, false);
          if (parsed) list.push(parsed);
        });
        callbacks.onCategories(list);
        callbacks.onSyncEvent?.({ source: 'categories', ok: true, count: list.length });
      },
      (err) => {
        console.warn(`Listener ${catPath} falhou:`, err);
        callbacks.onSyncEvent?.({
          source: 'categories',
          ok: false,
          error: err instanceof Error ? err.message : 'Erro ao sincronizar categorias pessoais',
        });
      }
    )
  );

  const catalogPath = `users/${uid}/shopping_catalog`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'shopping_catalog'),
        where('ownerUid', '==', uid),
        limit(SHOPPING_QUERY_LIMIT)
      ),
      (snap) => {
        const list: ShoppingCatalogEntry[] = [];
        snap.forEach((d) => {
          const parsed = mapCatalogDoc(d.id, d.data() as Record<string, unknown>, false);
          if (parsed) list.push(parsed);
        });
        callbacks.onCatalog(list);
        callbacks.onSyncEvent?.({ source: 'catalog', ok: true, count: list.length });
      },
      (err) => {
        console.warn(`Listener ${catalogPath} falhou:`, err);
      }
    )
  );

  return () => {
    disposed = true;
    unsubs.forEach((u) => u());
    itemUnsubsByList.forEach((u) => u());
    itemUnsubsByList.clear();
  };
}

export function subscribeSharedShopping(
  uid: string,
  coupleId: string,
  isTestMode: boolean,
  callbacks: ShoppingSyncCallbacks
): Unsubscribe {
  if (!coupleId || !VALID_ID_RX.test(coupleId)) return () => {};
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return () => {};

  const unsubs: Unsubscribe[] = [];
  const itemUnsubsByList = new Map<string, Unsubscribe>();
  const itemsByList = new Map<string, ShoppingItem[]>();
  let flatItems: ShoppingItem[] = [];
  let disposed = false;

  const emitMergedItems = () => {
    if (disposed) return;
    const byId = new Map<string, ShoppingItem>();
    for (const listItems of itemsByList.values()) {
      for (const item of listItems) {
        byId.set(item.id, item);
      }
    }
    // Canonical flat collection takes precedence over legacy nested item docs
    for (const item of flatItems) {
      byId.set(item.id, item);
    }
    const merged = Array.from(byId.values());
    callbacks.onItems(merged);
    callbacks.onSyncEvent?.({ source: 'items', ok: true, count: merged.length });
  };

  const syncListItemListeners = (activeListIds: string[]) => {
    const desired = new Set([DEFAULT_SHARED_LIST_ID, ...activeListIds]);
    for (const [listId, unsub] of itemUnsubsByList.entries()) {
      if (!desired.has(listId)) {
        unsub();
        itemUnsubsByList.delete(listId);
        itemsByList.delete(listId);
      }
    }
    for (const listId of desired) {
      if (itemUnsubsByList.has(listId)) continue;
      const itemsPath = `shared_finances/${coupleId}/shopping_lists/${listId}/items`;
      const unsub = onSnapshot(
        query(
          collection(db, 'shared_finances', coupleId, 'shopping_lists', listId, 'items'),
          limit(SHOPPING_QUERY_LIMIT)
        ),
        (snap) => {
          const parsedList: ShoppingItem[] = [];
          snap.forEach((d) => {
            const parsed = mapItemDoc(d.id, d.data() as Record<string, unknown>, true, listId);
            if (parsed) parsedList.push(parsed);
          });
          itemsByList.set(listId, parsedList);
          emitMergedItems();
        },
        (err) => {
          console.warn(`Listener ${itemsPath} falhou:`, err);
        }
      );
      itemUnsubsByList.set(listId, unsub);
    }
  };

  syncListItemListeners([]);

  // Canonical shared items collection: shared_finances/{coupleId}/shopping_items
  const flatItemsPath = `shared_finances/${coupleId}/shopping_items`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'shared_finances', coupleId, 'shopping_items'),
        limit(SHOPPING_QUERY_LIMIT)
      ),
      (snap) => {
        const list: ShoppingItem[] = [];
        snap.forEach((d) => {
          const parsed = mapItemDoc(
            d.id,
            d.data() as Record<string, unknown>,
            true,
            DEFAULT_SHARED_LIST_ID
          );
          if (parsed) list.push(parsed);
        });
        flatItems = list;
        emitMergedItems();
      },
      (err) => {
        console.warn(`Listener ${flatItemsPath} falhou:`, err);
        callbacks.onSyncEvent?.({
          source: 'items',
          ok: false,
          error: err instanceof Error ? err.message : 'Sem permissão para ler itens compartilhados',
        });
      }
    )
  );

  const listsPath = `shared_finances/${coupleId}/shopping_lists`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'shared_finances', coupleId, 'shopping_lists'), limit(SHOPPING_LIST_LIMIT)),
      (snap) => {
        const list: ShoppingList[] = [];
        snap.forEach((d) => {
          const parsed = mapListDoc(d.id, d.data() as Record<string, unknown>, true);
          if (parsed && !parsed.archived) list.push(parsed);
        });
        callbacks.onLists(list);
        syncListItemListeners(list.map((l) => l.id));
      },
      (err) => {
        console.warn(`Listener ${listsPath} falhou:`, err);
      }
    )
  );

  const catPath = `shared_finances/${coupleId}/shopping_categories`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'shared_finances', coupleId, 'shopping_categories'), limit(100)),
      (snap) => {
        const list: ShoppingCategory[] = [];
        snap.forEach((d) => {
          const parsed = mapCategoryDoc(d.id, d.data() as Record<string, unknown>, true);
          if (parsed) list.push(parsed);
        });
        callbacks.onCategories(list);
        callbacks.onSyncEvent?.({ source: 'categories', ok: true, count: list.length });
      },
      (err) => {
        console.warn(`Listener ${catPath} falhou:`, err);
        callbacks.onSyncEvent?.({
          source: 'categories',
          ok: false,
          error: err instanceof Error ? err.message : 'Sem permissão para ler categorias compartilhadas',
        });
      }
    )
  );

  const catalogPath = `shared_finances/${coupleId}/shopping_catalog`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'shared_finances', coupleId, 'shopping_catalog'),
        limit(SHOPPING_QUERY_LIMIT)
      ),
      (snap) => {
        const list: ShoppingCatalogEntry[] = [];
        snap.forEach((d) => {
          const parsed = mapCatalogDoc(d.id, d.data() as Record<string, unknown>, true);
          if (parsed) list.push(parsed);
        });
        callbacks.onCatalog(list);
        callbacks.onSyncEvent?.({ source: 'catalog', ok: true, count: list.length });
      },
      (err) => {
        console.warn(`Listener ${catalogPath} falhou:`, err);
      }
    )
  );

  return () => {
    disposed = true;
    unsubs.forEach((u) => u());
    itemUnsubsByList.forEach((u) => u());
    itemUnsubsByList.clear();
  };
}

export async function fetchShoppingServerSnapshot(params: {
  uid: string;
  coupleId: string;
  isTestMode: boolean;
}): Promise<{
  personalCategories: ShoppingCategory[];
  personalItems: ShoppingItem[];
  personalCatalog: ShoppingCatalogEntry[];
  sharedCategories: ShoppingCategory[];
  sharedItems: ShoppingItem[];
  sharedCatalog: ShoppingCatalogEntry[];
} | null> {
  const { uid, coupleId, isTestMode } = params;
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return null;

  const readQuery = async <T>(
    q: ReturnType<typeof query>,
    mapper: (id: string, data: Record<string, unknown>) => T | null
  ): Promise<T[]> => {
    const snap = await getDocsFromServer(q).catch(() => getDocs(q));
    const rows: T[] = [];
    snap.forEach((d) => {
      const mapped = mapper(d.id, d.data() as Record<string, unknown>);
      if (mapped) rows.push(mapped);
    });
    return rows;
  };

  const [personalCategories, personalItems, personalCatalog] = await Promise.all([
    readQuery(
      query(collection(db, 'users', uid, 'shopping_categories'), where('ownerUid', '==', uid), limit(100)),
      (id, d) => mapCategoryDoc(id, d, false)
    ),
    readQuery(
      query(collection(db, 'users', uid, 'shopping_items'), where('ownerUid', '==', uid), limit(SHOPPING_QUERY_LIMIT)),
      (id, d) => mapItemDoc(id, d, false, DEFAULT_PRIVATE_LIST_ID)
    ),
    readQuery(
      query(collection(db, 'users', uid, 'shopping_catalog'), where('ownerUid', '==', uid), limit(SHOPPING_QUERY_LIMIT)),
      (id, d) => mapCatalogDoc(id, d, false)
    ),
  ]);

  let sharedCategories: ShoppingCategory[] = [];
  let sharedItems: ShoppingItem[] = [];
  let sharedCatalog: ShoppingCatalogEntry[] = [];

  if (coupleId && VALID_ID_RX.test(coupleId)) {
    [sharedCategories, sharedItems, sharedCatalog] = await Promise.all([
      readQuery(
        query(collection(db, 'shared_finances', coupleId, 'shopping_categories'), limit(100)),
        (id, d) => mapCategoryDoc(id, d, true)
      ),
      readQuery(
        query(collection(db, 'shared_finances', coupleId, 'shopping_items'), limit(SHOPPING_QUERY_LIMIT)),
        (id, d) => mapItemDoc(id, d, true, DEFAULT_SHARED_LIST_ID)
      ),
      readQuery(
        query(collection(db, 'shared_finances', coupleId, 'shopping_catalog'), limit(SHOPPING_QUERY_LIMIT)),
        (id, d) => mapCatalogDoc(id, d, true)
      ),
    ]);
  }

  return {
    personalCategories,
    personalItems,
    personalCatalog,
    sharedCategories,
    sharedItems,
    sharedCatalog,
  };
}

export async function upsertShoppingListCloud(
  uid: string,
  coupleId: string,
  list: ShoppingList,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (list.isShared && !coupleId) return;
  const ref = listRef(uid, list.id, list.isShared, coupleId);
  const path = listDocPath(uid, list.id, list.isShared, coupleId);
  const deletedAt = typeof list.deletedAt === 'number' ? list.deletedAt : null;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: list.id,
        ownerUid: uid,
        coupleId: list.isShared ? coupleId : '',
        name: cleanDisplayShoppingName(list.name).slice(0, 80),
        isShared: list.isShared,
        isDefault: Boolean(list.isDefault),
        sortOrder: Math.max(0, Math.min(1000, Math.round(list.sortOrder))),
        archived: Boolean(list.archived),
        deletedAt,
        clientCreatedAt: list.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: list.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: cleanDisplayShoppingName(list.name).slice(0, 80),
        sortOrder: Math.max(0, Math.min(1000, Math.round(list.sortOrder))),
        archived: Boolean(list.archived),
        deletedAt,
        clientUpdatedAt: list.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingListCloud(
  uid: string,
  coupleId: string,
  listId: string,
  isShared: boolean,
  isTestMode: boolean,
  deletedAt = Date.now()
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const path = listDocPath(uid, listId, isShared, coupleId);
  const itemsCol = isShared
    ? collection(db, 'shared_finances', coupleId, 'shopping_lists', listId, 'items')
    : collection(db, 'users', uid, 'shopping_lists', listId, 'items');
  const ref = listRef(uid, listId, isShared, coupleId);
  const deletedIso = new Date(deletedAt).toISOString();
  try {
    const snap = await getDocs(query(itemsCol, limit(SHOPPING_QUERY_LIMIT)));
    for (let i = 0; i < snap.docs.length; i += 350) {
      const batch = writeBatch(db);
      for (const d of snap.docs.slice(i, i + 350)) {
        batch.update(d.ref, {
          deletedAt,
          clientUpdatedAt: deletedIso,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    const listSnap = await getDoc(ref);
    if (listSnap.exists()) {
      await updateDoc(ref, {
        deletedAt,
        clientUpdatedAt: deletedIso,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertShoppingCategoryCloud(
  uid: string,
  coupleId: string,
  category: ShoppingCategory,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (category.isShared && !coupleId) return;
  const ref = categoryRef(uid, category, coupleId);
  const path = categoryDocPath(uid, category.id, category.isShared, coupleId);
  const deletedAt = typeof category.deletedAt === 'number' ? category.deletedAt : null;
  const safeSortOrder = Math.max(0, Math.min(1000, Math.round(category.sortOrder)));
  const safeOrder =
    typeof category.order === 'number' && Number.isFinite(category.order)
      ? Math.max(0, Math.min(1000000, category.order))
      : safeSortOrder;
  const safeCreatedBy = String(category.createdBy || category.ownerUid || uid).slice(0, 128);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: category.id,
        ownerUid: uid,
        coupleId: category.isShared ? coupleId : '',
        name: cleanDisplayShoppingName(category.name).slice(0, 80),
        isShared: category.isShared,
        isDefault: Boolean(category.isDefault),
        sortOrder: safeSortOrder,
        order: safeOrder,
        createdBy: safeCreatedBy,
        deletedAt,
        clientCreatedAt: category.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: category.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: cleanDisplayShoppingName(category.name).slice(0, 80),
        sortOrder: safeSortOrder,
        order: safeOrder,
        deletedAt,
        clientUpdatedAt: category.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingCategoryCloud(
  uid: string,
  coupleId: string,
  categoryId: string,
  isShared: boolean,
  isTestMode: boolean,
  deletedAt = Date.now(),
  fallbackCategory?: ShoppingCategory
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const path = categoryDocPath(uid, categoryId, isShared, coupleId);
  const ref = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_categories', categoryId)
    : doc(db, 'users', uid, 'shopping_categories', categoryId);
  const deletedIso = new Date(deletedAt).toISOString();
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        deletedAt,
        clientUpdatedAt: deletedIso,
        updatedAt: serverTimestamp(),
      });
    } else if (fallbackCategory) {
      await upsertShoppingCategoryCloud(
        uid,
        coupleId,
        {
          ...fallbackCategory,
          coupleId: isShared ? coupleId : '',
          deletedAt,
          clientUpdatedAt: deletedIso,
        },
        isTestMode
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

function buildShoppingItemCreatePayload(
  uid: string,
  coupleId: string,
  item: ShoppingItem
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: item.id,
    listId: resolveItemListId(item),
    ownerUid: uid,
    coupleId: item.isShared ? coupleId : '',
    name: cleanDisplayShoppingName(item.name).slice(0, 160),
    normalizedName: normalizeShoppingName(item.name).slice(0, 160),
    categoryId: item.categoryId,
    categoryName: cleanDisplayShoppingName(item.categoryName).slice(0, 80),
    isShared: item.isShared,
    checked: Boolean(item.checked),
    checkedByUid: item.checked ? String(item.checkedByUid || uid).slice(0, 128) : '',
    checkedAt: item.checked ? String(item.checkedAt || new Date().toISOString()).slice(0, 40) : '',
    addedByUid: uid,
    addedByName: cleanDisplayShoppingName(item.addedByName || 'Usuário').slice(0, 120),
    createdBy: String(item.createdBy || item.addedByUid || uid).slice(0, 128),
    deletedAt: typeof item.deletedAt === 'number' ? item.deletedAt : null,
    clientCreatedAt: item.clientCreatedAt.slice(0, 40),
    clientUpdatedAt: item.clientUpdatedAt.slice(0, 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof item.order === 'number' && Number.isFinite(item.order)) {
    payload.order = Math.max(0, Math.min(1000000, item.order));
  }
  return payload;
}

export async function upsertShoppingItemCloud(
  uid: string,
  coupleId: string,
  item: ShoppingItem,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (item.isShared && !coupleId) return;
  const listId = resolveItemListId(item);
  const ref = itemRef(uid, item, coupleId);
  const path = itemDocPath(uid, listId, item.id, item.isShared, coupleId);
  const deletedAt = typeof item.deletedAt === 'number' ? item.deletedAt : null;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildShoppingItemCreatePayload(uid, coupleId, item));
    } else {
      const patch: Record<string, unknown> = {
        listId,
        name: cleanDisplayShoppingName(item.name).slice(0, 160),
        normalizedName: normalizeShoppingName(item.name).slice(0, 160),
        categoryId: item.categoryId,
        categoryName: cleanDisplayShoppingName(item.categoryName).slice(0, 80),
        checked: Boolean(item.checked),
        checkedByUid: item.checked ? String(item.checkedByUid || uid).slice(0, 128) : '',
        checkedAt: item.checked ? String(item.checkedAt || new Date().toISOString()).slice(0, 40) : '',
        deletedAt,
        clientUpdatedAt: item.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      };
      if (typeof item.order === 'number' && Number.isFinite(item.order)) {
        patch.order = Math.max(0, Math.min(1000000, item.order));
      }
      await updateDoc(ref, patch);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingItemCloud(
  uid: string,
  coupleId: string,
  itemId: string,
  listId: string,
  isShared: boolean,
  isTestMode: boolean,
  deletedAt = Date.now(),
  fallbackItem?: ShoppingItem
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const resolvedListId = listId || (isShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID);
  const path = itemDocPath(uid, resolvedListId, itemId, isShared, coupleId);
  const flatRef = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_items', itemId)
    : doc(db, 'users', uid, 'shopping_items', itemId);
  const nestedRef = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_lists', resolvedListId, 'items', itemId)
    : doc(db, 'users', uid, 'shopping_lists', resolvedListId, 'items', itemId);
  const deletedIso = new Date(deletedAt).toISOString();
  try {
    const flatSnap = await getDoc(flatRef);
    if (flatSnap.exists()) {
      await updateDoc(flatRef, {
        deletedAt,
        clientUpdatedAt: deletedIso,
        updatedAt: serverTimestamp(),
      });
    } else if (fallbackItem) {
      await setDoc(
        flatRef,
        buildShoppingItemCreatePayload(uid, coupleId, {
          ...fallbackItem,
          isShared,
          coupleId: isShared ? coupleId : '',
          deletedAt,
          clientUpdatedAt: deletedIso,
        })
      );
    }
    const nestedSnap = await getDoc(nestedRef).catch(() => null);
    if (nestedSnap && nestedSnap.exists()) {
      await updateDoc(nestedRef, {
        deletedAt,
        clientUpdatedAt: deletedIso,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingItemsBatchCloud(
  uid: string,
  coupleId: string,
  items: Array<{
    id: string;
    listId: string;
    isShared: boolean;
    deletedAt?: number;
    item?: ShoppingItem;
  }>,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true) || items.length === 0) return;
  const targets = items.filter((item) => !item.isShared || Boolean(coupleId));
  if (targets.length === 0) return;

  for (let i = 0; i < targets.length; i += 120) {
    const chunk = targets.slice(i, i + 120);
    const snapPairs = await Promise.all(
      chunk.map(async (entry) => {
        const resolvedListId =
          entry.listId || (entry.isShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID);
        const flatRef = entry.isShared
          ? doc(db, 'shared_finances', coupleId, 'shopping_items', entry.id)
          : doc(db, 'users', uid, 'shopping_items', entry.id);
        const nestedRef = entry.isShared
          ? doc(db, 'shared_finances', coupleId, 'shopping_lists', resolvedListId, 'items', entry.id)
          : doc(db, 'users', uid, 'shopping_lists', resolvedListId, 'items', entry.id);
        const [flatSnap, nestedSnap] = await Promise.all([
          getDoc(flatRef).catch(() => null),
          getDoc(nestedRef).catch(() => null),
        ]);
        return { entry, flatRef, nestedRef, flatSnap, nestedSnap };
      })
    );

    const batch = writeBatch(db);
    let hasOps = false;
    for (const { entry, flatRef, nestedRef, flatSnap, nestedSnap } of snapPairs) {
      const ts = typeof entry.deletedAt === 'number' ? entry.deletedAt : Date.now();
      const iso = new Date(ts).toISOString();
      if (flatSnap && flatSnap.exists()) {
        batch.update(flatRef, {
          deletedAt: ts,
          clientUpdatedAt: iso,
          updatedAt: serverTimestamp(),
        });
        hasOps = true;
      } else if (entry.item) {
        batch.set(
          flatRef,
          buildShoppingItemCreatePayload(uid, coupleId, {
            ...entry.item,
            coupleId: entry.isShared ? coupleId : '',
            deletedAt: ts,
            clientUpdatedAt: iso,
          })
        );
        hasOps = true;
      }
      if (nestedSnap && nestedSnap.exists()) {
        batch.update(nestedRef, {
          deletedAt: ts,
          clientUpdatedAt: iso,
          updatedAt: serverTimestamp(),
        });
        hasOps = true;
      }
    }
    if (!hasOps) continue;
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'shopping_items_batch');
    }
  }
}

export async function upsertShoppingCatalogCloud(
  uid: string,
  coupleId: string,
  entry: ShoppingCatalogEntry,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (entry.isShared && !coupleId) return;
  const ref = catalogRef(uid, entry, coupleId);
  const path = catalogDocPath(uid, entry.id, entry.isShared, coupleId);
  const deletedAt = typeof entry.deletedAt === 'number' ? entry.deletedAt : null;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: entry.id,
        ownerUid: uid,
        coupleId: entry.isShared ? coupleId : '',
        name: cleanDisplayShoppingName(entry.name).slice(0, 160),
        normalizedName: normalizeShoppingName(entry.name).slice(0, 160),
        categoryId: entry.categoryId,
        categoryName: cleanDisplayShoppingName(entry.categoryName).slice(0, 80),
        isShared: entry.isShared,
        usageCount: Math.max(1, Math.min(1000000, Math.round(entry.usageCount))),
        lastAddedAt: entry.lastAddedAt.slice(0, 40),
        deletedAt,
        clientCreatedAt: entry.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: entry.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingCount = Number(snap.data()?.usageCount) || 0;
      const nextCount = Math.max(existingCount, Math.round(entry.usageCount));
      await updateDoc(ref, {
        name: cleanDisplayShoppingName(entry.name).slice(0, 160),
        normalizedName: normalizeShoppingName(entry.name).slice(0, 160),
        categoryId: entry.categoryId,
        categoryName: cleanDisplayShoppingName(entry.categoryName).slice(0, 80),
        usageCount: Math.max(1, Math.min(1000000, nextCount)),
        lastAddedAt: entry.lastAddedAt.slice(0, 40),
        deletedAt,
        clientUpdatedAt: entry.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingCatalogCloud(
  uid: string,
  coupleId: string,
  catalogId: string,
  isShared: boolean,
  isTestMode: boolean,
  deletedAt = Date.now(),
  fallbackEntry?: ShoppingCatalogEntry
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const path = catalogDocPath(uid, catalogId, isShared, coupleId);
  const ref = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_catalog', catalogId)
    : doc(db, 'users', uid, 'shopping_catalog', catalogId);
  const deletedIso = new Date(deletedAt).toISOString();
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        deletedAt,
        clientUpdatedAt: deletedIso,
        updatedAt: serverTimestamp(),
      });
    } else if (fallbackEntry) {
      await upsertShoppingCatalogCloud(
        uid,
        coupleId,
        {
          ...fallbackEntry,
          coupleId: isShared ? coupleId : '',
          deletedAt,
          clientUpdatedAt: deletedIso,
        },
        isTestMode
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
