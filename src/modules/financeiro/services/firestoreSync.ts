import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { FinanceInboxItem, FinanceInboxStatus } from '../../../types/anotai';
import {
  auth,
  db,
  FIREBASE_CONFIGURED,
  handleFirestoreError,
  OperationType,
} from '../../../lib/firebase';
import type {
  ConfigKey,
  ConfigStoreMap,
  FinanceUser,
  Modality,
  PartnerLink,
  ShareStatus,
  SharedExpenseRef,
  Transaction,
  TransactionShareInfo,
  TxKind,
} from '../types/finance';
import { MODS, migrateRow } from '../utils/financeRules';

const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_DATE_RX = /^\d{4}-\d{2}-\d{2}$/;

function cleanId(raw: string): string {
  const s = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return VALID_ID_RX.test(s) ? s : 'id_' + Date.now();
}

async function hashEmailKey(email: string): Promise<string> {
  const normEmail = String(email || '').trim().toLowerCase();
  if (!normEmail) return '';
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normEmail));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return cleanId(normEmail.replace(/[@.]/g, '_'));
}

function sanitizeFirestoreValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null || typeof val === 'string' || typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (Array.isArray(val)) return val.map(sanitizeFirestoreValue);
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = sanitizeFirestoreValue(v);
    }
    return out;
  }
  return String(val);
}

export function txDocId(tx: Transaction): string {
  return tx.docId && VALID_ID_RX.test(tx.docId) ? tx.docId : `tx_${tx.id}`;
}

function normalizeShareInfo(raw: unknown): TransactionShareInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!r.partnerUid || !r.shareId) return null;
  const st = String(r.status || 'pending');
  const status: ShareStatus =
    st === 'accepted' || st === 'adjusted' || st === 'rejected' ? st : 'pending';
  return {
    shareId: String(r.shareId).slice(0, 128),
    partnerUid: String(r.partnerUid).slice(0, 128),
    partnerEmail: String(r.partnerEmail || '').slice(0, 254),
    partnerName: String(r.partnerName || '').slice(0, 120),
    totalVal: Number(r.totalVal) || 0,
    myVal: Number(r.myVal) || 0,
    partnerVal: Number(r.partnerVal) || 0,
    status,
  };
}

