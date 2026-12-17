import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  AiAutonomyLevel,
  AlertPreferences,
  AnotaiBackupPayload,
  DashboardBlockConfig,
  EncryptedEnvelope,
  FinanceHookConfig,
  SyncQueueItem,
  VaultMetadata,
} from '../types/anotai';
import {
  canUploadRecordToCloud,
  canUploadVersionToCloud,
  cleanEncryptedEnvelope,
  cleanVaultMetadata,
  deserializeAreaFromCloud,
  deserializeExternalRefFromCloud,
  deserializeFinanceSnapshotFromCloud,
  deserializeHabitFromCloud,
  deserializeHabitLogFromCloud,
  deserializeMilestoneFromCloud,
  deserializeObjectiveFromCloud,
  deserializeProjectFromCloud,
  deserializeRadarItemFromCloud,
  deserializeRecordFromCloud,
  deserializeReviewFromCloud,
  deserializeRuleFromCloud,
  deserializeVersionFromCloud,
  normalizeDashboardConfig,
  serializeAreaForCloud,
  serializeExternalRefForCloud,
  serializeFinanceSnapshotForCloud,
  serializeHabitForCloud,
  serializeHabitLogForCloud,
  serializeMilestoneForCloud,
  serializeObjectiveForCloud,
  serializeProjectForCloud,
  serializeRadarItemForCloud,
  serializeRecordForCloud,
  serializeReviewForCloud,
  serializeRuleForCloud,
  serializeVersionForCloud,
  serializeWorkspaceConfigForCloud,
  toFirestoreSafeId,
} from '../utils/cloudSync';
import { parseTimestampMs } from '../utils/conflicts';
import { isSandboxSessionActive, SANDBOX_TEST_UID } from '../utils/rbac';

const QUERY_LIMIT = 500;
const BATCH_CHUNK_SIZE = 320;

export interface RemoteDocMeta {
  stamp: string;
  effMs: number;
  deletedAt: number | null;
}

export interface RemoteUpdatedIndex {
  records: Map<string, RemoteDocMeta>;
  areas: Map<string, RemoteDocMeta>;
  objectives: Map<string, RemoteDocMeta>;
  projects: Map<string, RemoteDocMeta>;
  milestones: Map<string, RemoteDocMeta>;
  habits: Map<string, RemoteDocMeta>;
  habitLogs: Map<string, RemoteDocMeta>;
  rules: Map<string, RemoteDocMeta>;
  reviews: Map<string, RemoteDocMeta>;
  financeSnapshots: Map<string, RemoteDocMeta>;
  radarItems: Map<string, RemoteDocMeta>;
  externalRefs: Map<string, RemoteDocMeta>;
  versions: Set<string>;
}

export interface PullCloudResult {
  exists: boolean;
  lastSyncedClientAt: string | null;
  lastDeviceLabel: string | null;
  configClientUpdatedAt: string | null;
  aiAutonomyLevel: AiAutonomyLevel | null;
  encryptedGeminiKey: EncryptedEnvelope | null;
  payload: AnotaiBackupPayload | null;
  remoteIndex: RemoteUpdatedIndex;
}

export interface PushFailedItem {
  entityType: SyncQueueItem['entityType'];
  entityId: string;
  docId: string;
  subName: string;
  label: string;
  message: string;
}

export interface PushCloudSummary {
  uploadedDocs: number;
  updatedDocs: number;
  deletedDocs: number;
  skippedUnchangedDocs: number;
  skippedConflictedDocs: number;
  skippedUnencryptedSensitive: number;
  strippedAttachmentBlobs: number;
  failedItems: PushFailedItem[];
  syncedAt: string;
}

export interface PendingCloudDelete {
  entityType: SyncQueueItem['entityType'];
  entityId: string;
}

const SYNC_ENTITY_TO_SUBCOLLECTION: Partial<
  Record<
    SyncQueueItem['entityType'],
    {
      subName: string;
      prefix: string;
      remoteIndexKey: keyof Omit<RemoteUpdatedIndex, 'versions'>;
    }
  >
