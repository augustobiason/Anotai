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
import type { AnotaiBackupPayload, DashboardBlockConfig, SyncQueueItem } from '../types/anotai';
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

function formatSyncTimeHHMM(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'agora';
  }
}

function resolveEntityMeta(
  entityId: string,
  payload: AnotaiBackupPayload,
  queue: SyncQueueItem[]
): { entityType: SyncQueueItem['entityType']; label: string } {
  const rec = payload.records?.find((r) => r.id === entityId);
  if (rec) return { entityType: 'record', label: rec.title || 'Registro' };
  const proj = payload.projects?.find((p) => p.id === entityId);
  if (proj) return { entityType: 'project', label: proj.name || 'Projeto' };
  const hab = payload.habits?.find((h) => h.id === entityId);
  if (hab) return { entityType: 'habit', label: hab.name || 'Hábito' };
  const area = payload.areas?.find((a) => a.id === entityId);
  if (area) return { entityType: 'area', label: area.name || 'Área' };
  const rule = payload.rules?.find((r) => r.id === entityId);
  if (rule) return { entityType: 'rule', label: rule.name || 'Regra' };
  const rad = payload.radarItems?.find((r) => r.id === entityId);
  if (rad) return { entityType: 'radar_item', label: rad.title || 'Item do Radar' };
  const rev = payload.reviews?.find((r) => r.id === entityId);
  if (rev) return { entityType: 'review', label: `Revisão (${rev.periodKey})` };
  const qItem = queue.find((q) => q.entityId === entityId);
  if (qItem) {
    return { entityType: qItem.entityType, label: qItem.summary || `${qItem.entityType} (${entityId})` };
  }
  return { entityType: 'record', label: entityId };
}

export interface SyncReviewIssue {
  id: string;
  entityType: SyncQueueItem['entityType'];
  entityId: string;
  label: string;
  kind: 'conflict' | 'error';
  message: string;
  detectedAt: string;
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
  failedItemsCount: number;
}

