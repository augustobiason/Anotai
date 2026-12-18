import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_CONFIGURED,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type {
  BillStatus,
  FinanceBill,
  FinanceBillInput,
  Modality,
} from '../modules/financeiro/types/finance';
import { MODS } from '../modules/financeiro/utils/financeRules';
import { isoOffset } from '../modules/financeiro/utils/format';
import { getTemporalProximity } from '../utils/temporalProximity';
import { toYmd } from '../utils/format';

const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const BILLS_QUERY_LIMIT = 200;
const BILLS_CACHE_PREFIX = 'anotai_bills_cache_v1_';
const SANDBOX_BILLS_KEY = 'anotai_sandbox_bills_v1';
const SANDBOX_BILLS_INIT_KEY = 'anotai_sandbox_bills_init_v1';
export const BILLS_UPDATED_EVENT = 'anotai:finance-bills-updated';

export interface UrgentBillItem {
  bill: FinanceBill;
  diffDays: number;
  isOverdue: boolean;
}

function sanitizeBillId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return VALID_ID_RX.test(cleaned) ? cleaned : `bill_${Date.now()}`;
}

export function createBillId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeBillId(`bill_${Date.now()}_${rand}`);
}

function canUseBillsFirestore(uid: string, isTestMode: boolean, requireVerified = false): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

function sanitizeModality(raw: unknown): Modality {
  return MODS.includes(raw as Modality) ? (raw as Modality) : '';
}

function sanitizeStatus(raw: unknown): BillStatus {
  return raw === 'pago' ? 'pago' : 'pendente';
}

function parseDeletedAt(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function mapBillDoc(
  docId: string,
  data: Record<string, unknown>,
  expectShared: boolean
): FinanceBill | null {
  const description = String(data.description || '').trim().slice(0, 300);
  const amount = Number(data.amount);
  const dueDate = String(data.dueDate || '').slice(0, 10);
  if (!description || !Number.isFinite(amount) || amount <= 0 || !VALID_DATE_RX.test(dueDate)) {
    return null;
  }
  return {
    id: sanitizeBillId(String(data.id || docId)),
    ownerUid: String(data.ownerUid || ''),
    coupleId: expectShared ? String(data.coupleId || '') : '',
    isShared: expectShared,
    description,
    amount: Math.round(amount * 100) / 100,
    dueDate,
    cat: String(data.cat || '').slice(0, 80),
    bank: String(data.bank || '').slice(0, 80),
    mod: sanitizeModality(data.mod),
    status: sanitizeStatus(data.status),
    paidAt: String(data.paidAt || '').slice(0, 40),
    paidByUid: String(data.paidByUid || '').slice(0, 128),
    deletedAt: parseDeletedAt(data.deletedAt),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()).slice(0, 40),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()).slice(0, 40),
  };
}

function billCacheStorageKey(uid: string, isTestMode: boolean): string {
  return isTestMode ? SANDBOX_BILLS_KEY : `${BILLS_CACHE_PREFIX}${uid}`;
}

