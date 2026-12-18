import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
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
import type { Modality, SharedCoupleTransaction, Transaction } from '../types/finance';
import { calculateSplitAmounts, makeSharedTxId, round2 } from '../utils/coupleSplit';
import { MODS } from '../utils/financeRules';

const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const SHARED_TX_QUERY_LIMIT = 500;
const BATCH_CHUNK_LIMIT = 350;
const SANDBOX_SHARED_TXS_KEY = 'anotai_sandbox_shared_txs_v1';
const SANDBOX_SHARED_TXS_EVENT = 'anotai:sandbox-shared-txs-updated';

function cleanId(raw: string, fallback = 'stx'): string {
  const s = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return VALID_ID_RX.test(s) ? s : `${fallback}_${Date.now()}`;
}

function canUseSharedTxFirestore(
  uid: string,
  coupleId: string | null | undefined,
  isTestMode: boolean,
  requireVerified = false
): coupleId is string {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid)) return false;
  if (!coupleId || !VALID_ID_RX.test(coupleId)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

function mapSharedTxDoc(
  docId: string,
  data: Record<string, unknown>,
  fallbackCoupleId: string
): SharedCoupleTransaction | null {
  const date = String(data.date || '').slice(0, 10);
  const amount = Number(data.amount);
  const title = String(data.title || '').trim().slice(0, 200);
  if (!VALID_DATE_RX.test(date) || !Number.isFinite(amount) || !title) {
    return null;
  }

  const splitPct =
    typeof data.splitPercentage === 'number' && Number.isFinite(data.splitPercentage)
      ? Math.max(0, Math.min(100, round2(data.splitPercentage)))
      : data.splitMode === '50_50'
        ? 50
        : 50;

  const absAmount = round2(Math.abs(amount));
  const calc = calculateSplitAmounts(absAmount, splitPct);
  const myShare =
    typeof data.myShare === 'number' && Number.isFinite(data.myShare)
      ? round2(Math.abs(data.myShare))
      : calc.myAbs;
  const partnerShare =
    typeof data.partnerShare === 'number' && Number.isFinite(data.partnerShare)
      ? round2(Math.abs(data.partnerShare))
      : calc.partnerAbs;

  const mod = MODS.includes(data.mod as Modality) ? (data.mod as Modality) : '';
  const type = data.type === 'receita' ? 'receita' : 'despesa';
  const splitMode =
    data.splitMode === '50_50' || data.splitMode === 'proporcional' || data.splitMode === 'individual'
      ? data.splitMode
      : splitPct === 50
        ? '50_50'
        : 'proporcional';

  return {
    id: cleanId(String(data.id || docId), 'stx'),
    coupleId: cleanId(String(data.coupleId || fallbackCoupleId), 'couple'),
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || 'Casal').slice(0, 80),
    paidBy: String(data.paidBy || data.createdByUid || ''),
    paidByName: String(data.paidByName || data.createdByName || 'Casal').slice(0, 120),
    sourceTxId: typeof data.sourceTxId === 'number' && Number.isFinite(data.sourceTxId) ? data.sourceTxId : 0,
    date,
    bank: String(data.bank || '').slice(0, 80),
    desc: title,
    cat: String(data.category || 'Outros').slice(0, 60),
    mod,
    type,
    amount: absAmount,
    splitPercentage: splitPct,
    myShare,
    partnerShare,
    splitMode,
    note: String(data.note || '').slice(0, 500),
    deletedAt:
      typeof data.deletedAt === 'number' && Number.isFinite(data.deletedAt) ? data.deletedAt : null,
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()).slice(0, 40),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()).slice(0, 40),
  };
}

function loadSandboxSharedTxs(): SharedCoupleTransaction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SANDBOX_SHARED_TXS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) =>
        mapSharedTxDoc(
          String((item as SharedCoupleTransaction)?.id || ''),
          {
            ...(item as Record<string, unknown>),
            title: (item as SharedCoupleTransaction)?.desc || (item as Record<string, unknown>)?.title,
            category:
              (item as SharedCoupleTransaction)?.cat || (item as Record<string, unknown>)?.category,
          },
          'couple_sandbox_casal'
        )
      )
      .filter((x): x is SharedCoupleTransaction => Boolean(x));
  } catch {
    return [];
  }
}

