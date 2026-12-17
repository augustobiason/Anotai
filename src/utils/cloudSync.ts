import type {
  AiAutonomyLevel,
  AlertPreferences,
  AutoRule,
  DashboardBlockColSpan,
  DashboardBlockConfig,
  DashboardBlockId,
  DashboardBlockMaxItems,
  EncryptedEnvelope,
  ExternalRef,
  FinanceHookConfig,
  Habit,
  HabitLog,
  KnowledgeRecord,
  LifeArea,
  MonthlyFinanceSnapshot,
  Objective,
  OpportunityMeta,
  PeriodicReview,
  Project,
  ProjectMilestone,
  RadarItem,
  RecordAttachment,
  RecordVersion,
  VaultMetadata,
} from '../types/anotai';
import {
  AREA_ICON_KEYS,
  DEFAULT_ALERT_PREFERENCES,
  DEFAULT_DASHBOARD_CONFIG,
  DEFAULT_FINANCE_HOOK_CONFIG,
} from '../types/anotai';
import {
  migrateLegacyOpportunityRecord,
  normalizeHabitDaysOfWeek,
  normalizeRecordType,
} from './domain';

const ALLOWED_AREA_ICONS = new Set<string>(AREA_ICON_KEYS);

function safeAreaIcon(raw: unknown): LifeArea['icon'] {
  if (typeof raw === 'string' && ALLOWED_AREA_ICONS.has(raw)) {
    return raw as LifeArea['icon'];
  }
  return 'folder';
}

const ID_CLEAN_RE = /[^a-zA-Z0-9_\-]/g;

