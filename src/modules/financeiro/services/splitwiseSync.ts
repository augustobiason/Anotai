import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_CONFIGURED,
  handleFirestoreError,
  OperationType,
} from '../../../lib/firebase';
import {
  roundCents,
  type SpaceExpense,
  type SpaceExpenseKind,
  type SpaceParticipantShare,
  type SpacePayerShare,
  type SpaceRecurrence,
  type SpaceSplitMode,
} from '../utils/splitwise';

const EXPENSES_QUERY_LIMIT = 300;
const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const SANDBOX_EXPENSES_PREFIX = 'anotai_space_expenses_sandbox_v1_';
export const SPACE_EXPENSES_CHANGED_EVENT = 'anotai:space-expenses-changed';

function sanitizeId(raw: string, prefix = 'exp'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned && VALID_ID_RX.test(cleaned)) return cleaned;
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function buildExpenseId(kind: SpaceExpenseKind = 'expense'): string {
  const prefix = kind === 'settlement' ? 'stl' : 'exp';
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeId(`${prefix}_${stamp}_${rand}`, prefix);
}

function timestampToIso(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim()) return value.slice(0, 40);
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizePayers(raw: unknown): SpacePayerShare[] {
  if (!Array.isArray(raw)) return [];
  const out: SpacePayerShare[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const uid = String(row.uid || '').trim();
    const amount = roundCents(Number(row.amount || 0));
    if (VALID_ID_RX.test(uid) && amount > 0) {
      out.push({ uid, amount });
    }
  }
  return out.slice(0, 50);
}

function normalizeParticipants(raw: unknown): SpaceParticipantShare[] {
  if (!Array.isArray(raw)) return [];
  const out: SpaceParticipantShare[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const uid = String(row.uid || '').trim();
    const shareValue = roundCents(Number(row.shareValue ?? 0));
    const owedAmount = roundCents(Number(row.owedAmount ?? 0));
    if (VALID_ID_RX.test(uid) && owedAmount >= 0) {
      out.push({ uid, shareValue, owedAmount });
    }
  }
  return out.slice(0, 50);
}

export function normalizeSpaceExpense(
  docId: string,
  spaceId: string,
  data: Record<string, unknown>
): SpaceExpense | null {
  const id = sanitizeId(String(data.id || docId), 'exp');
  const resolvedSpaceId = sanitizeId(String(data.spaceId || spaceId), 'spc');
  const kind: SpaceExpenseKind = data.kind === 'settlement' ? 'settlement' : 'expense';
  const title = String(data.title || '').trim().slice(0, 160);
  const amount = roundCents(Number(data.amount || 0));
  const rawDate = String(data.date || '').trim();
  const date = DATE_RX.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10);
  const category = String(data.category || (kind === 'settlement' ? 'Acerto' : 'Geral'))
    .trim()
    .slice(0, 60);
  const note = String(data.note || '').trim().slice(0, 500);
  const rawRec = String(data.recurrence || 'none');
  const recurrence: SpaceRecurrence =
    rawRec === 'weekly' || rawRec === 'monthly' || rawRec === 'yearly' ? rawRec : 'none';
  const rawMode = String(data.splitMode || 'equal');
  const splitMode: SpaceSplitMode =
    rawMode === 'percentage' || rawMode === 'exact' || rawMode === 'shares' ? rawMode : 'equal';
  const payers = normalizePayers(data.payers);
  const participants = normalizeParticipants(data.participants);
  const createdBy = String(data.createdBy || '').trim();
  const deletedAt =
    typeof data.deletedAt === 'number' && Number.isFinite(data.deletedAt) ? data.deletedAt : null;

  if (!title || amount <= 0 || !VALID_ID_RX.test(createdBy) || payers.length === 0 || participants.length === 0) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const clientCreatedAt = timestampToIso(data.clientCreatedAt, nowIso);
  const clientUpdatedAt = timestampToIso(data.clientUpdatedAt, clientCreatedAt);

  return {
    id,
    spaceId: resolvedSpaceId,
    kind,
    title,
    amount,
    date,
    category: category || 'Geral',
    note,
    recurrence,
    splitMode,
    payers,
    participants,
    createdBy,
    deletedAt,
    clientCreatedAt,
    clientUpdatedAt,
    createdAt: timestampToIso(data.createdAt, clientCreatedAt),
    updatedAt: timestampToIso(data.updatedAt, clientUpdatedAt),
  };
}

