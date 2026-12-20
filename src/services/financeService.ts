import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import { db, FIREBASE_CONFIGURED, handleFirestoreError, OperationType } from '../lib/firebase';
import { localRepo } from '../db/indexedDb';
import type {
  FinanceEntry,
  FinanceEntryType,
  ModuleId,
  SharedFinanceSpace,
  SharedSplitMode,
  SharedTransaction,
  UserModulePermissions,
  UserProfileDoc,
  UserRole,
} from '../types/anotai';
import { createId } from '../utils/format';
import { toFirestoreSafeId } from '../utils/cloudSync';
import {
  isBootstrapAdminEmail,
  isSandboxSessionActive,
  isValidPermissionsObject,
  permissionsToLegacyRoleAndModules,
  resolvePermissionsForProfile,
  SANDBOX_TEST_UID,
  sanitizeModulesForRole,
} from '../utils/rbac';
import { loadSandboxSeedData } from '../data/seed';

const FINANCE_QUERY_LIMIT = 300;
const SPACES_QUERY_LIMIT = 20;
const USERS_ADMIN_QUERY_LIMIT = 100;

let sandboxSpacesStore: SharedFinanceSpace[] | null = null;
let sandboxTransactionsStore: SharedTransaction[] | null = null;

function isSandboxFinance(uid?: string): boolean {
  return isSandboxSessionActive() || uid === SANDBOX_TEST_UID;
}

function ensureSandboxSharedStore(): {
  spaces: SharedFinanceSpace[];
  transactions: SharedTransaction[];
} {
  if (sandboxSpacesStore === null || sandboxTransactionsStore === null) {
    const seed = loadSandboxSeedData();
    sandboxSpacesStore = seed.sharedSpaces;
    sandboxTransactionsStore = seed.sharedTransactions;
  }
  return {
    spaces: sandboxSpacesStore,
    transactions: sandboxTransactionsStore,
  };
}

export function clearSandboxFinanceStore(): void {
  sandboxSpacesStore = null;
  sandboxTransactionsStore = null;
}

function isOfflineErr(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message).toLowerCase() : '';
  return (
    code === 'unavailable' ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch')
  );
}

function clampMoney(val: unknown): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(1_000_000_000, Math.round(num * 100) / 100);
}

