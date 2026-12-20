export type ModuleId =
  | 'inicio'
  | 'entrada'
  | 'areas'
  | 'objetivos'
  | 'projetos'
  | 'rotina'
  | 'biblioteca'
  | 'acervo'
  | 'integracoes'
  | 'radar'
  | 'revisoes'
  | 'revisoes_radar'
  | 'financeiro'
  | 'compras'
  | 'alimentacao'
  | 'perfil'
  | 'configuracoes';

export type UserRole = 'admin' | 'finance_only';

export interface UserModulePermissions {
  anotai: boolean;
  financeiro: boolean;
  compras: boolean;
  alimentacao: boolean;
  betaTester?: boolean;
}

export type AppFeedbackType = 'improvement' | 'bug' | 'idea';
export type AppFeedbackStatus = 'pending' | 'accepted' | 'done' | 'dismissed';

export interface AppFeedbackItem {
  id: string;
  uid: string;
  userName: string;
  username: string;
  type: AppFeedbackType;
  message: string;
  route: string;
  contextLabel: string;
  deviceInfo: string;
  status: AppFeedbackStatus;
  clientCreatedAt: string;
  createdAtIso: string;
}

export interface UserProfileDoc {
  ownerUid: string;
  email: string;
  displayName: string;
  role: UserRole;
  modules: ModuleId[];
  isAdmin?: boolean;
  permissions?: UserModulePermissions;
  coupleId?: string;
  username?: string;
  lastDeviceId: string;
  lastDeviceLabel: string;
  schemaVersion: number;
  lastSyncedClientAt: string;
}

export type FinanceEntryType = 'despesa' | 'receita';
export type SharedSplitMode = '50_50' | 'individual' | 'proporcional';