> = {
  record: { subName: 'records', prefix: 'rec', remoteIndexKey: 'records' },
  area: { subName: 'areas', prefix: 'area', remoteIndexKey: 'areas' },
  objective: { subName: 'objectives', prefix: 'obj', remoteIndexKey: 'objectives' },
  project: { subName: 'projects', prefix: 'proj', remoteIndexKey: 'projects' },
  milestone: { subName: 'milestones', prefix: 'ms', remoteIndexKey: 'milestones' },
  habit: { subName: 'habits', prefix: 'hab', remoteIndexKey: 'habits' },
  habit_log: { subName: 'habitLogs', prefix: 'hlog', remoteIndexKey: 'habitLogs' },
  rule: { subName: 'rules', prefix: 'rule', remoteIndexKey: 'rules' },
  external_ref: { subName: 'externalRefs', prefix: 'ext', remoteIndexKey: 'externalRefs' },
  radar_item: { subName: 'radarItems', prefix: 'rad', remoteIndexKey: 'radarItems' },
  review: { subName: 'reviews', prefix: 'rev', remoteIndexKey: 'reviews' },
  finance_snapshot: {
    subName: 'financeSnapshots',
    prefix: 'fin',
    remoteIndexKey: 'financeSnapshots',
  },
};

const SUBCOLLECTION_TO_ENTITY_TYPE: Record<string, SyncQueueItem['entityType']> = {
  records: 'record',
  areas: 'area',
  objectives: 'objective',
  projects: 'project',
  milestones: 'milestone',
  habits: 'habit',
  habitLogs: 'habit_log',
  rules: 'rule',
  externalRefs: 'external_ref',
  radarItems: 'radar_item',
  reviews: 'review',
  financeSnapshots: 'finance_snapshot',
  versions: 'record',
};

const SOFT_DELETE_SUBCOLLECTIONS = new Set<string>([
  'records',
  'areas',
  'projects',
  'habits',
  'habitLogs',
  'rules',
  'externalRefs',
  'radarItems',
  'reviews',
  'financeSnapshots',
]);

function emptyRemoteIndex(): RemoteUpdatedIndex {
  return {
    records: new Map(),
    areas: new Map(),
    objectives: new Map(),
    projects: new Map(),
    milestones: new Map(),
    habits: new Map(),
    habitLogs: new Map(),
    rules: new Map(),
    reviews: new Map(),
    financeSnapshots: new Map(),
    radarItems: new Map(),
    externalRefs: new Map(),
    versions: new Set(),
  };
}

