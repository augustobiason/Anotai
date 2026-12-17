import { localRepo } from '../../../db/indexedDb';
import { auth, FIREBASE_CONFIGURED } from '../../../lib/firebase';
import { SANDBOX_TEST_UID } from '../../../utils/rbac';
import { FinanceIdbStore, createDefaultSyncMeta } from '../storage/idbStore';
import { ShoppingIdbStore } from '../storage/shoppingIdbStore';
import type { ConfigKey, ConfigStoreMap, PartnerLink } from '../types/finance';
import { exportBackupJson, parseBackupFile } from '../utils/exporters';
import { reconcileTransactionsByClientId } from '../utils/txSyncMerge';
import {
  publishEmailLookupIndex,
  pullUserFinanceFromFirestore,
  pushIndividualConfigToFirestore,
  pushTransactionsBatchToFirestore,
  resolvePartnerByEmailOrUid,
  testFinanceFirestoreConnection,
} from './firestoreSync';
import {
  persistPartnerUserDocCoupleIdIfAdmin,
  persistUserDocCoupleId,
  resolveCoupleSpaceForShopping,
} from './shoppingSync';

export const PARTNER_LINK_CHANGED_EVENT = 'anotai:partner-link-changed';

export interface FinanceStoreSummary {
  dbName: string;
  txCount: number;
  dirtyTxCount: number;
  deletedTxCount: number;
  dirtyConfigsCount: number;
  lastSyncedAt: string;
  partnerLink: PartnerLink | null;
}

function dispatchPartnerLinkChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(PARTNER_LINK_CHANGED_EVENT));
  }
}

export async function loadFinanceStoreSummary(
  uid: string,
  isTestMode: boolean
): Promise<FinanceStoreSummary> {
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const loaded = await store.loadAll();
    return {
      dbName: store.name,
      txCount: loaded.transactions.length,
      dirtyTxCount: loaded.meta.dirtyTxIds.length,
      deletedTxCount: loaded.meta.deletedTxIds.length,
      dirtyConfigsCount: loaded.meta.dirtyConfigs.length,
      lastSyncedAt: loaded.meta.lastSyncedAt || '',
      partnerLink: loaded.configs.partner?.partnerLink ?? null,
    };
  } finally {
    store.close();
  }
}

export async function loadPartnerLinkStandalone(
  uid: string,
  isTestMode: boolean
): Promise<PartnerLink | null> {
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const loaded = await store.loadAll();
    const localPartner = loaded.configs.partner?.partnerLink ?? null;
    if (localPartner || isTestMode || !FIREBASE_CONFIGURED) {
      return localPartner;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return null;
    }
    const cloud = await pullUserFinanceFromFirestore(uid, false).catch(() => null);
    const cloudPartner = cloud?.configs.partner?.partnerLink ?? null;
    if (cloudPartner) {
      await store.saveConfig('partner', { partnerLink: cloudPartner });
      return cloudPartner;
    }
    return null;
  } finally {
    store.close();
  }
}

export async function linkPartnerAccountStandalone(
  uid: string,
  emailOrUid: string,
  isTestMode: boolean
): Promise<PartnerLink> {
  const resolved = await resolvePartnerByEmailOrUid(emailOrUid, uid, isTestMode);
  if (!resolved) {
    throw new Error(
      'Usuário não encontrado. Peça para o Casal acessar o aplicativo ao menos uma vez ou informe o UID.'
    );
  }

  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const loaded = await store.loadAll();
    await store.saveConfig('partner', { partnerLink: resolved });
    if (!isTestMode) {
      const meta = { ...loaded.meta };
      if (!meta.dirtyConfigs.includes('partner')) {
        meta.dirtyConfigs.push('partner');
      }
      await store.saveSyncMeta(meta);
      if (FIREBASE_CONFIGURED && auth.currentUser?.uid === uid && auth.currentUser.emailVerified) {
        await pushIndividualConfigToFirestore(uid, 'partner', { partnerLink: resolved }, false);
        meta.dirtyConfigs = meta.dirtyConfigs.filter((k) => k !== 'partner');
        await store.saveSyncMeta(meta);
        const resolvedCoupleId = await resolveCoupleSpaceForShopping(uid, resolved, false).catch(
          () => null
        );
        if (resolvedCoupleId) {
          await persistPartnerUserDocCoupleIdIfAdmin(
            resolved.partnerUid,
            resolvedCoupleId,
            false
          );
        }
      }
    }
    dispatchPartnerLinkChanged();
    return resolved;
  } finally {
    store.close();
  }
}

