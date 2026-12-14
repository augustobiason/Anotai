import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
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
} from '../types/shopping';
import {
  buildDeterministicCoupleId,
  cleanDisplayShoppingName,
  normalizeShoppingName,
  sanitizeFirestoreId,
} from '../utils/shoppingHelpers';

const SHOPPING_QUERY_LIMIT = 300;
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

function mapCategoryDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): ShoppingCategory | null {
  const name = cleanDisplayShoppingName(String(data.name || '')).slice(0, 80);
  if (!name) return null;
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'cat'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    isShared: expectShared,
    isDefault: Boolean(data.isDefault),
    sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : 100,
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
  };
}

function mapItemDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): ShoppingItem | null {
  const name = cleanDisplayShoppingName(String(data.name || ''));
  if (!name) return null;
  const categoryId = sanitizeFirestoreId(String(data.categoryId || 'cat_outros'), 'cat');
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'shp'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    normalizedName: normalizeShoppingName(String(data.normalizedName || name)),
    categoryId,
    categoryName: cleanDisplayShoppingName(String(data.categoryName || 'Outros')).slice(0, 80),
    isShared: expectShared,
    checked: Boolean(data.checked),
    checkedByUid: String(data.checkedByUid || ''),
    checkedAt: String(data.checkedAt || ''),
    addedByUid: String(data.addedByUid || data.ownerUid || ''),
    addedByName: cleanDisplayShoppingName(String(data.addedByName || 'Usuário')).slice(0, 120),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
  };
}

function mapCatalogDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): ShoppingCatalogEntry | null {
  const name = cleanDisplayShoppingName(String(data.name || ''));
  if (!name) return null;
  const categoryId = sanitizeFirestoreId(String(data.categoryId || 'cat_outros'), 'cat');
  const rawCount = Number(data.usageCount);
  return {
    id: sanitizeFirestoreId(String(data.id || docId), 'scat'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    name,
    normalizedName: normalizeShoppingName(String(data.normalizedName || name)),
    categoryId,
    categoryName: cleanDisplayShoppingName(String(data.categoryName || 'Outros')).slice(0, 80),
    isShared: expectShared,
    usageCount: Number.isFinite(rawCount) && rawCount >= 1 ? Math.round(rawCount) : 1,
    lastAddedAt: String(data.lastAddedAt || new Date().toISOString()),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
  };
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

function categoryDocPath(uid: string, id: string, isShared: boolean, coupleId: string): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_categories/${id}`
    : `users/${uid}/shopping_categories/${id}`;
}

function itemDocPath(uid: string, id: string, isShared: boolean, coupleId: string): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_items/${id}`
    : `users/${uid}/shopping_items/${id}`;
}

function catalogDocPath(uid: string, id: string, isShared: boolean, coupleId: string): string {
  return isShared
    ? `shared_finances/${coupleId}/shopping_catalog/${id}`
    : `users/${uid}/shopping_catalog/${id}`;
}

/**
 * Resolves (and provisions if partnerLink is set) the couple's shared_finances/{coupleId} document.
 * Both `admin` and `finance_only` members share the exact same coupleId when either links the other.
 */
export async function resolveCoupleSpaceForShopping(
  uid: string,
  partnerLink: PartnerLink | null,
  isTestMode: boolean
): Promise<string | null> {
  if (isTestMode) return 'couple_sandbox_casal';
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return null;

  try {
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

    if (partnerLink?.partnerUid) {
      const partnerUid = sanitizeFirestoreId(partnerLink.partnerUid, 'partner');
      const matched = existingSpaces.find((s) => s.members.includes(partnerUid));
      if (matched) return matched.id;

      const detId = buildDeterministicCoupleId(uid, partnerUid);
      const detRef = doc(db, 'shared_finances', detId);
      const detSnap = await getDoc(detRef);
      if (detSnap.exists()) {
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
        return detId;
      }
      return null;
    }

    // No explicit partnerLink locally yet, check if the partner already created a couple space including this uid
    const sharedWithPartner = existingSpaces.find((s) => s.members.length >= 2);
    return sharedWithPartner ? sharedWithPartner.id : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'shared_finances');
  }
}