async function fetchUserSubcollection(
  uid: string,
  subName: string
): Promise<Array<{ id: string; data: DocumentData }>> {
  const path = `users/${uid}/${subName}`;
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      limit(QUERY_LIMIT)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function pullCloudWorkspace(uid: string): Promise<PullCloudResult> {
  if (isSandboxSessionActive() || uid === SANDBOX_TEST_UID) {
    return {
      exists: false,
      lastSyncedClientAt: null,
      lastDeviceLabel: null,
      configClientUpdatedAt: null,
      aiAutonomyLevel: null,
      encryptedGeminiKey: null,
      payload: null,
      remoteIndex: emptyRemoteIndex(),
    };
  }
  const rootPath = `users/${uid}`;
  let rootSnap;
  try {
    rootSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, rootPath);
  }

  if (!rootSnap.exists()) {
    return {
      exists: false,
      lastSyncedClientAt: null,
      lastDeviceLabel: null,
      configClientUpdatedAt: null,
      aiAutonomyLevel: null,
      encryptedGeminiKey: null,
      payload: null,
      remoteIndex: emptyRemoteIndex(),
    };
  }

  const rootData = rootSnap.data();

  const configPath = `users/${uid}/config/main`;
  let configData: DocumentData | null = null;
  try {
    const cfgSnap = await getDoc(doc(db, 'users', uid, 'config', 'main'));
    if (cfgSnap.exists()) {
      configData = cfgSnap.data();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, configPath);
  }

  const [
    recordsRaw,
    areasRaw,
    objectivesRaw,
    projectsRaw,
    milestonesRaw,
    habitsRaw,
    habitLogsRaw,
    rulesRaw,
    reviewsRaw,
    financeRaw,
    radarRaw,
    extRefsRaw,
    versionsRaw,
  ] = await Promise.all([
    fetchUserSubcollection(uid, 'records'),
    fetchUserSubcollection(uid, 'areas'),
    fetchUserSubcollection(uid, 'objectives'),
    fetchUserSubcollection(uid, 'projects'),
    fetchUserSubcollection(uid, 'milestones'),
    fetchUserSubcollection(uid, 'habits'),
    fetchUserSubcollection(uid, 'habitLogs'),
    fetchUserSubcollection(uid, 'rules'),
    fetchUserSubcollection(uid, 'reviews'),
    fetchUserSubcollection(uid, 'financeSnapshots'),
    fetchUserSubcollection(uid, 'radarItems'),
    fetchUserSubcollection(uid, 'externalRefs'),
    fetchUserSubcollection(uid, 'versions'),
  ]);

  const idx = emptyRemoteIndex();
  const toMeta = (d: DocumentData): RemoteDocMeta => {
    const stamp = String(d.clientUpdatedAt ?? d.clientCreatedAt ?? '');
    const deletedAt =
      typeof d.deletedAt === 'number' && Number.isFinite(d.deletedAt) ? d.deletedAt : null;
    const effMs = Math.max(parseTimestampMs(stamp), deletedAt ?? 0);
    return { stamp, effMs, deletedAt };
  };

  recordsRaw.forEach((d) => idx.records.set(d.id, toMeta(d.data)));
  areasRaw.forEach((d) => idx.areas.set(d.id, toMeta(d.data)));
  objectivesRaw.forEach((d) => idx.objectives.set(d.id, toMeta(d.data)));
  projectsRaw.forEach((d) => idx.projects.set(d.id, toMeta(d.data)));
  milestonesRaw.forEach((d) => idx.milestones.set(d.id, toMeta(d.data)));
  habitsRaw.forEach((d) => idx.habits.set(d.id, toMeta(d.data)));
  habitLogsRaw.forEach((d) => idx.habitLogs.set(d.id, toMeta(d.data)));
  rulesRaw.forEach((d) => idx.rules.set(d.id, toMeta(d.data)));
  reviewsRaw.forEach((d) => idx.reviews.set(d.id, toMeta(d.data)));
  financeRaw.forEach((d) => idx.financeSnapshots.set(d.id, toMeta(d.data)));
  radarRaw.forEach((d) => idx.radarItems.set(d.id, toMeta(d.data)));
  extRefsRaw.forEach((d) => idx.externalRefs.set(d.id, toMeta(d.data)));
  versionsRaw.forEach((d) => idx.versions.add(d.id));

  const payload: AnotaiBackupPayload = {
    schemaVersion: 6,
    app: 'Anotai',
    exportedAt: String(rootData.lastSyncedClientAt ?? new Date().toISOString()),
    deviceId: typeof rootData.lastDeviceId === 'string' ? rootData.lastDeviceId : undefined,
    deviceLabel:
      typeof rootData.lastDeviceLabel === 'string' && rootData.lastDeviceLabel
        ? `Nuvem (${rootData.lastDeviceLabel})`
        : 'Nuvem Anotaí',
    includesDecryptedSensitive: false,
    vaultMetadata: (configData?.vaultMetadata as VaultMetadata | null) ?? null,
    areas: areasRaw.map((d) => deserializeAreaFromCloud(d.data)),
    objectives: objectivesRaw.map((d) => deserializeObjectiveFromCloud(d.data)),
    projects: projectsRaw.map((d) => deserializeProjectFromCloud(d.data)),
    milestones: milestonesRaw.map((d) => deserializeMilestoneFromCloud(d.data)),
    records: recordsRaw.map((d) => deserializeRecordFromCloud(d.data)),
    versions: versionsRaw.map((d) => deserializeVersionFromCloud(d.data)),
    habits: habitsRaw.map((d) => deserializeHabitFromCloud(d.data)),
    habitLogs: habitLogsRaw.map((d) => deserializeHabitLogFromCloud(d.data)),
    rules: rulesRaw.map((d) => deserializeRuleFromCloud(d.data)),
    reviews: reviewsRaw.map((d) => deserializeReviewFromCloud(d.data)),
    financeSnapshots: financeRaw.map((d) => deserializeFinanceSnapshotFromCloud(d.data)),
    radarItems: radarRaw.map((d) => deserializeRadarItemFromCloud(d.data)),
    externalRefs: extRefsRaw.map((d) => deserializeExternalRefFromCloud(d.data)),
    dashboardConfig: Array.isArray(configData?.dashboardConfig)
      ? normalizeDashboardConfig(configData.dashboardConfig)
      : undefined,
    alertPreferences:
      configData?.alertPreferences && typeof configData.alertPreferences === 'object'
        ? (configData.alertPreferences as AlertPreferences)
        : undefined,
    financeHookConfig:
      configData?.financeHookConfig && typeof configData.financeHookConfig === 'object'
        ? (configData.financeHookConfig as FinanceHookConfig)
        : undefined,
  };

  const level = configData?.aiAutonomyLevel;
  const aiAutonomyLevel: AiAutonomyLevel | null =
    level === 1 || level === 2 || level === 3 || level === 4 ? level : null;
  const encryptedGeminiKey = cleanEncryptedEnvelope(configData?.encryptedGeminiKey);

  return {
    exists: true,
    lastSyncedClientAt:
      typeof rootData.lastSyncedClientAt === 'string' ? rootData.lastSyncedClientAt : null,
    lastDeviceLabel:
      typeof rootData.lastDeviceLabel === 'string' ? rootData.lastDeviceLabel : null,
    configClientUpdatedAt:
      typeof configData?.clientUpdatedAt === 'string' ? configData.clientUpdatedAt : null,
    aiAutonomyLevel,
    encryptedGeminiKey,
    payload,
    remoteIndex: idx,
  };
}

