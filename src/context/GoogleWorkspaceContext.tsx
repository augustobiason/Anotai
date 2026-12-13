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
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
  googleWorkspaceSignOut,
  initGoogleWorkspaceAuth,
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
  googleCalendars: GoogleCalendarListItem[];
  googleCalendarsLoaded: boolean;
  googleCalendarsLoading: boolean;
  googleCalendarsError: string | null;
  selectedCalendarIds: string[];
  connectWorkspace: () => Promise<ConnectWorkspaceResult>;
  disconnectWorkspace: () => Promise<void>;
  markWorkspaceAuthExpired: () => void;
  loadGoogleCalendars: () => Promise<GoogleCalendarListItem[]>;
  toggleSelectedCalendar: (calendarId: string) => void;
  setSelectedCalendars: (ids: string[]) => void;
  selectAllCalendars: () => void;
  selectOnlyPrimaryCalendar: () => void;
}

const GoogleWorkspaceContext = createContext<GoogleWorkspaceContextValue | null>(null);

const SELECTED_CALENDARS_STORAGE_PREFIX = 'anotai_gcal_selected_v1_';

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
  const [googleUser, setGoogleUser] = useState<GoogleWorkspaceUserInfo | null>(null);
  const [googleRememberedEmail, setGoogleRememberedEmail] = useState<string | null>(null);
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
      (user) => {
        setGoogleUser(user);
        setGoogleRememberedEmail(user.email || null);
      },
      (rememberedEmail) => {
        setGoogleUser(null);
        setGoogleRememberedEmail(rememberedEmail ?? null);
        setGoogleCalendars([]);
        setGoogleCalendarsLoaded(false);
        setGoogleCalendarsError(null);
      }
    );
    return unsubscribe;
  }, []);

  // Reset in-memory Workspace user when switching between Firebase accounts or exiting session
  useEffect(() => {
    if (!authUser) {
      clearWorkspaceAccessToken();
      setGoogleUser(null);
      setGoogleRememberedEmail(null);
      setGoogleCalendars([]);
      setGoogleCalendarsLoaded(false);
      setGoogleCalendarsError(null);
    } else if (!isTestMode && authUser.email && !googleUser) {
      setGoogleRememberedEmail((prev) => prev ?? authUser.email);
    }
  }, [authUser, isTestMode, googleUser]);

  const isGoogleConnected = Boolean(googleUser && getWorkspaceAccessToken());

  const markWorkspaceAuthExpired = useCallback(() => {
    clearWorkspaceAccessToken();
    setGoogleUser(null);
    setGoogleCalendarsLoaded(false);
  }, []);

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
      const hint = !isTestMode && authUser?.email ? authUser.email : undefined;
      const { user } = await googleWorkspaceSignIn(hint);
      setGoogleUser(user);
      setGoogleRememberedEmail(user.email || null);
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
  }, [authUser?.email, isTestMode]);

  const disconnectWorkspace = useCallback(async (): Promise<void> => {
    await googleWorkspaceSignOut();
    setGoogleUser(null);
    setGoogleRememberedEmail(null);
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
        googleCalendars,
        googleCalendarsLoaded,
        googleCalendarsLoading,
        googleCalendarsError,
        selectedCalendarIds,
        connectWorkspace,
        disconnectWorkspace,
        markWorkspaceAuthExpired,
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
