import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { auth, FIREBASE_CONFIGURED } from '../../../lib/firebase';
import { useAuth } from '../../../context/AuthContext';
import { useGoogleWorkspace } from '../../../context/GoogleWorkspaceContext';
import { useAnotai as useHostAnotai } from '../../../context/AnotaiContext';
import type { GoogleWorkspaceUserInfo } from '../../../services/googleAuth';
import { canAccessModule, SANDBOX_TEST_UID } from '../../../utils/rbac';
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
  CoupleSettlementSummary,
  FinanceBill,
  FinanceBillInput,
  FinanceInboxConfirmScope,
  FinanceInboxItem,
  FinanceUser,
  Modality,
  PartnerLink,
  SharedCoupleTransaction,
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
  resolveUserDocCoupleId,
  subscribeCoupleSpaceForShopping,
} from '../services/shoppingSync';
import {
  clearSandboxSharedTxs,
  softDeleteSharedCoupleTransactionsBatch,
  subscribeSharedCoupleTransactions,
  updateSharedCoupleTransactionFields,
  upsertSharedCoupleTransactionsBatch,
  type UpsertSharedTxEntry,
} from '../services/sharedTransactionsSync';
import {
  calculateSplitAmounts,
  computeCoupleSettlement,
  hashSharedTxIdToNegativeId,
  makeSharedTxId,
  restorePrivateAmount,
  round2,
} from '../utils/coupleSplit';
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
  coupleResolved: boolean;
  coupleModeEnabled: boolean;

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

  // Partner & Couple Real-Time Sharing
  partnerLink: PartnerLink | null;
  incomingShares: SharedExpenseRef[];
  sharedCoupleTransactions: SharedCoupleTransaction[];
  coupleSettlement: CoupleSettlementSummary;
  savePartnerLink: (emailOrUid: string) => Promise<void>;
  clearPartnerLink: () => Promise<void>;
  shareTransactionWithPartner: (
    txId: number,
    totalVal: number,
    myVal: number,
    partnerVal: number,
    splitPercentage?: number
  ) => Promise<void>;
  shareTransactionsWithCouple: (
    txIds: number[],
    splitPercentage?: number
  ) => Promise<void>;
  makeTransactionsPrivate: (txIds: number[]) => Promise<void>;
  validateIncomingShare: (
    shareId: string,
    decision: 'accept' | 'reject',
    customPartnerVal?: number
  ) => Promise<void>;

  // Data (Unified User Ledger + Real-Time Couple Shares, Financial Inbox & Payable Bills)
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
    authReady,
    profileReady,
    isTestMode,
    coupleModeEnabled,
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

  const realRole: UserRole = userProfile
    ? canAccessModule(userProfile, 'inicio')
      ? 'admin'
      : 'finance_only'
    : isTestMode
      ? 'admin'
      : 'finance_only';
  const [previewRoleOverride, setPreviewRoleOverride] = useState<UserRole | null>(null);
  const role: UserRole =
    realRole === 'admin' && previewRoleOverride ? previewRoleOverride : realRole;

  useEffect(() => {
    if (realRole !== 'admin' && previewRoleOverride !== null) {
      setPreviewRoleOverride(null);
    }
  }, [realRole, previewRoleOverride]);

  const [incomingShares, setIncomingShares] = useState<SharedExpenseRef[]>([]);
  const [sharedCoupleAllDocs, setSharedCoupleAllDocs] = useState<SharedCoupleTransaction[]>([]);
  const [financeInboxItems, setFinanceInboxItems] = useState<FinanceInboxItem[]>([]);
  const [ready, setReady] = useState<boolean>(false);

  const [personalTransactions, setPersonalTransactions] = useState<Transaction[]>([]);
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
  const sharedCoupleAllDocsMapRef = useRef<Map<string, SharedCoupleTransaction>>(new Map());
  txStateRef.current = personalTransactions;
  cfgStateRef.current = configs;
  inboxStateRef.current = financeInboxItems;
  sharedCoupleAllDocsMapRef.current = useMemo(
    () => new Map(sharedCoupleAllDocs.map((d) => [d.id, d])),
    [sharedCoupleAllDocs]
  );

  const inboxStorageUid = isTestMode ? SANDBOX_TEST_UID : effectiveUser.uid;

  const partnerLink: PartnerLink | null = configs.partner?.partnerLink ?? null;
  const profileCoupleId = !isTestMode ? String(userProfile?.coupleId || '').trim() : '';
  const [coupleId, setCoupleId] = useState<string | null>(isTestMode ? 'couple_sandbox_casal' : null);
  const [coupleResolved, setCoupleResolved] = useState<boolean>(isTestMode);

  useEffect(() => {
    if (isTestMode) {
      setCoupleId('couple_sandbox_casal');
      setCoupleResolved(true);
      return;
    }
    if (!effectiveUser?.uid || !FIREBASE_CONFIGURED) {
      setCoupleId(null);
      setCoupleResolved(true);
      return;
    }
    if (!authReady || !profileReady) {
      setCoupleResolved(false);
      return;
    }

    let active = true;
    let unsubSpace: (() => void) | null = null;
    setCoupleResolved(false);

    (async () => {
      let resolved: string | null = profileCoupleId || null;
      if (!resolved && auth.currentUser?.uid === effectiveUser.uid) {
        try {
          const docCid = await resolveUserDocCoupleId(effectiveUser.uid, false, false);
          if (docCid) resolved = docCid;
        } catch {
          // ignore
        }
      }
      if (!resolved && partnerLink?.partnerUid && auth.currentUser?.uid === effectiveUser.uid) {
        try {
          const spaceCid = await resolveCoupleSpaceForShopping(
            effectiveUser.uid,
            partnerLink,
            false
          );
          if (spaceCid) resolved = spaceCid;
        } catch {
          // ignore
        }
      }
      if (!active) return;
      if (resolved) setCoupleId(resolved);
      setCoupleResolved(true);

      unsubSpace = subscribeCoupleSpaceForShopping(
        effectiveUser.uid,
        partnerLink,
        false,
        (cid) => {
          if (!active) return;
          setCoupleId(cid || resolved || null);
          setCoupleResolved(true);
        }
      );
    })();

    return () => {
      active = false;
      if (unsubSpace) unsubSpace();
    };
  }, [effectiveUser?.uid, partnerLink, isTestMode, authReady, profileReady, profileCoupleId]);

  useEffect(() => {
    if (!ready) return;
    if (!isTestMode && !coupleResolved) return;
    if (!isTestMode && !coupleId) {
      setSharedCoupleAllDocs([]);
      return;
    }
    const activeCoupleId = isTestMode ? 'couple_sandbox_casal' : coupleId;
    if (!activeCoupleId) {
      setSharedCoupleAllDocs([]);
      return;
    }

    const unsub = subscribeSharedCoupleTransactions({
      uid: effectiveUser.uid,
      coupleId: activeCoupleId,
      isTestMode,
      onData: (docs) => {
        setSharedCoupleAllDocs(docs);
      },
    });
    return unsub;
  }, [ready, coupleResolved, coupleId, isTestMode, effectiveUser.uid]);

  const sharedCoupleTransactions = useMemo(
    () => sharedCoupleAllDocs.filter((d) => !d.deletedAt),
    [sharedCoupleAllDocs]
  );

  const coupleSettlement = useMemo(
    () => computeCoupleSettlement(sharedCoupleTransactions, effectiveUser.uid),
    [sharedCoupleTransactions, effectiveUser.uid]
  );

  const allTransactions = useMemo(() => {
    const sharedById = new Map(sharedCoupleAllDocs.map((d) => [d.id, d]));
    const ownedSharedIds = new Set<string>();

    const mergedPersonal = personalTransactions.map((tx) => {
      if (tx.sharedTxId) {
        ownedSharedIds.add(tx.sharedTxId);
        const remote = sharedById.get(tx.sharedTxId);
        if (remote) {
          if (remote.deletedAt) {
            return {
              ...tx,
              val: restorePrivateAmount(tx),
              coupleId: null,
              sharedWith: null,
              totalVal: null,
              splitPercentage: null,
              sharedTxId: null,
              paidBy: null,
              paidByName: null,
            };
          }
          const signedTotal = remote.type === 'despesa' ? -remote.amount : remote.amount;
          const signedMy = remote.type === 'despesa' ? -remote.myShare : remote.myShare;
          return {
            ...tx,
            date: remote.date,
            desc: remote.desc,
            cat: remote.cat,
            bank: remote.bank || tx.bank,
            mod: remote.mod,
            val: round2(signedMy),
            totalVal: round2(signedTotal),
            splitPercentage: remote.splitPercentage,
            coupleId: remote.coupleId,
            paidBy: remote.paidBy,
            paidByName: remote.paidByName,
          };
        }
      }
      return tx;
    });

    const remotePartnerRows: Transaction[] = [];
    for (const stx of sharedCoupleTransactions) {
      if (stx.createdByUid === effectiveUser.uid) continue;
      if (ownedSharedIds.has(stx.id)) continue;
      const signedTotal = stx.type === 'despesa' ? -stx.amount : stx.amount;
      const signedPartnerShare = stx.type === 'despesa' ? -stx.partnerShare : stx.partnerShare;
      remotePartnerRows.push({
        id: hashSharedTxIdToNegativeId(stx.id),
        docId: stx.id,
        ownerId: stx.createdByUid,
        date: stx.date,
        bank: stx.bank || 'Casal',
        desc: stx.desc,
        cat: stx.cat,
        val: round2(signedPartnerShare),
        totalVal: round2(signedTotal),
        splitPercentage: round2(100 - stx.splitPercentage),
        mod: stx.mod,
        kind: '',
        ign: false,
        orig: stx.note || stx.desc,
        coupleId: stx.coupleId,
        sharedTxId: stx.id,
        paidBy: stx.paidBy,
        paidByName: stx.paidByName,
        isRemoteCoupleShare: true,
      });
    }

    return [...mergedPersonal, ...remotePartnerRows].sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id
    );
  }, [personalTransactions, sharedCoupleAllDocs, sharedCoupleTransactions, effectiveUser.uid]);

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
        setPersonalTransactions(reconciliation.mergedTransactions);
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
      setPersonalTransactions(loaded.transactions);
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

  const ensureActiveCoupleId = useCallback(async (): Promise<string | null> => {
    if (isTestMode) return 'couple_sandbox_casal';
    if (coupleId && coupleId !== 'couple_shared') return coupleId;
    if (profileCoupleId) {
      setCoupleId(profileCoupleId);
      return profileCoupleId;
    }
    if (!effectiveUser.uid || !FIREBASE_CONFIGURED) return null;
    try {
      const fromDoc = await resolveUserDocCoupleId(effectiveUser.uid, false, false);
      if (fromDoc) {
        setCoupleId(fromDoc);
        return fromDoc;
      }
      if (partnerLink?.partnerUid) {
        const fromSpace = await resolveCoupleSpaceForShopping(
          effectiveUser.uid,
          partnerLink,
          false
        );
        if (fromSpace) {
          setCoupleId(fromSpace);
          return fromSpace;
        }
      }
    } catch {
      // ignore
    }
    return null;
  }, [isTestMode, coupleId, profileCoupleId, effectiveUser.uid, partnerLink]);

  const persistTransactions = useCallback(
    (nextRows: Transaction[], dirtyIds: number[], deletedIds: number[] = []) => {
      const onlyPersonal = nextRows.filter((r) => !r.isRemoteCoupleShare && r.id > 0);
      const sorted = [...onlyPersonal].sort((a, b) =>
        a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id
      );
      txStateRef.current = sorted;
      setPersonalTransactions(sorted);
      void storeRef.current?.replaceAllTransactions(sorted);

      if (!isTestMode) {
        const meta = syncMetaRef.current;
        for (const id of dirtyIds) {
          if (id <= 0) continue;
          if (!meta.dirtyTxIds.includes(id)) meta.dirtyTxIds.push(id);
        }
        for (const delId of deletedIds) {
          if (delId <= 0) continue;
          meta.dirtyTxIds = meta.dirtyTxIds.filter((x) => x !== delId);
          if (!meta.deletedTxIds.includes(delId)) meta.deletedTxIds.push(delId);
        }
        void storeRef.current?.saveSyncMeta(meta);
        schedulePush();
      }
    },
    [isTestMode, schedulePush]
  );

  const syncSharedDiffAfterReplace = useCallback(
    async (prevPersonal: Transaction[], nextPersonal: Transaction[], removedRemoteSharedIds: string[]) => {
      const prevById = new Map(prevPersonal.map((r) => [r.id, r]));
      const nextById = new Map(nextPersonal.map((r) => [r.id, r]));
      const toSoftDeleteIds = [...removedRemoteSharedIds];
      const toUpsertRaw: Transaction[] = [];

      for (const prev of prevPersonal) {
        const next = nextById.get(prev.id);
        if (prev.sharedTxId && (!next || !next.sharedTxId || !next.coupleId)) {
          toSoftDeleteIds.push(prev.sharedTxId);
        }
      }

      for (const next of nextPersonal) {
        if (!next.coupleId) continue;
        const prev = prevById.get(next.id);
        const becameShared = !prev?.coupleId && Boolean(next.coupleId);
        const changedWhileShared =
          Boolean(next.sharedTxId) &&
          prev &&
          (prev.desc !== next.desc ||
            prev.cat !== next.cat ||
            prev.bank !== next.bank ||
            prev.mod !== next.mod ||
            prev.date !== next.date ||
            prev.val !== next.val ||
            prev.splitPercentage !== next.splitPercentage);
        if (becameShared || changedWhileShared) {
          toUpsertRaw.push(next);
        }
      }

      if (!toSoftDeleteIds.length && !toUpsertRaw.length) return;
      const activeCid = await ensureActiveCoupleId();
      if (!activeCid) return;

      if (toSoftDeleteIds.length) {
        await softDeleteSharedCoupleTransactionsBatch({
          uid: effectiveUser.uid,
          coupleId: activeCid,
          sharedTxIds: toSoftDeleteIds,
          isTestMode,
          existingById: sharedCoupleAllDocsMapRef.current,
        });
      }

      if (toUpsertRaw.length) {
        const entries: UpsertSharedTxEntry[] = toUpsertRaw.map((tx) => {
          const pct = typeof tx.splitPercentage === 'number' ? tx.splitPercentage : 50;
          const totalVal = restorePrivateAmount(tx);
          const calc = calculateSplitAmounts(totalVal, pct);
          return {
            sharedTxId: tx.sharedTxId || makeSharedTxId(effectiveUser.uid, tx.id),
            tx,
            totalVal: calc.totalVal,
            splitPercentage: calc.splitPercentage,
            myShare: calc.myAbs,
            partnerShare: calc.partnerAbs,
            paidByUid: tx.paidBy || effectiveUser.uid,
            paidByName: tx.paidByName || effectiveUser.displayName,
          };
        });
        await upsertSharedCoupleTransactionsBatch({
          uid: effectiveUser.uid,
          userName: effectiveUser.displayName,
          coupleId: activeCid,
          entries,
          isTestMode,
          existingById: sharedCoupleAllDocsMapRef.current,
        });
      }
    },
    [ensureActiveCoupleId, effectiveUser.uid, effectiveUser.displayName, isTestMode]
  );

  const replaceTransactions = useCallback(
    (nextRows: Transaction[], changedIds?: number[]) => {
      const prevPersonal = txStateRef.current;
      const nextPersonalRaw = nextRows.filter((r) => !r.isRemoteCoupleShare && r.id > 0);
      const nextRemoteSharedIds = new Set(
        nextRows
          .filter((r) => r.isRemoteCoupleShare && r.sharedTxId)
          .map((r) => String(r.sharedTxId))
      );
      const removedRemoteSharedIds = allTransactions
        .filter((r) => r.isRemoteCoupleShare && r.sharedTxId && !nextRemoteSharedIds.has(r.sharedTxId))
        .map((r) => String(r.sharedTxId));

      const normalizedPersonal = nextPersonalRaw.map((r) => {
        if (r.coupleId && !r.sharedTxId) {
          const pct = typeof r.splitPercentage === 'number' ? r.splitPercentage : 50;
          const full = restorePrivateAmount(r);
          const calc = calculateSplitAmounts(full, pct);
          return {
            ...r,
            coupleId: isTestMode ? 'couple_sandbox_casal' : coupleId || r.coupleId,
            totalVal: calc.totalVal,
            splitPercentage: calc.splitPercentage,
            val: calc.myVal,
            sharedTxId: makeSharedTxId(effectiveUser.uid, r.id),
            paidBy: r.paidBy || effectiveUser.uid,
            paidByName: r.paidByName || effectiveUser.displayName,
          };
        }
        return r;
      });

      const ids = (changedIds || normalizedPersonal.map((r) => r.id)).filter((id) => id > 0);
      const prevIds = new Set(prevPersonal.map((r) => r.id));
      const nextIdSet = new Set(normalizedPersonal.map((r) => r.id));
      const deletedIds = prevPersonal
        .filter((r) => prevIds.has(r.id) && !nextIdSet.has(r.id))
        .map((r) => r.id);

      persistTransactions(normalizedPersonal, ids, deletedIds);
      void syncSharedDiffAfterReplace(prevPersonal, normalizedPersonal, removedRemoteSharedIds);
    },
    [
      allTransactions,
      coupleId,
      isTestMode,
      effectiveUser.uid,
      effectiveUser.displayName,
      persistTransactions,
      syncSharedDiffAfterReplace,
    ]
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

  const syncNewlyCreatedSharedRows = useCallback(
    async (created: Transaction[]) => {
      const sharedRows = created.filter((r) => Boolean(r.coupleId));
      if (!sharedRows.length) return;
      const activeCid = await ensureActiveCoupleId();
      if (!activeCid) return;

      const entries: UpsertSharedTxEntry[] = sharedRows.map((tx) => {
        const pct = typeof tx.splitPercentage === 'number' ? tx.splitPercentage : 50;
        const full = restorePrivateAmount(tx);
        const calc = calculateSplitAmounts(full, pct);
        return {
          sharedTxId: tx.sharedTxId || makeSharedTxId(effectiveUser.uid, tx.id),
          tx,
          totalVal: calc.totalVal,
          splitPercentage: calc.splitPercentage,
          myShare: calc.myAbs,
          partnerShare: calc.partnerAbs,
          paidByUid: tx.paidBy || effectiveUser.uid,
          paidByName: tx.paidByName || effectiveUser.displayName,
        };
      });

      await upsertSharedCoupleTransactionsBatch({
        uid: effectiveUser.uid,
        userName: effectiveUser.displayName,
        coupleId: activeCid,
        entries,
        isTestMode,
        existingById: sharedCoupleAllDocsMapRef.current,
      });
    },
    [ensureActiveCoupleId, effectiveUser.uid, effectiveUser.displayName, isTestMode]
  );

  const addTransactions = useCallback(
    (rowsToAdd: Omit<Transaction, 'id'>[]): Transaction[] => {
      let maxId = computeNextMaxTxId();
      const activeCid = isTestMode ? 'couple_sandbox_casal' : coupleId;
      const created: Transaction[] = rowsToAdd.map((r) => {
        maxId += 1;
        const migrated = migrateRow(
          {
            ...r,
            id: maxId,
            ownerId: effectiveUser.uid,
          },
          configs.categorias.ren
        );
        if (migrated.coupleId) {
          const pct = typeof migrated.splitPercentage === 'number' ? migrated.splitPercentage : 50;
          const full = restorePrivateAmount(migrated);
          const calc = calculateSplitAmounts(full, pct);
          migrated.coupleId = activeCid || migrated.coupleId;
          migrated.totalVal = calc.totalVal;
          migrated.splitPercentage = calc.splitPercentage;
          migrated.val = calc.myVal;
          migrated.sharedTxId = migrated.sharedTxId || makeSharedTxId(effectiveUser.uid, migrated.id);
          migrated.paidBy = migrated.paidBy || effectiveUser.uid;
          migrated.paidByName = migrated.paidByName || effectiveUser.displayName;
        }
        return migrated;
      });
      const next = [...txStateRef.current, ...created];
      persistTransactions(
        next,
        created.map((c) => c.id)
      );
      void syncNewlyCreatedSharedRows(created);
      return created;
    },
    [
      computeNextMaxTxId,
      isTestMode,
      coupleId,
      effectiveUser.uid,
      effectiveUser.displayName,
      configs.categorias.ren,
      persistTransactions,
      syncNewlyCreatedSharedRows,
    ]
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
      const activeCid = isTestMode ? 'couple_sandbox_casal' : coupleId;
      const created: Transaction[] = rowsToAdd.map((r) => {
        maxId += 1;
        const migrated = migrateRow(
          {
            ...r,
            id: maxId,
            ownerId: effectiveUser.uid,
          },
          configs.categorias.ren
        );
        if (migrated.coupleId) {
          const pct = typeof migrated.splitPercentage === 'number' ? migrated.splitPercentage : 50;
          const full = restorePrivateAmount(migrated);
          const calc = calculateSplitAmounts(full, pct);
          migrated.coupleId = activeCid || migrated.coupleId;
          migrated.totalVal = calc.totalVal;
          migrated.splitPercentage = calc.splitPercentage;
          migrated.val = calc.myVal;
          migrated.sharedTxId = migrated.sharedTxId || makeSharedTxId(effectiveUser.uid, migrated.id);
          migrated.paidBy = migrated.paidBy || effectiveUser.uid;
          migrated.paidByName = migrated.paidByName || effectiveUser.displayName;
        }
        return migrated;
      });

      const sorted = [...txStateRef.current, ...created].sort((a, b) =>
        a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id
      );
      txStateRef.current = sorted;
      setPersonalTransactions(sorted);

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

      void syncNewlyCreatedSharedRows(created);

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
    [
      computeNextMaxTxId,
      isTestMode,
      coupleId,
      effectiveUser.uid,
      effectiveUser.displayName,
      configs.categorias.ren,
      schedulePush,
      syncNewlyCreatedSharedRows,
    ]
  );

  const updateTransaction = useCallback(
    (id: number, patch: Partial<Transaction>) => {
      if (id < 0) {
        const remoteView = allTransactions.find((r) => r.id === id);
        if (!remoteView || !remoteView.sharedTxId || !remoteView.coupleId) return;
        const stx = sharedCoupleAllDocsMapRef.current.get(remoteView.sharedTxId);
        if (!stx) return;
        const nextVal = typeof patch.val === 'number' ? patch.val : remoteView.val;
        const totalSigned =
          typeof patch.totalVal === 'number'
            ? patch.totalVal
            : typeof remoteView.totalVal === 'number'
              ? remoteView.totalVal
              : stx.type === 'despesa'
                ? -stx.amount
                : stx.amount;
        const absAmount = round2(Math.abs(totalSigned));
        const nextPartnerAbs = round2(Math.abs(nextVal));
        const nextMyAbs = round2(Math.max(0, absAmount - nextPartnerAbs));
        const nextOwnerPct =
          typeof patch.splitPercentage === 'number'
            ? round2(100 - patch.splitPercentage)
            : absAmount > 0
              ? round2((nextMyAbs / absAmount) * 100)
              : stx.splitPercentage;
        void updateSharedCoupleTransactionFields({
          uid: effectiveUser.uid,
          coupleId: remoteView.coupleId,
          sharedTxId: remoteView.sharedTxId,
          patch: {
            desc: patch.desc ?? stx.desc,
            cat: patch.cat ?? stx.cat,
            bank: patch.bank ?? stx.bank,
            mod: patch.mod ?? stx.mod,
            date: patch.date ?? stx.date,
            amount: absAmount,
            myShare: nextMyAbs,
            partnerShare: nextPartnerAbs,
            splitPercentage: nextOwnerPct,
            type: totalSigned >= 0 ? 'receita' : 'despesa',
          },
          isTestMode,
        });
        return;
      }

      const existing = txStateRef.current.find((r) => r.id === id);
      if (!existing) return;
      const updated = migrateRow(
        {
          ...existing,
          ...patch,
        },
        configs.categorias.ren
      );
      const next = txStateRef.current.map((r) => (r.id === id ? updated : r));
      persistTransactions(next, [id], []);

      if (updated.sharedTxId && updated.coupleId) {
        const totalSigned =
          typeof updated.totalVal === 'number' && Number.isFinite(updated.totalVal)
            ? updated.totalVal
            : updated.val;
        const pct =
          typeof updated.splitPercentage === 'number' && Number.isFinite(updated.splitPercentage)
            ? updated.splitPercentage
            : 50;
        const calc = calculateSplitAmounts(totalSigned, pct);
        void updateSharedCoupleTransactionFields({
          uid: effectiveUser.uid,
          coupleId: updated.coupleId,
          sharedTxId: updated.sharedTxId,
          patch: {
            desc: updated.desc,
            cat: updated.cat,
            bank: updated.bank,
            mod: updated.mod,
            date: updated.date,
            amount: calc.absTotal,
            splitPercentage: calc.splitPercentage,
            myShare: calc.myAbs,
            partnerShare: calc.partnerAbs,
            type: totalSigned >= 0 ? 'receita' : 'despesa',
          },
          isTestMode,
        });
      }
    },
    [
      allTransactions,
      configs.categorias.ren,
      persistTransactions,
      effectiveUser.uid,
      isTestMode,
    ]
  );

  const deleteTransaction = useCallback(
    (id: number) => {
      if (id < 0) {
        const remoteView = allTransactions.find((r) => r.id === id);
        if (!remoteView || !remoteView.sharedTxId || !remoteView.coupleId) return;
        const cid = remoteView.coupleId;
        const stxId = remoteView.sharedTxId;
        void softDeleteSharedCoupleTransactionsBatch({
          uid: effectiveUser.uid,
          coupleId: cid,
          sharedTxIds: [stxId],
          isTestMode,
          existingById: sharedCoupleAllDocsMapRef.current,
        });
        showToast(`Excluído do casal: ${remoteView.desc}`, () => {
          void updateSharedCoupleTransactionFields({
            uid: effectiveUser.uid,
            coupleId: cid,
            sharedTxId: stxId,
            patch: { deletedAt: null },
            isTestMode,
          });
        });
        return;
      }

      const target = txStateRef.current.find((r) => r.id === id);
      if (!target) return;
      const snapshot = { ...target };
      const next = txStateRef.current.filter((r) => r.id !== id);
      persistTransactions(next, [], [id]);

      if (target.sharedTxId && target.coupleId) {
        const cid = target.coupleId;
        const stxId = target.sharedTxId;
        void softDeleteSharedCoupleTransactionsBatch({
          uid: effectiveUser.uid,
          coupleId: cid,
          sharedTxIds: [stxId],
          isTestMode,
          existingById: sharedCoupleAllDocsMapRef.current,
        });
        showToast(`Excluído: ${target.desc}`, () => {
          const restored = [...txStateRef.current, snapshot];
          persistTransactions(restored, [snapshot.id], []);
          void updateSharedCoupleTransactionFields({
            uid: effectiveUser.uid,
            coupleId: cid,
            sharedTxId: stxId,
            patch: { deletedAt: null },
            isTestMode,
          });
        });
        return;
      }

      showToast(`Excluído: ${target.desc}`, () => {
        const restored = [...txStateRef.current, snapshot];
        persistTransactions(restored, [snapshot.id], []);
      });
    },
    [allTransactions, persistTransactions, effectiveUser.uid, isTestMode, showToast]
  );

  const bulkUpdateTransactions = useCallback(
    (ids: Set<number>, updater: (tx: Transaction) => Transaction) => {
      const changed: number[] = [];
      const next = txStateRef.current.map((r) => {
        if (!ids.has(r.id)) return r;
        const updated = migrateRow(updater({ ...r }), configs.categorias.ren);
        changed.push(r.id);
        return updated;
      });
      persistTransactions(next, changed, []);

      for (const r of next) {
        if (!ids.has(r.id)) continue;
        if (r.sharedTxId && r.coupleId) {
          const totalSigned = restorePrivateAmount(r);
          const pct = typeof r.splitPercentage === 'number' ? r.splitPercentage : 50;
          const calc = calculateSplitAmounts(totalSigned, pct);
          void updateSharedCoupleTransactionFields({
            uid: effectiveUser.uid,
            coupleId: r.coupleId,
            sharedTxId: r.sharedTxId,
            patch: {
              desc: r.desc,
              cat: r.cat,
              bank: r.bank,
              mod: r.mod,
              date: r.date,
              amount: calc.absTotal,
              splitPercentage: calc.splitPercentage,
              myShare: calc.myAbs,
              partnerShare: calc.partnerAbs,
              type: totalSigned >= 0 ? 'receita' : 'despesa',
            },
            isTestMode,
          });
        }
      }
    },
    [configs.categorias.ren, persistTransactions, effectiveUser.uid, isTestMode]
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

  const shareTransactionsWithCouple = useCallback(
    async (txIds: number[], splitPercentage = 50) => {
      const uniqueIds = Array.from(new Set(txIds));
      if (!uniqueIds.length) return;

      const activeCid = await ensureActiveCoupleId();
      if (!activeCid) {
        throw new Error(
          'Vincule primeiro o Parceiro(a) em Configurações → Pessoas & Grupos.'
        );
      }

      const idSet = new Set(uniqueIds);
      const dirtyPersonalIds: number[] = [];
      const upsertEntries: UpsertSharedTxEntry[] = [];

      const nextPersonal = txStateRef.current.map((tx) => {
        if (!idSet.has(tx.id)) return tx;
        const fullTotal = restorePrivateAmount(tx);
        const calc = calculateSplitAmounts(fullTotal, splitPercentage);
        const sharedTxId = tx.sharedTxId || makeSharedTxId(effectiveUser.uid, tx.id);
        const paidBy = tx.paidBy || effectiveUser.uid;
        const paidByName = tx.paidByName || effectiveUser.displayName;

        const updated: Transaction = {
          ...tx,
          val: calc.myVal,
          totalVal: calc.totalVal,
          splitPercentage: calc.splitPercentage,
          coupleId: activeCid,
          sharedTxId,
          paidBy,
          paidByName,
          sharedWith: null,
        };
        dirtyPersonalIds.push(tx.id);
        upsertEntries.push({
          sharedTxId,
          tx: updated,
          totalVal: calc.totalVal,
          splitPercentage: calc.splitPercentage,
          myShare: calc.myAbs,
          partnerShare: calc.partnerAbs,
          paidByUid: paidBy,
          paidByName,
        });
        return updated;
      });

      if (dirtyPersonalIds.length > 0) {
        persistTransactions(nextPersonal, dirtyPersonalIds, []);
      }

      if (upsertEntries.length > 0) {
        await upsertSharedCoupleTransactionsBatch({
          uid: effectiveUser.uid,
          userName: effectiveUser.displayName,
          coupleId: activeCid,
          entries: upsertEntries,
          isTestMode,
          existingById: sharedCoupleAllDocsMapRef.current,
        });
      }

      // Also handle remote partner-created transactions if selected
      for (const remoteId of uniqueIds) {
        if (remoteId >= 0) continue;
        const remoteView = allTransactions.find((r) => r.id === remoteId);
        if (!remoteView?.sharedTxId) continue;
        const stx = sharedCoupleAllDocsMapRef.current.get(remoteView.sharedTxId);
        if (!stx) continue;
        const signedTotal = stx.type === 'despesa' ? -stx.amount : stx.amount;
        // User selected splitPercentage for *their* share (partnerShare on remote owner doc)
        const ownerPct = round2(100 - Math.max(0, Math.min(100, splitPercentage)));
        const calc = calculateSplitAmounts(signedTotal, ownerPct);
        await updateSharedCoupleTransactionFields({
          uid: effectiveUser.uid,
          coupleId: activeCid,
          sharedTxId: stx.id,
          patch: {
            splitPercentage: calc.splitPercentage,
            myShare: calc.myAbs,
            partnerShare: calc.partnerAbs,
          },
          isTestMode,
        });
      }

      const pctLabel = `${Math.round(splitPercentage)}/${Math.round(100 - splitPercentage)}`;
      showToast(
        uniqueIds.length === 1
          ? `Lançamento compartilhado (${pctLabel}) em tempo real com o casal.`
          : `${uniqueIds.length} lançamentos compartilhados (${pctLabel}) com o casal.`
      );
    },
    [
      ensureActiveCoupleId,
      effectiveUser.uid,
      effectiveUser.displayName,
      persistTransactions,
      isTestMode,
      allTransactions,
      showToast,
    ]
  );

  const makeTransactionsPrivate = useCallback(
    async (txIds: number[]) => {
      const uniqueIds = Array.from(new Set(txIds));
      if (!uniqueIds.length) return;
      const idSet = new Set(uniqueIds);

      const dirtyPersonalIds: number[] = [];
      const softDeleteIds: string[] = [];

      const nextPersonal = txStateRef.current.map((tx) => {
        if (!idSet.has(tx.id)) return tx;
        const restoredVal = restorePrivateAmount(tx);
        if (tx.sharedTxId) {
          softDeleteIds.push(tx.sharedTxId);
        } else if (tx.coupleId) {
          softDeleteIds.push(makeSharedTxId(effectiveUser.uid, tx.id));
        }
        dirtyPersonalIds.push(tx.id);
        return {
          ...tx,
          val: restoredVal,
          coupleId: null,
          sharedWith: null,
          totalVal: null,
          splitPercentage: null,
          sharedTxId: null,
          paidBy: null,
          paidByName: null,
        };
      });

      for (const remoteId of uniqueIds) {
        if (remoteId >= 0) continue;
        const remoteView = allTransactions.find((r) => r.id === remoteId);
        if (remoteView?.sharedTxId) {
          softDeleteIds.push(remoteView.sharedTxId);
        }
      }

      if (dirtyPersonalIds.length > 0) {
        persistTransactions(nextPersonal, dirtyPersonalIds, []);
      }

      if (softDeleteIds.length > 0) {
        const activeCid = await ensureActiveCoupleId();
        if (activeCid) {
          await softDeleteSharedCoupleTransactionsBatch({
            uid: effectiveUser.uid,
            coupleId: activeCid,
            sharedTxIds: softDeleteIds,
            isTestMode,
            existingById: sharedCoupleAllDocsMapRef.current,
          });
        }
      }

      showToast(
        uniqueIds.length === 1
          ? 'Lançamento tornado privado e valor 100% restaurado.'
          : `${uniqueIds.length} lançamentos tornados privados (100% restaurados).`
      );
    },
    [allTransactions, effectiveUser.uid, ensureActiveCoupleId, isTestMode, persistTransactions, showToast]
  );

  const shareTransactionWithPartner = useCallback(
    async (
      txId: number,
      totalVal: number,
      myVal: number,
      partnerVal: number,
      splitPercentage?: number
    ) => {
      const activeCid = await ensureActiveCoupleId();
      const absTotal = Math.abs(totalVal);
      const inferredPct =
        typeof splitPercentage === 'number' && Number.isFinite(splitPercentage)
          ? splitPercentage
          : absTotal > 0
            ? round2((Math.abs(myVal) / absTotal) * 100)
            : 50;

      if (activeCid) {
        const tx = txStateRef.current.find((r) => r.id === txId);
        if (!tx) return;
        const calc = calculateSplitAmounts(totalVal, inferredPct);
        const sharedTxId = tx.sharedTxId || makeSharedTxId(effectiveUser.uid, tx.id);
        const updatedTx: Transaction = {
          ...tx,
          val: round2(myVal),
          totalVal: round2(totalVal),
          splitPercentage: calc.splitPercentage,
          coupleId: activeCid,
          sharedTxId,
          paidBy: tx.paidBy || effectiveUser.uid,
          paidByName: tx.paidByName || effectiveUser.displayName,
          sharedWith: null,
        };
        const next = txStateRef.current.map((r) => (r.id === txId ? updatedTx : r));
        persistTransactions(next, [txId], []);

        await upsertSharedCoupleTransactionsBatch({
          uid: effectiveUser.uid,
          userName: effectiveUser.displayName,
          coupleId: activeCid,
          entries: [
            {
              sharedTxId,
              tx: updatedTx,
              totalVal: round2(totalVal),
              splitPercentage: calc.splitPercentage,
              myShare: round2(Math.abs(myVal)),
              partnerShare: round2(Math.abs(partnerVal)),
              paidByUid: updatedTx.paidBy || effectiveUser.uid,
              paidByName: updatedTx.paidByName || effectiveUser.displayName,
            },
          ],
          isTestMode,
          existingById: sharedCoupleAllDocsMapRef.current,
        });
        return;
      }

      if (!partnerLink) {
        throw new Error('Vincule primeiro o Parceiro(a) em Configurações → Pessoas & Grupos.');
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
        totalVal: Math.round(totalVal * 100) / 100,
        splitPercentage: inferredPct,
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
    [ensureActiveCoupleId, partnerLink, effectiveUser, isTestMode, persistTransactions, showToast]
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
    clearSandboxSharedTxs();
    storeRef.current.close();
    await storeRef.current.open();
    const reloaded = await storeRef.current.loadAll();
    const localInbox = await localRepo.loadFinanceInbox(SANDBOX_TEST_UID);
    setPersonalTransactions(reloaded.transactions);
    setSharedCoupleAllDocs([]);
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
    if (isTestMode) clearSandboxSharedTxs();
    for (const item of inboxStateRef.current) {
      await localRepo.deleteFinanceInboxItem(inboxStorageUid, item.id);
    }
    inboxStateRef.current = [];
    setFinanceInboxItems([]);
    setPersonalTransactions([]);
    setSharedCoupleAllDocs([]);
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

    setPersonalTransactions([]);
    setSharedCoupleAllDocs([]);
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
        coupleResolved,
        coupleModeEnabled,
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
        sharedCoupleTransactions,
        coupleSettlement,
        savePartnerLink,
        clearPartnerLink,
        shareTransactionWithPartner,
        shareTransactionsWithCouple,
        makeTransactionsPrivate,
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
