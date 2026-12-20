import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AiAutonomyLevel,
  AlertPreferences,
  AnotaiBackupPayload,
  AreaIconKey,
  AutoRule,
  DashboardBlockConfig,
  DashboardBlockId,
  DashboardBlockMaxItems,
  EncryptedEnvelope,
  EpistemicType,
  ExternalRef,
  FinanceHookConfig,
  Habit,
  HabitCadence,
  HabitLog,
  IntegrationsTabId,
  KnowledgeRecord,
  LifeArea,
  ModuleId,
  MonthlyFinanceSnapshot,
  Objective,
  ObjectiveHorizon,
  PeriodicReview,
  PrivacyLevel,
  Project,
  ProjectMilestone,
  ProjectMode,
  ProjectStatus,
  RadarItem,
  RadarItemStatus,
  RecordAttachment,
  RecordType,
  RecordVersion,
  RecordVersionSnapshot,
  SyncConflict,
  SyncQueueItem,
  TagItem,
  ThemePreference,
  VaultMetadata,
} from '../types/anotai';
import {
  DEFAULT_ALERT_PREFERENCES,
  DEFAULT_DASHBOARD_CONFIG,
  DEFAULT_FINANCE_HOOK_CONFIG,
  LOCKED_RECORD_PLACEHOLDER_TITLE,
  RECORD_TYPE_LABELS,
} from '../types/anotai';
import { localRepo } from '../db/indexedDb';
import {
  applyVersionRestore,
  createVersionSnapshot,
  deriveTitleFromCapture,
  migrateLegacyOpportunityRecord,
  migrateLegacyOpportunityRecords,
  migrateObjectivesToProjects,
  normalizeHabitDaysOfWeek,
  normalizeRecordType,
} from '../utils/domain';
import { generateLocalRadarSignals } from '../utils/aiPrivacy';
import {
  buildFinanceRadarCandidates,
  getFinanceMonthSummaryFromData,
  loadFinanceBridgeSnapshot,
  resolveCurrentFinanceMonthKey,
  type FinanceBridgeSnapshot,
  type FinanceMonthBridgeSummary,
} from '../services/financeBridge';
import {
  changeVaultPassword,
  decryptSensitivePayload,
  decryptVaultSecret,
  encryptSensitivePayload,
  encryptVaultSecret,
  hydrateRecordFromStorage,
  regenerateRecoveryKey,
  resetPasswordWithRecoveryKey,
  sealRecordForStorage,
  setupVault,
  unlockVaultWithPassword,
} from '../utils/crypto';
import {
  clearGeminiApiKey,
  getStoredGeminiApiKey,
  saveGeminiApiKey,
} from '../services/geminiKey';
import {
  buildMergedRecord,
  compareIsoTimestamps,
  detectRecordConflicts,
  planTimestampEntityMerge,
  type CustomMergeInput,
} from '../utils/conflicts';
import { areDashboardConfigsEqual, normalizeDashboardConfig } from '../utils/cloudSync';
import { createId } from '../utils/format';
import { scrollToTop } from '../utils/scrollReset';
import { type GoogleWorkspaceUserInfo } from '../services/googleAuth';
import { useGoogleWorkspace } from './GoogleWorkspaceContext';
import { useAuth } from './AuthContext';
import {
  canAccessModule,
  getDefaultModuleForRole,
  getDefaultPathForRole,
  moduleToPath,
  normalizePathname,
  pathToModule,
  resolveAuthorizedModule,
  stripAppBase,
  toAppPath,
} from '../utils/rbac';
import {
  getAllTipsForModule,
  TIPS_CHANGED_EVENT,
  TIPS_DISMISSED_STORAGE_KEY,
  TIPS_MODE_STORAGE_KEY,
} from '../utils/tips';

export type VaultModalMode =
  | 'setup'
  | 'unlock'
  | 'change-password'
  | 'rotate-recovery'
  | null;

export interface MergeBackupSummary {
  sourceLabel: string;
  addedRecords: number;
  updatedRecords: number;
  unchangedRecords: number;
  conflictCount: number;
  conflictRecordIds: string[];
  blockedEntityIds: string[];
  addedOther: number;
  resolvedDashboardConfig?: DashboardBlockConfig[];
}

async function sealSnapshotForStorage<T extends RecordVersionSnapshot>(
  snap: T,
  dek: CryptoKey | null
): Promise<T> {
  if (snap.privacyLevel !== 'sensivel') {
    return { ...snap, isEncrypted: false, encryptedPayload: null };
  }
  if (snap.isEncrypted && snap.encryptedPayload && snap.title === LOCKED_RECORD_PLACEHOLDER_TITLE && !snap.content) {
    return snap;
  }
  if (!dek) {
    return snap;
  }
  const envelope = await encryptSensitivePayload(
    {
      title: snap.title,
      content: snap.content,
      sourceUrl: snap.sourceUrl,
      sourceLabel: snap.sourceLabel,
      attachments: [],
    },
    dek
  );
  return {
    ...snap,
    title: LOCKED_RECORD_PLACEHOLDER_TITLE,
    content: '',
    sourceUrl: '',
    sourceLabel: '',
    isEncrypted: true,
    encryptedPayload: envelope,
  };
}

async function hydrateSnapshotFromStorage<T extends RecordVersionSnapshot>(
  snap: T,
  dek: CryptoKey | null
): Promise<T> {
  if (!snap.isEncrypted || !snap.encryptedPayload) return snap;
  if (!dek) {
    return {
      ...snap,
      title: LOCKED_RECORD_PLACEHOLDER_TITLE,
      content: '',
      sourceUrl: '',
      sourceLabel: '',
    };
  }
  try {
    const plain = await decryptSensitivePayload(snap.encryptedPayload, dek);
    return {
      ...snap,
      title: plain.title,
      content: plain.content,
      sourceUrl: plain.sourceUrl,
      sourceLabel: plain.sourceLabel,
    };
  } catch {
    return {
      ...snap,
      title: LOCKED_RECORD_PLACEHOLDER_TITLE,
      content: '',
      sourceUrl: '',
      sourceLabel: '',
    };
  }
}

async function sealVersionForStorage(
  ver: RecordVersion,
  dek: CryptoKey | null
): Promise<RecordVersion> {
  return {
    ...ver,
    snapshot: await sealSnapshotForStorage(ver.snapshot, dek),
  };
}

async function hydrateVersionFromStorage(
  ver: RecordVersion,
  dek: CryptoKey | null
): Promise<RecordVersion> {
  return {
    ...ver,
    snapshot: await hydrateSnapshotFromStorage(ver.snapshot, dek),
  };
}

async function sealConflictForStorage(
  conflict: SyncConflict,
  dek: CryptoKey | null
): Promise<SyncConflict> {
  const [localSnapshot, incomingSnapshot] = await Promise.all([
    sealSnapshotForStorage(conflict.localSnapshot, dek),
    sealSnapshotForStorage(conflict.incomingSnapshot, dek),
  ]);
  return { ...conflict, localSnapshot, incomingSnapshot };
}

async function hydrateConflictFromStorage(
  conflict: SyncConflict,
  dek: CryptoKey | null
): Promise<SyncConflict> {
  const [localSnapshot, incomingSnapshot] = await Promise.all([
    hydrateSnapshotFromStorage(conflict.localSnapshot, dek),
    hydrateSnapshotFromStorage(conflict.incomingSnapshot, dek),
  ]);
  return { ...conflict, localSnapshot, incomingSnapshot };
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'neutral' | 'ok' | 'alert';
  onClick?: () => void;
  actionLabel?: string;
}

export interface CreateRecordInput {
  recordType?: RecordType;
  title?: string;
  content: string;
  areaIds?: string[];
  projectId?: string | null;
  objectiveId?: string | null;
  frontName?: string | null;
  status?: KnowledgeRecord['status'];
  epistemicType?: EpistemicType;
  privacyLevel?: PrivacyLevel;
  tags?: TagItem[];
  sourceUrl?: string;
  sourceLabel?: string;
  attachments?: RecordAttachment[];
  linkedRecordIds?: string[];
  isFlexible?: boolean;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  dueDate?: string | null;
  order?: number | null;
  isFavorite?: boolean;
}

export interface UpdateRecordPatch {
  recordType?: RecordType;
  title?: string;
  content?: string;
  areaIds?: string[];
  projectId?: string | null;
  objectiveId?: string | null;
  frontName?: string | null;
  status?: KnowledgeRecord['status'];
  epistemicType?: EpistemicType;
  privacyLevel?: PrivacyLevel;
  tags?: TagItem[];
  sourceUrl?: string;
  sourceLabel?: string;
  attachments?: RecordAttachment[];
  linkedRecordIds?: string[];
  isFlexible?: boolean;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  dueDate?: string | null;
  order?: number | null;
  isFavorite?: boolean;
}

export interface CreateAreaInput {
  name: string;
  description: string;
  icon: AreaIconKey;
  isFavorite?: boolean;
}

export interface CreateProjectInput {
  name: string;
  purpose: string;
  areaIds: string[];
  objectiveId?: string | null;
  horizon?: ObjectiveHorizon;
  targetDate?: string | null;
  progressMode?: 'auto' | 'manual';
  manualProgress?: number;
  indicatorLabel?: string;
  order?: number | null;
  mode: ProjectMode;
  status: ProjectStatus;
  nextAction?: string;
  fronts: string[];
  isFeatured?: boolean;
  isFavorite?: boolean;
  requiresEpistemicTag?: boolean;
  sharedScope?: Project['sharedScope'];
  sharedSpaceId?: string | null;
  sharedSpaceName?: string | null;
  sharedSpaceType?: Project['sharedSpaceType'];
}

export interface CreateMilestoneInput {
  projectId: string;
  title: string;
  description?: string;
  frontName?: string | null;
  targetDate?: string | null;
}

export interface CreateHabitInput {
  name: string;
  description: string;
  areaId: string | null;
  cadence: HabitCadence;
  targetPerWeek: number;
  daysOfWeek?: number[];
  preferredPeriod: Habit['preferredPeriod'];
  order?: number | null;
  isFavorite?: boolean;
  sharedScope?: Habit['sharedScope'];
  sharedSpaceId?: string | null;
  sharedSpaceName?: string | null;
  sharedSpaceType?: Habit['sharedSpaceType'];
}

export interface QuickCaptureDefaults {
  captureMode?: 'entrada' | 'tarefa' | 'gasto';
  recordType?: RecordType;
  areaIds?: string[];
  projectId?: string | null;
  objectiveId?: string | null;
  frontName?: string | null;
  epistemicType?: EpistemicType;
  isFlexible?: boolean;
  scheduledDate?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}