function toFirestoreTxCreate(tx: Transaction, uid: string) {
  const safeMod: Modality = MODS.includes(tx.mod) ? tx.mod : '';
  const safeKind: TxKind = tx.kind === 'fixa' || tx.kind === 'variavel' ? tx.kind : '';
  return {
    clientId: Number(tx.id) || Date.now(),
    ownerId: cleanId(uid),
    date: VALID_DATE_RX.test(tx.date) ? tx.date : new Date().toISOString().slice(0, 10),
    bank: String(tx.bank || '').slice(0, 80),
    desc: (String(tx.desc || '').trim() || 'Lançamento').slice(0, 300),
    cat: String(tx.cat || '').slice(0, 80),
    val: Number.isFinite(tx.val) ? Math.round(tx.val * 100) / 100 : 0,
    mod: safeMod,
    kind: safeKind,
    ign: Boolean(tx.ign),
    orig: String(tx.orig || '').slice(0, 300),
    shareRefId: tx.shareRefId ? cleanId(tx.shareRefId) : '',
    sharedWith: tx.sharedWith ? sanitizeFirestoreValue(tx.sharedWith) : null,
    coupleId: tx.coupleId ? cleanId(tx.coupleId) : '',
    totalVal:
      typeof tx.totalVal === 'number' && Number.isFinite(tx.totalVal)
        ? Math.round(tx.totalVal * 100) / 100
        : null,
    splitPercentage:
      typeof tx.splitPercentage === 'number' && Number.isFinite(tx.splitPercentage)
        ? Math.max(0, Math.min(100, Math.round(tx.splitPercentage * 100) / 100))
        : null,
    sharedTxId: tx.sharedTxId ? cleanId(tx.sharedTxId) : '',
    paidBy: tx.paidBy ? cleanId(tx.paidBy) : '',
    paidByName: tx.paidByName ? String(tx.paidByName).slice(0, 120) : '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toFirestoreTxUpdate(tx: Transaction) {
  const safeMod: Modality = MODS.includes(tx.mod) ? tx.mod : '';
  const safeKind: TxKind = tx.kind === 'fixa' || tx.kind === 'variavel' ? tx.kind : '';
  return {
    date: VALID_DATE_RX.test(tx.date) ? tx.date : new Date().toISOString().slice(0, 10),
    bank: String(tx.bank || '').slice(0, 80),
    desc: (String(tx.desc || '').trim() || 'Lançamento').slice(0, 300),
    cat: String(tx.cat || '').slice(0, 80),
    val: Number.isFinite(tx.val) ? Math.round(tx.val * 100) / 100 : 0,
    mod: safeMod,
    kind: safeKind,
    ign: Boolean(tx.ign),
    orig: String(tx.orig || '').slice(0, 300),
    shareRefId: tx.shareRefId ? cleanId(tx.shareRefId) : '',
    sharedWith: tx.sharedWith ? sanitizeFirestoreValue(tx.sharedWith) : null,
    coupleId: tx.coupleId ? cleanId(tx.coupleId) : '',
    totalVal:
      typeof tx.totalVal === 'number' && Number.isFinite(tx.totalVal)
        ? Math.round(tx.totalVal * 100) / 100
        : null,
    splitPercentage:
      typeof tx.splitPercentage === 'number' && Number.isFinite(tx.splitPercentage)
        ? Math.max(0, Math.min(100, Math.round(tx.splitPercentage * 100) / 100))
        : null,
    sharedTxId: tx.sharedTxId ? cleanId(tx.sharedTxId) : '',
    paidBy: tx.paidBy ? cleanId(tx.paidBy) : '',
    paidByName: tx.paidByName ? String(tx.paidByName).slice(0, 120) : '',
    updatedAt: serverTimestamp(),
  };
}

function mapSnapshotTx(docId: string, data: Record<string, unknown>): Transaction | null {
  const date = String(data.date || '');
  const val = Number(data.val);
  if (!VALID_DATE_RX.test(date) || !Number.isFinite(val)) return null;
  const rawId = Number(data.clientId);
  const numericId = Number.isFinite(rawId) && rawId > 0 ? rawId : Math.abs(hashString(docId));
  return migrateRow({
    id: numericId,
    docId,
    ownerId: String(data.ownerId || ''),
    coupleId: typeof data.coupleId === 'string' && data.coupleId ? data.coupleId : null,
    totalVal:
      typeof data.totalVal === 'number' && Number.isFinite(data.totalVal)
        ? Math.round(data.totalVal * 100) / 100
        : null,
    splitPercentage:
      typeof data.splitPercentage === 'number' && Number.isFinite(data.splitPercentage)
        ? Math.round(data.splitPercentage * 100) / 100
        : null,
    sharedTxId: typeof data.sharedTxId === 'string' && data.sharedTxId ? data.sharedTxId : null,
    paidBy: typeof data.paidBy === 'string' && data.paidBy ? data.paidBy : null,
    paidByName: typeof data.paidByName === 'string' && data.paidByName ? data.paidByName : null,
    date,
    bank: String(data.bank || ''),
    desc: String(data.desc || ''),
    cat: String(data.cat || ''),
    val: Math.round(val * 100) / 100,
    mod: (MODS.includes(data.mod as Modality) ? data.mod : '') as Modality,
    kind: (data.kind === 'fixa' || data.kind === 'variavel' ? data.kind : '') as TxKind,
    ign: Boolean(data.ign),
    orig: String(data.orig || ''),
    shareRefId: typeof data.shareRefId === 'string' && data.shareRefId ? data.shareRefId : undefined,
    sharedWith: normalizeShareInfo(data.sharedWith),
  });
}

function mapIncomingShare(docId: string, data: Record<string, unknown>): SharedExpenseRef | null {
  const date = String(data.date || '');
  if (!VALID_DATE_RX.test(date)) return null;
  const st = String(data.status || 'pending');
  const status: ShareStatus =
    st === 'accepted' || st === 'adjusted' || st === 'rejected' ? st : 'pending';
  return {
    shareId: String(data.shareId || docId),
    senderUid: String(data.senderUid || ''),
    senderEmail: String(data.senderEmail || ''),
    senderName: String(data.senderName || 'Casal'),
    targetUid: String(data.targetUid || ''),
    sourceTxDocId: String(data.sourceTxDocId || ''),
    date,
    bank: String(data.bank || ''),
    desc: String(data.desc || ''),
    cat: String(data.cat || ''),
    mod: (MODS.includes(data.mod as Modality) ? data.mod : '') as Modality,
    totalVal: Number(data.totalVal) || 0,
    senderVal: Number(data.senderVal) || 0,
    partnerVal: Number(data.partnerVal) || 0,
    status,
    importedTxId: typeof data.importedTxId === 'number' ? data.importedTxId : undefined,
  };
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return h || Date.now();
}

function canUseFirestore(uid: string, isTestMode: boolean, requireVerified = false): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  return true;
}