export function subscribePersonalShopping(
  uid: string,
  isTestMode: boolean,
  callbacks: {
    onCategories: (categories: ShoppingCategory[]) => void;
    onItems: (items: ShoppingItem[]) => void;
    onCatalog: (entries: ShoppingCatalogEntry[]) => void;
  }
): Unsubscribe {
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return () => {};

  const unsubs: Unsubscribe[] = [];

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
      },
      (err) => handleFirestoreError(err, OperationType.LIST, catPath)
    )
  );

  const itemPath = `users/${uid}/shopping_items`;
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
          const parsed = mapItemDoc(d.id, d.data() as Record<string, unknown>, false);
          if (parsed) list.push(parsed);
        });
        callbacks.onItems(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, itemPath)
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
      },
      (err) => handleFirestoreError(err, OperationType.LIST, catalogPath)
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeSharedShopping(
  uid: string,
  coupleId: string,
  isTestMode: boolean,
  callbacks: {
    onCategories: (categories: ShoppingCategory[]) => void;
    onItems: (items: ShoppingItem[]) => void;
    onCatalog: (entries: ShoppingCatalogEntry[]) => void;
  }
): Unsubscribe {
  if (!coupleId || !VALID_ID_RX.test(coupleId)) return () => {};
  if (!canUseShoppingFirestore(uid, isTestMode, false)) return () => {};

  const unsubs: Unsubscribe[] = [];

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
      },
      (err) => handleFirestoreError(err, OperationType.LIST, catPath)
    )
  );

  const itemPath = `shared_finances/${coupleId}/shopping_items`;
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'shared_finances', coupleId, 'shopping_items'),
        limit(SHOPPING_QUERY_LIMIT)
      ),
      (snap) => {
        const list: ShoppingItem[] = [];
        snap.forEach((d) => {
          const parsed = mapItemDoc(d.id, d.data() as Record<string, unknown>, true);
          if (parsed) list.push(parsed);
        });
        callbacks.onItems(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, itemPath)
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
      },
      (err) => handleFirestoreError(err, OperationType.LIST, catalogPath)
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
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
        sortOrder: Math.max(0, Math.min(1000, Math.round(category.sortOrder))),
        clientCreatedAt: category.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: category.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: cleanDisplayShoppingName(category.name).slice(0, 80),
        sortOrder: Math.max(0, Math.min(1000, Math.round(category.sortOrder))),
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
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const path = categoryDocPath(uid, categoryId, isShared, coupleId);
  const ref = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_categories', categoryId)
    : doc(db, 'users', uid, 'shopping_categories', categoryId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertShoppingItemCloud(
  uid: string,
  coupleId: string,
  item: ShoppingItem,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (item.isShared && !coupleId) return;
  const ref = itemRef(uid, item, coupleId);
  const path = itemDocPath(uid, item.id, item.isShared, coupleId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: item.id,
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
        clientCreatedAt: item.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: item.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: cleanDisplayShoppingName(item.name).slice(0, 160),
        normalizedName: normalizeShoppingName(item.name).slice(0, 160),
        categoryId: item.categoryId,
        categoryName: cleanDisplayShoppingName(item.categoryName).slice(0, 80),
        checked: Boolean(item.checked),
        checkedByUid: item.checked ? String(item.checkedByUid || uid).slice(0, 128) : '',
        checkedAt: item.checked ? String(item.checkedAt || new Date().toISOString()).slice(0, 40) : '',
        clientUpdatedAt: item.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteShoppingItemCloud(
  uid: string,
  coupleId: string,
  itemId: string,
  isShared: boolean,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const path = itemDocPath(uid, itemId, isShared, coupleId);
  const ref = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_items', itemId)
    : doc(db, 'users', uid, 'shopping_items', itemId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteShoppingItemsBatchCloud(
  uid: string,
  coupleId: string,
  items: Array<{ id: string; isShared: boolean }>,
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true) || items.length === 0) return;
  const targets = items.filter((item) => !item.isShared || Boolean(coupleId));
  if (targets.length === 0) return;

  for (let i = 0; i < targets.length; i += 350) {
    const chunk = targets.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = item.isShared
        ? doc(db, 'shared_finances', coupleId, 'shopping_items', item.id)
        : doc(db, 'users', uid, 'shopping_items', item.id);
      batch.delete(ref);
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'shopping_items_batch');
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
  isTestMode: boolean
): Promise<void> {
  if (!canUseShoppingFirestore(uid, isTestMode, true)) return;
  if (isShared && !coupleId) return;
  const path = catalogDocPath(uid, catalogId, isShared, coupleId);
  const ref = isShared
    ? doc(db, 'shared_finances', coupleId, 'shopping_catalog', catalogId)
    : doc(db, 'users', uid, 'shopping_catalog', catalogId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