interface AnotaiContextValue {
  isLoading: boolean;
  isOnline: boolean;
  storageEngine: 'indexeddb' | 'memory';
  activeModule: ModuleId;
  setActiveModule: (module: ModuleId) => void;
  acervoTab: 'biblioteca' | 'areas';
  setAcervoTab: (tab: 'biblioteca' | 'areas') => void;
  reviewsRadarTab: 'revisoes' | 'radar';
  setReviewsRadarTab: (tab: 'revisoes' | 'radar') => void;
  integrationsTab: IntegrationsTabId;
  setIntegrationsTab: (tab: IntegrationsTabId) => void;
  openIntegrations: (tab?: IntegrationsTabId) => void;
  selectedAreaId: string | null;
  setSelectedAreaId: (id: string | null) => void;
  selectedProjectId: string | null;
  setSelectedProjectId: (id: string | null) => void;
  openProjectWorkspace: (projectId: string) => void;
  openAreaDetail: (areaId: string) => void;
  openRecordId: string | null;
  setOpenRecordId: (id: string | null) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  captureOpen: boolean;
  captureDefaults: QuickCaptureDefaults | null;
  openQuickCapture: (defaults?: QuickCaptureDefaults) => void;
  closeQuickCapture: () => void;
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  setTheme: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  showTips: boolean;
  setShowTips: (enabled: boolean) => void;
  toggleShowTips: () => boolean;
  dismissedTipIds: string[];
  dismissTip: (tipId: string) => void;
  restoreModuleTips: (module: ModuleId) => void;
  restoreAllTips: () => void;
  areas: LifeArea[];
  projects: Project[];
  milestones: ProjectMilestone[];
  records: KnowledgeRecord[];
  versions: RecordVersion[];
  habits: Habit[];
  habitLogs: HabitLog[];
  rules: AutoRule[];
  externalRefs: ExternalRef[];
  saveExternalRef: (
    input: Omit<ExternalRef, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<ExternalRef>;
  updateExternalRef: (id: string, patch: Partial<ExternalRef>) => Promise<void>;
  deleteExternalRef: (id: string) => Promise<void>;
  radarItems: RadarItem[];
  pendingRadarCount: number;
  aiAutonomyLevel: AiAutonomyLevel;
  setAiAutonomyLevel: (level: AiAutonomyLevel) => Promise<void>;
  assistantOpen: boolean;
  assistantInitialPrompt: string;
  assistantInitialProjectId: string | null;
  openAiAssistant: (opts?: { prompt?: string; projectId?: string | null }) => void;
  closeAiAssistant: () => void;
  settingsFocusSection: 'geral' | 'ia' | 'dados' | 'admin' | null;
  clearSettingsFocusSection: () => void;
  openAiSettings: () => void;
  openSettingsTab: (tab: 'geral' | 'ia' | 'dados' | 'admin') => void;
  profileFocusSection: 'grupos' | 'areas' | null;
  profileFocusGroupId: string | null;
  clearProfileFocus: () => void;
  openProfile: (section?: 'grupos' | 'areas', groupId?: string | null) => void;
  addRadarItems: (
    items: Array<Omit<RadarItem, 'id' | 'createdAt' | 'updatedAt'>>
  ) => Promise<RadarItem[]>;
  updateRadarItemStatus: (
    id: string,
    status: RadarItemStatus,
    convertedRecordId?: string | null
  ) => Promise<void>;
  convertRadarItemToRecord: (
    radarId: string,
    targetType: Exclude<RecordType, 'entrada' | 'compromisso'>
  ) => Promise<KnowledgeRecord | null>;
  deleteRadarItem: (id: string) => Promise<void>;
  runLocalRadarScan: () => Promise<number>;
  reviews: PeriodicReview[];
  reviewsInitialTab: 'semanal' | 'mensal' | 'historico' | 'financas';
  openReviewsTab: (tab: 'semanal' | 'mensal' | 'historico' | 'financas') => void;
  saveReview: (
    input: Omit<PeriodicReview, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<PeriodicReview>;
  deleteReview: (id: string) => Promise<void>;
  financeSnapshots: MonthlyFinanceSnapshot[];
  financeHookConfig: FinanceHookConfig;
  upsertFinanceSnapshot: (
    input: Omit<MonthlyFinanceSnapshot, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<MonthlyFinanceSnapshot>;
  importFinanceSnapshots: (
    rows: Array<Omit<MonthlyFinanceSnapshot, 'id' | 'createdAt' | 'updatedAt' | 'linkedObjectiveId' | 'privacyLevel'>>
  ) => Promise<number>;
  deleteFinanceSnapshot: (id: string) => Promise<void>;
  updateFinanceHookConfig: (patch: Partial<FinanceHookConfig>) => Promise<void>;
  financeBridgeSnapshot: FinanceBridgeSnapshot | null;
  currentFinanceMonthKey: string;
  getMonthlyFinanceBridgeSummary: (monthKey: string) => FinanceMonthBridgeSummary | null;
  refreshFinanceBridge: () => Promise<FinanceBridgeSnapshot | null>;
  googleUser: GoogleWorkspaceUserInfo | null;
  googleRememberedEmail: string | null;
  isGoogleConnected: boolean;
  googleAuthLoading: boolean;
  connectGoogleWorkspace: () => Promise<boolean>;
  disconnectGoogleWorkspace: () => Promise<void>;
  handleGoogleAuthExpired: () => void;
  dashboardConfig: DashboardBlockConfig[];
  dashboardConfigUpdatedAt: string | null;
  alertPreferences: AlertPreferences;
  dismissedAlertIds: string[];
  syncQueue: SyncQueueItem[];
  syncQueueCount: number;
  conflicts: SyncConflict[];
  pendingConflictsCount: number;
  activeConflictId: string | null;
  setActiveConflictId: (id: string | null) => void;
  deviceId: string;
  deviceLabel: string;
  updateDeviceLabel: (label: string) => Promise<void>;
  vaultMetadata: VaultMetadata | null;
  vaultConfigured: boolean;
  isVaultUnlocked: boolean;
  vaultAutoLockMinutes: number;
  encryptedGeminiKey: EncryptedEnvelope | null;
  encryptedGeminiKeyConfigured: boolean;
  syncEncryptedGeminiKey: (
    plainKey: string | null
  ) => Promise<'cloud_encrypted' | 'local_only' | 'removed'>;
  applyCloudVaultAndGeminiConfig: (remote: {
    vaultMetadata: VaultMetadata | null;
    encryptedGeminiKey: EncryptedEnvelope | null;
  }) => Promise<{
    vaultMetadataToPush: VaultMetadata | null;
    encryptedGeminiKeyToPush: EncryptedEnvelope | null;
  }>;
  vaultModalMode: VaultModalMode;
  openVaultModal: (mode: Exclude<VaultModalMode, null>) => void;
  closeVaultModal: () => void;
  aiActivationModalOpen: boolean;
  openAiActivationModal: () => void;
  closeAiActivationModal: () => void;
  initializeVault: (
    masterPassword: string
  ) => Promise<{ recoveryKeyFormatted: string; sealedCount: number }>;
  unlockVault: (masterPassword: string) => Promise<void>;
  lockVault: (message?: string) => Promise<void>;
  recoverVaultPassword: (recoveryKey: string, newPassword: string) => Promise<void>;
  changeMasterPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  rotateRecoveryKey: (currentPassword: string) => Promise<string>;
  updateVaultAutoLock: (minutes: number) => Promise<void>;
  inboxCount: number;
  toasts: ToastMessage[];
  notify: (
    text: string,
    tone?: ToastMessage['tone'],
    options?: { onClick?: () => void; actionLabel?: string; durationMs?: number }
  ) => void;
  dismissToast: (id: string) => void;
  createRecord: (input: CreateRecordInput) => Promise<KnowledgeRecord>;
  updateRecord: (id: string, patch: UpdateRecordPatch, reason?: string) => Promise<void>;
  reorderRoutineTask: (id: string, direction: 'up' | 'down', orderedIds: string[]) => Promise<void>;
  restoreRecordVersion: (recordId: string, versionId: string) => Promise<void>;
  archiveRecord: (id: string, archived: boolean) => Promise<void>;
  deleteRecord: (id: string) => Promise<void>;
  toggleRecordLink: (sourceId: string, targetId: string) => Promise<void>;
  createArea: (input: CreateAreaInput) => Promise<LifeArea>;
  updateArea: (id: string, patch: Partial<CreateAreaInput> & { archived?: boolean }) => Promise<void>;
  reorderArea: (id: string, direction: 'up' | 'down', orderedIds?: string[]) => Promise<void>;
  toggleFavoriteArea: (id: string) => Promise<void>;
  createProject: (input: CreateProjectInput) => Promise<Project>;
  updateProject: (id: string, patch: Partial<CreateProjectInput>) => Promise<void>;
  reorderProject: (id: string, direction: 'up' | 'down', orderedIds: string[]) => Promise<void>;
  toggleFavoriteProject: (id: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  createMilestone: (input: CreateMilestoneInput) => Promise<ProjectMilestone>;
  updateMilestone: (
    id: string,
    patch: Partial<Pick<ProjectMilestone, 'title' | 'description' | 'frontName' | 'targetDate' | 'completed'>>
  ) => Promise<void>;
  reorderMilestone: (id: string, direction: 'up' | 'down') => Promise<void>;
  deleteMilestone: (id: string) => Promise<void>;
  createHabit: (input: CreateHabitInput) => Promise<Habit>;
  updateHabit: (
    id: string,
    patch: Partial<CreateHabitInput> & { paused?: boolean; archived?: boolean }
  ) => Promise<void>;
  reorderHabit: (id: string, direction: 'up' | 'down', orderedIds?: string[]) => Promise<void>;
  toggleFavoriteHabit: (id: string) => Promise<void>;
  toggleFavoriteRecord: (id: string) => Promise<void>;
  deleteHabit: (id: string) => Promise<void>;
  toggleHabitLog: (habitId: string, dateYmd: string, note?: string) => Promise<void>;
  createRule: (rule: Omit<AutoRule, 'id' | 'createdAt'>) => Promise<AutoRule>;
  toggleRule: (id: string) => Promise<void>;
  deleteRule: (id: string) => Promise<void>;
  toggleDashboardBlock: (id: DashboardBlockId) => Promise<void>;
  toggleDashboardBlockColSpan: (id: DashboardBlockId) => Promise<void>;
  setDashboardBlockMaxItems: (
    id: DashboardBlockId,
    maxItems: DashboardBlockMaxItems
  ) => Promise<void>;
  reorderDashboardBlock: (id: DashboardBlockId, direction: 'up' | 'down') => Promise<void>;
  resetDashboardConfig: () => Promise<void>;
  updateAlertPreferences: (patch: Partial<AlertPreferences>) => Promise<void>;
  dismissAlert: (alertId: string) => Promise<void>;
  resetDismissedAlerts: () => Promise<void>;
  buildBackupPayload: (options?: {
    includeDecryptedSensitive?: boolean;
    includeTombstones?: boolean;
  }) => Promise<AnotaiBackupPayload>;
  importBackupPayload: (payload: AnotaiBackupPayload) => Promise<void>;
  mergeBackupPayload: (
    payload: AnotaiBackupPayload,
    sourceLabelOverride?: string,
    cloudContext?: {
      lastSyncedAt?: string | null;
      isCloudSync?: boolean;
      configClientUpdatedAt?: string | null;
    }
  ) => Promise<MergeBackupSummary>;
  resolveConflict: (
    conflictId: string,
    choice: 'local' | 'remoto' | 'mesclado',
    custom?: CustomMergeInput
  ) => Promise<void>;
  clearResolvedConflicts: () => Promise<void>;
  clearSyncQueue: (
    keepEntityIds?: ReadonlySet<string>,
    options?: { silent?: boolean }
  ) => Promise<void>;
  resetDemoData: () => Promise<void>;
}

const AnotaiContext = createContext<AnotaiContextValue | null>(null);

const THEME_KEY = 'anotai_theme';

function readStoredTheme(): ThemePreference {
  try {
    const val = localStorage.getItem(THEME_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // ignore
  }
  return 'system';
}

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function AnotaiProvider({ children }: { children: React.ReactNode }) {
  const { authReady, profileReady, isTestMode, user, userProfile } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [storageEngine, setStorageEngine] = useState<'indexeddb' | 'memory'>('indexeddb');
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [activeModule, setActiveModuleState] = useState<ModuleId>('inicio');
  const [acervoTab, setAcervoTab] = useState<'biblioteca' | 'areas'>('biblioteca');
  const [reviewsRadarTab, setReviewsRadarTab] = useState<'revisoes' | 'radar'>('revisoes');
  const [integrationsTab, setIntegrationsTab] = useState<IntegrationsTabId>('calendar');
  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [openRecordId, setOpenRecordId] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureDefaults, setCaptureDefaults] = useState<QuickCaptureDefaults | null>(null);

  const [theme, setThemeState] = useState<ThemePreference>(readStoredTheme);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(getSystemTheme);
  const [showTips, setShowTipsState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TIPS_MODE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [dismissedTipIds, setDismissedTipIdsState] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(TIPS_DISMISSED_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  });

  const [areas, setAreas] = useState<LifeArea[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [records, setRecords] = useState<KnowledgeRecord[]>([]);
  const [versions, setVersions] = useState<RecordVersion[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitLogs, setHabitLogs] = useState<HabitLog[]>([]);
  const [rules, setRules] = useState<AutoRule[]>([]);
  const [externalRefs, setExternalRefs] = useState<ExternalRef[]>([]);
  const [radarItems, setRadarItems] = useState<RadarItem[]>([]);
  const [reviews, setReviews] = useState<PeriodicReview[]>([]);
  const [reviewsInitialTab, setReviewsInitialTab] = useState<
    'semanal' | 'mensal' | 'historico' | 'financas'
  >('semanal');
  const [financeSnapshots, setFinanceSnapshots] = useState<MonthlyFinanceSnapshot[]>([]);
  const [financeHookConfig, setFinanceHookConfig] = useState<FinanceHookConfig>({
    ...DEFAULT_FINANCE_HOOK_CONFIG,
  });
  const [financeBridgeSnapshot, setFinanceBridgeSnapshot] = useState<FinanceBridgeSnapshot | null>(
    null
  );
  const [aiAutonomyLevel, setAiAutonomyLevelState] = useState<AiAutonomyLevel>(2);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantInitialPrompt, setAssistantInitialPrompt] = useState('');
  const [assistantInitialProjectId, setAssistantInitialProjectId] = useState<string | null>(null);
  const [settingsFocusSection, setSettingsFocusSection] = useState<
    'geral' | 'ia' | 'dados' | 'admin' | null
  >(null);
  const [profileFocusSection, setProfileFocusSection] = useState<'grupos' | 'areas' | null>(null);
  const [profileFocusGroupId, setProfileFocusGroupId] = useState<string | null>(null);
  const {
    googleUser,
    googleRememberedEmail,
    isGoogleConnected,
    googleAuthLoading,
    connectWorkspace,
    disconnectWorkspace,
    markWorkspaceAuthExpired,
  } = useGoogleWorkspace();
  const [syncQueue, setSyncQueue] = useState<SyncQueueItem[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [activeConflictId, setActiveConflictId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string>('dev-local');
  const [deviceLabel, setDeviceLabel] = useState<string>('Este dispositivo');
  const [vaultMetadata, setVaultMetadata] = useState<VaultMetadata | null>(null);
  const [vaultAutoLockMinutes, setVaultAutoLockMinutes] = useState<number>(15);
  const [encryptedGeminiKey, setEncryptedGeminiKey] = useState<EncryptedEnvelope | null>(null);
  const [isVaultUnlocked, setIsVaultUnlocked] = useState<boolean>(false);
  const [vaultModalMode, setVaultModalMode] = useState<VaultModalMode>(null);
  const [aiActivationModalOpen, setAiActivationModalOpen] = useState(false);
  // DEK resides strictly in JS memory — never written to localStorage, sessionStorage or IndexedDB.
  const vaultDekRef = useRef<CryptoKey | null>(null);

  const [dashboardConfig, setDashboardConfig] = useState<DashboardBlockConfig[]>(
    DEFAULT_DASHBOARD_CONFIG
  );
  const [dashboardConfigUpdatedAt, setDashboardConfigUpdatedAt] = useState<string | null>(null);
  const [alertPreferences, setAlertPreferences] = useState<AlertPreferences>(
    DEFAULT_ALERT_PREFERENCES
  );
  const [dismissedAlertIds, setDismissedAlertIds] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const resolvedTheme: 'light' | 'dark' = theme === 'system' ? systemTheme : theme;
  const vaultConfigured = Boolean(vaultMetadata);

  const notify = useCallback(
    (
      text: string,
      tone: ToastMessage['tone'] = 'neutral',
      options?: { onClick?: () => void; actionLabel?: string; durationMs?: number }
    ) => {
      const id = createId('toast');
      setToasts((prev) => [
        ...prev.slice(-2),
        {
          id,
          text,
          tone,
          onClick: options?.onClick,
          actionLabel: options?.actionLabel,
        },
      ]);
      const durationMs = options?.durationMs ?? (options?.onClick ? 7000 : 2000);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [resolvedTheme]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemTheme(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const syncTipsFromStorage = () => {
      try {
        setShowTipsState(window.localStorage.getItem(TIPS_MODE_STORAGE_KEY) === 'true');
        const raw = window.localStorage.getItem(TIPS_DISMISSED_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        setDismissedTipIdsState(
          Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
        );
      } catch {
        // ignore storage errors
      }
    };
    window.addEventListener(TIPS_CHANGED_EVENT, syncTipsFromStorage);
    window.addEventListener('storage', syncTipsFromStorage);
    return () => {
      window.removeEventListener(TIPS_CHANGED_EVENT, syncTipsFromStorage);
      window.removeEventListener('storage', syncTipsFromStorage);
    };
  }, []);

  const setShowTips = useCallback((next: boolean) => {
    setShowTipsState(next);
    try {
      window.localStorage.setItem(TIPS_MODE_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new Event(TIPS_CHANGED_EVENT));
  }, []);

  const toggleShowTips = useCallback((): boolean => {
    const next = !showTips;
    setShowTips(next);
    return next;
  }, [showTips, setShowTips]);

  const setDismissedTipIdsAndBroadcast = useCallback((next: string[]) => {
    setDismissedTipIdsState(next);
    try {
      window.localStorage.setItem(TIPS_DISMISSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new Event(TIPS_CHANGED_EVENT));
  }, []);

  const dismissTip = useCallback(
    (tipId: string) => {
      if (dismissedTipIds.includes(tipId)) return;
      setDismissedTipIdsAndBroadcast([...dismissedTipIds, tipId]);
    },
    [dismissedTipIds, setDismissedTipIdsAndBroadcast]
  );

  const restoreModuleTips = useCallback(
    (module: ModuleId) => {
      const moduleIds = new Set(getAllTipsForModule(module).map((t) => t.id));
      const next = dismissedTipIds.filter((id) => !moduleIds.has(id));
      setDismissedTipIdsAndBroadcast(next);
    },
    [dismissedTipIds, setDismissedTipIdsAndBroadcast]
  );

  const restoreAllTips = useCallback(() => {
    setDismissedTipIdsAndBroadcast([]);
  }, [setDismissedTipIdsAndBroadcast]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      if (!canAccessModule(userProfile, 'entrada')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setCaptureDefaults(null);
        setCaptureOpen(true);
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, [userProfile]);

  const resetInMemoryState = useCallback(() => {
    vaultDekRef.current = null;
    setIsVaultUnlocked(false);
    setVaultModalMode(null);
    setVaultMetadata(null);
    setVaultAutoLockMinutes(15);
    setEncryptedGeminiKey(null);
    setAreas([]);
    setProjects([]);
    setMilestones([]);
    setRecords([]);
    setVersions([]);
    setHabits([]);
    setHabitLogs([]);
    setRules([]);
    setExternalRefs([]);
    setRadarItems([]);
    setReviews([]);
    setFinanceSnapshots([]);
    setFinanceHookConfig({ ...DEFAULT_FINANCE_HOOK_CONFIG });
    setFinanceBridgeSnapshot(null);
    setAiAutonomyLevelState(2);
    setSyncQueue([]);
    setConflicts([]);
    setActiveConflictId(null);
    setDashboardConfig(DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b })));
    setDashboardConfigUpdatedAt(null);
    setAlertPreferences({ ...DEFAULT_ALERT_PREFERENCES });
    setDismissedAlertIds([]);
    setOpenRecordId(null);
    setSelectedAreaId(null);
    setSelectedProjectId(null);
    setSearchOpen(false);
    setCaptureOpen(false);
    setCaptureDefaults(null);
    setAssistantOpen(false);
    setSettingsFocusSection(null);
  }, []);

  // Load UID-isolated IndexedDB when user is authenticated; wipe state + close DB handle on signOut
  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      localRepo.close();
      resetInMemoryState();
      setIsLoading(false);
      return;
    }

    if (!profileReady) {
      setIsLoading(true);
      return;
    }

    let active = true;
    setIsLoading(true);
    resetInMemoryState();

    const seedMode = isTestMode ? 'sandbox' : 'empty';

    localRepo.loadOrSeed(user.uid, { seedMode }).then(async (data) => {
      if (!active) return;
      const [hydratedRecords, hydratedVersions, hydratedConflicts] = await Promise.all([
        Promise.all(data.records.map((r) => hydrateRecordFromStorage(r, null))),
        Promise.all(data.versions.map((v) => hydrateVersionFromStorage(v, null))),
        Promise.all(data.conflicts.map((c) => hydrateConflictFromStorage(c, null))),
      ]);
      if (!active) return;
      // Auto-migrate legacy ProjectMilestones into project KnowledgeRecord tasks
      let finalRecords = hydratedRecords;
      let finalSyncQueue = data.syncQueue;
      if (data.milestones.length > 0) {
        const nowIso = new Date().toISOString();
        const existingRecIds = new Set(hydratedRecords.map((r) => r.id));
        const deletedTaskIds = new Set(
          data.syncQueue
            .filter((q) => q.entityType === 'record' && q.operation === 'delete')
            .map((q) => q.entityId)
        );
        const migratedTasks: KnowledgeRecord[] = [];
        const newQueueItems: SyncQueueItem[] = [];
        const projMap = new Map(data.projects.map((p) => [p.id, p]));

        for (const ms of data.milestones) {
          const taskId = `task_ms_${ms.id}`;
          if (!existingRecIds.has(taskId) && !deletedTaskIds.has(taskId)) {
            const proj = projMap.get(ms.projectId);
            const taskRec: KnowledgeRecord = {
              id: taskId,
              recordType: 'tarefa',
              title: ms.title,
              content: ms.description ?? '',
              areaIds: proj?.areaIds ? [...proj.areaIds] : [],
              projectId: ms.projectId,
              objectiveId: null,
              frontName: ms.frontName ?? null,
              status: ms.completed ? 'concluido' : 'ativo',
              epistemicType: 'nao_definido',
              privacyLevel: 'pessoal',
              tags: [],
              sourceUrl: '',
              sourceLabel: '',
              attachments: [],
              linkedRecordIds: [],
              isFlexible: true,
              scheduledDate: ms.targetDate ?? null,
              scheduledTime: null,
              startDate: null,
              endDate: null,
              dueDate: ms.targetDate ?? null,
              order: typeof ms.order === 'number' ? ms.order : null,
              deviceId: data.deviceId,
              version: 1,
              createdAt: ms.createdAt || nowIso,
              updatedAt: ms.updatedAt || nowIso,
              archivedAt: null,
            };
            migratedTasks.push(taskRec);
            newQueueItems.push({
              id: createId('sq'),
              entityType: 'record',
              entityId: taskId,
              operation: 'create',
              baseVersion: 0,
              queuedAt: nowIso,
              deviceId: data.deviceId,
              summary: `Migrado de etapa: ${ms.title.slice(0, 36)}`,
            });
          }
          const delMsQueue: SyncQueueItem = {
            id: createId('sq'),
            entityType: 'milestone',
            entityId: ms.id,
            operation: 'delete',
            baseVersion: 1,
            queuedAt: nowIso,
            deviceId: data.deviceId,
            summary: `Etapa migrada para tarefa: ${ms.title.slice(0, 32)}`,
          };
          newQueueItems.push(delMsQueue);
          await localRepo.deleteMilestone(ms.id, delMsQueue);
        }

        if (migratedTasks.length > 0) {
          await localRepo.saveRecordsBatch(migratedTasks, newQueueItems.filter((q) => q.entityType === 'record'));
          finalRecords = [...migratedTasks, ...hydratedRecords].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          );
        }
        finalSyncQueue = [...newQueueItems, ...data.syncQueue];
      }

      setAreas(data.areas);
      setProjects(data.projects);
      setMilestones([]);
      setRecords(finalRecords);
      setVersions(hydratedVersions);
      setHabits(data.habits);
      setHabitLogs(data.habitLogs);
      setRules(data.rules);
      setExternalRefs(data.externalRefs);
      setRadarItems(data.radarItems);
      setReviews(data.reviews);
      setFinanceSnapshots(data.financeSnapshots);
      setFinanceHookConfig(data.financeHookConfig);
      setAiAutonomyLevelState(data.aiAutonomyLevel);
      setSyncQueue(finalSyncQueue);
      setConflicts(hydratedConflicts);
      setDashboardConfig(data.dashboardConfig);
      setDashboardConfigUpdatedAt(data.dashboardConfigUpdatedAt);
      setAlertPreferences(data.alertPreferences);
      setDismissedAlertIds(data.dismissedAlertIds);
      setVaultMetadata(data.vaultMetadata);
      setVaultAutoLockMinutes(data.vaultAutoLockMinutes);
      setEncryptedGeminiKey(data.encryptedGeminiKey ?? null);
      setDeviceId(data.deviceId);
      setDeviceLabel(data.deviceLabel);
      setStorageEngine(data.storageEngine);
      if (canAccessModule(userProfile, 'inicio')) {
        const finSnap = await loadFinanceBridgeSnapshot(user.uid, isTestMode);
        if (active) {
          setFinanceBridgeSnapshot(finSnap);
        }
      } else {
        setFinanceBridgeSnapshot(null);
      }
      setIsLoading(false);
    });

    return () => {
      active = false;
    };
  }, [authReady, isTestMode, profileReady, user, userProfile, resetInMemoryState]);

  const refreshFinanceBridge = useCallback(async (): Promise<FinanceBridgeSnapshot | null> => {
    if (!user || !canAccessModule(userProfile, 'inicio')) {
      setFinanceBridgeSnapshot(null);
      return null;
    }
    const snap = await loadFinanceBridgeSnapshot(user.uid, isTestMode);
    setFinanceBridgeSnapshot(snap);
    return snap;
  }, [user, userProfile, isTestMode]);

  const prevModuleRef = useRef<ModuleId>(activeModule);
  useEffect(() => {
    const prev = prevModuleRef.current;
    prevModuleRef.current = activeModule;
    if (prev === 'financeiro' && activeModule !== 'financeiro' && canAccessModule(userProfile, 'inicio')) {
      void refreshFinanceBridge();
    }
  }, [activeModule, userProfile, refreshFinanceBridge]);

  const currentFinanceMonthKey = useMemo(
    () => resolveCurrentFinanceMonthKey(financeBridgeSnapshot),
    [financeBridgeSnapshot]
  );

  const getMonthlyFinanceBridgeSummary = useCallback(
    (monthKey: string): FinanceMonthBridgeSummary | null => {
      if (!canAccessModule(userProfile, 'inicio')) return null;
      return getFinanceMonthSummaryFromData(financeBridgeSnapshot, monthKey);
    },
    [userProfile, financeBridgeSnapshot]
  );

  // Synchronize activeModule & browser URL pathname according to user RBAC profile
  useEffect(() => {
    if (!authReady || !user || !profileReady || !userProfile) return;

    const syncFromLocation = () => {
      const pathname = stripAppBase(window.location.pathname);
      if (pathname === '/share-target') {
        if (!canAccessModule(userProfile, 'inicio')) {
          const partnerRoot = toAppPath(
            getDefaultPathForRole(userProfile.role, userProfile.modules)
          );
          if (window.location.pathname !== partnerRoot) {
            window.history.replaceState({}, '', partnerRoot);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }
          setActiveModuleState(getDefaultModuleForRole(userProfile.role, userProfile.modules));
        }
        return;
      }
      const normalized = normalizePathname(pathname);
      if (normalized === '/areas') {
        const canAreas = canAccessModule(userProfile, 'areas');
        const targetAreas = canAreas ? '/perfil?section=areas' : '/perfil?section=grupos';
        setProfileFocusSection(canAreas ? 'areas' : 'grupos');
        setActiveModuleState('perfil');
        const nextUrl = toAppPath(targetAreas);
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.replaceState({}, '', nextUrl);
        }
        return;
      } else if (normalized === '/biblioteca') {
        setAcervoTab('biblioteca');
      } else if (normalized === '/radar') {
        setReviewsRadarTab('radar');
      } else if (normalized === '/revisoes') {
        setReviewsRadarTab('revisoes');
      }
      const requested = pathToModule(pathname);
      const authorized = resolveAuthorizedModule(userProfile, requested);
      setActiveModuleState(authorized);
      const isAuthorizedFinanceSubpath =
        authorized === 'financeiro' &&
        (normalized === '/financeiro' || normalized.startsWith('/financeiro/'));
      const expectedPath = toAppPath(moduleToPath(authorized));
      if (!isAuthorizedFinanceSubpath && window.location.pathname !== expectedPath) {
        window.history.replaceState({}, '', expectedPath);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    };

    syncFromLocation();
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, [authReady, user, profileReady, userProfile]);

  const connectGoogleWorkspace = useCallback(async (): Promise<boolean> => {
    if (!isOnline) {
      notify('Sem conexão com a internet para autenticar com o Google.', 'alert');
      return false;
    }
    const res = await connectWorkspace();
    if (res.ok && res.message) {
      notify(res.message, 'ok');
    } else if (res.cancelled) {
      notify('Conexão com o Google cancelada.', 'neutral');
    } else if (res.message) {
      notify(res.message, 'alert');
    }
    return res.ok;
  }, [isOnline, connectWorkspace, notify]);

  const disconnectGoogleWorkspace = useCallback(async (): Promise<void> => {
    await disconnectWorkspace();
    notify('Conta Google desconectada. Seus vínculos locais permanecem salvos.', 'neutral');
  }, [disconnectWorkspace, notify]);

  const handleGoogleAuthExpired = useCallback(() => {
    markWorkspaceAuthExpired();
    notify('Sessão Google expirada. Reconecte para continuar.', 'alert');
  }, [markWorkspaceAuthExpired, notify]);

  const openVaultModal = useCallback((mode: Exclude<VaultModalMode, null>) => {
    setVaultModalMode(mode);
  }, []);

  const closeVaultModal = useCallback(() => {
    setVaultModalMode(null);
  }, []);

  const openAiActivationModal = useCallback(() => setAiActivationModalOpen(true), []);
  const closeAiActivationModal = useCallback(() => setAiActivationModalOpen(false), []);

  const hydrateAllWithDek = useCallback(
    async (dek: CryptoKey) => {
      const rawRecords =
        storageEngine === 'indexeddb'
          ? await localRepo.getRawRecords().catch(() => records)
          : records;

      // Also seal any sensitive record created while the vault was temporarily locked
      const newlySealedForDisk: KnowledgeRecord[] = [];
      const decryptedRecords = await Promise.all(
        rawRecords.map(async (raw) => {
          if (raw.privacyLevel === 'sensivel' && (!raw.isEncrypted || !raw.encryptedPayload)) {
            const sealed = await sealRecordForStorage(raw, dek);
            newlySealedForDisk.push(sealed);
            return {
              ...raw,
              isEncrypted: true,
              encryptedPayload: sealed.encryptedPayload,
              isLocked: false,
            };
          }
          return hydrateRecordFromStorage(raw, dek);
        })
      );

      if (newlySealedForDisk.length > 0) {
        await localRepo.saveRecordsBatch(newlySealedForDisk);
      }

      const [hydratedVersions, hydratedConflicts] = await Promise.all([
        Promise.all(versions.map((v) => hydrateVersionFromStorage(v, dek))),
        Promise.all(conflicts.map((c) => hydrateConflictFromStorage(c, dek))),
      ]);

      const migrated = migrateLegacyOpportunityRecords(decryptedRecords).records;
      setRecords(migrated.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      setVersions(hydratedVersions);
      setConflicts(hydratedConflicts);
    },
    [storageEngine, records, versions, conflicts]
  );

  const lockVault = useCallback(
    async (message?: string): Promise<void> => {
      vaultDekRef.current = null;
      setIsVaultUnlocked(false);
      const [maskedRecords, maskedVersions, maskedConflicts] = await Promise.all([
        Promise.all(records.map((r) => hydrateRecordFromStorage(r, null))),
        Promise.all(versions.map((v) => hydrateVersionFromStorage(v, null))),
        Promise.all(conflicts.map((c) => hydrateConflictFromStorage(c, null))),
      ]);
      setRecords(maskedRecords);
      setVersions(maskedVersions);
      setConflicts(maskedConflicts);
      if (message) {
        notify(message, 'neutral');
      }
    },
    [records, versions, conflicts, notify]
  );

  // Automatic inactivity lock when vault is unlocked
  useEffect(() => {
    if (!isVaultUnlocked || vaultAutoLockMinutes <= 0) return;
    const timeoutMs = vaultAutoLockMinutes * 60_000;
    let timer = window.setTimeout(() => {
      void lockVault('Cofre trancado automaticamente por inatividade.');
    }, timeoutMs);
    let lastReset = Date.now();
    const bump = () => {
      const now = Date.now();
      if (now - lastReset < 10_000) return;
      lastReset = now;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void lockVault('Cofre trancado automaticamente por inatividade.');
      }, timeoutMs);
    };
    window.addEventListener('pointerdown', bump, { passive: true });
    window.addEventListener('keydown', bump, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', bump);
      window.removeEventListener('keydown', bump);
    };
  }, [isVaultUnlocked, vaultAutoLockMinutes, lockVault]);

  const syncGeminiKeyWithDek = useCallback(
    async (
      dek: CryptoKey,
      currentEnvelope: EncryptedEnvelope | null
    ): Promise<EncryptedEnvelope | null> => {
      const uidScope = user?.uid ?? null;
      if (currentEnvelope) {
        try {
          const decrypted = (await decryptVaultSecret(currentEnvelope, dek)).trim();
          if (decrypted) {
            saveGeminiApiKey(decrypted, uidScope);
          }
        } catch {
          // Keep existing local state if decryption fails
        }
        return currentEnvelope;
      }
      const localPlain = getStoredGeminiApiKey(uidScope).trim();
      if (!localPlain) return null;
      const sealedEnvelope = await encryptVaultSecret(localPlain, dek);
      const nowIso = new Date().toISOString();
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'vault',
        entityId: 'encrypted_gemini_key',
        operation: 'update',
        baseVersion: 0,
        queuedAt: nowIso,
        deviceId,
        summary: 'Chave Gemini cifrada no cofre para sincronização',
      };
      await Promise.all([
        localRepo.saveEncryptedGeminiKey(sealedEnvelope),
        localRepo.appendSyncQueue(queueItem),
      ]);
      setEncryptedGeminiKey(sealedEnvelope);
      setSyncQueue((prev) => [queueItem, ...prev]);
      return sealedEnvelope;
    },
    [deviceId, user?.uid]
  );

  const initializeVault = useCallback(
    async (
      masterPassword: string
    ): Promise<{ recoveryKeyFormatted: string; sealedCount: number }> => {
      const nowIso = new Date().toISOString();
      const { metadata, recoveryKeyFormatted, dek } = await setupVault(masterPassword, { nowIso });
      vaultDekRef.current = dek;

      const sensitiveRecords = records.filter((r) => r.privacyLevel === 'sensivel');
      const sensitiveIds = new Set(sensitiveRecords.map((r) => r.id));

      const sealedRecords = await Promise.all(
        sensitiveRecords.map((rec) => sealRecordForStorage(rec, dek))
      );
      const sealedById = new Map(sealedRecords.map((s) => [s.id, s]));

      const targetVersions = versions.filter(
        (v) => v.snapshot.privacyLevel === 'sensivel' || sensitiveIds.has(v.recordId)
      );
      const sealedVersions = await Promise.all(
        targetVersions.map((v) =>
          sealVersionForStorage(
            { ...v, snapshot: { ...v.snapshot, privacyLevel: 'sensivel' } },
            dek
          )
        )
      );
      const sealedVerById = new Map(sealedVersions.map((v) => [v.id, v]));

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'vault',
        entityId: 'vault_metadata',
        operation: 'create',
        baseVersion: 0,
        queuedAt: nowIso,
        deviceId,
        summary: 'Cofre criptográfico ativado',
      };

      await Promise.all([
        localRepo.saveVaultMetadata(metadata),
        localRepo.saveRecordsBatch(sealedRecords),
        localRepo.saveVersionsBatch(sealedVersions),
        localRepo.appendSyncQueue(queueItem),
      ]);

      setVaultMetadata(metadata);
      setIsVaultUnlocked(true);
      setRecords((prev) =>
        prev.map((r) => {
          const sealed = sealedById.get(r.id);
          if (!sealed) return r;
          return {
            ...r,
            isEncrypted: true,
            encryptedPayload: sealed.encryptedPayload,
            isLocked: false,
          };
        })
      );
      setVersions((prev) =>
        prev.map((v) => {
          const sealed = sealedVerById.get(v.id);
          if (!sealed) return v;
          return {
            ...v,
            snapshot: {
              ...v.snapshot,
              isEncrypted: true,
              encryptedPayload: sealed.snapshot.encryptedPayload,
            },
          };
        })
      );
      setSyncQueue((prev) => [queueItem, ...prev]);

      await syncGeminiKeyWithDek(dek, encryptedGeminiKey);

      return { recoveryKeyFormatted, sealedCount: sealedRecords.length };
    },
    [records, versions, deviceId, encryptedGeminiKey, syncGeminiKeyWithDek]
  );

  const unlockVault = useCallback(
    async (masterPassword: string): Promise<void> => {
      if (!vaultMetadata) throw new Error('O cofre ainda não foi configurado.');
      const dek = await unlockVaultWithPassword(masterPassword, vaultMetadata);
      vaultDekRef.current = dek;
      setIsVaultUnlocked(true);
      await hydrateAllWithDek(dek);
      await syncGeminiKeyWithDek(dek, encryptedGeminiKey);
      notify('Cofre desbloqueado nesta sessão.', 'ok');
    },
    [vaultMetadata, hydrateAllWithDek, encryptedGeminiKey, syncGeminiKeyWithDek, notify]
  );

  const recoverVaultPassword = useCallback(
    async (recoveryKey: string, newPassword: string): Promise<void> => {
      if (!vaultMetadata) throw new Error('O cofre ainda não foi configurado.');
      const { metadata, dek } = await resetPasswordWithRecoveryKey(
        recoveryKey,
        newPassword,
        vaultMetadata
      );
      const nowIso = new Date().toISOString();
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'vault',
        entityId: 'vault_metadata',
        operation: 'update',
        baseVersion: 0,
        queuedAt: nowIso,
        deviceId,
        summary: 'Senha-mestra do cofre redefinida',
      };
      await Promise.all([
        localRepo.saveVaultMetadata(metadata),
        localRepo.appendSyncQueue(queueItem),
      ]);
      vaultDekRef.current = dek;
      setVaultMetadata(metadata);
      setSyncQueue((prev) => [queueItem, ...prev]);
      setIsVaultUnlocked(true);
      await hydrateAllWithDek(dek);
      await syncGeminiKeyWithDek(dek, encryptedGeminiKey);
      notify('Senha-mestra redefinida e cofre desbloqueado.', 'ok');
    },
    [vaultMetadata, deviceId, hydrateAllWithDek, encryptedGeminiKey, syncGeminiKeyWithDek, notify]
  );

  const changeMasterPassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<void> => {
      if (!vaultMetadata) throw new Error('O cofre ainda não foi configurado.');
      const { metadata, dek } = await changeVaultPassword(
        currentPassword,
        newPassword,
        vaultMetadata
      );
      await localRepo.saveVaultMetadata(metadata);
      vaultDekRef.current = dek;
      setVaultMetadata(metadata);
      setIsVaultUnlocked(true);
      notify('Senha-mestra atualizada com sucesso.', 'ok');
    },
    [vaultMetadata, notify]
  );

