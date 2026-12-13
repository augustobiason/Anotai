import { localRepo } from '../../../db/indexedDb';
import { buildUserIndexedDbName, SANDBOX_TEST_UID } from '../../../utils/rbac';
import type {
  ConfigKey,
  ConfigStoreMap,
  SharedExpenseRef,
  Transaction,
} from '../types/finance';
import {
  SEED_FORMATS,
  SEED_RULES,
  buildSandboxDemoBudgets,
  buildSandboxDemoRows,
  buildSandboxDemoSubs,
  defaultAuditConfig,
  defaultBudgetConfig,
  defaultCategoryConfig,
  defaultEconomyConfig,
  defaultInterfaceConfig,
  defaultPartnerConfig,
  defaultSubsConfig,
} from '../utils/financeRules';

const STORE_TX = 'fin_transactions';
const STORE_CFG = 'fin_configs';
const STORE_META = 'meta';
const META_SYNC_KEY = 'fin_sync_state';

export interface SyncMetaRecord {
  key: typeof META_SYNC_KEY;
  dirtyConfigs: ConfigKey[];
  dirtyTxIds: number[];
  deletedTxIds: number[];
  seededSandbox?: boolean;
  lastSyncedAt?: string;
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export function createDefaultConfigs(): ConfigStoreMap {
  return {
    categorias: defaultCategoryConfig(),
    regras: { v: 2, rules: [...SEED_RULES] },
    formatos: { v: 1, formats: [...SEED_FORMATS] },
    metas: defaultBudgetConfig(),
    assinaturas: defaultSubsConfig(),
    auditoria: defaultAuditConfig(),
    interface: defaultInterfaceConfig(),
    economia: defaultEconomyConfig(),
    partner: defaultPartnerConfig(),
  };
}

export function createDefaultSyncMeta(): SyncMetaRecord {
  return {
    key: META_SYNC_KEY,
    dirtyConfigs: [],
    dirtyTxIds: [],
    deletedTxIds: [],
    seededSandbox: false,
    lastSyncedAt: '',
  };
}

export function createSandboxDemoIncomingShares(uid: string): SharedExpenseRef[] {
  return [
    {
      shareId: 'sandbox_share_1',
      senderUid: 'casal-sandbox',
      senderEmail: 'casal@anotai.app',
      senderName: 'Casal (Demo)',
      targetUid: uid,
      sourceTxDocId: 'tx_demo_9001',
      date: '2026-10-05',
      bank: 'Nubank',
      desc: 'Jantar Trattoria Centro',
      cat: 'Alimentação (Restaurantes)',
      mod: 'Crédito',
      totalVal: -180,
      senderVal: -90,
      partnerVal: -90,
      status: 'pending',
    },
  ];
}

export class FinanceIdbStore {
  private db: IDBDatabase | null = null;
  private effectiveUid: string;
  private dbName: string;
  private isTestMode: boolean;

  constructor(uid: string, isTestMode: boolean) {
    this.isTestMode = isTestMode;
    this.effectiveUid = isTestMode ? SANDBOX_TEST_UID : uid;
    this.dbName = buildUserIndexedDbName(this.effectiveUid);
  }

  get name(): string {
    return this.dbName;
  }

  async open(): Promise<void> {
    if (this.db) return;
    this.db = await localRepo.openForUid(this.effectiveUid);
    if (this.isTestMode) {
      await this.seedSandboxIfNeeded();
    }
  }

  close(): void {
    // Connection lifecycle is owned by localRepo so navigating back to Anotaí preserves the shared IDB handle.
    this.db = null;
  }

  private async ensureDb(): Promise<IDBDatabase> {
    if (!this.db) await this.open();
    return this.db!;
  }

