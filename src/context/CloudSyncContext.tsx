import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useAuth } from './AuthContext';
import { useAnotai } from './AnotaiContext';
import {
  pullCloudWorkspace,
  pullConfigMainVaultAndGemini,
  pushCloudWorkspace,
  pushConfigMainDashboard,
  pushConfigMainVaultAndGemini,
} from '../services/firestoreSync';
import type { DashboardBlockConfig } from '../types/anotai';
import { compareIsoTimestamps } from '../utils/conflicts';
import { isSandboxSessionActive } from '../utils/rbac';

const AUTO_SYNC_KEY = 'anotai_auto_cloud_sync';

function lastSyncKey(uid: string): string {
  return `anotai_last_cloud_sync_${uid}`;
}

function readAutoSyncPref(): boolean {
  try {
    const val = localStorage.getItem(AUTO_SYNC_KEY);
    return val === null ? true : val === '1';
  } catch {
    return true;
  }
}

function readLastSynced(uid: string | null): string | null {
  if (!uid) return null;
  try {
    return localStorage.getItem(lastSyncKey(uid));
  } catch {
    return null;
  }
}

export interface CloudSyncSummary {
  syncedAt: string;
  pulledRecordsAdded: number;
  pulledRecordsUpdated: number;
  pulledOtherAdded: number;
  conflictCount: number;
  uploadedDocs: number;
  updatedDocs: number;
  deletedDocs: number;
  skippedConflictedDocs: number;
  skippedUnencryptedSensitive: number;
  strippedAttachmentBlobs: number;
}

interface CloudSyncContextValue {
  syncing: boolean;
  lastSyncedAt: string | null;
  lastSyncSummary: CloudSyncSummary | null;
  syncError: string;
  autoSyncEnabled: boolean;
  setAutoSyncEnabled: (enabled: boolean) => void;
  unencryptedSensitiveCount: number;
  syncNow: (options?: { silent?: boolean }) => Promise<CloudSyncSummary | null>;
  signOutSafely: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncContextValue | null>(null);

function friendlySyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return 'Permissão recusada na sincronização em nuvem. Verifique se seu e-mail está verificado e tente entrar novamente.';
  }
  if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable')) {
    return 'Não foi possível alcançar a nuvem agora. Suas alterações seguem salvas localmente neste dispositivo.';
  }
  if (lower.includes('quota') || lower.includes('resource-exhausted')) {
    return 'Limite temporário de sincronização atingido. Tente novamente mais tarde; seus dados locais estão seguros.';
  }
  return 'Falha ao sincronizar com a nuvem. Seus dados locais permanecem preservados.';
}