export function createSandboxDemoBills(uid: string): FinanceBill[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'bill_sandbox_energia',
      ownerUid: uid,
      coupleId: '',
      isShared: false,
      description: 'Conta de energia elétrica',
      amount: 214.8,
      dueDate: isoOffset(-1),
      cat: 'Contas',
      bank: 'Nubank',
      mod: 'Pix',
      status: 'pendente',
      paidAt: '',
      paidByUid: '',
      deletedAt: null,
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
    {
      id: 'bill_sandbox_aluguel',
      ownerUid: uid,
      coupleId: 'couple_sandbox_casal',
      isShared: true,
      description: 'Aluguel e condomínio',
      amount: 2650,
      dueDate: isoOffset(0),
      cat: 'Moradia',
      bank: 'Santander',
      mod: 'Pix',
      status: 'pendente',
      paidAt: '',
      paidByUid: '',
      deletedAt: null,
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
    {
      id: 'bill_sandbox_internet',
      ownerUid: uid,
      coupleId: 'couple_sandbox_casal',
      isShared: true,
      description: 'Internet fibra residencial',
      amount: 129.9,
      dueDate: isoOffset(2),
      cat: 'Contas',
      bank: 'Nubank',
      mod: 'Crédito',
      status: 'pendente',
      paidAt: '',
      paidByUid: '',
      deletedAt: null,
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
  ];
}

export function loadCachedBills(uid: string, isTestMode: boolean): FinanceBill[] {
  if (typeof window === 'undefined') return [];
  try {
    if (isTestMode) {
      const initialized = window.localStorage.getItem(SANDBOX_BILLS_INIT_KEY) === '1';
      const raw = window.localStorage.getItem(SANDBOX_BILLS_KEY);
      if (!initialized && !raw) {
        const seeded = createSandboxDemoBills(uid);
        window.localStorage.setItem(SANDBOX_BILLS_KEY, JSON.stringify(seeded));
        window.localStorage.setItem(SANDBOX_BILLS_INIT_KEY, '1');
        return seeded;
      }
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed
            .map((item) => mapBillDoc(String((item as FinanceBill)?.id || ''), item as Record<string, unknown>, Boolean((item as FinanceBill)?.isShared)))
            .filter((b): b is FinanceBill => Boolean(b && !b.deletedAt))
        : [];
    }

    if (!uid) return [];
    const raw = window.localStorage.getItem(billCacheStorageKey(uid, false));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed
          .map((item) => mapBillDoc(String((item as FinanceBill)?.id || ''), item as Record<string, unknown>, Boolean((item as FinanceBill)?.isShared)))
          .filter((b): b is FinanceBill => Boolean(b && !b.deletedAt))
      : [];
  } catch {
    return [];
  }
}

export function saveCachedBills(uid: string, isTestMode: boolean, bills: FinanceBill[]): void {
  if (typeof window === 'undefined') return;
  try {
    const key = billCacheStorageKey(uid, isTestMode);
    window.localStorage.setItem(key, JSON.stringify(bills));
    if (isTestMode) {
      window.localStorage.setItem(SANDBOX_BILLS_INIT_KEY, '1');
    }
    window.dispatchEvent(new CustomEvent(BILLS_UPDATED_EVENT, { detail: { uid, isTestMode } }));
  } catch {
    // Ignore quota errors on local cache
  }
}

export function resetSandboxBillsCache(uid: string): FinanceBill[] {
  const seeded = createSandboxDemoBills(uid);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SANDBOX_BILLS_KEY, JSON.stringify(seeded));
      window.localStorage.setItem(SANDBOX_BILLS_INIT_KEY, '1');
      window.dispatchEvent(new CustomEvent(BILLS_UPDATED_EVENT, { detail: { uid, isTestMode: true } }));
    } catch {
      // Ignore storage errors
    }
  }
  return seeded;
}

export function sortFinanceBills(bills: FinanceBill[]): FinanceBill[] {
  return [...bills]
    .filter((b) => !b.deletedAt)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pendente' ? -1 : 1;
      const dateCmp = a.dueDate.localeCompare(b.dueDate);
      if (dateCmp !== 0) return dateCmp;
      if (b.amount !== a.amount) return b.amount - a.amount;
      return a.description.localeCompare(b.description, 'pt-BR');
    });
}

export function filterUrgentBills(
  bills: FinanceBill[],
  todayYmd: string = toYmd(),
  maxUpcomingDays = 3
): UrgentBillItem[] {
  const urgent: UrgentBillItem[] = [];
  for (const bill of bills) {
    if (bill.deletedAt || bill.status !== 'pendente') continue;
    const prox = getTemporalProximity(bill.dueDate, todayYmd, undefined, maxUpcomingDays, {
      todayLabel: 'Vence hoje',
    });
    if (!prox || prox.diffDays > maxUpcomingDays) continue;
    urgent.push({
      bill,
      diffDays: prox.diffDays,
      isOverdue: prox.diffDays < 0,
    });
  }
  urgent.sort((a, b) => {
    if (a.diffDays !== b.diffDays) return a.diffDays - b.diffDays;
    if (b.bill.amount !== a.bill.amount) return b.bill.amount - a.bill.amount;
    return a.bill.description.localeCompare(b.bill.description, 'pt-BR');
  });
  return urgent;
}

