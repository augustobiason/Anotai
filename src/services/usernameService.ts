import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_CONFIGURED,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';

export const USERNAME_RX = /^[a-z0-9._]{3,30}$/;
const SANDBOX_USERNAMES_KEY = 'anotai_sandbox_usernames_v1';
const LOCAL_USERNAME_CACHE_PREFIX = 'anotai_my_username_v1_';

export interface UsernameValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export interface UsernameLookupResult {
  uid: string;
  username: string;
  displayName: string;
  photoURL: string | null;
}

/** Strips leading "@", trims whitespace, and lowercases. */
export function normalizeUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

/** Validates lowercase letters, numbers, dot, or underscore (3–30 chars, no spaces). */
export function validateUsername(raw: string): UsernameValidationResult {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { valid: false, normalized, error: 'Informe um username.' };
  }
  if (/\s/.test(normalized)) {
    return { valid: false, normalized, error: 'O username não pode conter espaços.' };
  }
  if (normalized.length < 3) {
    return { valid: false, normalized, error: 'Use pelo menos 3 caracteres.' };
  }
  if (normalized.length > 30) {
    return { valid: false, normalized, error: 'Use no máximo 30 caracteres.' };
  }
  if (!USERNAME_RX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Use apenas letras minúsculas, números, ponto (.) ou underline (_).',
    };
  }
  return { valid: true, normalized };
}

function readCachedUsername(uid: string): string {
  if (typeof window === 'undefined' || !uid) return '';
  try {
    return normalizeUsername(window.localStorage.getItem(`${LOCAL_USERNAME_CACHE_PREFIX}${uid}`) || '');
  } catch {
    return '';
  }
}

function writeCachedUsername(uid: string, username: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const clean = normalizeUsername(username);
    if (clean) {
      window.localStorage.setItem(`${LOCAL_USERNAME_CACHE_PREFIX}${uid}`, clean);
    } else {
      window.localStorage.removeItem(`${LOCAL_USERNAME_CACHE_PREFIX}${uid}`);
    }
  } catch {
    // ignore storage errors
  }
}

type SandboxUsernameMap = Record<string, UsernameLookupResult>;

function readSandboxUsernameMap(): SandboxUsernameMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SANDBOX_USERNAMES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as SandboxUsernameMap;
  } catch {
    return {};
  }
}

function writeSandboxUsernameMap(map: SandboxUsernameMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SANDBOX_USERNAMES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export async function loadMyUsername(uid: string, isTestMode: boolean): Promise<string> {
  if (!uid) return '';
  if (isTestMode || !FIREBASE_CONFIGURED) {
    const map = readSandboxUsernameMap();
    const entry = Object.values(map).find((item) => item.uid === uid);
    return entry?.username || readCachedUsername(uid);
  }
  const cached = readCachedUsername(uid);
  if (!auth.currentUser || auth.currentUser.uid !== uid) return cached;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) {
      const fromDoc = normalizeUsername(String(snap.data()?.username || ''));
      if (fromDoc) {
        writeCachedUsername(uid, fromDoc);
        return fromDoc;
      }
    }
  } catch {
    // non-blocking fallback to cache
  }
  return cached;
}