export function CloudSyncProvider({ children }: { children: React.ReactNode }) {
  const { authReady, profileReady, isTestMode, user, userProfile, signOutAccount, exitTestMode } =
    useAuth();
  const {
    isLoading,
    isOnline,
    records,
    conflicts,
    vaultMetadata,
    vaultConfigured,
    isVaultUnlocked,
    encryptedGeminiKey,
    dashboardConfig,
    dashboardConfigUpdatedAt,
    alertPreferences,
    financeHookConfig,
    lockVault,
    deviceId,
    deviceLabel,
    aiAutonomyLevel,
    syncQueue,
    syncQueueCount,
    clearSyncQueue,
    applyCloudVaultAndGeminiConfig,
    buildBackupPayload,
    mergeBackupPayload,
    notify,
  } = useAnotai();

  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() =>
    readLastSynced(user?.uid ?? null)
  );
  const [lastSyncSummary, setLastSyncSummary] = useState<CloudSyncSummary | null>(null);
  const [syncError, setSyncError] = useState('');
  const [autoSyncEnabled, setAutoSyncState] = useState<boolean>(() => readAutoSyncPref());
  const [financeOnlyInitDoneUid, setFinanceOnlyInitDoneUid] = useState<string | null>(null);

  const syncInFlightRef = useRef(false);
  const initialSyncedUidRef = useRef<string | null>(null);
  const financeOnlyPulledUidRef = useRef<string | null>(null);
  const lastPushedDashAtRef = useRef<string | null>(null);
  const lastErrorAtRef = useRef<number>(0);

  useEffect(() => {
    setLastSyncedAt(readLastSynced(user?.uid ?? null));
    setSyncError('');
    setLastSyncSummary(null);
    lastPushedDashAtRef.current = null;
    if (!user) {
      initialSyncedUidRef.current = null;
      financeOnlyPulledUidRef.current = null;
      setFinanceOnlyInitDoneUid(null);
    }
  }, [user?.uid]);

  const setAutoSyncEnabled = useCallback((enabled: boolean) => {
    setAutoSyncState(enabled);
    try {
      localStorage.setItem(AUTO_SYNC_KEY, enabled ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const unencryptedSensitiveCount = records.filter(
    (r) => r.privacyLevel === 'sensivel' && !vaultConfigured && !r.isEncrypted
  ).length;

  const syncNow = useCallback(
    async (options?: { silent?: boolean }): Promise<CloudSyncSummary | null> => {
      const silent = Boolean(options?.silent);
      if (isTestMode || isSandboxSessionActive()) {
        if (!silent) {
          notify('Sincronização com a nuvem fica desativada no Modo de Teste.', 'neutral');
        }
        return null;
      }
      if (!authReady || !profileReady || !user || !userProfile) {
        if (!silent) {
          notify('Entre com sua conta Google para sincronizar na nuvem.', 'neutral');
        }
        return null;
      }
      if (userProfile.role !== 'admin') {
        return null;
      }
      if (!isOnline) {
        if (!silent) {
          notify('Você está offline. As alterações serão sincronizadas quando a conexão voltar.', 'neutral');
        }
        return null;
      }
      if (!user.emailVerified) {
        const msg = 'Confirme a verificação do e-mail da sua conta Google antes de sincronizar.';
        setSyncError(msg);
        if (!silent) notify(msg, 'alert');
        return null;
      }
      if (isLoading || syncInFlightRef.current) {
        return null;
      }

      syncInFlightRef.current = true;
      setSyncing(true);
      setSyncError('');

      try {
        // 1. Pull remote workspace snapshot (scoped to ownerUid == user.uid)
        const pull = await pullCloudWorkspace(user.uid);
        let pulledRecordsAdded = 0;
        let pulledRecordsUpdated = 0;
        let pulledOtherAdded = 0;
        let conflictCount = 0;
        const blockedRecordIds = new Set<string>(
          conflicts.filter((c) => c.status === 'pendente').map((c) => c.recordId)
        );
        const blockedEntityIds = new Set<string>();

        let resolvedDashboardConfig: DashboardBlockConfig[] | undefined;

        if (pull.exists && pull.payload) {
          const mergeRes = await mergeBackupPayload(
            pull.payload,
            pull.payload.deviceLabel || 'Nuvem Anotaí',
            {
              lastSyncedAt,
              isCloudSync: true,
              configClientUpdatedAt: pull.configClientUpdatedAt,
            }
          );
          pulledRecordsAdded = mergeRes.addedRecords;
          pulledRecordsUpdated = mergeRes.updatedRecords;
          pulledOtherAdded = mergeRes.addedOther;
          conflictCount = mergeRes.conflictCount;
          resolvedDashboardConfig = mergeRes.resolvedDashboardConfig;
          mergeRes.conflictRecordIds.forEach((id) => blockedRecordIds.add(id));
          mergeRes.blockedEntityIds.forEach((id) => blockedEntityIds.add(id));
        }

        const { vaultMetadataToPush, encryptedGeminiKeyToPush } =
          await applyCloudVaultAndGeminiConfig({
            vaultMetadata: pull.payload?.vaultMetadata ?? null,
            encryptedGeminiKey: pull.encryptedGeminiKey,
          });

        // 2. Build sealed local payload (sensitive records ALWAYS stay AES-256-GCM ciphertext)
        const rawLocalPayload = await buildBackupPayload({ includeDecryptedSensitive: false });
        let localPayload =
          vaultMetadataToPush &&
          (!rawLocalPayload.vaultMetadata ||
            vaultMetadataToPush.updatedAt > rawLocalPayload.vaultMetadata.updatedAt)
            ? { ...rawLocalPayload, vaultMetadata: vaultMetadataToPush }
            : rawLocalPayload;
        if (resolvedDashboardConfig) {
          localPayload = { ...localPayload, dashboardConfig: resolvedDashboardConfig };
        }

        // 3. Push diffed newer/new items and pending deletions to Firestore (NEVER overwriting conflicted records/entities)
        const pendingDeletes = syncQueue
          .filter((q) => q.operation === 'delete')
          .map((q) => ({ entityType: q.entityType, entityId: q.entityId }));

        const push = await pushCloudWorkspace({
          uid: user.uid,
          displayName: user.displayName,
          email: user.email,
          role: userProfile.role,
          modules: userProfile.modules,
          deviceId,
          deviceLabel,
          aiAutonomyLevel,
          encryptedGeminiKey: encryptedGeminiKeyToPush,
          payload: localPayload,
          remoteIndex: pull.remoteIndex,
          rootExists: pull.exists,
          blockedRecordIds,
          blockedEntityIds,
          pendingDeletes,
        });
        lastPushedDashAtRef.current = dashboardConfigUpdatedAt ?? push.syncedAt;

        // 4. Clear synced local queue items while keeping unresolved conflicts for safety
        const keepQueueIds = new Set<string>([...blockedRecordIds, ...blockedEntityIds]);
        if (syncQueueCount > 0) {
          await clearSyncQueue(keepQueueIds);
        }

        try {
          localStorage.setItem(lastSyncKey(user.uid), push.syncedAt);
        } catch {
          // ignore
        }

        const summary: CloudSyncSummary = {
          syncedAt: push.syncedAt,
          pulledRecordsAdded,
          pulledRecordsUpdated,
          pulledOtherAdded,
          conflictCount,
          uploadedDocs: push.uploadedDocs,
          updatedDocs: push.updatedDocs,
          deletedDocs: push.deletedDocs,
          skippedConflictedDocs: push.skippedConflictedDocs,
          skippedUnencryptedSensitive: push.skippedUnencryptedSensitive,
          strippedAttachmentBlobs: push.strippedAttachmentBlobs,
        };
        setLastSyncedAt(push.syncedAt);
        setLastSyncSummary(summary);
        lastErrorAtRef.current = 0;

        if (!silent) {
          if (conflictCount > 0 || blockedEntityIds.size > 0) {
            const totalConf = Math.max(conflictCount, blockedEntityIds.size);
            notify(
              `Sincronizado com ${totalConf} conflito(s) preservado(s) sem sobrescrita — revise em Configurações.`,
              'alert'
            );
          } else if (push.skippedUnencryptedSensitive > 0) {
            notify(
              `Sincronização concluída. ${push.skippedUnencryptedSensitive} item(ns) sensível(is) permaneceu(ram) apenas local até ativar o cofre.`,
              'ok'
            );
          } else {
            const totalSent = push.uploadedDocs + push.updatedDocs + push.deletedDocs;
            const totalRecv = pulledRecordsAdded + pulledRecordsUpdated + pulledOtherAdded;
            if (totalSent === 0 && totalRecv === 0) {
              notify('Tudo já está atualizado com a nuvem.', 'ok');
            } else {
              notify(
                `Sincronizado (${totalSent} enviado(s), ${totalRecv} recebido(s)).`,
                'ok'
              );
            }
          }
        }

        return summary;
      } catch (err) {
        lastErrorAtRef.current = Date.now();
        const msg = friendlySyncError(err);
        setSyncError(msg);
        if (!silent) {
          notify(msg, 'alert');
        }
        return null;
      } finally {
        syncInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [
      aiAutonomyLevel,
      applyCloudVaultAndGeminiConfig,
      authReady,
      buildBackupPayload,
      clearSyncQueue,
      conflicts,
      deviceId,
      deviceLabel,
      isLoading,
      isOnline,
      isTestMode,
      lastSyncedAt,
      mergeBackupPayload,
      notify,
      profileReady,
      syncQueue,
      syncQueueCount,
      user,
      userProfile,
    ]
  );

  // Initial sync once per authenticated admin session (disabled in Sandbox Test Mode)
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (!authReady || !profileReady || !user || userProfile?.role !== 'admin' || !isOnline || isLoading || !autoSyncEnabled) return;
    if (initialSyncedUidRef.current === user.uid) return;
    initialSyncedUidRef.current = user.uid;
    const timer = window.setTimeout(() => {
      void syncNow({ silent: true });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [authReady, autoSyncEnabled, isLoading, isOnline, isTestMode, profileReady, syncNow, user, userProfile?.role]);

  // Gentle debounced auto-sync when local queue has pending edits (with 60s error cooldown)
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (!authReady || !profileReady || !user || userProfile?.role !== 'admin' || !isOnline || isLoading || !autoSyncEnabled) return;
    if (syncQueueCount === 0) return;
    if (initialSyncedUidRef.current !== user.uid) return;
    if (Date.now() - lastErrorAtRef.current < 60_000) return;

    const timer = window.setTimeout(() => {
      void syncNow({ silent: true });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [authReady, autoSyncEnabled, isLoading, isOnline, isTestMode, profileReady, syncNow, syncQueueCount, user, userProfile?.role]);

  // Debounced push of Início customization (dashboardConfig) to users/{uid}/config/main
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (
      !authReady ||
      !profileReady ||
      !user ||
      !user.emailVerified ||
      userProfile?.role !== 'admin' ||
      !isOnline ||
      isLoading ||
      !autoSyncEnabled ||
      initialSyncedUidRef.current !== user.uid
    ) {
      return;
    }
    if (!dashboardConfigUpdatedAt) return;
    if (
      lastPushedDashAtRef.current &&
      compareIsoTimestamps(dashboardConfigUpdatedAt, lastPushedDashAtRef.current) <= 0
    ) {
      return;
    }
    if (lastSyncedAt && compareIsoTimestamps(dashboardConfigUpdatedAt, lastSyncedAt) <= 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      void pushConfigMainDashboard({
        uid: user.uid,
        displayName: user.displayName || 'Usuário Anotaí',
        email: user.email || '',
        role: userProfile.role,
        modules: userProfile.modules,
        deviceId,
        deviceLabel,
        aiAutonomyLevel,
        vaultMetadata,
        encryptedGeminiKey,
        dashboardConfig,
        alertPreferences,
        financeHookConfig,
        clientUpdatedAt: dashboardConfigUpdatedAt,
      })
        .then(() => {
          lastPushedDashAtRef.current = dashboardConfigUpdatedAt;
        })
        .catch(() => {
          // Will retry on next syncNow or config change
        });
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [
    aiAutonomyLevel,
    alertPreferences,
    authReady,
    autoSyncEnabled,
    dashboardConfig,
    dashboardConfigUpdatedAt,
    deviceId,
    deviceLabel,
    encryptedGeminiKey,
    financeHookConfig,
    isLoading,
    isOnline,
    isTestMode,
    lastSyncedAt,
    profileReady,
    user,
    userProfile?.modules,
    userProfile?.role,
    vaultMetadata,
  ]);

  // Initial pull of Vault metadata & encrypted Gemini API key for finance_only accounts
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (
      !authReady ||
      !profileReady ||
      !user ||
      !user.emailVerified ||
      userProfile?.role !== 'finance_only' ||
      !isOnline ||
      isLoading
    ) {
      return;
    }
    if (financeOnlyPulledUidRef.current === user.uid) return;
    financeOnlyPulledUidRef.current = user.uid;

    let active = true;
    const timer = window.setTimeout(() => {
      void pullConfigMainVaultAndGemini(user.uid)
        .then(async (remote) => {
          if (!active) return;
          if (remote.exists) {
            await applyCloudVaultAndGeminiConfig({
              vaultMetadata: remote.vaultMetadata,
              encryptedGeminiKey: remote.encryptedGeminiKey,
            });
          }
        })
        .catch(() => {
          // Non-blocking: offline or restricted config does not block Painel Financeiro
        })
        .finally(() => {
          if (active) setFinanceOnlyInitDoneUid(user.uid);
        });
    }, 500);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    applyCloudVaultAndGeminiConfig,
    authReady,
    isLoading,
    isOnline,
    isTestMode,
    profileReady,
    user,
    userProfile?.role,
  ]);

  // Debounced Vault metadata & encrypted Gemini API key push for finance_only accounts
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (
      !authReady ||
      !profileReady ||
      !user ||
      !user.emailVerified ||
      userProfile?.role !== 'finance_only' ||
      !isOnline ||
      isLoading ||
      financeOnlyInitDoneUid !== user.uid
    ) {
      return;
    }
    const hasPendingVaultSync = syncQueue.some((q) => q.entityType === 'vault');
    if (!hasPendingVaultSync) return;

    const timer = window.setTimeout(() => {
      void pushConfigMainVaultAndGemini({
        uid: user.uid,
        aiAutonomyLevel,
        vaultMetadata,
        encryptedGeminiKey,
        dashboardConfig,
        alertPreferences,
        financeHookConfig,
      })
        .then(async () => {
          const keepOtherIds = new Set(
            syncQueue.filter((q) => q.entityType !== 'vault').map((q) => q.entityId)
          );
          keepOtherIds.add('__vault_synced__');
          await clearSyncQueue(keepOtherIds);
        })
        .catch(() => {
          // Will retry on next change or reconnect
        });
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [
    aiAutonomyLevel,
    alertPreferences,
    authReady,
    clearSyncQueue,
    dashboardConfig,
    encryptedGeminiKey,
    financeHookConfig,
    financeOnlyInitDoneUid,
    isLoading,
    isOnline,
    isTestMode,
    profileReady,
    syncQueue,
    user,
    userProfile?.role,
    vaultMetadata,
  ]);

  const signOutSafely = useCallback(async () => {
    if (vaultConfigured && isVaultUnlocked) {
      await lockVault();
    }
    if (isTestMode || isSandboxSessionActive()) {
      await exitTestMode();
      notify('Modo de Teste encerrado e dados fictícios descartados.', 'neutral');
      return;
    }
    await signOutAccount();
    notify('Você saiu da sua conta. Seus dados locais continuam salvos neste dispositivo.', 'neutral');
  }, [exitTestMode, isTestMode, isVaultUnlocked, lockVault, notify, signOutAccount, vaultConfigured]);

  return (
    <CloudSyncContext.Provider
      value={{
        syncing,
        lastSyncedAt,
        lastSyncSummary,
        syncError,
        autoSyncEnabled,
        setAutoSyncEnabled,
        unencryptedSensitiveCount,
        syncNow,
        signOutSafely,
      }}
    >
      {children}
    </CloudSyncContext.Provider>
  );
}

export function useCloudSync(): CloudSyncContextValue {
  const ctx = useContext(CloudSyncContext);
  if (!ctx) {
    throw new Error('useCloudSync deve ser usado dentro de CloudSyncProvider.');
  }
  return ctx;
}
