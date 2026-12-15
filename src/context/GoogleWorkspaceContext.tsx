import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatUnauthorizedDomainMessage } from '../lib/firebase';
import {
  clearWorkspaceAccessToken,
  getStoredWorkspaceSessionInfo,
  getWorkspaceAccessToken,
  getWorkspaceTokenExpiresAt,
  googleWorkspaceSignIn,
  googleWorkspaceSignOut,
  initGoogleWorkspaceAuth,
  silentRefreshGoogleToken,
  type GoogleWorkspaceUserInfo,
} from '../services/googleAuth';
import {
  GoogleWorkspaceApiError,
  GoogleWorkspaceAuthExpiredError,
  listGoogleCalendarList,
} from '../services/googleWorkspaceApi';
import {
  resolveSelectedCalendarIds,
  type GoogleCalendarListItem,
} from '../utils/googleWorkspace';
import { useAuth } from './AuthContext';

export interface ConnectWorkspaceResult {
  ok: boolean;
  cancelled?: boolean;
  user?: GoogleWorkspaceUserInfo;
  message?: string;
}

interface GoogleWorkspaceContextValue {
  googleUser: GoogleWorkspaceUserInfo | null;
  googleRememberedEmail: string | null;
  isGoogleConnected: boolean;
  googleAuthLoading: boolean;
  silentRefreshLoading: boolean;
  silentRefreshBlocked: boolean;
  hasWorkspaceSession: boolean;
  googleTokenExpiresAt: number | null;
  googleCalendars: GoogleCalendarListItem[];
  googleCalendarsLoaded: boolean;
  googleCalendarsLoading: boolean;
  googleCalendarsError: string | null;
  selectedCalendarIds: string[];
  connectWorkspace: () => Promise<ConnectWorkspaceResult>;
  disconnectWorkspace: () => Promise<void>;
  markWorkspaceAuthExpired: () => void;
  refreshWorkspaceTokenSilently: () => Promise<boolean>;
  loadGoogleCalendars: () => Promise<GoogleCalendarListItem[]>;
  toggleSelectedCalendar: (calendarId: string) => void;
  setSelectedCalendars: (ids: string[]) => void;
  selectAllCalendars: () => void;
  selectOnlyPrimaryCalendar: () => void;
}

const GoogleWorkspaceContext = createContext<GoogleWorkspaceContextValue | null>(null);

const SELECTED_CALENDARS_STORAGE_PREFIX = 'anotai_gcal_selected_v1_';
// Renew ~5 minutes before standard 60-minute expiry (around 55 min)
const RENEWAL_LEAD_MS = 5 * 60 * 1000;

function readSavedCalendarIds(scopeKey: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(`${SELECTED_CALENDARS_STORAGE_PREFIX}${scopeKey}`);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
  } catch {
    return null;
  }
}

