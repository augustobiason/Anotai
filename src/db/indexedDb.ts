import type {
  AiAutonomyLevel,
  AlertPreferences,
  AnotaiBackupPayload,
  AutoRule,
  DashboardBlockConfig,
  EncryptedEnvelope,
  ExternalRef,
  FinanceEntry,
  FinanceHookConfig,
  FinanceInboxItem,
  Habit,
  HabitLog,
  KnowledgeRecord,
  LifeArea,
  MonthlyFinanceSnapshot,
  Objective,
  PeriodicReview,
  Project,
  ProjectMilestone,
  RadarItem,
  RecordVersion,
  SyncConflict,
  SyncQueueItem,
  VaultMetadata,
} from '../types/anotai';
import {
  DEFAULT_ALERT_PREFERENCES,
  DEFAULT_DASHBOARD_CONFIG,
  DEFAULT_FINANCE_HOOK_CONFIG,
} from '../types/anotai';
import { loadSandboxSeedData } from '../data/seed';
import { normalizeDashboardConfig } from '../utils/cloudSync';
import {
  migrateLegacyOpportunityRecords,
  migrateObjectivesToProjects,
  normalizeRecordType,
} from '../utils/domain';
import { createId } from '../utils/format';
import {
  buildUserIndexedDbName,
  SANDBOX_DB_NAME,
  SANDBOX_TEST_UID,
} from '../utils/rbac';

const DB_VERSION = 12;
const META_SEEDED_V1_KEY = 'anotai_seeded_v1';
const META_DASHBOARD_KEY = 'anotai_dashboard_config';
const META_DASHBOARD_UPDATED_AT_KEY = 'anotai_dashboard_updated_at';
const META_ALERTS_KEY = 'anotai_alert_prefs';
const META_DISMISSED_ALERTS_KEY = 'anotai_dismissed_alerts';
const META_VAULT_KEY = 'anotai_vault_metadata';
const META_VAULT_AUTOLOCK_KEY = 'anotai_vault_autolock_min';
const META_ENCRYPTED_GEMINI_KEY = 'anotai_encrypted_gemini_key';
const META_DEVICE_ID_KEY = 'anotai_device_id';
const META_DEVICE_LABEL_KEY = 'anotai_device_label';
const META_AI_AUTONOMY_KEY = 'anotai_ai_autonomy_level';
const META_FINANCE_HOOK_KEY = 'anotai_finance_hook_config';
const META_FIN_SYNC_STATE_KEY = 'fin_sync_state';

type StoreName =
  | 'areas'
  | 'objectives'
  | 'projects'
  | 'milestones'
  | 'records'
  | 'versions'
  | 'habits'
  | 'habit_logs'
  | 'rules'
  | 'external_refs'
  | 'radar_items'
  | 'reviews'
  | 'finance_snapshots'
  | 'finance_entries'
  | 'fin_transactions'
  | 'fin_configs'
  | 'fin_inbox'
  | 'shopping_lists'
  | 'shopping_categories'
  | 'shopping_items'
  | 'shopping_catalog'
  | 'recipes'
  | 'meal_plans'
  | 'sync_queue'
  | 'conflicts'
  | 'meta';

const STORES: StoreName[] = [
  'areas',
  'objectives',
  'projects',
  'milestones',
  'records',
  'versions',
  'habits',
  'habit_logs',
  'rules',
  'external_refs',
  'radar_items',
  'reviews',
  'finance_snapshots',
  'finance_entries',
  'fin_transactions',
  'fin_configs',
  'fin_inbox',
  'shopping_lists',
  'shopping_categories',
  'shopping_items',
  'shopping_catalog',
  'recipes',
  'meal_plans',
  'sync_queue',
  'conflicts',
  'meta',
];

function openDatabase(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }
    const request = indexedDB.open(dbName, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          const keyPath =
            storeName === 'meta' || storeName === 'fin_configs' ? 'key' : 'id';
          const store = db.createObjectStore(storeName, { keyPath });
          if (storeName === 'fin_transactions') {
            store.createIndex('date', 'date', { unique: false });
          }
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Falha ao abrir banco local.'));
  });
}

