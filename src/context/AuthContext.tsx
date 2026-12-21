import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  authPersistenceReady,
  db,
  FIREBASE_CONFIGURED,
  formatUnauthorizedDomainMessage,
  googleLoginProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { localRepo } from '../db/indexedDb';
import { clearSandboxFinanceStore } from '../services/financeService';
import { geminiKeyStorageName, setActiveGeminiKeyUid } from '../services/geminiKey';
import { clearWorkspaceAccessToken } from '../services/googleAuth';
import type { ModuleId, UserModulePermissions, UserProfileDoc, UserRole } from '../types/anotai';
import {
  ALL_ANOTAI_MODULES,
  DEFAULT_STANDARD_PERMISSIONS,
  hasAnotaiCoreAccess,
  isBetaTesterProfile,
  isBootstrapAdminEmail,
  isLocalPreviewEnvironment,
  isSandboxSessionActive,
  isValidPermissionsObject,
  permissionsToLegacyRoleAndModules,
  resolveCoupleModeEnabled,
  resolvePermissionsForProfile,
  SANDBOX_TEST_UID,
  sanitizeModulesForRole,
  setSandboxSessionActive,
} from '../utils/rbac';

const PROFILE_CACHE_PREFIX = 'anotai_rbac_profile_v1_';
const LAST_UID_STORAGE_KEY = 'anotai_last_uid';
const SANDBOX_COUPLE_MODE_KEY = 'anotai_sandbox_couple_mode_v1';