export async function unlinkPartnerAccountStandalone(
  uid: string,
  isTestMode: boolean
): Promise<void> {
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const loaded = await store.loadAll();
    await store.saveConfig('partner', { partnerLink: null });
    if (!isTestMode) {
      const meta = { ...loaded.meta };
      if (!meta.dirtyConfigs.includes('partner')) {
        meta.dirtyConfigs.push('partner');
      }
      await store.saveSyncMeta(meta);
      if (FIREBASE_CONFIGURED && auth.currentUser?.uid === uid && auth.currentUser.emailVerified) {
        await pushIndividualConfigToFirestore(uid, 'partner', { partnerLink: null }, false);
        meta.dirtyConfigs = meta.dirtyConfigs.filter((k) => k !== 'partner');
        await store.saveSyncMeta(meta);
        await persistUserDocCoupleId(uid, '', false);
      }
    }
    dispatchPartnerLinkChanged();
  } finally {
    store.close();
  }
}

export async function syncFinanceStandalone(
  uid: string,
  email: string,
  displayName: string,
  isTestMode: boolean
): Promise<FinanceStoreSummary & { pushedCount: number; pulledCount: number }> {
  if (isTestMode || uid === SANDBOX_TEST_UID) {
    throw new Error('Sincronização com Firestore fica desativada no Modo Sandbox.');
  }
  if (!FIREBASE_CONFIGURED || !auth.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Autentique-se com sua conta Google para sincronizar o Financeiro.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Sem conexão com a internet para sincronizar agora.');
  }

  const store = new FinanceIdbStore(uid, false);
  try {
    await store.open();
    const loaded = await store.loadAll();
    const meta = { ...loaded.meta };
    const configs = { ...loaded.configs };

    await testFinanceFirestoreConnection();
    if (auth.currentUser.emailVerified && email) {
      await publishEmailLookupIndex(uid, email, displayName, false);
    }

    const cloudData = await pullUserFinanceFromFirestore(uid, false);
    if (!cloudData) {
      return {
        dbName: store.name,
        txCount: loaded.transactions.length,
        dirtyTxCount: meta.dirtyTxIds.length,
        deletedTxCount: meta.deletedTxIds.length,
        dirtyConfigsCount: meta.dirtyConfigs.length,
        lastSyncedAt: meta.lastSyncedAt || '',
        partnerLink: configs.partner?.partnerLink ?? null,
        pushedCount: 0,
        pulledCount: 0,
      };
    }

    for (const [k, v] of Object.entries(cloudData.configs) as Array<
      [ConfigKey, ConfigStoreMap[ConfigKey]]
    >) {
      if (!meta.dirtyConfigs.includes(k) && v) {
        (configs as unknown as Record<string, unknown>)[k] = v;
        await store.saveConfig(k, v);
      }
    }

    const reconciliation = reconcileTransactionsByClientId({
      localRows: loaded.transactions,
      cloudRows: cloudData.transactions,
      dirtyTxIds: meta.dirtyTxIds,
      deletedTxIds: meta.deletedTxIds,
    });

    await store.replaceAllTransactions(reconciliation.mergedTransactions);

    let pushedCount = 0;
    if (auth.currentUser.emailVerified) {
      for (const cfgKey of [...meta.dirtyConfigs]) {
        await pushIndividualConfigToFirestore(uid, cfgKey, configs[cfgKey], false);
        meta.dirtyConfigs = meta.dirtyConfigs.filter((k) => k !== cfgKey);
        pushedCount += 1;
      }

      if (
        reconciliation.upsertRowsToPush.length > 0 ||
        reconciliation.deleteIdsToPush.length > 0
      ) {
        await pushTransactionsBatchToFirestore(uid, false, {
          upsertRows: reconciliation.upsertRowsToPush,
          deleteIds: reconciliation.deleteIdsToPush,
          knownDocIds: new Set(cloudData.existingDocIds),
          onBatchCommitted: async (evt) => {
            const committedSet = new Set(evt.committedTxIds);
            const deletedSet = new Set(evt.deletedTxIds);
            meta.dirtyTxIds = meta.dirtyTxIds.filter((id) => !committedSet.has(id));
            meta.deletedTxIds = meta.deletedTxIds.filter((id) => !deletedSet.has(id));
            pushedCount += evt.committedTxIds.length + evt.deletedTxIds.length;
            await store.saveSyncMeta(meta);
          },
        });
      }
    }

    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    meta.lastSyncedAt = ts;
    await store.saveSyncMeta(meta);

    return {
      dbName: store.name,
      txCount: reconciliation.mergedTransactions.length,
      dirtyTxCount: meta.dirtyTxIds.length,
      deletedTxCount: meta.deletedTxIds.length,
      dirtyConfigsCount: meta.dirtyConfigs.length,
      lastSyncedAt: ts,
      partnerLink: configs.partner?.partnerLink ?? null,
      pushedCount,
      pulledCount: reconciliation.incorporatedFromCloudCount,
    };
  } finally {
    store.close();
  }
}