export async function claimUsername(params: {
  uid: string;
  displayName: string;
  photoURL?: string | null;
  nextUsername: string;
  previousUsername?: string;
  isTestMode: boolean;
}): Promise<string> {
  const check = validateUsername(params.nextUsername);
  if (!check.valid) {
    throw new Error(check.error || 'Username inválido.');
  }
  const normalized = check.normalized;
  const previous = normalizeUsername(params.previousUsername || '');
  const safeName = (params.displayName.trim() || 'Usuário').slice(0, 120);
  const safePhoto =
    params.photoURL && params.photoURL.trim()
      ? params.photoURL.trim().slice(0, 1024)
      : null;

  if (params.isTestMode || !FIREBASE_CONFIGURED) {
    const map = readSandboxUsernameMap();
    const existing = map[normalized];
    if (existing && existing.uid !== params.uid) {
      throw new Error('Este username já está em uso.');
    }
    if (previous && previous !== normalized && map[previous]?.uid === params.uid) {
      delete map[previous];
    }
    map[normalized] = {
      uid: params.uid,
      username: normalized,
      displayName: safeName,
      photoURL: safePhoto,
    };
    writeSandboxUsernameMap(map);
    writeCachedUsername(params.uid, normalized);
    return normalized;
  }

  if (!auth.currentUser || auth.currentUser.uid !== params.uid) {
    throw new Error('Entre com sua conta Google para salvar seu username.');
  }

  const targetPath = `usernames/${normalized}`;
  try {
    const targetRef = doc(db, 'usernames', normalized);
    const snap = await getDoc(targetRef);
    if (snap.exists() && String(snap.data()?.uid || '') !== params.uid) {
      throw new Error('Este username já está em uso.');
    }

    const payload: Record<string, unknown> = {
      uid: params.uid,
      displayName: safeName,
      updatedAt: serverTimestamp(),
    };
    if (safePhoto) {
      payload.photoURL = safePhoto;
    }

    if (snap.exists()) {
      await updateDoc(targetRef, payload);
    } else {
      await setDoc(targetRef, payload);
    }

    // Remove previous username owned by the same user when renamed
    if (previous && previous !== normalized && USERNAME_RX.test(previous)) {
      try {
        const oldRef = doc(db, 'usernames', previous);
        const oldSnap = await getDoc(oldRef);
        if (oldSnap.exists() && String(oldSnap.data()?.uid || '') === params.uid) {
          await deleteDoc(oldRef);
        }
      } catch (cleanupErr) {
        console.warn(`[Username] Falha não-bloqueante ao remover @${previous}:`, cleanupErr);
      }
    }

    // Persist username inside users/{uid}
    try {
      await updateDoc(doc(db, 'users', params.uid), {
        username: normalized,
        updatedAt: serverTimestamp(),
      });
    } catch (userErr) {
      console.warn(`[Username] Falha não-bloqueante ao atualizar users/${params.uid}:`, userErr);
    }

    writeCachedUsername(params.uid, normalized);
    return normalized;
  } catch (err) {
    if (err instanceof Error && err.message.includes('já está em uso')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, targetPath);
  }
}

export async function lookupUserByUsername(params: {
  rawUsername: string;
  currentUid: string;
  isTestMode: boolean;
}): Promise<UsernameLookupResult | null> {
  const check = validateUsername(params.rawUsername);
  if (!check.valid) return null;
  const normalized = check.normalized;

  if (params.isTestMode || !FIREBASE_CONFIGURED) {
    const map = readSandboxUsernameMap();
    const found = map[normalized];
    if (found) {
      if (found.uid === params.currentUid) {
        throw new Error('Você não pode adicionar seu próprio @username.');
      }
      return found;
    }
    // In sandbox mode, allow testing friend lookup with any valid @username
    const safeUid = `usr_${normalized.replace(/[^a-z0-9]/g, '_').slice(0, 24)}`;
    return {
      uid: safeUid,
      username: normalized,
      displayName: `@${normalized}`,
      photoURL: null,
    };
  }

  if (!auth.currentUser || auth.currentUser.uid !== params.currentUid) {
    throw new Error('Entre com sua conta Google para buscar amigos por @username.');
  }

  const path = `usernames/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', normalized));
    if (!snap.exists()) return null;
    const data = snap.data();
    const foundUid = String(data.uid || '').trim();
    if (!foundUid) return null;
    if (foundUid === params.currentUid) {
      throw new Error('Você não pode adicionar seu próprio @username.');
    }
    return {
      uid: foundUid,
      username: normalized,
      displayName: String(data.displayName || `@${normalized}`).slice(0, 120),
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('próprio')) throw err;
    handleFirestoreError(err, OperationType.GET, path);
  }
}
