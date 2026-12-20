import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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
import type { PartnerLink } from '../modules/financeiro/types/finance';
import {
  linkPartnerAccountStandalone,
  unlinkPartnerAccountStandalone,
} from '../modules/financeiro/services/unifiedFinanceSync';
import type {
  ResolvedInviteUser,
  SharedPersonContact,
  SharedSpace,
  SharedSpaceType,
} from '../types/sharedSpaces';
import { lookupUserByUsername, validateUsername } from './usernameService';

const SPACES_QUERY_LIMIT = 100;
const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const INVITE_CODE_RX = /^ANT-[A-Z0-9]{6,10}$/;
const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SANDBOX_SPACES_KEY_PREFIX = 'anotai_shared_spaces_sandbox_v1_';
const CONTACT_EMAIL_CACHE_PREFIX = 'anotai_contact_emails_v1_';
export const SHARED_SPACES_CHANGED_EVENT = 'anotai:shared-spaces-changed';

export const GROUP_NAME_SUGGESTIONS = ['Viagem', 'Churrasco', 'Casa'] as const;

export function sanitizeSpaceId(raw: string, prefix = 'spc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned && VALID_ID_RX.test(cleaned)) return cleaned;
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeInviteCode(raw: string): string {
  const compact = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  if (!compact) return '';
  if (compact.startsWith('ANT-')) return compact.slice(0, 14);
  if (/^[A-Z0-9]{6,10}$/.test(compact)) return `ANT-${compact}`;
  return compact;
}

export function isValidInviteCode(raw: string): boolean {
  return INVITE_CODE_RX.test(normalizeInviteCode(raw));
}

export function buildDeterministicInviteCode(uid: string): string {
  const cleanUid = String(uid || 'guest').trim();
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < cleanUid.length; i++) {
    const code = cleanUid.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  let suffix = '';
  let state = ((h1 >>> 0) ^ (h2 >>> 0)) >>> 0;
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[state % alphabet.length];
    state = Math.imul(state ^ (state >>> 7) ^ (i * 31), 0x45d9f3b) >>> 0;
  }
  return `ANT-${suffix}`;
}

export function buildDeterministicFriendSpaceId(uidA: string, uidB: string): string {
  const [first, second] = [sanitizeSpaceId(uidA, 'u'), sanitizeSpaceId(uidB, 'u')].sort();
  return sanitizeSpaceId(`frd_${first.slice(0, 24)}_${second.slice(0, 24)}`, 'frd');
}

export function buildDeterministicCoupleSpaceId(coupleId: string): string {
  return sanitizeSpaceId(`cpl_${coupleId}`, 'cpl');
}

export function buildGroupSpaceId(): string {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeSpaceId(`grp_${stamp}_${rand}`, 'grp');
}

function normalizeMemberIds(ids: string[]): string[] {
  const unique = Array.from(
    new Set(
      ids
        .map((id) => String(id || '').trim())
        .filter((id) => VALID_ID_RX.test(id))
    )
  );
  return unique.slice(0, 50);
}

function normalizeMemberNames(
  raw: unknown,
  allowedIds: string[]
): Record<string, string> {
  const allowed = new Set(allowedIds);
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!allowed.has(k) || !VALID_ID_RX.test(k)) continue;
      const clean = String(v || '').trim().slice(0, 80);
      if (clean) out[k] = clean;
    }
  }
  return out;
}