function writeSavedCalendarIds(scopeKey: string, ids: string[]): void {
  try {
    window.localStorage.setItem(
      `${SELECTED_CALENDARS_STORAGE_PREFIX}${scopeKey}`,
      JSON.stringify(Array.from(new Set(ids)))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function GoogleWorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user: authUser, isTestMode } = useAuth();
  const initialStored = useMemo(() => getStoredWorkspaceSessionInfo(), []);

  const [googleUser, setGoogleUser] = useState<GoogleWorkspaceUserInfo | null>(() =>
    initialStored.accessToken ? initialStored.user : null
  );
  const [googleRememberedEmail, setGoogleRememberedEmail] = useState<string | null>(
    () => initialStored.loginHint
  );
  const [googleTokenExpiresAt, setGoogleTokenExpiresAt] = useState<number | null>(
    () => initialStored.expiresAt
  );
  const [silentRefreshBlocked, setSilentRefreshBlocked] = useState(false);
  const [silentRefreshLoading, setSilentRefreshLoading] = useState(false);
  const [hasWorkspaceSession, setHasWorkspaceSession] = useState(
    () => initialStored.wasConnected
  );
  const [googleAuthLoading, setGoogleAuthLoading] = useState(false);

  const [googleCalendars, setGoogleCalendars] = useState<GoogleCalendarListItem[]>([]);
  const [googleCalendarsLoaded, setGoogleCalendarsLoaded] = useState(false);
  const [googleCalendarsLoading, setGoogleCalendarsLoading] = useState(false);
  const [googleCalendarsError, setGoogleCalendarsError] = useState<string | null>(null);

  const storageScopeKey = useMemo(() => {
    const raw = authUser?.uid || googleUser?.email || googleRememberedEmail || 'default';
    return raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '_');
  }, [authUser?.uid, googleUser?.email, googleRememberedEmail]);

  const [selectedCalendarIds, setSelectedCalendarIdsState] = useState<string[]>(() =>
    readSavedCalendarIds(storageScopeKey) ?? []
  );

  const inflightCalendarsPromiseRef = useRef<Promise<GoogleCalendarListItem[]> | null>(null);
  const bootSilentAttemptedRef = useRef(false);

  useEffect(() => {
    const saved = readSavedCalendarIds(storageScopeKey);
    if (saved !== null) {
      setSelectedCalendarIdsState(saved);
    } else if (googleCalendars.length > 0) {
      setSelectedCalendarIdsState(resolveSelectedCalendarIds(googleCalendars, null));
    } else {
      setSelectedCalendarIdsState([]);
    }
  }, [storageScopeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const unsubscribe = initGoogleWorkspaceAuth(
      (user, _token, expiresAt) => {
        setGoogleUser(user);
        setGoogleRememberedEmail(user.email || null);
        setGoogleTokenExpiresAt(expiresAt ?? getWorkspaceTokenExpiresAt());
        setSilentRefreshBlocked(false);
      },
      (rememberedEmail) => {
        const stored = getStoredWorkspaceSessionInfo();
        if (stored.accessToken && stored.user) {
          setGoogleUser(stored.user);
          setGoogleRememberedEmail(stored.loginHint || stored.user.email || null);
          setGoogleTokenExpiresAt(stored.expiresAt);
          return;
        }
        setGoogleUser(null);
        setGoogleRememberedEmail(rememberedEmail ?? stored.loginHint ?? null);
        setGoogleTokenExpiresAt(null);
        setGoogleCalendars([]);
        setGoogleCalendarsLoaded(false);
        setGoogleCalendarsError(null);
      }
    );
    return unsubscribe;
  }, []);

  // Reset Workspace credentials when user logs out of Anotaí
  useEffect(() => {
    if (!authUser) {
      clearWorkspaceAccessToken({ clearPersistedSession: true });
      setGoogleUser(null);
      setGoogleRememberedEmail(null);
      setGoogleTokenExpiresAt(null);
      setSilentRefreshBlocked(false);
      setSilentRefreshLoading(false);
      setHasWorkspaceSession(false);
      setGoogleCalendars([]);
      setGoogleCalendarsLoaded(false);
      setGoogleCalendarsError(null);
      bootSilentAttemptedRef.current = false;
    } else if (!isTestMode && authUser.email && !googleUser) {
      setGoogleRememberedEmail((prev) => prev ?? authUser.email);
    }
  }, [authUser, isTestMode, googleUser]);

  const isGoogleConnected = Boolean(googleUser && getWorkspaceAccessToken());

  const refreshWorkspaceTokenSilently = useCallback(async (): Promise<boolean> => {
    const stored = getStoredWorkspaceSessionInfo();
    const hint =
      googleRememberedEmail ||
      stored.loginHint ||
      (!isTestMode ? authUser?.email : null) ||
      null;
    if (!hint) return false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

    setSilentRefreshLoading(true);
    try {
      const result = await silentRefreshGoogleToken(hint);
      if (result.ok && result.user && result.accessToken) {
        setGoogleUser(result.user);
        setGoogleRememberedEmail(result.user.email || hint);
        setGoogleTokenExpiresAt(result.expiresAt ?? getWorkspaceTokenExpiresAt());
        setSilentRefreshBlocked(false);
        setHasWorkspaceSession(true);
        return true;
      }
      if (result.blocked) {
        setSilentRefreshBlocked(true);
        setGoogleUser(null);
        setGoogleTokenExpiresAt(null);
      }
      return false;
    } finally {
      setSilentRefreshLoading(false);
    }
  }, [authUser?.email, googleRememberedEmail, isTestMode]);

  // On app boot: if Workspace was previously connected and persisted token expired/absent, silently renew
  useEffect(() => {
    if (bootSilentAttemptedRef.current) return;
    if (isTestMode) return;
    const stored = getStoredWorkspaceSessionInfo();
    if (!stored.wasConnected) return;
    if (stored.accessToken) return;
    const hint = stored.loginHint || authUser?.email;
    if (!hint) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    bootSilentAttemptedRef.current = true;
    void refreshWorkspaceTokenSilently();
  }, [authUser?.email, isTestMode, refreshWorkspaceTokenSilently]);

  // Scheduled silent renewal (~55 min after grant, 5 min before expiry)
  useEffect(() => {
    if (!isGoogleConnected || !googleTokenExpiresAt) return;
    const delayMs = Math.max(15_000, googleTokenExpiresAt - Date.now() - RENEWAL_LEAD_MS);
    const timer = window.setTimeout(() => {
      void refreshWorkspaceTokenSilently();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [googleTokenExpiresAt, isGoogleConnected, refreshWorkspaceTokenSilently]);

  // Renew on tab focus / network reconnect if previously connected and token expired or nearing expiry
  useEffect(() => {
    const checkAndRenew = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const stored = getStoredWorkspaceSessionInfo();
      if (!stored.wasConnected) return;
      const exp = stored.expiresAt ?? 0;
      if (!stored.accessToken || exp - Date.now() <= RENEWAL_LEAD_MS) {
        void refreshWorkspaceTokenSilently();
      }
    };

    window.addEventListener('online', checkAndRenew);
    document.addEventListener('visibilitychange', checkAndRenew);
    return () => {
      window.removeEventListener('online', checkAndRenew);
      document.removeEventListener('visibilitychange', checkAndRenew);
    };
  }, [refreshWorkspaceTokenSilently]);

  const markWorkspaceAuthExpired = useCallback(() => {
    clearWorkspaceAccessToken({ clearPersistedSession: false });
    setGoogleUser(null);
    setGoogleTokenExpiresAt(null);
    setGoogleCalendarsLoaded(false);
    const stored = getStoredWorkspaceSessionInfo();
    if (stored.wasConnected && stored.loginHint) {
      void refreshWorkspaceTokenSilently();
    }
  }, [refreshWorkspaceTokenSilently]);

  const loadGoogleCalendars = useCallback(async (): Promise<GoogleCalendarListItem[]> => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      return [];
    }
    if (inflightCalendarsPromiseRef.current) {
      return inflightCalendarsPromiseRef.current;
    }

    const promise = (async () => {
      setGoogleCalendarsLoading(true);
      setGoogleCalendarsError(null);
      try {
        const items = await listGoogleCalendarList(token);
        setGoogleCalendars(items);
        setGoogleCalendarsLoaded(true);

        const saved = readSavedCalendarIds(storageScopeKey);
        const resolved = resolveSelectedCalendarIds(items, saved);
        setSelectedCalendarIdsState(resolved);
        writeSavedCalendarIds(storageScopeKey, resolved);
        return items;
      } catch (err) {
        if (err instanceof GoogleWorkspaceAuthExpiredError) {
          markWorkspaceAuthExpired();
          setGoogleCalendarsError(err.message);
          throw err;
        }
        const msg =
          err instanceof GoogleWorkspaceApiError || err instanceof Error
            ? err.message || 'Não foi possível listar suas agendas do Google Calendar.'
            : 'Não foi possível listar suas agendas do Google Calendar.';
        setGoogleCalendarsError(msg);
        throw err;
      } finally {
        setGoogleCalendarsLoading(false);
        inflightCalendarsPromiseRef.current = null;
      }
    })();

    inflightCalendarsPromiseRef.current = promise;
    return promise;
  }, [markWorkspaceAuthExpired, storageScopeKey]);

  // Automatically fetch CalendarList.List when Google Workspace connects
  useEffect(() => {
    if (!isGoogleConnected || googleCalendarsLoaded || googleCalendarsLoading) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    void loadGoogleCalendars().catch(() => {
      // Error already surfaced via googleCalendarsError state
    });
  }, [isGoogleConnected, googleCalendarsLoaded, googleCalendarsLoading, loadGoogleCalendars]);

  const setSelectedCalendars = useCallback(
    (ids: string[]) => {
      const unique = Array.from(new Set(ids));
      setSelectedCalendarIdsState(unique);
      writeSavedCalendarIds(storageScopeKey, unique);
    },
    [storageScopeKey]
  );

  const toggleSelectedCalendar = useCallback(
    (calendarId: string) => {
      setSelectedCalendarIdsState((prev) => {
        const next = prev.includes(calendarId)
          ? prev.filter((id) => id !== calendarId)
          : [...prev, calendarId];
        writeSavedCalendarIds(storageScopeKey, next);
        return next;
      });
    },
    [storageScopeKey]
  );

  const selectAllCalendars = useCallback(() => {
    const allIds = googleCalendars.map((c) => c.id);
    setSelectedCalendarIdsState(allIds);
    writeSavedCalendarIds(storageScopeKey, allIds);
  }, [googleCalendars, storageScopeKey]);

  const selectOnlyPrimaryCalendar = useCallback(() => {
    const primary = googleCalendars.find((c) => c.primary) ?? googleCalendars[0];
    const next = primary ? [primary.id] : [];
    setSelectedCalendarIdsState(next);
    writeSavedCalendarIds(storageScopeKey, next);
  }, [googleCalendars, storageScopeKey]);

  const connectWorkspace = useCallback(async (): Promise<ConnectWorkspaceResult> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ok: false,
        message: 'Sem conexão com a internet para autenticar com o Google.',
      };
    }
    setGoogleAuthLoading(true);
    try {
      const hint =
        googleRememberedEmail || (!isTestMode && authUser?.email ? authUser.email : undefined);
      const { user, expiresAt } = await googleWorkspaceSignIn(hint);
      setGoogleUser(user);
      setGoogleRememberedEmail(user.email || null);
      setGoogleTokenExpiresAt(expiresAt);
      setSilentRefreshBlocked(false);
      setHasWorkspaceSession(true);
      return {
        ok: true,
        user,
        message: `Conta Google conectada (${user.email || user.displayName}).`,
      };
    } catch (err) {
      const code = (err as { code?: string } | null)?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return { ok: false, cancelled: true, message: 'Conexão com o Google cancelada.' };
      }
      if (code === 'auth/popup-blocked') {
        return {
          ok: false,
          message: 'O navegador bloqueou a janela do Google. Permita pop-ups e tente novamente.',
        };
      }
      if (code === 'auth/unauthorized-domain') {
        return { ok: false, message: formatUnauthorizedDomainMessage() };
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível conectar à conta Google.';
      return { ok: false, message };
    } finally {
      setGoogleAuthLoading(false);
    }
  }, [authUser?.email, googleRememberedEmail, isTestMode]);

  const disconnectWorkspace = useCallback(async (): Promise<void> => {
    await googleWorkspaceSignOut();
    setGoogleUser(null);
    setGoogleRememberedEmail(null);
    setGoogleTokenExpiresAt(null);
    setSilentRefreshBlocked(false);
    setSilentRefreshLoading(false);
    setHasWorkspaceSession(false);
    setGoogleCalendars([]);
    setGoogleCalendarsLoaded(false);
    setGoogleCalendarsError(null);
  }, []);

  return (
    <GoogleWorkspaceContext.Provider
      value={{
        googleUser,
        googleRememberedEmail,
        isGoogleConnected,
        googleAuthLoading,
        silentRefreshLoading,
        silentRefreshBlocked,
        hasWorkspaceSession,
        googleTokenExpiresAt,
        googleCalendars,
        googleCalendarsLoaded,
        googleCalendarsLoading,
        googleCalendarsError,
        selectedCalendarIds,
        connectWorkspace,
        disconnectWorkspace,
        markWorkspaceAuthExpired,
        refreshWorkspaceTokenSilently,
        loadGoogleCalendars,
        toggleSelectedCalendar,
        setSelectedCalendars,
        selectAllCalendars,
        selectOnlyPrimaryCalendar,
      }}
    >
      {children}
    </GoogleWorkspaceContext.Provider>
  );
}

export function useGoogleWorkspace(): GoogleWorkspaceContextValue {
  const ctx = useContext(GoogleWorkspaceContext);
  if (!ctx) {
    throw new Error('useGoogleWorkspace deve ser usado dentro de GoogleWorkspaceProvider.');
  }
  return ctx;
}