interface PendingOp {
  mode: 'create' | 'update' | 'delete';
  path: string;
  subName: string;
  docId: string;
  entityType: SyncQueueItem['entityType'];
  rawId: string;
  label: string;
  data?: Record<string, unknown>;
}

function omitImmutableKeys(
  data: Record<string, unknown>,
  immutableKeys: string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!immutableKeys.includes(k)) {
      out[k] = v;
    }
  }
  return out;
}

export async function pushCloudWorkspace(params: {
  uid: string;
  displayName: string;
  email: string;
  role: 'admin' | 'finance_only';
  modules: string[];
  deviceId: string;
  deviceLabel: string;
  aiAutonomyLevel: AiAutonomyLevel;
  encryptedGeminiKey?: EncryptedEnvelope | null;
  payload: AnotaiBackupPayload;
  remoteIndex: RemoteUpdatedIndex;
  rootExists: boolean;
  blockedRecordIds?: ReadonlySet<string>;
  blockedEntityIds?: ReadonlySet<string>;
  pendingDeletes?: PendingCloudDelete[];
}): Promise<PushCloudSummary> {
  const {
    uid,
    displayName,
    email,
    role,
    modules,
    deviceId,
    deviceLabel,
    aiAutonomyLevel,
    encryptedGeminiKey,
    payload,
    remoteIndex,
    rootExists,
    blockedRecordIds,
    blockedEntityIds,
    pendingDeletes = [],
  } = params;

  const syncedAt = new Date().toISOString();
  if (isSandboxSessionActive() || uid === SANDBOX_TEST_UID) {
    return {
      uploadedDocs: 0,
      updatedDocs: 0,
      deletedDocs: 0,
      skippedUnchangedDocs: 0,
      skippedConflictedDocs: 0,
      skippedUnencryptedSensitive: 0,
      strippedAttachmentBlobs: 0,
      failedItems: [],
      syncedAt,
    };
  }
  const safeDeviceId = toFirestoreSafeId(deviceId, 'dev');
  const safeDisplayName = (displayName || 'Usuário Anotaí').slice(0, 120);
  const safeDeviceLabel = (deviceLabel || 'Este dispositivo').slice(0, 120);
  const safeEmail = (email || '').trim().slice(0, 254);

  // 1. Sequentially ensure Master Gate parent doc /users/{uid} exists FIRST
  const rootRef = doc(db, 'users', uid);
  try {
    if (!rootExists) {
      await setDoc(rootRef, {
        ownerUid: uid,
        email: safeEmail,
        displayName: safeDisplayName,
        role,
        modules,
        lastDeviceId: safeDeviceId,
        lastDeviceLabel: safeDeviceLabel,
        schemaVersion: 7,
        lastSyncedClientAt: syncedAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(rootRef, {
        displayName: safeDisplayName,
        lastDeviceId: safeDeviceId,
        lastDeviceLabel: safeDeviceLabel,
        schemaVersion: 7,
        lastSyncedClientAt: syncedAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      rootExists ? OperationType.UPDATE : OperationType.CREATE,
      `users/${uid}`
    );
  }

  // 2. Ensure isolated PII doc /users/{uid}/private/info
  if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    const piiPath = `users/${uid}/private/info`;
    const piiRef = doc(db, 'users', uid, 'private', 'info');
    try {
      const piiSnap = await getDoc(piiRef);
      if (!piiSnap.exists()) {
        await setDoc(piiRef, {
          ownerUid: uid,
          email: email.slice(0, 254),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (piiSnap.data().email !== email.slice(0, 254)) {
        await updateDoc(piiRef, {
          email: email.slice(0, 254),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, piiPath);
    }
  }

  // 3. Upsert workspace config & wrapped vault key metadata /users/{uid}/config/main
  const configPath = `users/${uid}/config/main`;
  const configRef = doc(db, 'users', uid, 'config', 'main');
  const configBody = serializeWorkspaceConfigForCloud({
    ownerUid: uid,
    aiAutonomyLevel,
    vaultMetadata: payload.vaultMetadata ?? null,
    encryptedGeminiKey: encryptedGeminiKey ?? null,
    dashboardConfig: payload.dashboardConfig ?? [],
    alertPreferences: payload.alertPreferences as AlertPreferences,
    financeHookConfig: payload.financeHookConfig as FinanceHookConfig,
    clientUpdatedAt: syncedAt,
  });
  const canonicalConfigValue = (val: unknown): string => {
    if (val === null || val === undefined) return 'null';
    if (typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) {
      return `[${val.map((v) => canonicalConfigValue(v)).join(',')}]`;
    }
    const obj = val as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${canonicalConfigValue(obj[k])}`)
      .join(',')}}`;
  };
  const isWorkspaceConfigUnchanged = (existing: Record<string, unknown>): boolean => {
    const keys: Array<keyof typeof configBody> = [
      'aiAutonomyLevel',
      'hasVault',
      'vaultMetadata',
      'encryptedGeminiKey',
      'dashboardConfig',
      'alertPreferences',
      'financeHookConfig',
    ];
    return keys.every(
      (k) => canonicalConfigValue(existing[k]) === canonicalConfigValue(configBody[k])
    );
  };

  try {
    const cfgSnap = await getDoc(configRef);
    if (!cfgSnap.exists()) {
      await setDoc(configRef, {
        ...configBody,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (!isWorkspaceConfigUnchanged(cfgSnap.data() as Record<string, unknown>)) {
      await updateDoc(configRef, {
        ...omitImmutableKeys(configBody, ['ownerUid']),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, configPath);
  }

  // 4. Collect diffed entity mutations and pending deletions
  const ops: PendingOp[] = [];
  let uploadedDocs = 0;
  let updatedDocs = 0;
  let deletedDocs = 0;
  let skippedUnchangedDocs = 0;
  let skippedConflictedDocs = 0;
  let skippedUnencryptedSensitive = 0;
  let strippedAttachmentBlobs = 0;

  const pendingDeleteKeys = new Set<string>();
  const deleteTsMs = Date.now();
  for (const del of pendingDeletes) {
    const mapping = SYNC_ENTITY_TO_SUBCOLLECTION[del.entityType];
    if (!mapping) continue;
    const safeDocId = toFirestoreSafeId(del.entityId, mapping.prefix);
    const isBlocked =
      (mapping.subName === 'records' &&
        (blockedRecordIds?.has(safeDocId) || blockedRecordIds?.has(del.entityId))) ||
      blockedEntityIds?.has(safeDocId) ||
      blockedEntityIds?.has(del.entityId);
    if (isBlocked) continue;
    const key = `${mapping.subName}:${safeDocId}`;
    if (pendingDeleteKeys.has(key)) continue;
    pendingDeleteKeys.add(key);
    const remoteMeta = remoteIndex[mapping.remoteIndexKey].get(safeDocId);
    if (remoteMeta) {
      if (SOFT_DELETE_SUBCOLLECTIONS.has(mapping.subName)) {
        if (!remoteMeta.deletedAt) {
          ops.push({
            mode: 'update',
            path: `users/${uid}/${mapping.subName}/${safeDocId}`,
            subName: mapping.subName,
            docId: safeDocId,
            entityType: del.entityType,
            rawId: del.entityId,
            label: `${del.entityType} (${del.entityId})`,
            data: {
              deletedAt: deleteTsMs,
              clientUpdatedAt: syncedAt,
              updatedAt: serverTimestamp(),
            },
          });
          deletedDocs += 1;
        }
      } else {
        ops.push({
          mode: 'delete',
          path: `users/${uid}/${mapping.subName}/${safeDocId}`,
          subName: mapping.subName,
          docId: safeDocId,
          entityType: del.entityType,
          rawId: del.entityId,
          label: `${del.entityType} (${del.entityId})`,
        });
        deletedDocs += 1;
      }
    }
  }

  const queueUpsert = (
    subName: string,
    docId: string,
    docData: Record<string, unknown>,
    stampMap: Map<string, RemoteDocMeta>,
    immutableKeys: string[],
    rawId?: string
  ) => {
    if (pendingDeleteKeys.has(`${subName}:${docId}`)) {
      return;
    }
    const isBlocked =
      (subName === 'records' &&
        (blockedRecordIds?.has(docId) || (rawId ? blockedRecordIds?.has(rawId) : false))) ||
      blockedEntityIds?.has(docId) ||
      (rawId ? blockedEntityIds?.has(rawId) : false);

    if (isBlocked) {
      skippedConflictedDocs += 1;
      return;
    }

    const entityType = SUBCOLLECTION_TO_ENTITY_TYPE[subName] ?? 'record';
    const resolvedRawId = rawId ?? docId;
    const rawLabel =
      typeof docData.title === 'string' && docData.title.trim()
        ? docData.title.trim()
        : typeof docData.name === 'string' && docData.name.trim()
          ? docData.name.trim()
          : resolvedRawId;

    const localStamp = String(docData.clientUpdatedAt ?? docData.clientCreatedAt ?? '');
    const localDeletedAt =
      typeof docData.deletedAt === 'number' && Number.isFinite(docData.deletedAt)
        ? docData.deletedAt
        : null;
    const localEffMs = Math.max(parseTimestampMs(localStamp), localDeletedAt ?? 0);
    const remoteMeta = stampMap.get(docId);

    if (remoteMeta === undefined) {
      ops.push({
        mode: 'create',
        path: `users/${uid}/${subName}/${docId}`,
        subName,
        docId,
        entityType,
        rawId: resolvedRawId,
        label: rawLabel,
        data: {
          ...docData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      uploadedDocs += 1;
    } else if (
      localEffMs > remoteMeta.effMs ||
      (Boolean(localDeletedAt) && !remoteMeta.deletedAt && localEffMs >= remoteMeta.effMs)
    ) {
      ops.push({
        mode: 'update',
        path: `users/${uid}/${subName}/${docId}`,
        subName,
        docId,
        entityType,
        rawId: resolvedRawId,
        label: rawLabel,
        data: {
          ...omitImmutableKeys(docData, immutableKeys),
          updatedAt: serverTimestamp(),
        },
      });
      if (localDeletedAt && !remoteMeta.deletedAt) {
        deletedDocs += 1;
      } else {
        updatedDocs += 1;
      }
    } else {
      skippedUnchangedDocs += 1;
    }
  };

  for (const area of payload.areas ?? []) {
    const { docId, docData } = serializeAreaForCloud(uid, area);
    queueUpsert('areas', docId, docData, remoteIndex.areas, ['ownerUid', 'id', 'clientCreatedAt'], area.id);
  }

  for (const obj of payload.objectives ?? []) {
    const { docId, docData } = serializeObjectiveForCloud(uid, obj);
    queueUpsert('objectives', docId, docData, remoteIndex.objectives, [
      'ownerUid',
      'id',
      'clientCreatedAt',
    ], obj.id);
  }

  for (const proj of payload.projects ?? []) {
    const { docId, docData } = serializeProjectForCloud(uid, proj);
    queueUpsert('projects', docId, docData, remoteIndex.projects, [
      'ownerUid',
      'id',
      'clientCreatedAt',
    ], proj.id);
  }

  for (const ms of payload.milestones ?? []) {
    const { docId, docData } = serializeMilestoneForCloud(uid, ms);
    queueUpsert('milestones', docId, docData, remoteIndex.milestones, [
      'ownerUid',
      'id',
      'projectId',
      'clientCreatedAt',
    ], ms.id);
  }

  for (const rec of payload.records ?? []) {
    if (!canUploadRecordToCloud(rec)) {
      skippedUnencryptedSensitive += 1;
      continue;
    }
    const { docId, docData, strippedCount } = serializeRecordForCloud(uid, rec);
    strippedAttachmentBlobs += strippedCount;
    queueUpsert('records', docId, docData, remoteIndex.records, [
      'ownerUid',
      'id',
      'clientCreatedAt',
    ], rec.id);
  }

  for (const h of payload.habits ?? []) {
    const { docId, docData } = serializeHabitForCloud(uid, h);
    queueUpsert('habits', docId, docData, remoteIndex.habits, [
      'ownerUid',
      'id',
      'clientCreatedAt',
    ], h.id);
  }

  for (const log of payload.habitLogs ?? []) {
    const { docId, docData } = serializeHabitLogForCloud(uid, log);
    queueUpsert('habitLogs', docId, docData, remoteIndex.habitLogs, [
      'ownerUid',
      'id',
      'habitId',
      'date',
      'clientCreatedAt',
    ], log.id);
  }

  for (const rule of payload.rules ?? []) {
    const { docId, docData } = serializeRuleForCloud(uid, rule);
    queueUpsert('rules', docId, docData, remoteIndex.rules, ['ownerUid', 'id', 'clientCreatedAt'], rule.id);
  }

  for (const rev of payload.reviews ?? []) {
    const { docId, docData } = serializeReviewForCloud(uid, rev);
    queueUpsert('reviews', docId, docData, remoteIndex.reviews, [
      'ownerUid',
      'id',
      'periodType',
      'periodKey',
      'clientCreatedAt',
    ], rev.id);
  }

  for (const snap of payload.financeSnapshots ?? []) {
    const { docId, docData } = serializeFinanceSnapshotForCloud(uid, snap);
    queueUpsert('financeSnapshots', docId, docData, remoteIndex.financeSnapshots, [
      'ownerUid',
      'id',
      'monthKey',
      'clientCreatedAt',
    ], snap.id);
  }

  for (const item of payload.radarItems ?? []) {
    const { docId, docData } = serializeRadarItemForCloud(uid, item);
    queueUpsert('radarItems', docId, docData, remoteIndex.radarItems, [
      'ownerUid',
      'id',
      'clientCreatedAt',
    ], item.id);
  }

  for (const ref of payload.externalRefs ?? []) {
    const { docId, docData } = serializeExternalRefForCloud(uid, ref);
    queueUpsert('externalRefs', docId, docData, remoteIndex.externalRefs, [
      'ownerUid',
      'id',
      'provider',
      'externalId',
      'clientCreatedAt',
    ], ref.id);
  }

  // Immutable versions: create-only, never update
  for (const ver of (payload.versions ?? []).slice(-180)) {
    if (!canUploadVersionToCloud(ver)) continue;
    const { docId, docData } = serializeVersionForCloud(uid, ver);
    if (remoteIndex.versions.has(docId)) {
      skippedUnchangedDocs += 1;
      continue;
    }
    ops.push({
      mode: 'create',
      path: `users/${uid}/versions/${docId}`,
      subName: 'versions',
      docId,
      entityType: 'record',
      rawId: ver.recordId,
      label: `Versão (${ver.id})`,
      data: {
        ...docData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
    uploadedDocs += 1;
  }

  // Commit in chunks within Firestore's 500-op writeBatch ceiling.
  // If a batch fails for non-network reasons, isolate the failing document(s)
  // so the remainder of the sync queue keeps flowing uninterrupted.
  const failedItems: PushFailedItem[] = [];
  const decrementCountForFailedOp = (op: PendingOp) => {
    if (op.mode === 'delete') {
      deletedDocs = Math.max(0, deletedDocs - 1);
    } else if (op.mode === 'create') {
      uploadedDocs = Math.max(0, uploadedDocs - 1);
    } else if (typeof op.data?.deletedAt === 'number') {
      deletedDocs = Math.max(0, deletedDocs - 1);
    } else {
      updatedDocs = Math.max(0, updatedDocs - 1);
    }
  };

  for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, 'users', uid, op.subName, op.docId);
      if (op.mode === 'delete') {
        batch.delete(ref);
      } else if (op.mode === 'create' && op.data) {
        batch.set(ref, op.data);
      } else if (op.data) {
        batch.update(ref, op.data);
      }
    }
    try {
      await batch.commit();
    } catch (batchErr) {
      const batchCode =
        typeof batchErr === 'object' && batchErr !== null && 'code' in batchErr
          ? String((batchErr as { code?: unknown }).code ?? '')
          : '';
      if (batchCode === 'unavailable' || batchCode === 'deadline-exceeded') {
        handleFirestoreError(
          batchErr,
          OperationType.WRITE,
          chunk[0]?.path ?? `users/${uid}`
        );
      }
      for (const op of chunk) {
        const ref = doc(db, 'users', uid, op.subName, op.docId);
        try {
          if (op.mode === 'delete') {
            await deleteDoc(ref);
          } else if (op.mode === 'create' && op.data) {
            await setDoc(ref, op.data);
          } else if (op.data) {
            await updateDoc(ref, op.data);
          }
        } catch (opErr) {
          const opCode =
            typeof opErr === 'object' && opErr !== null && 'code' in opErr
              ? String((opErr as { code?: unknown }).code ?? '')
              : '';
          if (opCode === 'unavailable' || opCode === 'deadline-exceeded') {
            handleFirestoreError(opErr, OperationType.WRITE, op.path);
          }
          decrementCountForFailedOp(op);
          const msg = opErr instanceof Error ? opErr.message : String(opErr);
          failedItems.push({
            entityType: op.entityType,
            entityId: op.rawId,
            docId: op.docId,
            subName: op.subName,
            label: op.label,
            message: msg.includes('permission')
              ? 'Permissão ou schema recusado pelo Firestore.'
              : msg,
          });
        }
      }
    }
  }

  return {
    uploadedDocs,
    updatedDocs,
    deletedDocs,
    skippedUnchangedDocs,
    skippedConflictedDocs,
    skippedUnencryptedSensitive,
    strippedAttachmentBlobs,
    failedItems,
    syncedAt,
  };
}

export async function pullConfigMainVaultAndGemini(uid: string): Promise<{
  exists: boolean;
  vaultMetadata: VaultMetadata | null;
  encryptedGeminiKey: EncryptedEnvelope | null;
}> {
  if (isSandboxSessionActive() || uid === SANDBOX_TEST_UID) {
    return { exists: false, vaultMetadata: null, encryptedGeminiKey: null };
  }
  const configPath = `users/${uid}/config/main`;
  try {
    const cfgSnap = await getDoc(doc(db, 'users', uid, 'config', 'main'));
    if (!cfgSnap.exists()) {
      return { exists: false, vaultMetadata: null, encryptedGeminiKey: null };
    }
    const data = cfgSnap.data();
    return {
      exists: true,
      vaultMetadata: cleanVaultMetadata(data?.vaultMetadata as VaultMetadata | null),
      encryptedGeminiKey: cleanEncryptedEnvelope(data?.encryptedGeminiKey),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, configPath);
  }
}

export async function pushConfigMainVaultAndGemini(params: {
  uid: string;
  aiAutonomyLevel: AiAutonomyLevel;
  vaultMetadata: VaultMetadata | null;
  encryptedGeminiKey: EncryptedEnvelope | null;
  dashboardConfig: DashboardBlockConfig[];
  alertPreferences: AlertPreferences;
  financeHookConfig: FinanceHookConfig;
}): Promise<void> {
  const { uid } = params;
  if (isSandboxSessionActive() || uid === SANDBOX_TEST_UID) return;
  const configPath = `users/${uid}/config/main`;
  const configRef = doc(db, 'users', uid, 'config', 'main');
  const syncedAt = new Date().toISOString();
  const configBody = serializeWorkspaceConfigForCloud({
    ownerUid: uid,
    aiAutonomyLevel: params.aiAutonomyLevel,
    vaultMetadata: params.vaultMetadata,
    encryptedGeminiKey: params.encryptedGeminiKey,
    dashboardConfig: params.dashboardConfig,
    alertPreferences: params.alertPreferences,
    financeHookConfig: params.financeHookConfig,
    clientUpdatedAt: syncedAt,
  });
  try {
    const cfgSnap = await getDoc(configRef);
    if (!cfgSnap.exists()) {
      await setDoc(configRef, {
        ...configBody,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(configRef, {
        hasVault: configBody.hasVault,
        vaultMetadata: configBody.vaultMetadata,
        encryptedGeminiKey: configBody.encryptedGeminiKey,
        clientUpdatedAt: syncedAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, configPath);
  }
}

export async function pushConfigMainDashboard(params: {
  uid: string;
  displayName: string;
  email: string;
  role: 'admin' | 'finance_only';
  modules: string[];
  deviceId: string;
  deviceLabel: string;
  aiAutonomyLevel: AiAutonomyLevel;
  vaultMetadata: VaultMetadata | null;
  encryptedGeminiKey: EncryptedEnvelope | null;
  dashboardConfig: DashboardBlockConfig[];
  alertPreferences: AlertPreferences;
  financeHookConfig: FinanceHookConfig;
  clientUpdatedAt?: string;
}): Promise<string> {
  const { uid } = params;
  const syncedAt = params.clientUpdatedAt || new Date().toISOString();
  if (isSandboxSessionActive() || uid === SANDBOX_TEST_UID) {
    return syncedAt;
  }

  const rootRef = doc(db, 'users', uid);
  try {
    const rootSnap = await getDoc(rootRef);
    if (!rootSnap.exists()) {
      await setDoc(rootRef, {
        ownerUid: uid,
        email: (params.email || '').trim().slice(0, 254),
        displayName: (params.displayName || 'Usuário Anotaí').slice(0, 120),
        role: params.role,
        modules: params.modules,
        lastDeviceId: toFirestoreSafeId(params.deviceId, 'dev'),
        lastDeviceLabel: (params.deviceLabel || 'Este dispositivo').slice(0, 120),
        schemaVersion: 7,
        lastSyncedClientAt: syncedAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  const configPath = `users/${uid}/config/main`;
  const configRef = doc(db, 'users', uid, 'config', 'main');
  const configBody = serializeWorkspaceConfigForCloud({
    ownerUid: uid,
    aiAutonomyLevel: params.aiAutonomyLevel,
    vaultMetadata: params.vaultMetadata,
    encryptedGeminiKey: params.encryptedGeminiKey,
    dashboardConfig: params.dashboardConfig,
    alertPreferences: params.alertPreferences,
    financeHookConfig: params.financeHookConfig,
    clientUpdatedAt: syncedAt,
  });

  try {
    const cfgSnap = await getDoc(configRef);
    if (!cfgSnap.exists()) {
      await setDoc(configRef, {
        ...configBody,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(configRef, {
        dashboardConfig: configBody.dashboardConfig,
        clientUpdatedAt: syncedAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, configPath);
  }
  return syncedAt;
}
