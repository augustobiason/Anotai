import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import bundledFirebaseConfig from '../../firebase-applet-config.json';
import { auth } from '../lib/firebase';

/**
 * Minimum least-privilege Google Workspace scopes provisioned for Anotaí & Financeiro.
 * Note: calendar.readonly enables CalendarList.list and reading all user calendars, while
 * calendar.events enables creating/updating/deleting events; Google Picker requires
 * drive.file + drive.metadata.readonly; drive.readonly enables downloading selected files.
 */
export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
] as const;

const SESSION_STORAGE_KEY = 'anotai_gws_session_v1';
const CONNECTED_FLAG_KEY = 'anotai_gws_connected_v1';
const TOKEN_VALIDITY_BUFFER_MS = 60_000;
const DEFAULT_TOKEN_LIFETIME_MS = 3600_000;
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

interface PersistedWorkspaceSession {
  accessToken: string;
  expiresAt: number;
  loginHint: string;
  uid?: string;
  email?: string;
  displayName?: string;
}

export interface GoogleWorkspaceUserInfo {
  uid: string;
  email: string;
  displayName: string;
}

export interface StoredWorkspaceSessionInfo {
  accessToken: string | null;
  expiresAt: number | null;
  loginHint: string | null;
  wasConnected: boolean;
  user: GoogleWorkspaceUserInfo | null;
}

export interface SilentRefreshResult {
  ok: boolean;
  accessToken?: string;
  expiresAt?: number;
  user?: GoogleWorkspaceUserInfo;
  blocked?: boolean;
  reason?: string;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
        };
      };
    };
  }
}

let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedExpiresAt: number | null = null;
let gisLoadPromise: Promise<void> | null = null;
let inflightSilentRefresh: Promise<SilentRefreshResult> | null = null;

function readOAuthClientId(): string {
  try {
    const envVal = (import.meta as { env?: Record<string, unknown> }).env?.VITE_GOOGLE_OAUTH_CLIENT_ID;
    if (typeof envVal === 'string' && envVal.trim()) return envVal.trim();
  } catch {
    // ignore
  }
  return ((bundledFirebaseConfig as { oAuthClientId?: string }).oAuthClientId ?? '').trim();
}

function readPersistedSession(): PersistedWorkspaceSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceSession>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : '',
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      loginHint: typeof parsed.loginHint === 'string' ? parsed.loginHint : '',
      uid: typeof parsed.uid === 'string' ? parsed.uid : undefined,
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : undefined,
    };
  } catch {
    return null;
  }
}

function writePersistedSession(session: PersistedWorkspaceSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    window.localStorage.setItem(CONNECTED_FLAG_KEY, '1');
  } catch {
    // ignore storage quota errors
  }
}

function updatePersistedTokenCleared(): void {
  if (typeof window === 'undefined') return;
  const existing = readPersistedSession();
  if (!existing) return;
  try {
    window.localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        ...existing,
        accessToken: '',
        expiresAt: 0,
      })
    );
  } catch {
    // ignore
  }
}

function removePersistedSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    window.localStorage.removeItem(CONNECTED_FLAG_KEY);
  } catch {
    // ignore
  }
}

function hasValidToken(token: string | null, expiresAt: number | null): boolean {
  return Boolean(
    token &&
      expiresAt &&
      Number.isFinite(expiresAt) &&
      expiresAt - Date.now() > TOKEN_VALIDITY_BUFFER_MS
  );
}

function hydrateMemoryFromStorage(): void {
  if (hasValidToken(cachedAccessToken, cachedExpiresAt)) return;
  const stored = readPersistedSession();
  if (stored && hasValidToken(stored.accessToken, stored.expiresAt)) {
    cachedAccessToken = stored.accessToken;
    cachedExpiresAt = stored.expiresAt;
  } else {
    cachedAccessToken = null;
    cachedExpiresAt = null;
  }
}

