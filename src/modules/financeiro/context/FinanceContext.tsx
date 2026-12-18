import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { auth, FIREBASE_CONFIGURED } from '../../../lib/firebase';
import { useAuth } from '../../../context/AuthContext';
import { useGoogleWorkspace } from '../../../context/GoogleWorkspaceContext';
import { useAnotai as useHostAnotai } from '../../../context/AnotaiContext';
import type { GoogleWorkspaceUserInfo } from '../../../services/googleAuth';
import { SANDBOX_TEST_UID } from '../../../utils/rbac';
import {
  getAllTipsForModule,
  getVisibleTipsForModule,
  type ContextualTip,
} from '../../../utils/tips';
import type { ParsedBackupPayload } from '../utils/exporters';
import { localRepo } from '../../../db/indexedDb';
import { useFinanceBills } from '../../../hooks/useFinanceBills';
import {
  resetSandboxBillsCache,
  type UrgentBillItem,
} from '../../../services/billsSync';
import type {
  ConfigKey,
  ConfigStoreMap,
  FinanceBill,
  FinanceBillInput,
  FinanceInboxConfirmScope,
  FinanceInboxItem,
  FinanceUser,
  Modality,
  PartnerLink,
  SharedExpenseRef,
  SyncStatus,
  ThemePreference,
  ToastState,
  Transaction,
  UserRole,
} from '../types/finance';
import {
  FinanceIdbStore,
  createDefaultConfigs,
  createDefaultSyncMeta,
  createSandboxDemoIncomingShares,
  type SyncMetaRecord,
} from '../storage/idbStore';
import { ShoppingIdbStore } from '../storage/shoppingIdbStore';
import {
  buildShareRefPayload,
  publishEmailLookupIndex,
  pullUserFinanceFromFirestore,
  pushIndividualConfigToFirestore,
  pushTransactionsBatchToFirestore,
  resolvePartnerByEmailOrUid,
  respondIncomingShareRef,
  subscribeFinanceInbox,
  subscribeIncomingShares,
  testFinanceFirestoreConnection,
  upsertFinanceInboxItemFirestore,
  upsertPunctualShareRef,
} from '../services/firestoreSync';
import { dupId, nowHM } from '../utils/format';
import { migrateRow } from '../utils/financeRules';
import {
  resolveCoupleSpaceForShopping,
  subscribeCoupleSpaceForShopping,
} from '../services/shoppingSync';
import { reconcileTransactionsByClientId } from '../utils/txSyncMerge';

export interface BatchImportProgress {
  phase: 'preparing' | 'indexeddb' | 'firestore' | 'done';
  processed: number;
  total: number;
  batchIndex: number;
  totalBatches: number;
  label: string;
}

interface FinanceContextValue {
  user: FinanceUser;
  role: UserRole;
  realRole: UserRole;
  isTestMode: boolean;
  ready: boolean;
  dbName: string;
  coupleId: string | null;

  // Theme & Tips Mode (unified with host Anotaí)
  theme: ThemePreference;
  isDark: boolean;
  setTheme: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  showTips: boolean;
  setShowTips: (enabled: boolean) => void;
  toggleShowTips: () => void;
  dismissedTipIds: string[];
  visibleFinanceTips: ContextualTip[];
  allFinanceTipsCount: number;
  dismissTip: (tipId: string) => void;
  restoreFinanceTips: () => void;

  // Partner & Punctual Sharing
  partnerLink: PartnerLink | null;
  incomingShares: SharedExpenseRef[];
  savePartnerLink: (emailOrUid: string) => Promise<void>;
  clearPartnerLink: () => Promise<void>;
  shareTransactionWithPartner: (
    txId: number,
    totalVal: number,
    myVal: number,
    partnerVal: number
  ) => Promise<void>;
  validateIncomingShare: (
    shareId: string,
    decision: 'accept' | 'reject',
    customPartnerVal?: number
  ) => Promise<void>;

  // Data (Unified Single User Ledger, Private Financial Inbox & Payable Bills)
  allTransactions: Transaction[];
  bills: FinanceBill[];
  pendingBills: FinanceBill[];
  paidBills: FinanceBill[];
  urgentBills: UrgentBillItem[];
  addBill: (input: FinanceBillInput) => Promise<FinanceBill>;
  markBillAsPaid: (bill: FinanceBill) => Promise<FinanceBill>;
  reopenBill: (bill: FinanceBill) => Promise<FinanceBill>;
  deleteBill: (bill: FinanceBill) => Promise<void>;
  financeInboxItems: FinanceInboxItem[];
  pendingFinanceInbox: FinanceInboxItem[];
  confirmFinanceInboxItem: (
    itemId: string,
    options: {
      bank: string;
      cat: string;
      mod: Modality;
      txDate: string;
      scope: FinanceInboxConfirmScope;
    }
  ) => Promise<void>;
  discardFinanceInboxItem: (itemId: string) => Promise<void>;
  configs: ConfigStoreMap;
  syncStatus: SyncStatus;
  toast: ToastState | null;
  dismissToast: () => void;
  showToast: (message: string, undo?: () => void) => void;

  // Data mutations (Local-First IDB + background Firestore sync when !isTestMode)
  replaceTransactions: (nextRows: Transaction[], changedIds?: number[]) => void;
  addTransactions: (rowsToAdd: Omit<Transaction, 'id'>[]) => Transaction[];
  addTransactionsBatch: (
    rowsToAdd: Omit<Transaction, 'id'>[],
    onProgress?: (progress: BatchImportProgress) => void
  ) => Promise<{ created: Transaction[]; syncedToCloud: boolean; errorMessage?: string }>;
  updateTransaction: (id: number, patch: Partial<Transaction>) => void;
  deleteTransaction: (id: number) => void;
  bulkUpdateTransactions: (ids: Set<number>, updater: (tx: Transaction) => Transaction) => void;
  updateConfig: <K extends ConfigKey>(key: K, value: ConfigStoreMap[K]) => void;
  resetSandboxData: () => Promise<void>;
  clearLocalCache: () => Promise<void>;
  syncNow: (options?: { silent?: boolean }) => Promise<void>;