interface CloudSyncContextValue {
  syncing: boolean;
  lastSyncedAt: string | null;
  lastSyncSummary: CloudSyncSummary | null;
  syncError: string;
  syncReviewIssues: SyncReviewIssue[];
  dismissSyncReviewIssue: (id: string) => void;
  retrySyncIssues: () => Promise<CloudSyncSummary | null>;
  autoSyncEnabled: boolean;
  setAutoSyncEnabled: (enabled: boolean) => void;
  unencryptedSensitiveCount: number;
  syncNow: (options?: {
    silent?: boolean;
    source?: 'initial' | 'auto' | 'manual';
  }) => Promise<CloudSyncSummary | null>;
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
  const { authReady, profileReady, isTestMode, user, userProfile, hasAnotaiAccess, signOutAccount, exitTestMode } =
    useAuth();
  const {
    isLoading,
    isOnline,
    records,
    conflicts,
    setActiveConflictId,
    openSettingsTab,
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
  const [syncReviewIssues, setSyncReviewIssues] = useState<SyncReviewIssue[]>([]);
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
    setSyncReviewIssues([]);
    lastPushedDashAtRef.current = null;
    if (!user) {
      initialSyncedUidRef.current = null;
      financeOnlyPulledUidRef.current = null;
      setFinanceOnlyInitDoneUid(null);
    }
  }, [user?.uid]);

  const dismissSyncReviewIssue = useCallback((id: string) => {
    setSyncReviewIssues((prev) => prev.filter((item) => item.id !== id));
  }, []);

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
    async (options?: {
      silent?: boolean;
      source?: 'initial' | 'auto' | 'manual';
    }): Promise<CloudSyncSummary | null> => {
      const source = options?.source ?? (options?.silent ? 'auto' : 'manual');
      const silent = options?.silent ?? source === 'auto';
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
      if (!hasAnotaiAccess) {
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
        if (!silent) {
          notify(msg, 'alert', {
            actionLabel: 'Revisar',
            onClick: () => openSettingsTab('dados'),
          });
        }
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

        // 2. Build sealed local payload WITH tombstones so deletions propagate reliably
        const rawLocalPayload = await buildBackupPayload({
          includeDecryptedSensitive: false,
          includeTombstones: true,
        });
        let localPayload =
          vaultMetadataToPush &&
          (!rawLocalPayload.vaultMetadata ||
            vaultMetadataToPush.updatedAt > rawLocalPayload.vaultMetadata.updatedAt)
            ? { ...rawLocalPayload, vaultMetadata: vaultMetadataToPush }
            : rawLocalPayload;
        if (resolvedDashboardConfig) {
          localPayload = { ...localPayload, dashboardConfig: resolvedDashboardConfig };
        }

        // 3. Push diffed newer/new items and pending deletions (isolating failing/conflicted docs)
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

        // 4. Build non-blocking review issues for entity conflicts and isolated push errors
        const failedEntityIds = new Set<string>(push.failedItems.map((f) => f.entityId));
        const nextIssues: SyncReviewIssue[] = [];
        for (const blockedId of blockedEntityIds) {
          const meta = resolveEntityMeta(blockedId, localPayload, syncQueue);
          nextIssues.push({
            id: `conflict_${blockedId}`,
            entityType: meta.entityType,
            entityId: blockedId,
            label: meta.label,
            kind: 'conflict',
            message:
              'Editado recentemente em outro dispositivo antes deste sync. Mantido na fila de revisão para não sobrescrever.',
            detectedAt: push.syncedAt,
          });
        }
        for (const failed of push.failedItems) {
          nextIssues.push({
            id: `error_${failed.docId}`,
            entityType: failed.entityType,
            entityId: failed.entityId,
            label: failed.label,
            kind: 'error',
            message: failed.message,
            detectedAt: push.syncedAt,
          });
        }
        setSyncReviewIssues(nextIssues);

        // 5. Clear synced local queue items silently while preserving conflicted/failed items
        const keepQueueIds = new Set<string>([
          ...blockedRecordIds,
          ...blockedEntityIds,
          ...failedEntityIds,
        ]);
        if (syncQueueCount > 0) {
          await clearSyncQueue(keepQueueIds, { silent: true });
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
          failedItemsCount: push.failedItems.length,
        };
        setLastSyncedAt(push.syncedAt);
        setLastSyncSummary(summary);
        lastErrorAtRef.current = 0;

        const timeLabel = formatSyncTimeHHMM(push.syncedAt);
        const totalSent = push.uploadedDocs + push.updatedDocs + push.deletedDocs;
        const totalRecv = pulledRecordsAdded + pulledRecordsUpdated + pulledOtherAdded;
        const existingPendingConflict = conflicts.find((c) => c.status === 'pendente');
        const hasNewOrPendingConflicts =
          conflictCount > 0 || blockedEntityIds.size > 0 || Boolean(existingPendingConflict);
        const hasFailedItems = push.failedItems.length > 0;

        if (hasNewOrPendingConflicts || hasFailedItems) {
          const totalIssues =
            Math.max(conflictCount, existingPendingConflict ? 1 : 0) +
            blockedEntityIds.size +
            push.failedItems.length;
          const prefix =
            totalSent > 0
              ? `Sincronizado às ${timeLabel} (${totalSent} enviado(s))`
              : `Sincronizado às ${timeLabel}`;
          const issueText = hasFailedItems && !hasNewOrPendingConflicts
            ? `${push.failedItems.length} item(ns) falhou(aram) e foi(ram) isolado(s)`
            : `${Math.max(1, totalIssues)} conflito(s)/pendência(s) aguardando revisão`;
          notify(`${prefix} · ${issueText}.`, 'alert', {
            actionLabel: 'Revisar',
            durationMs: 9000,
            onClick: () => {
              openSettingsTab('dados');
              if (existingPendingConflict) {
                setActiveConflictId(existingPendingConflict.id);
              }
            },
          });
        } else if (!silent) {
          if (push.skippedUnencryptedSensitive > 0) {
            notify(
              `Sincronizado às ${timeLabel} · ${push.skippedUnencryptedSensitive} item(ns) sensível(is) permaneceu(ram) local até ativar o cofre.`,
              'ok'
            );
          } else if (totalSent > 0 && totalRecv > 0) {
            notify(
              `Sincronizado às ${timeLabel} · ${totalSent} enviado(s) e ${totalRecv} recebido(s).`,
              'ok'
            );
          } else if (totalSent > 0) {
            notify(
              `Sincronizado às ${timeLabel} · ${totalSent} ${totalSent === 1 ? 'registro enviado' : 'registros enviados'}.`,
              'ok'
            );
          } else if (totalRecv > 0) {
            notify(
              `Sincronizado às ${timeLabel} · ${totalRecv} ${totalRecv === 1 ? 'registro recebido' : 'registros recebidos'}.`,
              'ok'
            );
          } else {
            notify(`Sincronizado às ${timeLabel} · Tudo atualizado.`, 'ok');
          }
        }

        return summary;
      } catch (err) {
        lastErrorAtRef.current = Date.now();
        const msg = friendlySyncError(err);
        setSyncError(msg);
        if (!silent || source === 'initial') {
          notify(msg, 'alert', {
            actionLabel: 'Revisar',
            durationMs: 8000,
            onClick: () => openSettingsTab('dados'),
          });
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
      dashboardConfigUpdatedAt,
      deviceId,
      deviceLabel,
      hasAnotaiAccess,
      isLoading,
      isOnline,
      isTestMode,
      lastSyncedAt,
      mergeBackupPayload,
      notify,
      openSettingsTab,
      profileReady,
      setActiveConflictId,
      syncQueue,
      syncQueueCount,
      user,
      userProfile,
    ]
  );

  const retrySyncIssues = useCallback(
    () => syncNow({ silent: false, source: 'manual' }),
    [syncNow]
  );

  // Initial sync once per authenticated session with Anotaí (Core) access
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (!authReady || !profileReady || !user || !hasAnotaiAccess || !isOnline || isLoading || !autoSyncEnabled) return;
    if (initialSyncedUidRef.current === user.uid) return;
    initialSyncedUidRef.current = user.uid;
    const timer = window.setTimeout(() => {
      void syncNow({ silent: false, source: 'initial' });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [authReady, autoSyncEnabled, hasAnotaiAccess, isLoading, isOnline, isTestMode, profileReady, syncNow, user]);

  // Gentle debounced auto-sync when local queue has pending edits (with 60s error cooldown)
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (!authReady || !profileReady || !user || !hasAnotaiAccess || !isOnline || isLoading || !autoSyncEnabled) return;
    if (syncQueueCount === 0) return;
    if (initialSyncedUidRef.current !== user.uid) return;
    if (Date.now() - lastErrorAtRef.current < 60_000) return;

    const timer = window.setTimeout(() => {
      void syncNow({ silent: true, source: 'auto' });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [authReady, autoSyncEnabled, hasAnotaiAccess, isLoading, isOnline, isTestMode, profileReady, syncNow, syncQueueCount, user]);

  // Debounced push of Início customization (dashboardConfig) to users/{uid}/config/main
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (
      !authReady ||
      !profileReady ||
      !user ||
      !userProfile ||
      !user.emailVerified ||
      !hasAnotaiAccess ||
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

    const profileRole = userProfile.role;
    const profileModules = userProfile.modules;
    const timer = window.setTimeout(() => {
      void pushConfigMainDashboard({
        uid: user.uid,
        displayName: user.displayName || 'Usuário Anotaí',
        email: user.email || '',
        role: profileRole,
        modules: profileModules,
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
    userProfile,
    hasAnotaiAccess,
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
      hasAnotaiAccess ||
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
    hasAnotaiAccess,
  ]);

  // Debounced Vault metadata & encrypted Gemini API key push for finance_only accounts
  useEffect(() => {
    if (isTestMode || isSandboxSessionActive()) return;
    if (
      !authReady ||
      !profileReady ||
      !user ||
      !user.emailVerified ||
      hasAnotaiAccess ||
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
          await clearSyncQueue(keepOtherIds, { silent: true });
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
    hasAnotaiAccess,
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
        syncReviewIssues,
        dismissSyncReviewIssue,
        retrySyncIssues,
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