function buildProvider(loginHint?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = { prompt: 'select_account' };
  const cleanHint = (loginHint ?? auth.currentUser?.email ?? '').trim();
  if (cleanHint) {
    params.login_hint = cleanHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

function mapUser(user: User): GoogleWorkspaceUserInfo {
  return {
    uid: user.uid,
    email: user.email ?? '',
    displayName: user.displayName ?? user.email ?? 'Conta Google',
  };
}

function loadGoogleIdentityServices(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Ambiente sem suporte a navegador.'));
  }
  if (window.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    );
    const timeout = window.setTimeout(() => {
      gisLoadPromise = null;
      reject(new Error('Tempo esgotado ao carregar Google Identity Services.'));
    }, 10_000);

    const finishOk = () => {
      window.clearTimeout(timeout);
      if (window.google?.accounts?.oauth2?.initTokenClient) {
        resolve();
      } else {
        gisLoadPromise = null;
        reject(new Error('Google Identity Services indisponível.'));
      }
    };

    const finishErr = () => {
      window.clearTimeout(timeout);
      gisLoadPromise = null;
      reject(new Error('Falha ao carregar script do Google Identity Services.'));
    };

    if (existing) {
      existing.addEventListener('load', finishOk, { once: true });
      existing.addEventListener('error', finishErr, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = finishOk;
    script.onerror = finishErr;
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function getStoredWorkspaceSessionInfo(): StoredWorkspaceSessionInfo {
  const stored = readPersistedSession();
  let wasConnected = false;
  if (typeof window !== 'undefined') {
    try {
      wasConnected = window.localStorage.getItem(CONNECTED_FLAG_KEY) === '1';
    } catch {
      wasConnected = false;
    }
  }
  hydrateMemoryFromStorage();
  const validToken = hasValidToken(cachedAccessToken, cachedExpiresAt) ? cachedAccessToken : null;
  const user: GoogleWorkspaceUserInfo | null =
    stored && (stored.email || stored.displayName)
      ? {
          uid: stored.uid || auth.currentUser?.uid || 'google-workspace',
          email: stored.email || stored.loginHint || '',
          displayName: stored.displayName || stored.email || stored.loginHint || 'Conta Google',
        }
      : null;

  return {
    accessToken: validToken,
    expiresAt: validToken ? cachedExpiresAt : null,
    loginHint: stored?.loginHint?.trim() || stored?.email?.trim() || null,
    wasConnected,
    user,
  };
}

export function initGoogleWorkspaceAuth(
  onAuthSuccess?: (user: GoogleWorkspaceUserInfo, token: string, expiresAt: number | null) => void,
  onAuthDisconnected?: (rememberedEmail?: string | null) => void
): () => void {
  hydrateMemoryFromStorage();

  const storedInfo = getStoredWorkspaceSessionInfo();
  if (storedInfo.accessToken && storedInfo.user) {
    onAuthSuccess?.(storedInfo.user, storedInfo.accessToken, storedInfo.expiresAt);
  }

  try {
    return onAuthStateChanged(auth, (user: User | null) => {
      hydrateMemoryFromStorage();
      if (user) {
        if (cachedAccessToken && hasValidToken(cachedAccessToken, cachedExpiresAt)) {
          onAuthSuccess?.(mapUser(user), cachedAccessToken, cachedExpiresAt);
        } else if (!isSigningIn) {
          onAuthDisconnected?.(user.email ?? storedInfo.loginHint ?? null);
        }
      } else if (storedInfo.accessToken && storedInfo.user) {
        onAuthSuccess?.(storedInfo.user, storedInfo.accessToken, storedInfo.expiresAt);
      } else {
        onAuthDisconnected?.(storedInfo.loginHint ?? null);
      }
    });
  } catch {
    onAuthDisconnected?.(storedInfo.loginHint ?? null);
    return () => {};
  }
}

/**
 * Must be triggered by an explicit user click (popup sign-in).
 */
export async function googleWorkspaceSignIn(loginHint?: string | null): Promise<{
  user: GoogleWorkspaceUserInfo;
  accessToken: string;
  expiresAt: number;
}> {
  const provider = buildProvider(loginHint);
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter a autorização de acesso da conta Google.');
    }
    const mapped = mapUser(result.user);
    const expiresAt = Date.now() + DEFAULT_TOKEN_LIFETIME_MS;
    const resolvedHint = (mapped.email || loginHint || '').trim();
    cachedAccessToken = credential.accessToken;
    cachedExpiresAt = expiresAt;
    writePersistedSession({
      accessToken: cachedAccessToken,
      expiresAt,
      loginHint: resolvedHint,
      uid: mapped.uid,
      email: mapped.email,
      displayName: mapped.displayName,
    });
    return {
      user: mapped,
      accessToken: cachedAccessToken,
      expiresAt,
    };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Attempts silent OAuth token renewal (prompt: 'none') using Google Identity Services.
 * Never opens an interactive popup; reports blocked=true when third-party cookies or
 * browser privacy controls (e.g., Safari iOS ITP) require manual user sign-in.
 */
export async function silentRefreshGoogleToken(
  loginHint?: string | null
): Promise<SilentRefreshResult> {
  if (inflightSilentRefresh) return inflightSilentRefresh;

  const stored = readPersistedSession();
  const resolvedHint = (
    loginHint ??
    stored?.loginHint ??
    stored?.email ??
    auth.currentUser?.email ??
    ''
  ).trim();
  const clientId = readOAuthClientId();

  if (!resolvedHint) {
    return { ok: false, blocked: true, reason: 'Conta Google anterior não identificada.' };
  }
  if (!clientId) {
    return { ok: false, blocked: true, reason: 'Client ID OAuth não configurado.' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, blocked: false, reason: 'Sem conexão com a internet.' };
  }

  inflightSilentRefresh = (async (): Promise<SilentRefreshResult> => {
    try {
      await loadGoogleIdentityServices();
      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2?.initTokenClient) {
        return { ok: false, blocked: true, reason: 'Serviço Google indisponível neste navegador.' };
      }

      return await new Promise<SilentRefreshResult>((resolve) => {
        let settled = false;
        const finish = (res: SilentRefreshResult) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(res);
        };

        const timer = window.setTimeout(() => {
          finish({
            ok: false,
            blocked: true,
            reason: 'Renovação silenciosa bloqueada ou expirada neste navegador.',
          });
        }, 12_000);

        try {
          const client = oauth2.initTokenClient({
            client_id: clientId,
            scope: SCOPES.join(' '),
            hint: resolvedHint,
            callback: (resp) => {
              if (resp.error || !resp.access_token) {
                finish({
                  ok: false,
                  blocked: true,
                  reason: resp.error_description || resp.error || 'Interação necessária.',
                });
                return;
              }
              const expiresInSec = Math.max(300, Number(resp.expires_in) || 3600);
              const expiresAt = Date.now() + expiresInSec * 1000;
              cachedAccessToken = resp.access_token;
              cachedExpiresAt = expiresAt;

              const currentUser = auth.currentUser;
              const userInfo: GoogleWorkspaceUserInfo = currentUser
                ? mapUser(currentUser)
                : {
                    uid: stored?.uid || resolvedHint,
                    email: stored?.email || resolvedHint,
                    displayName: stored?.displayName || stored?.email || resolvedHint,
                  };

              writePersistedSession({
                accessToken: resp.access_token,
                expiresAt,
                loginHint: resolvedHint,
                uid: userInfo.uid,
                email: userInfo.email,
                displayName: userInfo.displayName,
              });

              finish({
                ok: true,
                accessToken: resp.access_token,
                expiresAt,
                user: userInfo,
              });
            },
            error_callback: (err) => {
              finish({
                ok: false,
                blocked: true,
                reason: err?.message || err?.type || 'Cookie de renovação bloqueado pelo navegador.',
              });
            },
          });

          client.requestAccessToken({ prompt: 'none', hint: resolvedHint });
        } catch (err) {
          finish({
            ok: false,
            blocked: true,
            reason: err instanceof Error ? err.message : 'Falha na renovação silenciosa.',
          });
        }
      });
    } catch (err) {
      return {
        ok: false,
        blocked: true,
        reason: err instanceof Error ? err.message : 'Falha ao carregar serviços Google.',
      };
    } finally {
      inflightSilentRefresh = null;
    }
  })();

  return inflightSilentRefresh;
}

export function getWorkspaceAccessToken(): string | null {
  hydrateMemoryFromStorage();
  return hasValidToken(cachedAccessToken, cachedExpiresAt) ? cachedAccessToken : null;
}

export function getWorkspaceTokenExpiresAt(): number | null {
  hydrateMemoryFromStorage();
  return hasValidToken(cachedAccessToken, cachedExpiresAt) ? cachedExpiresAt : null;
}

export function clearWorkspaceAccessToken(options?: { clearPersistedSession?: boolean }): void {
  cachedAccessToken = null;
  cachedExpiresAt = null;
  if (options?.clearPersistedSession) {
    removePersistedSession();
  } else {
    updatePersistedTokenCleared();
  }
}

/**
 * Disconnects Google Workspace API scopes (Calendar/Drive/Gmail) and forgets
 * persisted session credentials without logging the user out of their Anotaí account.
 */
export async function googleWorkspaceSignOut(): Promise<void> {
  clearWorkspaceAccessToken({ clearPersistedSession: true });
}
