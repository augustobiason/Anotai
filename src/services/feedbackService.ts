import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type DocumentData,
} from 'firebase/firestore';
import { db, FIREBASE_CONFIGURED, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AppFeedbackItem, AppFeedbackStatus, AppFeedbackType } from '../types/anotai';
import { createId } from '../utils/format';
import { isSandboxSessionActive } from '../utils/rbac';

const FEEDBACK_COLLECTION = 'app_feedback';
const FEEDBACK_QUERY_LIMIT = 120;
const SANDBOX_FEEDBACK_KEY = 'anotai_sandbox_feedback_v1';

const VALID_TYPES = new Set<AppFeedbackType>(['improvement', 'bug', 'idea']);
const VALID_STATUSES = new Set<AppFeedbackStatus>(['pending', 'accepted', 'done', 'dismissed']);

const sandboxListeners = new Set<() => void>();

function notifySandboxListeners(): void {
  for (const fn of sandboxListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

function readSandboxFeedback(): AppFeedbackItem[] {
  try {
    const raw = window.localStorage.getItem(SANDBOX_FEEDBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AppFeedbackItem[]) : [];
  } catch {
    return [];
  }
}

function writeSandboxFeedback(items: AppFeedbackItem[]): void {
  try {
    window.localStorage.setItem(SANDBOX_FEEDBACK_KEY, JSON.stringify(items.slice(0, 100)));
  } catch {
    // ignore storage errors
  }
  notifySandboxListeners();
}

function normalizeSafeId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned || createId('fb');
}

function timestampToIso(val: unknown, fallbackIso: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallbackIso;
    }
  }
  if (typeof val === 'string' && val) return val;
  return fallbackIso;
}

function deserializeFeedback(docId: string, data: DocumentData): AppFeedbackItem {
  const rawType = String(data.type ?? 'improvement') as AppFeedbackType;
  const rawStatus = String(data.status ?? 'pending') as AppFeedbackStatus;
  const clientCreatedAt =
    typeof data.clientCreatedAt === 'string' && data.clientCreatedAt
      ? data.clientCreatedAt
      : new Date().toISOString();
  return {
    id: String(data.id ?? docId),
    uid: String(data.uid ?? ''),
    userName: String(data.userName ?? 'Usuário').slice(0, 120),
    username: String(data.username ?? '').slice(0, 30),
    type: VALID_TYPES.has(rawType) ? rawType : 'improvement',
    message: String(data.message ?? '').slice(0, 2000),
    route: String(data.route ?? '/').slice(0, 200),
    contextLabel: String(data.contextLabel ?? 'Anotaí').slice(0, 200),
    deviceInfo: String(data.deviceInfo ?? 'Desktop').slice(0, 100),
    status: VALID_STATUSES.has(rawStatus) ? rawStatus : 'pending',
    clientCreatedAt,
    createdAtIso: timestampToIso(data.createdAt, clientCreatedAt),
  };
}

export interface SubmitAppFeedbackInput {
  uid: string;
  userName: string;
  username?: string;
  type: AppFeedbackType;
  message: string;
  route: string;
  contextLabel: string;
  deviceInfo: string;
  isTestMode?: boolean;
}

export async function submitAppFeedback(input: SubmitAppFeedbackInput): Promise<AppFeedbackItem> {
  const trimmedMessage = input.message.trim().slice(0, 2000);
  if (trimmedMessage.length < 3) {
    throw new Error('Descreva sua sugestão ou relato com pelo menos 3 caracteres.');
  }
  const safeUid = normalizeSafeId(input.uid);
  const feedbackId = normalizeSafeId(createId('fb'));
  const safeUserName = (input.userName || 'Usuário').trim().slice(0, 120) || 'Usuário';
  const safeUsername = (input.username || '').trim().toLowerCase().replace(/^@/, '').slice(0, 30);
  const safeType: AppFeedbackType = VALID_TYPES.has(input.type) ? input.type : 'improvement';
  const safeRoute = (input.route || '/').trim().slice(0, 200) || '/';
  const safeContextLabel = (input.contextLabel || 'Anotaí').trim().slice(0, 200) || 'Anotaí';
  const safeDeviceInfo = (input.deviceInfo || 'Desktop').trim().slice(0, 100) || 'Desktop';
  const clientCreatedAt = new Date().toISOString();

  const item: AppFeedbackItem = {
    id: feedbackId,
    uid: safeUid,
    userName: safeUserName,
    username: safeUsername,
    type: safeType,
    message: trimmedMessage,
    route: safeRoute,
    contextLabel: safeContextLabel,
    deviceInfo: safeDeviceInfo,
    status: 'pending',
    clientCreatedAt,
    createdAtIso: clientCreatedAt,
  };

  if (input.isTestMode || isSandboxSessionActive()) {
    const current = readSandboxFeedback();
    writeSandboxFeedback([item, ...current]);
    return item;
  }

  if (!FIREBASE_CONFIGURED) {
    throw new Error('Firebase não configurado para envio de relatórios.');
  }

  const path = `${FEEDBACK_COLLECTION}/${feedbackId}`;
  try {
    await setDoc(doc(db, FEEDBACK_COLLECTION, feedbackId), {
      id: feedbackId,
      uid: safeUid,
      userName: safeUserName,
      username: safeUsername,
      type: safeType,
      message: trimmedMessage,
      route: safeRoute,
      contextLabel: safeContextLabel,
      deviceInfo: safeDeviceInfo,
      status: 'pending',
      clientCreatedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return item;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeAppFeedbackForAdmin(
  isTestMode: boolean,
  onData: (items: AppFeedbackItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (isTestMode || isSandboxSessionActive()) {
    const emit = () => {
      const list = readSandboxFeedback().sort((a, b) =>
        b.createdAtIso.localeCompare(a.createdAtIso)
      );
      onData(list);
    };
    emit();
    sandboxListeners.add(emit);
    return () => {
      sandboxListeners.delete(emit);
    };
  }

  if (!FIREBASE_CONFIGURED) {
    onData([]);
    return () => undefined;
  }

  const q = query(
    collection(db, FEEDBACK_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(FEEDBACK_QUERY_LIMIT)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => deserializeFeedback(d.id, d.data()));
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, FEEDBACK_COLLECTION);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );
}

export async function updateAppFeedbackStatus(
  feedbackId: string,
  status: AppFeedbackStatus,
  isTestMode?: boolean
): Promise<void> {
  if (!VALID_STATUSES.has(status)) {
    throw new Error('Status de triagem inválido.');
  }
  const safeId = normalizeSafeId(feedbackId);
  if (isTestMode || isSandboxSessionActive()) {
    const next = readSandboxFeedback().map((item) =>
      item.id === safeId ? { ...item, status } : item
    );
    writeSandboxFeedback(next);
    return;
  }

  const path = `${FEEDBACK_COLLECTION}/${safeId}`;
  try {
    await updateDoc(doc(db, FEEDBACK_COLLECTION, safeId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAppFeedbackItem(
  feedbackId: string,
  isTestMode?: boolean
): Promise<void> {
  const safeId = normalizeSafeId(feedbackId);
  if (isTestMode || isSandboxSessionActive()) {
    const next = readSandboxFeedback().filter((item) => item.id !== safeId);
    writeSandboxFeedback(next);
    return;
  }

  const path = `${FEEDBACK_COLLECTION}/${safeId}`;
  try {
    await deleteDoc(doc(db, FEEDBACK_COLLECTION, safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