function saveSandboxSharedTxs(items: SharedCoupleTransaction[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SANDBOX_SHARED_TXS_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(SANDBOX_SHARED_TXS_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function clearSandboxSharedTxs(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SANDBOX_SHARED_TXS_KEY);
    window.dispatchEvent(new CustomEvent(SANDBOX_SHARED_TXS_EVENT));
  } catch {
    // ignore
  }
}

export function subscribeSharedCoupleTransactions(params: {
  uid: string;
  coupleId: string | null;
  isTestMode: boolean;
  onData: (allDocs: SharedCoupleTransaction[]) => void;
}): Unsubscribe {
  const { uid, coupleId, isTestMode, onData } = params;

  if (isTestMode) {
    onData(loadSandboxSharedTxs());
    if (typeof window === 'undefined') return () => {};
    const onUpdated = () => {
      onData(loadSandboxSharedTxs());
    };
    window.addEventListener(SANDBOX_SHARED_TXS_EVENT, onUpdated);
    return () => {
      window.removeEventListener(SANDBOX_SHARED_TXS_EVENT, onUpdated);
    };
  }

  if (!canUseSharedTxFirestore(uid, coupleId, false, false)) {
    onData([]);
    return () => {};
  }

  const path = `shared_finances/${coupleId}/transactions`;
  const q = query(
    collection(db, 'shared_finances', coupleId, 'transactions'),
    limit(SHARED_TX_QUERY_LIMIT)
  );

  return onSnapshot(
    q,
    (snap) => {
      const rows: SharedCoupleTransaction[] = [];
      snap.forEach((d) => {
        const mapped = mapSharedTxDoc(d.id, d.data() as Record<string, unknown>, coupleId);
        if (mapped) rows.push(mapped);
      });
      rows.sort((a, b) => b.date.localeCompare(a.date) || b.clientUpdatedAt.localeCompare(a.clientUpdatedAt));
      onData(rows);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export interface UpsertSharedTxEntry {
  sharedTxId?: string;
  tx: Transaction;
  totalVal: number;
  splitPercentage: number;
  myShare: number;
  partnerShare: number;
  paidByUid?: string;
  paidByName?: string;
}

export async function upsertSharedCoupleTransactionsBatch(params: {
  uid: string;
  userName: string;
  coupleId: string;
  entries: UpsertSharedTxEntry[];
  isTestMode: boolean;
  existingById?: Map<string, SharedCoupleTransaction>;
}): Promise<SharedCoupleTransaction[]> {
  const { uid, userName, coupleId, entries, isTestMode, existingById } = params;
  if (!entries.length) return [];

  const safeCoupleId = cleanId(coupleId, 'couple');
  const nowIso = new Date().toISOString();
  const safeUserName = (String(userName || '').trim() || 'Casal').slice(0, 80);

  const normalized: SharedCoupleTransaction[] = entries.map((entry) => {
    const sharedTxId = cleanId(
      entry.sharedTxId || entry.tx.sharedTxId || makeSharedTxId(uid, entry.tx.id),
      'stx'
    );
    const existing = existingById?.get(sharedTxId);
    const absAmount = round2(Math.abs(entry.totalVal));
    const absMy = round2(Math.abs(entry.myShare));
    const absPartner = round2(Math.abs(entry.partnerShare));
    const pct = Math.max(0, Math.min(100, round2(entry.splitPercentage)));

    return {
      id: sharedTxId,
      coupleId: safeCoupleId,
      createdByUid: existing?.createdByUid || cleanId(uid, 'usr'),
      createdByName: (existing?.createdByName || safeUserName).slice(0, 80),
      paidBy: cleanId(entry.paidByUid || existing?.paidBy || entry.tx.paidBy || uid, 'usr'),
      paidByName: String(
        entry.paidByName || existing?.paidByName || entry.tx.paidByName || safeUserName
      ).slice(0, 120),
      sourceTxId: Math.abs(Math.round(Number(existing?.sourceTxId ?? entry.tx.id) || 0)),
      date: VALID_DATE_RX.test(entry.tx.date) ? entry.tx.date : nowIso.slice(0, 10),
      bank: String(entry.tx.bank || '').slice(0, 80),
      desc: (String(entry.tx.desc || '').trim() || 'Lançamento').slice(0, 200),
      cat: (String(entry.tx.cat || '').trim() || 'Outros').slice(0, 60),
      mod: MODS.includes(entry.tx.mod) ? entry.tx.mod : '',
      type: entry.totalVal >= 0 ? 'receita' : 'despesa',
      amount: absAmount,
      splitPercentage: pct,
      myShare: absMy,
      partnerShare: absPartner,
      splitMode: pct === 50 ? '50_50' : 'proporcional',
      note: String(entry.tx.orig || '').slice(0, 500),
      deletedAt: null,
      clientCreatedAt: existing?.clientCreatedAt || nowIso,
      clientUpdatedAt: nowIso,
    };
  });

  if (isTestMode) {
    const current = loadSandboxSharedTxs();
    const byId = new Map<string, SharedCoupleTransaction>(current.map((c) => [c.id, c]));
    for (const item of normalized) {
      byId.set(item.id, item);
    }
    saveSandboxSharedTxs(Array.from(byId.values()));
    return normalized;
  }

  if (!canUseSharedTxFirestore(uid, safeCoupleId, false, true)) {
    return normalized;
  }

  const colPath = `shared_finances/${safeCoupleId}/transactions`;

  for (let i = 0; i < normalized.length; i += BATCH_CHUNK_LIMIT) {
    const chunk = normalized.slice(i, i + BATCH_CHUNK_LIMIT);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const ref = doc(db, 'shared_finances', safeCoupleId, 'transactions', item.id);
      let exists = Boolean(existingById?.has(item.id));
      if (!exists && normalized.length <= 10) {
        try {
          const snap = await getDoc(ref);
          exists = snap.exists();
        } catch {
          exists = false;
        }
      }

      if (exists) {
        batch.update(ref, {
          paidBy: item.paidBy,
          paidByName: item.paidByName,
          sourceTxId: item.sourceTxId,
          title: item.desc,
          amount: item.amount,
          splitPercentage: item.splitPercentage,
          myShare: item.myShare,
          partnerShare: item.partnerShare,
          type: item.type,
          category: item.cat,
          bank: item.bank,
          mod: item.mod,
          date: item.date,
          splitMode: item.splitMode,
          note: item.note,
          deletedAt: null,
          clientUpdatedAt: item.clientUpdatedAt,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          id: item.id,
          coupleId: item.coupleId,
          createdByUid: item.createdByUid,
          createdByName: item.createdByName,
          paidBy: item.paidBy,
          paidByName: item.paidByName,
          sourceTxId: item.sourceTxId,
          title: item.desc,
          amount: item.amount,
          splitPercentage: item.splitPercentage,
          myShare: item.myShare,
          partnerShare: item.partnerShare,
          type: item.type,
          category: item.cat,
          bank: item.bank,
          mod: item.mod,
          date: item.date,
          splitMode: item.splitMode,
          note: item.note,
          deletedAt: null,
          clientCreatedAt: item.clientCreatedAt,
          clientUpdatedAt: item.clientUpdatedAt,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, colPath);
    }
  }

  return normalized;
}

export async function softDeleteSharedCoupleTransactionsBatch(params: {
  uid: string;
  coupleId: string;
  sharedTxIds: string[];
  isTestMode: boolean;
  existingById?: Map<string, SharedCoupleTransaction>;
}): Promise<void> {
  const { uid, coupleId, sharedTxIds, isTestMode, existingById } = params;
  const uniqueIds = Array.from(
    new Set(sharedTxIds.map((id) => cleanId(id, '')).filter((id) => VALID_ID_RX.test(id)))
  );
  if (!uniqueIds.length) return;

  const deletedAt = Date.now();
  const clientUpdatedAt = new Date(deletedAt).toISOString().slice(0, 40);

  if (isTestMode) {
    const idSet = new Set(uniqueIds);
    const next = loadSandboxSharedTxs().map((item) =>
      idSet.has(item.id) ? { ...item, deletedAt, clientUpdatedAt } : item
    );
    saveSandboxSharedTxs(next);
    return;
  }

  if (!canUseSharedTxFirestore(uid, coupleId, false, true)) return;

  const safeCoupleId = cleanId(coupleId, 'couple');
  const colPath = `shared_finances/${safeCoupleId}/transactions`;

  const targetsToUpdate: string[] = [];
  for (const id of uniqueIds) {
    if (existingById) {
      const existing = existingById.get(id);
      if (existing && !existing.deletedAt) {
        targetsToUpdate.push(id);
      }
    } else {
      try {
        const snap = await getDoc(doc(db, 'shared_finances', safeCoupleId, 'transactions', id));
        if (snap.exists() && !snap.data()?.deletedAt) {
          targetsToUpdate.push(id);
        }
      } catch {
        // ignore missing/unreachable doc
      }
    }
  }

  if (!targetsToUpdate.length) return;

  for (let i = 0; i < targetsToUpdate.length; i += BATCH_CHUNK_LIMIT) {
    const chunk = targetsToUpdate.slice(i, i + BATCH_CHUNK_LIMIT);
    const batch = writeBatch(db);
    for (const id of chunk) {
      const ref = doc(db, 'shared_finances', safeCoupleId, 'transactions', id);
      batch.update(ref, {
        deletedAt,
        clientUpdatedAt,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, colPath);
    }
  }
}

export async function updateSharedCoupleTransactionFields(params: {
  uid: string;
  coupleId: string;
  sharedTxId: string;
  patch: Partial<Pick<SharedCoupleTransaction, 'desc' | 'cat' | 'bank' | 'mod' | 'date' | 'amount' | 'splitPercentage' | 'myShare' | 'partnerShare' | 'type' | 'deletedAt'>>;
  isTestMode: boolean;
}): Promise<void> {
  const { uid, coupleId, sharedTxId, patch, isTestMode } = params;
  const safeId = cleanId(sharedTxId, 'stx');
  const clientUpdatedAt = new Date().toISOString().slice(0, 40);

  if (isTestMode) {
    const next = loadSandboxSharedTxs().map((item) =>
      item.id === safeId
        ? {
            ...item,
            ...patch,
            splitMode:
              typeof patch.splitPercentage === 'number'
                ? patch.splitPercentage === 50
                  ? '50_50'
                  : 'proporcional'
                : item.splitMode,
            clientUpdatedAt,
          }
        : item
    );
    saveSandboxSharedTxs(next);
    return;
  }

  if (!canUseSharedTxFirestore(uid, coupleId, false, true)) return;
  const safeCoupleId = cleanId(coupleId, 'couple');
  const path = `shared_finances/${safeCoupleId}/transactions/${safeId}`;
  const updatePayload: Record<string, unknown> = {
    clientUpdatedAt,
    updatedAt: serverTimestamp(),
  };
  if (patch.desc !== undefined) updatePayload.title = (patch.desc.trim() || 'Lançamento').slice(0, 200);
  if (patch.cat !== undefined) updatePayload.category = (patch.cat.trim() || 'Outros').slice(0, 60);
  if (patch.bank !== undefined) updatePayload.bank = patch.bank.slice(0, 80);
  if (patch.mod !== undefined) updatePayload.mod = MODS.includes(patch.mod) ? patch.mod : '';
  if (patch.date !== undefined && VALID_DATE_RX.test(patch.date)) updatePayload.date = patch.date;
  if (patch.type !== undefined) updatePayload.type = patch.type;
  if (patch.amount !== undefined) updatePayload.amount = round2(Math.abs(patch.amount));
  if (patch.myShare !== undefined) updatePayload.myShare = round2(Math.abs(patch.myShare));
  if (patch.partnerShare !== undefined) updatePayload.partnerShare = round2(Math.abs(patch.partnerShare));
  if (patch.splitPercentage !== undefined) {
    const pct = Math.max(0, Math.min(100, round2(patch.splitPercentage)));
    updatePayload.splitPercentage = pct;
    updatePayload.splitMode = pct === 50 ? '50_50' : 'proporcional';
  }
  if (patch.deletedAt !== undefined) updatePayload.deletedAt = patch.deletedAt;

  try {
    await updateDoc(doc(db, 'shared_finances', safeCoupleId, 'transactions', safeId), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