export interface FinanceEntry {
  id: string;
  ownerUid: string;
  title: string;
  amount: number;
  type: FinanceEntryType;
  category: string;
  date: string; // YYYY-MM-DD
  account: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharedFinanceSpace {
  id: string;
  name: string;
  ownerUid: string;
  members: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SharedTransaction {
  id: string;
  coupleId: string;
  createdByUid: string;
  createdByName: string;
  title: string;
  amount: number;
  type: FinanceEntryType;
  category: string;
  date: string; // YYYY-MM-DD
  splitMode: SharedSplitMode;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type ThemePreference = 'light' | 'dark' | 'system';

export const AREA_ICON_KEYS = [
  'user',
  'briefcase',
  'newspaper',
  'heart',
  'book',
  'wallet',
  'compass',
  'layers',
  'landmark',
  'folder',
  'target',
  'pen',
  'home',
  'users',
  'utensils',
  'coffee',
  'leaf',
  'sun',
  'dumbbell',
  'stethoscope',
  'dog',
  'graduation',
  'brain',
  'code',
  'cpu',
  'chart',
  'piggy',
  'scale',
  'building',
  'lightbulb',
  'music',
  'camera',
  'film',
  'mic',
  'palette',
  'globe',
  'plane',
  'car',
  'map',
  'calendar',
  'shield',
  'wrench',
] as const;

export type AreaIconKey = (typeof AREA_ICON_KEYS)[number];

export type ProjectStatus =
  | 'em_desenvolvimento'
  | 'aguardando'
  | 'pausado'
  | 'concluido'
  | 'arquivado';

export type ProjectMode = 'simples' | 'complexo' | 'continuo';

export type ObjectiveHorizon = 'curto' | 'medio' | 'longo' | 'continuo';

export type HabitCadence = 'diario' | 'semanal' | 'dias_especificos';

export type CanonicalRecordType = 'entrada' | 'tarefa' | 'nota' | 'referencia';

export type LegacyRecordType =
  | 'acao'
  | 'ideia'
  | 'decisao'
  | 'oportunidade'
  | 'compromisso';

export type RecordType = CanonicalRecordType | LegacyRecordType;

export const SELECTABLE_RECORD_TYPES: readonly CanonicalRecordType[] = [
  'entrada',
  'tarefa',
  'nota',
  'referencia',
];

export type EpistemicType =
  | 'nao_definido'
  | 'fato'
  | 'interpretacao'
  | 'opiniao'
  | 'hipotese'
  | 'proposta';

export type PrivacyLevel = 'pessoal' | 'restrito' | 'sensivel';

export type TagDimension =
  | 'assunto'
  | 'natureza'
  | 'situacao'
  | 'importancia'
  | 'origem';

export interface TagItem {
  label: string;
  dimension: TagDimension;
}

export interface RecordAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl?: string;
  createdAt: string;
}

export interface OpportunityMeta {
  benefits?: string;
  conditions?: string;
  risks?: string;
  decision?: string;
  nextStep?: string;
  deadline?: string;
}

export interface LifeArea {
  id: string;
  name: string;
  description: string;
  icon: AreaIconKey;
  order: number;
  isFavorite?: boolean;
  archived: boolean;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Objective {
  id: string;
  title: string;
  purpose: string;
  areaIds: string[];
  horizon: ObjectiveHorizon;
  status: ProjectStatus;
  targetDate: string | null;
  progressMode: 'auto' | 'manual';
  manualProgress: number; // 0-100
  indicatorLabel: string;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  slug?: string;
  name: string;
  purpose: string;
  areaIds: string[];
  objectiveId?: string | null;
  horizon?: ObjectiveHorizon;
  targetDate?: string | null;
  progressMode?: 'auto' | 'manual';
  manualProgress?: number; // 0-100
  indicatorLabel?: string;
  order?: number | null;
  mode: ProjectMode;
  status: ProjectStatus;
  nextAction: string;
  fronts: string[];
  isFeatured: boolean;
  isFavorite?: boolean;
  requiresEpistemicTag: boolean;
  sharedScope?: 'private' | 'couple' | 'space';
  sharedSpaceId?: string | null;
  sharedSpaceName?: string | null;
  sharedSpaceType?: 'couple' | 'friend' | 'group' | null;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMilestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  frontName: string | null;
  targetDate: string | null; // YYYY-MM-DD
  completed: boolean;
  completedAt: string | null;
  order: number;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Habit {
  id: string;
  name: string;
  description: string;
  areaId: string | null;
  cadence: HabitCadence;
  targetPerWeek: number; // 1-7
  /** 0 = Dom .. 6 = Sáb; usado quando cadence === 'dias_especificos' */
  daysOfWeek?: number[];
  preferredPeriod: 'manha' | 'tarde' | 'noite' | 'qualquer';
  paused: boolean;
  archived: boolean;
  isFavorite?: boolean;
  order?: number | null;
  sharedScope?: 'private' | 'couple' | 'space';
  sharedSpaceId?: string | null;
  sharedSpaceName?: string | null;
  sharedSpaceType?: 'couple' | 'friend' | 'group' | null;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface HabitLog {
  id: string; // `${habitId}_${date}`
  habitId: string;
  date: string; // YYYY-MM-DD
  note?: string;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt?: string;
}

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  iv: string; // base64 (12 bytes)
  ciphertext: string; // base64 (includes GCM auth tag)
}

export interface SensitiveRecordPayload {
  title: string;
  content: string;
  sourceUrl: string;
  sourceLabel: string;
  attachments: RecordAttachment[];
  opportunityMeta?: OpportunityMeta;
}

export interface VaultMetadata {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  passwordSalt: string; // base64 (16 bytes)
  passwordWrappedDek: string; // base64 AES-GCM wrapped raw 256-bit DEK
  passwordWrapIv: string; // base64 (12 bytes)
  recoverySalt: string; // base64 (16 bytes)
  recoveryWrappedDek: string; // base64 AES-GCM wrapped raw 256-bit DEK
  recoveryWrapIv: string; // base64 (12 bytes)
  createdAt: string;
  updatedAt: string;
  recoveryKeyRotatedAt: string;
}

export const LOCKED_RECORD_PLACEHOLDER_TITLE = 'Registro protegido no cofre';

export interface KnowledgeRecord {
  id: string;
  recordType: RecordType;
  title: string;
  content: string;
  areaIds: string[];
  projectId: string | null;
  objectiveId?: string | null;
  frontName: string | null;
  status: 'ativo' | 'concluido' | 'aguardando' | 'arquivado';
  epistemicType: EpistemicType;
  privacyLevel: PrivacyLevel;
  isEncrypted?: boolean;
  encryptedPayload?: EncryptedEnvelope | null;
  /** True only in-memory while a persisted encrypted record awaits vault unlock */
  isLocked?: boolean;
  tags: TagItem[];
  sourceUrl: string;
  sourceLabel: string;
  attachments: RecordAttachment[];
  linkedRecordIds: string[];
  opportunityMeta?: OpportunityMeta;
  isFlexible: boolean;
  scheduledDate: string | null; // YYYY-MM-DD
  scheduledTime?: string | null; // HH:mm
  startDate?: string | null; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD
  dueDate?: string | null; // YYYY-MM-DD
  isFavorite?: boolean;
  order?: number | null;
  deviceId?: string;
  version: number;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface RecordVersionSnapshot {
  recordType: RecordType;
  title: string;
  content: string;
  areaIds: string[];
  projectId: string | null;
  frontName: string | null;
  status: KnowledgeRecord['status'];
  epistemicType: EpistemicType;
  privacyLevel: PrivacyLevel;
  tags: TagItem[];
  sourceUrl: string;
  sourceLabel: string;
  isEncrypted?: boolean;
  encryptedPayload?: EncryptedEnvelope | null;
}

export interface RecordVersion {
  id: string;
  recordId: string;
  version: number;
  reason: string;
  isConflictSnapshot?: boolean;
  conflictSource?: string;
  snapshot: RecordVersionSnapshot;
  createdAt: string;
}

export type ConflictFieldKey =
  | 'title'
  | 'content'
  | 'recordType'
  | 'status'
  | 'epistemicType'
  | 'privacyLevel'
  | 'areaIds'
  | 'projectId'
  | 'frontName'
  | 'tags'
  | 'sourceUrl'
  | 'sourceLabel'
  | 'scheduledDate';

export interface SyncConflict {
  id: string;
  recordId: string;
  sourceLabel: string;
  detectedAt: string;
  localVersion: number;
  localUpdatedAt: string;
  incomingVersion: number;
  incomingUpdatedAt: string;
  changedFields: ConflictFieldKey[];
  localSnapshot: RecordVersionSnapshot & { scheduledDate: string | null };
  incomingSnapshot: RecordVersionSnapshot & { scheduledDate: string | null };
  status: 'pendente' | 'resolvido';
  resolution?: 'local' | 'remoto' | 'mesclado';
  resolvedAt?: string;
}

export interface AutoRule {
  id: string;
  name: string;
  keywords: string[];
  enabled: boolean;
  suggestAreaId: string | null;
  suggestProjectId: string | null;
  suggestFrontName: string | null;
  suggestRecordType: RecordType | null;
  suggestEpistemicType: EpistemicType | null;
  suggestTags: string[];
  deletedAt?: number | null;
  createdAt: string;
  updatedAt?: string;
}

export type DashboardBlockId =
  | 'captura'
  | 'hoje'
  | 'resumo'
  | 'alertas'
  | 'financas'
  | 'lembrar'
  | 'entrada'
  | 'projetos_destaque'
  | 'objetivos'
  | 'biblioteca'
  | 'areas';

export type DashboardBlockColSpan = 1 | 2;
export type DashboardBlockMaxItems = 2 | 4 | 6;

export interface DashboardBlockConfig {
  id: DashboardBlockId;
  visible: boolean;
  colSpan: DashboardBlockColSpan;
  maxItems?: DashboardBlockMaxItems;
}

export interface AlertPreferences {
  enabled: boolean;
  inboxThreshold: number;
  upcomingDays: number;
  stalledProjectDays: number;
  opportunityReviewDays: number;
  maxVisible: number;
  showInboxAlert: boolean;
  showUpcomingAlert: boolean;
  showStalledAlert: boolean;
  showOpportunityAlert: boolean;
}

export type ExternalRefProvider = 'google_calendar' | 'google_drive' | 'gmail';

export type IntegrationsTabId = 'calendar' | 'drive' | 'gmail';

export interface ExternalRef {
  id: string;
  provider: ExternalRefProvider;
  externalId: string;
  title: string;
  subtitle?: string;
  url?: string;
  mimeType?: string;
  sizeBytes?: number;
  eventStart?: string;
  eventEnd?: string;
  allDay?: boolean;
  etag?: string;
  sender?: string;
  receivedAt?: string;
  extractedDates?: string[];
  recordId: string | null;
  projectId: string | null;
  lastSyncedAt: string;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export const EXTERNAL_PROVIDER_LABELS: Record<ExternalRefProvider, string> = {
  google_calendar: 'Google Calendar',
  google_drive: 'Google Drive',
  gmail: 'Gmail',
};

export type AiAutonomyLevel = 1 | 2 | 3 | 4;

export const AI_AUTONOMY_LABELS: Record<
  AiAutonomyLevel,
  { short: string; title: string; description: string }
> = {
  1: {
    short: 'Nível 1 · Leitura',
    title: '1 · Leitura e consulta',
    description: 'Apenas responde perguntas, resume e cita fontes da sua base.',
  },
  2: {
    short: 'Nível 2 · Sugestão',
    title: '2 · Sugestão com justificativa',
    description: 'Propõe classificações, vínculos e próximos passos sem alterar nada.',
  },
  3: {
    short: 'Nível 3 · Preparação',
    title: '3 · Preparação assistida',
    description: 'Monta rascunhos prontos de notas, ações ou decisões para você aprovar.',
  },
  4: {
    short: 'Nível 4 · Autorizada',
    title: '4 · Execução autorizada',
    description: 'Cria ou converte registros sugeridos mediante confirmação explícita.',
  },
};

export type RadarItemStatus =
  | 'pendente'
  | 'aceita'
  | 'ignorada'
  | 'arquivada'
  | 'convertida';

export type RadarPriority = 'alta' | 'media' | 'baixa';

export type RadarItemOrigin = 'local' | 'ia';

export type RadarCategory =
  | 'conexao'
  | 'lacuna'
  | 'pauta'
  | 'oportunidade'
  | 'manutencao'
  | 'proximo_passo';

export interface RadarItem {
  id: string;
  title: string;
  summary: string;
  justification: string;
  category: RadarCategory;
  priority: RadarPriority;
  epistemicType: Exclude<EpistemicType, 'nao_definido' | 'opiniao'>;
  status: RadarItemStatus;
  origin: RadarItemOrigin;
  sourceRecordIds: string[];
  areaIds: string[];
  projectId: string | null;
  suggestedRecordType: Exclude<RecordType, 'entrada' | 'compromisso'>;
  convertedRecordId: string | null;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export const RADAR_STATUS_LABELS: Record<RadarItemStatus, string> = {
  pendente: 'Pendentes',
  aceita: 'Aceitas',
  convertida: 'Convertidas',
  arquivada: 'Arquivadas',
  ignorada: 'Ignoradas',
};

export const RADAR_PRIORITY_LABELS: Record<RadarPriority, string> = {
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

export const RADAR_CATEGORY_LABELS: Record<RadarCategory, string> = {
  conexao: 'Conexão entre notas',
  lacuna: 'Lacuna em projeto',
  pauta: 'Pauta editorial',
  oportunidade: 'Pauta estratégica',
  manutencao: 'Manutenção de base',
  proximo_passo: 'Próximo passo',
};

export interface AiTriageSuggestion {
  recordType: Exclude<RecordType, 'entrada'>;
  areaId: string | null;
  projectId: string | null;
  frontName: string | null;
  epistemicType: EpistemicType;
  tags: string[];
  summary: string;
  justification: string;
}

export interface AiFactCitation {
  text: string;
  sourceRecordIds: string[];
}

export interface AiDraftAction {
  kind: 'nota' | 'tarefa' | 'acao' | 'decisao' | 'ideia';
  title: string;
  content: string;
  areaId: string | null;
  projectId: string | null;
  frontName: string | null;
  epistemicType: EpistemicType;
  justification: string;
}

export interface AiAssistStructuredResponse {
  summary: string;
  facts: AiFactCitation[];
  interpretations: string[];
  hypotheses: string[];
  suggestions: string[];
  draftActions: AiDraftAction[];
}

export interface AiSearchMatch {
  recordId: string;
  tier: 'Alta' | 'Média' | 'Relacionada';
}

export type ReviewPeriodType = 'semanal' | 'mensal';

export type ReviewStatus = 'rascunho' | 'concluida';

export interface ReviewChecklistItem {
  id: string;
  label: string;
  done: boolean;
  targetModule?: ModuleId;
}

export interface ReviewMetricsSnapshot {
  completedRecords: number;
  createdRecords: number;
  inboxCreated: number;
  inboxPendingNow: number;
  milestonesCompleted: number;
  activeProjectsTouched: number;
  activeProjectsTotal: number;
  decisionsLogged: number;
  opportunitiesOpen: number;
  habitLogsCount: number;
  habitTargetCount: number;
  radarResolvedCount: number;
  radarPendingNow: number;
  epistemicFacts: number;
  epistemicHypotheses: number;
  epistemicProposals: number;
}

export interface PeriodicReview {
  id: string;
  periodType: ReviewPeriodType;
  /** 'YYYY-Www' for semanal (e.g. '2026-W50') or 'YYYY-MM' for mensal (e.g. '2026-12') */
  periodKey: string;
  periodLabel: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status: ReviewStatus;
  metrics: ReviewMetricsSnapshot;
  checklist: ReviewChecklistItem[];
  highlights: string;
  blockers: string;
  learnings: string;
  decisions: string;
  nextPriorities: string[];
  /** Qualitative feeling/energy label (non-numeric, non-punitive) */
  rhythmNote: 'leve' | 'equilibrado' | 'intenso' | 'disperso' | '';
  linkedFinanceMonth: string | null; // YYYY-MM
  completedAt: string | null;
  deletedAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export const REVIEW_RHYTHM_LABELS: Record<Exclude<PeriodicReview['rhythmNote'], ''>, string> = {
  leve: 'Ritmo leve',
  equilibrado: 'Equilibrado',
  intenso: 'Intenso',
  disperso: 'Disperso',
};

export type FinanceQualitativeStatus = 'folga' | 'equilibrado' | 'atencao';

export interface MonthlyFinanceSnapshot {
  id: string;
  monthKey: string; // YYYY-MM
  status: FinanceQualitativeStatus;
  sourceApp: string;
  savingsRatePct: number | null; // 0-100
  reserveProgressPct: number | null; // 0-100
  /** Optional summarized amounts (never individual transactions); stored locally as restrito */
  incomeTotal: number | null;
  expenseTotal: number | null;
  linkedObjectiveId: string | null;
  note: string;
  privacyLevel: 'restrito' | 'pessoal';
  importedVia: 'manual' | 'json' | 'csv';
  deletedAt?: number | null;
  updatedAt: string;
  createdAt: string;
}

export interface FinanceHookConfig {
  externalAppName: string;
  externalAppUrl: string;
  showMonetaryValues: boolean;
  defaultPrivacy: 'restrito' | 'pessoal';
  syncCadenceNote: string;
}

export const DEFAULT_FINANCE_HOOK_CONFIG: FinanceHookConfig = {
  externalAppName: '',
  externalAppUrl: '',
  showMonetaryValues: false,
  defaultPrivacy: 'restrito',
  syncCadenceNote: 'Consolidar apenas indicadores mensais resumidos durante a revisão mensal.',
};

export const FINANCE_STATUS_LABELS: Record<FinanceQualitativeStatus, string> = {
  folga: 'Com folga',
  equilibrado: 'Equilibrado',
  atencao: 'Em atenção',
};

export interface SyncQueueItem {
  id: string;
  entityType:
    | 'area'
    | 'objective'
    | 'project'
    | 'milestone'
    | 'record'
    | 'habit'
    | 'habit_log'
    | 'rule'
    | 'vault'
    | 'external_ref'
    | 'radar_item'
    | 'review'
    | 'finance_snapshot';
  entityId: string;
  operation: 'create' | 'update' | 'delete';
  baseVersion: number;
  queuedAt: string;
  deviceId?: string;
  summary?: string;
}

export interface AnotaiBackupPayload {
  schemaVersion: 1 | 2 | 3 | 4 | 5 | 6;
  app: 'Anotai';
  exportedAt: string;
  deviceId?: string;
  deviceLabel?: string;
  includesDecryptedSensitive?: boolean;
  vaultMetadata?: VaultMetadata | null;
  areas: LifeArea[];
  objectives?: Objective[];
  projects: Project[];
  milestones?: ProjectMilestone[];
  records: KnowledgeRecord[];
  versions: RecordVersion[];
  habits?: Habit[];
  habitLogs?: HabitLog[];
  rules: AutoRule[];
  externalRefs?: ExternalRef[];
  radarItems?: RadarItem[];
  reviews?: PeriodicReview[];
  financeSnapshots?: MonthlyFinanceSnapshot[];
  financeHookConfig?: FinanceHookConfig;
  dashboardConfig?: DashboardBlockConfig[];
  alertPreferences?: AlertPreferences;
}

export interface LibraryFilters {
  query: string;
  areaId: string;
  projectId: string;
  frontName: string;
  recordType: RecordType | 'todos';
  epistemicType: EpistemicType | 'todos';
  privacyLevel: PrivacyLevel | 'todos';
  tag: string;
  includeArchived: boolean;
  excludeInbox?: boolean;
}

export const RECORD_TYPE_LABELS: Record<RecordType, string> = {
  entrada: 'Entrada',
  tarefa: 'Tarefa',
  nota: 'Nota',
  referencia: 'Referência',
  acao: 'Tarefa',
  compromisso: 'Tarefa',
  ideia: 'Nota',
  decisao: 'Nota',
  oportunidade: 'Nota',
};

export const EPISTEMIC_LABELS: Record<EpistemicType, string> = {
  nao_definido: 'Sem classificação',
  fato: 'Fato comprovado',
  interpretacao: 'Interpretação',
  opiniao: 'Opinião',
  hipotese: 'Hipótese',
  proposta: 'Proposta',
};

export const PRIVACY_LABELS: Record<PrivacyLevel, string> = {
  pessoal: 'Pessoal',
  restrito: 'Restrito',
  sensivel: 'Sensível',
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  em_desenvolvimento: 'Em desenvolvimento',
  aguardando: 'Aguardando',
  pausado: 'Pausado',
  concluido: 'Concluído',
  arquivado: 'Arquivado',
};

export const PROJECT_MODE_LABELS: Record<ProjectMode, string> = {
  simples: 'Simples',
  complexo: 'Complexo',
  continuo: 'Iniciativa contínua',
};

export const OBJECTIVE_HORIZON_LABELS: Record<ObjectiveHorizon, string> = {
  curto: 'Curto prazo',
  medio: 'Médio prazo',
  longo: 'Longo prazo',
  continuo: 'Contínuo',
};

export const HABIT_PERIOD_LABELS: Record<Habit['preferredPeriod'], string> = {
  manha: 'Manhã',
  tarde: 'Tarde',
  noite: 'Noite',
  qualquer: 'Livre',
};

export const TAG_DIMENSION_LABELS: Record<TagDimension, string> = {
  assunto: 'Assunto',
  natureza: 'Natureza',
  situacao: 'Situação',
  importancia: 'Importância',
  origem: 'Origem',
};

export const DASHBOARD_BLOCK_LABELS: Record<
  DashboardBlockId,
  { title: string; description: string }
> = {
  captura: {
    title: 'Captura rápida',
    description: 'Campo direto para enviar anotações à Entrada.',
  },
  hoje: {
    title: 'O seu dia hoje',
    description: 'Calendário de 7 dias com tarefas e hábitos do dia selecionado.',
  },
  resumo: {
    title: 'Resumo numérico',
    description: 'Indicadores de pendências, projetos, destaques e hábitos.',
  },
  alertas: {
    title: 'Lembretes moderados',
    description: 'Alertas discretos e configuráveis sem urgência artificial.',
  },
  financas: {
    title: 'Resumo financeiro',
    description: 'Indicador consolidado do mês vindo do Painel Financeiro.',
  },
  lembrar: {
    title: 'Lembrar disso',
    description: 'Resgate diário de uma nota ou ideia antiga para manter ativa, virar tarefa ou arquivar.',
  },
  entrada: {
    title: 'Entrada recente',
    description: 'Últimas capturas aguardando triagem ou leitura.',
  },
  projetos_destaque: {
    title: 'Projetos em destaque',
    description: 'Projetos prioritários com próxima tarefa e andamento.',
  },
  objetivos: {
    title: 'Projetos por horizonte',
    description: 'Andamento e prazos dos projetos unificados por horizonte.',
  },
  biblioteca: {
    title: 'Atualizados na Biblioteca',
    description: 'Registros mais recentes com controle de versão.',
  },
  areas: {
    title: 'Áreas da vida',
    description: 'Índice rápido das suas áreas ativas.',
  },
};

export const DEFAULT_DASHBOARD_CONFIG: DashboardBlockConfig[] = [
  { id: 'captura', visible: true, colSpan: 1 },
  { id: 'resumo', visible: true, colSpan: 1 },
  { id: 'hoje', visible: true, colSpan: 2 },
  { id: 'financas', visible: true, colSpan: 1 },
  { id: 'alertas', visible: true, colSpan: 1 },
  { id: 'lembrar', visible: true, colSpan: 1 },
  { id: 'entrada', visible: true, colSpan: 1 },
  { id: 'projetos_destaque', visible: true, colSpan: 1, maxItems: 4 },
  { id: 'objetivos', visible: true, colSpan: 1 },
  { id: 'biblioteca', visible: true, colSpan: 1 },
  { id: 'areas', visible: true, colSpan: 2 },
];

export const DEFAULT_ALERT_PREFERENCES: AlertPreferences = {
  enabled: true,
  inboxThreshold: 5,
  upcomingDays: 4,
  stalledProjectDays: 14,
  opportunityReviewDays: 10,
  maxVisible: 3,
  showInboxAlert: true,
  showUpcomingAlert: true,
  showStalledAlert: true,
  showOpportunityAlert: true,
};

export type FinanceInboxStatus = 'pending' | 'confirmed' | 'discarded';

export interface FinanceInboxItem {
  id: string;
  ownerUid: string;
  amount: number;
  description: string;
  txDate: string; // YYYY-MM-DD
  status: FinanceInboxStatus;
  linkedRecordId: string | null;
  confirmedTxId?: number | null;
  sharedChoice?: 'individual' | 'compartilhado' | null;
  bank?: string | null;
  cat?: string | null;
  createdAt: string;
  updatedAt: string;
}