async function getAllFromStore<T>(
  db: IDBDatabase,
  storeName: StoreName
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result ?? []) as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function putManyInStore<T>(
  db: IDBDatabase,
  storeName: StoreName,
  items: T[]
): Promise<void> {
  if (items.length === 0) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function replaceStore<T>(
  db: IDBDatabase,
  storeName: StoreName,
  items: T[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function putOneInStore<T>(
  db: IDBDatabase,
  storeName: StoreName,
  item: T
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteOneFromStore(
  db: IDBDatabase,
  storeName: StoreName,
  id: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getMeta<T = unknown>(
  db: IDBDatabase,
  key: string
): Promise<{ key: string; value: T } | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const req = tx.objectStore('meta').get(key);
    req.onsuccess = () =>
      resolve(req.result as { key: string; value: T } | undefined);
    req.onerror = () => reject(req.error);
  });
}

function mergeDashboardConfig(
  stored: DashboardBlockConfig[] | undefined
): DashboardBlockConfig[] {
  return normalizeDashboardConfig(stored);
}

function detectDefaultDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Este dispositivo';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone/.test(ua)) return 'iPhone';
  if (/ipad/.test(ua)) return 'iPad';
  if (/android/.test(ua)) return 'Celular Android';
  if (/mac os/.test(ua)) return 'Mac';
  if (/windows/.test(ua)) return 'Computador Windows';
  return 'Computador principal';
}

export interface LoadedDatabaseState {
  areas: LifeArea[];
  objectives: Objective[];
  projects: Project[];
  milestones: ProjectMilestone[];
  records: KnowledgeRecord[];
  versions: RecordVersion[];
  habits: Habit[];
  habitLogs: HabitLog[];
  rules: AutoRule[];
  externalRefs: ExternalRef[];
  radarItems: RadarItem[];
  reviews: PeriodicReview[];
  financeSnapshots: MonthlyFinanceSnapshot[];
  financeHookConfig: FinanceHookConfig;
  aiAutonomyLevel: AiAutonomyLevel;
  syncQueue: SyncQueueItem[];
  conflicts: SyncConflict[];
  dashboardConfig: DashboardBlockConfig[];
  dashboardConfigUpdatedAt: string | null;
  alertPreferences: AlertPreferences;
  dismissedAlertIds: string[];
  vaultMetadata: VaultMetadata | null;
  vaultAutoLockMinutes: number;
  encryptedGeminiKey: EncryptedEnvelope | null;
  deviceId: string;
  deviceLabel: string;
  storageEngine: 'indexeddb' | 'memory';
}

let activeUid: string | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;

function closeActiveDb(): void {
  const prevPromise = dbPromise;
  dbPromise = null;
  activeUid = null;
  if (prevPromise) {
    void prevPromise
      .then((db) => {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      })
      .catch(() => {
        // ignore failed open
      });
  }
}

function setActiveUid(uid: string | null): void {
  if (!uid) {
    closeActiveDb();
    return;
  }
  if (activeUid !== uid) {
    closeActiveDb();
    activeUid = uid;
  }
}

function getDb(): Promise<IDBDatabase> {
  if (!activeUid) {
    return Promise.reject(new Error('Nenhum usuário autenticado para acessar o banco local.'));
  }
  if (!dbPromise) {
    const dbName = buildUserIndexedDbName(activeUid);
    dbPromise = openDatabase(dbName);
  }
  return dbPromise;
}

export interface LoadUserDatabaseOptions {
  seedMode?: 'empty' | 'sandbox';
}

function buildEmptyDatabaseState(
  deviceId: string,
  deviceLabel: string,
  storageEngine: 'indexeddb' | 'memory'
): LoadedDatabaseState {
  return {
    areas: [],
    objectives: [],
    projects: [],
    milestones: [],
    records: [],
    versions: [],
    habits: [],
    habitLogs: [],
    rules: [],
    externalRefs: [],
    radarItems: [],
    reviews: [],
    financeSnapshots: [],
    financeHookConfig: { ...DEFAULT_FINANCE_HOOK_CONFIG },
    aiAutonomyLevel: 2,
    syncQueue: [],
    conflicts: [],
    dashboardConfig: DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b })),
    dashboardConfigUpdatedAt: null,
    alertPreferences: { ...DEFAULT_ALERT_PREFERENCES },
    dismissedAlertIds: [],
    vaultMetadata: null,
    vaultAutoLockMinutes: 15,
    encryptedGeminiKey: null,
    deviceId,
    deviceLabel,
    storageEngine,
  };
}