function readSandboxCoupleMode(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SANDBOX_COUPLE_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSandboxCoupleMode(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SANDBOX_COUPLE_MODE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

const SANDBOX_USER: AuthUserSummary = {
  uid: SANDBOX_TEST_UID,
  email: 'preview@anotai.local',
  displayName: 'Preview Local',
  emailVerified: false,
  photoURL: null,
};

const SANDBOX_PROFILE: UserProfileDoc = {
  ownerUid: SANDBOX_TEST_UID,
  email: 'preview@anotai.local',
  displayName: 'Preview Local',
  role: 'admin',
  modules: [...ALL_ANOTAI_MODULES],
  isAdmin: true,
  permissions: { ...DEFAULT_STANDARD_PERMISSIONS, betaTester: true },
  coupleModeEnabled: false,
  lastDeviceId: '',
  lastDeviceLabel: 'Este dispositivo',
  schemaVersion: 7,
  lastSyncedClientAt: '',
};

function profileCacheKey(uid: string): string {
  return `${PROFILE_CACHE_PREFIX}${uid}`;
}

function readCachedProfile(uid: string): UserProfileDoc | null {
  try {
    const raw = localStorage.getItem(profileCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfileDoc>;
    if (
      parsed &&
      parsed.ownerUid === uid &&
      (parsed.role === 'admin' || parsed.role === 'finance_only')
    ) {
      const cachedIsAdmin = typeof parsed.isAdmin === 'boolean' ? parsed.isAdmin : false;
      const cachedPermissions = resolvePermissionsForProfile({
        role: parsed.role,
        modules: parsed.modules,
        permissions: parsed.permissions,
        isAdmin: cachedIsAdmin,
      });
      return {
        ownerUid: uid,
        email: typeof parsed.email === 'string' ? parsed.email : '',
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : 'Conta pessoal',
        role: parsed.role,
        modules: sanitizeModulesForRole(parsed.role, parsed.modules),
        isAdmin: cachedIsAdmin,
        permissions: cachedPermissions,
        coupleId: typeof parsed.coupleId === 'string' ? parsed.coupleId : '',
        coupleModeEnabled: resolveCoupleModeEnabled({
          coupleModeEnabled:
            typeof parsed.coupleModeEnabled === 'boolean' ? parsed.coupleModeEnabled : undefined,
          coupleId: typeof parsed.coupleId === 'string' ? parsed.coupleId : '',
        }),
        username: typeof parsed.username === 'string' ? parsed.username : undefined,
        lastDeviceId: typeof parsed.lastDeviceId === 'string' ? parsed.lastDeviceId : '',
        lastDeviceLabel:
          typeof parsed.lastDeviceLabel === 'string' ? parsed.lastDeviceLabel : 'Este dispositivo',
        schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 7,
        lastSyncedClientAt:
          typeof parsed.lastSyncedClientAt === 'string' ? parsed.lastSyncedClientAt : '',
      };
    }
  } catch {
    // ignore cache parse errors
  }
  return null;
}

function writeCachedProfile(profile: UserProfileDoc): void {
  try {
    localStorage.setItem(profileCacheKey(profile.ownerUid), JSON.stringify(profile));
    localStorage.setItem(LAST_UID_STORAGE_KEY, profile.ownerUid);
  } catch {
    // ignore storage errors
  }
}

function clearCachedProfile(uid: string): void {
  try {
    localStorage.removeItem(profileCacheKey(uid));
    localStorage.removeItem(LAST_UID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function isOfflineNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code).toLowerCase() : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message).toLowerCase() : '';
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout') ||
    msg.includes('timed out')
  );
}

async function withSoftTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => {
          reject(new Error('Firestore request timeout (client offline fallback)'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  }
}

function friendlyAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'A janela de login foi fechada antes da conclusão. Tente novamente quando quiser.';
  }
  if (code === 'auth/popup-blocked') {
    return 'O navegador bloqueou a janela de login. Permita pop-ups para este endereço e tente novamente.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Sem conexão com a internet para autenticar. Conecte-se no primeiro acesso para vincular sua conta.';
  }
  if (code === 'auth/unauthorized-domain') {
    return formatUnauthorizedDomainMessage();
  }
  return 'Não foi possível concluir o login com Google agora. Tente novamente em instantes.';
}

export interface AuthUserSummary {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  photoURL: string | null;
}

interface AuthContextValue {
  firebaseConfigured: boolean;
  authReady: boolean;
  isTestMode: boolean;
  canUseLocalPreview: boolean;
  user: AuthUserSummary | null;
  userProfile: UserProfileDoc | null;
  profileReady: boolean;
  isAdmin: boolean;
  isBetaTester: boolean;
  hasAnotaiAccess: boolean;
  isFinanceOnly: boolean;
  coupleModeEnabled: boolean;
  setCoupleModeEnabled: (enabled: boolean) => Promise<void>;
  authLoading: boolean;
  authError: string;
  clearAuthError: () => void;
  enterTestMode: () => void;
  exitTestMode: () => Promise<void>;
  signInWithGoogle: () => Promise<boolean>;
  signOutAccount: () => Promise<void>;
  refreshUserProfile: () => Promise<UserProfileDoc | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapFirebaseUser(u: User): AuthUserSummary {
  return {
    uid: u.uid,
    email: u.email ?? '',
    displayName: u.displayName ?? u.email ?? 'Conta pessoal',
    emailVerified: Boolean(u.emailVerified),
    photoURL: u.photoURL ?? null,
  };
}

function buildFallbackProfile(user: AuthUserSummary): UserProfileDoc {
  const bootstrapAdmin = isBootstrapAdminEmail(user.email, user.emailVerified);
  const permissions: UserModulePermissions = {
    ...DEFAULT_STANDARD_PERMISSIONS,
    betaTester: bootstrapAdmin,
  };
  const { role, modules } = permissionsToLegacyRoleAndModules(permissions);
  return {
    ownerUid: user.uid,
    email: user.email,
    displayName: user.displayName.slice(0, 120),
    role,
    modules,
    isAdmin: bootstrapAdmin,
    permissions,
    coupleId: '',
    coupleModeEnabled: false,
    lastDeviceId: '',
    lastDeviceLabel: 'Este dispositivo',
    schemaVersion: 7,
    lastSyncedClientAt: '',
  };
}

async function resolveAndSyncUserProfile(userSummary: AuthUserSummary): Promise<UserProfileDoc> {
  const cached = readCachedProfile(userSummary.uid);
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

  if (!FIREBASE_CONFIGURED || !isOnline) {
    const offlineProfile = cached ?? buildFallbackProfile(userSummary);
    writeCachedProfile(offlineProfile);
    return offlineProfile;
  }

  const profilePath = `users/${userSummary.uid}`;
  const profileRef = doc(db, 'users', userSummary.uid);

  try {
    const snap = await withSoftTimeout(getDoc(profileRef), 6000);
    const bootstrapAdmin = isBootstrapAdminEmail(userSummary.email, userSummary.emailVerified);
    const safeDisplayName = (userSummary.displayName || 'Conta pessoal').slice(0, 120);
    const safeEmail = (userSummary.email || '').trim().slice(0, 254);

    if (!snap.exists()) {
      const permissions: UserModulePermissions = {
        ...DEFAULT_STANDARD_PERMISSIONS,
        betaTester: bootstrapAdmin,
      };
      const { role: defaultRole, modules } = permissionsToLegacyRoleAndModules(permissions);
      const nowClientIso = new Date().toISOString();
      if (userSummary.emailVerified) {
        try {
          await withSoftTimeout(
            setDoc(profileRef, {
              ownerUid: userSummary.uid,
              email: safeEmail,
              displayName: safeDisplayName,
              role: defaultRole,
              modules,
              isAdmin: bootstrapAdmin,
              permissions,
              coupleModeEnabled: false,
              lastDeviceId: '',
              lastDeviceLabel: 'Este dispositivo',
              schemaVersion: 7,
              lastSyncedClientAt: nowClientIso,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
            5000
          );
        } catch (writeErr) {
          if (!isOfflineNetworkError(writeErr)) {
            console.warn('[Anotaí] Falha não-bloqueante ao criar users/{uid}:', writeErr);
          }
        }
      }
      const created: UserProfileDoc = {
        ownerUid: userSummary.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        role: defaultRole,
        modules,
        isAdmin: bootstrapAdmin,
        permissions,
        coupleModeEnabled: false,
        lastDeviceId: '',
        lastDeviceLabel: 'Este dispositivo',
        schemaVersion: 7,
        lastSyncedClientAt: nowClientIso,
      };
      writeCachedProfile(created);
      return created;
    }

    const data = snap.data();
    const rawRole = data.role;
    const hasValidRole = rawRole === 'admin' || rawRole === 'finance_only';
    const hasExplicitIsAdmin = typeof data.isAdmin === 'boolean';
    const hasExplicitPermissions = isValidPermissionsObject(data.permissions);

    const resolvedIsAdmin = bootstrapAdmin
      ? true
      : hasExplicitIsAdmin
        ? Boolean(data.isAdmin)
        : false;

    const resolvedPermissions: UserModulePermissions = bootstrapAdmin
      ? {
          ...DEFAULT_STANDARD_PERMISSIONS,
          betaTester:
            hasExplicitPermissions && typeof data.permissions.betaTester === 'boolean'
              ? Boolean(data.permissions.betaTester)
              : true,
        }
      : resolvePermissionsForProfile({
          role: hasValidRole ? (rawRole as UserRole) : 'admin',
          modules: Array.isArray(data.modules) ? (data.modules as string[]) : undefined,
          permissions: hasExplicitPermissions ? (data.permissions as UserModulePermissions) : null,
          isAdmin: resolvedIsAdmin,
        });

    const derived = permissionsToLegacyRoleAndModules(resolvedPermissions);
    const resolvedRole: UserRole = hasValidRole ? (rawRole as UserRole) : derived.role;
    const resolvedModules: ModuleId[] =
      hasExplicitPermissions
        ? derived.modules
        : sanitizeModulesForRole(resolvedRole, data.modules);

    // One-time legacy migration when existing root doc lacks role/modules/email/isAdmin/permissions (non-blocking)
    const needsBootstrapBetaInit =
      bootstrapAdmin && (!hasExplicitPermissions || typeof data.permissions?.betaTester !== 'boolean');
    if (
      (!hasValidRole ||
        !data.email ||
        !Array.isArray(data.modules) ||
        !hasExplicitIsAdmin ||
        !hasExplicitPermissions ||
        needsBootstrapBetaInit ||
        (bootstrapAdmin && data.isAdmin !== true)) &&
      userSummary.emailVerified
    ) {
      try {
        await withSoftTimeout(
          updateDoc(profileRef, {
            email: safeEmail || String(data.email ?? ''),
            role: resolvedRole,
            modules: resolvedModules,
            isAdmin: resolvedIsAdmin,
            permissions: resolvedPermissions,
            updatedAt: serverTimestamp(),
          }),
          5000
        );
      } catch (upgradeErr) {
        if (!isOfflineNetworkError(upgradeErr)) {
          console.warn('[Anotaí] Falha não-bloqueante ao migrar users/{uid}:', upgradeErr);
        }
      }
    }

    const loaded: UserProfileDoc = {
      ownerUid: userSummary.uid,
      email: typeof data.email === 'string' && data.email ? data.email : safeEmail,
      displayName:
        typeof data.displayName === 'string' && data.displayName
          ? data.displayName
          : safeDisplayName,
      role: resolvedRole,
      modules: resolvedModules,
      isAdmin: resolvedIsAdmin,
      permissions: resolvedPermissions,
      coupleId: typeof data.coupleId === 'string' ? data.coupleId : '',
      coupleModeEnabled: resolveCoupleModeEnabled({
        coupleModeEnabled:
          typeof data.coupleModeEnabled === 'boolean' ? data.coupleModeEnabled : undefined,
        coupleId: typeof data.coupleId === 'string' ? data.coupleId : '',
      }),
      username: typeof data.username === 'string' ? data.username : undefined,
      lastDeviceId: typeof data.lastDeviceId === 'string' ? data.lastDeviceId : '',
      lastDeviceLabel:
        typeof data.lastDeviceLabel === 'string' && data.lastDeviceLabel
          ? data.lastDeviceLabel
          : 'Este dispositivo',
      schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : 7,
      lastSyncedClientAt:
        typeof data.lastSyncedClientAt === 'string' ? data.lastSyncedClientAt : '',
    };
    writeCachedProfile(loaded);
    return loaded;
  } catch (err) {
    if (!isOfflineNetworkError(err)) {
      console.warn(`[Anotaí] Fallback local para ${profilePath}:`, err);
    }
    const fallbackProfile = cached ?? buildFallbackProfile(userSummary);
    writeCachedProfile(fallbackProfile);
    return fallbackProfile;
  }
}

function clearSandboxLocalStorageKeys(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(`anotai_sidebar_featured_v1_${SANDBOX_TEST_UID}`);
    localStorage.removeItem(`anotai_last_cloud_sync_${SANDBOX_TEST_UID}`);
    localStorage.removeItem(`${PROFILE_CACHE_PREFIX}${SANDBOX_TEST_UID}`);
    localStorage.removeItem(geminiKeyStorageName(SANDBOX_TEST_UID));
  } catch {
    // ignore storage errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const canUseLocalPreview = isLocalPreviewEnvironment();
  const initialTestMode = canUseLocalPreview && isSandboxSessionActive();
  const [isTestMode, setIsTestMode] = useState<boolean>(initialTestMode);
  const [authReady, setAuthReady] = useState(!FIREBASE_CONFIGURED || initialTestMode);
  const [user, setUser] = useState<AuthUserSummary | null>(initialTestMode ? SANDBOX_USER : null);
  const [userProfile, setUserProfile] = useState<UserProfileDoc | null>(
    initialTestMode ? { ...SANDBOX_PROFILE, coupleModeEnabled: readSandboxCoupleMode() } : null
  );
  const [profileReady, setProfileReady] = useState(!FIREBASE_CONFIGURED || initialTestMode);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    setActiveGeminiKeyUid(user?.uid ?? null);
  }, [user?.uid]);

  useEffect(() => {
    if (isTestMode) {
      setUser(SANDBOX_USER);
      setUserProfile({ ...SANDBOX_PROFILE, coupleModeEnabled: readSandboxCoupleMode() });
      setProfileReady(true);
      setAuthReady(true);
      return;
    }

    if (!FIREBASE_CONFIGURED) {
      setAuthReady(true);
      setProfileReady(true);
      return;
    }

    let active = true;
    let unsubscribe: (() => void) | undefined;

    void authPersistenceReady.then(() => {
      if (!active || isSandboxSessionActive()) return;
      unsubscribe = onAuthStateChanged(
        auth,
        (fbUser) => {
          if (!active || isSandboxSessionActive()) return;
          if (!fbUser) {
            setUser(null);
            setUserProfile(null);
            setProfileReady(true);
            setAuthReady(true);
            return;
          }

          const summary = mapFirebaseUser(fbUser);
          setUser(summary);
          try {
            localStorage.setItem(LAST_UID_STORAGE_KEY, summary.uid);
          } catch {
            // ignore storage errors
          }

          // Boot cache-first when profile is already cached, refreshing Firestore in background
          const cached = readCachedProfile(summary.uid);
          if (cached) {
            setUserProfile(cached);
            setProfileReady(true);
            setAuthReady(true);
          } else {
            setProfileReady(false);
            setAuthReady(true);
          }

          void resolveAndSyncUserProfile(summary).then((resolved) => {
            if (!active || isSandboxSessionActive()) return;
            setUserProfile(resolved);
            setProfileReady(true);
          });
        },
        () => {
          if (!active) return;
          setProfileReady(true);
          setAuthReady(true);
        }
      );
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, [isTestMode]);

  const enterTestMode = useCallback(() => {
    if (!isLocalPreviewEnvironment()) return;
    setAuthError('');
    setSandboxSessionActive(true);
    setIsTestMode(true);
    setActiveGeminiKeyUid(SANDBOX_USER.uid);
    setUser(SANDBOX_USER);
    setUserProfile({ ...SANDBOX_PROFILE, coupleModeEnabled: readSandboxCoupleMode() });
    setProfileReady(true);
    setAuthReady(true);
  }, []);

  const exitTestMode = useCallback(async (): Promise<void> => {
    setAuthError('');
    setSandboxSessionActive(false);
    clearSandboxFinanceStore();
    clearSandboxLocalStorageKeys();
    setActiveGeminiKeyUid(null);
    await localRepo.clearSandboxDatabase();
    setIsTestMode(false);
    setUser(null);
    setUserProfile(null);
    setProfileReady(true);
    setAuthReady(true);
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    if (!FIREBASE_CONFIGURED) {
      setAuthError('A autenticação em nuvem não está configurada neste ambiente.');
      return false;
    }
    setSandboxSessionActive(false);
    setIsTestMode(false);
    setAuthError('');
    setAuthLoading(true);
    try {
      await authPersistenceReady;
      const result = await signInWithPopup(auth, googleLoginProvider);
      const summary = mapFirebaseUser(result.user);
      setUser(summary);
      setProfileReady(false);
      const resolved = await resolveAndSyncUserProfile(summary);
      setUserProfile(resolved);
      setProfileReady(true);
      return true;
    } catch (err) {
      setAuthError(friendlyAuthError(err));
      return false;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const signOutAccount = useCallback(async (): Promise<void> => {
    if (isTestMode || isSandboxSessionActive()) {
      await exitTestMode();
      return;
    }
    const activeUid = user?.uid ?? auth.currentUser?.uid ?? null;
    setAuthError('');
    clearWorkspaceAccessToken();
    if (activeUid) {
      clearCachedProfile(activeUid);
    }
    try {
      await signOut(auth);
    } catch {
      // Keep local logout clean even if offline
    }
    setActiveGeminiKeyUid(null);
    setUser(null);
    setUserProfile(null);
    setProfileReady(true);
  }, [exitTestMode, isTestMode, user?.uid]);

  const refreshUserProfile = useCallback(async (): Promise<UserProfileDoc | null> => {
    if (isTestMode || isSandboxSessionActive()) {
      const next = { ...SANDBOX_PROFILE, coupleModeEnabled: readSandboxCoupleMode() };
      setUserProfile(next);
      return next;
    }
    if (!user) return null;
    const resolved = await resolveAndSyncUserProfile(user);
    setUserProfile(resolved);
    setProfileReady(true);
    return resolved;
  }, [isTestMode, user]);

  const setCoupleModeEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      if (isTestMode || isSandboxSessionActive()) {
        writeSandboxCoupleMode(enabled);
        setUserProfile((prev) => ({
          ...(prev ?? SANDBOX_PROFILE),
          coupleModeEnabled: enabled,
        }));
        return;
      }
      if (!user) return;
      setUserProfile((prev) => {
        if (!prev) return prev;
        const next: UserProfileDoc = { ...prev, coupleModeEnabled: enabled };
        writeCachedProfile(next);
        return next;
      });
      if (!FIREBASE_CONFIGURED) return;
      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!isOnline) return;
      try {
        await withSoftTimeout(
          updateDoc(doc(db, 'users', user.uid), {
            coupleModeEnabled: enabled,
            updatedAt: serverTimestamp(),
          }),
          6000
        );
      } catch (err) {
        if (!isOfflineNetworkError(err)) {
          console.warn('[Anotaí] Falha ao salvar coupleModeEnabled em users/{uid}:', err);
        }
      }
    },
    [isTestMode, user]
  );

  const clearAuthError = useCallback(() => setAuthError(''), []);

  const isAdmin = Boolean(userProfile?.isAdmin === true);
  const isBetaTester = Boolean(userProfile && isBetaTesterProfile(userProfile));
  const hasAnotaiAccess = hasAnotaiCoreAccess(userProfile);
  const isFinanceOnly = Boolean(userProfile) && !hasAnotaiAccess;
  const coupleModeEnabled = resolveCoupleModeEnabled(userProfile);

  return (
    <AuthContext.Provider
      value={{
        firebaseConfigured: FIREBASE_CONFIGURED,
        authReady,
        isTestMode,
        canUseLocalPreview,
        user,
        userProfile,
        profileReady,
        isAdmin,
        isBetaTester,
        hasAnotaiAccess,
        isFinanceOnly,
        coupleModeEnabled,
        setCoupleModeEnabled,
        authLoading,
        authError,
        clearAuthError,
        enterTestMode,
        exitTestMode,
        signInWithGoogle,
        signOutAccount,
        refreshUserProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider.');
  }
  return ctx;
}