function timestampToIso(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim()) return value.slice(0, 40);
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function normalizeSharedSpace(id: string, data: Record<string, unknown>): SharedSpace | null {
  const safeId = sanitizeSpaceId(String(data.id || id), 'spc');
  const rawType = String(data.type || '');
  const type: SharedSpaceType =
    rawType === 'couple' || rawType === 'friend' || rawType === 'group' ? rawType : 'group';
  const name = String(data.name || '').trim().slice(0, 120);
  const createdBy = String(data.createdBy || '').trim();
  const memberIds = normalizeMemberIds(
    Array.isArray(data.memberIds) ? (data.memberIds as string[]) : []
  );
  if (!name || !VALID_ID_RX.test(createdBy) || memberIds.length === 0) return null;

  const nowIso = new Date().toISOString();
  const clientCreatedAt = timestampToIso(data.clientCreatedAt, nowIso);
  const clientUpdatedAt = timestampToIso(data.clientUpdatedAt, clientCreatedAt);
  const legacyCoupleId =
    typeof data.legacyCoupleId === 'string' && VALID_ID_RX.test(data.legacyCoupleId)
      ? data.legacyCoupleId
      : undefined;
  const inviteCode =
    typeof data.inviteCode === 'string' && data.inviteCode.trim()
      ? normalizeInviteCode(data.inviteCode).slice(0, 32)
      : undefined;

  return {
    id: safeId,
    memberIds,
    type,
    name,
    createdBy,
    memberNames: normalizeMemberNames(data.memberNames, memberIds),
    ...(legacyCoupleId ? { legacyCoupleId } : {}),
    ...(inviteCode ? { inviteCode } : {}),
    clientCreatedAt,
    clientUpdatedAt,
    createdAt: timestampToIso(data.createdAt, clientCreatedAt),
    updatedAt: timestampToIso(data.updatedAt, clientUpdatedAt),
  };
}

export function deriveContactsFromSpaces(
  spaces: SharedSpace[],
  currentUid: string,
  partnerLink: PartnerLink | null,
  emailCache: Record<string, string> = {}
): SharedPersonContact[] {
  const map = new Map<string, SharedPersonContact>();
  const partnerUid = partnerLink?.partnerUid?.trim() || '';

  const ensureContact = (uid: string, displayName?: string, friendSpaceId?: string) => {
    if (!uid || uid === currentUid || !VALID_ID_RX.test(uid)) return;
    const prev = map.get(uid);
    const resolvedName =
      displayName?.trim() ||
      prev?.displayName ||
      (uid === partnerUid ? partnerLink?.partnerName : '') ||
      `Contato (${uid.slice(0, 6)})`;
    const resolvedEmail =
      prev?.email ||
      emailCache[uid] ||
      (uid === partnerUid ? partnerLink?.partnerEmail : undefined) ||
      undefined;
    map.set(uid, {
      uid,
      displayName: resolvedName.slice(0, 80),
      ...(resolvedEmail ? { email: resolvedEmail } : {}),
      ...(friendSpaceId ? { friendSpaceId } : prev?.friendSpaceId ? { friendSpaceId: prev.friendSpaceId } : {}),
      isCouplePartner: uid === partnerUid,
    });
  };

  if (partnerUid) {
    ensureContact(partnerUid, partnerLink?.partnerName);
  }

  for (const space of spaces) {
    for (const memberUid of space.memberIds) {
      if (memberUid === currentUid) continue;
      ensureContact(
        memberUid,
        space.memberNames[memberUid],
        space.type === 'friend' ? space.id : undefined
      );
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isCouplePartner !== b.isCouplePartner) return a.isCouplePartner ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, 'pt-BR');
  });
}