export async function testFinanceFirestoreConnection(): Promise<void> {
  if (!FIREBASE_CONFIGURED || !auth.currentUser) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (err) {
    if (err instanceof Error && err.message.includes('the client is offline')) {
      console.error('Verifique a conexão com o Firebase.');
    }
  }
}

export async function publishEmailLookupIndex(
  uid: string,
  email: string,
  displayName: string,
  isTestMode: boolean
): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true) || !email.trim()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const key = await hashEmailKey(email);
  if (!key) return;
  const path = `email_index/${key}`;
  try {
    const ref = doc(db, 'email_index', key);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName: (displayName || 'Usuário').slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.uid === uid && snap.data()?.displayName !== displayName) {
      await updateDoc(ref, {
        displayName: (displayName || 'Usuário').slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn(`[Painel Financeiro] Falha não-bloqueante ao indexar ${path}:`, err);
  }
}

export async function resolvePartnerByEmailOrUid(
  input: string,
  currentUid: string,
  isTestMode: boolean
): Promise<PartnerLink | null> {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;

  if (isTestMode) {
    if (trimmed.includes('@')) {
      return {
        partnerUid: 'casal-sandbox',
        partnerEmail: trimmed.toLowerCase(),
        partnerName: trimmed.split('@')[0] || 'Casal (Demo)',
      };
    }
    return {
      partnerUid: cleanId(trimmed),
      partnerEmail: '',
      partnerName: 'Casal (Demo)',
    };
  }

  if (!canUseFirestore(currentUid, isTestMode)) {
    throw new Error('Autentique-se com sua conta Google para vincular um usuário cadastrado.');
  }

  if (trimmed.includes('@')) {
    const key = await hashEmailKey(trimmed);
    const path = `email_index/${key}`;
    try {
      const snap = await getDoc(doc(db, 'email_index', key));
      if (!snap.exists()) {
        return null;
      }
      const d = snap.data();
      if (d.uid === currentUid) {
        throw new Error('Você não pode vincular seu próprio e-mail como Casal.');
      }
      return {
        partnerUid: String(d.uid),
        partnerEmail: trimmed.toLowerCase().slice(0, 254),
        partnerName: String(d.displayName || trimmed).slice(0, 120),
      };
    } catch (err) {
      if (err instanceof Error && err.message.includes('próprio')) throw err;
      handleFirestoreError(err, OperationType.GET, path);
    }
  }

  if (!VALID_ID_RX.test(trimmed)) return null;
  if (trimmed === currentUid) {
    throw new Error('Você não pode vincular seu próprio UID como Casal.');
  }
  return {
    partnerUid: trimmed,
    partnerEmail: '',
    partnerName: `Usuário (${trimmed.slice(0, 8)}...)`,
  };
}

export async function pullUserFinanceFromFirestore(
  uid: string,
  isTestMode: boolean
): Promise<{
  transactions: Transaction[];
  configs: Partial<ConfigStoreMap>;
  existingDocIds: Set<string>;
} | null> {
  if (!canUseFirestore(uid, isTestMode)) return null;

  const cfgPath = `users/${uid}/financeiro/settings/configs`;
  const txPath = `users/${uid}/financeiro/ledger/transactions`;
  try {
    const [cfgSnap, txSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'users', uid, 'financeiro', 'settings', 'configs'),
          where('ownerId', '==', uid)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'financeiro', 'ledger', 'transactions'),
          where('ownerId', '==', uid)
        )
      ),
    ]);

    const configs: Partial<ConfigStoreMap> = {};
    cfgSnap.forEach((d) => {
      const key = d.id as ConfigKey;
      const data = d.data();
      if (data && data.payload && typeof data.payload === 'object') {
        (configs as unknown as Record<string, unknown>)[key] = data.payload;
      }
    });

    const existingDocIds = new Set<string>();
    const transactions: Transaction[] = [];
    txSnap.forEach((d) => {
      existingDocIds.add(d.id);
      const parsed = mapSnapshotTx(d.id, d.data() as Record<string, unknown>);
      if (parsed) transactions.push(parsed);
    });

    return { transactions, configs, existingDocIds };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `${cfgPath} | ${txPath}`);
  }
}