export async function exportFinanceBackupStandalone(
  uid: string,
  isTestMode: boolean,
  theme: 'light' | 'dark' | 'auto'
): Promise<number> {
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const loaded = await store.loadAll();
    exportBackupJson(loaded.transactions, loaded.configs, theme);
    return loaded.transactions.length;
  } finally {
    store.close();
  }
}

export async function restoreFinanceBackupStandalone(
  uid: string,
  isTestMode: boolean,
  file: File
): Promise<{ totalCount: number }> {
  const parsed = await parseBackupFile(file);
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const loaded = await store.loadAll();
    const normalizedRows = parsed.rows.map((row, idx) => ({
      ...row,
      id: row.id || idx + 1,
      ownerId: uid,
    }));
    await store.replaceAllTransactions(normalizedRows);

    const updatedConfigKeys: ConfigKey[] = [];
    const cfgKeys: ConfigKey[] = [
      'categorias',
      'regras',
      'formatos',
      'metas',
      'assinaturas',
      'auditoria',
      'interface',
      'economia',
    ];
    for (const k of cfgKeys) {
      const value = parsed.configs[k];
      if (value) {
        await store.saveConfig(k, value as ConfigStoreMap[typeof k]);
        updatedConfigKeys.push(k);
      }
    }

    if (!isTestMode) {
      const prevIds = new Set(loaded.transactions.map((t) => t.id));
      const nextIds = new Set(normalizedRows.map((t) => t.id));
      const deletedTxIds = Array.from(prevIds).filter((id) => !nextIds.has(id));
      await store.saveSyncMeta({
        ...createDefaultSyncMeta(),
        dirtyTxIds: normalizedRows.map((t) => t.id),
        deletedTxIds,
        dirtyConfigs: updatedConfigKeys,
      });
    }

    return { totalCount: normalizedRows.length };
  } finally {
    store.close();
  }
}

export async function clearOrResetFinanceStandalone(
  uid: string,
  isTestMode: boolean
): Promise<FinanceStoreSummary> {
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    await store.clearFinanceStores();
    await new ShoppingIdbStore(uid, isTestMode).clearShoppingStores();
    const inboxUid = isTestMode ? SANDBOX_TEST_UID : uid;
    const inboxItems = await localRepo.loadFinanceInbox(inboxUid);
    for (const item of inboxItems) {
      await localRepo.deleteFinanceInboxItem(inboxUid, item.id);
    }
    store.close();
    await store.open();
    const reloaded = await store.loadAll();
    return {
      dbName: store.name,
      txCount: reloaded.transactions.length,
      dirtyTxCount: reloaded.meta.dirtyTxIds.length,
      deletedTxCount: reloaded.meta.deletedTxIds.length,
      dirtyConfigsCount: reloaded.meta.dirtyConfigs.length,
      lastSyncedAt: reloaded.meta.lastSyncedAt || '',
      partnerLink: reloaded.configs.partner?.partnerLink ?? null,
    };
  } finally {
    store.close();
  }
}