function sandboxKey(spaceId: string): string {
  return `${SANDBOX_EXPENSES_PREFIX}${spaceId}`;
}

function readSandboxExpenses(spaceId: string): SpaceExpense[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(sandboxKey(spaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) =>
        row && typeof row === 'object'
          ? normalizeSpaceExpense(String((row as Record<string, unknown>).id || ''), spaceId, row as Record<string, unknown>)
          : null
      )
      .filter((e): e is SpaceExpense => Boolean(e));
  } catch {
    return [];
  }
}

function writeSandboxExpenses(spaceId: string, expenses: SpaceExpense[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(sandboxKey(spaceId), JSON.stringify(expenses));
    window.dispatchEvent(new CustomEvent(SPACE_EXPENSES_CHANGED_EVENT, { detail: { spaceId } }));
  } catch {
    // ignore quota errors
  }
}

function sortExpensesDesc(list: SpaceExpense[]): SpaceExpense[] {
  return [...list].sort(
    (a, b) => b.date.localeCompare(a.date) || b.clientUpdatedAt.localeCompare(a.clientUpdatedAt)
  );
}

function canUseCloud(uid: string, spaceId: string, isTestMode: boolean, requireVerified = false): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid) || !spaceId || !VALID_ID_RX.test(spaceId)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