  const rotateRecoveryKey = useCallback(
    async (currentPassword: string): Promise<string> => {
      if (!vaultMetadata) throw new Error('O cofre ainda não foi configurado.');
      const { metadata, recoveryKeyFormatted, dek } = await regenerateRecoveryKey(
        currentPassword,
        vaultMetadata
      );
      await localRepo.saveVaultMetadata(metadata);
      vaultDekRef.current = dek;
      setVaultMetadata(metadata);
      setIsVaultUnlocked(true);
      notify('Nova chave de recuperação gerada. A chave anterior foi invalidada.', 'ok');
      return recoveryKeyFormatted;
    },
    [vaultMetadata, notify]
  );

  const updateVaultAutoLock = useCallback(
    async (minutes: number): Promise<void> => {
      const clamped = minutes <= 0 ? 0 : Math.min(240, Math.round(minutes));
      setVaultAutoLockMinutes(clamped);
      await localRepo.saveVaultAutoLockMinutes(clamped);
    },
    []
  );

  const syncEncryptedGeminiKey = useCallback(
    async (
      plainKey: string | null
    ): Promise<'cloud_encrypted' | 'local_only' | 'removed'> => {
      const clean = (plainKey ?? '').trim();
      const nowIso = new Date().toISOString();
      if (!clean) {
        const queueItem: SyncQueueItem = {
          id: createId('sq'),
          entityType: 'vault',
          entityId: 'encrypted_gemini_key',
          operation: 'delete',
          baseVersion: 0,
          queuedAt: nowIso,
          deviceId,
          summary: 'Chave Gemini removida da nuvem',
        };
        await Promise.all([
          localRepo.saveEncryptedGeminiKey(null),
          localRepo.appendSyncQueue(queueItem),
        ]);
        setEncryptedGeminiKey(null);
        setSyncQueue((prev) => [queueItem, ...prev]);
        return 'removed';
      }

      const dek = vaultDekRef.current;
      if (!dek) {
        return 'local_only';
      }

      const sealedEnvelope = await encryptVaultSecret(clean, dek);
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'vault',
        entityId: 'encrypted_gemini_key',
        operation: 'update',
        baseVersion: 0,
        queuedAt: nowIso,
        deviceId,
        summary: 'Chave Gemini cifrada atualizada',
      };
      await Promise.all([
        localRepo.saveEncryptedGeminiKey(sealedEnvelope),
        localRepo.appendSyncQueue(queueItem),
      ]);
      setEncryptedGeminiKey(sealedEnvelope);
      setSyncQueue((prev) => [queueItem, ...prev]);
      return 'cloud_encrypted';
    },
    [deviceId]
  );

  const applyCloudVaultAndGeminiConfig = useCallback(
    async (remote: {
      vaultMetadata: VaultMetadata | null;
      encryptedGeminiKey: EncryptedEnvelope | null;
    }): Promise<{
      vaultMetadataToPush: VaultMetadata | null;
      encryptedGeminiKeyToPush: EncryptedEnvelope | null;
    }> => {
      const hasPendingVaultMeta = syncQueue.some(
        (q) => q.entityType === 'vault' && q.entityId === 'vault_metadata'
      );
      const hasPendingGeminiKey = syncQueue.some(
        (q) => q.entityType === 'vault' && q.entityId === 'encrypted_gemini_key'
      );

      let nextVaultMetadata = vaultMetadata;
      if (
        !hasPendingVaultMeta &&
        remote.vaultMetadata &&
        (!vaultMetadata || remote.vaultMetadata.updatedAt > vaultMetadata.updatedAt)
      ) {
        nextVaultMetadata = remote.vaultMetadata;
        await localRepo.saveVaultMetadata(remote.vaultMetadata);
        setVaultMetadata(remote.vaultMetadata);
      }

      let nextEncryptedGeminiKey = encryptedGeminiKey;
      if (!hasPendingGeminiKey) {
        if (remote.encryptedGeminiKey) {
          const sameCipher =
            encryptedGeminiKey &&
            encryptedGeminiKey.iv === remote.encryptedGeminiKey.iv &&
            encryptedGeminiKey.ciphertext === remote.encryptedGeminiKey.ciphertext;
          if (!sameCipher) {
            await localRepo.saveEncryptedGeminiKey(remote.encryptedGeminiKey);
            setEncryptedGeminiKey(remote.encryptedGeminiKey);
          }
          nextEncryptedGeminiKey = remote.encryptedGeminiKey;
          const dek = vaultDekRef.current;
          if (dek) {
            try {
              const plain = (await decryptVaultSecret(remote.encryptedGeminiKey, dek)).trim();
              if (plain) {
                saveGeminiApiKey(plain, user?.uid ?? null);
              }
            } catch {
              // Keep current local key if DEK doesn't match
            }
          }
        } else if (encryptedGeminiKey !== null) {
          await localRepo.saveEncryptedGeminiKey(null);
          setEncryptedGeminiKey(null);
          clearGeminiApiKey(user?.uid ?? null);
          nextEncryptedGeminiKey = null;
        }
      }

      return {
        vaultMetadataToPush: nextVaultMetadata ?? null,
        encryptedGeminiKeyToPush: nextEncryptedGeminiKey ?? null,
      };
    },
    [encryptedGeminiKey, syncQueue, user?.uid, vaultMetadata]
  );

  const updateDeviceLabel = useCallback(
    async (label: string): Promise<void> => {
      const clean = label.trim() || 'Este dispositivo';
      setDeviceLabel(clean);
      await localRepo.saveDeviceLabel(clean);
      notify('Nome do dispositivo atualizado.', 'ok');
    },
    [notify]
  );

  const setTheme = useCallback((pref: ThemePreference) => {
    setThemeState(pref);
    try {
      localStorage.setItem(THEME_KEY, pref);
    } catch {
      // ignore
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  }, [resolvedTheme, setTheme]);

  const navigateToModule = useCallback(
    (module: ModuleId) => {
      let normalizedModule: ModuleId = module;
      if (module === 'objetivos') {
        normalizedModule = 'projetos';
      } else if (module === 'areas') {
        setProfileFocusSection('areas');
        normalizedModule = 'perfil';
      } else if (module === 'biblioteca') {
        setAcervoTab('biblioteca');
        normalizedModule = 'acervo';
      } else if (module === 'radar' || module === 'revisoes') {
        setReviewsRadarTab(module);
        normalizedModule = 'revisoes_radar';
      }
      const target = userProfile
        ? resolveAuthorizedModule(userProfile, normalizedModule)
        : normalizedModule;
      setActiveModuleState(target);
      const nextPath = toAppPath(moduleToPath(target));
      if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
      if (target !== 'perfil' && target !== 'acervo') setSelectedAreaId(null);
      if (target !== 'projetos') {
        setSelectedProjectId(null);
      }
      scrollToTop();
    },
    [userProfile]
  );

  const setActiveModule = useCallback(
    (module: ModuleId) => {
      navigateToModule(module);
    },
    [navigateToModule]
  );

  const openIntegrations = useCallback(
    (tab: IntegrationsTabId = 'calendar') => {
      if (userProfile && !canAccessModule(userProfile, 'integracoes')) {
        navigateToModule(getDefaultModuleForRole(userProfile.role, userProfile.modules));
        return;
      }
      setIntegrationsTab(tab);
      navigateToModule('integracoes');
    },
    [userProfile, navigateToModule]
  );

  const openProjectWorkspace = useCallback(
    (projectId: string) => {
      if (userProfile && !canAccessModule(userProfile, 'projetos')) {
        navigateToModule(getDefaultModuleForRole(userProfile.role, userProfile.modules));
        return;
      }
      setSelectedProjectId(projectId);
      navigateToModule('projetos');
      scrollToTop();
    },
    [userProfile, navigateToModule]
  );

  const openAreaDetail = useCallback(
    (areaId: string) => {
      if (userProfile && !canAccessModule(userProfile, 'acervo')) {
        navigateToModule(getDefaultModuleForRole(userProfile.role, userProfile.modules));
        return;
      }
      setProfileFocusSection('areas');
      setSelectedAreaId(areaId);
      navigateToModule('perfil');
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', toAppPath('/perfil?section=areas'));
      }
      scrollToTop();
    },
    [userProfile, navigateToModule]
  );

  const openQuickCapture = useCallback(
    (defaults?: QuickCaptureDefaults) => {
      if (userProfile && !canAccessModule(userProfile, 'entrada')) return;
      setCaptureDefaults(defaults ?? null);
      setCaptureOpen(true);
    },
    [userProfile]
  );

  const closeQuickCapture = useCallback(() => {
    setCaptureOpen(false);
    setCaptureDefaults(null);
  }, []);

  const createRecord = useCallback(
    async (input: CreateRecordInput): Promise<KnowledgeRecord> => {
      const now = new Date().toISOString();
      const title = deriveTitleFromCapture(
        input.title ?? '',
        input.content ?? '',
        input.sourceUrl ?? ''
      );
      const rawRecordType = input.recordType ?? 'entrada';
      const recordType = normalizeRecordType(rawRecordType);
      const privacyLevel = input.privacyLevel ?? 'pessoal';
      const startDate = input.startDate ?? null;
      const endDate = input.endDate ?? null;
      const scheduledDate = input.scheduledDate ?? startDate ?? null;
      const baseRecord: KnowledgeRecord = {
        id: createId('rec'),
        recordType,
        title,
        content: (input.content ?? '').trim(),
        areaIds: input.areaIds ?? [],
        projectId: input.projectId ?? null,
        objectiveId: input.objectiveId ?? null,
        frontName: input.frontName ?? null,
        status: input.status ?? 'ativo',
        epistemicType: input.epistemicType ?? 'nao_definido',
        privacyLevel,
        tags: input.tags ?? [],
        sourceUrl: (input.sourceUrl ?? '').trim(),
        sourceLabel: (input.sourceLabel ?? '').trim(),
        attachments: input.attachments ?? [],
        linkedRecordIds: input.linkedRecordIds
          ? Array.from(new Set(input.linkedRecordIds))
          : [],
        isFlexible: input.isFlexible ?? rawRecordType !== 'compromisso',
        scheduledDate,
        scheduledTime: input.scheduledTime ?? null,
        startDate,
        endDate,
        dueDate: input.dueDate ?? null,
        order: input.order ?? null,
        isFavorite: Boolean(input.isFavorite),
        deviceId,
        version: 1,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };

      const dek = vaultDekRef.current;
      const sealedForDisk = await sealRecordForStorage(baseRecord, dek);
      const inMemoryRecord: KnowledgeRecord = sealedForDisk.isEncrypted
        ? {
            ...baseRecord,
            isEncrypted: true,
            encryptedPayload: sealedForDisk.encryptedPayload,
            isLocked: false,
          }
        : { ...baseRecord, isEncrypted: false, encryptedPayload: null, isLocked: false };

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: baseRecord.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
        deviceId,
        summary:
          privacyLevel === 'sensivel'
            ? 'Novo registro sensível'
            : `Criado: ${baseRecord.title.slice(0, 48)}`,
      };
      setRecords((prev) => [inMemoryRecord, ...prev]);
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveRecord(sealedForDisk, queueItem);
      notify('Salvo', 'ok', { durationMs: 2000 });
      return inMemoryRecord;
    },
    [deviceId, notify]
  );

  const updateRecord = useCallback(
    async (id: string, patch: UpdateRecordPatch, reason = 'Edição manual'): Promise<void> => {
      const current = records.find((r) => r.id === id);
      if (!current) return;
      if (current.isLocked) {
        setVaultModalMode('unlock');
        notify('Desbloqueie o cofre para editar este registro sensível.', 'alert');
        return;
      }
      const now = new Date().toISOString();
      const dek = vaultDekRef.current;

      const rawSnapshot = createVersionSnapshot(current, reason, createId('ver'), now);
      const sealedSnapshot = await sealVersionForStorage(rawSnapshot, dek);
      const inMemorySnapshot: RecordVersion = sealedSnapshot.snapshot.isEncrypted
        ? {
            ...rawSnapshot,
            snapshot: {
              ...rawSnapshot.snapshot,
              isEncrypted: true,
              encryptedPayload: sealedSnapshot.snapshot.encryptedPayload,
            },
          }
        : rawSnapshot;

      const nextStatus = patch.status ?? current.status;
      const nextRecordType =
        patch.recordType !== undefined
          ? normalizeRecordType(patch.recordType)
          : normalizeRecordType(current.recordType);
      const updatedBase: KnowledgeRecord = {
        ...current,
        ...patch,
        recordType: nextRecordType,
        title: patch.title !== undefined ? patch.title.trim() || current.title : current.title,
        content: patch.content !== undefined ? patch.content.trim() : current.content,
        sourceUrl: patch.sourceUrl !== undefined ? patch.sourceUrl.trim() : current.sourceUrl,
        sourceLabel: patch.sourceLabel !== undefined ? patch.sourceLabel.trim() : current.sourceLabel,
        archivedAt:
          nextStatus === 'arquivado'
            ? current.archivedAt ?? now
            : patch.status !== undefined
              ? null
              : current.archivedAt,
        deviceId,
        version: current.version + 1,
        updatedAt: now,
      };

      const sealedForDisk = await sealRecordForStorage(updatedBase, dek);
      const inMemoryUpdated: KnowledgeRecord = sealedForDisk.isEncrypted
        ? {
            ...updatedBase,
            isEncrypted: true,
            encryptedPayload: sealedForDisk.encryptedPayload,
            isLocked: false,
          }
        : {
            ...updatedBase,
            isEncrypted: false,
            encryptedPayload: null,
            isLocked: false,
          };

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: id,
        operation: 'update',
        baseVersion: current.version,
        queuedAt: now,
        deviceId,
        summary:
          updatedBase.privacyLevel === 'sensivel'
            ? `Registro sensível · v${updatedBase.version}`
            : `${reason}: ${updatedBase.title.slice(0, 42)}`,
      };
      setRecords((prev) =>
        prev
          .map((r) => (r.id === id ? inMemoryUpdated : r))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setVersions((prev) => [inMemorySnapshot, ...prev]);
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveRecord(sealedForDisk, queueItem, sealedSnapshot);
      const isStatusOnly = patch.status !== undefined && Object.keys(patch).length === 1;
      if (!isStatusOnly) {
        notify('Salvo', 'ok', { durationMs: 2000 });
      }
    },
    [records, deviceId, notify]
  );

  const reorderRoutineTask = useCallback(
    async (id: string, direction: 'up' | 'down', orderedIds: string[]): Promise<void> => {
      const idx = orderedIds.indexOf(id);
      if (idx === -1) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= orderedIds.length) return;

      const reorderedIds = [...orderedIds];
      const temp = reorderedIds[idx];
      reorderedIds[idx] = reorderedIds[swapIdx];
      reorderedIds[swapIdx] = temp;

      const now = new Date().toISOString();
      const dek = vaultDekRef.current;
      const recordById = new Map(records.map((r) => [r.id, r]));

      const updatedInMemory: KnowledgeRecord[] = [];
      const queueItems: SyncQueueItem[] = [];

      for (let i = 0; i < reorderedIds.length; i += 1) {
        const rec = recordById.get(reorderedIds[i]);
        if (!rec || rec.isLocked) continue;
        const nextOrder = i + 1;
        if (rec.order === nextOrder && rec.id !== id && rec.id !== reorderedIds[idx]) continue;
        const nextRec: KnowledgeRecord = {
          ...rec,
          order: nextOrder,
          deviceId,
          version: rec.version + 1,
          updatedAt: now,
        };
        updatedInMemory.push(nextRec);
        queueItems.push({
          id: createId('sq'),
          entityType: 'record',
          entityId: nextRec.id,
          operation: 'update',
          baseVersion: rec.version,
          queuedAt: now,
          deviceId,
          summary: `Ordem atualizada: ${nextRec.title.slice(0, 36)}`,
        });
      }

      if (updatedInMemory.length === 0) return;

      const sealedForDisk = await Promise.all(
        updatedInMemory.map((r) => sealRecordForStorage(r, dek))
      );
      const updatedMap = new Map(updatedInMemory.map((r) => [r.id, r]));
      setRecords((prev) => prev.map((r) => updatedMap.get(r.id) ?? r));
      setSyncQueue((prev) => [...queueItems, ...prev]);
      await localRepo.saveRecordsBatch(sealedForDisk, queueItems);
    },
    [records, deviceId]
  );

  const restoreRecordVersion = useCallback(
    async (recordId: string, versionId: string): Promise<void> => {
      const current = records.find((r) => r.id === recordId);
      const target = versions.find((v) => v.id === versionId && v.recordId === recordId);
      if (!current || !target) return;
      if (current.isLocked || (target.snapshot.isEncrypted && !vaultDekRef.current)) {
        setVaultModalMode('unlock');
        notify('Desbloqueie o cofre para restaurar versões de registros sensíveis.', 'alert');
        return;
      }

      const now = new Date().toISOString();
      const dek = vaultDekRef.current;
      const rawBackup = createVersionSnapshot(
        current,
        `Antes de restaurar v${target.version}`,
        createId('ver'),
        now
      );
      const sealedBackup = await sealVersionForStorage(rawBackup, dek);
      const inMemoryBackup: RecordVersion = sealedBackup.snapshot.isEncrypted
        ? {
            ...rawBackup,
            snapshot: {
              ...rawBackup.snapshot,
              isEncrypted: true,
              encryptedPayload: sealedBackup.snapshot.encryptedPayload,
            },
          }
        : rawBackup;

      const restoredBase: KnowledgeRecord = {
        ...applyVersionRestore(current, target, now),
        deviceId,
      };
      const sealedRestored = await sealRecordForStorage(restoredBase, dek);
      const inMemoryRestored: KnowledgeRecord = sealedRestored.isEncrypted
        ? {
            ...restoredBase,
            isEncrypted: true,
            encryptedPayload: sealedRestored.encryptedPayload,
            isLocked: false,
          }
        : {
            ...restoredBase,
            isEncrypted: false,
            encryptedPayload: null,
            isLocked: false,
          };

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: recordId,
        operation: 'update',
        baseVersion: current.version,
        queuedAt: now,
        deviceId,
        summary: `Versão v${target.version} restaurada`,
      };
      setRecords((prev) =>
        prev
          .map((r) => (r.id === recordId ? inMemoryRestored : r))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setVersions((prev) => [inMemoryBackup, ...prev]);
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveRecord(sealedRestored, queueItem, sealedBackup);
      notify(`Versão v${target.version} restaurada como v${restoredBase.version}.`, 'ok');
    },
    [records, versions, deviceId, notify]
  );

  const archiveRecord = useCallback(
    async (id: string, archived: boolean): Promise<void> => {
      await updateRecord(
        id,
        { status: archived ? 'arquivado' : 'ativo' },
        archived ? 'Registro arquivado' : 'Registro restaurado do arquivo'
      );
      notify(archived ? 'Registro arquivado.' : 'Registro reativado.', 'neutral');
    },
    [updateRecord, notify]
  );

  const deleteRecord = useCallback(
    async (id: string): Promise<void> => {
      const current = records.find((r) => r.id === id && !r.deletedAt);
      if (!current) return;
      const now = new Date().toISOString();
      const deletedAt = Date.now();
      const dek = vaultDekRef.current;

      const tombstonedBase: KnowledgeRecord = {
        ...current,
        deletedAt,
        deviceId,
        version: current.version + 1,
        updatedAt: now,
      };
      const sealedTombstone = await sealRecordForStorage(tombstonedBase, dek);
      const inMemoryTombstone: KnowledgeRecord = sealedTombstone.isEncrypted
        ? {
            ...tombstonedBase,
            isEncrypted: true,
            encryptedPayload: sealedTombstone.encryptedPayload,
            isLocked: Boolean(current.isLocked),
          }
        : { ...tombstonedBase, isEncrypted: false, encryptedPayload: null, isLocked: false };

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: id,
        operation: 'update',
        baseVersion: current.version,
        queuedAt: now,
        deviceId,
        summary:
          current.privacyLevel === 'sensivel'
            ? 'Registro sensível excluído'
            : `Excluído: ${current.title.slice(0, 42)}`,
      };

      const affectedLinks = records.filter(
        (r) => r.id !== id && !r.deletedAt && r.linkedRecordIds.includes(id)
      );
      const updatedLinkRecords: KnowledgeRecord[] = [];
      const linkQueueItems: SyncQueueItem[] = [];
      for (const linked of affectedLinks) {
        if (linked.isLocked) continue;
        const nextLinked: KnowledgeRecord = {
          ...linked,
          linkedRecordIds: linked.linkedRecordIds.filter((lid) => lid !== id),
          deviceId,
          version: linked.version + 1,
          updatedAt: now,
        };
        updatedLinkRecords.push(nextLinked);
        linkQueueItems.push({
          id: createId('sq'),
          entityType: 'record',
          entityId: nextLinked.id,
          operation: 'update',
          baseVersion: linked.version,
          queuedAt: now,
          deviceId,
          summary: `Vínculo removido: ${nextLinked.title.slice(0, 34)}`,
        });
      }
      const updatedLinkMap = new Map(updatedLinkRecords.map((r) => [r.id, r]));

      setRecords((prev) =>
        prev.map((r) => {
          if (r.id === id) return inMemoryTombstone;
          const unlinked = updatedLinkMap.get(r.id);
          if (unlinked) return unlinked;
          return r.linkedRecordIds.includes(id)
            ? { ...r, linkedRecordIds: r.linkedRecordIds.filter((lid) => lid !== id) }
            : r;
        })
      );
      setConflicts((prev) => prev.filter((c) => c.recordId !== id));
      const affectedRefs = externalRefs.filter((ref) => !ref.deletedAt && ref.recordId === id);
      if (affectedRefs.length > 0) {
        const unlinkedRefs = affectedRefs.map((ref) => ({
          ...ref,
          recordId: null,
          updatedAt: now,
        }));
        setExternalRefs((prev) =>
          prev.map((ref) => (ref.recordId === id ? { ...ref, recordId: null, updatedAt: now } : ref))
        );
        await localRepo.saveExternalRefsBatch(unlinkedRefs);
      }
      if (openRecordId === id) setOpenRecordId(null);
      setSyncQueue((prev) => [queueItem, ...linkQueueItems, ...prev]);

      await localRepo.saveRecord(sealedTombstone, queueItem);
      if (updatedLinkRecords.length > 0) {
        const sealedLinks = await Promise.all(
          updatedLinkRecords.map((r) => sealRecordForStorage(r, dek))
        );
        await localRepo.saveRecordsBatch(sealedLinks, linkQueueItems);
      }
      notify('Registro excluído.', 'neutral');
    },
    [records, externalRefs, openRecordId, deviceId, notify]
  );

  const toggleRecordLink = useCallback(
    async (sourceId: string, targetId: string): Promise<void> => {
      if (sourceId === targetId) return;
      const source = records.find((r) => r.id === sourceId);
      const target = records.find((r) => r.id === targetId);
      if (!source || !target) return;

      const isLinked = source.linkedRecordIds.includes(targetId);
      const now = new Date().toISOString();
      const dek = vaultDekRef.current;

      const updatedSource: KnowledgeRecord = {
        ...source,
        linkedRecordIds: isLinked
          ? source.linkedRecordIds.filter((x) => x !== targetId)
          : [...source.linkedRecordIds, targetId],
        updatedAt: now,
      };
      const updatedTarget: KnowledgeRecord = {
        ...target,
        linkedRecordIds: isLinked
          ? target.linkedRecordIds.filter((x) => x !== sourceId)
          : Array.from(new Set([...target.linkedRecordIds, sourceId])),
        updatedAt: now,
      };

      const [sealedSource, sealedTarget] = await Promise.all([
        sealRecordForStorage(updatedSource, dek),
        sealRecordForStorage(updatedTarget, dek),
      ]);

      const q1: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: sourceId,
        operation: 'update',
        baseVersion: source.version,
        queuedAt: now,
        deviceId,
        summary: isLinked ? 'Vínculo removido' : 'Vínculo adicionado',
      };
      const q2: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: targetId,
        operation: 'update',
        baseVersion: target.version,
        queuedAt: now,
        deviceId,
        summary: isLinked ? 'Vínculo removido' : 'Vínculo adicionado',
      };
      setRecords((prev) =>
        prev.map((r) => (r.id === sourceId ? updatedSource : r.id === targetId ? updatedTarget : r))
      );
      setSyncQueue((prev) => [q1, q2, ...prev]);
      await Promise.all([
        localRepo.saveRecord(sealedSource, q1),
        localRepo.saveRecord(sealedTarget, q2),
      ]);
      notify(isLinked ? 'Vínculo removido.' : 'Registros vinculados.', 'ok');
    },
    [records, deviceId, notify]
  );

  const createArea = useCallback(
    async (input: CreateAreaInput): Promise<LifeArea> => {
      const now = new Date().toISOString();
      const maxOrder = areas.filter((a) => !a.deletedAt).reduce((acc, a) => Math.max(acc, a.order), 0);
      const area: LifeArea = {
        id: createId('area'),
        name: input.name.trim(),
        description: input.description.trim(),
        icon: input.icon,
        order: maxOrder + 1,
        isFavorite: Boolean(input.isFavorite),
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'area',
        entityId: area.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
        deviceId,
      };
      setAreas((prev) => [...prev, area].sort((a, b) => a.order - b.order));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveArea(area, queueItem);
      notify(`Área "${area.name}" criada.`, 'ok');
      return area;
    },
    [areas, deviceId, notify]
  );

  const updateArea = useCallback(
    async (
      id: string,
      patch: Partial<CreateAreaInput> & { archived?: boolean }
    ): Promise<void> => {
      const current = areas.find((a) => a.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const updated: LifeArea = {
        ...current,
        ...patch,
        name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        description:
          patch.description !== undefined ? patch.description.trim() : current.description,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'area',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setAreas((prev) => prev.map((a) => (a.id === id ? updated : a)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveArea(updated, queueItem);
      notify('Área atualizada.', 'ok');
    },
    [areas, deviceId, notify]
  );

  const reorderArea = useCallback(
    async (id: string, direction: 'up' | 'down', orderedIds?: string[]): Promise<void> => {
      const sorted = [...areas].sort((a, b) => a.order - b.order);
      const activeList = sorted.filter((a) => !a.archived);
      const sourceIds =
        orderedIds && orderedIds.length > 0 ? orderedIds : activeList.map((a) => a.id);
      const idx = sourceIds.indexOf(id);
      if (idx === -1) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sourceIds.length) return;

      const reorderedIds = [...sourceIds];
      const temp = reorderedIds[idx];
      reorderedIds[idx] = reorderedIds[swapIdx];
      reorderedIds[swapIdx] = temp;

      const areaById = new Map(activeList.map((a) => [a.id, a]));
      const now = new Date().toISOString();
      const updatedActive: LifeArea[] = [];
      const queueItems: SyncQueueItem[] = [];

      reorderedIds.forEach((aid, i) => {
        const area = areaById.get(aid);
        if (!area) return;
        const nextArea: LifeArea = { ...area, order: i + 1, updatedAt: now };
        updatedActive.push(nextArea);
        queueItems.push({
          id: createId('sq'),
          entityType: 'area',
          entityId: nextArea.id,
          operation: 'update',
          baseVersion: 1,
          queuedAt: now,
          deviceId,
        });
      });

      const archivedList = sorted.filter((a) => a.archived);
      setAreas([...updatedActive, ...archivedList]);
      setSyncQueue((prev) => [...queueItems, ...prev]);
      await localRepo.saveAreasBatch(updatedActive, queueItems);
    },
    [areas, deviceId]
  );

  const toggleFavoriteArea = useCallback(
    async (id: string): Promise<void> => {
      const current = areas.find((a) => a.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const nextFav = !Boolean(current.isFavorite);
      const updated: LifeArea = { ...current, isFavorite: nextFav, updatedAt: now };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'area',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setAreas((prev) => prev.map((a) => (a.id === id ? updated : a)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveArea(updated, queueItem);
      if (!nextFav && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('anotai-featured-remove', { detail: { kind: 'area', id } })
        );
      }
      notify(nextFav ? 'Área fixada nos favoritos.' : 'Área removida dos favoritos.', 'ok');
    },
    [areas, deviceId, notify]
  );

  const createProject = useCallback(
    async (input: CreateProjectInput): Promise<Project> => {
      const now = new Date().toISOString();
      const maxOrder = projects
        .filter((p) => !p.deletedAt)
        .reduce((acc, p) => Math.max(acc, p.order ?? 0), 0);
      const starred = Boolean(input.isFavorite ?? input.isFeatured);
      const project: Project = {
        id: createId('proj'),
        name: input.name.trim(),
        purpose: input.purpose.trim(),
        areaIds: input.areaIds,
        objectiveId: input.objectiveId ?? null,
        horizon: input.horizon ?? (input.mode === 'continuo' ? 'continuo' : 'medio'),
        targetDate: input.targetDate || null,
        progressMode: input.progressMode ?? 'auto',
        manualProgress: Math.max(0, Math.min(100, Math.round(input.manualProgress ?? 0))),
        indicatorLabel: (input.indicatorLabel ?? '').trim(),
        order: input.order ?? maxOrder + 1,
        mode: input.horizon === 'continuo' ? 'continuo' : input.mode,
        status: input.status,
        nextAction: (input.nextAction ?? '').trim(),
        fronts: input.fronts.map((f) => f.trim()).filter(Boolean),
        isFeatured: starred,
        isFavorite: starred,
        requiresEpistemicTag: Boolean(input.requiresEpistemicTag),
        ...(input.sharedScope !== undefined ? { sharedScope: input.sharedScope } : {}),
        ...(input.sharedSpaceId !== undefined ? { sharedSpaceId: input.sharedSpaceId } : {}),
        ...(input.sharedSpaceName !== undefined ? { sharedSpaceName: input.sharedSpaceName } : {}),
        ...(input.sharedSpaceType !== undefined ? { sharedSpaceType: input.sharedSpaceType } : {}),
        createdAt: now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'project',
        entityId: project.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
        deviceId,
      };
      setProjects((prev) => [project, ...prev]);
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveProject(project, queueItem);
      notify('Salvo', 'ok', { durationMs: 2000 });
      return project;
    },
    [projects, deviceId, notify]
  );

  const updateProject = useCallback(
    async (id: string, patch: Partial<CreateProjectInput>): Promise<void> => {
      const current = projects.find((p) => p.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const wasStarred = Boolean(current.isFavorite || current.isFeatured);
      const nextStarred =
        patch.isFavorite !== undefined
          ? Boolean(patch.isFavorite)
          : patch.isFeatured !== undefined
            ? Boolean(patch.isFeatured)
            : wasStarred;
      const nextHorizon = patch.horizon ?? current.horizon;
      const updated: Project = {
        ...current,
        ...patch,
        name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        purpose: patch.purpose !== undefined ? patch.purpose.trim() : current.purpose,
        nextAction: patch.nextAction !== undefined ? patch.nextAction.trim() : current.nextAction,
        horizon: nextHorizon,
        targetDate: patch.targetDate !== undefined ? patch.targetDate : current.targetDate ?? null,
        progressMode: patch.progressMode ?? current.progressMode ?? 'auto',
        manualProgress:
          patch.manualProgress !== undefined
            ? Math.max(0, Math.min(100, Math.round(patch.manualProgress)))
            : current.manualProgress ?? 0,
        indicatorLabel:
          patch.indicatorLabel !== undefined
            ? patch.indicatorLabel.trim()
            : current.indicatorLabel ?? '',
        fronts:
          patch.fronts !== undefined
            ? patch.fronts.map((f) => f.trim()).filter(Boolean)
            : current.fronts,
        isFeatured: nextStarred,
        isFavorite: nextStarred,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'project',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveProject(updated, queueItem);
      if (wasStarred && !nextStarred && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('anotai-featured-remove', { detail: { kind: 'project', id } })
        );
      }
      notify('Salvo', 'ok', { durationMs: 2000 });
    },
    [projects, deviceId, notify]
  );

  const reorderProject = useCallback(
    async (id: string, direction: 'up' | 'down', orderedIds: string[]): Promise<void> => {
      const idx = orderedIds.indexOf(id);
      if (idx === -1) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= orderedIds.length) return;

      const reorderedIds = [...orderedIds];
      const temp = reorderedIds[idx];
      reorderedIds[idx] = reorderedIds[swapIdx];
      reorderedIds[swapIdx] = temp;

      const now = new Date().toISOString();
      const projById = new Map(projects.map((p) => [p.id, p]));
      const updatedProjects: Project[] = [];
      const queueItems: SyncQueueItem[] = [];

      reorderedIds.forEach((pid, i) => {
        const proj = projById.get(pid);
        if (!proj) return;
        const nextProj: Project = { ...proj, order: i + 1, updatedAt: now };
        updatedProjects.push(nextProj);
        queueItems.push({
          id: createId('sq'),
          entityType: 'project',
          entityId: nextProj.id,
          operation: 'update',
          baseVersion: 1,
          queuedAt: now,
          deviceId,
        });
      });

      if (updatedProjects.length === 0) return;
      const updatedMap = new Map(updatedProjects.map((p) => [p.id, p]));
      setProjects((prev) => prev.map((p) => updatedMap.get(p.id) ?? p));
      setSyncQueue((prev) => [...queueItems, ...prev]);
      await localRepo.saveProjectsBatch(updatedProjects, queueItems);
    },
    [projects, deviceId]
  );

  const toggleFavoriteProject = useCallback(
    async (id: string): Promise<void> => {
      const current = projects.find((p) => p.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const nextFav = !Boolean(current.isFavorite || current.isFeatured);
      const updated: Project = {
        ...current,
        isFavorite: nextFav,
        isFeatured: nextFav,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'project',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveProject(updated, queueItem);
      if (!nextFav && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('anotai-featured-remove', { detail: { kind: 'project', id } })
        );
      }
      notify(nextFav ? 'Projeto fixado nos favoritos.' : 'Projeto removido dos favoritos.', 'ok');
    },
    [projects, deviceId, notify]
  );

  const deleteProject = useCallback(
    async (id: string): Promise<void> => {
      const existing = projects.find((p) => p.id === id && !p.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const deletedAt = Date.now();
      const dek = vaultDekRef.current;
      const tombstonedProject: Project = {
        ...existing,
        deletedAt,
        updatedAt: now,
      };

      const projectQueueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'project',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Projeto excluído: ${existing.name.slice(0, 36)}`,
      };

      const affectedUnlocked = records.filter(
        (r) => !r.deletedAt && r.projectId === id && !r.isLocked
      );
      const updatedInMemory: KnowledgeRecord[] = affectedUnlocked.map((rec) => ({
        ...rec,
        projectId: null,
        frontName: null,
        deviceId,
        version: rec.version + 1,
        updatedAt: now,
      }));
      const recordQueueItems: SyncQueueItem[] = affectedUnlocked.map((rec) => ({
        id: createId('sq'),
        entityType: 'record',
        entityId: rec.id,
        operation: 'update',
        baseVersion: rec.version,
        queuedAt: now,
        deviceId,
        summary: `Vínculo com projeto removido: ${rec.title.slice(0, 34)}`,
      }));
      const updatedMap = new Map(updatedInMemory.map((r) => [r.id, r]));

      setProjects((prev) => prev.map((p) => (p.id === id ? tombstonedProject : p)));
      setSelectedProjectId((prev) => (prev === id ? null : prev));
      setRecords((prev) =>
        prev.map((r) => {
          const unlinked = updatedMap.get(r.id);
          if (unlinked) return unlinked;
          return r.projectId === id ? { ...r, projectId: null, frontName: null } : r;
        })
      );
      setExternalRefs((prev) =>
        prev.map((ref) => (ref.projectId === id ? { ...ref, projectId: null } : ref))
      );
      setRadarItems((prev) =>
        prev.map((item) => (item.projectId === id ? { ...item, projectId: null } : item))
      );
      setSyncQueue((prev) => [...recordQueueItems, projectQueueItem, ...prev]);

      await localRepo.saveProject(tombstonedProject, projectQueueItem);
      if (updatedInMemory.length > 0) {
        const sealedForDisk = await Promise.all(
          updatedInMemory.map((r) => sealRecordForStorage(r, dek))
        );
        await localRepo.saveRecordsBatch(sealedForDisk, recordQueueItems);
      }
      notify('Projeto excluído.', 'neutral');
    },
    [projects, records, deviceId, notify]
  );

  const createMilestone = useCallback(
    async (input: CreateMilestoneInput): Promise<ProjectMilestone> => {
      const now = new Date().toISOString();
      const projMilestones = milestones.filter((m) => m.projectId === input.projectId);
      const maxOrder = projMilestones.reduce((acc, m) => Math.max(acc, m.order), 0);
      const milestone: ProjectMilestone = {
        id: createId('ms'),
        projectId: input.projectId,
        title: input.title.trim(),
        description: (input.description ?? '').trim(),
        frontName: input.frontName || null,
        targetDate: input.targetDate || null,
        completed: false,
        completedAt: null,
        order: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'milestone',
        entityId: milestone.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
      };
      setMilestones((prev) => [...prev, milestone].sort((a, b) => a.order - b.order));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveMilestone(milestone, queueItem);
      notify(`Etapa "${milestone.title}" adicionada.`, 'ok');
      return milestone;
    },
    [milestones, notify]
  );

  const updateMilestone = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<ProjectMilestone, 'title' | 'description' | 'frontName' | 'targetDate' | 'completed'>
      >
    ): Promise<void> => {
      const current = milestones.find((m) => m.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const nextCompleted = patch.completed ?? current.completed;
      const updated: ProjectMilestone = {
        ...current,
        ...patch,
        title: patch.title !== undefined ? patch.title.trim() || current.title : current.title,
        description:
          patch.description !== undefined ? patch.description.trim() : current.description,
        completed: nextCompleted,
        completedAt:
          patch.completed !== undefined
            ? nextCompleted
              ? now
              : null
            : current.completedAt,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'milestone',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
      };
      setMilestones((prev) => prev.map((m) => (m.id === id ? updated : m)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveMilestone(updated, queueItem);
    },
    [milestones]
  );

  const reorderMilestone = useCallback(
    async (id: string, direction: 'up' | 'down'): Promise<void> => {
      const target = milestones.find((m) => m.id === id);
      if (!target) return;
      const siblings = milestones
        .filter((m) => m.projectId === target.projectId)
        .sort((a, b) => a.order - b.order);
      const idx = siblings.findIndex((m) => m.id === id);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) return;

      const temp = siblings[idx];
      siblings[idx] = siblings[swapIdx];
      siblings[swapIdx] = temp;
      const updatedSiblings = siblings.map((m, i) => ({ ...m, order: i + 1 }));
      const byId = new Map(updatedSiblings.map((m) => [m.id, m]));
      setMilestones((prev) =>
        prev.map((m) => byId.get(m.id) ?? m).sort((a, b) => a.order - b.order)
      );
      await localRepo.saveMilestonesBatch(updatedSiblings);
    },
    [milestones]
  );

  const deleteMilestone = useCallback(
    async (id: string): Promise<void> => {
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'milestone',
        entityId: id,
        operation: 'delete',
        baseVersion: 1,
        queuedAt: new Date().toISOString(),
      };
      setMilestones((prev) => prev.filter((m) => m.id !== id));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.deleteMilestone(id, queueItem);
      notify('Etapa removida.', 'neutral');
    },
    [notify]
  );

  const createHabit = useCallback(
    async (input: CreateHabitInput): Promise<Habit> => {
      const now = new Date().toISOString();
      const normalizedDays =
        input.cadence === 'dias_especificos'
          ? normalizeHabitDaysOfWeek(input.daysOfWeek)
          : undefined;
      const targetPerWeek =
        input.cadence === 'diario'
          ? 7
          : input.cadence === 'dias_especificos'
            ? Math.max(1, normalizedDays?.length ?? 1)
            : Math.max(1, Math.min(7, Math.round(input.targetPerWeek)));
      const maxOrder = habits.filter((h) => !h.deletedAt).reduce((acc, h) => Math.max(acc, h.order ?? 0), 0);
      const habit: Habit = {
        id: createId('hab'),
        name: input.name.trim(),
        description: input.description.trim(),
        areaId: input.areaId || null,
        cadence: input.cadence,
        targetPerWeek,
        ...(normalizedDays ? { daysOfWeek: normalizedDays } : {}),
        preferredPeriod: input.preferredPeriod,
        paused: false,
        archived: false,
        order: input.order ?? maxOrder + 1,
        isFavorite: Boolean(input.isFavorite),
        ...(input.sharedScope !== undefined ? { sharedScope: input.sharedScope } : {}),
        ...(input.sharedSpaceId !== undefined ? { sharedSpaceId: input.sharedSpaceId } : {}),
        ...(input.sharedSpaceName !== undefined ? { sharedSpaceName: input.sharedSpaceName } : {}),
        ...(input.sharedSpaceType !== undefined ? { sharedSpaceType: input.sharedSpaceType } : {}),
        createdAt: now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'habit',
        entityId: habit.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
        deviceId,
      };
      setHabits((prev) => [...prev, habit]);
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveHabit(habit, queueItem);
      notify('Salvo', 'ok', { durationMs: 2000 });
      return habit;
    },
    [habits, deviceId, notify]
  );

  const updateHabit = useCallback(
    async (
      id: string,
      patch: Partial<CreateHabitInput> & { paused?: boolean; archived?: boolean }
    ): Promise<void> => {
      const current = habits.find((h) => h.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const cadence = patch.cadence ?? current.cadence;
      const normalizedDays =
        cadence === 'dias_especificos'
          ? normalizeHabitDaysOfWeek(patch.daysOfWeek !== undefined ? patch.daysOfWeek : current.daysOfWeek)
          : undefined;
      const targetPerWeek =
        cadence === 'diario'
          ? 7
          : cadence === 'dias_especificos'
            ? Math.max(1, normalizedDays?.length ?? 1)
            : Math.max(1, Math.min(7, Math.round(patch.targetPerWeek ?? current.targetPerWeek)));
      const updated: Habit = {
        ...current,
        ...patch,
        cadence,
        targetPerWeek,
        daysOfWeek: normalizedDays,
        name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        description:
          patch.description !== undefined ? patch.description.trim() : current.description,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'habit',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setHabits((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveHabit(updated, queueItem);
      notify('Salvo', 'ok', { durationMs: 2000 });
    },
    [habits, deviceId, notify]
  );

  const reorderHabit = useCallback(
    async (id: string, direction: 'up' | 'down', orderedIds?: string[]): Promise<void> => {
      const sorted = [...habits].sort(
        (a, b) =>
          (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
          a.createdAt.localeCompare(b.createdAt)
      );
      const activeList = sorted.filter((h) => !h.archived);
      const sourceIds =
        orderedIds && orderedIds.length > 0 ? orderedIds : activeList.map((h) => h.id);
      const idx = sourceIds.indexOf(id);
      if (idx === -1) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sourceIds.length) return;

      const reorderedIds = [...sourceIds];
      const temp = reorderedIds[idx];
      reorderedIds[idx] = reorderedIds[swapIdx];
      reorderedIds[swapIdx] = temp;

      const habitById = new Map(activeList.map((h) => [h.id, h]));
      const now = new Date().toISOString();
      const updatedActive: Habit[] = [];
      const queueItems: SyncQueueItem[] = [];

      reorderedIds.forEach((hid, i) => {
        const hab = habitById.get(hid);
        if (!hab) return;
        const nextHab: Habit = { ...hab, order: i + 1, updatedAt: now };
        updatedActive.push(nextHab);
        queueItems.push({
          id: createId('sq'),
          entityType: 'habit',
          entityId: nextHab.id,
          operation: 'update',
          baseVersion: 1,
          queuedAt: now,
          deviceId,
        });
      });

      const archivedList = sorted.filter((h) => h.archived);
      setHabits([...updatedActive, ...archivedList]);
      setSyncQueue((prev) => [...queueItems, ...prev]);
      await localRepo.saveHabitsBatch(updatedActive, queueItems);
    },
    [habits, deviceId]
  );

  const toggleFavoriteHabit = useCallback(
    async (id: string): Promise<void> => {
      const current = habits.find((h) => h.id === id);
      if (!current) return;
      const now = new Date().toISOString();
      const nextFav = !Boolean(current.isFavorite);
      const updated: Habit = { ...current, isFavorite: nextFav, updatedAt: now };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'habit',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setHabits((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveHabit(updated, queueItem);
      if (!nextFav && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('anotai-featured-remove', { detail: { kind: 'habit', id } })
        );
      }
      notify(nextFav ? 'Hábito fixado nos favoritos.' : 'Hábito removido dos favoritos.', 'ok');
    },
    [habits, deviceId, notify]
  );

  const toggleFavoriteRecord = useCallback(
    async (id: string): Promise<void> => {
      const current = records.find((r) => r.id === id);
      if (!current) return;
      if (current.isLocked) {
        setVaultModalMode('unlock');
        notify('Desbloqueie o cofre para favoritar este registro sensível.', 'alert');
        return;
      }
      const nextFav = !Boolean(current.isFavorite);
      await updateRecord(
        id,
        { isFavorite: nextFav },
        nextFav ? 'Fixado nos favoritos' : 'Removido dos favoritos'
      );
      if (!nextFav && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('anotai-featured-remove', { detail: { kind: 'record', id } })
        );
      }
      notify(nextFav ? 'Item fixado nos favoritos.' : 'Item removido dos favoritos.', 'ok');
    },
    [records, updateRecord, notify]
  );

  const deleteHabit = useCallback(
    async (id: string): Promise<void> => {
      const existing = habits.find((h) => h.id === id && !h.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const deletedAt = Date.now();
      const tombstonedHabit: Habit = {
        ...existing,
        deletedAt,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'habit',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Hábito excluído: ${existing.name.slice(0, 36)}`,
      };
      const affectedLogs = habitLogs.filter((l) => l.habitId === id && !l.deletedAt);
      const tombstonedLogs = affectedLogs.map((l) => ({
        ...l,
        deletedAt,
        updatedAt: now,
      }));
      const logQueueItems: SyncQueueItem[] = tombstonedLogs.map((l) => ({
        id: createId('sq'),
        entityType: 'habit_log',
        entityId: l.id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      }));
      const tombstonedLogMap = new Map(tombstonedLogs.map((l) => [l.id, l]));

      setHabits((prev) => prev.map((h) => (h.id === id ? tombstonedHabit : h)));
      if (tombstonedLogs.length > 0) {
        setHabitLogs((prev) => prev.map((l) => tombstonedLogMap.get(l.id) ?? l));
      }
      setSyncQueue((prev) => [...prev, queueItem, ...logQueueItems]);
      await localRepo.saveHabit(tombstonedHabit, queueItem);
      for (let i = 0; i < tombstonedLogs.length; i += 1) {
        await localRepo.saveHabitLog(tombstonedLogs[i], logQueueItems[i]);
      }
      notify('Hábito removido.', 'neutral');
    },
    [habits, habitLogs, deviceId, notify]
  );

  const toggleHabitLog = useCallback(
    async (habitId: string, dateYmd: string, note?: string): Promise<void> => {
      const logId = `${habitId}_${dateYmd}`;
      const existing = habitLogs.find((l) => l.id === logId);
      const now = new Date().toISOString();

      if (existing && !existing.deletedAt) {
        const tombstonedLog: HabitLog = {
          ...existing,
          deletedAt: Date.now(),
          updatedAt: now,
        };
        const queueItem: SyncQueueItem = {
          id: createId('sq'),
          entityType: 'habit_log',
          entityId: logId,
          operation: 'update',
          baseVersion: 1,
          queuedAt: now,
          deviceId,
        };
        setHabitLogs((prev) => prev.map((l) => (l.id === logId ? tombstonedLog : l)));
        setSyncQueue((prev) => [...prev, queueItem]);
        await localRepo.saveHabitLog(tombstonedLog, queueItem);
      } else if (existing) {
        const restoredLog: HabitLog = {
          ...existing,
          note: note?.trim() || undefined,
          deletedAt: null,
          updatedAt: now,
        };
        const queueItem: SyncQueueItem = {
          id: createId('sq'),
          entityType: 'habit_log',
          entityId: logId,
          operation: 'update',
          baseVersion: 1,
          queuedAt: now,
          deviceId,
        };
        setHabitLogs((prev) => prev.map((l) => (l.id === logId ? restoredLog : l)));
        setSyncQueue((prev) => [...prev, queueItem]);
        await localRepo.saveHabitLog(restoredLog, queueItem);
      } else {
        const log: HabitLog = {
          id: logId,
          habitId,
          date: dateYmd,
          note: note?.trim() || undefined,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        const queueItem: SyncQueueItem = {
          id: createId('sq'),
          entityType: 'habit_log',
          entityId: logId,
          operation: 'create',
          baseVersion: 0,
          queuedAt: now,
          deviceId,
        };
        setHabitLogs((prev) => [...prev, log]);
        setSyncQueue((prev) => [...prev, queueItem]);
        await localRepo.saveHabitLog(log, queueItem);
      }
    },
    [habitLogs, deviceId]
  );

  const createRule = useCallback(
    async (input: Omit<AutoRule, 'id' | 'createdAt'>): Promise<AutoRule> => {
      const now = new Date().toISOString();
      const rule: AutoRule = {
        ...input,
        id: createId('rule'),
        name: input.name.trim(),
        keywords: input.keywords.map((k) => k.trim()).filter(Boolean),
        suggestTags: input.suggestTags.map((t) => t.trim()).filter(Boolean),
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'rule',
        entityId: rule.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
        deviceId,
      };
      setRules((prev) => [...prev, rule]);
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveRule(rule, queueItem);
      notify(`Regra "${rule.name}" salva.`, 'ok');
      return rule;
    },
    [deviceId, notify]
  );

  const toggleRule = useCallback(
    async (id: string): Promise<void> => {
      const current = rules.find((r) => r.id === id && !r.deletedAt);
      if (!current) return;
      const now = new Date().toISOString();
      const updated: AutoRule = { ...current, enabled: !current.enabled, updatedAt: now };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'rule',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setRules((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveRule(updated, queueItem);
    },
    [rules, deviceId]
  );

  const deleteRule = useCallback(
    async (id: string): Promise<void> => {
      const existing = rules.find((r) => r.id === id && !r.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const tombstonedRule: AutoRule = {
        ...existing,
        deletedAt: Date.now(),
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'rule',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
      };
      setRules((prev) => prev.map((r) => (r.id === id ? tombstonedRule : r)));
      setSyncQueue((prev) => [...prev, queueItem]);
      await localRepo.saveRule(tombstonedRule, queueItem);
      notify('Regra removida.', 'neutral');
    },
    [rules, deviceId, notify]
  );

  const saveExternalRef = useCallback(
    async (
      input: Omit<ExternalRef, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
    ): Promise<ExternalRef> => {
      const now = new Date().toISOString();
      const existing = externalRefs.find(
        (r) =>
          (input.id && r.id === input.id) ||
          (r.provider === input.provider && r.externalId === input.externalId)
      );
      const next: ExternalRef = existing
        ? {
            ...existing,
            ...input,
            id: existing.id,
            deletedAt: null,
            createdAt: existing.createdAt,
            updatedAt: now,
            lastSyncedAt: input.lastSyncedAt || now,
          }
        : {
            ...input,
            id: input.id ?? createId('ext'),
            lastSyncedAt: input.lastSyncedAt || now,
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'external_ref',
        entityId: next.id,
        operation: existing ? 'update' : 'create',
        baseVersion: existing ? 1 : 0,
        queuedAt: now,
        deviceId,
        summary: `Referência externa: ${next.title.slice(0, 42)}`,
      };
      setExternalRefs((prev) => {
        const filtered = prev.filter((r) => r.id !== next.id);
        return [next, ...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      });
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveExternalRef(next, queueItem);
      return next;
    },
    [externalRefs, deviceId]
  );

  const updateExternalRef = useCallback(
    async (id: string, patch: Partial<ExternalRef>): Promise<void> => {
      const existing = externalRefs.find((r) => r.id === id);
      if (!existing) return;
      const now = new Date().toISOString();
      const updated: ExternalRef = {
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'external_ref',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Referência atualizada: ${updated.title.slice(0, 40)}`,
      };
      setExternalRefs((prev) =>
        prev
          .map((r) => (r.id === id ? updated : r))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveExternalRef(updated, queueItem);
    },
    [externalRefs, deviceId]
  );

  const deleteExternalRef = useCallback(
    async (id: string): Promise<void> => {
      const existing = externalRefs.find((r) => r.id === id && !r.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const tombstonedRef: ExternalRef = {
        ...existing,
        deletedAt: Date.now(),
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'external_ref',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Vínculo externo removido: ${existing.title.slice(0, 38)}`,
      };
      setExternalRefs((prev) => prev.map((r) => (r.id === id ? tombstonedRef : r)));
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveExternalRef(tombstonedRef, queueItem);
    },
    [externalRefs, deviceId]
  );

  const setAiAutonomyLevel = useCallback(async (level: AiAutonomyLevel): Promise<void> => {
    setAiAutonomyLevelState(level);
    await localRepo.saveAiAutonomyLevel(level);
  }, []);

  const openAiAssistant = useCallback(
    (opts?: { prompt?: string; projectId?: string | null }) => {
      setAssistantInitialPrompt(opts?.prompt ?? '');
      setAssistantInitialProjectId(opts?.projectId ?? null);
      setAssistantOpen(true);
    },
    []
  );

  const closeAiAssistant = useCallback(() => {
    setAssistantOpen(false);
  }, []);

  const clearSettingsFocusSection = useCallback(() => {
    setSettingsFocusSection(null);
  }, []);

  const openSettingsTab = useCallback(
    (tab: 'geral' | 'ia' | 'dados' | 'admin') => {
      setAssistantOpen(false);
      setSearchOpen(false);
      setOpenRecordId(null);
      setCaptureOpen(false);
      if (tab === 'admin' && !userProfile?.isAdmin) {
        notify('A aba Admin & Permissões é exclusiva do Admin Master.', 'neutral');
        return;
      }
      if (userProfile && !canAccessModule(userProfile, 'configuracoes')) {
        notify(
          tab === 'ia'
            ? 'A configuração da chave Gemini é gerenciada nas Configurações gerais pela conta administradora.'
            : 'As Configurações gerais do aplicativo ficam disponíveis para contas com acesso ao Anotaí.',
          'neutral'
        );
        return;
      }
      setSettingsFocusSection(tab);
      navigateToModule('configuracoes');
      if (typeof window !== 'undefined') {
        const targetWithTab = toAppPath(`/configuracoes?tab=${tab}`);
        window.history.replaceState({}, '', targetWithTab);
      }
    },
    [userProfile, navigateToModule, notify]
  );

  const openAiSettings = useCallback(() => {
    openSettingsTab('ia');
  }, [openSettingsTab]);

  const clearProfileFocus = useCallback(() => {
    setProfileFocusSection(null);
    setProfileFocusGroupId(null);
  }, []);

  const openProfile = useCallback(
    (section: 'grupos' | 'areas' = 'grupos', groupId: string | null = null) => {
      setAssistantOpen(false);
      setSearchOpen(false);
      setOpenRecordId(null);
      setCaptureOpen(false);
      const safeSection =
        section === 'areas' && !canAccessModule(userProfile, 'areas') ? 'grupos' : section;
      if (safeSection !== 'areas') {
        setSelectedAreaId(null);
      }
      setProfileFocusSection(safeSection);
      setProfileFocusGroupId(groupId || null);
      navigateToModule('perfil');
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams({ section: safeSection });
        if (groupId && safeSection === 'grupos') {
          params.set('group', groupId);
        }
        window.history.replaceState({}, '', toAppPath(`/perfil?${params.toString()}`));
      }
      scrollToTop();
    },
    [userProfile, navigateToModule]
  );

  const addRadarItems = useCallback(
    async (
      items: Array<Omit<RadarItem, 'id' | 'createdAt' | 'updatedAt'>>
    ): Promise<RadarItem[]> => {
      const now = new Date().toISOString();
      const existingTitles = new Set(
        radarItems
          .filter((r) => !r.deletedAt && r.status !== 'ignorada')
          .map((r) => r.title.trim().toLowerCase())
      );
      const created: RadarItem[] = [];
      for (const raw of items) {
        const cleanTitle = raw.title.trim();
        if (!cleanTitle) continue;
        const key = cleanTitle.toLowerCase();
        if (existingTitles.has(key)) continue;
        existingTitles.add(key);
        created.push({
          ...raw,
          title: cleanTitle,
          summary: raw.summary.trim(),
          justification: raw.justification.trim(),
          id: createId('rad'),
          createdAt: now,
          updatedAt: now,
        });
      }
      if (created.length === 0) return [];
      await localRepo.saveRadarItemsBatch(created);
      setRadarItems((prev) =>
        [...created, ...prev].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      return created;
    },
    [radarItems]
  );

  const updateRadarItemStatus = useCallback(
    async (
      id: string,
      status: RadarItemStatus,
      convertedRecordId?: string | null
    ): Promise<void> => {
      const existing = radarItems.find((r) => r.id === id);
      if (!existing) return;
      const now = new Date().toISOString();
      const updated: RadarItem = {
        ...existing,
        status,
        convertedRecordId:
          convertedRecordId !== undefined ? convertedRecordId : existing.convertedRecordId,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'radar_item',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Radar (${status}): ${existing.title.slice(0, 38)}`,
      };
      setRadarItems((prev) =>
        prev
          .map((r) => (r.id === id ? updated : r))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveRadarItem(updated, queueItem);
    },
    [radarItems, deviceId]
  );

  const convertRadarItemToRecord = useCallback(
    async (
      radarId: string,
      targetType: Exclude<RecordType, 'entrada' | 'compromisso'>
    ): Promise<KnowledgeRecord | null> => {
      const item = radarItems.find((r) => r.id === radarId);
      if (!item) return null;
      const recordIdsSet = new Set(records.map((r) => r.id));
      const validSourceIds = item.sourceRecordIds.filter((sid) => recordIdsSet.has(sid));
      const areaIdsSet = new Set(areas.map((a) => a.id));
      const validAreaIds = item.areaIds.filter((aid) => areaIdsSet.has(aid));
      const validProjectId =
        item.projectId && projects.some((p) => p.id === item.projectId) ? item.projectId : null;

      const contentParts = [item.summary.trim()];
      if (item.justification.trim()) {
        contentParts.push(`Justificativa do Radar: ${item.justification.trim()}`);
      }
      const created = await createRecord({
        recordType: targetType,
        title: item.title,
        content: contentParts.filter(Boolean).join('\n\n'),
        areaIds: validAreaIds,
        projectId: validProjectId,
        epistemicType: item.epistemicType,
        linkedRecordIds: validSourceIds,
        sourceLabel: item.origin === 'ia' ? 'Radar · sugestão de IA aprovada' : 'Radar · sinal local',
      });
      await updateRadarItemStatus(radarId, 'convertida', created.id);
      notify(`Item do Radar convertido em ${RECORD_TYPE_LABELS[targetType]}.`, 'ok');
      return created;
    },
    [radarItems, records, areas, projects, createRecord, updateRadarItemStatus, notify]
  );

  const deleteRadarItem = useCallback(
    async (id: string): Promise<void> => {
      const existing = radarItems.find((r) => r.id === id && !r.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const tombstonedRadar: RadarItem = {
        ...existing,
        deletedAt: Date.now(),
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'radar_item',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Radar removido: ${existing.title.slice(0, 38)}`,
      };
      setRadarItems((prev) => prev.map((r) => (r.id === id ? tombstonedRadar : r)));
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveRadarItem(tombstonedRadar, queueItem);
      notify('Item removido do Radar.', 'neutral');
    },
    [radarItems, deviceId, notify]
  );

  const runLocalRadarScan = useCallback(async (): Promise<number> => {
    const liveRecords = records.filter((r) => !r.deletedAt);
    const liveProjects = projects.filter((p) => !p.deletedAt);
    const liveAreas = areas.filter((a) => !a.deletedAt);
    const liveRadar = radarItems.filter((r) => !r.deletedAt);
    const baseGenerated = generateLocalRadarSignals({
      records: liveRecords,
      projects: liveProjects,
      objectives: [],
      areas: liveAreas,
      existingRadarItems: liveRadar,
    });
    const finSnap =
      canAccessModule(userProfile, 'inicio')
        ? financeBridgeSnapshot ?? (await refreshFinanceBridge())
        : null;
    const financeGenerated = finSnap
      ? buildFinanceRadarCandidates({
          snapshot: finSnap,
          existingRadarItems: [...baseGenerated, ...liveRadar],
        })
      : [];
    const generated = [...baseGenerated, ...financeGenerated];
    if (generated.length === 0) return 0;
    await localRepo.saveRadarItemsBatch(generated);
    setRadarItems((prev) =>
      [...generated, ...prev].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    );
    return generated.length;
  }, [records, projects, areas, radarItems, userProfile, financeBridgeSnapshot, refreshFinanceBridge]);

  const openReviewsTab = useCallback(
    (tab: 'semanal' | 'mensal' | 'historico' | 'financas') => {
      setReviewsInitialTab(tab);
      setReviewsRadarTab('revisoes');
      navigateToModule('revisoes_radar');
    },
    [navigateToModule]
  );

  const saveReview = useCallback(
    async (
      input: Omit<PeriodicReview, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
    ): Promise<PeriodicReview> => {
      const now = new Date().toISOString();
      const existing = reviews.find(
        (r) =>
          (input.id && r.id === input.id) ||
          (r.periodType === input.periodType && r.periodKey === input.periodKey)
      );
      const saved: PeriodicReview = {
        ...input,
        id: existing?.id ?? input.id ?? createId('rev'),
        deletedAt: null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'review',
        entityId: saved.id,
        operation: existing ? 'update' : 'create',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Revisão ${saved.periodType}: ${saved.periodLabel}`,
      };
      setReviews((prev) => {
        const filtered = prev.filter((r) => r.id !== saved.id);
        return [saved, ...filtered].sort((a, b) => b.startDate.localeCompare(a.startDate));
      });
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveReview(saved, queueItem);
      return saved;
    },
    [reviews, deviceId]
  );

  const deleteReview = useCallback(
    async (id: string): Promise<void> => {
      const existing = reviews.find((r) => r.id === id && !r.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const tombstonedReview: PeriodicReview = {
        ...existing,
        deletedAt: Date.now(),
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'review',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Revisão removida: ${existing.periodLabel}`,
      };
      setReviews((prev) => prev.map((r) => (r.id === id ? tombstonedReview : r)));
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveReview(tombstonedReview, queueItem);
      notify('Revisão excluída.', 'neutral');
    },
    [reviews, deviceId, notify]
  );

  const upsertFinanceSnapshot = useCallback(
    async (
      input: Omit<MonthlyFinanceSnapshot, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
    ): Promise<MonthlyFinanceSnapshot> => {
      const now = new Date().toISOString();
      const existing = financeSnapshots.find(
        (s) => (input.id && s.id === input.id) || s.monthKey === input.monthKey
      );
      const saved: MonthlyFinanceSnapshot = {
        ...input,
        id: existing?.id ?? input.id ?? createId('fin'),
        deletedAt: null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'finance_snapshot',
        entityId: saved.id,
        operation: existing ? 'update' : 'create',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Resumo financeiro ${saved.monthKey}`,
      };
      setFinanceSnapshots((prev) => {
        const filtered = prev.filter((s) => s.id !== saved.id);
        return [saved, ...filtered].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
      });
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveFinanceSnapshot(saved, queueItem);
      return saved;
    },
    [financeSnapshots, deviceId]
  );

  const importFinanceSnapshots = useCallback(
    async (
      rows: Array<
        Omit<
          MonthlyFinanceSnapshot,
          'id' | 'createdAt' | 'updatedAt' | 'linkedObjectiveId' | 'privacyLevel'
        >
      >
    ): Promise<number> => {
      if (rows.length === 0) return 0;
      const now = new Date().toISOString();
      const byMonth = new Map(financeSnapshots.map((s) => [s.monthKey, s]));
      const toPersist: MonthlyFinanceSnapshot[] = [];
      for (const row of rows) {
        const existing = byMonth.get(row.monthKey);
        const merged: MonthlyFinanceSnapshot = {
          id: existing?.id ?? createId('fin'),
          monthKey: row.monthKey,
          status: row.status,
          sourceApp: row.sourceApp || existing?.sourceApp || financeHookConfig.externalAppName,
          savingsRatePct: row.savingsRatePct,
          reserveProgressPct: row.reserveProgressPct,
          incomeTotal: row.incomeTotal,
          expenseTotal: row.expenseTotal,
          linkedObjectiveId: existing?.linkedObjectiveId ?? null,
          note: row.note || existing?.note || '',
          privacyLevel: existing?.privacyLevel ?? financeHookConfig.defaultPrivacy,
          importedVia: row.importedVia,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        byMonth.set(row.monthKey, merged);
        toPersist.push(merged);
      }
      const nextAll = Array.from(byMonth.values()).sort((a, b) =>
        b.monthKey.localeCompare(a.monthKey)
      );
      setFinanceSnapshots(nextAll);
      await localRepo.saveFinanceSnapshotsBatch(toPersist);
      return toPersist.length;
    },
    [financeSnapshots, financeHookConfig]
  );

  const deleteFinanceSnapshot = useCallback(
    async (id: string): Promise<void> => {
      const existing = financeSnapshots.find((s) => s.id === id && !s.deletedAt);
      if (!existing) return;
      const now = new Date().toISOString();
      const tombstonedSnapshot: MonthlyFinanceSnapshot = {
        ...existing,
        deletedAt: Date.now(),
        updatedAt: now,
      };
      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'finance_snapshot',
        entityId: id,
        operation: 'update',
        baseVersion: 1,
        queuedAt: now,
        deviceId,
        summary: `Resumo financeiro removido (${existing.monthKey})`,
      };
      setFinanceSnapshots((prev) => prev.map((s) => (s.id === id ? tombstonedSnapshot : s)));
      setSyncQueue((prev) => [queueItem, ...prev]);
      await localRepo.saveFinanceSnapshot(tombstonedSnapshot, queueItem);
      notify('Resumo financeiro removido.', 'neutral');
    },
    [financeSnapshots, deviceId, notify]
  );

  const updateFinanceHookConfig = useCallback(
    async (patch: Partial<FinanceHookConfig>): Promise<void> => {
      const next: FinanceHookConfig = { ...financeHookConfig, ...patch };
      setFinanceHookConfig(next);
      await localRepo.saveFinanceHookConfig(next);
    },
    [financeHookConfig]
  );

  const toggleDashboardBlock = useCallback(
    async (id: DashboardBlockId): Promise<void> => {
      const next = dashboardConfig.map((b) =>
        b.id === id ? { ...b, visible: !b.visible } : b
      );
      const nowIso = new Date().toISOString();
      setDashboardConfig(next);
      setDashboardConfigUpdatedAt(nowIso);
      await Promise.all([
        localRepo.saveDashboardConfig(next),
        localRepo.saveDashboardConfigUpdatedAt(nowIso),
      ]);
    },
    [dashboardConfig]
  );

  const toggleDashboardBlockColSpan = useCallback(
    async (id: DashboardBlockId): Promise<void> => {
      const next = dashboardConfig.map((b) =>
        b.id === id ? { ...b, colSpan: b.colSpan === 1 ? (2 as const) : (1 as const) } : b
      );
      const nowIso = new Date().toISOString();
      setDashboardConfig(next);
      setDashboardConfigUpdatedAt(nowIso);
      await Promise.all([
        localRepo.saveDashboardConfig(next),
        localRepo.saveDashboardConfigUpdatedAt(nowIso),
      ]);
    },
    [dashboardConfig]
  );

  const setDashboardBlockMaxItems = useCallback(
    async (id: DashboardBlockId, maxItems: DashboardBlockMaxItems): Promise<void> => {
      const next = dashboardConfig.map((b) =>
        b.id === id ? { ...b, maxItems } : b
      );
      const nowIso = new Date().toISOString();
      setDashboardConfig(next);
      setDashboardConfigUpdatedAt(nowIso);
      await Promise.all([
        localRepo.saveDashboardConfig(next),
        localRepo.saveDashboardConfigUpdatedAt(nowIso),
      ]);
    },
    [dashboardConfig]
  );

  const reorderDashboardBlock = useCallback(
    async (id: DashboardBlockId, direction: 'up' | 'down'): Promise<void> => {
      const next = [...dashboardConfig];
      const idx = next.findIndex((b) => b.id === id);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx === -1 || swapIdx < 0 || swapIdx >= next.length) return;
      const temp = next[idx];
      next[idx] = next[swapIdx];
      next[swapIdx] = temp;
      const nowIso = new Date().toISOString();
      setDashboardConfig(next);
      setDashboardConfigUpdatedAt(nowIso);
      await Promise.all([
        localRepo.saveDashboardConfig(next),
        localRepo.saveDashboardConfigUpdatedAt(nowIso),
      ]);
    },
    [dashboardConfig]
  );

  const resetDashboardConfig = useCallback(async (): Promise<void> => {
    const fresh = DEFAULT_DASHBOARD_CONFIG.map((b) => ({ ...b }));
    const nowIso = new Date().toISOString();
    setDashboardConfig(fresh);
    setDashboardConfigUpdatedAt(nowIso);
    await Promise.all([
      localRepo.saveDashboardConfig(fresh),
      localRepo.saveDashboardConfigUpdatedAt(nowIso),
    ]);
    notify('Layout padrão do painel restaurado.', 'ok');
  }, [notify]);

  const updateAlertPreferences = useCallback(
    async (patch: Partial<AlertPreferences>): Promise<void> => {
      const next: AlertPreferences = { ...alertPreferences, ...patch };
      setAlertPreferences(next);
      await localRepo.saveAlertPreferences(next);
    },
    [alertPreferences]
  );

  const dismissAlert = useCallback(
    async (alertId: string): Promise<void> => {
      if (dismissedAlertIds.includes(alertId)) return;
      const next = [...dismissedAlertIds, alertId];
      setDismissedAlertIds(next);
      await localRepo.saveDismissedAlertIds(next);
    },
    [dismissedAlertIds]
  );

  const resetDismissedAlerts = useCallback(async (): Promise<void> => {
    setDismissedAlertIds([]);
    await localRepo.saveDismissedAlertIds([]);
    notify('Alertas dispensados reexibidos.', 'ok');
  }, [notify]);

  const buildBackupPayload = useCallback(
    async (options?: {
      includeDecryptedSensitive?: boolean;
      includeTombstones?: boolean;
    }): Promise<AnotaiBackupPayload> => {
      const exportDecrypted = Boolean(options?.includeDecryptedSensitive && isVaultUnlocked);
      const includeTombstones = Boolean(options?.includeTombstones);
      const filterLive = <T extends { deletedAt?: number | null }>(list: T[]): T[] =>
        includeTombstones ? list : list.filter((item) => !item.deletedAt);

      let exportRecords: KnowledgeRecord[];
      let exportVersions: RecordVersion[];

      if (exportDecrypted) {
        exportRecords = filterLive(records).map((r) => {
          const { isLocked: _ignored, ...clean } = r;
          return {
            ...clean,
            isEncrypted: false,
            encryptedPayload: null,
          };
        });
        exportVersions = versions.map((v) => ({
          ...v,
          snapshot: {
            ...v.snapshot,
            isEncrypted: false,
            encryptedPayload: null,
          },
        }));
      } else {
        const rawRecords =
          storageEngine === 'indexeddb'
            ? await localRepo.getRawRecords().catch(() => records)
            : records;
        const dek = vaultDekRef.current;
        exportRecords = await Promise.all(
          filterLive(rawRecords).map((r) =>
            r.isEncrypted && r.encryptedPayload
              ? hydrateRecordFromStorage(r, null).then(({ isLocked: _i, ...sealed }) => sealed)
              : sealRecordForStorage(r, dek)
          )
        );
        exportVersions = await Promise.all(
          versions.map((v) =>
            v.snapshot.isEncrypted && v.snapshot.encryptedPayload
              ? hydrateVersionFromStorage(v, null)
              : sealVersionForStorage(v, dek)
          )
        );
      }

      return {
        schemaVersion: 6,
        app: 'Anotai',
        exportedAt: new Date().toISOString(),
        deviceId,
        deviceLabel,
        includesDecryptedSensitive: exportDecrypted,
        vaultMetadata: vaultMetadata ?? null,
        areas: filterLive(areas),
        objectives: [],
        projects: filterLive(projects),
        milestones,
        records: exportRecords,
        versions: exportVersions,
        habits: filterLive(habits),
        habitLogs: filterLive(habitLogs),
        rules: filterLive(rules),
        externalRefs: filterLive(externalRefs),
        radarItems: filterLive(radarItems),
        reviews: filterLive(reviews),
        financeSnapshots: filterLive(financeSnapshots),
        financeHookConfig,
        dashboardConfig,
        alertPreferences,
      };
    },
    [
      isVaultUnlocked,
      storageEngine,
      deviceId,
      deviceLabel,
      vaultMetadata,
      areas,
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
      financeHookConfig,
      dashboardConfig,
      alertPreferences,
    ]
  );

  const importBackupPayload = useCallback(
    async (payload: AnotaiBackupPayload): Promise<void> => {
      await localRepo.importBackup(payload);

      const incomingVaultMeta =
        payload.vaultMetadata !== undefined ? payload.vaultMetadata : vaultMetadata;
      const sameVault =
        incomingVaultMeta &&
        vaultMetadata &&
        incomingVaultMeta.passwordSalt === vaultMetadata.passwordSalt &&
        incomingVaultMeta.passwordWrappedDek === vaultMetadata.passwordWrappedDek;

      if (!sameVault) {
        vaultDekRef.current = null;
        setIsVaultUnlocked(false);
      }
      setVaultMetadata(incomingVaultMeta ?? null);

      const activeDek = sameVault ? vaultDekRef.current : null;
      const [hydratedRecords, hydratedVersions] = await Promise.all([
        Promise.all(
          payload.records.map(async (r) => {
            const hydrated = await hydrateRecordFromStorage(
              {
                ...r,
                recordType:
                  r.recordType === 'oportunidade'
                    ? ('oportunidade' as const)
                    : normalizeRecordType(r.recordType),
                startDate: r.startDate ?? null,
                endDate: r.endDate ?? null,
              },
              activeDek
            );
            return migrateLegacyOpportunityRecord(hydrated).record;
          })
        ),
        Promise.all(
          (Array.isArray(payload.versions) ? payload.versions : []).map((v) =>
            hydrateVersionFromStorage(v, activeDek)
          )
        ),
      ]);

      const migratedBackup = migrateObjectivesToProjects({
        objectives: Array.isArray(payload.objectives) ? payload.objectives : [],
        projects: payload.projects,
        records: hydratedRecords,
        financeSnapshots: Array.isArray(payload.financeSnapshots) ? payload.financeSnapshots : [],
      });

      setAreas([...payload.areas].sort((a, b) => a.order - b.order));
      setProjects(migratedBackup.projects);
      if (Array.isArray(payload.milestones)) {
        setMilestones([...payload.milestones].sort((a, b) => a.order - b.order));
      }
      setRecords(migratedBackup.records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      setVersions(hydratedVersions.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      if (Array.isArray(payload.habits)) setHabits(payload.habits);
      if (Array.isArray(payload.habitLogs)) setHabitLogs(payload.habitLogs);
      setRules(
        payload.rules.map((rule) => ({
          ...rule,
          suggestRecordType: rule.suggestRecordType
            ? normalizeRecordType(rule.suggestRecordType)
            : null,
        }))
      );
      if (Array.isArray(payload.externalRefs)) {
        setExternalRefs(
          [...payload.externalRefs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        );
      }
      if (Array.isArray(payload.radarItems)) {
        setRadarItems(
          [...payload.radarItems].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        );
      }
      if (Array.isArray(payload.reviews)) {
        setReviews(
          [...payload.reviews].sort((a, b) => b.startDate.localeCompare(a.startDate))
        );
      }
      if (Array.isArray(payload.financeSnapshots) || migratedBackup.changed) {
        setFinanceSnapshots(
          [...migratedBackup.financeSnapshots].sort((a, b) => b.monthKey.localeCompare(a.monthKey))
        );
      }
      if (payload.financeHookConfig) {
        setFinanceHookConfig({ ...DEFAULT_FINANCE_HOOK_CONFIG, ...payload.financeHookConfig });
      }
      setConflicts([]);
      setActiveConflictId(null);
      if (Array.isArray(payload.dashboardConfig)) {
        const normalizedDash = normalizeDashboardConfig(payload.dashboardConfig);
        const stamp = payload.exportedAt || new Date().toISOString();
        setDashboardConfig(normalizedDash);
        setDashboardConfigUpdatedAt(stamp);
        await Promise.all([
          localRepo.saveDashboardConfig(normalizedDash),
          localRepo.saveDashboardConfigUpdatedAt(stamp),
        ]);
      }
      if (payload.alertPreferences) {
        setAlertPreferences({ ...DEFAULT_ALERT_PREFERENCES, ...payload.alertPreferences });
      }
      const hasLocked = hydratedRecords.some((r) => r.isLocked);
      notify(
        hasLocked
          ? 'Backup restaurado. Desbloqueie o cofre para ler itens sensíveis.'
          : 'Backup restaurado com sucesso.',
        'ok'
      );
    },
    [vaultMetadata, notify]
  );

  const mergeBackupPayload = useCallback(
    async (
      payload: AnotaiBackupPayload,
      sourceLabelOverride?: string,
      cloudContext?: {
        lastSyncedAt?: string | null;
        isCloudSync?: boolean;
        configClientUpdatedAt?: string | null;
      }
    ): Promise<MergeBackupSummary> => {
      const nowIso = new Date().toISOString();
      const sourceLabel =
        sourceLabelOverride?.trim() || payload.deviceLabel?.trim() || 'Backup JSON externo';
      const dek = vaultDekRef.current;
      const isCloudSync = Boolean(cloudContext?.isCloudSync);

      const hydratedIncoming = await Promise.all(
        payload.records.map(async (r) => {
          const hydrated = await hydrateRecordFromStorage(
            {
              ...r,
              recordType:
                r.recordType === 'oportunidade'
                  ? ('oportunidade' as const)
                  : normalizeRecordType(r.recordType),
              startDate: r.startDate ?? null,
              endDate: r.endDate ?? null,
            },
            dek
          );
          return migrateLegacyOpportunityRecord(hydrated).record;
        })
      );

      const dirtyRecordIds = new Set<string>();
      const dirtyBaseVersions = new Map<string, number>();
      const dirtyIdsForType = (type: SyncQueueItem['entityType']): Set<string> => {
        const s = new Set<string>();
        for (const item of syncQueue) {
          if (item.entityType === type) s.add(item.entityId);
        }
        return s;
      };
      const deletedIdsForType = (type: SyncQueueItem['entityType']): Set<string> => {
        const s = new Set<string>();
        if (!isCloudSync) return s;
        for (const item of syncQueue) {
          if (item.entityType === type && item.operation === 'delete') s.add(item.entityId);
        }
        return s;
      };

      const deletedRecordIds = deletedIdsForType('record');
      const incomingRecordsForMerge = isCloudSync
        ? hydratedIncoming.filter((r) => !deletedRecordIds.has(r.id))
        : hydratedIncoming;

      if (isCloudSync) {
        for (const item of syncQueue) {
          if (item.entityType === 'record' && item.operation !== 'delete') {
            dirtyRecordIds.add(item.entityId);
            const existingBase = dirtyBaseVersions.get(item.entityId);
            if (existingBase === undefined || item.baseVersion < existingBase) {
              dirtyBaseVersions.set(item.entityId, item.baseVersion);
            }
          }
        }
      }

      const report = detectRecordConflicts(
        records,
        incomingRecordsForMerge,
        sourceLabel,
        nowIso,
        isCloudSync
          ? {
              dirtyRecordIds,
              dirtyBaseVersions,
              lastSyncedAt: cloudContext?.lastSyncedAt ?? null,
              currentDeviceId: deviceId,
            }
          : undefined
      );

      // Seal newly added and cleanly fast-forwarded records if vault is unlocked
      const sealedToAdd = await Promise.all(
        report.toAdd.map((rec) => sealRecordForStorage(rec, dek))
      );
      const inMemoryToAdd = await Promise.all(
        sealedToAdd.map((rec) => hydrateRecordFromStorage(rec, dek))
      );

      const ffSealedRecords: KnowledgeRecord[] = [];
      const ffInMemoryById = new Map<string, KnowledgeRecord>();
      const ffSealedVersions: RecordVersion[] = [];
      const ffInMemoryVersions: RecordVersion[] = [];

      for (const { local, incoming } of report.toFastForward) {
        const rawLocalSnap = createVersionSnapshot(
          local,
          `Cópia local antes da atualização (${sourceLabel})`,
          createId('ver'),
          nowIso
        );
        const sealedVer = await sealVersionForStorage(rawLocalSnap, dek);
        const inMemVer = await hydrateVersionFromStorage(sealedVer, dek);
        ffSealedVersions.push(sealedVer);
        ffInMemoryVersions.push(inMemVer);

        const sealedInc = await sealRecordForStorage(incoming, dek);
        const inMemInc = await hydrateRecordFromStorage(sealedInc, dek);
        ffSealedRecords.push(sealedInc);
        ffInMemoryById.set(incoming.id, inMemInc);
      }

      const blockedEntityIds = new Set<string>();
      let addedOther = 0;

      // Secondary entities: timestamp-safe merge in cloud mode; non-destructive additive merge in backup mode
      const deletedAreaIds = deletedIdsForType('area');
      const deletedObjectiveIds = deletedIdsForType('objective');
      const deletedProjectIds = deletedIdsForType('project');
      const deletedMilestoneIds = deletedIdsForType('milestone');
      const deletedHabitIds = deletedIdsForType('habit');
      const deletedHabitLogIds = deletedIdsForType('habit_log');
      const deletedExternalRefIds = deletedIdsForType('external_ref');
      const deletedRadarIds = deletedIdsForType('radar_item');
      const deletedReviewIds = deletedIdsForType('review');
      const deletedFinanceIds = deletedIdsForType('finance_snapshot');

      const areaMerge = planTimestampEntityMerge(
        areas,
        payload.areas.filter((a) => !deletedAreaIds.has(a.id)),
        (a, b) =>
          a.name === b.name &&
          a.description === b.description &&
          a.icon === b.icon &&
          a.order === b.order &&
          a.archived === b.archived &&
          Boolean(a.isFavorite) === Boolean(b.isFavorite),
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('area'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      areaMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      if (areaMerge.toAdd.length > 0 || areaMerge.toUpdate.length > 0) {
        addedOther += areaMerge.toAdd.length + areaMerge.toUpdate.length;
        const updMap = new Map(areaMerge.toUpdate.map((a) => [a.id, a]));
        setAreas((prev) =>
          [...prev.map((a) => updMap.get(a.id) ?? a), ...areaMerge.toAdd].sort(
            (a, b) => a.order - b.order
          )
        );
        await localRepo.saveAreasBatch([...areaMerge.toAdd, ...areaMerge.toUpdate]);
      }

      const projMerge = planTimestampEntityMerge(
        projects,
        payload.projects.filter((p) => !deletedProjectIds.has(p.id)),
        (a, b) =>
          a.name === b.name &&
          a.purpose === b.purpose &&
          a.status === b.status &&
          a.nextAction === b.nextAction &&
          a.horizon === b.horizon &&
          (a.targetDate ?? null) === (b.targetDate ?? null) &&
          (a.progressMode ?? 'auto') === (b.progressMode ?? 'auto') &&
          (a.manualProgress ?? 0) === (b.manualProgress ?? 0) &&
          (a.indicatorLabel ?? '') === (b.indicatorLabel ?? '') &&
          (a.order ?? null) === (b.order ?? null) &&
          Boolean(a.isFavorite || a.isFeatured) === Boolean(b.isFavorite || b.isFeatured) &&
          a.fronts.join('|') === b.fronts.join('|'),
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('project'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      projMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      for (const proj of [...projMerge.toAdd, ...projMerge.toUpdate]) {
        addedOther += 1;
        await localRepo.saveProject(
          proj,
          isCloudSync
            ? undefined
            : {
                id: createId('sq'),
                entityType: 'project',
                entityId: proj.id,
                operation: 'create',
                baseVersion: 0,
                queuedAt: nowIso,
                deviceId,
                summary: `Mesclado de ${sourceLabel}`,
              }
        );
      }
      const projUpdMap = new Map(projMerge.toUpdate.map((p) => [p.id, p]));
      const mergedProjectsSnapshot = [
        ...projects.map((p) => projUpdMap.get(p.id) ?? p),
        ...projMerge.toAdd,
      ];
      if (projMerge.toAdd.length > 0 || projMerge.toUpdate.length > 0) {
        setProjects(mergedProjectsSnapshot);
      }

      const incomingObjectives = (payload.objectives ?? []).filter(
        (o) => !deletedObjectiveIds.has(o.id)
      );
      if (incomingObjectives.length > 0) {
        const objMigration = migrateObjectivesToProjects({
          objectives: incomingObjectives,
          projects: mergedProjectsSnapshot,
          records: [
            ...inMemoryToAdd,
            ...records.map((r) => ffInMemoryById.get(r.id) ?? r),
          ],
          financeSnapshots,
        });
        if (objMigration.createdOrUpdatedProjects.length > 0) {
          const migProjQ: SyncQueueItem[] = isCloudSync
            ? objMigration.createdOrUpdatedProjects.map((p) => ({
                id: createId('sq'),
                entityType: 'project',
                entityId: p.id,
                operation: 'update',
                baseVersion: 1,
                queuedAt: nowIso,
                deviceId,
              }))
            : [];
          await localRepo.saveProjectsBatch(objMigration.createdOrUpdatedProjects, migProjQ);
          setProjects(objMigration.projects);
          if (migProjQ.length > 0) {
            setSyncQueue((prev) => [...migProjQ, ...prev]);
          }
          addedOther += objMigration.createdOrUpdatedProjects.length;
        }
        if (isCloudSync && objMigration.migratedObjectiveIds.length > 0) {
          for (const objId of objMigration.migratedObjectiveIds) {
            const delObjQ: SyncQueueItem = {
              id: createId('sq'),
              entityType: 'objective',
              entityId: objId,
              operation: 'delete',
              baseVersion: 1,
              queuedAt: nowIso,
              deviceId,
            };
            await localRepo.deleteObjective(objId, delObjQ);
            setSyncQueue((prev) => [delObjQ, ...prev]);
          }
        } else {
          await localRepo.clearObjectivesStore();
        }
      }

      const incomingMilestones = (payload.milestones ?? []).filter((m) => !deletedMilestoneIds.has(m.id));
      const migratedMsTasks: KnowledgeRecord[] = [];
      if (incomingMilestones.length > 0) {
        const existingOrIncomingIds = new Set([
          ...records.map((r) => r.id),
          ...report.toAdd.map((r) => r.id),
        ]);
        const allKnownProjects = [...projects, ...projMerge.toAdd];
        for (const ms of incomingMilestones) {
          const taskId = `task_ms_${ms.id}`;
          if (!existingOrIncomingIds.has(taskId) && !deletedRecordIds.has(taskId)) {
            const proj = allKnownProjects.find((p) => p.id === ms.projectId);
            migratedMsTasks.push({
              id: taskId,
              recordType: 'tarefa',
              title: ms.title,
              content: ms.description ?? '',
              areaIds: proj?.areaIds ? [...proj.areaIds] : [],
              projectId: ms.projectId,
              objectiveId: null,
              frontName: ms.frontName ?? null,
              status: ms.completed ? 'concluido' : 'ativo',
              epistemicType: 'nao_definido',
              privacyLevel: 'pessoal',
              tags: [],
              sourceUrl: '',
              sourceLabel: '',
              attachments: [],
              linkedRecordIds: [],
              isFlexible: true,
              scheduledDate: ms.targetDate ?? null,
              scheduledTime: null,
              startDate: null,
              endDate: null,
              dueDate: ms.targetDate ?? null,
              order: typeof ms.order === 'number' ? ms.order : null,
              deviceId,
              version: 1,
              createdAt: ms.createdAt || nowIso,
              updatedAt: ms.updatedAt || nowIso,
              archivedAt: null,
            });
            existingOrIncomingIds.add(taskId);
          }
          if (isCloudSync) {
            const delQ: SyncQueueItem = {
              id: createId('sq'),
              entityType: 'milestone',
              entityId: ms.id,
              operation: 'delete',
              baseVersion: 1,
              queuedAt: nowIso,
              deviceId,
            };
            await localRepo.deleteMilestone(ms.id, delQ);
          }
        }
        if (migratedMsTasks.length > 0) {
          const sealedMigrated = await Promise.all(
            migratedMsTasks.map((r) => sealRecordForStorage(r, dek))
          );
          const taskQ: SyncQueueItem[] = isCloudSync
            ? migratedMsTasks.map((r) => ({
                id: createId('sq'),
                entityType: 'record',
                entityId: r.id,
                operation: 'create',
                baseVersion: 0,
                queuedAt: nowIso,
                deviceId,
              }))
            : [];
          await localRepo.saveRecordsBatch(sealedMigrated, taskQ);
          setRecords((prev) =>
            [...migratedMsTasks, ...prev].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          );
          if (taskQ.length > 0) {
            setSyncQueue((prev) => [...taskQ, ...prev]);
          }
          addedOther += migratedMsTasks.length;
        }
      }

      const habMerge = planTimestampEntityMerge(
        habits,
        (payload.habits ?? []).filter((h) => !deletedHabitIds.has(h.id)),
        (a, b) =>
          a.name === b.name &&
          a.cadence === b.cadence &&
          a.targetPerWeek === b.targetPerWeek &&
          JSON.stringify(normalizeHabitDaysOfWeek(a.daysOfWeek)) ===
            JSON.stringify(normalizeHabitDaysOfWeek(b.daysOfWeek)) &&
          a.paused === b.paused &&
          a.archived === b.archived &&
          Boolean(a.isFavorite) === Boolean(b.isFavorite) &&
          (a.order ?? null) === (b.order ?? null),
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('habit'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      habMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      for (const hab of [...habMerge.toAdd, ...habMerge.toUpdate]) {
        addedOther += 1;
        await localRepo.saveHabit(
          hab,
          isCloudSync
            ? undefined
            : {
                id: createId('sq'),
                entityType: 'habit',
                entityId: hab.id,
                operation: 'create',
                baseVersion: 0,
                queuedAt: nowIso,
                deviceId,
                summary: `Mesclado de ${sourceLabel}`,
              }
        );
      }
      if (habMerge.toAdd.length > 0 || habMerge.toUpdate.length > 0) {
        const updMap = new Map(habMerge.toUpdate.map((h) => [h.id, h]));
        setHabits((prev) =>
          [...prev.map((h) => updMap.get(h.id) ?? h), ...habMerge.toAdd].sort(
            (a, b) =>
              (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
              a.createdAt.localeCompare(b.createdAt)
          )
        );
      }

      const logMerge = planTimestampEntityMerge(
        habitLogs,
        (payload.habitLogs ?? []).filter((l) => !deletedHabitLogIds.has(l.id)),
        (a, b) =>
          (a.note ?? '') === (b.note ?? '') &&
          Boolean(a.deletedAt) === Boolean(b.deletedAt),
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('habit_log'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      logMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      for (const log of [...logMerge.toAdd, ...logMerge.toUpdate]) {
        addedOther += 1;
        await localRepo.saveHabitLog(
          log,
          isCloudSync
            ? undefined
            : {
                id: createId('sq'),
                entityType: 'habit_log',
                entityId: log.id,
                operation: 'create',
                baseVersion: 0,
                queuedAt: nowIso,
                deviceId,
                summary: `Mesclado de ${sourceLabel}`,
              }
        );
      }
      if (logMerge.toAdd.length > 0 || logMerge.toUpdate.length > 0) {
        const updMap = new Map(logMerge.toUpdate.map((l) => [l.id, l]));
        setHabitLogs((prev) => [...prev.map((l) => updMap.get(l.id) ?? l), ...logMerge.toAdd]);
      }

      const ruleMerge = planTimestampEntityMerge(
        rules,
        payload.rules ?? [],
        (a, b) =>
          a.name === b.name &&
          a.enabled === b.enabled &&
          JSON.stringify(a.keywords) === JSON.stringify(b.keywords) &&
          (a.suggestAreaId ?? null) === (b.suggestAreaId ?? null) &&
          (a.suggestProjectId ?? null) === (b.suggestProjectId ?? null),
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('rule'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      ruleMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      for (const rule of [...ruleMerge.toAdd, ...ruleMerge.toUpdate]) {
        addedOther += 1;
        await localRepo.saveRule(
          rule,
          isCloudSync
            ? undefined
            : {
                id: createId('sq'),
                entityType: 'rule',
                entityId: rule.id,
                operation: 'create',
                baseVersion: 0,
                queuedAt: nowIso,
                deviceId,
              }
        );
      }
      if (ruleMerge.toAdd.length > 0 || ruleMerge.toUpdate.length > 0) {
        const updMap = new Map(ruleMerge.toUpdate.map((r) => [r.id, r]));
        setRules((prev) => [...prev.map((r) => updMap.get(r.id) ?? r), ...ruleMerge.toAdd]);
      }

      const refMerge = planTimestampEntityMerge(
        externalRefs,
        (payload.externalRefs ?? []).filter((r) => !deletedExternalRefIds.has(r.id)),
        (a, b) =>
          a.title === b.title &&
          (a.recordId ?? null) === (b.recordId ?? null) &&
          (a.projectId ?? null) === (b.projectId ?? null) &&
          a.lastSyncedAt === b.lastSyncedAt,
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('external_ref'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      refMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      const refChanges = [...refMerge.toAdd, ...refMerge.toUpdate];
      if (refChanges.length > 0) {
        addedOther += refChanges.length;
        await localRepo.saveExternalRefsBatch(refChanges);
        const updMap = new Map(refMerge.toUpdate.map((r) => [r.id, r]));
        const seenKeys = new Set(externalRefs.map((r) => `${r.provider}:${r.externalId}`));
        const dedupedAdd = refMerge.toAdd.filter((r) => !seenKeys.has(`${r.provider}:${r.externalId}`));
        setExternalRefs((prev) =>
          [...dedupedAdd, ...prev.map((r) => updMap.get(r.id) ?? r)].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          )
        );
      }

      const radarMerge = planTimestampEntityMerge(
        radarItems,
        (payload.radarItems ?? []).filter((r) => !deletedRadarIds.has(r.id)),
        (a, b) =>
          a.title === b.title &&
          a.status === b.status &&
          (a.convertedRecordId ?? null) === (b.convertedRecordId ?? null),
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('radar_item'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      radarMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      const radarChanges = [...radarMerge.toAdd, ...radarMerge.toUpdate];
      if (radarChanges.length > 0) {
        addedOther += radarChanges.length;
        await localRepo.saveRadarItemsBatch(radarChanges);
        const updMap = new Map(radarMerge.toUpdate.map((r) => [r.id, r]));
        const seenTitles = new Set(radarItems.map((r) => r.title.trim().toLowerCase()));
        const dedupedAdd = radarMerge.toAdd.filter(
          (r) => !seenTitles.has(r.title.trim().toLowerCase())
        );
        setRadarItems((prev) =>
          [...dedupedAdd, ...prev.map((r) => updMap.get(r.id) ?? r)].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          )
        );
      }

      const reviewMerge = planTimestampEntityMerge(
        reviews,
        (payload.reviews ?? []).filter((r) => !deletedReviewIds.has(r.id)),
        (a, b) =>
          a.status === b.status &&
          a.highlights === b.highlights &&
          a.decisions === b.decisions &&
          a.blockers === b.blockers &&
          a.learnings === b.learnings,
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('review'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      reviewMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      const reviewChanges = [...reviewMerge.toAdd, ...reviewMerge.toUpdate];
      if (reviewChanges.length > 0) {
        addedOther += reviewChanges.length;
        await localRepo.saveReviewsBatch(reviewChanges);
        const updMap = new Map(reviewMerge.toUpdate.map((r) => [r.id, r]));
        const seenKeys = new Set(reviews.map((r) => `${r.periodType}:${r.periodKey}`));
        const dedupedAdd = reviewMerge.toAdd.filter(
          (r) => !seenKeys.has(`${r.periodType}:${r.periodKey}`)
        );
        setReviews((prev) =>
          [...dedupedAdd, ...prev.map((r) => updMap.get(r.id) ?? r)].sort((a, b) =>
            b.startDate.localeCompare(a.startDate)
          )
        );
      }

      const finMerge = planTimestampEntityMerge(
        financeSnapshots,
        (payload.financeSnapshots ?? []).filter((s) => !deletedFinanceIds.has(s.id)),
        (a, b) =>
          a.status === b.status &&
          a.savingsRatePct === b.savingsRatePct &&
          a.incomeTotal === b.incomeTotal &&
          a.expenseTotal === b.expenseTotal &&
          a.note === b.note,
        isCloudSync
          ? { dirtyIds: dirtyIdsForType('finance_snapshot'), lastSyncedAt: cloudContext?.lastSyncedAt }
          : undefined
      );
      finMerge.divergentIds.forEach((id) => blockedEntityIds.add(id));
      const finChanges = [...finMerge.toAdd, ...finMerge.toUpdate];
      if (finChanges.length > 0) {
        addedOther += finChanges.length;
        await localRepo.saveFinanceSnapshotsBatch(finChanges);
        const updMap = new Map(finMerge.toUpdate.map((s) => [s.id, s]));
        const seenMonths = new Set(financeSnapshots.map((s) => s.monthKey));
        const dedupedAdd = finMerge.toAdd.filter((s) => !seenMonths.has(s.monthKey));
        setFinanceSnapshots((prev) =>
          [...dedupedAdd, ...prev.map((s) => updMap.get(s.id) ?? s)].sort((a, b) =>
            b.monthKey.localeCompare(a.monthKey)
          )
        );
      }

      const verIdsSet = new Set(versions.map((v) => v.id));
      const newVersions = (payload.versions ?? []).filter((v) => !verIdsSet.has(v.id));
      if (newVersions.length > 0 || ffSealedVersions.length > 0) {
        const sealedNewVers = await Promise.all(
          newVersions.map((v) => sealVersionForStorage(v, dek))
        );
        const hydratedNewVers = await Promise.all(
          sealedNewVers.map((v) => hydrateVersionFromStorage(v, dek))
        );
        const allToPersist = [...ffSealedVersions, ...sealedNewVers];
        await localRepo.saveVersionsBatch(allToPersist);
        setVersions((prev) =>
          [...ffInMemoryVersions, ...hydratedNewVers, ...prev].sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt)
          )
        );
      }

      if (sealedToAdd.length > 0 || ffSealedRecords.length > 0) {
        await localRepo.saveRecordsBatch([...sealedToAdd, ...ffSealedRecords]);
        setRecords((prev) => {
          const updated = prev.map((r) => ffInMemoryById.get(r.id) ?? r);
          return [...inMemoryToAdd, ...updated].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          );
        });
      }

      const existingPendingConflictRecordIds = conflicts
        .filter((c) => c.status === 'pendente')
        .map((c) => c.recordId);
      const conflictRecordIds = Array.from(
        new Set([
          ...existingPendingConflictRecordIds,
          ...report.conflicts.map((c) => c.recordId),
        ])
      );

      if (report.conflicts.length > 0) {
        const newConflictRecordIds = new Set(report.conflicts.map((c) => c.recordId));
        const keptExisting = conflicts.filter(
          (c) => !(c.status === 'pendente' && newConflictRecordIds.has(c.recordId))
        );
        const nextConflicts = [...report.conflicts, ...keptExisting];
        const sealedAllConflicts = await Promise.all(
          nextConflicts.map((c) => sealConflictForStorage(c, dek))
        );
        await localRepo.clearResolvedConflicts(sealedAllConflicts);
        setConflicts(nextConflicts);
        if (!isCloudSync) {
          setActiveConflictId(report.conflicts[0].id);
        }
        notify(
          `${report.conflicts.length} ${
            report.conflicts.length === 1 ? 'conflito detectado' : 'conflitos detectados'
          } — ambas as versões foram preservadas para comparação.`,
          'alert'
        );
      } else if (!isCloudSync) {
        notify(
          report.toAdd.length > 0 || addedOther > 0
            ? `Mesclagem concluída sem conflitos (${report.toAdd.length} novos registros).`
            : 'Nenhuma diferença encontrada no backup selecionado.',
          'ok'
        );
      }

      let resolvedDashboardConfig: DashboardBlockConfig[] | undefined;
      if (Array.isArray(payload.dashboardConfig) && payload.dashboardConfig.length > 0) {
        const normalizedRemote = normalizeDashboardConfig(payload.dashboardConfig);
        const remoteStamp = cloudContext?.configClientUpdatedAt ?? payload.exportedAt ?? '';
        const localDirty =
          Boolean(dashboardConfigUpdatedAt) &&
          (!cloudContext?.lastSyncedAt ||
            compareIsoTimestamps(dashboardConfigUpdatedAt!, cloudContext.lastSyncedAt) > 0);
        const shouldApplyRemote =
          isCloudSync &&
          (!localDirty ||
            (Boolean(remoteStamp) &&
              Boolean(dashboardConfigUpdatedAt) &&
              compareIsoTimestamps(remoteStamp, dashboardConfigUpdatedAt!) > 0));

        if (shouldApplyRemote) {
          if (!areDashboardConfigsEqual(dashboardConfig, normalizedRemote)) {
            setDashboardConfig(normalizedRemote);
            await localRepo.saveDashboardConfig(normalizedRemote);
            addedOther += 1;
          }
          if (remoteStamp) {
            setDashboardConfigUpdatedAt(remoteStamp);
            await localRepo.saveDashboardConfigUpdatedAt(remoteStamp);
          }
          resolvedDashboardConfig = normalizedRemote;
        }
      }

      return {
        sourceLabel,
        addedRecords: report.toAdd.length,
        updatedRecords: ffSealedRecords.length,
        unchangedRecords: report.unchangedCount,
        conflictCount: report.conflicts.length,
        conflictRecordIds,
        blockedEntityIds: Array.from(blockedEntityIds),
        addedOther,
        resolvedDashboardConfig,
      };
    },
    [
      records,
      areas,
      projects,
      milestones,
      habits,
      habitLogs,
      rules,
      externalRefs,
      radarItems,
      reviews,
      financeSnapshots,
      versions,
      conflicts,
      syncQueue,
      deviceId,
      dashboardConfig,
      dashboardConfigUpdatedAt,
      notify,
    ]
  );

  const resolveConflict = useCallback(
    async (
      conflictId: string,
      choice: 'local' | 'remoto' | 'mesclado',
      custom?: CustomMergeInput
    ): Promise<void> => {
      const conflict = conflicts.find((c) => c.id === conflictId);
      if (!conflict) return;
      const local = records.find((r) => r.id === conflict.recordId);
      if (!local) return;

      if (choice === 'mesclado' && (local.isLocked || conflict.incomingSnapshot.isEncrypted && !vaultDekRef.current)) {
        setVaultModalMode('unlock');
        notify('Desbloqueie o cofre para mesclar manualmente um registro sensível.', 'alert');
        return;
      }

      const nowIso = new Date().toISOString();
      const dek = vaultDekRef.current;
      const { resolvedRecord, historySnapshots, resolvedConflict } = buildMergedRecord(
        local,
        conflict,
        choice,
        custom,
        nowIso
      );

      const sealedResolved = await sealRecordForStorage(
        { ...resolvedRecord, deviceId },
        dek
      );
      const inMemoryResolved = await hydrateRecordFromStorage(sealedResolved, dek);

      const sealedSnapshots = await Promise.all(
        historySnapshots.map((s) => sealVersionForStorage(s, dek))
      );
      const inMemorySnapshots = await Promise.all(
        sealedSnapshots.map((s) => hydrateVersionFromStorage(s, dek))
      );
      const sealedConflict = await sealConflictForStorage(resolvedConflict, dek);

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: local.id,
        operation: 'update',
        baseVersion: local.version,
        queuedAt: nowIso,
        deviceId,
        summary: `Conflito resolvido (${choice}) · v${resolvedRecord.version}`,
      };

      await Promise.all([
        localRepo.saveRecord(sealedResolved, queueItem),
        localRepo.saveVersionsBatch(sealedSnapshots),
        localRepo.saveConflict(sealedConflict),
      ]);

      const updatedConflicts = conflicts.map((c) => (c.id === conflictId ? resolvedConflict : c));
      setRecords((prev) =>
        prev
          .map((r) => (r.id === local.id ? inMemoryResolved : r))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setVersions((prev) =>
        [...inMemorySnapshots, ...prev].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
      setConflicts(updatedConflicts);
      setSyncQueue((prev) => [queueItem, ...prev]);

      const nextPending = updatedConflicts.find((c) => c.status === 'pendente');
      setActiveConflictId(nextPending ? nextPending.id : null);

      const labelMap = {
        local: 'Versão local mantida; cópia recebida salva no histórico.',
        remoto: 'Versão recebida aplicada; cópia local salva no histórico.',
        mesclado: 'Versão mesclada salva; ambas as cópias preservadas no histórico.',
      };
      notify(labelMap[choice], 'ok');
    },
    [conflicts, records, deviceId, notify]
  );

  const clearResolvedConflicts = useCallback(async (): Promise<void> => {
    const remaining = conflicts.filter((c) => c.status === 'pendente');
    const sealed = await Promise.all(
      remaining.map((c) => sealConflictForStorage(c, vaultDekRef.current))
    );
    await localRepo.clearResolvedConflicts(sealed);
    setConflicts(remaining);
    notify('Histórico de conflitos resolvidos limpo.', 'neutral');
  }, [conflicts, notify]);

  const clearSyncQueue = useCallback(
    async (
      keepEntityIds?: ReadonlySet<string>,
      options?: { silent?: boolean }
    ): Promise<void> => {
      await localRepo.clearSyncQueue(keepEntityIds);
      if (keepEntityIds && keepEntityIds.size > 0) {
        setSyncQueue((prev) => prev.filter((item) => keepEntityIds.has(item.entityId)));
      } else {
        setSyncQueue([]);
        if (!options?.silent) {
          notify('Fila local de alterações limpa.', 'neutral');
        }
      }
    },
    [notify]
  );

  const resetDemoData = useCallback(async (): Promise<void> => {
    vaultDekRef.current = null;
    setIsVaultUnlocked(false);
    setVaultModalMode(null);
    const fresh = isTestMode
      ? await localRepo.resetToSandboxSeed()
      : await localRepo.resetToEmpty();
    setAreas(fresh.areas);
    setProjects(fresh.projects);
    setMilestones(fresh.milestones);
    setRecords(fresh.records);
    setVersions(fresh.versions);
    setHabits(fresh.habits);
    setHabitLogs(fresh.habitLogs);
    setRules(fresh.rules);
    setExternalRefs(fresh.externalRefs);
    setRadarItems(fresh.radarItems);
    setReviews(fresh.reviews);
    setFinanceSnapshots(fresh.financeSnapshots);
    setFinanceHookConfig(fresh.financeHookConfig);
    setAiAutonomyLevelState(fresh.aiAutonomyLevel);
    setSyncQueue(fresh.syncQueue);
    setConflicts(fresh.conflicts);
    setActiveConflictId(null);
    setDashboardConfig(fresh.dashboardConfig);
    setDashboardConfigUpdatedAt(fresh.dashboardConfigUpdatedAt);
    setAlertPreferences(fresh.alertPreferences);
    setDismissedAlertIds(fresh.dismissedAlertIds);
    setVaultMetadata(fresh.vaultMetadata);
    setVaultAutoLockMinutes(fresh.vaultAutoLockMinutes);
    setEncryptedGeminiKey(fresh.encryptedGeminiKey ?? null);
    setDeviceId(fresh.deviceId);
    setDeviceLabel(fresh.deviceLabel);
    setOpenRecordId(null);
    setSelectedAreaId(null);
    setSelectedProjectId(null);
    notify(
      isTestMode ? 'Dados fictícios do Modo de Teste restaurados.' : 'Base local zerada com sucesso.',
      'ok'
    );
  }, [isTestMode, notify]);

  const activeAreas = useMemo(() => areas.filter((a) => !a.deletedAt), [areas]);
  const activeProjects = useMemo(() => projects.filter((p) => !p.deletedAt), [projects]);
  const activeRecords = useMemo(() => records.filter((r) => !r.deletedAt), [records]);
  const activeHabits = useMemo(() => habits.filter((h) => !h.deletedAt), [habits]);
  const activeHabitLogs = useMemo(() => habitLogs.filter((l) => !l.deletedAt), [habitLogs]);
  const activeRules = useMemo(() => rules.filter((r) => !r.deletedAt), [rules]);
  const activeExternalRefs = useMemo(
    () => externalRefs.filter((r) => !r.deletedAt),
    [externalRefs]
  );
  const activeRadarItems = useMemo(() => radarItems.filter((r) => !r.deletedAt), [radarItems]);
  const activeReviews = useMemo(() => reviews.filter((r) => !r.deletedAt), [reviews]);
  const activeFinanceSnapshots = useMemo(
    () => financeSnapshots.filter((s) => !s.deletedAt),
    [financeSnapshots]
  );

  const inboxCount = useMemo(
    () =>
      activeRecords.filter(
        (r) => r.recordType === 'entrada' && r.status !== 'arquivado' && r.archivedAt === null
      ).length,
    [activeRecords]
  );

  const pendingConflictsCount = useMemo(
    () => conflicts.filter((c) => c.status === 'pendente').length,
    [conflicts]
  );

  const pendingRadarCount = useMemo(
    () => activeRadarItems.filter((r) => r.status === 'pendente').length,
    [activeRadarItems]
  );

  const value = useMemo<AnotaiContextValue>(
    () => ({
      isLoading,
      isOnline,
      storageEngine,
      activeModule,
      setActiveModule,
      acervoTab,
      setAcervoTab,
      reviewsRadarTab,
      setReviewsRadarTab,
      integrationsTab,
      setIntegrationsTab,
      openIntegrations,
      selectedAreaId,
      setSelectedAreaId,
      selectedProjectId,
      setSelectedProjectId,
      openProjectWorkspace,
      openAreaDetail,
      openRecordId,
      setOpenRecordId,
      searchOpen,
      setSearchOpen,
      captureOpen,
      captureDefaults,
      openQuickCapture,
      closeQuickCapture,
      theme,
      resolvedTheme,
      setTheme,
      toggleTheme,
      showTips,
      setShowTips,
      toggleShowTips,
      dismissedTipIds,
      dismissTip,
      restoreModuleTips,
      restoreAllTips,
      areas: activeAreas,
      projects: activeProjects,
      milestones,
      records: activeRecords,
      versions,
      habits: activeHabits,
      habitLogs: activeHabitLogs,
      rules: activeRules,
      externalRefs: activeExternalRefs,
      saveExternalRef,
      updateExternalRef,
      deleteExternalRef,
      radarItems: activeRadarItems,
      pendingRadarCount,
      aiAutonomyLevel,
      setAiAutonomyLevel,
      assistantOpen,
      assistantInitialPrompt,
      assistantInitialProjectId,
      openAiAssistant,
      closeAiAssistant,
      settingsFocusSection,
      clearSettingsFocusSection,
      openAiSettings,
      openSettingsTab,
      profileFocusSection,
      profileFocusGroupId,
      clearProfileFocus,
      openProfile,
      addRadarItems,
      updateRadarItemStatus,
      convertRadarItemToRecord,
      deleteRadarItem,
      runLocalRadarScan,
      reviews: activeReviews,
      reviewsInitialTab,
      openReviewsTab,
      saveReview,
      deleteReview,
      financeSnapshots: activeFinanceSnapshots,
      financeHookConfig,
      upsertFinanceSnapshot,
      importFinanceSnapshots,
      deleteFinanceSnapshot,
      updateFinanceHookConfig,
      financeBridgeSnapshot,
      currentFinanceMonthKey,
      getMonthlyFinanceBridgeSummary,
      refreshFinanceBridge,
      googleUser,
      googleRememberedEmail,
      isGoogleConnected,
      googleAuthLoading,
      connectGoogleWorkspace,
      disconnectGoogleWorkspace,
      handleGoogleAuthExpired,
      dashboardConfig,
      dashboardConfigUpdatedAt,
      alertPreferences,
      dismissedAlertIds,
      syncQueue,
      syncQueueCount: syncQueue.length,
      conflicts,
      pendingConflictsCount,
      activeConflictId,
      setActiveConflictId,
      deviceId,
      deviceLabel,
      updateDeviceLabel,
      vaultMetadata,
      vaultConfigured,
      isVaultUnlocked,
      vaultAutoLockMinutes,
      encryptedGeminiKey,
      encryptedGeminiKeyConfigured: Boolean(encryptedGeminiKey),
      syncEncryptedGeminiKey,
      applyCloudVaultAndGeminiConfig,
      vaultModalMode,
      openVaultModal,
      closeVaultModal,
      aiActivationModalOpen,
      openAiActivationModal,
      closeAiActivationModal,
      initializeVault,
      unlockVault,
      lockVault,
      recoverVaultPassword,
      changeMasterPassword,
      rotateRecoveryKey,
      updateVaultAutoLock,
      inboxCount,
      toasts,
      notify,
      dismissToast,
      createRecord,
      updateRecord,
      reorderRoutineTask,
      restoreRecordVersion,
      archiveRecord,
      deleteRecord,
      toggleRecordLink,
      createArea,
      updateArea,
      reorderArea,
      toggleFavoriteArea,
      createProject,
      updateProject,
      reorderProject,
      toggleFavoriteProject,
      deleteProject,
      createMilestone,
      updateMilestone,
      reorderMilestone,
      deleteMilestone,
      createHabit,
      updateHabit,
      reorderHabit,
      toggleFavoriteHabit,
      toggleFavoriteRecord,
      deleteHabit,
      toggleHabitLog,
      createRule,
      toggleRule,
      deleteRule,
      toggleDashboardBlock,
      toggleDashboardBlockColSpan,
      setDashboardBlockMaxItems,
      reorderDashboardBlock,
      resetDashboardConfig,
      updateAlertPreferences,
      dismissAlert,
      resetDismissedAlerts,
      buildBackupPayload,
      importBackupPayload,
      mergeBackupPayload,
      resolveConflict,
      clearResolvedConflicts,
      clearSyncQueue,
      resetDemoData,
    }),
    [
      isLoading,
      isOnline,
      storageEngine,
      activeModule,
      setActiveModule,
      acervoTab,
      reviewsRadarTab,
      integrationsTab,
      openIntegrations,
      selectedAreaId,
      selectedProjectId,
      openProjectWorkspace,
      openAreaDetail,
      openRecordId,
      searchOpen,
      captureOpen,
      captureDefaults,
      openQuickCapture,
      closeQuickCapture,
      theme,
      resolvedTheme,
      setTheme,
      toggleTheme,
      showTips,
      setShowTips,
      toggleShowTips,
      dismissedTipIds,
      dismissTip,
      restoreModuleTips,
      restoreAllTips,
      activeAreas,
      activeProjects,
      milestones,
      activeRecords,
      versions,
      activeHabits,
      activeHabitLogs,
      activeRules,
      activeExternalRefs,
      saveExternalRef,
      updateExternalRef,
      deleteExternalRef,
      activeRadarItems,
      pendingRadarCount,
      aiAutonomyLevel,
      setAiAutonomyLevel,
      assistantOpen,
      assistantInitialPrompt,
      assistantInitialProjectId,
      openAiAssistant,
      closeAiAssistant,
      settingsFocusSection,
      clearSettingsFocusSection,
      openAiSettings,
      openSettingsTab,
      profileFocusSection,
      profileFocusGroupId,
      clearProfileFocus,
      openProfile,
      addRadarItems,
      updateRadarItemStatus,
      convertRadarItemToRecord,
      deleteRadarItem,
      runLocalRadarScan,
      activeReviews,
      reviewsInitialTab,
      openReviewsTab,
      saveReview,
      deleteReview,
      activeFinanceSnapshots,
      financeHookConfig,
      upsertFinanceSnapshot,
      importFinanceSnapshots,
      deleteFinanceSnapshot,
      updateFinanceHookConfig,
      financeBridgeSnapshot,
      currentFinanceMonthKey,
      getMonthlyFinanceBridgeSummary,
      refreshFinanceBridge,
      googleUser,
      googleRememberedEmail,
      isGoogleConnected,
      googleAuthLoading,
      connectGoogleWorkspace,
      disconnectGoogleWorkspace,
      handleGoogleAuthExpired,
      dashboardConfig,
      dashboardConfigUpdatedAt,
      alertPreferences,
      dismissedAlertIds,
      syncQueue,
      conflicts,
      pendingConflictsCount,
      activeConflictId,
      deviceId,
      deviceLabel,
      updateDeviceLabel,
      vaultMetadata,
      vaultConfigured,
      isVaultUnlocked,
      vaultAutoLockMinutes,
      encryptedGeminiKey,
      syncEncryptedGeminiKey,
      applyCloudVaultAndGeminiConfig,
      vaultModalMode,
      openVaultModal,
      closeVaultModal,
      initializeVault,
      unlockVault,
      lockVault,
      recoverVaultPassword,
      changeMasterPassword,
      rotateRecoveryKey,
      updateVaultAutoLock,
      inboxCount,
      toasts,
      notify,
      dismissToast,
      createRecord,
      updateRecord,
      reorderRoutineTask,
      restoreRecordVersion,
      archiveRecord,
      deleteRecord,
      toggleRecordLink,
      createArea,
      updateArea,
      reorderArea,
      toggleFavoriteArea,
      createProject,
      updateProject,
      reorderProject,
      toggleFavoriteProject,
      deleteProject,
      createMilestone,
      updateMilestone,
      reorderMilestone,
      deleteMilestone,
      createHabit,
      updateHabit,
      reorderHabit,
      toggleFavoriteHabit,
      toggleFavoriteRecord,
      deleteHabit,
      toggleHabitLog,
      createRule,
      toggleRule,
      deleteRule,
      toggleDashboardBlock,
      toggleDashboardBlockColSpan,
      setDashboardBlockMaxItems,
      reorderDashboardBlock,
      resetDashboardConfig,
      updateAlertPreferences,
      dismissAlert,
      resetDismissedAlerts,
      buildBackupPayload,
      importBackupPayload,
      mergeBackupPayload,
      resolveConflict,
      clearResolvedConflicts,
      clearSyncQueue,
      resetDemoData,
    ]
  );

  return <AnotaiContext.Provider value={value}>{children}</AnotaiContext.Provider>;
}

export function useAnotai(): AnotaiContextValue {
  const ctx = useContext(AnotaiContext);
  if (!ctx) throw new Error('useAnotai must be used inside AnotaiProvider');
  return ctx;
}