export const localRepo = {
  setActiveUid,

  async openForUid(uid: string): Promise<IDBDatabase> {
    setActiveUid(uid);
    return getDb();
  },

  close(): void {
    closeActiveDb();
  },

  getActiveDbName(): string | null {
    return activeUid ? buildUserIndexedDbName(activeUid) : null;
  },

  async clearSandboxDatabase(): Promise<void> {
    if (activeUid === SANDBOX_TEST_UID) {
      const prevPromise = dbPromise;
      dbPromise = null;
      activeUid = null;
      if (prevPromise) {
        try {
          const db = await prevPromise;
          db.close();
        } catch {
          // ignore
        }
      }
    }
    if (typeof indexedDB === 'undefined') return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = setTimeout(done, 800);
      try {
        const req = indexedDB.deleteDatabase(SANDBOX_DB_NAME);
        req.onsuccess = () => {
          clearTimeout(timer);
          done();
        };
        req.onerror = () => {
          clearTimeout(timer);
          done();
        };
        req.onblocked = () => {
          clearTimeout(timer);
          done();
        };
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  },

  async loadOrSeed(
    uid: string,
    options: LoadUserDatabaseOptions = {}
  ): Promise<LoadedDatabaseState> {
    // Only allow sandbox seed data when explicitly running as the isolated sandbox test user
    const seedMode: 'empty' | 'sandbox' =
      uid === SANDBOX_TEST_UID && options.seedMode === 'sandbox' ? 'sandbox' : 'empty';
    setActiveUid(uid);
    try {
      const db = await getDb();
      const seededV1 = await getMeta(db, META_SEEDED_V1_KEY);
      const nowIso = new Date().toISOString();

      if (!seededV1) {
        if (seedMode === 'sandbox') {
          const sandbox = loadSandboxSeedData();
          await Promise.all([
            putManyInStore(db, 'areas', sandbox.areas),
            putManyInStore(db, 'objectives', sandbox.objectives),
            putManyInStore(db, 'projects', sandbox.projects),
            putManyInStore(db, 'milestones', sandbox.milestones),
            putManyInStore(db, 'records', sandbox.records),
            putManyInStore(db, 'versions', sandbox.versions),
            putManyInStore(db, 'habits', sandbox.habits),
            putManyInStore(db, 'habit_logs', sandbox.habitLogs),
            putManyInStore(db, 'rules', sandbox.rules),
            putManyInStore(db, 'radar_items', sandbox.radarItems),
            putManyInStore(db, 'reviews', sandbox.reviews),
            putManyInStore(db, 'finance_snapshots', sandbox.financeSnapshots),
            putManyInStore(db, 'finance_entries', sandbox.financeEntries),
          ]);
        }
        await putOneInStore(db, 'meta', { key: META_SEEDED_V1_KEY, value: nowIso });
      }

      // Ensure persistent device identity
      const [existingDevId, existingDevLabel] = await Promise.all([
        getMeta<string>(db, META_DEVICE_ID_KEY),
        getMeta<string>(db, META_DEVICE_LABEL_KEY),
      ]);
      const deviceId = existingDevId?.value || createId('dev');
      const deviceLabel = existingDevLabel?.value || detectDefaultDeviceLabel();
      if (!existingDevId?.value) {
        await putOneInStore(db, 'meta', { key: META_DEVICE_ID_KEY, value: deviceId });
      }
      if (!existingDevLabel?.value) {
        await putOneInStore(db, 'meta', { key: META_DEVICE_LABEL_KEY, value: deviceLabel });
      }

      const [
        areas,
        objectives,
        projects,
        milestones,
        records,
        versions,
        habits,
        habitLogs,
        rules,
        externalRefs,
        radarItems,
        reviews,
        financeSnapshots,
        syncQueue,
        conflicts,
        dashMeta,
        dashUpdatedMeta,
        alertMeta,
        dismissedMeta,
        vaultMeta,
        autoLockMeta,
        encryptedGeminiMeta,
        aiAutonomyMeta,
        financeHookMeta,
      ] = await Promise.all([
        getAllFromStore<LifeArea>(db, 'areas'),
        getAllFromStore<Objective>(db, 'objectives'),
        getAllFromStore<Project>(db, 'projects'),
        getAllFromStore<ProjectMilestone>(db, 'milestones'),
        getAllFromStore<KnowledgeRecord>(db, 'records'),
        getAllFromStore<RecordVersion>(db, 'versions'),
        getAllFromStore<Habit>(db, 'habits'),
        getAllFromStore<HabitLog>(db, 'habit_logs'),
        getAllFromStore<AutoRule>(db, 'rules'),
        getAllFromStore<ExternalRef>(db, 'external_refs'),
        getAllFromStore<RadarItem>(db, 'radar_items'),
        getAllFromStore<PeriodicReview>(db, 'reviews'),
        getAllFromStore<MonthlyFinanceSnapshot>(db, 'finance_snapshots'),
        getAllFromStore<SyncQueueItem>(db, 'sync_queue'),
        getAllFromStore<SyncConflict>(db, 'conflicts'),
        getMeta<DashboardBlockConfig[]>(db, META_DASHBOARD_KEY),
        getMeta<string | null>(db, META_DASHBOARD_UPDATED_AT_KEY),
        getMeta<Partial<AlertPreferences>>(db, META_ALERTS_KEY),
        getMeta<string[]>(db, META_DISMISSED_ALERTS_KEY),
        getMeta<VaultMetadata | null>(db, META_VAULT_KEY),
        getMeta<number>(db, META_VAULT_AUTOLOCK_KEY),
        getMeta<EncryptedEnvelope | null>(db, META_ENCRYPTED_GEMINI_KEY),
        getMeta<number>(db, META_AI_AUTONOMY_KEY),
        getMeta<Partial<FinanceHookConfig>>(db, META_FINANCE_HOOK_KEY),
      ]);

      const rawAutonomy = aiAutonomyMeta?.value;
      const aiAutonomyLevel: AiAutonomyLevel =
        rawAutonomy === 1 || rawAutonomy === 2 || rawAutonomy === 3 || rawAutonomy === 4
          ? rawAutonomy
          : 2;

      const normalizedRecords = records
        .map((r) => ({
          ...r,
          recordType:
            r.recordType === 'oportunidade'
              ? ('oportunidade' as const)
              : normalizeRecordType(r.recordType),
          objectiveId: r.objectiveId ?? null,
          startDate: r.startDate ?? null,
          endDate: r.endDate ?? null,
          isFavorite: Boolean(r.isFavorite),
          order: typeof r.order === 'number' ? r.order : null,
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      const normalizedRules = rules.map((rule) => ({
        ...rule,
        suggestRecordType: rule.suggestRecordType
          ? normalizeRecordType(rule.suggestRecordType)
          : null,
      }));

      const migration = migrateObjectivesToProjects({
        objectives,
        projects,
        records: normalizedRecords,
        financeSnapshots,
      });

      let finalProjects = migration.projects;
      let finalRecords = migration.records;
      let finalSnapshots = migration.financeSnapshots;
      let finalQueue = [...syncQueue];

      if (migration.changed) {
        const nowIso = new Date().toISOString();
        const extraQueue: SyncQueueItem[] = [
          ...migration.createdOrUpdatedProjects.map((p) => ({
            id: createId('sq'),
            entityType: 'project' as const,
            entityId: p.id,
            operation: 'update' as const,
            baseVersion: 1,
            queuedAt: nowIso,
            deviceId,
            summary: `Projeto unificado: ${p.name}`,
          })),
          ...migration.updatedRecords.map((r) => ({
            id: createId('sq'),
            entityType: 'record' as const,
            entityId: r.id,
            operation: 'update' as const,
            baseVersion: r.version,
            queuedAt: nowIso,
            deviceId,
            summary: `Vínculo atualizado: ${r.title}`,
          })),
          ...migration.updatedFinanceSnapshots.map((s) => ({
            id: createId('sq'),
            entityType: 'finance_snapshot' as const,
            entityId: s.id,
            operation: 'update' as const,
            baseVersion: 1,
            queuedAt: nowIso,
            deviceId,
            summary: `Resumo financeiro ${s.monthKey}`,
          })),
          ...migration.migratedObjectiveIds.map((objId) => ({
            id: createId('sq'),
            entityType: 'objective' as const,
            entityId: objId,
            operation: 'delete' as const,
            baseVersion: 1,
            queuedAt: nowIso,
            deviceId,
            summary: 'Objetivo migrado para Projeto',
          })),
        ];
        finalQueue = [...finalQueue, ...extraQueue];
        await Promise.all([
          putManyInStore(db, 'projects', migration.createdOrUpdatedProjects),
          putManyInStore(db, 'records', migration.updatedRecords),
          putManyInStore(db, 'finance_snapshots', migration.updatedFinanceSnapshots),
          replaceStore(db, 'objectives', []),
          extraQueue.length > 0 ? putManyInStore(db, 'sync_queue', extraQueue) : Promise.resolve(),
        ]);
      }

      const oppMigration = migrateLegacyOpportunityRecords(finalRecords);
      if (oppMigration.changed) {
        finalRecords = oppMigration.records;
        const nowIso = new Date().toISOString();
        const oppQueue: SyncQueueItem[] = oppMigration.updatedRecords.map((r) => ({
          id: createId('sq'),
          entityType: 'record' as const,
          entityId: r.id,
          operation: 'update' as const,
          baseVersion: r.version,
          queuedAt: nowIso,
          deviceId,
          summary: `Registro migrado para nota (#oportunidade): ${r.title}`,
        }));
        finalQueue = [...finalQueue, ...oppQueue];
        await Promise.all([
          putManyInStore(db, 'records', oppMigration.updatedRecords),
          oppQueue.length > 0 ? putManyInStore(db, 'sync_queue', oppQueue) : Promise.resolve(),
        ]);
      }

      return {
        areas: areas.sort((a, b) => a.order - b.order),
        objectives: [],
        projects: finalProjects.sort(
          (a, b) =>
            (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
            b.updatedAt.localeCompare(a.updatedAt)
        ),
        milestones: milestones.sort((a, b) => a.order - b.order),
        records: finalRecords,
        versions: versions.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        habits: habits.sort(
          (a, b) =>
            (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
            a.createdAt.localeCompare(b.createdAt)
        ),
        habitLogs,
        rules: normalizedRules,
        externalRefs: externalRefs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        radarItems: radarItems.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        reviews: reviews.sort((a, b) => b.startDate.localeCompare(a.startDate)),
        financeSnapshots: finalSnapshots.sort((a, b) => b.monthKey.localeCompare(a.monthKey)),
        financeHookConfig: {
          ...DEFAULT_FINANCE_HOOK_CONFIG,
          ...(financeHookMeta?.value ?? {}),
        },
        aiAutonomyLevel,
        syncQueue: finalQueue.sort((a, b) => b.queuedAt.localeCompare(a.queuedAt)),
        conflicts: conflicts.sort((a, b) => b.detectedAt.localeCompare(a.detectedAt)),
        dashboardConfig: mergeDashboardConfig(dashMeta?.value),
        dashboardConfigUpdatedAt:
          typeof dashUpdatedMeta?.value === 'string' && dashUpdatedMeta.value
            ? dashUpdatedMeta.value
            : null,
        alertPreferences: {
          ...DEFAULT_ALERT_PREFERENCES,
          ...(alertMeta?.value ?? {}),
        },
        dismissedAlertIds: Array.isArray(dismissedMeta?.value) ? dismissedMeta.value : [],
        vaultMetadata: vaultMeta?.value ?? null,
        vaultAutoLockMinutes:
          typeof autoLockMeta?.value === 'number' ? autoLockMeta.value : 15,
        encryptedGeminiKey: encryptedGeminiMeta?.value ?? null,
        deviceId,
        deviceLabel,
        storageEngine: 'indexeddb',
      };
    } catch {
      if (seedMode === 'sandbox') {
        const sandbox = loadSandboxSeedData();
        return {
          areas: sandbox.areas,
          objectives: sandbox.objectives,
          projects: sandbox.projects,
          milestones: sandbox.milestones,
          records: sandbox.records,
          versions: sandbox.versions,
          habits: sandbox.habits,
          habitLogs: sandbox.habitLogs,
          rules: sandbox.rules,
          externalRefs: [],
          radarItems: sandbox.radarItems,
          reviews: sandbox.reviews,
          financeSnapshots: sandbox.financeSnapshots,
          financeHookConfig: { ...DEFAULT_FINANCE_HOOK_CONFIG },
          aiAutonomyLevel: 2,
          syncQueue: [],
          conflicts: [],
          dashboardConfig: DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b })),
          dashboardConfigUpdatedAt: null,
          alertPreferences: { ...DEFAULT_ALERT_PREFERENCES },
          dismissedAlertIds: [],
          vaultMetadata: null,
          vaultAutoLockMinutes: 15,
          encryptedGeminiKey: null,
          deviceId: 'dev-sandbox-memory',
          deviceLabel: detectDefaultDeviceLabel(),
          storageEngine: 'memory',
        };
      }
      return buildEmptyDatabaseState('dev-memory', detectDefaultDeviceLabel(), 'memory');
    }
  },

  async loadFinanceEntries(uid: string): Promise<FinanceEntry[]> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      const rows = await getAllFromStore<FinanceEntry>(db, 'finance_entries');
      return rows
        .filter((r) => r.ownerUid === uid)
        .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return [];
    }
  },

  async saveFinanceEntry(entry: FinanceEntry): Promise<void> {
    try {
      setActiveUid(entry.ownerUid);
      const db = await getDb();
      await putOneInStore(db, 'finance_entries', entry);
    } catch {
      // ignore
    }
  },

  async saveFinanceEntriesBatch(uid: string, entries: FinanceEntry[]): Promise<void> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      await putManyInStore(
        db,
        'finance_entries',
        entries.filter((e) => e.ownerUid === uid)
      );
    } catch {
      // ignore
    }
  },

  async deleteFinanceEntry(uid: string, entryId: string): Promise<void> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      await deleteOneFromStore(db, 'finance_entries', entryId);
    } catch {
      // ignore
    }
  },

  async loadFinanceInbox(uid: string): Promise<FinanceInboxItem[]> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      const rows = await getAllFromStore<FinanceInboxItem>(db, 'fin_inbox');
      return rows
        .filter((r) => r.ownerUid === uid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  },

  async saveFinanceInboxItem(item: FinanceInboxItem): Promise<void> {
    try {
      setActiveUid(item.ownerUid);
      const db = await getDb();
      await putOneInStore(db, 'fin_inbox', item);
    } catch {
      // ignore
    }
  },

  async saveFinanceInboxBatch(uid: string, items: FinanceInboxItem[]): Promise<void> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      await putManyInStore(
        db,
        'fin_inbox',
        items.filter((item) => item.ownerUid === uid)
      );
    } catch {
      // ignore
    }
  },

  async deleteFinanceInboxItem(uid: string, itemId: string): Promise<void> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      await deleteOneFromStore(db, 'fin_inbox', itemId);
    } catch {
      // ignore
    }
  },

  async getRecordById(uid: string, recordId: string): Promise<KnowledgeRecord | null> {
    try {
      setActiveUid(uid);
      const db = await getDb();
      const rows = await getAllFromStore<KnowledgeRecord>(db, 'records');
      return rows.find((r) => r.id === recordId) ?? null;
    } catch {
      return null;
    }
  },

  async saveArea(area: LifeArea, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'areas', area)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // Fallback gracefully when storage is restricted
    }
  },

  async saveAreasBatch(areas: LifeArea[], queueItems?: SyncQueueItem[]): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putManyInStore(db, 'areas', areas)];
      if (queueItems && queueItems.length > 0) {
        tasks.push(putManyInStore(db, 'sync_queue', queueItems));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveObjective(objective: Objective, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'objectives', objective)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async deleteObjective(objectiveId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'objectives', objectiveId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async clearObjectivesStore(): Promise<void> {
    try {
      const db = await getDb();
      await replaceStore(db, 'objectives', []);
    } catch {
      // ignore
    }
  },

  async saveProject(project: Project, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'projects', project)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveProjectsBatch(projects: Project[], queueItems?: SyncQueueItem[]): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putManyInStore(db, 'projects', projects)];
      if (queueItems && queueItems.length > 0) {
        tasks.push(putManyInStore(db, 'sync_queue', queueItems));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async deleteProject(projectId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'projects', projectId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveMilestone(milestone: ProjectMilestone, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        putOneInStore(db, 'milestones', milestone),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveMilestonesBatch(milestones: ProjectMilestone[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'milestones', milestones);
    } catch {
      // ignore
    }
  },

  async deleteMilestone(milestoneId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'milestones', milestoneId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveHabit(habit: Habit, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'habits', habit)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveHabitsBatch(habits: Habit[], queueItems?: SyncQueueItem[]): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putManyInStore(db, 'habits', habits)];
      if (queueItems && queueItems.length > 0) {
        tasks.push(putManyInStore(db, 'sync_queue', queueItems));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async deleteHabit(habitId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'habits', habitId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveHabitLog(log: HabitLog, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'habit_logs', log)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async deleteHabitLog(logId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'habit_logs', logId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveRecord(
    record: KnowledgeRecord,
    queueItem: SyncQueueItem,
    snapshot?: RecordVersion
  ): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [
        putOneInStore(db, 'records', record),
        putOneInStore(db, 'sync_queue', queueItem),
      ];
      if (snapshot) {
        tasks.push(putOneInStore(db, 'versions', snapshot));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async deleteRecord(recordId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'records', recordId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveRule(rule: AutoRule, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'rules', rule)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async deleteRule(ruleId: string, queueItem: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await Promise.all([
        deleteOneFromStore(db, 'rules', ruleId),
        putOneInStore(db, 'sync_queue', queueItem),
      ]);
    } catch {
      // ignore
    }
  },

  async saveExternalRef(ref: ExternalRef, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'external_refs', ref)];
      if (queueItem) {
        tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveExternalRefsBatch(refs: ExternalRef[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'external_refs', refs);
    } catch {
      // ignore
    }
  },

  async deleteExternalRef(id: string, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [deleteOneFromStore(db, 'external_refs', id)];
      if (queueItem) {
        tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveRadarItem(item: RadarItem, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'radar_items', item)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveRadarItemsBatch(items: RadarItem[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'radar_items', items);
    } catch {
      // ignore
    }
  },

  async deleteRadarItem(id: string, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [deleteOneFromStore(db, 'radar_items', id)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveAiAutonomyLevel(level: AiAutonomyLevel): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_AI_AUTONOMY_KEY, value: level });
    } catch {
      // ignore
    }
  },

  async saveReview(review: PeriodicReview, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'reviews', review)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveReviewsBatch(reviews: PeriodicReview[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'reviews', reviews);
    } catch {
      // ignore
    }
  },

  async deleteReview(id: string, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [deleteOneFromStore(db, 'reviews', id)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveFinanceSnapshot(
    snapshot: MonthlyFinanceSnapshot,
    queueItem?: SyncQueueItem
  ): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putOneInStore(db, 'finance_snapshots', snapshot)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveFinanceSnapshotsBatch(snapshots: MonthlyFinanceSnapshot[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'finance_snapshots', snapshots);
    } catch {
      // ignore
    }
  },

  async deleteFinanceSnapshot(id: string, queueItem?: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [deleteOneFromStore(db, 'finance_snapshots', id)];
      if (queueItem) tasks.push(putOneInStore(db, 'sync_queue', queueItem));
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveFinanceHookConfig(config: FinanceHookConfig): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_FINANCE_HOOK_KEY, value: config });
    } catch {
      // ignore
    }
  },

  async saveDashboardConfig(config: DashboardBlockConfig[]): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_DASHBOARD_KEY, value: config });
    } catch {
      // ignore
    }
  },

  async saveDashboardConfigUpdatedAt(iso: string | null): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_DASHBOARD_UPDATED_AT_KEY, value: iso });
    } catch {
      // ignore
    }
  },

  async saveAlertPreferences(prefs: AlertPreferences): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_ALERTS_KEY, value: prefs });
    } catch {
      // ignore
    }
  },

  async saveDismissedAlertIds(ids: string[]): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_DISMISSED_ALERTS_KEY, value: ids });
    } catch {
      // ignore
    }
  },

  async saveRecordsBatch(
    records: KnowledgeRecord[],
    queueItems?: SyncQueueItem[]
  ): Promise<void> {
    try {
      const db = await getDb();
      const tasks: Promise<void>[] = [putManyInStore(db, 'records', records)];
      if (queueItems && queueItems.length > 0) {
        tasks.push(putManyInStore(db, 'sync_queue', queueItems));
      }
      await Promise.all(tasks);
    } catch {
      // ignore
    }
  },

  async saveVersionsBatch(versions: RecordVersion[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'versions', versions);
    } catch {
      // ignore
    }
  },

  async saveConflictsBatch(conflicts: SyncConflict[]): Promise<void> {
    try {
      const db = await getDb();
      await putManyInStore(db, 'conflicts', conflicts);
    } catch {
      // ignore
    }
  },

  async saveConflict(conflict: SyncConflict): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'conflicts', conflict);
    } catch {
      // ignore
    }
  },

  async clearResolvedConflicts(remaining: SyncConflict[]): Promise<void> {
    try {
      const db = await getDb();
      await replaceStore(db, 'conflicts', remaining);
    } catch {
      // ignore
    }
  },

  async clearSyncQueue(keepEntityIds?: ReadonlySet<string>): Promise<void> {
    try {
      const db = await getDb();
      if (!keepEntityIds || keepEntityIds.size === 0) {
        await replaceStore(db, 'sync_queue', []);
        return;
      }
      const existing = await getAllFromStore<SyncQueueItem>(db, 'sync_queue');
      const retained = existing.filter((item) => keepEntityIds.has(item.entityId));
      await replaceStore(db, 'sync_queue', retained);
    } catch {
      // ignore
    }
  },

  async appendSyncQueue(item: SyncQueueItem): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'sync_queue', item);
    } catch {
      // ignore
    }
  },

  async saveVaultMetadata(metadata: VaultMetadata | null): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_VAULT_KEY, value: metadata });
    } catch {
      // ignore
    }
  },

  async saveVaultAutoLockMinutes(minutes: number): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_VAULT_AUTOLOCK_KEY, value: minutes });
    } catch {
      // ignore
    }
  },

  async saveEncryptedGeminiKey(envelope: EncryptedEnvelope | null): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_ENCRYPTED_GEMINI_KEY, value: envelope });
    } catch {
      // ignore
    }
  },

  async saveDeviceLabel(label: string): Promise<void> {
    try {
      const db = await getDb();
      await putOneInStore(db, 'meta', { key: META_DEVICE_LABEL_KEY, value: label });
    } catch {
      // ignore
    }
  },

  async getRawRecords(): Promise<KnowledgeRecord[]> {
    const db = await getDb();
    return getAllFromStore<KnowledgeRecord>(db, 'records');
  },

  async importBackup(payload: AnotaiBackupPayload): Promise<void> {
    const db = await getDb();
    const nowIso = new Date().toISOString();
    const normalizedBackupRecords = payload.records.map((r) => ({
      ...r,
      recordType: normalizeRecordType(r.recordType),
      objectiveId: r.objectiveId ?? null,
      startDate: r.startDate ?? null,
      endDate: r.endDate ?? null,
      isFavorite: Boolean(r.isFavorite),
      order: typeof r.order === 'number' ? r.order : null,
    }));
    const normalizedBackupRules = payload.rules.map((rule) => ({
      ...rule,
      suggestRecordType: rule.suggestRecordType
        ? normalizeRecordType(rule.suggestRecordType)
        : null,
    }));
    const migration = migrateObjectivesToProjects({
      objectives: Array.isArray(payload.objectives) ? payload.objectives : [],
      projects: payload.projects,
      records: normalizedBackupRecords,
      financeSnapshots: Array.isArray(payload.financeSnapshots) ? payload.financeSnapshots : [],
    });
    const tasks: Promise<void>[] = [
      replaceStore(db, 'areas', payload.areas),
      replaceStore(db, 'objectives', []),
      replaceStore(db, 'projects', migration.projects),
      replaceStore(db, 'records', migration.records),
      replaceStore(db, 'versions', payload.versions),
      replaceStore(db, 'rules', normalizedBackupRules),
      replaceStore(db, 'conflicts', []),
      putOneInStore(db, 'meta', { key: META_SEEDED_V1_KEY, value: nowIso }),
    ];
    if (Array.isArray(payload.milestones)) {
      tasks.push(replaceStore(db, 'milestones', payload.milestones));
    }
    if (Array.isArray(payload.habits)) {
      tasks.push(replaceStore(db, 'habits', payload.habits));
    }
    if (Array.isArray(payload.habitLogs)) {
      tasks.push(replaceStore(db, 'habit_logs', payload.habitLogs));
    }
    if (Array.isArray(payload.externalRefs)) {
      tasks.push(replaceStore(db, 'external_refs', payload.externalRefs));
    }
    if (Array.isArray(payload.radarItems)) {
      tasks.push(replaceStore(db, 'radar_items', payload.radarItems));
    }
    if (Array.isArray(payload.reviews)) {
      tasks.push(replaceStore(db, 'reviews', payload.reviews));
    }
    if (Array.isArray(payload.financeSnapshots) || migration.changed) {
      tasks.push(replaceStore(db, 'finance_snapshots', migration.financeSnapshots));
    }
    if (payload.financeHookConfig) {
      tasks.push(
        putOneInStore(db, 'meta', {
          key: META_FINANCE_HOOK_KEY,
          value: { ...DEFAULT_FINANCE_HOOK_CONFIG, ...payload.financeHookConfig },
        })
      );
    }
    if (Array.isArray(payload.dashboardConfig)) {
      tasks.push(
        putOneInStore(db, 'meta', {
          key: META_DASHBOARD_KEY,
          value: mergeDashboardConfig(payload.dashboardConfig),
        })
      );
    }
    if (payload.alertPreferences) {
      tasks.push(
        putOneInStore(db, 'meta', {
          key: META_ALERTS_KEY,
          value: { ...DEFAULT_ALERT_PREFERENCES, ...payload.alertPreferences },
        })
      );
    }
    if (payload.vaultMetadata !== undefined) {
      tasks.push(
        putOneInStore(db, 'meta', {
          key: META_VAULT_KEY,
          value: payload.vaultMetadata,
        })
      );
    }
    await Promise.all(tasks);
  },

  async resetToEmpty(): Promise<LoadedDatabaseState> {
    const nowIso = new Date().toISOString();
    const defaultDash = DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b }));
    const defaultAlerts = { ...DEFAULT_ALERT_PREFERENCES };
    let deviceId = createId('dev');
    let deviceLabel = detectDefaultDeviceLabel();
    try {
      const db = await getDb();
      const [existingDevId, existingDevLabel] = await Promise.all([
        getMeta<string>(db, META_DEVICE_ID_KEY),
        getMeta<string>(db, META_DEVICE_LABEL_KEY),
      ]);
      if (existingDevId?.value) deviceId = existingDevId.value;
      if (existingDevLabel?.value) deviceLabel = existingDevLabel.value;
      await Promise.all([
        replaceStore(db, 'areas', []),
        replaceStore(db, 'objectives', []),
        replaceStore(db, 'projects', []),
        replaceStore(db, 'milestones', []),
        replaceStore(db, 'records', []),
        replaceStore(db, 'versions', []),
        replaceStore(db, 'habits', []),
        replaceStore(db, 'habit_logs', []),
        replaceStore(db, 'rules', []),
        replaceStore(db, 'external_refs', []),
        replaceStore(db, 'radar_items', []),
        replaceStore(db, 'reviews', []),
        replaceStore(db, 'finance_snapshots', []),
        replaceStore(db, 'finance_entries', []),
        replaceStore(db, 'fin_transactions', []),
        replaceStore(db, 'fin_configs', []),
        replaceStore(db, 'fin_inbox', []),
        replaceStore(db, 'shopping_lists', []),
        replaceStore(db, 'shopping_categories', []),
        replaceStore(db, 'shopping_items', []),
        replaceStore(db, 'shopping_catalog', []),
        replaceStore(db, 'recipes', []),
        replaceStore(db, 'meal_plans', []),
        replaceStore(db, 'sync_queue', []),
        replaceStore(db, 'conflicts', []),
        putOneInStore(db, 'meta', { key: META_FIN_SYNC_STATE_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_DASHBOARD_KEY, value: defaultDash }),
        putOneInStore(db, 'meta', { key: META_DASHBOARD_UPDATED_AT_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_ALERTS_KEY, value: defaultAlerts }),
        putOneInStore(db, 'meta', { key: META_DISMISSED_ALERTS_KEY, value: [] }),
        putOneInStore(db, 'meta', { key: META_VAULT_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_VAULT_AUTOLOCK_KEY, value: 15 }),
        putOneInStore(db, 'meta', { key: META_ENCRYPTED_GEMINI_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_AI_AUTONOMY_KEY, value: 2 }),
        putOneInStore(db, 'meta', {
          key: META_FINANCE_HOOK_KEY,
          value: { ...DEFAULT_FINANCE_HOOK_CONFIG },
        }),
        putOneInStore(db, 'meta', { key: META_DEVICE_ID_KEY, value: deviceId }),
        putOneInStore(db, 'meta', { key: META_DEVICE_LABEL_KEY, value: deviceLabel }),
        putOneInStore(db, 'meta', { key: META_SEEDED_V1_KEY, value: nowIso }),
      ]);
    } catch {
      // ignore
    }
    return buildEmptyDatabaseState(deviceId, deviceLabel, 'indexeddb');
  },

  async resetToSandboxSeed(): Promise<LoadedDatabaseState> {
    if (activeUid !== SANDBOX_TEST_UID) {
      return this.resetToEmpty();
    }
    const sandbox = loadSandboxSeedData();
    const nowIso = new Date().toISOString();
    const defaultDash = DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b }));
    const defaultAlerts = { ...DEFAULT_ALERT_PREFERENCES };
    let deviceId = createId('dev');
    let deviceLabel = detectDefaultDeviceLabel();
    try {
      const db = await getDb();
      const [existingDevId, existingDevLabel] = await Promise.all([
        getMeta<string>(db, META_DEVICE_ID_KEY),
        getMeta<string>(db, META_DEVICE_LABEL_KEY),
      ]);
      if (existingDevId?.value) deviceId = existingDevId.value;
      if (existingDevLabel?.value) deviceLabel = existingDevLabel.value;
      await Promise.all([
        replaceStore(db, 'areas', sandbox.areas),
        replaceStore(db, 'objectives', sandbox.objectives),
        replaceStore(db, 'projects', sandbox.projects),
        replaceStore(db, 'milestones', sandbox.milestones),
        replaceStore(db, 'records', sandbox.records),
        replaceStore(db, 'versions', sandbox.versions),
        replaceStore(db, 'habits', sandbox.habits),
        replaceStore(db, 'habit_logs', sandbox.habitLogs),
        replaceStore(db, 'rules', sandbox.rules),
        replaceStore(db, 'external_refs', []),
        replaceStore(db, 'radar_items', sandbox.radarItems),
        replaceStore(db, 'reviews', sandbox.reviews),
        replaceStore(db, 'finance_snapshots', sandbox.financeSnapshots),
        replaceStore(db, 'finance_entries', sandbox.financeEntries),
        replaceStore(db, 'fin_transactions', []),
        replaceStore(db, 'fin_configs', []),
        replaceStore(db, 'fin_inbox', []),
        replaceStore(db, 'shopping_lists', []),
        replaceStore(db, 'shopping_categories', []),
        replaceStore(db, 'shopping_items', []),
        replaceStore(db, 'shopping_catalog', []),
        replaceStore(db, 'recipes', []),
        replaceStore(db, 'meal_plans', []),
        replaceStore(db, 'sync_queue', []),
        replaceStore(db, 'conflicts', []),
        putOneInStore(db, 'meta', { key: META_FIN_SYNC_STATE_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_DASHBOARD_KEY, value: defaultDash }),
        putOneInStore(db, 'meta', { key: META_DASHBOARD_UPDATED_AT_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_ALERTS_KEY, value: defaultAlerts }),
        putOneInStore(db, 'meta', { key: META_DISMISSED_ALERTS_KEY, value: [] }),
        putOneInStore(db, 'meta', { key: META_VAULT_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_VAULT_AUTOLOCK_KEY, value: 15 }),
        putOneInStore(db, 'meta', { key: META_ENCRYPTED_GEMINI_KEY, value: null }),
        putOneInStore(db, 'meta', { key: META_AI_AUTONOMY_KEY, value: 2 }),
        putOneInStore(db, 'meta', {
          key: META_FINANCE_HOOK_KEY,
          value: { ...DEFAULT_FINANCE_HOOK_CONFIG },
        }),
        putOneInStore(db, 'meta', { key: META_DEVICE_ID_KEY, value: deviceId }),
        putOneInStore(db, 'meta', { key: META_DEVICE_LABEL_KEY, value: deviceLabel }),
        putOneInStore(db, 'meta', { key: META_SEEDED_V1_KEY, value: nowIso }),
      ]);
    } catch {
      // ignore
    }
    return {
      areas: sandbox.areas,
      objectives: sandbox.objectives,
      projects: sandbox.projects,
      milestones: sandbox.milestones,
      records: sandbox.records,
      versions: sandbox.versions,
      habits: sandbox.habits,
      habitLogs: sandbox.habitLogs,
      rules: sandbox.rules,
      externalRefs: [],
      radarItems: sandbox.radarItems,
      reviews: sandbox.reviews,
      financeSnapshots: sandbox.financeSnapshots,
      financeHookConfig: { ...DEFAULT_FINANCE_HOOK_CONFIG },
      aiAutonomyLevel: 2,
      syncQueue: [],
      conflicts: [],
      dashboardConfig: defaultDash,
      dashboardConfigUpdatedAt: null,
      alertPreferences: defaultAlerts,
      dismissedAlertIds: [],
      vaultMetadata: null,
      vaultAutoLockMinutes: 15,
      encryptedGeminiKey: null,
      deviceId,
      deviceLabel,
      storageEngine: 'indexeddb',
    };
  },
};