export function subscribeSpaceExpenses(params: {
  spaceId: string;
  uid: string;
  isTestMode: boolean;
  includeDeleted?: boolean;
  onExpenses: (expenses: SpaceExpense[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  const { spaceId, uid, isTestMode, includeDeleted = false, onExpenses, onError } = params;
  if (!spaceId || !uid) {
    onExpenses([]);
    return () => {};
  }

  if (isTestMode || !FIREBASE_CONFIGURED) {
    const emit = () => {
      const all = readSandboxExpenses(spaceId);
      const filtered = includeDeleted ? all : all.filter((e) => e.deletedAt === null);
      onExpenses(sortExpensesDesc(filtered));
    };
    emit();
    const handler = () => emit();
    window.addEventListener(SPACE_EXPENSES_CHANGED_EVENT, handler);
    return () => window.removeEventListener(SPACE_EXPENSES_CHANGED_EVENT, handler);
  }

  if (!auth.currentUser || auth.currentUser.uid !== uid || !VALID_ID_RX.test(spaceId)) {
    onExpenses([]);
    return () => {};
  }

  const path = `shared_spaces/${spaceId}/expenses`;
  const q = query(collection(db, 'shared_spaces', spaceId, 'expenses'), limit(EXPENSES_QUERY_LIMIT));

  return onSnapshot(
    q,
    (snapshot) => {
      const all = snapshot.docs
        .map((d) => normalizeSpaceExpense(d.id, spaceId, d.data() as Record<string, unknown>))
        .filter((e): e is SpaceExpense => Boolean(e));
      const filtered = includeDeleted ? all : all.filter((e) => e.deletedAt === null);
      onExpenses(sortExpensesDesc(filtered));
    },
    (error) => {
      if (onError) {
        onError(error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        console.warn('[Splitwise] Erro no listener de despesas:', wrapped);
      }
    }
  );
}

export async function upsertSpaceExpense(params: {
  spaceId: string;
  uid: string;
  isTestMode: boolean;
  expense: Omit<SpaceExpense, 'id' | 'spaceId' | 'createdBy' | 'deletedAt' | 'clientCreatedAt' | 'clientUpdatedAt' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    createdBy?: string;
    clientCreatedAt?: string;
  };
}): Promise<SpaceExpense> {
  const { spaceId, uid, isTestMode, expense } = params;
  const nowIso = new Date().toISOString();
  const id = expense.id ? sanitizeId(expense.id, 'exp') : buildExpenseId(expense.kind);

  const normalized: SpaceExpense = {
    id,
    spaceId,
    kind: expense.kind === 'settlement' ? 'settlement' : 'expense',
    title: expense.title.trim().slice(0, 160),
    amount: roundCents(expense.amount),
    date: DATE_RX.test(expense.date) ? expense.date : nowIso.slice(0, 10),
    category: (expense.category.trim() || (expense.kind === 'settlement' ? 'Acerto' : 'Geral')).slice(0, 60),
    note: (expense.note || '').trim().slice(0, 500),
    recurrence: expense.recurrence,
    splitMode: expense.splitMode,
    payers: expense.payers.map((p) => ({ uid: p.uid, amount: roundCents(p.amount) })),
    participants: expense.participants.map((p) => ({
      uid: p.uid,
      shareValue: roundCents(p.shareValue),
      owedAmount: roundCents(p.owedAmount),
    })),
    createdBy: expense.createdBy && VALID_ID_RX.test(expense.createdBy) ? expense.createdBy : uid,
    deletedAt: null,
    clientCreatedAt: (expense.clientCreatedAt || nowIso).slice(0, 40),
    clientUpdatedAt: nowIso,
    createdAt: expense.clientCreatedAt || nowIso,
    updatedAt: nowIso,
  };

  if (isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandboxExpenses(spaceId);
    const idx = existing.findIndex((e) => e.id === id);
    const next =
      idx >= 0
        ? existing.map((e) =>
            e.id === id
              ? { ...normalized, createdBy: e.createdBy, clientCreatedAt: e.clientCreatedAt, createdAt: e.createdAt }
              : e
          )
        : [normalized, ...existing];
    writeSandboxExpenses(spaceId, next);
    return next.find((e) => e.id === id) || normalized;
  }

  if (!canUseCloud(uid, spaceId, isTestMode, true)) {
    throw new Error('Verifique sua conta Google e conexão para salvar despesas compartilhadas.');
  }

  const path = `shared_spaces/${spaceId}/expenses/${id}`;
  const ref = doc(db, 'shared_spaces', spaceId, 'expenses', id);
  try {
    const snap = await getDoc(ref);
    const mutableFields = {
      kind: normalized.kind,
      title: normalized.title,
      amount: normalized.amount,
      date: normalized.date,
      category: normalized.category,
      note: normalized.note,
      recurrence: normalized.recurrence,
      splitMode: normalized.splitMode,
      payers: normalized.payers,
      participants: normalized.participants,
      deletedAt: null,
      clientUpdatedAt: normalized.clientUpdatedAt,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        ...mutableFields,
        id: normalized.id,
        spaceId: normalized.spaceId,
        createdBy: uid,
        clientCreatedAt: normalized.clientCreatedAt,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, mutableFields);
    }
    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function softDeleteSpaceExpense(params: {
  spaceId: string;
  uid: string;
  expenseId: string;
  isTestMode: boolean;
}): Promise<void> {
  const { spaceId, uid, expenseId, isTestMode } = params;
  const deletedAt = Date.now();
  const nowIso = new Date(deletedAt).toISOString();

  if (isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandboxExpenses(spaceId);
    writeSandboxExpenses(
      spaceId,
      existing.map((e) =>
        e.id === expenseId ? { ...e, deletedAt, clientUpdatedAt: nowIso, updatedAt: nowIso } : e
      )
    );
    return;
  }

  if (!canUseCloud(uid, spaceId, isTestMode, true)) {
    throw new Error('Verifique sua conta Google e conexão para excluir esta despesa.');
  }

  const path = `shared_spaces/${spaceId}/expenses/${expenseId}`;
  try {
    await updateDoc(doc(db, 'shared_spaces', spaceId, 'expenses', expenseId), {
      deletedAt,
      clientUpdatedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordSpaceSettlement(params: {
  spaceId: string;
  uid: string;
  isTestMode: boolean;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  amount: number;
  date: string;
  note?: string;
}): Promise<SpaceExpense> {
  const amt = roundCents(params.amount);
  if (amt <= 0) {
    throw new Error('Informe um valor de acerto maior que R$ 0,00.');
  }
  if (!params.fromUid || !params.toUid || params.fromUid === params.toUid) {
    throw new Error('Escolha dois participantes diferentes para o acerto.');
  }

  return upsertSpaceExpense({
    spaceId: params.spaceId,
    uid: params.uid,
    isTestMode: params.isTestMode,
    expense: {
      kind: 'settlement',
      title: `Acerto: ${params.fromName} → ${params.toName}`.slice(0, 160),
      amount: amt,
      date: params.date,
      category: 'Acerto',
      note: (params.note || '').trim().slice(0, 500),
      recurrence: 'none',
      splitMode: 'exact',
      payers: [{ uid: params.fromUid, amount: amt }],
      participants: [{ uid: params.toUid, shareValue: amt, owedAmount: amt }],
    },
  });
}