  // Navigation & Auth Integration
  navigateToAnotai: () => void;
  signOut: () => Promise<void>;
  connectGoogleAccount: () => Promise<void>;
  applyBackupPayload: (
    parsed: ParsedBackupPayload,
    mode: 'replace' | 'merge'
  ) => { addedCount: number; totalCount: number };
  googleUser: GoogleWorkspaceUserInfo | null;
  googleRememberedEmail: string | null;
  isGoogleConnected: boolean;
  googleAuthLoading: boolean;
  connectGoogleWorkspace: () => Promise<boolean>;
  disconnectGoogleWorkspace: () => Promise<void>;
  handleGoogleAuthExpired: () => void;
  previewRoleOverride: UserRole | null;
  setPreviewRoleOverride: (role: UserRole | null) => void;
  switchTestMode: (nextTestMode: boolean) => void;
}

const FinanceContext = createContext<FinanceContextValue | null>(null);

const FALLBACK_USER: FinanceUser = {
  uid: SANDBOX_TEST_UID,
  email: 'sandbox@anotai.local',
  displayName: 'Modo de Teste (Sandbox)',
};

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user: authUser,
    userProfile,
    isTestMode,
    enterTestMode,
    exitTestMode,
    signInWithGoogle,
    signOutAccount,
  } = useAuth();
  const {
    googleUser,
    googleRememberedEmail,
    isGoogleConnected,
    googleAuthLoading,
    connectWorkspace,
    disconnectWorkspace,
    markWorkspaceAuthExpired,
  } = useGoogleWorkspace();
  const {
    theme: hostTheme,
    resolvedTheme,
    setTheme: setHostTheme,
    toggleTheme: toggleHostTheme,
    setActiveModule,
    showTips,
    setShowTips,
    toggleShowTips: toggleHostTips,
    dismissedTipIds,
    dismissTip,
    restoreModuleTips,
    updateRecord: hostUpdateRecord,
  } = useHostAnotai();

  const effectiveUser: FinanceUser = useMemo(() => {
    if (!authUser) return FALLBACK_USER;
    return {
      uid: authUser.uid,
      email: authUser.email || '',
      displayName: authUser.displayName || authUser.email || 'Conta pessoal',
    };
  }, [authUser]);

  const realRole: UserRole = userProfile?.role ?? (isTestMode ? 'admin' : 'finance_only');
  const [previewRoleOverride, setPreviewRoleOverride] = useState<UserRole | null>(null);
  const role: UserRole =
    realRole === 'admin' && previewRoleOverride ? previewRoleOverride : realRole;

  useEffect(() => {
    if (realRole !== 'admin' && previewRoleOverride !== null) {
      setPreviewRoleOverride(null);
    }
  }, [realRole, previewRoleOverride]);

  const [incomingShares, setIncomingShares] = useState<SharedExpenseRef[]>([]);
  const [financeInboxItems, setFinanceInboxItems] = useState<FinanceInboxItem[]>([]);
  const [ready, setReady] = useState<boolean>(false);

  const [allTransactions, setAllTransactions] = useState<Transaction[]>([]);
  const [configs, setConfigs] = useState<ConfigStoreMap>(createDefaultConfigs);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    state: isTestMode ? 'sandbox' : 'local',
    message: isTestMode ? 'Modo Sandbox isolado' : 'Local-First (IndexedDB)',
    lastSyncedAt: '',
  });
  const [toast, setToast] = useState<ToastState | null>(null);

  const storeRef = useRef<FinanceIdbStore | null>(null);
  const syncMetaRef = useRef<SyncMetaRecord>(createDefaultSyncMeta());
  const knownDocIdsRef = useRef<Set<string>>(new Set());
  const unsubSharesRef = useRef<(() => void) | null>(null);
  const unsubInboxRef = useRef<(() => void) | null>(null);
  const pushTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const syncingRef = useRef<boolean>(false);
  const initialCloudSyncUidRef = useRef<string | null>(null);

  const txStateRef = useRef<Transaction[]>([]);
  const cfgStateRef = useRef<ConfigStoreMap>(configs);
  const inboxStateRef = useRef<FinanceInboxItem[]>([]);
  txStateRef.current = allTransactions;
  cfgStateRef.current = configs;
  inboxStateRef.current = financeInboxItems;

  const inboxStorageUid = isTestMode ? SANDBOX_TEST_UID : effectiveUser.uid;

  const partnerLink: PartnerLink | null = configs.partner?.partnerLink ?? null;
  const [coupleId, setCoupleId] = useState<string | null>(isTestMode ? 'couple_sandbox_casal' : null);

  useEffect(() => {
    if (isTestMode) {
      setCoupleId('couple_sandbox_casal');
      return;
    }
    if (!effectiveUser?.uid) return;
    const unsub = subscribeCoupleSpaceForShopping(
      effectiveUser.uid,
      partnerLink,
      isTestMode,
      (cid) => {
        setCoupleId(cid);
      }
    );
    return unsub;
  }, [effectiveUser?.uid, partnerLink, isTestMode]);

  const theme: ThemePreference = hostTheme === 'system' ? 'auto' : hostTheme;
  const isDark = resolvedTheme === 'dark';

  const setTheme = useCallback(
    (pref: ThemePreference) => {
      setHostTheme(pref === 'auto' ? 'system' : pref);
    },
    [setHostTheme]
  );

  const showToast = useCallback((message: string, undo?: () => void) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, undo });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, undo ? 9000 : 4500);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  const flushPush = useCallback(async () => {
    if (isTestMode || !FIREBASE_CONFIGURED || !effectiveUser.uid || syncingRef.current) return;
    if (!auth.currentUser || auth.currentUser.uid !== effectiveUser.uid) return;
    if (!auth.currentUser.emailVerified) return;

    const meta = syncMetaRef.current;
    const hasDirty =
      meta.dirtyConfigs.length > 0 ||
      meta.dirtyTxIds.length > 0 ||
      meta.deletedTxIds.length > 0;

    if (!hasDirty) return;

    syncingRef.current = true;
    setSyncStatus((prev) => ({ ...prev, state: 'syncing', message: 'Sincronizando...' }));
    try {
      for (const cfgKey of [...meta.dirtyConfigs]) {
        await pushIndividualConfigToFirestore(
          effectiveUser.uid,
          cfgKey,
          cfgStateRef.current[cfgKey],
          isTestMode
        );
        meta.dirtyConfigs = meta.dirtyConfigs.filter((k) => k !== cfgKey);
      }

      const dirtyIdSet = new Set(meta.dirtyTxIds);
      const upsertRows = txStateRef.current.filter((r) => dirtyIdSet.has(r.id));
      const deleteIds = meta.deletedTxIds.map((id) => ({ id }));

      if (upsertRows.length || deleteIds.length) {
        await pushTransactionsBatchToFirestore(effectiveUser.uid, isTestMode, {
          upsertRows,
          deleteIds,
          knownDocIds: knownDocIdsRef.current,
        });
      }

      meta.dirtyTxIds = [];
      meta.deletedTxIds = [];
      const ts = nowHM();
      meta.lastSyncedAt = ts;
      await storeRef.current?.saveSyncMeta(meta);
      setSyncStatus({ state: 'ok', message: `Firestore OK (${ts})`, lastSyncedAt: ts });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao sincronizar com Firestore';
      setSyncStatus({
        state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
        message: msg,
        lastSyncedAt: meta.lastSyncedAt || '',
      });
    } finally {
      syncingRef.current = false;
    }
  }, [isTestMode, effectiveUser.uid]);

  const schedulePush = useCallback(() => {
    if (isTestMode || !FIREBASE_CONFIGURED) return;
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    pushTimerRef.current = window.setTimeout(() => {
      void flushPush();
    }, 600);
  }, [isTestMode, flushPush]);

  const syncFromCloud = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (isTestMode || !FIREBASE_CONFIGURED || !authUser || !effectiveUser.uid) return;
      if (effectiveUser.uid === SANDBOX_TEST_UID) return;
      if (!auth.currentUser || auth.currentUser.uid !== effectiveUser.uid) return;
      if (syncingRef.current) return;

      if (pushTimerRef.current) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }

      syncingRef.current = true;
      setSyncStatus((prev) => ({ ...prev, state: 'syncing', message: 'Sincronizando...' }));
      try {
        await testFinanceFirestoreConnection();
        if (auth.currentUser.emailVerified && effectiveUser.email) {
          await publishEmailLookupIndex(
            effectiveUser.uid,
            effectiveUser.email,
            effectiveUser.displayName,
            isTestMode
          );
        }

        const cloudData = await pullUserFinanceFromFirestore(effectiveUser.uid, isTestMode);
        if (!cloudData) {
          setSyncStatus((prev) => ({
            ...prev,
            state: 'local',
            message: 'Local-First (IndexedDB)',
          }));
          return;
        }

        const meta = syncMetaRef.current;
        knownDocIdsRef.current = new Set(cloudData.existingDocIds);

        // Merge configs (preserve dirty local configs; pull clean cloud configs)
        const nextConfigs = { ...cfgStateRef.current };
        for (const [k, v] of Object.entries(cloudData.configs) as Array<
          [ConfigKey, ConfigStoreMap[ConfigKey]]
        >) {
          if (!meta.dirtyConfigs.includes(k) && v) {
            (nextConfigs as unknown as Record<string, unknown>)[k] = v;
            await storeRef.current?.saveConfig(k, v);
          }
        }
        setConfigs(nextConfigs);

        // Reconcile local transactions vs Firestore by clientId (`tx.id`):
        // - Incorporates missing cloud documents locally
        // - Schedules all pending/local-only transactions for batch upload (writeBatch)
        const reconciliation = reconcileTransactionsByClientId({
          localRows: txStateRef.current,
          cloudRows: cloudData.transactions,
          dirtyTxIds: meta.dirtyTxIds,
          deletedTxIds: meta.deletedTxIds,
        });

        txStateRef.current = reconciliation.mergedTransactions;
        setAllTransactions(reconciliation.mergedTransactions);
        await storeRef.current?.replaceAllTransactions(reconciliation.mergedTransactions);

        let pushedTxCount = 0;

        if (auth.currentUser.emailVerified) {
          for (const cfgKey of [...meta.dirtyConfigs]) {
            await pushIndividualConfigToFirestore(
              effectiveUser.uid,
              cfgKey,
              cfgStateRef.current[cfgKey],
              isTestMode
            );
            meta.dirtyConfigs = meta.dirtyConfigs.filter((k) => k !== cfgKey);
          }

          if (
            reconciliation.upsertRowsToPush.length > 0 ||
            reconciliation.deleteIdsToPush.length > 0
          ) {
            await pushTransactionsBatchToFirestore(effectiveUser.uid, isTestMode, {
              upsertRows: reconciliation.upsertRowsToPush,
              deleteIds: reconciliation.deleteIdsToPush,
              knownDocIds: knownDocIdsRef.current,
              onBatchCommitted: async (evt) => {
                const committedSet = new Set(evt.committedTxIds);
                const deletedSet = new Set(evt.deletedTxIds);
                meta.dirtyTxIds = meta.dirtyTxIds.filter((id) => !committedSet.has(id));
                meta.deletedTxIds = meta.deletedTxIds.filter((id) => !deletedSet.has(id));
                pushedTxCount += evt.committedTxIds.length + evt.deletedTxIds.length;
                await storeRef.current?.saveSyncMeta(meta);
              },
            });
          }
        }

        const ts = nowHM();
        meta.lastSyncedAt = ts;
        await storeRef.current?.saveSyncMeta(meta);
        initialCloudSyncUidRef.current = effectiveUser.uid;
        setSyncStatus({ state: 'ok', message: `Firestore OK (${ts})`, lastSyncedAt: ts });

        if (!silent) {
          if (pushedTxCount > 0 || reconciliation.incorporatedFromCloudCount > 0) {
            showToast(
              `Sincronizado (${pushedTxCount} enviado(s), ${reconciliation.incorporatedFromCloudCount} incorporado(s)).`
            );
          } else {
            showToast('Tudo já está atualizado com a nuvem.');
          }
        }

        if (
          meta.dirtyConfigs.length > 0 ||
          meta.dirtyTxIds.length > 0 ||
          meta.deletedTxIds.length > 0
        ) {
          schedulePush();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Modo offline local';
        setSyncStatus({
          state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
          message: msg,
          lastSyncedAt: syncMetaRef.current.lastSyncedAt || '',
        });
        if (!silent) {
          showToast(msg);
        }
      } finally {
        syncingRef.current = false;
      }
    },
    [
      isTestMode,
      authUser,
      effectiveUser.uid,
      effectiveUser.email,
      effectiveUser.displayName,
      schedulePush,
      showToast,
    ]
  );

  useEffect(() => {
    let active = true;
    setReady(false);

    if (unsubSharesRef.current) {
      unsubSharesRef.current();
      unsubSharesRef.current = null;
    }
    if (unsubInboxRef.current) {
      unsubInboxRef.current();
      unsubInboxRef.current = null;
    }
    if (storeRef.current) {
      storeRef.current.close();
      storeRef.current = null;
    }

    const store = new FinanceIdbStore(effectiveUser.uid, isTestMode);
    storeRef.current = store;
    knownDocIdsRef.current = new Set();

    const handleInboxRefreshEvent = () => {
      void localRepo.loadFinanceInbox(inboxStorageUid).then((rows) => {
        if (!active) return;
        inboxStateRef.current = rows;
        setFinanceInboxItems(rows);
      });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('anotai:finance-inbox-updated', handleInboxRefreshEvent);
    }

    (async () => {
      await store.open();
      const [loaded, localInbox] = await Promise.all([
        store.loadAll(),
        localRepo.loadFinanceInbox(inboxStorageUid),
      ]);
      if (!active) return;

      syncMetaRef.current = loaded.meta;
      setAllTransactions(loaded.transactions);
      setConfigs(loaded.configs);
      inboxStateRef.current = localInbox;
      setFinanceInboxItems(localInbox);

      if (isTestMode) {
        if (!loaded.configs.partner?.partnerLink) {
          const demoPartner: PartnerLink = {
            partnerUid: 'casal-sandbox',
            partnerEmail: 'casal@anotai.app',
            partnerName: 'Casal (Demo)',
          };
          const updatedPartnerCfg = { partnerLink: demoPartner };
          await store.saveConfig('partner', updatedPartnerCfg);
          if (active) {
            setConfigs((prev) => ({ ...prev, partner: updatedPartnerCfg }));
          }
        }
        setIncomingShares(createSandboxDemoIncomingShares(effectiveUser.uid));
        setSyncStatus({
          state: 'sandbox',
          message: 'Modo Sandbox (IndexedDB isolado · sem gravação na nuvem)',
          lastSyncedAt: '',
        });
        setReady(true);
        return;
      }

      setIncomingShares([]);
      setSyncStatus({
        state: 'local',
        message: 'Local-First (IndexedDB)',
        lastSyncedAt: loaded.meta.lastSyncedAt || '',
      });
      setReady(true);

      await syncFromCloud({ silent: true });

      if (active && FIREBASE_CONFIGURED && auth.currentUser?.uid === effectiveUser.uid) {
        unsubSharesRef.current = subscribeIncomingShares(effectiveUser.uid, false, (items) => {
          setIncomingShares(items);
        });
        unsubInboxRef.current = subscribeFinanceInbox(effectiveUser.uid, false, (cloudItems) => {
          void (async () => {
            const currentLocal = await localRepo.loadFinanceInbox(inboxStorageUid);
            if (!active) return;
            const cloudIds = new Set(cloudItems.map((c) => c.id));
            const mergedMap = new Map<string, FinanceInboxItem>();
            for (const localItem of currentLocal) {
              mergedMap.set(localItem.id, localItem);
            }
            for (const cloudItem of cloudItems) {
              const existing = mergedMap.get(cloudItem.id);
              if (!existing || cloudItem.updatedAt >= existing.updatedAt) {
                mergedMap.set(cloudItem.id, cloudItem);
              }
            }
            const merged = Array.from(mergedMap.values()).sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt)
            );
            inboxStateRef.current = merged;
            setFinanceInboxItems(merged);
            await localRepo.saveFinanceInboxBatch(inboxStorageUid, merged);

            if (auth.currentUser?.emailVerified) {
              for (const localItem of currentLocal) {
                if (!cloudIds.has(localItem.id)) {
                  void upsertFinanceInboxItemFirestore(effectiveUser.uid, localItem, false).catch(
                    () => {}
                  );
                }
              }
            }
          })();
        });
      }
    })().catch((err) => {
      console.error('Erro ao iniciar armazenamento IndexedDB financeiro:', err);
      if (active) setReady(true);
    });

    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('anotai:finance-inbox-updated', handleInboxRefreshEvent);
      }
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      if (unsubSharesRef.current) {
        unsubSharesRef.current();
        unsubSharesRef.current = null;
      }
      if (unsubInboxRef.current) {
        unsubInboxRef.current();
        unsubInboxRef.current = null;
      }
      store.close();
    };
  }, [effectiveUser.uid, inboxStorageUid, isTestMode, syncFromCloud]);

  // Automatic sync when Firebase token settles or browser reconnects (never gated on localStorage toggles)
  useEffect(() => {
    initialCloudSyncUidRef.current = null;
    if (isTestMode || !FIREBASE_CONFIGURED || !authUser || effectiveUser.uid === SANDBOX_TEST_UID) {
      return;
    }

    const unsubToken = onIdTokenChanged(auth, (fbUser) => {
      if (
        fbUser &&
        fbUser.uid === effectiveUser.uid &&
        initialCloudSyncUidRef.current !== effectiveUser.uid
      ) {
        void syncFromCloud({ silent: true });
      }
    });

    const onOnline = () => {
      void syncFromCloud({ silent: true });
    };
    window.addEventListener('online', onOnline);

    return () => {
      unsubToken();
      window.removeEventListener('online', onOnline);
    };
  }, [isTestMode, authUser, effectiveUser.uid, syncFromCloud]);

  const persistTransactions = useCallback(
    (nextRows: Transaction[], dirtyIds: number[], deletedIds: number[] = []) => {
      const sorted = [...nextRows].sort((a, b) =>
        a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id
      );
      txStateRef.current = sorted;
      setAllTransactions(sorted);
      void storeRef.current?.replaceAllTransactions(sorted);

      if (!isTestMode) {
        const meta = syncMetaRef.current;
        for (const id of dirtyIds) {
          if (!meta.dirtyTxIds.includes(id)) meta.dirtyTxIds.push(id);
        }
        for (const delId of deletedIds) {
          meta.dirtyTxIds = meta.dirtyTxIds.filter((x) => x !== delId);
          if (!meta.deletedTxIds.includes(delId)) meta.deletedTxIds.push(delId);
        }
        void storeRef.current?.saveSyncMeta(meta);
        schedulePush();
      }
    },
    [isTestMode, schedulePush]
  );

  const replaceTransactions = useCallback(
    (nextRows: Transaction[], changedIds?: number[]) => {
      const ids = changedIds || nextRows.map((r) => r.id);
      const prevIds = new Set(allTransactions.map((r) => r.id));
      const nextIdSet = new Set(nextRows.map((r) => r.id));
      const deletedIds = allTransactions
        .filter((r) => prevIds.has(r.id) && !nextIdSet.has(r.id))
        .map((r) => r.id);
      persistTransactions(nextRows, ids, deletedIds);
    },
    [allTransactions, persistTransactions]
  );

  const computeNextMaxTxId = useCallback((): number => {
    let maxId = txStateRef.current.reduce((mx, r) => Math.max(mx, r.id), 0);
    knownDocIdsRef.current.forEach((docId) => {
      const m = /^tx_(\d+)$/.exec(docId);
      if (m) {
        const parsed = Number(m[1]);
        if (Number.isFinite(parsed) && parsed > maxId) maxId = parsed;
      }
    });
    return maxId;
  }, []);

  const addTransactions = useCallback(
    (rowsToAdd: Omit<Transaction, 'id'>[]): Transaction[] => {
      let maxId = computeNextMaxTxId();
      const created: Transaction[] = rowsToAdd.map((r) => {
        maxId += 1;
        return migrateRow(
          {
            ...r,
            id: maxId,
            ownerId: effectiveUser.uid,
          },
          configs.categorias.ren
        );
      });
      const next = [...txStateRef.current, ...created];
      persistTransactions(
        next,
        created.map((c) => c.id)
      );
      return created;
    },
    [computeNextMaxTxId, effectiveUser.uid, configs.categorias.ren, persistTransactions]
  );

  const addTransactionsBatch = useCallback(
    async (
      rowsToAdd: Omit<Transaction, 'id'>[],
      onProgress?: (progress: BatchImportProgress) => void
    ): Promise<{ created: Transaction[]; syncedToCloud: boolean; errorMessage?: string }> => {
      if (rowsToAdd.length === 0) {
        return { created: [], syncedToCloud: true };
      }

      const total = rowsToAdd.length;
      const totalBatches = Math.max(1, Math.ceil(total / 400));

      onProgress?.({
        phase: 'preparing',
        processed: 0,
        total,
        batchIndex: 0,
        totalBatches,
        label: `Preparando ${total} lançamento(s)...`,
      });

      let maxId = computeNextMaxTxId();
      const created: Transaction[] = rowsToAdd.map((r) => {
        maxId += 1;
        return migrateRow(
          {
            ...r,
            id: maxId,
            ownerId: effectiveUser.uid,
          },
          configs.categorias.ren
        );
      });

      const sorted = [...txStateRef.current, ...created].sort((a, b) =>
        a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id
      );
      txStateRef.current = sorted;
      setAllTransactions(sorted);

      if (pushTimerRef.current) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }

      const meta = syncMetaRef.current;
      if (!isTestMode) {
        const dirtySet = new Set(meta.dirtyTxIds);
        created.forEach((c) => dirtySet.add(c.id));
        meta.dirtyTxIds = Array.from(dirtySet);
      }

      onProgress?.({
        phase: 'indexeddb',
        processed: 0,
        total,
        batchIndex: 0,
        totalBatches,
        label: `Gravando ${total} registro(s) no IndexedDB (transação única)...`,
      });

      if (storeRef.current) {
        await storeRef.current.upsertTransactionsBatch(created, !isTestMode ? meta : undefined);
      }

      const canCloudSync =
        !isTestMode &&
        FIREBASE_CONFIGURED &&
        Boolean(auth.currentUser) &&
        auth.currentUser?.uid === effectiveUser.uid &&
        Boolean(auth.currentUser?.emailVerified) &&
        (typeof navigator === 'undefined' || navigator.onLine !== false);

      if (!canCloudSync) {
        onProgress?.({
          phase: 'done',
          processed: total,
          total,
          batchIndex: totalBatches,
          totalBatches,
          label: isTestMode
            ? 'Salvo no Modo Sandbox (IndexedDB isolado).'
            : 'Salvo no dispositivo (IndexedDB). Sincronizará ao conectar.',
        });
        return { created, syncedToCloud: false };
      }

      // Wait briefly if a background flush is active so batch commits don't race
      let waitSteps = 0;
      while (syncingRef.current && waitSteps < 30) {
        await new Promise((res) => setTimeout(res, 100));
        waitSteps++;
      }

      syncingRef.current = true;
      setSyncStatus((prev) => ({
        ...prev,
        state: 'syncing',
        message: `Importando lote (0/${total})...`,
      }));

      onProgress?.({
        phase: 'firestore',
        processed: 0,
        total,
        batchIndex: 0,
        totalBatches,
        label: `Enviando para o Firestore em ${totalBatches} lote(s) de até 400...`,
      });

      try {
        await pushTransactionsBatchToFirestore(effectiveUser.uid, isTestMode, {
          upsertRows: created,
          deleteIds: [],
          knownDocIds: knownDocIdsRef.current,
          onBatchCommitted: async (evt) => {
            const committedSet = new Set(evt.committedTxIds);
            meta.dirtyTxIds = meta.dirtyTxIds.filter((id) => !committedSet.has(id));
            await storeRef.current?.saveSyncMeta(meta);
            onProgress?.({
              phase: 'firestore',
              processed: evt.processedOps,
              total: evt.totalOps,
              batchIndex: evt.batchIndex,
              totalBatches: evt.totalBatches,
              label: `Lote ${evt.batchIndex}/${evt.totalBatches} gravado no Firestore (${evt.processedOps}/${evt.totalOps})`,
            });
          },
        });

        const ts = nowHM();
        meta.lastSyncedAt = ts;
        await storeRef.current?.saveSyncMeta(meta);
        setSyncStatus({ state: 'ok', message: `Firestore OK (${ts})`, lastSyncedAt: ts });

        onProgress?.({
          phase: 'done',
          processed: total,
          total,
          batchIndex: totalBatches,
          totalBatches,
          label: `${total} lançamento(s) sincronizado(s) com o Firestore.`,
        });

        if (meta.dirtyConfigs.length > 0 || meta.dirtyTxIds.length > 0 || meta.deletedTxIds.length > 0) {
          schedulePush();
        }
        return { created, syncedToCloud: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao sincronizar lotes no Firestore';
        setSyncStatus({
          state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
          message: msg,
          lastSyncedAt: meta.lastSyncedAt || '',
        });
        onProgress?.({
          phase: 'done',
          processed: total,
          total,
          batchIndex: totalBatches,
          totalBatches,
          label: 'Salvo no IndexedDB. Pendências serão reenviadas na próxima sincronização.',
        });
        return { created, syncedToCloud: false, errorMessage: msg };
      } finally {
        syncingRef.current = false;
      }
    },
    [computeNextMaxTxId, effectiveUser.uid, configs.categorias.ren, isTestMode, schedulePush]
  );

  const updateTransaction = useCallback(
    (id: number, patch: Partial<Transaction>) => {
      const existing = allTransactions.find((r) => r.id === id);
      if (!existing) return;
      const updated = migrateRow(
        {
          ...existing,
          ...patch,
        },
        configs.categorias.ren
      );
      const next = allTransactions.map((r) => (r.id === id ? updated : r));
      persistTransactions(next, [id], []);
    },
    [allTransactions, configs.categorias.ren, persistTransactions]
  );

  const deleteTransaction = useCallback(
    (id: number) => {
      const target = allTransactions.find((r) => r.id === id);
      if (!target) return;
      const snapshot = { ...target };
      const next = allTransactions.filter((r) => r.id !== id);
      persistTransactions(next, [], [id]);
      showToast(`Excluído: ${target.desc}`, () => {
        const restored = [...txStateRef.current, snapshot];
        persistTransactions(restored, [snapshot.id], []);
      });
    },
    [allTransactions, persistTransactions, showToast]
  );

  const bulkUpdateTransactions = useCallback(
    (ids: Set<number>, updater: (tx: Transaction) => Transaction) => {
      const changed: number[] = [];
      const next = allTransactions.map((r) => {
        if (!ids.has(r.id)) return r;
        const updated = migrateRow(updater({ ...r }), configs.categorias.ren);
        changed.push(r.id);
        return updated;
      });
      persistTransactions(next, changed, []);
    },
    [allTransactions, configs.categorias.ren, persistTransactions]
  );

  const updateConfig = useCallback(
    <K extends ConfigKey>(key: K, value: ConfigStoreMap[K]) => {
      setConfigs((prev) => ({ ...prev, [key]: value }));
      void storeRef.current?.saveConfig(key, value);
      if (!isTestMode) {
        const meta = syncMetaRef.current;
        if (!meta.dirtyConfigs.includes(key)) meta.dirtyConfigs.push(key);
        void storeRef.current?.saveSyncMeta(meta);
        schedulePush();
      }
    },
    [isTestMode, schedulePush]
  );

  const savePartnerLink = useCallback(
    async (emailOrUid: string) => {
      const resolved = await resolvePartnerByEmailOrUid(emailOrUid, effectiveUser.uid, isTestMode);
      if (!resolved) {
        throw new Error(
          'Usuário não encontrado. Peça para o Casal acessar o aplicativo ao menos uma vez ou informe o UID.'
        );
      }
      updateConfig('partner', { partnerLink: resolved });
      if (!isTestMode) {
        void resolveCoupleSpaceForShopping(effectiveUser.uid, resolved, false).catch(() => {});
      }
      showToast(`Casal vinculado: ${resolved.partnerName}`);
    },
    [effectiveUser.uid, isTestMode, updateConfig, showToast]
  );

  const clearPartnerLink = useCallback(async () => {
    updateConfig('partner', { partnerLink: null });
    showToast('Vínculo do Casal removido.');
  }, [updateConfig, showToast]);

  const shareTransactionWithPartner = useCallback(
    async (txId: number, totalVal: number, myVal: number, partnerVal: number) => {
      if (!partnerLink) {
        throw new Error('Vincule primeiro o e-mail/UID do Casal em Configurações → Acesso & Casal.');
      }
      const tx = txStateRef.current.find((r) => r.id === txId);
      if (!tx) return;
      const wasAlreadyShared = Boolean(tx.sharedWith);
      const sharePayload = buildShareRefPayload({
        tx,
        sender: effectiveUser,
        partner: partnerLink,
        totalVal,
        myVal,
        partnerVal,
      });

      const updatedTx: Transaction = {
        ...tx,
        val: Math.round(myVal * 100) / 100,
        sharedWith: {
          shareId: sharePayload.shareId,
          partnerUid: partnerLink.partnerUid,
          partnerEmail: partnerLink.partnerEmail,
          partnerName: partnerLink.partnerName,
          totalVal: sharePayload.totalVal,
          myVal: sharePayload.senderVal,
          partnerVal: sharePayload.partnerVal,
          status: 'pending',
        },
      };
      const next = txStateRef.current.map((r) => (r.id === txId ? updatedTx : r));
      persistTransactions(next, [txId], []);

      if (!isTestMode) {
        await upsertPunctualShareRef(sharePayload, false, wasAlreadyShared);
      }
      showToast(`Referência enviada para validação de ${partnerLink.partnerName}.`);
    },
    [partnerLink, effectiveUser, isTestMode, persistTransactions, showToast]
  );

  const validateIncomingShare = useCallback(
    async (shareId: string, decision: 'accept' | 'reject', customPartnerVal?: number) => {
      const target = incomingShares.find((s) => s.shareId === shareId);
      if (!target) return;

      if (decision === 'reject') {
        if (!isTestMode) {
          await respondIncomingShareRef(
            effectiveUser.uid,
            shareId,
            {
              status: 'rejected',
              partnerVal: target.partnerVal,
              senderVal: target.senderVal,
              importedTxId: 0,
            },
            false
          );
        } else {
          setIncomingShares((prev) =>
            prev.map((s) => (s.shareId === shareId ? { ...s, status: 'rejected' } : s))
          );
        }
        showToast('Referência compartilhada recusada.');
        return;
      }

      const finalPartnerVal =
        typeof customPartnerVal === 'number' && Number.isFinite(customPartnerVal)
          ? Math.round(customPartnerVal * 100) / 100
          : target.partnerVal;
      const isAdjusted = Math.abs(finalPartnerVal - target.partnerVal) >= 0.01;
      const newSenderVal = isAdjusted
        ? Math.round((target.totalVal - finalPartnerVal) * 100) / 100
        : target.senderVal;

      let importedId = target.importedTxId || 0;
      const existingImported = importedId
        ? txStateRef.current.find((t) => t.id === importedId)
        : undefined;

      if (existingImported) {
        updateTransaction(existingImported.id, { val: finalPartnerVal });
      } else {
        const created = addTransactions([
          {
            date: target.date,
            bank: target.bank || 'Casal',
            desc: target.desc,
            cat: target.cat,
            val: finalPartnerVal,
            mod: target.mod,
            kind: '',
            ign: false,
            orig: target.desc,
            shareRefId: target.shareId,
          },
        ]);
        importedId = created[0]?.id || 0;
      }

      const nextStatus = isAdjusted ? 'adjusted' : 'accepted';
      if (!isTestMode) {
        await respondIncomingShareRef(
          effectiveUser.uid,
          shareId,
          {
            status: nextStatus,
            partnerVal: finalPartnerVal,
            senderVal: newSenderVal,
            importedTxId: importedId,
          },
          false
        );
      } else {
        setIncomingShares((prev) =>
          prev.map((s) =>
            s.shareId === shareId
              ? {
                  ...s,
                  status: nextStatus,
                  partnerVal: finalPartnerVal,
                  senderVal: newSenderVal,
                  importedTxId: importedId,
                }
              : s
          )
        );
      }
      showToast(
        isAdjusted
          ? 'Valor ajustado e lançamento adicionado ao seu painel.'
          : 'Lançamento compartilhado validado e adicionado ao seu painel.'
      );
    },
    [incomingShares, isTestMode, effectiveUser.uid, addTransactions, updateTransaction, showToast]
  );

  const confirmFinanceInboxItem = useCallback(
    async (
      itemId: string,
      options: {
        bank: string;
        cat: string;
        mod: Modality;
        txDate: string;
        scope: FinanceInboxConfirmScope;
      }
    ) => {
      const target = inboxStateRef.current.find((item) => item.id === itemId);
      if (!target || target.status !== 'pending') return;

      if (options.scope === 'compartilhado' && !partnerLink) {
        showToast('Vincule primeiro o e-mail/UID do Casal em Configurações.');
        return;
      }

      const finalDate = /^\d{4}-\d{2}-\d{2}$/.test(options.txDate) ? options.txDate : target.txDate;
      const totalVal = -Math.round(Math.abs(target.amount) * 100) / 100;
      const finalBank = options.bank.trim() || 'Outro';
      const finalCat = options.cat.trim() || 'Outros';

      const created = addTransactions([
        {
          date: finalDate,
          bank: finalBank,
          desc: target.description,
          cat: finalCat,
          val: totalVal,
          mod: options.mod,
          kind: 'variavel',
          ign: false,
          orig: target.description,
        },
      ]);

      const createdTx = created[0];
      if (options.scope === 'compartilhado' && partnerLink && createdTx) {
        const myVal = Math.round((totalVal / 2) * 100) / 100;
        const partnerVal = Math.round((totalVal - myVal) * 100) / 100;
        await shareTransactionWithPartner(createdTx.id, totalVal, myVal, partnerVal);
      }

      const nowIso = new Date().toISOString();
      const updatedItem: FinanceInboxItem = {
        ...target,
        txDate: finalDate,
        status: 'confirmed',
        confirmedTxId: createdTx?.id ?? null,
        sharedChoice: options.scope,
        bank: finalBank,
        cat: finalCat,
        updatedAt: nowIso,
      };
      const nextInbox = inboxStateRef.current.map((item) =>
        item.id === itemId ? updatedItem : item
      );
      inboxStateRef.current = nextInbox;
      setFinanceInboxItems(nextInbox);
      await localRepo.saveFinanceInboxItem(updatedItem);

      if (!isTestMode && effectiveUser.uid && auth.currentUser?.uid === effectiveUser.uid) {
        void upsertFinanceInboxItemFirestore(effectiveUser.uid, updatedItem, false).catch(() => {});
      }

      if (target.linkedRecordId && realRole === 'admin') {
        void hostUpdateRecord(
          target.linkedRecordId,
          { status: 'concluido' },
          'Gasto confirmado no Painel Financeiro'
        ).catch(() => {});
      }

      showToast(
        options.scope === 'compartilhado'
          ? 'Gasto confirmado, lançado e dividido (50/50) com o Casal.'
          : 'Gasto confirmado e lançado no Painel Financeiro.'
      );
    },
    [
      partnerLink,
      addTransactions,
      shareTransactionWithPartner,
      isTestMode,
      effectiveUser.uid,
      realRole,
      hostUpdateRecord,
      showToast,
    ]
  );

  const discardFinanceInboxItem = useCallback(
    async (itemId: string) => {
      const target = inboxStateRef.current.find((item) => item.id === itemId);
      if (!target || target.status !== 'pending') return;

      const updatedItem: FinanceInboxItem = {
        ...target,
        status: 'discarded',
        updatedAt: new Date().toISOString(),
      };
      const nextInbox = inboxStateRef.current.map((item) =>
        item.id === itemId ? updatedItem : item
      );
      inboxStateRef.current = nextInbox;
      setFinanceInboxItems(nextInbox);
      await localRepo.saveFinanceInboxItem(updatedItem);

      if (!isTestMode && effectiveUser.uid && auth.currentUser?.uid === effectiveUser.uid) {
        void upsertFinanceInboxItemFirestore(effectiveUser.uid, updatedItem, false).catch(() => {});
      }

      showToast('Lançamento descartado da Caixa de Entrada.');
    },
    [isTestMode, effectiveUser.uid, showToast]
  );

  const pendingFinanceInbox = useMemo(
    () => financeInboxItems.filter((item) => item.status === 'pending'),
    [financeInboxItems]
  );

  const resetSandboxData = useCallback(async () => {
    if (!isTestMode || !storeRef.current) return;
    await storeRef.current.clearFinanceStores();
    await new ShoppingIdbStore(effectiveUser.uid, true).clearShoppingStores();
    storeRef.current.close();
    await storeRef.current.open();
    const reloaded = await storeRef.current.loadAll();
    const localInbox = await localRepo.loadFinanceInbox(SANDBOX_TEST_UID);
    setAllTransactions(reloaded.transactions);
    setConfigs(reloaded.configs);
    inboxStateRef.current = localInbox;
    setFinanceInboxItems(localInbox);
    setIncomingShares(createSandboxDemoIncomingShares(effectiveUser.uid));
    resetSandboxBillsCache(effectiveUser.uid);
    showToast('Dados de demonstração do Modo Sandbox restaurados.');
  }, [isTestMode, effectiveUser.uid, showToast]);

  const clearLocalCache = useCallback(async () => {
    if (storeRef.current) {
      await storeRef.current.clearFinanceStores();
    }
    await new ShoppingIdbStore(effectiveUser.uid, isTestMode).clearShoppingStores();
    for (const item of inboxStateRef.current) {
      await localRepo.deleteFinanceInboxItem(inboxStorageUid, item.id);
    }
    inboxStateRef.current = [];
    setFinanceInboxItems([]);
    setAllTransactions([]);
    const defaults = createDefaultConfigs();
    setConfigs(defaults);
    syncMetaRef.current = createDefaultSyncMeta();
    showToast('Dados financeiros locais no IndexedDB foram zerados.');
  }, [effectiveUser.uid, inboxStorageUid, isTestMode, showToast]);

  const navigateToAnotai = useCallback(() => {
    if (role !== 'admin') return;
    setActiveModule('inicio');
  }, [role, setActiveModule]);

  const signOut = useCallback(async () => {
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    if (unsubSharesRef.current) {
      unsubSharesRef.current();
      unsubSharesRef.current = null;
    }
    if (unsubInboxRef.current) {
      unsubInboxRef.current();
      unsubInboxRef.current = null;
    }

    setAllTransactions([]);
    setConfigs(createDefaultConfigs());
    setIncomingShares([]);
    inboxStateRef.current = [];
    setFinanceInboxItems([]);
    setToast(null);
    knownDocIdsRef.current = new Set();
    syncMetaRef.current = createDefaultSyncMeta();

    if (storeRef.current) {
      storeRef.current.close();
      storeRef.current = null;
    }

    await signOutAccount();
  }, [signOutAccount]);

  const connectGoogleAccount = useCallback(async () => {
    await signInWithGoogle();
  }, [signInWithGoogle]);

  const connectGoogleWorkspace = useCallback(async (): Promise<boolean> => {
    const res = await connectWorkspace();
    if (res.ok && res.message) {
      showToast(res.message);
    } else if (res.message && !res.cancelled) {
      showToast(res.message);
    }
    return res.ok;
  }, [connectWorkspace, showToast]);

  const disconnectGoogleWorkspace = useCallback(async (): Promise<void> => {
    await disconnectWorkspace();
    showToast('Conta Google desconectada deste navegador.');
  }, [disconnectWorkspace, showToast]);

  const handleGoogleAuthExpired = useCallback(() => {
    markWorkspaceAuthExpired();
    showToast('Sessão Google expirada. Reconecte sua conta para continuar.');
  }, [markWorkspaceAuthExpired, showToast]);

  const applyBackupPayload = useCallback(
    (parsed: ParsedBackupPayload, mode: 'replace' | 'merge') => {
      if (mode === 'merge') {
        const existingKeys = new Set(allTransactions.map(dupId));
        const toAdd = parsed.rows
          .filter((r) => !existingKeys.has(dupId(r)))
          .map(({ id: _id, ...rest }) => rest);
        const created = toAdd.length > 0 ? addTransactions(toAdd) : [];
        return {
          addedCount: created.length,
          totalCount: parsed.rows.length,
        };
      }

      replaceTransactions(parsed.rows);
      if (parsed.configs.categorias) updateConfig('categorias', parsed.configs.categorias);
      if (parsed.configs.regras) updateConfig('regras', parsed.configs.regras);
      if (parsed.configs.formatos) updateConfig('formatos', parsed.configs.formatos);
      if (parsed.configs.metas) updateConfig('metas', parsed.configs.metas);
      if (parsed.configs.assinaturas) updateConfig('assinaturas', parsed.configs.assinaturas);
      if (parsed.configs.auditoria) updateConfig('auditoria', parsed.configs.auditoria);
      if (parsed.configs.interface) updateConfig('interface', parsed.configs.interface);
      if (parsed.configs.economia) updateConfig('economia', parsed.configs.economia);
      if (parsed.theme) setTheme(parsed.theme);
      return {
        addedCount: parsed.rows.length,
        totalCount: parsed.rows.length,
      };
    },
    [allTransactions, addTransactions, replaceTransactions, updateConfig, setTheme]
  );

  const switchTestMode = useCallback(
    (nextTestMode: boolean) => {
      if (realRole !== 'admin') return;
      if (nextTestMode) {
        enterTestMode();
      } else {
        void exitTestMode();
      }
    },
    [realRole, enterTestMode, exitTestMode]
  );

  const visibleFinanceTips = useMemo(
    () => getVisibleTipsForModule('financeiro', dismissedTipIds, role),
    [dismissedTipIds, role]
  );

  const allFinanceTipsCount = useMemo(
    () => getAllTipsForModule('financeiro', role).length,
    [role]
  );

  const toggleShowTips = useCallback(() => {
    const next = toggleHostTips();
    showToast(
      next
        ? 'Modo de dicas ativado em todo o Anotaí.'
        : 'Modo de dicas desativado.'
    );
  }, [toggleHostTips, showToast]);

  const restoreFinanceTips = useCallback(() => {
    restoreModuleTips('financeiro');
    showToast('Dicas do Painel Financeiro restauradas.');
  }, [restoreModuleTips, showToast]);

  const {
    bills,
    pendingBills,
    paidBills,
    urgentBills,
    addBill,
    markBillAsPaid,
    reopenBill,
    deleteBill,
  } = useFinanceBills({
    uid: effectiveUser.uid,
    isTestMode,
    partnerLink,
    knownCoupleId: coupleId,
  });

  const dbName =
    storeRef.current?.name || (isTestMode ? 'anotai_sandbox_db' : `anotai_local_${effectiveUser.uid}`);

  return (
    <FinanceContext.Provider
      value={{
        user: effectiveUser,
        role,
        realRole,
        isTestMode,
        ready,
        dbName,
        coupleId,
        theme,
        isDark,
        setTheme,
        toggleTheme: toggleHostTheme,
        showTips,
        setShowTips,
        toggleShowTips,
        dismissedTipIds,
        visibleFinanceTips,
        allFinanceTipsCount,
        dismissTip,
        restoreFinanceTips,
        partnerLink,
        incomingShares,
        savePartnerLink,
        clearPartnerLink,
        shareTransactionWithPartner,
        validateIncomingShare,
        allTransactions,
        bills,
        pendingBills,
        paidBills,
        urgentBills,
        addBill,
        markBillAsPaid,
        reopenBill,
        deleteBill,
        financeInboxItems,
        pendingFinanceInbox,
        confirmFinanceInboxItem,
        discardFinanceInboxItem,
        configs,
        syncStatus,
        toast,
        dismissToast,
        showToast,
        replaceTransactions,
        addTransactions,
        addTransactionsBatch,
        updateTransaction,
        deleteTransaction,
        bulkUpdateTransactions,
        updateConfig,
        resetSandboxData,
        clearLocalCache,
        syncNow: syncFromCloud,
        navigateToAnotai,
        signOut,
        connectGoogleAccount,
        applyBackupPayload,
        googleUser,
        googleRememberedEmail,
        isGoogleConnected,
        googleAuthLoading,
        connectGoogleWorkspace,
        disconnectGoogleWorkspace,
        handleGoogleAuthExpired,
        previewRoleOverride,
        setPreviewRoleOverride,
        switchTestMode,
      }}
    >
      {children}
    </FinanceContext.Provider>
  );
};

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}