/** Normalizes any client ID to match Firestore rule pattern ^[a-zA-Z0-9_\-]+$ (1..128 chars). */
export function toFirestoreSafeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(ID_CLEAN_RE, '_')
    .slice(0, 128);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_id`;
}

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

function clampNonEmptyStr(value: unknown, maxLen: number, fallback: string): string {
  if (typeof value !== 'string') return fallback.slice(0, maxLen);
  if (value.trim().length === 0) return fallback.slice(0, maxLen);
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

function clampEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T
): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function clampYmd(value: unknown, fallback = '1970-01-01'): string {
  if (typeof value === 'string') {
    const trimmed = value.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  }
  return fallback;
}

function clampOptStr(value: unknown, maxLen: number): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return null;
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(min, Math.min(max, n));
}

function clampOptNum(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(min, Math.min(max, value));
}

function clampStrList(list: unknown, maxItems: number, maxItemLen = 160): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is string => typeof item === 'string')
    .slice(0, maxItems)
    .map((s) => s.slice(0, maxItemLen));
}

export function isValidEnvelopeShape(env: unknown): env is EncryptedEnvelope {
  if (!env || typeof env !== 'object') return false;
  const e = env as Record<string, unknown>;
  return (
    e.v === 1 &&
    e.alg === 'AES-256-GCM' &&
    typeof e.iv === 'string' &&
    e.iv.length >= 8 &&
    e.iv.length <= 64 &&
    typeof e.ciphertext === 'string' &&
    e.ciphertext.length >= 16 &&
    e.ciphertext.length <= 300000
  );
}

export function cleanEncryptedEnvelope(env: unknown): EncryptedEnvelope | null {
  if (!isValidEnvelopeShape(env)) return null;
  return {
    v: 1,
    alg: 'AES-256-GCM',
    iv: env.iv,
    ciphertext: env.ciphertext,
  };
}

/**
 * Strips inline base64 dataUrl payloads from attachments before uploading to Firestore
 * (respecting Firestore's 1MB document limit and avoiding binary blobs in documents).
 */
export function stripInlineAttachmentBlobs(attachments: RecordAttachment[] | undefined): {
  metadataList: Array<{
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
  strippedCount: number;
} {
  if (!Array.isArray(attachments)) return { metadataList: [], strippedCount: 0 };
  let strippedCount = 0;
  const metadataList = attachments.slice(0, 20).map((att) => {
    if (att.dataUrl && att.dataUrl.length > 0) {
      strippedCount += 1;
    }
    return {
      id: toFirestoreSafeId(att.id, 'att'),
      name: clampNonEmptyStr(att.name, 200, 'anexo'),
      mimeType: clampNonEmptyStr(att.mimeType, 128, 'application/octet-stream'),
      sizeBytes: clampInt(att.sizeBytes, 0, 100_000_000, 0),
      createdAt: clampStr(att.createdAt, 40, new Date().toISOString()),
    };
  });
  return { metadataList, strippedCount };
}

/**
 * Hard privacy invariant: records with privacyLevel === 'sensivel' MUST already be sealed
 * with AES-256-GCM ciphertext and empty plaintext content before uploading to Firestore.
 */
export function canUploadRecordToCloud(record: KnowledgeRecord): boolean {
  if (record.privacyLevel !== 'sensivel') return true;
  return (
    record.isEncrypted === true &&
    isValidEnvelopeShape(record.encryptedPayload) &&
    (record.content ?? '').length === 0
  );
}

export function canUploadVersionToCloud(version: RecordVersion): boolean {
  if (version.snapshot.privacyLevel !== 'sensivel') return true;
  return (
    version.snapshot.isEncrypted === true &&
    isValidEnvelopeShape(version.snapshot.encryptedPayload)
  );
}

function cleanOpportunityMeta(meta: OpportunityMeta | undefined | null): Record<string, string> | null {
  if (!meta || typeof meta !== 'object') return null;
  const out: Record<string, string> = {};
  if (typeof meta.benefits === 'string' && meta.benefits) out.benefits = meta.benefits.slice(0, 2000);
  if (typeof meta.conditions === 'string' && meta.conditions) out.conditions = meta.conditions.slice(0, 2000);
  if (typeof meta.risks === 'string' && meta.risks) out.risks = meta.risks.slice(0, 2000);
  if (typeof meta.decision === 'string' && meta.decision) out.decision = meta.decision.slice(0, 2000);
  if (typeof meta.nextStep === 'string' && meta.nextStep) out.nextStep = meta.nextStep.slice(0, 500);
  if (typeof meta.deadline === 'string' && meta.deadline) out.deadline = meta.deadline.slice(0, 40);
  return Object.keys(out).length > 0 ? out : null;
}

export function cleanVaultMetadata(meta: VaultMetadata | null | undefined): VaultMetadata | null {
  if (!meta || typeof meta !== 'object') return null;
  if (meta.version !== 1 || meta.kdf !== 'PBKDF2-SHA256') return null;
  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: clampInt(meta.iterations, 100000, 2000000, 250000),
    passwordSalt: clampStr(meta.passwordSalt, 128),
    passwordWrappedDek: clampStr(meta.passwordWrappedDek, 512),
    passwordWrapIv: clampStr(meta.passwordWrapIv, 64),
    recoverySalt: clampStr(meta.recoverySalt, 128),
    recoveryWrappedDek: clampStr(meta.recoveryWrappedDek, 512),
    recoveryWrapIv: clampStr(meta.recoveryWrapIv, 64),
    createdAt: clampStr(meta.createdAt, 40),
    updatedAt: clampStr(meta.updatedAt, 40),
    recoveryKeyRotatedAt: clampStr(meta.recoveryKeyRotatedAt, 40),
  };
}

const VALID_DASHBOARD_BLOCK_IDS = new Set<DashboardBlockId>(
  DEFAULT_DASHBOARD_CONFIG.map((b) => b.id)
);

const DEFAULT_DASHBOARD_COL_SPAN = new Map<DashboardBlockId, DashboardBlockColSpan>(
  DEFAULT_DASHBOARD_CONFIG.map((b) => [b.id, b.colSpan])
);

function resolveColSpan(id: DashboardBlockId, rawColSpan: unknown): DashboardBlockColSpan {
  if (rawColSpan === 1 || rawColSpan === 2) return rawColSpan;
  return DEFAULT_DASHBOARD_COL_SPAN.get(id) ?? 2;
}

function resolveMaxItems(rawMaxItems: unknown): DashboardBlockMaxItems {
  if (rawMaxItems === 2 || rawMaxItems === 4 || rawMaxItems === 6) return rawMaxItems;
  return 4;
}

export function normalizeDashboardConfig(raw: unknown): DashboardBlockConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b }));
  }

  const hasExplicitHoje = raw.some(
    (item) => item && typeof item === 'object' && (item as { id?: unknown }).id === 'hoje'
  );
  const hasExplicitEntradaOrProjetos = raw.some(
    (item) =>
      item &&
      typeof item === 'object' &&
      ((item as { id?: unknown }).id === 'entrada' ||
        (item as { id?: unknown }).id === 'projetos_destaque')
  );

  const seen = new Set<DashboardBlockId>();
  const cleaned: DashboardBlockConfig[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawId = (item as { id?: unknown }).id;
    if (typeof rawId !== 'string') continue;

    if (rawId === 'oportunidades') continue;

    if (rawId === 'entrada_projetos') {
      if (hasExplicitEntradaOrProjetos) continue;
      const legacyVisible = Boolean((item as { visible?: unknown }).visible);
      if (!seen.has('entrada')) {
        seen.add('entrada');
        cleaned.push({ id: 'entrada', visible: legacyVisible, colSpan: 1 });
      }
      if (!seen.has('projetos_destaque')) {
        seen.add('projetos_destaque');
        cleaned.push({
          id: 'projetos_destaque',
          visible: legacyVisible,
          colSpan: 1,
          maxItems: resolveMaxItems((item as { maxItems?: unknown }).maxItems),
        });
      }
      continue;
    }

    let id: DashboardBlockId | null = null;
    if (rawId === 'calendario_semana') {
      if (hasExplicitHoje) continue;
      id = 'hoje';
    } else if (VALID_DASHBOARD_BLOCK_IDS.has(rawId as DashboardBlockId)) {
      id = rawId as DashboardBlockId;
    }

    if (!id || seen.has(id)) continue;
    seen.add(id);
    cleaned.push({
      id,
      visible: Boolean((item as { visible?: unknown }).visible),
      colSpan: resolveColSpan(id, (item as { colSpan?: unknown }).colSpan),
      ...(id === 'projetos_destaque'
        ? { maxItems: resolveMaxItems((item as { maxItems?: unknown }).maxItems) }
        : {}),
    });
  }

  if (cleaned.length === 0) {
    return DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b }));
  }

  for (const def of DEFAULT_DASHBOARD_CONFIG) {
    if (seen.has(def.id)) continue;
    cleaned.push({ ...def });
    seen.add(def.id);
  }

  return cleaned;
}

export function areDashboardConfigsEqual(
  a: DashboardBlockConfig[],
  b: DashboardBlockConfig[]
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].id !== b[i].id ||
      a[i].visible !== b[i].visible ||
      a[i].colSpan !== b[i].colSpan ||
      (a[i].maxItems ?? null) !== (b[i].maxItems ?? null)
    ) {
      return false;
    }
  }
  return true;
}

export function serializeWorkspaceConfigForCloud(input: {
  ownerUid: string;
  aiAutonomyLevel: AiAutonomyLevel;
  vaultMetadata: VaultMetadata | null;
  encryptedGeminiKey?: EncryptedEnvelope | null;
  dashboardConfig: DashboardBlockConfig[];
  alertPreferences: AlertPreferences;
  financeHookConfig: FinanceHookConfig;
  clientUpdatedAt: string;
}) {
  const cleanedVault = cleanVaultMetadata(input.vaultMetadata);
  const cleanedEncryptedGeminiKey = cleanEncryptedEnvelope(input.encryptedGeminiKey);
  const alerts = { ...DEFAULT_ALERT_PREFERENCES, ...input.alertPreferences };
  const fin = { ...DEFAULT_FINANCE_HOOK_CONFIG, ...input.financeHookConfig };
  const normalizedDashboard = normalizeDashboardConfig(input.dashboardConfig);
  return {
    ownerUid: input.ownerUid,
    aiAutonomyLevel: clampInt(input.aiAutonomyLevel, 1, 4, 2),
    hasVault: cleanedVault !== null,
    vaultMetadata: cleanedVault,
    encryptedGeminiKey: cleanedEncryptedGeminiKey,
    dashboardConfig: normalizedDashboard
      .slice(0, 20)
      .map((b) => ({
        id: clampStr(b.id, 40),
        visible: Boolean(b.visible),
        colSpan: b.colSpan === 1 ? 1 : 2,
        ...(b.id === 'projetos_destaque' ? { maxItems: resolveMaxItems(b.maxItems) } : {}),
      })),
    alertPreferences: {
      enabled: Boolean(alerts.enabled),
      inboxThreshold: clampInt(alerts.inboxThreshold, 1, 100, 5),
      upcomingDays: clampInt(alerts.upcomingDays, 1, 60, 4),
      stalledProjectDays: clampInt(alerts.stalledProjectDays, 1, 180, 14),
      opportunityReviewDays: clampInt(alerts.opportunityReviewDays, 1, 180, 10),
      maxVisible: clampInt(alerts.maxVisible, 1, 10, 3),
      showInboxAlert: Boolean(alerts.showInboxAlert),
      showUpcomingAlert: Boolean(alerts.showUpcomingAlert),
      showStalledAlert: Boolean(alerts.showStalledAlert),
      showOpportunityAlert: Boolean(alerts.showOpportunityAlert),
    },
    financeHookConfig: {
      externalAppName: clampStr(fin.externalAppName, 80),
      externalAppUrl: clampStr(fin.externalAppUrl, 500),
      showMonetaryValues: Boolean(fin.showMonetaryValues),
      defaultPrivacy: fin.defaultPrivacy === 'pessoal' ? 'pessoal' : 'restrito',
      syncCadenceNote: clampStr(fin.syncCadenceNote, 240),
    },
    clientUpdatedAt: clampStr(input.clientUpdatedAt, 40),
  };
}

export function serializeRecordForCloud(ownerUid: string, rec: KnowledgeRecord) {
  const safeId = toFirestoreSafeId(rec.id, 'rec');
  const { metadataList, strippedCount } = stripInlineAttachmentBlobs(rec.attachments);
  const isSens = rec.privacyLevel === 'sensivel';
  const env = isValidEnvelopeShape(rec.encryptedPayload)
    ? {
        v: 1 as const,
        alg: 'AES-256-GCM' as const,
        iv: rec.encryptedPayload.iv,
        ciphertext: rec.encryptedPayload.ciphertext,
      }
    : null;

  const status = clampEnum(
    rec.status,
    ['ativo', 'concluido', 'aguardando', 'arquivado'] as const,
    'ativo'
  );
  const epistemicType = clampEnum(
    rec.epistemicType,
    ['nao_definido', 'fato', 'interpretacao', 'opiniao', 'hipotese', 'proposta'] as const,
    'nao_definido'
  );
  const privacyLevel = clampEnum(
    rec.privacyLevel,
    ['pessoal', 'restrito', 'sensivel'] as const,
    'pessoal'
  );

  const docData = {
    ownerUid,
    id: safeId,
    recordType: normalizeRecordType(rec.recordType),
    title: clampStr(rec.title, 500),
    content: isSens ? '' : clampStr(rec.content, 60000),
    areaIds: clampStrList(rec.areaIds, 20, 128),
    projectId: clampOptStr(rec.projectId, 128),
    objectiveId: clampOptStr(rec.objectiveId, 128),
    frontName: clampOptStr(rec.frontName, 120),
    status,
    epistemicType,
    privacyLevel,
    isEncrypted: Boolean(rec.isEncrypted && env),
    encryptedPayload: env,
    tags: (Array.isArray(rec.tags) ? rec.tags : [])
      .filter((t): t is NonNullable<KnowledgeRecord['tags'][number]> => Boolean(t && typeof t === 'object'))
      .slice(0, 40)
      .map((t) => ({
        label: clampStr(t.label, 60),
        dimension: clampStr(t.dimension, 24, 'assunto'),
      })),
    sourceUrl: isSens ? '' : clampStr(rec.sourceUrl, 2048),
    sourceLabel: isSens ? '' : clampStr(rec.sourceLabel, 200),
    attachments: isSens ? [] : metadataList,
    linkedRecordIds: clampStrList(rec.linkedRecordIds, 60, 128),
    opportunityMeta: isSens ? null : cleanOpportunityMeta(rec.opportunityMeta),
    isFlexible: Boolean(rec.isFlexible),
    scheduledDate: clampOptStr(rec.scheduledDate, 20),
    scheduledTime: clampOptStr(rec.scheduledTime, 10),
    startDate: clampOptStr(rec.startDate, 20),
    endDate: clampOptStr(rec.endDate, 20),
    dueDate: clampOptStr(rec.dueDate, 20),
    isFavorite: Boolean(rec.isFavorite),
    order: clampOptNum(rec.order, 0, 1_000_000),
    deviceId: clampStr(rec.deviceId, 128),
    version: clampInt(rec.version, 1, 100000, 1),
    archivedAt: clampOptStr(rec.archivedAt, 40),
    deletedAt: clampOptNum(rec.deletedAt, 0, 9_999_999_999_999),
    clientCreatedAt: clampStr(rec.createdAt, 40),
    clientUpdatedAt: clampStr(rec.updatedAt, 40),
  };

  return { docId: safeId, docData, strippedCount };
}

export function deserializeRecordFromCloud(raw: Record<string, unknown>): KnowledgeRecord {
  const isEncrypted = Boolean(raw.isEncrypted && isValidEnvelopeShape(raw.encryptedPayload));
  const rawType = typeof raw.recordType === 'string' ? raw.recordType : 'nota';
  const base: KnowledgeRecord = {
    id: String(raw.id ?? ''),
    recordType: rawType === 'oportunidade' ? 'oportunidade' : normalizeRecordType(rawType),
    title: String(raw.title ?? ''),
    content: String(raw.content ?? ''),
    areaIds: Array.isArray(raw.areaIds) ? raw.areaIds.map(String) : [],
    projectId: typeof raw.projectId === 'string' ? raw.projectId : null,
    objectiveId: typeof raw.objectiveId === 'string' ? raw.objectiveId : null,
    frontName: typeof raw.frontName === 'string' ? raw.frontName : null,
    status: (raw.status as KnowledgeRecord['status']) ?? 'ativo',
    epistemicType: (raw.epistemicType as KnowledgeRecord['epistemicType']) ?? 'nao_definido',
    privacyLevel: (raw.privacyLevel as KnowledgeRecord['privacyLevel']) ?? 'pessoal',
    isEncrypted,
    encryptedPayload: isEncrypted ? (raw.encryptedPayload as EncryptedEnvelope) : null,
    tags: Array.isArray(raw.tags) ? (raw.tags as KnowledgeRecord['tags']) : [],
    sourceUrl: String(raw.sourceUrl ?? ''),
    sourceLabel: String(raw.sourceLabel ?? ''),
    attachments: Array.isArray(raw.attachments) ? (raw.attachments as RecordAttachment[]) : [],
    linkedRecordIds: Array.isArray(raw.linkedRecordIds) ? raw.linkedRecordIds.map(String) : [],
    opportunityMeta:
      raw.opportunityMeta && typeof raw.opportunityMeta === 'object'
        ? (raw.opportunityMeta as OpportunityMeta)
        : undefined,
    isFlexible: Boolean(raw.isFlexible),
    scheduledDate: typeof raw.scheduledDate === 'string' ? raw.scheduledDate : null,
    scheduledTime: typeof raw.scheduledTime === 'string' ? raw.scheduledTime : null,
    startDate: typeof raw.startDate === 'string' ? raw.startDate : null,
    endDate: typeof raw.endDate === 'string' ? raw.endDate : null,
    dueDate: typeof raw.dueDate === 'string' ? raw.dueDate : null,
    isFavorite: Boolean(raw.isFavorite),
    order: typeof raw.order === 'number' ? raw.order : null,
    deviceId: typeof raw.deviceId === 'string' && raw.deviceId ? raw.deviceId : undefined,
    version: typeof raw.version === 'number' ? raw.version : 1,
    archivedAt: typeof raw.archivedAt === 'string' ? raw.archivedAt : null,
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
  return migrateLegacyOpportunityRecord(base).record;
}

export function serializeAreaForCloud(ownerUid: string, area: LifeArea) {
  const safeId = toFirestoreSafeId(area.id, 'area');
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      name: clampNonEmptyStr(area.name, 120, 'Área'),
      description: clampStr(area.description, 1000),
      icon: safeAreaIcon(area.icon),
      order: clampInt(area.order, 0, 1000, 0),
      isFavorite: Boolean(area.isFavorite),
      archived: Boolean(area.archived),
      deletedAt: clampOptNum(area.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(area.createdAt, 40),
      clientUpdatedAt: clampStr(area.updatedAt, 40),
    },
  };
}

export function deserializeAreaFromCloud(raw: Record<string, unknown>): LifeArea {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    description: String(raw.description ?? ''),
    icon: safeAreaIcon(raw.icon),
    order: typeof raw.order === 'number' ? raw.order : 0,
    isFavorite: Boolean(raw.isFavorite),
    archived: Boolean(raw.archived),
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeObjectiveForCloud(ownerUid: string, obj: Objective) {
  const safeId = toFirestoreSafeId(obj.id, 'obj');
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      title: clampNonEmptyStr(obj.title, 240, 'Objetivo'),
      purpose: clampStr(obj.purpose, 2000),
      areaIds: clampStrList(obj.areaIds, 20, 128),
      horizon: clampEnum(obj.horizon, ['curto', 'medio', 'longo', 'continuo'] as const, 'medio'),
      status: clampEnum(
        obj.status,
        ['em_desenvolvimento', 'aguardando', 'pausado', 'concluido', 'arquivado'] as const,
        'em_desenvolvimento'
      ),
      targetDate: clampOptStr(obj.targetDate, 20),
      progressMode: obj.progressMode === 'auto' ? ('auto' as const) : ('manual' as const),
      manualProgress: clampOptNum(obj.manualProgress, 0, 100) ?? 0,
      indicatorLabel: clampStr(obj.indicatorLabel, 200),
      clientCreatedAt: clampStr(obj.createdAt, 40),
      clientUpdatedAt: clampStr(obj.updatedAt, 40),
    },
  };
}

export function deserializeObjectiveFromCloud(raw: Record<string, unknown>): Objective {
  return {
    id: String(raw.id ?? ''),
    title: String(raw.title ?? ''),
    purpose: String(raw.purpose ?? ''),
    areaIds: Array.isArray(raw.areaIds) ? raw.areaIds.map(String) : [],
    horizon: (raw.horizon as Objective['horizon']) ?? 'medio',
    status: (raw.status as Objective['status']) ?? 'em_desenvolvimento',
    targetDate: typeof raw.targetDate === 'string' ? raw.targetDate : null,
    progressMode: raw.progressMode === 'auto' ? 'auto' : 'manual',
    manualProgress: typeof raw.manualProgress === 'number' ? raw.manualProgress : 0,
    indicatorLabel: String(raw.indicatorLabel ?? ''),
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeProjectForCloud(ownerUid: string, proj: Project) {
  const safeId = toFirestoreSafeId(proj.id, 'proj');
  const horizon: Project['horizon'] =
    proj.horizon === 'curto' ||
    proj.horizon === 'medio' ||
    proj.horizon === 'longo' ||
    proj.horizon === 'continuo'
      ? proj.horizon
      : proj.mode === 'continuo'
        ? 'continuo'
        : 'medio';
  const mode = clampEnum(
    proj.mode,
    ['simples', 'complexo', 'continuo'] as const,
    horizon === 'continuo' ? 'continuo' : 'simples'
  );
  const rawStatus = (proj.status as string) === 'ativo' ? 'em_desenvolvimento' : proj.status;
  const status = clampEnum(
    rawStatus,
    ['em_desenvolvimento', 'aguardando', 'pausado', 'concluido', 'arquivado'] as const,
    'em_desenvolvimento'
  );
  const starred = Boolean(proj.isFavorite || proj.isFeatured);
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      slug: clampStr(proj.slug, 120),
      name: clampNonEmptyStr(proj.name, 200, 'Projeto'),
      purpose: clampStr(proj.purpose, 2000),
      areaIds: clampStrList(proj.areaIds, 20, 128),
      objectiveId: clampOptStr(proj.objectiveId, 128),
      horizon,
      targetDate: clampOptStr(proj.targetDate, 20),
      progressMode: proj.progressMode === 'manual' ? ('manual' as const) : ('auto' as const),
      manualProgress: clampOptNum(proj.manualProgress, 0, 100) ?? 0,
      indicatorLabel: clampStr(proj.indicatorLabel, 200),
      order: clampOptNum(proj.order, 0, 1_000_000),
      mode,
      status,
      nextAction: clampStr(proj.nextAction, 500),
      fronts: clampStrList(proj.fronts, 25, 120),
      isFeatured: starred,
      isFavorite: starred,
      requiresEpistemicTag: Boolean(proj.requiresEpistemicTag),
      deletedAt: clampOptNum(proj.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(proj.createdAt, 40),
      clientUpdatedAt: clampStr(proj.updatedAt, 40),
    },
  };
}

export function deserializeProjectFromCloud(raw: Record<string, unknown>): Project {
  const mode = (raw.mode as Project['mode']) ?? 'simples';
  const rawHorizon = raw.horizon;
  const horizon: Project['horizon'] =
    rawHorizon === 'curto' ||
    rawHorizon === 'medio' ||
    rawHorizon === 'longo' ||
    rawHorizon === 'continuo'
      ? rawHorizon
      : mode === 'continuo'
        ? 'continuo'
        : 'medio';
  const starred = Boolean(raw.isFavorite ?? raw.isFeatured);
  return {
    id: String(raw.id ?? ''),
    slug: typeof raw.slug === 'string' && raw.slug ? raw.slug : undefined,
    name: String(raw.name ?? ''),
    purpose: String(raw.purpose ?? ''),
    areaIds: Array.isArray(raw.areaIds) ? raw.areaIds.map(String) : [],
    objectiveId: typeof raw.objectiveId === 'string' ? raw.objectiveId : null,
    horizon,
    targetDate: typeof raw.targetDate === 'string' ? raw.targetDate : null,
    progressMode: raw.progressMode === 'manual' ? 'manual' : 'auto',
    manualProgress: typeof raw.manualProgress === 'number' ? raw.manualProgress : 0,
    indicatorLabel: typeof raw.indicatorLabel === 'string' ? raw.indicatorLabel : '',
    order: typeof raw.order === 'number' ? raw.order : null,
    mode,
    status: (raw.status as Project['status']) ?? 'em_desenvolvimento',
    nextAction: String(raw.nextAction ?? ''),
    fronts: Array.isArray(raw.fronts) ? raw.fronts.map(String) : [],
    isFeatured: starred,
    isFavorite: starred,
    requiresEpistemicTag: Boolean(raw.requiresEpistemicTag),
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeMilestoneForCloud(ownerUid: string, ms: ProjectMilestone) {
  const safeId = toFirestoreSafeId(ms.id, 'ms');
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      projectId: toFirestoreSafeId(ms.projectId, 'proj'),
      title: clampNonEmptyStr(ms.title, 240, 'Marco'),
      description: clampStr(ms.description, 2000),
      frontName: clampOptStr(ms.frontName, 120),
      targetDate: clampOptStr(ms.targetDate, 20),
      completed: Boolean(ms.completed),
      completedAt: clampOptStr(ms.completedAt, 40),
      order: clampInt(ms.order, 0, 1000, 0),
      clientCreatedAt: clampStr(ms.createdAt, 40),
      clientUpdatedAt: clampStr(ms.updatedAt, 40),
    },
  };
}

export function deserializeMilestoneFromCloud(raw: Record<string, unknown>): ProjectMilestone {
  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? ''),
    title: String(raw.title ?? ''),
    description: String(raw.description ?? ''),
    frontName: typeof raw.frontName === 'string' ? raw.frontName : null,
    targetDate: typeof raw.targetDate === 'string' ? raw.targetDate : null,
    completed: Boolean(raw.completed),
    completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : null,
    order: typeof raw.order === 'number' ? raw.order : 0,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeHabitForCloud(ownerUid: string, h: Habit) {
  const safeId = toFirestoreSafeId(h.id, 'hab');
  const rawCadence: Habit['cadence'] =
    h.cadence === 'semanal' || h.cadence === 'dias_especificos' ? h.cadence : 'diario';
  const normalizedDays =
    rawCadence === 'dias_especificos' ? normalizeHabitDaysOfWeek(h.daysOfWeek) : [];
  const cadence: Habit['cadence'] =
    rawCadence === 'dias_especificos' && normalizedDays.length === 0 ? 'semanal' : rawCadence;
  const daysOfWeek = cadence === 'dias_especificos' ? normalizedDays : [];
  const preferredPeriod = clampEnum(
    h.preferredPeriod,
    ['manha', 'tarde', 'noite', 'qualquer'] as const,
    'qualquer'
  );
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      name: clampNonEmptyStr(h.name, 160, 'Hábito'),
      description: clampStr(h.description, 1000),
      areaId: clampOptStr(h.areaId, 128),
      cadence,
      targetPerWeek:
        cadence === 'diario'
          ? 7
          : cadence === 'dias_especificos'
            ? Math.max(1, daysOfWeek.length)
            : clampInt(h.targetPerWeek, 1, 7, 3),
      daysOfWeek,
      preferredPeriod,
      paused: Boolean(h.paused),
      archived: Boolean(h.archived),
      isFavorite: Boolean(h.isFavorite),
      order: clampOptNum(h.order, 0, 1_000_000),
      deletedAt: clampOptNum(h.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(h.createdAt, 40),
      clientUpdatedAt: clampStr(h.updatedAt, 40),
    },
  };
}

export function deserializeHabitFromCloud(raw: Record<string, unknown>): Habit {
  const cadence: Habit['cadence'] =
    raw.cadence === 'semanal'
      ? 'semanal'
      : raw.cadence === 'dias_especificos'
        ? 'dias_especificos'
        : 'diario';
  const daysOfWeek = normalizeHabitDaysOfWeek(raw.daysOfWeek);
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    description: String(raw.description ?? ''),
    areaId: typeof raw.areaId === 'string' ? raw.areaId : null,
    cadence,
    targetPerWeek:
      cadence === 'dias_especificos' && daysOfWeek.length > 0
        ? daysOfWeek.length
        : typeof raw.targetPerWeek === 'number'
          ? raw.targetPerWeek
          : 3,
    daysOfWeek: cadence === 'dias_especificos' ? daysOfWeek : undefined,
    preferredPeriod: (raw.preferredPeriod as Habit['preferredPeriod']) ?? 'qualquer',
    paused: Boolean(raw.paused),
    archived: Boolean(raw.archived),
    isFavorite: Boolean(raw.isFavorite),
    order: typeof raw.order === 'number' ? raw.order : null,
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeHabitLogForCloud(ownerUid: string, log: HabitLog) {
  const safeId = toFirestoreSafeId(log.id, 'hlog');
  const createdYmd = clampYmd(log.createdAt, '1970-01-01');
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      habitId: toFirestoreSafeId(log.habitId, 'hab'),
      date: clampYmd(log.date, createdYmd),
      note: clampStr(log.note, 500),
      deletedAt: clampOptNum(log.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(log.createdAt, 40),
      clientUpdatedAt: clampStr(log.updatedAt ?? log.createdAt, 40),
    },
  };
}

export function deserializeHabitLogFromCloud(raw: Record<string, unknown>): HabitLog {
  return {
    id: String(raw.id ?? ''),
    habitId: String(raw.habitId ?? ''),
    date: String(raw.date ?? ''),
    note: typeof raw.note === 'string' && raw.note ? raw.note : undefined,
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt:
      typeof raw.clientUpdatedAt === 'string' && raw.clientUpdatedAt
        ? raw.clientUpdatedAt
        : undefined,
  };
}

export function serializeRuleForCloud(ownerUid: string, rule: AutoRule) {
  const safeId = toFirestoreSafeId(rule.id, 'rule');
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      name: clampNonEmptyStr(rule.name, 120, 'Regra'),
      keywords: clampStrList(rule.keywords, 30, 60),
      enabled: Boolean(rule.enabled),
      suggestAreaId: clampOptStr(rule.suggestAreaId, 128),
      suggestProjectId: clampOptStr(rule.suggestProjectId, 128),
      suggestFrontName: clampOptStr(rule.suggestFrontName, 120),
      suggestRecordType: clampOptStr(rule.suggestRecordType, 30),
      suggestEpistemicType: clampOptStr(rule.suggestEpistemicType, 30),
      suggestTags: clampStrList(rule.suggestTags, 20, 40),
      deletedAt: clampOptNum(rule.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(rule.createdAt, 40),
      clientUpdatedAt: clampStr(rule.updatedAt ?? rule.createdAt, 40),
    },
  };
}

export function deserializeRuleFromCloud(raw: Record<string, unknown>): AutoRule {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    keywords: Array.isArray(raw.keywords) ? raw.keywords.map(String) : [],
    enabled: Boolean(raw.enabled),
    suggestAreaId: typeof raw.suggestAreaId === 'string' ? raw.suggestAreaId : null,
    suggestProjectId: typeof raw.suggestProjectId === 'string' ? raw.suggestProjectId : null,
    suggestFrontName: typeof raw.suggestFrontName === 'string' ? raw.suggestFrontName : null,
    suggestRecordType:
      typeof raw.suggestRecordType === 'string' && raw.suggestRecordType
        ? normalizeRecordType(raw.suggestRecordType)
        : null,
    suggestEpistemicType: (raw.suggestEpistemicType as AutoRule['suggestEpistemicType']) ?? null,
    suggestTags: Array.isArray(raw.suggestTags) ? raw.suggestTags.map(String) : [],
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt:
      typeof raw.clientUpdatedAt === 'string' && raw.clientUpdatedAt
        ? raw.clientUpdatedAt
        : undefined,
  };
}

export function serializeReviewForCloud(ownerUid: string, rev: PeriodicReview) {
  const safeId = toFirestoreSafeId(rev.id, 'rev');
  const periodType: PeriodicReview['periodType'] = rev.periodType === 'mensal' ? 'mensal' : 'semanal';
  const startDate = clampYmd(rev.startDate, '1970-01-01');
  const endDate = clampYmd(rev.endDate, startDate);
  const rawPeriodKey = clampStr(rev.periodKey, 16);
  const periodKey = /^\d{4}-(W\d{2}|\d{2})$/.test(rawPeriodKey)
    ? rawPeriodKey
    : periodType === 'mensal'
      ? startDate.slice(0, 7)
      : `${startDate.slice(0, 4)}-W01`;
  const status: PeriodicReview['status'] = rev.status === 'concluida' ? 'concluida' : 'rascunho';
  const rhythmNote = clampEnum(
    rev.rhythmNote ?? '',
    ['', 'leve', 'equilibrado', 'intenso', 'disperso'] as const,
    ''
  );

  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      periodType,
      periodKey,
      periodLabel: clampStr(rev.periodLabel, 120),
      startDate,
      endDate,
      status,
      metrics: { ...(rev.metrics ?? {}) },
      checklist: (Array.isArray(rev.checklist) ? rev.checklist : []).slice(0, 30).map((c) => ({
        id: clampStr(c.id, 60),
        label: clampStr(c.label, 240),
        done: Boolean(c.done),
        ...(c.targetModule ? { targetModule: c.targetModule } : {}),
      })),
      highlights: clampStr(rev.highlights, 10000),
      blockers: clampStr(rev.blockers, 10000),
      learnings: clampStr(rev.learnings, 10000),
      decisions: clampStr(rev.decisions, 10000),
      nextPriorities: clampStrList(rev.nextPriorities, 20, 300),
      rhythmNote,
      linkedFinanceMonth: clampOptStr(rev.linkedFinanceMonth, 10),
      completedAt: clampOptStr(rev.completedAt, 40),
      deletedAt: clampOptNum(rev.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(rev.createdAt, 40),
      clientUpdatedAt: clampStr(rev.updatedAt, 40),
    },
  };
}

export function deserializeReviewFromCloud(raw: Record<string, unknown>): PeriodicReview {
  return {
    id: String(raw.id ?? ''),
    periodType: raw.periodType === 'mensal' ? 'mensal' : 'semanal',
    periodKey: String(raw.periodKey ?? ''),
    periodLabel: String(raw.periodLabel ?? ''),
    startDate: String(raw.startDate ?? ''),
    endDate: String(raw.endDate ?? ''),
    status: raw.status === 'concluida' ? 'concluida' : 'rascunho',
    metrics: (raw.metrics as PeriodicReview['metrics']) ?? ({} as PeriodicReview['metrics']),
    checklist: Array.isArray(raw.checklist)
      ? (raw.checklist as PeriodicReview['checklist'])
      : [],
    highlights: String(raw.highlights ?? ''),
    blockers: String(raw.blockers ?? ''),
    learnings: String(raw.learnings ?? ''),
    decisions: String(raw.decisions ?? ''),
    nextPriorities: Array.isArray(raw.nextPriorities) ? raw.nextPriorities.map(String) : [],
    rhythmNote: (raw.rhythmNote as PeriodicReview['rhythmNote']) ?? '',
    linkedFinanceMonth: typeof raw.linkedFinanceMonth === 'string' ? raw.linkedFinanceMonth : null,
    completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : null,
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeFinanceSnapshotForCloud(ownerUid: string, snap: MonthlyFinanceSnapshot) {
  const safeId = toFirestoreSafeId(snap.id, 'fin');
  const rawMonthKey = clampStr(snap.monthKey, 7);
  const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonthKey) ? rawMonthKey : '1970-01';
  const status = clampEnum(snap.status, ['folga', 'equilibrado', 'atencao'] as const, 'equilibrado');
  const importedVia = clampEnum(snap.importedVia, ['manual', 'json', 'csv'] as const, 'manual');
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      monthKey,
      status,
      sourceApp: clampStr(snap.sourceApp, 80),
      savingsRatePct: clampOptNum(snap.savingsRatePct, 0, 100),
      reserveProgressPct: clampOptNum(snap.reserveProgressPct, 0, 100),
      incomeTotal: clampOptNum(snap.incomeTotal, -1_000_000_000, 1_000_000_000),
      expenseTotal: clampOptNum(snap.expenseTotal, -1_000_000_000, 1_000_000_000),
      linkedObjectiveId: clampOptStr(snap.linkedObjectiveId, 128),
      note: clampStr(snap.note, 500),
      privacyLevel: snap.privacyLevel === 'pessoal' ? ('pessoal' as const) : ('restrito' as const),
      importedVia,
      deletedAt: clampOptNum(snap.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(snap.createdAt, 40),
      clientUpdatedAt: clampStr(snap.updatedAt, 40),
    },
  };
}

export function deserializeFinanceSnapshotFromCloud(
  raw: Record<string, unknown>
): MonthlyFinanceSnapshot {
  return {
    id: String(raw.id ?? ''),
    monthKey: String(raw.monthKey ?? ''),
    status: (raw.status as MonthlyFinanceSnapshot['status']) ?? 'equilibrado',
    sourceApp: String(raw.sourceApp ?? ''),
    savingsRatePct: typeof raw.savingsRatePct === 'number' ? raw.savingsRatePct : null,
    reserveProgressPct:
      typeof raw.reserveProgressPct === 'number' ? raw.reserveProgressPct : null,
    incomeTotal: typeof raw.incomeTotal === 'number' ? raw.incomeTotal : null,
    expenseTotal: typeof raw.expenseTotal === 'number' ? raw.expenseTotal : null,
    linkedObjectiveId: typeof raw.linkedObjectiveId === 'string' ? raw.linkedObjectiveId : null,
    note: String(raw.note ?? ''),
    privacyLevel: raw.privacyLevel === 'pessoal' ? 'pessoal' : 'restrito',
    importedVia: (raw.importedVia as MonthlyFinanceSnapshot['importedVia']) ?? 'manual',
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeRadarItemForCloud(ownerUid: string, item: RadarItem) {
  const safeId = toFirestoreSafeId(item.id, 'rad');
  const category = clampEnum(
    item.category,
    ['conexao', 'lacuna', 'pauta', 'oportunidade', 'manutencao', 'proximo_passo'] as const,
    'conexao'
  );
  const priority = clampEnum(item.priority, ['alta', 'media', 'baixa'] as const, 'media');
  const epistemicType = clampEnum(
    item.epistemicType,
    ['fato', 'interpretacao', 'hipotese', 'proposta'] as const,
    'hipotese'
  );
  const status = clampEnum(
    item.status,
    ['pendente', 'aceita', 'ignorada', 'arquivada', 'convertida'] as const,
    'pendente'
  );
  const origin: RadarItem['origin'] = item.origin === 'ia' ? 'ia' : 'local';
  const suggestedRecordType = clampEnum(
    item.suggestedRecordType,
    ['tarefa', 'acao', 'ideia', 'nota', 'referencia', 'decisao', 'oportunidade'] as const,
    'nota'
  );
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      title: clampStr(item.title, 240),
      summary: clampStr(item.summary, 2000),
      justification: clampStr(item.justification, 2000),
      category,
      priority,
      epistemicType,
      status,
      origin,
      sourceRecordIds: clampStrList(item.sourceRecordIds, 20, 128),
      areaIds: clampStrList(item.areaIds, 20, 128),
      projectId: clampOptStr(item.projectId, 128),
      suggestedRecordType,
      convertedRecordId: clampOptStr(item.convertedRecordId, 128),
      deletedAt: clampOptNum(item.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(item.createdAt, 40),
      clientUpdatedAt: clampStr(item.updatedAt, 40),
    },
  };
}

export function deserializeRadarItemFromCloud(raw: Record<string, unknown>): RadarItem {
  return {
    id: String(raw.id ?? ''),
    title: String(raw.title ?? ''),
    summary: String(raw.summary ?? ''),
    justification: String(raw.justification ?? ''),
    category: (raw.category as RadarItem['category']) ?? 'conexao',
    priority: (raw.priority as RadarItem['priority']) ?? 'media',
    epistemicType: (raw.epistemicType as RadarItem['epistemicType']) ?? 'hipotese',
    status: (raw.status as RadarItem['status']) ?? 'pendente',
    origin: raw.origin === 'ia' ? 'ia' : 'local',
    sourceRecordIds: Array.isArray(raw.sourceRecordIds) ? raw.sourceRecordIds.map(String) : [],
    areaIds: Array.isArray(raw.areaIds) ? raw.areaIds.map(String) : [],
    projectId: typeof raw.projectId === 'string' ? raw.projectId : null,
    suggestedRecordType: (() => {
      const norm = normalizeRecordType(raw.suggestedRecordType as string);
      return norm === 'entrada' ? 'nota' : norm;
    })(),
    convertedRecordId: typeof raw.convertedRecordId === 'string' ? raw.convertedRecordId : null,
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeExternalRefForCloud(ownerUid: string, ref: ExternalRef) {
  const safeId = toFirestoreSafeId(ref.id, 'ext');
  const provider = clampEnum(
    ref.provider,
    ['google_calendar', 'google_drive', 'gmail'] as const,
    'google_drive'
  );
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      provider,
      externalId: clampStr(ref.externalId, 256),
      title: clampStr(ref.title, 300),
      subtitle: clampStr(ref.subtitle, 500),
      url: clampStr(ref.url, 2048),
      mimeType: clampStr(ref.mimeType, 128),
      sizeBytes: clampOptNum(ref.sizeBytes, 0, 100_000_000_000),
      eventStart: clampStr(ref.eventStart, 40),
      eventEnd: clampStr(ref.eventEnd, 40),
      allDay: Boolean(ref.allDay),
      etag: clampStr(ref.etag, 200),
      sender: clampStr(ref.sender, 200),
      receivedAt: clampStr(ref.receivedAt, 40),
      extractedDates: clampStrList(ref.extractedDates, 20, 40),
      recordId: clampOptStr(ref.recordId, 128),
      projectId: clampOptStr(ref.projectId, 128),
      lastSyncedAt: clampStr(ref.lastSyncedAt, 40),
      deletedAt: clampOptNum(ref.deletedAt, 0, 9_999_999_999_999),
      clientCreatedAt: clampStr(ref.createdAt, 40),
      clientUpdatedAt: clampStr(ref.updatedAt, 40),
    },
  };
}

export function deserializeExternalRefFromCloud(raw: Record<string, unknown>): ExternalRef {
  return {
    id: String(raw.id ?? ''),
    provider: (raw.provider as ExternalRef['provider']) ?? 'google_drive',
    externalId: String(raw.externalId ?? ''),
    title: String(raw.title ?? ''),
    subtitle: typeof raw.subtitle === 'string' && raw.subtitle ? raw.subtitle : undefined,
    url: typeof raw.url === 'string' && raw.url ? raw.url : undefined,
    mimeType: typeof raw.mimeType === 'string' && raw.mimeType ? raw.mimeType : undefined,
    sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : undefined,
    eventStart: typeof raw.eventStart === 'string' && raw.eventStart ? raw.eventStart : undefined,
    eventEnd: typeof raw.eventEnd === 'string' && raw.eventEnd ? raw.eventEnd : undefined,
    allDay: Boolean(raw.allDay),
    etag: typeof raw.etag === 'string' && raw.etag ? raw.etag : undefined,
    sender: typeof raw.sender === 'string' && raw.sender ? raw.sender : undefined,
    receivedAt: typeof raw.receivedAt === 'string' && raw.receivedAt ? raw.receivedAt : undefined,
    extractedDates: Array.isArray(raw.extractedDates)
      ? raw.extractedDates.map(String)
      : undefined,
    recordId: typeof raw.recordId === 'string' ? raw.recordId : null,
    projectId: typeof raw.projectId === 'string' ? raw.projectId : null,
    lastSyncedAt: String(raw.lastSyncedAt ?? new Date().toISOString()),
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
    updatedAt: String(raw.clientUpdatedAt ?? new Date().toISOString()),
  };
}

export function serializeVersionForCloud(ownerUid: string, ver: RecordVersion) {
  const safeId = toFirestoreSafeId(ver.id, 'ver');
  const snap = ver.snapshot;
  const privacyLevel = clampEnum(
    snap.privacyLevel,
    ['pessoal', 'restrito', 'sensivel'] as const,
    'pessoal'
  );
  const status = clampEnum(
    snap.status,
    ['ativo', 'concluido', 'aguardando', 'arquivado'] as const,
    'ativo'
  );
  const epistemicType = clampEnum(
    snap.epistemicType,
    ['nao_definido', 'fato', 'interpretacao', 'opiniao', 'hipotese', 'proposta'] as const,
    'nao_definido'
  );
  const isSens = privacyLevel === 'sensivel';
  const env = isValidEnvelopeShape(snap.encryptedPayload)
    ? {
        v: 1 as const,
        alg: 'AES-256-GCM' as const,
        iv: snap.encryptedPayload.iv,
        ciphertext: snap.encryptedPayload.ciphertext,
      }
    : null;
  return {
    docId: safeId,
    docData: {
      ownerUid,
      id: safeId,
      recordId: toFirestoreSafeId(ver.recordId, 'rec'),
      version: clampInt(ver.version, 1, 100000, 1),
      reason: clampStr(ver.reason, 240),
      isConflictSnapshot: Boolean(ver.isConflictSnapshot),
      conflictSource: clampStr(ver.conflictSource, 120),
      snapshot: {
        recordType: normalizeRecordType(snap.recordType),
        title: clampStr(snap.title, 500),
        content: isSens ? '' : clampStr(snap.content, 60000),
        areaIds: clampStrList(snap.areaIds, 20, 128),
        projectId: clampOptStr(snap.projectId, 128),
        frontName: clampOptStr(snap.frontName, 120),
        status,
        epistemicType,
        privacyLevel,
        tags: (Array.isArray(snap.tags) ? snap.tags : [])
          .filter((t): t is NonNullable<KnowledgeRecord['tags'][number]> => Boolean(t && typeof t === 'object'))
          .slice(0, 40)
          .map((t) => ({
            label: clampStr(t.label, 60),
            dimension: clampStr(t.dimension, 24, 'assunto'),
          })),
        sourceUrl: isSens ? '' : clampStr(snap.sourceUrl, 2048),
        sourceLabel: isSens ? '' : clampStr(snap.sourceLabel, 200),
        isEncrypted: Boolean(snap.isEncrypted && env),
        encryptedPayload: env,
      },
      clientCreatedAt: clampStr(ver.createdAt, 40),
    },
  };
}

export function deserializeVersionFromCloud(raw: Record<string, unknown>): RecordVersion {
  return {
    id: String(raw.id ?? ''),
    recordId: String(raw.recordId ?? ''),
    version: typeof raw.version === 'number' ? raw.version : 1,
    reason: String(raw.reason ?? ''),
    isConflictSnapshot: Boolean(raw.isConflictSnapshot),
    conflictSource:
      typeof raw.conflictSource === 'string' && raw.conflictSource
        ? raw.conflictSource
        : undefined,
    snapshot: raw.snapshot as RecordVersion['snapshot'],
    createdAt: String(raw.clientCreatedAt ?? new Date().toISOString()),
  };
}