function readContactEmailCache(uid: string): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${CONTACT_EMAIL_CACHE_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export function getCachedContactEmails(uid: string): Record<string, string> {
  return readContactEmailCache(uid);
}

function cacheContactEmail(ownerUid: string, targetUid: string, email: string): void {
  if (typeof window === 'undefined' || !email.trim()) return;
  try {
    const next = { ...readContactEmailCache(ownerUid), [targetUid]: email.trim().toLowerCase() };
    window.localStorage.setItem(`${CONTACT_EMAIL_CACHE_PREFIX}${ownerUid}`, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function sandboxKey(uid: string): string {
  return `${SANDBOX_SPACES_KEY_PREFIX}${uid}`;
}

export function readSandboxSpaces(uid: string): SharedSpace[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(sandboxKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const row = item as Record<string, unknown>;
        return normalizeSharedSpace(String(row.id || ''), row);
      })
      .filter((s): s is SharedSpace => Boolean(s));
  } catch {
    return [];
  }
}

function writeSandboxSpaces(uid: string, spaces: SharedSpace[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(sandboxKey(uid), JSON.stringify(spaces));
    window.dispatchEvent(new Event(SHARED_SPACES_CHANGED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

function canUseCloudSpaces(uid: string, isTestMode: boolean, requireVerified = false): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

async function sha256Hex(input: string): Promise<string> {
  const normalized = input.trim().toLowerCase();
  if (!normalized || typeof crypto === 'undefined' || !crypto.subtle) return '';
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function publishMyInviteCode(
  uid: string,
  displayName: string,
  isTestMode: boolean
): Promise<string> {
  const code = buildDeterministicInviteCode(uid);
  if (!canUseCloudSpaces(uid, isTestMode, true)) return code;
  const path = `space_invites/${code}`;
  try {
    const ref = doc(db, 'space_invites', code);
    const snap = await getDoc(ref);
    const safeName = (displayName.trim() || 'Usuário').slice(0, 120);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName: safeName,
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.uid === uid && snap.data()?.displayName !== safeName) {
      await updateDoc(ref, {
        displayName: safeName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn(`[Pessoas & Grupos] Falha não-bloqueante ao publicar ${path}:`, err);
  }
  return code;
}

export async function resolveFriendByEmailOrInviteCode(params: {
  input: string;
  currentUid: string;
  fallbackName?: string;
  isTestMode: boolean;
}): Promise<ResolvedInviteUser | null> {
  const raw = String(params.input || '').trim();
  if (!raw) return null;

  // Direct @username lookup (works in both sandbox and Firestore via getDoc on usernames/{username})
  const looksLikeEmail = EMAIL_RX.test(raw);
  const looksLikeLegacyCode = INVITE_CODE_RX.test(normalizeInviteCode(raw));
  if (!looksLikeEmail && !looksLikeLegacyCode) {
    const check = validateUsername(raw);
    if (check.valid) {
      const byUsername = await lookupUserByUsername({
        rawUsername: check.normalized,
        currentUid: params.currentUid,
        isTestMode: params.isTestMode,
      });
      if (byUsername) {
        return {
          uid: byUsername.uid,
          displayName: (params.fallbackName?.trim() || byUsername.displayName).slice(0, 80),
        };
      }
      if (raw.startsWith('@')) {
        return null;
      }
    }
  }

  if (params.isTestMode) {
    if (EMAIL_RX.test(raw)) {
      const lower = raw.toLowerCase();
      const base = lower.split('@')[0].replace(/[^a-zA-Z0-9]/g, '').slice(0, 16) || 'amigo';
      const uid = sanitizeSpaceId(`amigo_${base}`, 'amigo');
      return {
        uid,
        displayName: (params.fallbackName?.trim() || base).slice(0, 80),
        email: lower,
      };
    }
    const code = normalizeInviteCode(raw);
    if (INVITE_CODE_RX.test(code)) {
      const suffix = code.replace('ANT-', '').toLowerCase();
      return {
        uid: sanitizeSpaceId(`conv_${suffix}`, 'conv'),
        displayName: (params.fallbackName?.trim() || `Amigo (${code})`).slice(0, 80),
        inviteCode: code,
      };
    }
    if (VALID_ID_RX.test(raw)) {
      if (raw === params.currentUid) {
        throw new Error('Você não pode adicionar sua própria conta.');
      }
      return {
        uid: raw,
        displayName: (params.fallbackName?.trim() || `Amigo (${raw.slice(0, 6)})`).slice(0, 80),
      };
    }
    return null;
  }

  if (!canUseCloudSpaces(params.currentUid, params.isTestMode, false)) {
    throw new Error('Entre com sua conta Google para buscar amigos cadastrados.');
  }

  if (EMAIL_RX.test(raw)) {
    const key = await sha256Hex(raw);
    if (!key) return null;
    const path = `email_index/${key}`;
    try {
      const snap = await getDoc(doc(db, 'email_index', key));
      if (!snap.exists()) return null;
      const d = snap.data();
      const foundUid = String(d.uid || '').trim();
      if (!VALID_ID_RX.test(foundUid)) return null;
      if (foundUid === params.currentUid) {
        throw new Error('Você não pode adicionar seu próprio e-mail.');
      }
      return {
        uid: foundUid,
        displayName: (params.fallbackName?.trim() || String(d.displayName || raw.split('@')[0])).slice(0, 80),
        email: raw.toLowerCase().slice(0, 254),
      };
    } catch (err) {
      if (err instanceof Error && err.message.includes('próprio')) throw err;
      handleFirestoreError(err, OperationType.GET, path);
    }
  }

  const normalizedCode = normalizeInviteCode(raw);
  if (INVITE_CODE_RX.test(normalizedCode)) {
    const path = `space_invites/${normalizedCode}`;
    try {
      const snap = await getDoc(doc(db, 'space_invites', normalizedCode));
      if (!snap.exists()) return null;
      const d = snap.data();
      const foundUid = String(d.uid || '').trim();
      if (!VALID_ID_RX.test(foundUid)) return null;
      if (foundUid === params.currentUid) {
        throw new Error('Você não pode adicionar seu próprio código de convite.');
      }
      return {
        uid: foundUid,
        displayName: (params.fallbackName?.trim() || String(d.displayName || `Amigo (${normalizedCode})`)).slice(0, 80),
        inviteCode: normalizedCode,
      };
    } catch (err) {
      if (err instanceof Error && err.message.includes('próprio')) throw err;
      handleFirestoreError(err, OperationType.GET, path);
    }
  }

  if (VALID_ID_RX.test(raw)) {
    if (raw === params.currentUid) {
      throw new Error('Você não pode adicionar seu próprio UID.');
    }
    return {
      uid: raw,
      displayName: (params.fallbackName?.trim() || `Contato (${raw.slice(0, 8)})`).slice(0, 80),
    };
  }

  return null;
}

export function subscribeSharedSpaces(params: {
  uid: string;
  isTestMode: boolean;
  onSpaces: (spaces: SharedSpace[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  const { uid, isTestMode, onSpaces, onError } = params;
  if (!uid) {
    onSpaces([]);
    return () => {};
  }

  if (isTestMode || !FIREBASE_CONFIGURED) {
    const emit = () => onSpaces(readSandboxSpaces(uid));
    emit();
    const onChange = () => emit();
    window.addEventListener(SHARED_SPACES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(SHARED_SPACES_CHANGED_EVENT, onChange);
  }

  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    onSpaces([]);
    return () => {};
  }

  const path = 'shared_spaces';
  const q = query(
    collection(db, path),
    where('memberIds', 'array-contains', uid),
    limit(SPACES_QUERY_LIMIT)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => normalizeSharedSpace(d.id, d.data() as Record<string, unknown>))
        .filter((s): s is SharedSpace => Boolean(s))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onSpaces(list);
    },
    (error) => {
      if (onError) {
        onError(error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        console.warn('[Pessoas & Grupos] Erro no listener em tempo real:', wrapped);
      }
    }
  );
}

function buildFirestoreWritePayload(space: SharedSpace, isCreate: boolean): Record<string, unknown> {
  const memberIds = normalizeMemberIds(space.memberIds);
  const memberNames = normalizeMemberNames(space.memberNames, memberIds);
  const base: Record<string, unknown> = {
    name: space.name.trim().slice(0, 120),
    memberIds,
    memberNames,
    clientUpdatedAt: space.clientUpdatedAt.slice(0, 40),
    updatedAt: serverTimestamp(),
  };
  if (space.legacyCoupleId && VALID_ID_RX.test(space.legacyCoupleId)) {
    base.legacyCoupleId = space.legacyCoupleId;
  }
  if (space.inviteCode) {
    base.inviteCode = normalizeInviteCode(space.inviteCode).slice(0, 32);
  }
  if (isCreate) {
    return {
      ...base,
      id: space.id,
      type: space.type,
      createdBy: space.createdBy,
      clientCreatedAt: space.clientCreatedAt.slice(0, 40),
      createdAt: serverTimestamp(),
    };
  }
  return base;
}

export async function addFriendSpace(params: {
  currentUid: string;
  currentDisplayName: string;
  input: string;
  customName?: string;
  isTestMode: boolean;
}): Promise<{ space: SharedSpace; resolved: ResolvedInviteUser }> {
  const resolved = await resolveFriendByEmailOrInviteCode({
    input: params.input,
    currentUid: params.currentUid,
    fallbackName: params.customName,
    isTestMode: params.isTestMode,
  });
  if (!resolved) {
    throw new Error(
      'Usuário não encontrado. Confira o @username (ou e-mail) e peça para seu amigo salvar um @username no Perfil.'
    );
  }

  if (resolved.email) {
    cacheContactEmail(params.currentUid, resolved.uid, resolved.email);
  }

  const nowIso = new Date().toISOString();
  const id = buildDeterministicFriendSpaceId(params.currentUid, resolved.uid);
  const memberIds = normalizeMemberIds([params.currentUid, resolved.uid]);
  const memberNames = normalizeMemberNames(
    {
      [params.currentUid]: params.currentDisplayName || 'Você',
      [resolved.uid]: resolved.displayName,
    },
    memberIds
  );

  const space: SharedSpace = {
    id,
    memberIds,
    type: 'friend',
    name: resolved.displayName.slice(0, 120),
    createdBy: params.currentUid,
    memberNames,
    ...(resolved.inviteCode ? { inviteCode: resolved.inviteCode } : {}),
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (params.isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandboxSpaces(params.currentUid);
    const idx = existing.findIndex((s) => s.id === id);
    const next = idx >= 0
      ? existing.map((s) => (s.id === id ? { ...s, ...space, createdBy: s.createdBy, createdAt: s.createdAt } : s))
      : [space, ...existing];
    writeSandboxSpaces(params.currentUid, next);
    return { space: next.find((s) => s.id === id) || space, resolved };
  }

  if (!canUseCloudSpaces(params.currentUid, params.isTestMode, true)) {
    throw new Error('Verifique sua conta Google e conexão para adicionar amigos na nuvem.');
  }

  const path = `shared_spaces/${id}`;
  try {
    const ref = doc(db, 'shared_spaces', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildFirestoreWritePayload(space, true));
    } else {
      await updateDoc(ref, buildFirestoreWritePayload(space, false));
    }
    return { space, resolved };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncCoupleSpaceMirror(params: {
  currentUid: string;
  currentDisplayName: string;
  partner: PartnerLink;
  legacyCoupleId: string;
  isTestMode: boolean;
}): Promise<SharedSpace> {
  const nowIso = new Date().toISOString();
  const baseId = params.legacyCoupleId
    ? buildDeterministicCoupleSpaceId(params.legacyCoupleId)
    : buildDeterministicCoupleSpaceId(
        [params.currentUid, params.partner.partnerUid]
          .map((id) => sanitizeSpaceId(id, 'u').slice(0, 24))
          .sort()
          .join('_')
      );
  const memberIds = normalizeMemberIds([params.currentUid, params.partner.partnerUid]);
  const memberNames = normalizeMemberNames(
    {
      [params.currentUid]: params.currentDisplayName || 'Você',
      [params.partner.partnerUid]: params.partner.partnerName || 'Parceiro(a)',
    },
    memberIds
  );

  if (params.partner.partnerEmail) {
    cacheContactEmail(params.currentUid, params.partner.partnerUid, params.partner.partnerEmail);
  }

  const space: SharedSpace = {
    id: baseId,
    memberIds,
    type: 'couple',
    name: `Casal · ${params.partner.partnerName || 'Parceiro(a)'}`.slice(0, 120),
    createdBy: params.currentUid,
    memberNames,
    ...(params.legacyCoupleId && VALID_ID_RX.test(params.legacyCoupleId)
      ? { legacyCoupleId: params.legacyCoupleId }
      : {}),
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (params.isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandboxSpaces(params.currentUid);
    const others = existing.filter((s) => s.type !== 'couple' || s.id === baseId);
    const idx = others.findIndex((s) => s.id === baseId);
    const next =
      idx >= 0
        ? others.map((s) =>
            s.id === baseId ? { ...s, ...space, createdBy: s.createdBy, createdAt: s.createdAt } : s
          )
        : [space, ...others];
    writeSandboxSpaces(params.currentUid, next);
    return next.find((s) => s.id === baseId) || space;
  }

  if (!canUseCloudSpaces(params.currentUid, params.isTestMode, true)) {
    return space;
  }

  const path = `shared_spaces/${baseId}`;
  try {
    const ref = doc(db, 'shared_spaces', baseId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildFirestoreWritePayload(space, true));
    } else {
      await updateDoc(ref, buildFirestoreWritePayload(space, false));
    }
  } catch (err) {
    console.warn(`[Pessoas & Grupos] Espelho do casal em ${path} pendente:`, err);
  }
  return space;
}

export async function designateCouplePartner(params: {
  currentUid: string;
  currentDisplayName: string;
  contact: SharedPersonContact;
  existingCoupleId?: string;
  isTestMode: boolean;
}): Promise<PartnerLink> {
  const identifier = params.contact.email?.trim() || params.contact.uid;
  const resolved = await linkPartnerAccountStandalone(
    params.currentUid,
    identifier,
    params.isTestMode
  );
  const partner: PartnerLink = {
    partnerUid: params.contact.uid || resolved.partnerUid,
    partnerEmail: params.contact.email || resolved.partnerEmail,
    partnerName: params.contact.displayName || resolved.partnerName,
  };
  await syncCoupleSpaceMirror({
    currentUid: params.currentUid,
    currentDisplayName: params.currentDisplayName,
    partner,
    legacyCoupleId: params.existingCoupleId || '',
    isTestMode: params.isTestMode,
  });
  return partner;
}

export async function clearCouplePartnerDesignation(params: {
  currentUid: string;
  isTestMode: boolean;
}): Promise<void> {
  await unlinkPartnerAccountStandalone(params.currentUid, params.isTestMode);
}

export async function createOrUpdateGroupSpace(params: {
  currentUid: string;
  currentDisplayName: string;
  existingSpace?: SharedSpace;
  name: string;
  selectedContacts: SharedPersonContact[];
  isTestMode: boolean;
}): Promise<SharedSpace> {
  const cleanName = params.name.trim().slice(0, 120);
  if (!cleanName) {
    throw new Error('Informe um nome para o grupo.');
  }
  if (params.selectedContacts.length === 0) {
    throw new Error('Selecione pelo menos um amigo para participar do grupo.');
  }

  const nowIso = new Date().toISOString();
  const isCreate = !params.existingSpace;
  const id = params.existingSpace?.id || buildGroupSpaceId();
  const memberIds = normalizeMemberIds([
    params.existingSpace?.createdBy || params.currentUid,
    params.currentUid,
    ...params.selectedContacts.map((c) => c.uid),
  ]);
  const namesInput: Record<string, string> = {
    ...(params.existingSpace?.memberNames || {}),
    [params.currentUid]: params.currentDisplayName || 'Você',
  };
  for (const c of params.selectedContacts) {
    namesInput[c.uid] = c.displayName;
  }

  const space: SharedSpace = {
    id,
    memberIds,
    type: 'group',
    name: cleanName,
    createdBy: params.existingSpace?.createdBy || params.currentUid,
    memberNames: normalizeMemberNames(namesInput, memberIds),
    clientCreatedAt: params.existingSpace?.clientCreatedAt || nowIso,
    clientUpdatedAt: nowIso,
    createdAt: params.existingSpace?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  if (params.isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandboxSpaces(params.currentUid);
    const next = isCreate
      ? [space, ...existing]
      : existing.map((s) => (s.id === id ? space : s));
    writeSandboxSpaces(params.currentUid, next);
    return space;
  }

  if (!canUseCloudSpaces(params.currentUid, params.isTestMode, true)) {
    throw new Error('Verifique sua conta Google e conexão para salvar grupos na nuvem.');
  }

  const path = `shared_spaces/${id}`;
  try {
    const ref = doc(db, 'shared_spaces', id);
    if (isCreate) {
      await setDoc(ref, buildFirestoreWritePayload(space, true));
    } else {
      await updateDoc(ref, buildFirestoreWritePayload(space, false));
    }
    return space;
  } catch (err) {
    handleFirestoreError(err, isCreate ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeSharedSpace(params: {
  currentUid: string;
  space: SharedSpace;
  isTestMode: boolean;
}): Promise<void> {
  const { currentUid, space, isTestMode } = params;
  if (isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandboxSpaces(currentUid);
    writeSandboxSpaces(
      currentUid,
      existing.filter((s) => s.id !== space.id)
    );
    return;
  }

  if (!canUseCloudSpaces(currentUid, isTestMode, true)) {
    throw new Error('Verifique sua conta Google e conexão para remover este vínculo.');
  }

  const path = `shared_spaces/${space.id}`;
  try {
    const ref = doc(db, 'shared_spaces', space.id);
    if (space.createdBy === currentUid) {
      await deleteDoc(ref);
    } else {
      const remaining = space.memberIds.filter((id) => id !== currentUid);
      const nextNames = { ...space.memberNames };
      delete nextNames[currentUid];
      await updateDoc(ref, {
        memberIds: remaining,
        memberNames: nextNames,
        clientUpdatedAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