function deserializeFinanceEntry(raw: DocumentData, fallbackUid: string): FinanceEntry {
  return {
    id: String(raw.id ?? ''),
    ownerUid: String(raw.ownerUid ?? fallbackUid),
    title: String(raw.title ?? ''),
    amount: clampMoney(raw.amount),
    type: raw.type === 'receita' ? 'receita' : 'despesa',
    category: String(raw.category ?? 'Geral'),
    date: String(raw.date ?? new Date().toISOString().slice(0, 10)),
    account: String(raw.account ?? ''),
    note: String(raw.note ?? ''),
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

function deserializeSharedSpace(id: string, raw: DocumentData): SharedFinanceSpace {
  const created =
    typeof raw.clientCreatedAt === 'string'
      ? raw.clientCreatedAt
      : new Date().toISOString();
  const updated =
    typeof raw.clientUpdatedAt === 'string'
      ? raw.clientUpdatedAt
      : created;
  return {
    id: String(raw.id ?? id),
    name: String(raw.name ?? 'Finanças compartilhadas'),
    ownerUid: String(raw.ownerUid ?? ''),
    members: Array.isArray(raw.members) ? raw.members.map(String) : [],
    createdAt: created,
    updatedAt: updated,
  };
}

function deserializeSharedTransaction(
  coupleId: string,
  raw: DocumentData
): SharedTransaction {
  return {
    id: String(raw.id ?? ''),
    coupleId: String(raw.coupleId ?? coupleId),
    createdByUid: String(raw.createdByUid ?? ''),
    createdByName: String(raw.createdByName ?? 'Membro'),
    title: String(raw.title ?? ''),
    amount: clampMoney(raw.amount),
    type: raw.type === 'receita' ? 'receita' : 'despesa',
    category: String(raw.category ?? 'Casal'),
    date: String(raw.date ?? new Date().toISOString().slice(0, 10)),
    splitMode:
      raw.splitMode === 'individual' || raw.splitMode === 'proporcional'
        ? raw.splitMode
        : '50_50',
    note: String(raw.note ?? ''),
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

// ---------- Individual Finances: users/{uid}/financeiro ----------

export async function listPersonalFinanceEntries(uid: string): Promise<{
  entries: FinanceEntry[];
  fromCacheOnly: boolean;
}> {
  const localEntries = await localRepo.loadFinanceEntries(uid);
  if (isSandboxFinance(uid)) {
    return { entries: localEntries, fromCacheOnly: true };
  }
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!FIREBASE_CONFIGURED || !isOnline) {
    return { entries: localEntries, fromCacheOnly: true };
  }

  const path = `users/${uid}/financeiro`;
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      limit(FINANCE_QUERY_LIMIT)
    );
    const snap = await getDocs(q);
    const remote = snap.docs
      .map((d) => deserializeFinanceEntry(d.data(), uid))
      .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));

    // Merge local entries newer than remote (offline-first safety)
    const remoteMap = new Map(remote.map((r) => [r.id, r]));
    for (const local of localEntries) {
      const rem = remoteMap.get(local.id);
      if (!rem || local.updatedAt > rem.updatedAt) {
        remoteMap.set(local.id, local);
      }
    }
    const merged = Array.from(remoteMap.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)
    );
    await localRepo.saveFinanceEntriesBatch(uid, merged);
    return { entries: merged, fromCacheOnly: false };
  } catch (err) {
    if (isOfflineErr(err)) {
      return { entries: localEntries, fromCacheOnly: true };
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPersonalFinanceEntry(
  uid: string,
  input: {
    title: string;
    amount: number;
    type: FinanceEntryType;
    category: string;
    date: string;
    account?: string;
    note?: string;
  }
): Promise<{ entry: FinanceEntry; synced: boolean }> {
  const now = new Date().toISOString();
  const id = toFirestoreSafeId(createId('finent'), 'finent');
  const entry: FinanceEntry = {
    id,
    ownerUid: uid,
    title: input.title.trim().slice(0, 200),
    amount: clampMoney(input.amount),
    type: input.type,
    category: (input.category || 'Geral').trim().slice(0, 60),
    date: input.date.slice(0, 10),
    account: (input.account || 'Conta principal').trim().slice(0, 80),
    note: (input.note || '').trim().slice(0, 500),
    createdAt: now,
    updatedAt: now,
  };

  await localRepo.saveFinanceEntry(entry);

  if (isSandboxFinance(uid)) {
    return { entry, synced: false };
  }

  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!FIREBASE_CONFIGURED || !isOnline) {
    return { entry, synced: false };
  }

  const path = `users/${uid}/financeiro/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'financeiro', id), {
      ownerUid: uid,
      id,
      title: entry.title,
      amount: entry.amount,
      type: entry.type,
      category: entry.category,
      date: entry.date,
      account: entry.account,
      note: entry.note,
      clientCreatedAt: entry.createdAt,
      clientUpdatedAt: entry.updatedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { entry, synced: true };
  } catch (err) {
    if (isOfflineErr(err)) {
      return { entry, synced: false };
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deletePersonalFinanceEntry(
  uid: string,
  entryId: string
): Promise<boolean> {
  const safeId = toFirestoreSafeId(entryId, 'finent');
  await localRepo.deleteFinanceEntry(uid, safeId);

  if (isSandboxFinance(uid)) {
    return false;
  }

  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!FIREBASE_CONFIGURED || !isOnline) {
    return false;
  }

  const path = `users/${uid}/financeiro/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'financeiro', safeId));
    return true;
  } catch (err) {
    if (isOfflineErr(err)) return false;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Shared Couple Finances: shared_finances/{coupleId}/transactions ----------

export async function listSharedFinanceSpaces(uid: string): Promise<SharedFinanceSpace[]> {
  if (isSandboxFinance(uid)) {
    const { spaces } = ensureSandboxSharedStore();
    return spaces.filter((s) => s.members.includes(uid)).map((s) => ({ ...s, members: [...s.members] }));
  }
  if (!FIREBASE_CONFIGURED || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return [];
  }
  const path = 'shared_finances';
  try {
    const q = query(
      collection(db, path),
      where('members', 'array-contains', uid),
      limit(SPACES_QUERY_LIMIT)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => deserializeSharedSpace(d.id, d.data()));
  } catch (err) {
    if (isOfflineErr(err)) return [];
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSharedFinanceSpace(params: {
  ownerUid: string;
  name: string;
  partnerUid?: string;
}): Promise<SharedFinanceSpace> {
  const id = toFirestoreSafeId(createId('couple'), 'couple');
  const members = Array.from(
    new Set(
      [params.ownerUid, (params.partnerUid || '').trim()].filter(
        (m) => m.length > 0 && m.length <= 128
      )
    )
  ).slice(0, 10);
  const now = new Date().toISOString();
  const cleanName = (params.name.trim() || 'Finanças do casal').slice(0, 120);

  if (isSandboxFinance(params.ownerUid)) {
    const store = ensureSandboxSharedStore();
    const created: SharedFinanceSpace = {
      id,
      name: cleanName,
      ownerUid: params.ownerUid,
      members,
      createdAt: now,
      updatedAt: now,
    };
    store.spaces.unshift(created);
    return created;
  }

  const path = `shared_finances/${id}`;

  try {
    await setDoc(doc(db, 'shared_finances', id), {
      id,
      name: cleanName,
      ownerUid: params.ownerUid,
      members,
      clientCreatedAt: now,
      clientUpdatedAt: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      name: cleanName,
      ownerUid: params.ownerUid,
      members,
      createdAt: now,
      updatedAt: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSharedFinanceMembers(
  coupleId: string,
  members: string[]
): Promise<string[]> {
  const safeCoupleId = toFirestoreSafeId(coupleId, 'couple');
  const cleaned = Array.from(
    new Set(members.map((m) => m.trim()).filter((m) => m.length > 0 && m.length <= 128))
  ).slice(0, 10);
  if (isSandboxFinance()) {
    const store = ensureSandboxSharedStore();
    const target = store.spaces.find((s) => s.id === safeCoupleId);
    if (target) {
      target.members = cleaned;
      target.updatedAt = new Date().toISOString();
    }
    return cleaned;
  }
  const path = `shared_finances/${safeCoupleId}`;
  try {
    await updateDoc(doc(db, 'shared_finances', safeCoupleId), {
      members: cleaned,
      clientUpdatedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
    return cleaned;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listSharedTransactions(coupleId: string): Promise<SharedTransaction[]> {
  const safeCoupleId = toFirestoreSafeId(coupleId, 'couple');
  if (isSandboxFinance()) {
    const store = ensureSandboxSharedStore();
    return store.transactions
      .filter((t) => t.coupleId === safeCoupleId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
  }
  if (!FIREBASE_CONFIGURED || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return [];
  }
  const path = `shared_finances/${safeCoupleId}/transactions`;
  try {
    const q = query(collection(db, path), limit(FINANCE_QUERY_LIMIT));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => deserializeSharedTransaction(safeCoupleId, d.data()))
      .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    if (isOfflineErr(err)) return [];
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSharedTransaction(params: {
  coupleId: string;
  createdByUid: string;
  createdByName: string;
  title: string;
  amount: number;
  type: FinanceEntryType;
  category: string;
  date: string;
  splitMode: SharedSplitMode;
  note?: string;
}): Promise<SharedTransaction> {
  const safeCoupleId = toFirestoreSafeId(params.coupleId, 'couple');
  const id = toFirestoreSafeId(createId('stx'), 'stx');
  const now = new Date().toISOString();
  const tx: SharedTransaction = {
    id,
    coupleId: safeCoupleId,
    createdByUid: params.createdByUid,
    createdByName: (params.createdByName || 'Membro').slice(0, 80),
    title: params.title.trim().slice(0, 200),
    amount: clampMoney(params.amount),
    type: params.type,
    category: (params.category || 'Casal').trim().slice(0, 60),
    date: params.date.slice(0, 10),
    splitMode: params.splitMode,
    note: (params.note || '').trim().slice(0, 500),
    createdAt: now,
    updatedAt: now,
  };

  if (isSandboxFinance(params.createdByUid)) {
    const store = ensureSandboxSharedStore();
    store.transactions.unshift(tx);
    return tx;
  }

  const path = `shared_finances/${safeCoupleId}/transactions/${id}`;
  try {
    await setDoc(doc(db, 'shared_finances', safeCoupleId, 'transactions', id), {
      id: tx.id,
      coupleId: tx.coupleId,
      createdByUid: tx.createdByUid,
      createdByName: tx.createdByName,
      title: tx.title,
      amount: tx.amount,
      type: tx.type,
      category: tx.category,
      date: tx.date,
      splitMode: tx.splitMode,
      note: tx.note,
      clientCreatedAt: tx.createdAt,
      clientUpdatedAt: tx.updatedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return tx;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteSharedTransaction(
  coupleId: string,
  transactionId: string
): Promise<void> {
  const safeCoupleId = toFirestoreSafeId(coupleId, 'couple');
  const safeTxId = toFirestoreSafeId(transactionId, 'stx');
  if (isSandboxFinance()) {
    const store = ensureSandboxSharedStore();
    store.transactions = store.transactions.filter(
      (t) => !(t.coupleId === safeCoupleId && t.id === safeTxId)
    );
    return;
  }
  const path = `shared_finances/${safeCoupleId}/transactions/${safeTxId}`;
  try {
    await deleteDoc(doc(db, 'shared_finances', safeCoupleId, 'transactions', safeTxId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Admin RBAC Management: users/{uid} ----------

function deserializeUserProfile(id: string, data: DocumentData): UserProfileDoc {
  const role: UserRole = data.role === 'admin' ? 'admin' : 'finance_only';
  const email = String(data.email ?? '');
  const isAdmin =
    typeof data.isAdmin === 'boolean'
      ? data.isAdmin
      : isBootstrapAdminEmail(email, true);
  const permissions: UserModulePermissions = resolvePermissionsForProfile({
    role,
    modules: Array.isArray(data.modules) ? (data.modules as string[]) : undefined,
    permissions: isValidPermissionsObject(data.permissions)
      ? (data.permissions as UserModulePermissions)
      : null,
    isAdmin,
  });
  const modules: ModuleId[] = sanitizeModulesForRole(role, data.modules);
  return {
    ownerUid: String(data.ownerUid ?? id),
    email,
    displayName: String(data.displayName ?? 'Conta pessoal'),
    role,
    modules,
    isAdmin,
    permissions,
    coupleId: typeof data.coupleId === 'string' ? data.coupleId : '',
    username: typeof data.username === 'string' ? data.username : undefined,
    lastDeviceId: String(data.lastDeviceId ?? ''),
    lastDeviceLabel: String(data.lastDeviceLabel ?? ''),
    schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : 7,
    lastSyncedClientAt: String(data.lastSyncedClientAt ?? ''),
  };
}

export async function lookupUserProfileByUid(targetUid: string): Promise<UserProfileDoc | null> {
  if (isSandboxFinance()) {
    return null;
  }
  if (!FIREBASE_CONFIGURED || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return null;
  }
  const safeUid = toFirestoreSafeId(targetUid, 'usr');
  const path = `users/${safeUid}`;
  try {
    const snap = await getDoc(doc(db, 'users', safeUid));
    if (!snap.exists()) return null;
    return deserializeUserProfile(snap.id, snap.data());
  } catch (err) {
    if (isOfflineErr(err)) return null;
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function listUserProfilesForAdmin(): Promise<UserProfileDoc[]> {
  if (isSandboxFinance()) {
    return [];
  }
  if (!FIREBASE_CONFIGURED || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return [];
  }
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(USERS_ADMIN_QUERY_LIMIT));
    const snap = await getDocs(q);
    return snap.docs.map((d) => deserializeUserProfile(d.id, d.data()));
  } catch (err) {
    if (isOfflineErr(err)) return [];
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateUserRoleAsAdmin(
  targetUid: string,
  newRole: UserRole,
  customModules?: ModuleId[]
): Promise<ModuleId[]> {
  if (isSandboxFinance(targetUid)) {
    throw new Error('Alterações de perfil na nuvem ficam desativadas no Modo de Teste.');
  }
  const safeUid = toFirestoreSafeId(targetUid, 'usr');
  const modules = sanitizeModulesForRole(newRole, customModules);
  const permissions: UserModulePermissions = resolvePermissionsForProfile({
    role: newRole,
    modules,
  });
  const path = `users/${safeUid}`;
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      role: newRole,
      modules,
      permissions,
      updatedAt: serverTimestamp(),
    });
    return modules;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateUserPermissionsAsAdmin(
  targetUid: string,
  isAdmin: boolean,
  permissions: UserModulePermissions
): Promise<{ isAdmin: boolean; permissions: UserModulePermissions; role: UserRole; modules: ModuleId[] }> {
  if (isSandboxFinance(targetUid)) {
    throw new Error('Alterações de perfil na nuvem ficam desativadas no Modo de Teste.');
  }
  const safeUid = toFirestoreSafeId(targetUid, 'usr');
  const normalized: UserModulePermissions = {
    anotai: Boolean(permissions.anotai),
    financeiro: Boolean(permissions.financeiro),
    compras: Boolean(permissions.compras),
    alimentacao: Boolean(permissions.alimentacao),
    betaTester: Boolean(permissions.betaTester),
  };
  const { role, modules } = permissionsToLegacyRoleAndModules(normalized);
  const path = `users/${safeUid}`;
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      isAdmin: Boolean(isAdmin),
      permissions: normalized,
      role,
      modules,
      updatedAt: serverTimestamp(),
    });
    return { isAdmin: Boolean(isAdmin), permissions: normalized, role, modules };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