function getBillDocRefAndPath(uid: string, bill: Pick<FinanceBill, 'id' | 'isShared' | 'coupleId'>) {
  if (bill.isShared && bill.coupleId && VALID_ID_RX.test(bill.coupleId)) {
    return {
      ref: doc(db, 'shared_finances', bill.coupleId, 'bills', bill.id),
      path: `shared_finances/${bill.coupleId}/bills/${bill.id}`,
    };
  }
  return {
    ref: doc(db, 'users', uid, 'financeiro', 'payables', 'bills', bill.id),
    path: `users/${uid}/financeiro/payables/bills/${bill.id}`,
  };
}

export function subscribePersonalAndSharedBills(params: {
  uid: string;
  coupleId: string | null;
  isTestMode: boolean;
  onBills: (bills: FinanceBill[]) => void;
}): Unsubscribe {
  const { uid, coupleId, isTestMode, onBills } = params;

  if (isTestMode || !FIREBASE_CONFIGURED || !uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    onBills(sortFinanceBills(loadCachedBills(uid, isTestMode)));
    return () => {};
  }

  let personalBills: FinanceBill[] = [];
  let sharedBills: FinanceBill[] = [];
  let personalLoaded = false;
  let sharedLoaded = !coupleId;

  const emitMerged = () => {
    const byId = new Map<string, FinanceBill>();
    for (const b of personalBills) {
      if (!b.deletedAt) byId.set(b.id, b);
    }
    for (const b of sharedBills) {
      if (!b.deletedAt) byId.set(b.id, b);
    }
    const merged = sortFinanceBills(Array.from(byId.values()));
    if (personalLoaded && sharedLoaded) {
      saveCachedBills(uid, false, merged);
    }
    onBills(merged);
  };

  const personalPath = `users/${uid}/financeiro/payables/bills`;
  const personalQuery = query(
    collection(db, 'users', uid, 'financeiro', 'payables', 'bills'),
    where('ownerUid', '==', uid),
    limit(BILLS_QUERY_LIMIT)
  );

  const unsubPersonal = onSnapshot(
    personalQuery,
    (snap) => {
      personalLoaded = true;
      personalBills = snap.docs
        .map((d) => mapBillDoc(d.id, d.data() as Record<string, unknown>, false))
        .filter((b): b is FinanceBill => Boolean(b));
      emitMerged();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, personalPath);
    }
  );

  let unsubShared: Unsubscribe | null = null;
  if (coupleId && VALID_ID_RX.test(coupleId)) {
    const sharedPath = `shared_finances/${coupleId}/bills`;
    const sharedQuery = query(
      collection(db, 'shared_finances', coupleId, 'bills'),
      limit(BILLS_QUERY_LIMIT)
    );
    unsubShared = onSnapshot(
      sharedQuery,
      (snap) => {
        sharedLoaded = true;
        sharedBills = snap.docs
          .map((d) => mapBillDoc(d.id, d.data() as Record<string, unknown>, true))
          .filter((b): b is FinanceBill => Boolean(b));
        emitMerged();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, sharedPath);
      }
    );
  }

  return () => {
    unsubPersonal();
    if (unsubShared) unsubShared();
  };
}