export function subscribeIncomingShares(
  uid: string,
  isTestMode: boolean,
  onData: (items: SharedExpenseRef[]) => void
): Unsubscribe {
  if (!canUseFirestore(uid, isTestMode)) return () => {};
  const path = `users/${uid}/financeiro/shares/incoming`;
  return onSnapshot(
    query(
      collection(db, 'users', uid, 'financeiro', 'shares', 'incoming'),
      where('targetUid', '==', uid)
    ),
    (snap) => {
      const items: SharedExpenseRef[] = [];
      snap.forEach((d) => {
        const mapped = mapIncomingShare(d.id, d.data() as Record<string, unknown>);
        if (mapped) items.push(mapped);
      });
      items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      onData(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function upsertPunctualShareRef(
  refData: SharedExpenseRef,
  isTestMode: boolean,
  isUpdate = false
): Promise<void> {
  if (!canUseFirestore(refData.senderUid, isTestMode, true)) return;
  const targetUid = cleanId(refData.targetUid);
  const shareId = cleanId(refData.shareId);
  const path = `users/${targetUid}/financeiro/shares/incoming/${shareId}`;
  try {
    const ref = doc(db, 'users', targetUid, 'financeiro', 'shares', 'incoming', shareId);
    const payload = {
      shareId,
      senderUid: refData.senderUid,
      senderEmail: refData.senderEmail.slice(0, 254),
      senderName: refData.senderName.slice(0, 120),
      targetUid,
      sourceTxDocId: refData.sourceTxDocId.slice(0, 128),
      date: refData.date,
      bank: refData.bank.slice(0, 80),
      desc: refData.desc.slice(0, 300),
      cat: refData.cat.slice(0, 80),
      mod: MODS.includes(refData.mod) ? refData.mod : '',
      totalVal: Math.round(refData.totalVal * 100) / 100,
      senderVal: Math.round(refData.senderVal * 100) / 100,
      partnerVal: Math.round(refData.partnerVal * 100) / 100,
      status: refData.status,
      importedTxId: typeof refData.importedTxId === 'number' ? refData.importedTxId : 0,
      updatedAt: serverTimestamp(),
    };
    if (!isUpdate) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    } else {
      try {
        await updateDoc(ref, payload);
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === 'not-found') {
          await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
        } else {
          throw err;
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function respondIncomingShareRef(
  uid: string,
  shareId: string,
  patch: { status: ShareStatus; partnerVal: number; senderVal: number; importedTxId?: number },
  isTestMode: boolean
): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true)) return;
  const safeShareId = cleanId(shareId);
  const path = `users/${uid}/financeiro/shares/incoming/${safeShareId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'financeiro', 'shares', 'incoming', safeShareId), {
      status: patch.status,
      partnerVal: Math.round(patch.partnerVal * 100) / 100,
      senderVal: Math.round(patch.senderVal * 100) / 100,
      importedTxId: typeof patch.importedTxId === 'number' ? patch.importedTxId : 0,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function pushIndividualConfigToFirestore<K extends ConfigKey>(
  uid: string,
  key: K,
  value: ConfigStoreMap[K],
  isTestMode: boolean
): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true)) return;
  const path = `users/${uid}/financeiro/settings/configs/${key}`;
  try {
    const ref = doc(db, 'users', uid, 'financeiro', 'settings', 'configs', key);
    const snap = await getDoc(ref);
    const payload = sanitizeFirestoreValue(value) as Record<string, unknown>;
    if (!snap.exists()) {
      await setDoc(ref, {
        key,
        ownerId: uid,
        payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export const FIRESTORE_BATCH_LIMIT = 400;

export interface FirestoreBatchCommitEvent {
  batchIndex: number;
  totalBatches: number;
  processedOps: number;
  totalOps: number;
  committedTxIds: number[];
  deletedTxIds: number[];
}

export async function pushTransactionsBatchToFirestore(
  uid: string,
  isTestMode: boolean,
  params: {
    upsertRows: Transaction[];
    deleteIds: { id: number; docId?: string }[];
    knownDocIds: Set<string>;
    onBatchCommitted?: (event: FirestoreBatchCommitEvent) => void | Promise<void>;
  }
): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true)) return;
  const { upsertRows, deleteIds, knownDocIds, onBatchCommitted } = params;

  type BatchOp =
    | {
        kind: 'create';
        ref: ReturnType<typeof doc>;
        docKey: string;
        txId: number;
        data: ReturnType<typeof toFirestoreTxCreate>;
      }
    | {
        kind: 'update';
        ref: ReturnType<typeof doc>;
        docKey: string;
        txId: number;
        data: ReturnType<typeof toFirestoreTxUpdate>;
      }
    | {
        kind: 'delete';
        ref: ReturnType<typeof doc>;
        docKey: string;
        txId: number;
      };

  const ops: BatchOp[] = [];

  for (const r of upsertRows) {
    const docKey = txDocId(r);
    const ref = doc(db, 'users', uid, 'financeiro', 'ledger', 'transactions', docKey);
    if (knownDocIds.has(docKey)) {
      ops.push({ kind: 'update', ref, docKey, txId: r.id, data: toFirestoreTxUpdate(r) });
    } else {
      ops.push({ kind: 'create', ref, docKey, txId: r.id, data: toFirestoreTxCreate(r, uid) });
    }
  }

  for (const del of deleteIds) {
    const docKey = del.docId && VALID_ID_RX.test(del.docId) ? del.docId : `tx_${del.id}`;
    const ref = doc(db, 'users', uid, 'financeiro', 'ledger', 'transactions', docKey);
    ops.push({ kind: 'delete', ref, docKey, txId: del.id });
  }

  if (ops.length === 0) return;

  const totalOps = ops.length;
  const totalBatches = Math.ceil(totalOps / FIRESTORE_BATCH_LIMIT);
  const collectionPath = `users/${uid}/financeiro/ledger/transactions`;
  let processedOps = 0;

  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batchIndex = Math.floor(i / FIRESTORE_BATCH_LIMIT) + 1;
    const batch = writeBatch(db);

    for (const op of chunk) {
      if (op.kind === 'create') {
        batch.set(op.ref, op.data);
      } else if (op.kind === 'update') {
        batch.update(op.ref, op.data);
      } else {
        batch.delete(op.ref);
      }
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, collectionPath);
    }

    const committedTxIds: number[] = [];
    const deletedTxIds: number[] = [];
    for (const op of chunk) {
      if (op.kind === 'create') {
        knownDocIds.add(op.docKey);
        committedTxIds.push(op.txId);
      } else if (op.kind === 'update') {
        committedTxIds.push(op.txId);
      } else {
        knownDocIds.delete(op.docKey);
        deletedTxIds.push(op.txId);
      }
    }

    processedOps += chunk.length;
    if (onBatchCommitted) {
      await onBatchCommitted({
        batchIndex,
        totalBatches,
        processedOps,
        totalOps,
        committedTxIds,
        deletedTxIds,
      });
    }

    if (i + FIRESTORE_BATCH_LIMIT < ops.length) {
      await new Promise((resolve) => setTimeout(resolve, 35));
    }
  }
}

export async function clearAllUserFirestoreTxs(uid: string, isTestMode: boolean): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true)) return;
  const path = `users/${uid}/financeiro/ledger/transactions`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'financeiro', 'ledger', 'transactions'),
        where('ownerId', '==', uid)
      )
    );
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function buildShareRefPayload(params: {
  tx: Transaction;
  sender: FinanceUser;
  partner: PartnerLink;
  totalVal: number;
  myVal: number;
  partnerVal: number;
}): SharedExpenseRef {
  const { tx, sender, partner, totalVal, myVal, partnerVal } = params;
  const shareId = tx.sharedWith?.shareId || `shr_${cleanId(sender.uid).slice(0, 12)}_${tx.id}`;
  return {
    shareId,
    senderUid: sender.uid,
    senderEmail: sender.email,
    senderName: sender.displayName || sender.email || 'Casal',
    targetUid: partner.partnerUid,
    sourceTxDocId: txDocId(tx),
    date: tx.date,
    bank: tx.bank,
    desc: tx.desc,
    cat: tx.cat,
    mod: tx.mod,
    totalVal: Math.round(totalVal * 100) / 100,
    senderVal: Math.round(myVal * 100) / 100,
    partnerVal: Math.round(partnerVal * 100) / 100,
    status: 'pending',
  };
}

function mapFinanceInboxDoc(docId: string, data: Record<string, unknown>): FinanceInboxItem | null {
  const txDate = String(data.txDate || '');
  const amount = Number(data.amount);
  const desc = String(data.description || '').trim();
  if (!VALID_DATE_RX.test(txDate) || !Number.isFinite(amount) || amount <= 0 || !desc) {
    return null;
  }
  const st = String(data.status || 'pending');
  const status: FinanceInboxStatus =
    st === 'confirmed' || st === 'discarded' ? st : 'pending';
  const sharedChoice =
    data.sharedChoice === 'individual' || data.sharedChoice === 'compartilhado'
      ? data.sharedChoice
      : null;

  return {
    id: String(data.id || docId),
    ownerUid: String(data.ownerUid || ''),
    amount: Math.round(amount * 100) / 100,
    description: desc,
    txDate,
    status,
    linkedRecordId:
      typeof data.linkedRecordId === 'string' && data.linkedRecordId ? data.linkedRecordId : null,
    confirmedTxId:
      typeof data.confirmedTxId === 'number' && Number.isFinite(data.confirmedTxId)
        ? data.confirmedTxId
        : null,
    sharedChoice,
    bank: typeof data.bank === 'string' && data.bank ? data.bank : null,
    cat: typeof data.cat === 'string' && data.cat ? data.cat : null,
    createdAt: String(data.clientCreatedAt || new Date().toISOString()),
    updatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
  };
}

export function subscribeFinanceInbox(
  uid: string,
  isTestMode: boolean,
  onData: (items: FinanceInboxItem[]) => void
): Unsubscribe {
  if (!canUseFirestore(uid, isTestMode)) return () => {};
  const path = `users/${uid}/financeiro/inbox/items`;
  const q = query(collection(db, 'users', uid, 'financeiro', 'inbox', 'items'), where('ownerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const rows: FinanceInboxItem[] = [];
      snap.forEach((d) => {
        const mapped = mapFinanceInboxDoc(d.id, d.data() as Record<string, unknown>);
        if (mapped) rows.push(mapped);
      });
      rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(rows);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function upsertFinanceInboxItemFirestore(
  uid: string,
  item: FinanceInboxItem,
  isTestMode: boolean
): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true)) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const safeId = cleanId(item.id);
  const path = `users/${uid}/financeiro/inbox/items/${safeId}`;
  const ref = doc(db, 'users', uid, 'financeiro', 'inbox', 'items', safeId);
  const payload = {
    id: safeId,
    ownerUid: cleanId(uid),
    amount: Math.round(Math.abs(item.amount) * 100) / 100,
    description: (String(item.description || '').trim() || 'Gasto rápido').slice(0, 300),
    txDate: VALID_DATE_RX.test(item.txDate) ? item.txDate : new Date().toISOString().slice(0, 10),
    status: item.status === 'confirmed' || item.status === 'discarded' ? item.status : 'pending',
    linkedRecordId: item.linkedRecordId ? cleanId(item.linkedRecordId) : null,
    confirmedTxId:
      typeof item.confirmedTxId === 'number' && Number.isFinite(item.confirmedTxId)
        ? Math.round(item.confirmedTxId)
        : null,
    sharedChoice:
      item.sharedChoice === 'individual' || item.sharedChoice === 'compartilhado'
        ? item.sharedChoice
        : null,
    bank: item.bank ? String(item.bank).slice(0, 80) : null,
    cat: item.cat ? String(item.cat).slice(0, 80) : null,
    clientCreatedAt: String(item.createdAt || new Date().toISOString()).slice(0, 40),
    clientUpdatedAt: String(item.updatedAt || new Date().toISOString()).slice(0, 40),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, ownerUid: _ownerUid, clientCreatedAt: _cca, ...mutableFields } = payload;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFinanceInboxItemFirestore(
  uid: string,
  itemId: string,
  isTestMode: boolean
): Promise<void> {
  if (!canUseFirestore(uid, isTestMode, true)) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const safeId = cleanId(itemId);
  const path = `users/${uid}/financeiro/inbox/items/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'financeiro', 'inbox', 'items', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export { Timestamp };