  private async seedSandboxIfNeeded(): Promise<void> {
    const db = this.db!;
    const txRead = db.transaction([STORE_META, STORE_TX], 'readonly');
    const metaRec = await reqPromise<SyncMetaRecord | { key: string; value?: SyncMetaRecord | null } | undefined>(
      txRead.objectStore(STORE_META).get(META_SYNC_KEY)
    );
    const existingRows = await reqPromise<Transaction[]>(txRead.objectStore(STORE_TX).getAll());
    await txDone(txRead);

    const parsedMeta =
      metaRec && 'value' in metaRec ? metaRec.value : (metaRec as SyncMetaRecord | undefined);
    if (parsedMeta?.seededSandbox || existingRows.length > 0) return;

    const defaults = createDefaultConfigs();
    defaults.metas = buildSandboxDemoBudgets();
    defaults.assinaturas = buildSandboxDemoSubs();
    const demoRows = buildSandboxDemoRows(defaults.categorias);

    const txWrite = db.transaction([STORE_TX, STORE_CFG, STORE_META], 'readwrite');
    const txStore = txWrite.objectStore(STORE_TX);
    demoRows.forEach((r) => txStore.put(r));

    const cfgStore = txWrite.objectStore(STORE_CFG);
    (Object.keys(defaults) as ConfigKey[]).forEach((k) => {
      cfgStore.put({ key: k, value: defaults[k] });
    });

    txWrite.objectStore(STORE_META).put({
      ...createDefaultSyncMeta(),
      seededSandbox: true,
    });
    await txDone(txWrite);
  }

  async loadAll(): Promise<{
    transactions: Transaction[];
    configs: ConfigStoreMap;
    meta: SyncMetaRecord;
  }> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_TX, STORE_CFG, STORE_META], 'readonly');
    const [rawTxs, rawCfgs, rawMetaWrapper] = await Promise.all([
      reqPromise<Transaction[]>(tx.objectStore(STORE_TX).getAll()),
      reqPromise<Array<{ key: ConfigKey; value: unknown }>>(tx.objectStore(STORE_CFG).getAll()),
      reqPromise<SyncMetaRecord | { key: string; value?: SyncMetaRecord | null } | undefined>(
        tx.objectStore(STORE_META).get(META_SYNC_KEY)
      ),
    ]);
    await txDone(tx);

    const configs = createDefaultConfigs();
    for (const item of rawCfgs) {
      if (item && item.key in configs && item.value && typeof item.value === 'object') {
        (configs as unknown as Record<string, unknown>)[item.key] = item.value;
      }
    }

    const rawMeta =
      rawMetaWrapper && 'value' in rawMetaWrapper
        ? rawMetaWrapper.value
        : (rawMetaWrapper as SyncMetaRecord | undefined);

    const transactions = (rawTxs || [])
      .map((r) => {
        const { scope: _s, coupleId: _c, quem: _q, ...clean } = r as Transaction & {
          scope?: string;
          coupleId?: string;
          quem?: string;
        };
        return clean;
      })
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));

    return {
      transactions,
      configs,
      meta: rawMeta ? { ...createDefaultSyncMeta(), ...rawMeta } : createDefaultSyncMeta(),
    };
  }

  async replaceAllTransactions(rows: Transaction[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_TX], 'readwrite');
    const store = tx.objectStore(STORE_TX);
    store.clear();
    rows.forEach((r) => store.put(r));
    await txDone(tx);
  }

  async upsertTransactionsBatch(rows: Transaction[], meta?: SyncMetaRecord): Promise<void> {
    if (rows.length === 0 && !meta) return;
    const db = await this.ensureDb();
    const stores = meta ? [STORE_TX, STORE_META] : [STORE_TX];
    const tx = db.transaction(stores, 'readwrite');
    const txStore = tx.objectStore(STORE_TX);
    for (const r of rows) {
      txStore.put(r);
    }
    if (meta) {
      tx.objectStore(STORE_META).put({ ...meta, key: META_SYNC_KEY });
    }
    await txDone(tx);
  }

  async saveConfig<K extends ConfigKey>(key: K, value: ConfigStoreMap[K]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_CFG], 'readwrite');
    tx.objectStore(STORE_CFG).put({ key, value });
    await txDone(tx);
  }

  async saveSyncMeta(meta: SyncMetaRecord): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ ...meta, key: META_SYNC_KEY });
    await txDone(tx);
  }

  async clearFinanceStores(): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_TX, STORE_CFG, STORE_META], 'readwrite');
    tx.objectStore(STORE_TX).clear();
    tx.objectStore(STORE_CFG).clear();
    tx.objectStore(STORE_META).delete(META_SYNC_KEY);
    await txDone(tx);
  }
}
