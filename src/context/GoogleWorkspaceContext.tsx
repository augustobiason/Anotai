import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { formatUnauthorizedDomainMessage } from '../lib/firebase';
import {
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
  googleWorkspaceSignOut,
  initGoogleWorkspaceAuth,
  type GoogleWorkspaceUserInfo,
} from '../services/googleAuth';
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
  connectWorkspace: () => Promise<ConnectWorkspaceResult>;
  disconnectWorkspace: () => Promise<void>;
  markWorkspaceAuthExpired: () => void;
}

const GoogleWorkspaceContext = createContext<GoogleWorkspaceContextValue | null>(null);

export function GoogleWorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user: authUser, isTestMode } = useAuth();
  const [googleUser, setGoogleUser] = useState<GoogleWorkspaceUserInfo | null>(null);
  const [googleRememberedEmail, setGoogleRememberedEmail] = useState<string | null>(null);
  const [googleAuthLoading, setGoogleAuthLoading] = useState(false);

  useEffect(() => {
    const unsubscribe = initGoogleWorkspaceAuth(
      (user) => {
        setGoogleUser(user);
        setGoogleRememberedEmail(user.email || null);
      },
      (rememberedEmail) => {
        setGoogleUser(null);
        setGoogleRememberedEmail(rememberedEmail ?? null);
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
    } else if (!isTestMode && authUser.email && !googleUser) {
      setGoogleRememberedEmail((prev) => prev ?? authUser.email);
    }
  }, [authUser, isTestMode, googleUser]);

  const isGoogleConnected = Boolean(googleUser && getWorkspaceAccessToken());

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
  }, []);

  const markWorkspaceAuthExpired = useCallback(() => {
    clearWorkspaceAccessToken();
    setGoogleUser(null);
  }, []);

  return (
    <GoogleWorkspaceContext.Provider
      value={{
        googleUser,
        googleRememberedEmail,
        isGoogleConnected,
        googleAuthLoading,
        connectWorkspace,
        disconnectWorkspace,
        markWorkspaceAuthExpired,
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