export async function createFinanceBillRecord(params: {
  uid: string;
  coupleId: string | null;
  isTestMode: boolean;
  input: FinanceBillInput;
}): Promise<FinanceBill> {
  const { uid, coupleId, isTestMode, input } = params;
  const nowIso = new Date().toISOString();
  const isShared = Boolean(input.isShared && coupleId && VALID_ID_RX.test(coupleId));
  const resolvedCoupleId = isShared && coupleId ? sanitizeBillId(coupleId) : '';
  const cleanAmount = Math.round(Math.abs(Number(input.amount) || 0) * 100) / 100;
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('Informe um valor maior que zero para a conta.');
  }
  const cleanDesc = String(input.description || '').trim().slice(0, 300);
  if (!cleanDesc) {
    throw new Error('Informe a descrição da conta.');
  }
  const cleanDue = VALID_DATE_RX.test(String(input.dueDate || ''))
    ? String(input.dueDate).slice(0, 10)
    : isoOffset(0);

  const bill: FinanceBill = {
    id: createBillId(),
    ownerUid: sanitizeBillId(uid),
    coupleId: resolvedCoupleId,
    isShared,
    description: cleanDesc,
    amount: cleanAmount,
    dueDate: cleanDue,
    cat: String(input.cat || 'Contas').trim().slice(0, 80) || 'Contas',
    bank: String(input.bank || '').trim().slice(0, 80),
    mod: sanitizeModality(input.mod),
    status: 'pendente',
    paidAt: '',
    paidByUid: '',
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };

  const currentLocal = loadCachedBills(uid, isTestMode);
  saveCachedBills(uid, isTestMode, sortFinanceBills([bill, ...currentLocal]));

  if (!canUseBillsFirestore(uid, isTestMode, true)) {
    return bill;
  }

  const { ref, path } = getBillDocRefAndPath(uid, bill);
  try {
    await setDoc(ref, {
      id: bill.id,
      ownerUid: bill.ownerUid,
      coupleId: bill.coupleId,
      isShared: bill.isShared,
      description: bill.description,
      amount: bill.amount,
      dueDate: bill.dueDate,
      cat: bill.cat,
      bank: bill.bank,
      mod: bill.mod,
      status: bill.status,
      paidAt: bill.paidAt,
      paidByUid: bill.paidByUid,
      clientCreatedAt: bill.clientCreatedAt,
      clientUpdatedAt: bill.clientUpdatedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return bill;
}

export async function updateFinanceBillStatus(params: {
  uid: string;
  isTestMode: boolean;
  bill: FinanceBill;
  status: BillStatus;
}): Promise<FinanceBill> {
  const { uid, isTestMode, bill, status } = params;
  const nowIso = new Date().toISOString();
  const updated: FinanceBill = {
    ...bill,
    status,
    paidAt: status === 'pago' ? nowIso : '',
    paidByUid: status === 'pago' ? sanitizeBillId(uid) : '',
    clientUpdatedAt: nowIso,
  };

  const currentLocal = loadCachedBills(uid, isTestMode);
  saveCachedBills(
    uid,
    isTestMode,
    sortFinanceBills(currentLocal.map((item) => (item.id === bill.id ? updated : item)))
  );

  if (!canUseBillsFirestore(uid, isTestMode, true)) {
    return updated;
  }

  const { ref, path } = getBillDocRefAndPath(uid, bill);
  try {
    await updateDoc(ref, {
      status: updated.status,
      paidAt: updated.paidAt,
      paidByUid: updated.paidByUid,
      clientUpdatedAt: updated.clientUpdatedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return updated;
}

export async function softDeleteFinanceBill(params: {
  uid: string;
  isTestMode: boolean;
  bill: FinanceBill;
}): Promise<void> {
  const { uid, isTestMode, bill } = params;
  const nowMs = Date.now();
  const nowIso = new Date().toISOString();

  const currentLocal = loadCachedBills(uid, isTestMode);
  saveCachedBills(
    uid,
    isTestMode,
    sortFinanceBills(currentLocal.filter((item) => item.id !== bill.id))
  );

  if (!canUseBillsFirestore(uid, isTestMode, true)) {
    return;
  }

  const { ref, path } = getBillDocRefAndPath(uid, bill);
  try {
    await updateDoc(ref, {
      deletedAt: nowMs,
      clientUpdatedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
