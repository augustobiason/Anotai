import type {
  AlertPreferences,
  AutoRule,
  CanonicalRecordType,
  EpistemicType,
  Habit,
  HabitLog,
  KnowledgeRecord,
  LibraryFilters,
  LifeArea,
  MonthlyFinanceSnapshot,
  Objective,
  ObjectiveHorizon,
  Project,
  ProjectMilestone,
  RecordType,
  RecordVersion,
} from '../types/anotai';
import {
  EPISTEMIC_LABELS,
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
} from '../types/anotai';
import { formatShortDate, parseFlexibleDate, shiftYmd } from './format';

export function resolveProjectHorizon(
  project: Pick<Project, 'horizon' | 'mode'>
): ObjectiveHorizon {
  if (
    project.horizon === 'curto' ||
    project.horizon === 'medio' ||
    project.horizon === 'longo' ||
    project.horizon === 'continuo'
  ) {
    return project.horizon;
  }
  return project.mode === 'continuo' ? 'continuo' : 'medio';
}

export function sortWithFavoritesAndOrder<
  T extends {
    isFavorite?: boolean;
    isFeatured?: boolean;
    order?: number | null;
    updatedAt?: string;
    createdAt?: string;
    name?: string;
  },
>(items: T[], fallbackTiebreaker?: (a: T, b: T) => number): T[] {
  return [...items].sort((a, b) => {
    const favA = Boolean(a.isFavorite || a.isFeatured) ? 1 : 0;
    const favB = Boolean(b.isFavorite || b.isFeatured) ? 1 : 0;
    if (favA !== favB) return favB - favA;

    const oa = typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER;
    const ob = typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;

    if (fallbackTiebreaker) return fallbackTiebreaker(a, b);
    return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
  });
}

export function normalizeRecordType(rawType: RecordType | string | null | undefined): CanonicalRecordType {
  switch (rawType) {
    case 'entrada':
      return 'entrada';
    case 'tarefa':
    case 'acao':
    case 'compromisso':
      return 'tarefa';
    case 'referencia':
      return 'referencia';
    case 'nota':
    case 'ideia':
    case 'decisao':
    case 'oportunidade':
    default:
      return 'nota';
  }
}

export function migrateLegacyOpportunityRecord(record: KnowledgeRecord): {
  record: KnowledgeRecord;
  changed: boolean;
} {
  const isLegacyOppType = record.recordType === 'oportunidade';
  const meta = record.opportunityMeta;
  const hasMetaObject = meta !== undefined && meta !== null;
  if (!isLegacyOppType && !hasMetaObject) {
    return { record, changed: false };
  }

  let nextTags = Array.isArray(record.tags) ? [...record.tags] : [];
  const hasOppTag = nextTags.some(
    (t) => normalizeText(t.label) === 'oportunidade'
  );
  if (!hasOppTag) {
    nextTags = [...nextTags, { label: 'oportunidade', dimension: 'assunto' }];
  }

  // If record is encrypted/locked, convert type + tag only and preserve encrypted payload until unlocked
  if (record.isLocked || record.isEncrypted) {
    const changed = isLegacyOppType || !hasOppTag;
    return {
      record: changed
        ? {
            ...record,
            recordType: 'nota',
            tags: nextTags,
          }
        : record,
      changed,
    };
  }

  const metaLines: string[] = [];
  if (meta && typeof meta === 'object') {
    if (meta.benefits?.trim()) metaLines.push(`Benefícios: ${meta.benefits.trim()}`);
    if (meta.conditions?.trim()) metaLines.push(`Condições: ${meta.conditions.trim()}`);
    if (meta.risks?.trim()) metaLines.push(`Riscos: ${meta.risks.trim()}`);
    if (meta.decision?.trim()) metaLines.push(`Decisão: ${meta.decision.trim()}`);
    if (meta.nextStep?.trim()) metaLines.push(`Próximo passo: ${meta.nextStep.trim()}`);
    if (meta.deadline?.trim()) metaLines.push(`Prazo: ${meta.deadline.trim()}`);
  }

  let nextContent = record.content ?? '';
  if (metaLines.length > 0) {
    const missingLines = metaLines.filter((line) => !nextContent.includes(line));
    if (missingLines.length > 0) {
      nextContent = nextContent.trim()
        ? `${nextContent.trim()}\n\n${missingLines.join('\n')}`
        : missingLines.join('\n');
    }
  }

  const nextDueDate = record.dueDate ?? (meta?.deadline?.trim() || null);
  const { opportunityMeta: _dropped, ...rest } = record;
  return {
    record: {
      ...rest,
      recordType: 'nota',
      content: nextContent,
      tags: nextTags,
      dueDate: nextDueDate,
      opportunityMeta: undefined,
    },
    changed: true,
  };
}

export function migrateLegacyOpportunityRecords(records: KnowledgeRecord[]): {
  records: KnowledgeRecord[];
  updatedRecords: KnowledgeRecord[];
  changed: boolean;
} {
  const nextRecords: KnowledgeRecord[] = [];
  const updatedRecords: KnowledgeRecord[] = [];
  let changed = false;

  for (const rec of records) {
    const res = migrateLegacyOpportunityRecord(rec);
    nextRecords.push(res.record);
    if (res.changed) {
      changed = true;
      updatedRecords.push(res.record);
    }
  }

  return { records: nextRecords, updatedRecords, changed };
}

export function isTaskRecordType(rawType: RecordType | string | null | undefined): boolean {
  return rawType === 'tarefa' || rawType === 'acao' || rawType === 'compromisso';
}

export function getTaskEffectiveRange(
  rec: Pick<KnowledgeRecord, 'scheduledDate' | 'startDate' | 'endDate'>
): { start: string; end: string } | null {
  const s = rec.startDate && rec.startDate.length >= 10 ? rec.startDate.slice(0, 10) : null;
  const e = rec.endDate && rec.endDate.length >= 10 ? rec.endDate.slice(0, 10) : null;
  const sched = rec.scheduledDate && rec.scheduledDate.length >= 10 ? rec.scheduledDate.slice(0, 10) : null;

  if (s && e) {
    return s <= e ? { start: s, end: e } : { start: e, end: s };
  }
  if (s && !e) {
    if (sched && sched > s) return { start: s, end: sched };
    return { start: s, end: s };
  }
  if (!s && e) {
    if (sched && sched <= e) return { start: sched, end: e };
    return { start: e, end: e };
  }
  if (sched) {
    return { start: sched, end: sched };
  }
  return null;
}

export function isTaskActiveOnDate(
  rec: Pick<KnowledgeRecord, 'scheduledDate' | 'startDate' | 'endDate'>,
  ymd: string
): boolean {
  const range = getTaskEffectiveRange(rec);
  if (!range || !ymd) return false;
  return ymd >= range.start && ymd <= range.end;
}

function diffYmdDays(startYmd: string, endYmd: string): number {
  const [y1, m1, d1] = startYmd.split('-').map(Number);
  const [y2, m2, d2] = endYmd.split('-').map(Number);
  const t1 = Date.UTC(y1 || 2026, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2 || 2026, (m2 || 1) - 1, d2 || 1);
  return Math.round((t2 - t1) / 86_400_000);
}

export function formatTaskPeriodBadge(
  rec: Pick<KnowledgeRecord, 'scheduledDate' | 'startDate' | 'endDate'>,
  refYmd: string,
  now: Date = new Date()
): string | null {
  const range = getTaskEffectiveRange(rec);
  if (!range || range.start === range.end) return null;
  const totalDays = Math.max(1, diffYmdDays(range.start, range.end) + 1);
  if (refYmd >= range.start && refYmd <= range.end) {
    const currentDay = Math.max(1, Math.min(totalDays, diffYmdDays(range.start, refYmd) + 1));
    return `Dia ${currentDay}/${totalDays} · Até ${formatShortDate(range.end, now)}`;
  }
  return `${formatShortDate(range.start, now)} – ${formatShortDate(range.end, now)}`;
}

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isSafeUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Extracts the first valid http:// or https:// URL typed or pasted inside free text,
 * trimming common trailing sentence punctuation (.,;:!?) and unbalanced parentheses.
 */
export function extractFirstSafeUrl(text: string): string {
  if (!text) return '';
  const regex = /https?:\/\/[^\s<>"'`]+/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    let candidate = match[0];
    while (candidate.length > 0 && /[.,;:!?\]}>"']$/.test(candidate)) {
      candidate = candidate.slice(0, -1);
    }
    while (candidate.endsWith(')')) {
      const opens = (candidate.match(/\(/g) ?? []).length;
      const closes = (candidate.match(/\)/g) ?? []).length;
      if (closes > opens) {
        candidate = candidate.slice(0, -1);
      } else {
        break;
      }
    }
    if (isSafeUrl(candidate)) {
      try {
        const parsed = new URL(candidate);
        if (parsed.hostname && parsed.hostname.includes('.')) {
          return parsed.toString();
        }
      } catch {
        // continue searching
      }
    }
  }
  return '';
}

export function extractUrlHostname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return rawUrl.trim();
  }
}

export interface RuleSuggestion {
  ruleId: string;
  ruleName: string;
  matchedKeywords: string[];
  areaId: string | null;
  projectId: string | null;
  frontName: string | null;
  recordType: RecordType | null;
  epistemicType: EpistemicType | null;
  tags: string[];
}

export function matchAutoRules(
  text: string,
  rules: AutoRule[]
): RuleSuggestion[] {
  const haystack = normalizeText(text);
  if (!haystack) return [];

  const matches: RuleSuggestion[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const matchedKeywords = rule.keywords
      .map((kw) => kw.trim())
      .filter((kw) => kw.length > 0 && haystack.includes(normalizeText(kw)));

    if (matchedKeywords.length > 0) {
      matches.push({
        ruleId: rule.id,
        ruleName: rule.name,
        matchedKeywords,
        areaId: rule.suggestAreaId,
        projectId: rule.suggestProjectId,
        frontName: rule.suggestFrontName,
        recordType: rule.suggestRecordType,
        epistemicType: rule.suggestEpistemicType,
        tags: rule.suggestTags,
      });
    }
  }
  return matches.sort(
    (a, b) => b.matchedKeywords.length - a.matchedKeywords.length
  );
}

export interface ValidationResult {
  valid: boolean;
  errors: {
    title?: string;
    sourceUrl?: string;
    name?: string;
  };
}

export function validateCaptureInput(input: {
  title: string;
  content: string;
  sourceUrl: string;
  attachmentCount?: number;
}): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  const hasAttachment = (input.attachmentCount ?? 0) > 0;
  if (!input.title.trim() && !input.content.trim() && !input.sourceUrl.trim() && !hasAttachment) {
    errors.title = 'Escreva uma anotação, anexe um arquivo ou cole um link antes de salvar.';
  }
  if (input.sourceUrl.trim() && !isSafeUrl(input.sourceUrl)) {
    errors.sourceUrl = 'Informe um endereço válido iniciado por http:// ou https://.';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function deriveTitleFromCapture(
  title: string,
  content: string,
  sourceUrl: string
): string {
  const cleanTitle = title.trim();
  if (cleanTitle) return cleanTitle;
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (firstLine) {
    return firstLine.length > 88 ? `${firstLine.slice(0, 85).trim()}...` : firstLine;
  }
  const cleanUrl = sourceUrl.trim();
  if (cleanUrl) {
    try {
      const parsed = new URL(cleanUrl);
      return `Link salvo — ${parsed.hostname.replace(/^www\./, '')}`;
    } catch {
      return cleanUrl.slice(0, 88);
    }
  }
  return '';
}

export function validateAreaInput(name: string): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  if (!name.trim()) {
    errors.name = 'Informe um nome para a área.';
  } else if (name.trim().length < 2) {
    errors.name = 'O nome da área deve ter pelo menos 2 caracteres.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateProjectInput(name: string): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  if (!name.trim()) {
    errors.name = 'Informe um nome para o projeto.';
  } else if (name.trim().length < 2) {
    errors.name = 'O nome do projeto deve ter pelo menos 2 caracteres.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateObjectiveInput(title: string): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  if (!title.trim()) {
    errors.title = 'Informe um título para o objetivo.';
  } else if (title.trim().length < 3) {
    errors.title = 'O título do objetivo deve ter pelo menos 3 caracteres.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateMilestoneInput(title: string): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  if (!title.trim()) {
    errors.title = 'Informe o nome da etapa ou marco.';
  } else if (title.trim().length < 2) {
    errors.title = 'O nome da etapa deve ter pelo menos 2 caracteres.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateHabitInput(name: string): ValidationResult {
  const errors: ValidationResult['errors'] = {};
  if (!name.trim()) {
    errors.name = 'Informe um nome para o hábito.';
  } else if (name.trim().length < 2) {
    errors.name = 'O nome do hábito deve ter pelo menos 2 caracteres.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function filterRecords(
  records: KnowledgeRecord[],
  filters: LibraryFilters
): KnowledgeRecord[] {
  const q = normalizeText(filters.query);

  return records
    .filter((rec) => {
      if (filters.excludeInbox && rec.recordType === 'entrada') return false;
      const isArchived = rec.status === 'arquivado' || rec.archivedAt !== null;
      if (!filters.includeArchived && isArchived) return false;
      if (filters.areaId && filters.areaId !== 'todas') {
        if (!rec.areaIds.includes(filters.areaId)) return false;
      }
      if (filters.projectId && filters.projectId !== 'todos') {
        if (rec.projectId !== filters.projectId) return false;
      }
      if (filters.frontName && filters.frontName !== 'todas') {
        if (rec.frontName !== filters.frontName) return false;
      }
      if (filters.recordType !== 'todos') {
        if (normalizeRecordType(rec.recordType) !== normalizeRecordType(filters.recordType)) {
          return false;
        }
      }
      if (
        filters.epistemicType !== 'todos' &&
        rec.epistemicType !== filters.epistemicType
      ) {
        return false;
      }
      if (
        filters.privacyLevel !== 'todos' &&
        rec.privacyLevel !== filters.privacyLevel
      ) {
        return false;
      }
      if (filters.tag && filters.tag !== 'todas') {
        const target = normalizeText(filters.tag);
        if (!rec.tags.some((t) => normalizeText(t.label) === target)) {
          return false;
        }
      }
      if (q) {
        // Locked encrypted records never expose content to text queries
        if (rec.isLocked) {
          const lockedCorpus = normalizeText(
            [rec.frontName ?? '', ...rec.tags.map((t) => t.label), 'sensivel cofre protegido'].join(' ')
          );
          const tokens = q.split(/\s+/).filter(Boolean);
          if (!tokens.every((token) => lockedCorpus.includes(token))) return false;
        } else {
          const tokens = q.split(/\s+/).filter(Boolean);
          const corpus = normalizeText(
            [
              rec.title,
              rec.content,
              rec.sourceLabel,
              rec.sourceUrl,
              rec.frontName ?? '',
              ...rec.tags.map((t) => t.label),
            ].join(' ')
          );
          if (!tokens.every((token) => corpus.includes(token))) return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const favA = a.isFavorite ? 1 : 0;
      const favB = b.isFavorite ? 1 : 0;
      if (favA !== favB) return favB - favA;
      const oa = typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER;
      const ob = typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

export function createVersionSnapshot(
  record: KnowledgeRecord,
  reason: string,
  versionId: string,
  timestamp: string
): RecordVersion {
  return {
    id: versionId,
    recordId: record.id,
    version: record.version,
    reason,
    snapshot: {
      recordType: record.recordType,
      title: record.title,
      content: record.content,
      areaIds: [...record.areaIds],
      projectId: record.projectId,
      frontName: record.frontName,
      status: record.status,
      epistemicType: record.epistemicType,
      privacyLevel: record.privacyLevel,
      tags: record.tags.map((t) => ({ ...t })),
      sourceUrl: record.sourceUrl,
      sourceLabel: record.sourceLabel,
    },
    createdAt: timestamp,
  };
}

export function applyVersionRestore(
  current: KnowledgeRecord,
  targetVersion: RecordVersion,
  timestamp: string
): KnowledgeRecord {
  const snap = targetVersion.snapshot;
  return {
    ...current,
    recordType: snap.recordType,
    title: snap.title,
    content: snap.content,
    areaIds: [...snap.areaIds],
    projectId: snap.projectId,
    frontName: snap.frontName,
    status: snap.status,
    epistemicType: snap.epistemicType,
    privacyLevel: snap.privacyLevel,
    tags: snap.tags.map((t) => ({ ...t })),
    sourceUrl: snap.sourceUrl,
    sourceLabel: snap.sourceLabel,
    archivedAt: snap.status === 'arquivado' ? current.archivedAt ?? timestamp : null,
    version: current.version + 1,
    updatedAt: timestamp,
  };
}

export interface EpistemicCount {
  type: Exclude<EpistemicType, 'nao_definido'>;
  label: string;
  count: number;
}

const ORDERED_EPISTEMIC: Array<Exclude<EpistemicType, 'nao_definido'>> = [
  'fato',
  'interpretacao',
  'opiniao',
  'hipotese',
  'proposta',
];

export function computeEpistemicBreakdown(
  records: KnowledgeRecord[]
): EpistemicCount[] {
  const map = new Map<EpistemicType, number>();
  for (const r of records) {
    if (r.status === 'arquivado' || r.archivedAt !== null) continue;
    map.set(r.epistemicType, (map.get(r.epistemicType) ?? 0) + 1);
  }
  return ORDERED_EPISTEMIC.map((type) => ({
    type,
    label: EPISTEMIC_LABELS[type],
    count: map.get(type) ?? 0,
  }));
}

export function computeProjectTaskProgress(
  projectId: string,
  records: KnowledgeRecord[],
  legacyMilestones: ProjectMilestone[] = []
): { completed: number; total: number; percent: number } {
  const projectTasks = records.filter(
    (r) =>
      r.projectId === projectId &&
      isTaskRecordType(r.recordType) &&
      r.status !== 'arquivado' &&
      r.archivedAt === null
  );
  const existingIds = new Set(projectTasks.map((r) => r.id));
  const unmigratedMilestones = legacyMilestones.filter(
    (m) => m.projectId === projectId && !existingIds.has(`task_ms_${m.id}`)
  );

  const total = projectTasks.length + unmigratedMilestones.length;
  if (total === 0) return { completed: 0, total: 0, percent: 0 };

  const completed =
    projectTasks.filter((r) => r.status === 'concluido').length +
    unmigratedMilestones.filter((m) => m.completed).length;

  return {
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

export function getNextPendingProjectTask(
  projectId: string,
  records: KnowledgeRecord[]
): KnowledgeRecord | null {
  const pending = records
    .filter(
      (r) =>
        r.projectId === projectId &&
        isTaskRecordType(r.recordType) &&
        r.status !== 'concluido' &&
        r.status !== 'arquivado' &&
        r.archivedAt === null
    )
    .sort((a, b) => {
      const oa = a.order ?? Number.MAX_SAFE_INTEGER;
      const ob = b.order ?? Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      const da = a.scheduledDate ?? '9999-12-31';
      const db = b.scheduledDate ?? '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return a.createdAt.localeCompare(b.createdAt);
    });
  return pending[0] ?? null;
}

export function computeProjectOverallProgress(
  project: Pick<Project, 'id' | 'progressMode' | 'manualProgress'>,
  records: KnowledgeRecord[],
  legacyMilestones: ProjectMilestone[] = []
): {
  percent: number;
  source: 'auto' | 'manual';
  completed: number;
  total: number;
} {
  const taskProg = computeProjectTaskProgress(project.id, records, legacyMilestones);
  if (project.progressMode === 'manual') {
    return {
      percent: Math.max(0, Math.min(100, Math.round(project.manualProgress ?? 0))),
      source: 'manual',
      completed: taskProg.completed,
      total: taskProg.total,
    };
  }
  return {
    percent: taskProg.percent,
    source: 'auto',
    completed: taskProg.completed,
    total: taskProg.total,
  };
}

export interface MigrateObjectivesResult {
  projects: Project[];
  records: KnowledgeRecord[];
  financeSnapshots: MonthlyFinanceSnapshot[];
  migratedObjectiveIds: string[];
  createdOrUpdatedProjects: Project[];
  updatedRecords: KnowledgeRecord[];
  updatedFinanceSnapshots: MonthlyFinanceSnapshot[];
  changed: boolean;
}

/**
 * Idempotently migrates legacy Objectives into unified Projects:
 * - If exactly 1 project already links to an objective (`objectiveId === obj.id`), enriches it with horizon/targetDate/indicator/progress without duplicating cards.
 * - Otherwise creates a deterministic `proj_obj_${obj.id}` project preserving title, purpose, horizon, areas, status, and progress.
 * - Reassigns records (`objectiveId` -> `projectId`) and monthly finance snapshots (`linkedObjectiveId` -> target project ID).
 */
export function migrateObjectivesToProjects(params: {
  objectives: Objective[];
  projects: Project[];
  records: KnowledgeRecord[];
  financeSnapshots?: MonthlyFinanceSnapshot[];
}): MigrateObjectivesResult {
  const { objectives, projects, records, financeSnapshots = [] } = params;
  if (objectives.length === 0) {
    return {
      projects,
      records,
      financeSnapshots,
      migratedObjectiveIds: [],
      createdOrUpdatedProjects: [],
      updatedRecords: [],
      updatedFinanceSnapshots: [],
      changed: false,
    };
  }

  let nextProjects = projects.map((p) => ({ ...p, areaIds: [...p.areaIds], fronts: [...p.fronts] }));
  let nextRecords = records.map((r) => ({ ...r }));
  let nextSnapshots = financeSnapshots.map((s) => ({ ...s }));

  const migratedObjectiveIds: string[] = [];
  const touchedProjectIds = new Set<string>();
  const touchedRecordIds = new Set<string>();
  const touchedSnapshotIds = new Set<string>();
  const objectiveTargetProject = new Map<string, string>();

  let maxOrder = nextProjects.reduce(
    (max, p) => (typeof p.order === 'number' && Number.isFinite(p.order) ? Math.max(max, p.order) : max),
    0
  );

  for (const obj of objectives) {
    migratedObjectiveIds.push(obj.id);
    const deterministicId = obj.id.startsWith('obj-')
      ? `proj-${obj.id.slice(4)}`
      : `proj_obj_${obj.id}`;
    const existingDeterministic = nextProjects.find(
      (p) => p.id === `proj_obj_${obj.id}` || p.id === deterministicId
    );
    const linked = nextProjects.filter((p) => p.objectiveId === obj.id);

    let targetProjectId: string;

    if (linked.length === 1) {
      const target = linked[0];
      targetProjectId = target.id;
      target.horizon = target.horizon ?? obj.horizon;
      target.targetDate = target.targetDate ?? obj.targetDate ?? null;
      target.indicatorLabel = target.indicatorLabel || obj.indicatorLabel || '';
      target.progressMode = target.progressMode ?? obj.progressMode;
      target.manualProgress = target.manualProgress ?? obj.manualProgress;
      target.purpose = target.purpose || obj.purpose;
      target.objectiveId = null;
      if (target.isFavorite === undefined) {
        target.isFavorite = Boolean(target.isFeatured);
      }
      touchedProjectIds.add(target.id);
    } else if (existingDeterministic) {
      targetProjectId = existingDeterministic.id;
      existingDeterministic.horizon = existingDeterministic.horizon ?? obj.horizon;
      existingDeterministic.targetDate = existingDeterministic.targetDate ?? obj.targetDate ?? null;
      existingDeterministic.indicatorLabel =
        existingDeterministic.indicatorLabel || obj.indicatorLabel || '';
      existingDeterministic.progressMode = existingDeterministic.progressMode ?? obj.progressMode;
      existingDeterministic.manualProgress = existingDeterministic.manualProgress ?? obj.manualProgress;
      existingDeterministic.objectiveId = null;
      if (existingDeterministic.isFavorite === undefined) {
        existingDeterministic.isFavorite = Boolean(existingDeterministic.isFeatured);
      }
      touchedProjectIds.add(existingDeterministic.id);
      for (const lp of linked) {
        lp.horizon = lp.horizon ?? obj.horizon;
        lp.objectiveId = null;
        touchedProjectIds.add(lp.id);
      }
    } else {
      targetProjectId = `proj_obj_${obj.id}`;
      maxOrder += 1;
      const created: Project = {
        id: targetProjectId,
        name: obj.title,
        purpose: obj.purpose,
        areaIds: [...obj.areaIds],
        objectiveId: null,
        horizon: obj.horizon,
        targetDate: obj.targetDate ?? null,
        progressMode: obj.progressMode ?? 'auto',
        manualProgress: obj.manualProgress ?? 0,
        indicatorLabel: obj.indicatorLabel ?? '',
        order: maxOrder,
        mode: obj.horizon === 'continuo' ? 'continuo' : 'simples',
        status: obj.status,
        nextAction: '',
        fronts: [],
        isFeatured: false,
        isFavorite: false,
        requiresEpistemicTag: false,
        createdAt: obj.createdAt,
        updatedAt: obj.updatedAt,
      };
      nextProjects.push(created);
      touchedProjectIds.add(created.id);
      for (const lp of linked) {
        lp.horizon = lp.horizon ?? obj.horizon;
        lp.objectiveId = null;
        touchedProjectIds.add(lp.id);
      }
    }

    objectiveTargetProject.set(obj.id, targetProjectId);
  }

  for (const rec of nextRecords) {
    if (rec.objectiveId) {
      const mapped = objectiveTargetProject.get(rec.objectiveId) ?? null;
      rec.projectId = rec.projectId ?? mapped;
      rec.objectiveId = null;
      touchedRecordIds.add(rec.id);
    }
  }

  for (const snap of nextSnapshots) {
    if (snap.linkedObjectiveId && objectiveTargetProject.has(snap.linkedObjectiveId)) {
      snap.linkedObjectiveId = objectiveTargetProject.get(snap.linkedObjectiveId) ?? null;
      touchedSnapshotIds.add(snap.id);
    }
  }

  return {
    projects: nextProjects,
    records: nextRecords,
    financeSnapshots: nextSnapshots,
    migratedObjectiveIds,
    createdOrUpdatedProjects: nextProjects.filter((p) => touchedProjectIds.has(p.id)),
    updatedRecords: nextRecords.filter((r) => touchedRecordIds.has(r.id)),
    updatedFinanceSnapshots: nextSnapshots.filter((s) => touchedSnapshotIds.has(s.id)),
    changed:
      migratedObjectiveIds.length > 0 ||
      touchedProjectIds.size > 0 ||
      touchedRecordIds.size > 0 ||
      touchedSnapshotIds.size > 0,
  };
}

export function computeProjectMilestoneProgress(
  projectId: string,
  milestones: ProjectMilestone[]
): { completed: number; total: number; percent: number } {
  const items = milestones.filter((m) => m.projectId === projectId);
  const total = items.length;
  if (total === 0) return { completed: 0, total: 0, percent: 0 };
  const completed = items.filter((m) => m.completed).length;
  return {
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

export function computeObjectiveProgress(
  objective: Objective,
  projects: Project[],
  recordsOrMilestones: KnowledgeRecord[] | ProjectMilestone[],
  legacyMilestones: ProjectMilestone[] = []
): {
  percent: number;
  source: 'auto' | 'manual';
  completedTasks: number;
  totalTasks: number;
  completedMilestones: number;
  totalMilestones: number;
  linkedProjects: number;
} {
  const isMilestoneArray =
    recordsOrMilestones.length > 0 &&
    !('recordType' in recordsOrMilestones[0]) &&
    'completed' in recordsOrMilestones[0];

  const records: KnowledgeRecord[] = isMilestoneArray
    ? []
    : (recordsOrMilestones as KnowledgeRecord[]);
  const milestones: ProjectMilestone[] = isMilestoneArray
    ? (recordsOrMilestones as ProjectMilestone[])
    : legacyMilestones;

  const linked = projects.filter(
    (p) => p.objectiveId === objective.id && p.status !== 'arquivado'
  );
  const directTasks = records.filter(
    (r) =>
      r.objectiveId === objective.id &&
      isTaskRecordType(r.recordType) &&
      r.status !== 'arquivado' &&
      r.archivedAt === null
  );
  const directCompleted = directTasks.filter((r) => r.status === 'concluido').length;

  let projectTasksCompleted = 0;
  let projectTasksTotal = 0;
  const projectPercents: number[] = [];

  for (const proj of linked) {
    const prog = computeProjectTaskProgress(proj.id, records, milestones);
    if (prog.total > 0) {
      projectTasksCompleted += prog.completed;
      projectTasksTotal += prog.total;
      projectPercents.push(prog.percent);
    }
  }

  const completedTasks = directCompleted + projectTasksCompleted;
  const totalTasks = directTasks.length + projectTasksTotal;

  if (objective.progressMode === 'auto' && totalTasks > 0) {
    const percent =
      directTasks.length > 0 && projectPercents.length > 0
        ? Math.round(
            (directTasks.reduce((acc, r) => acc + (r.status === 'concluido' ? 100 : 0), 0) +
              projectPercents.reduce((acc, p) => acc + p, 0)) /
              (directTasks.length + projectPercents.length)
          )
        : Math.round((completedTasks / totalTasks) * 100);

    return {
      percent,
      source: 'auto',
      completedTasks,
      totalTasks,
      completedMilestones: completedTasks,
      totalMilestones: totalTasks,
      linkedProjects: linked.length,
    };
  }

  return {
    percent: Math.max(0, Math.min(100, Math.round(objective.manualProgress))),
    source: 'manual',
    completedTasks,
    totalTasks,
    completedMilestones: completedTasks,
    totalMilestones: totalTasks,
    linkedProjects: linked.length,
  };
}

export interface RoutinePartition {
  fixedToday: KnowledgeRecord[];
  flexibleToday: KnowledgeRecord[];
  /** Flexible items scheduled for prior days — NEVER flagged overdue automatically */
  carryoverFlexible: KnowledgeRecord[];
  unscheduledFlexible: KnowledgeRecord[];
  upcoming: KnowledgeRecord[];
  completedToday: KnowledgeRecord[];
}

export function partitionRoutineItems(
  records: KnowledgeRecord[],
  todayYmd: string
): RoutinePartition {
  const fixedToday: KnowledgeRecord[] = [];
  const flexibleToday: KnowledgeRecord[] = [];
  const carryoverFlexible: KnowledgeRecord[] = [];
  const unscheduledFlexible: KnowledgeRecord[] = [];
  const upcoming: KnowledgeRecord[] = [];
  const completedToday: KnowledgeRecord[] = [];

  for (const rec of records) {
    if (rec.status === 'arquivado' || rec.archivedAt !== null) continue;
    if (!isTaskRecordType(rec.recordType)) continue;

    if (rec.status === 'concluido') {
      if (isTaskActiveOnDate(rec, todayYmd) || rec.updatedAt.slice(0, 10) === todayYmd) {
        completedToday.push(rec);
      }
      continue;
    }

    const range = getTaskEffectiveRange(rec);
    const isFixed =
      !rec.isFlexible && (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime));

    if (range && todayYmd >= range.start && todayYmd <= range.end) {
      if (isFixed) {
        fixedToday.push(rec);
      } else {
        flexibleToday.push(rec);
      }
    } else if (range && range.end < todayYmd) {
      // PRD principle: flexible activities never become overdue; past commitments also handled calmly
      carryoverFlexible.push(rec);
    } else if (range && range.start > todayYmd) {
      upcoming.push(rec);
    } else {
      unscheduledFlexible.push(rec);
    }
  }

  fixedToday.sort((a, b) => {
    const favA = a.isFavorite ? 1 : 0;
    const favB = b.isFavorite ? 1 : 0;
    if (favA !== favB) return favB - favA;
    const oa = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
    const ob = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return (a.scheduledTime ?? '23:59').localeCompare(b.scheduledTime ?? '23:59');
  });
  flexibleToday.sort((a, b) => {
    const favA = a.isFavorite ? 1 : 0;
    const favB = b.isFavorite ? 1 : 0;
    if (favA !== favB) return favB - favA;
    const oa = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
    const ob = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return a.createdAt.localeCompare(b.createdAt);
  });
  carryoverFlexible.sort((a, b) => {
    const ra = getTaskEffectiveRange(a)?.end ?? '';
    const rb = getTaskEffectiveRange(b)?.end ?? '';
    return rb.localeCompare(ra);
  });
  upcoming.sort((a, b) => {
    const ra = getTaskEffectiveRange(a)?.start ?? '';
    const rb = getTaskEffectiveRange(b)?.start ?? '';
    return ra.localeCompare(rb);
  });

  return {
    fixedToday,
    flexibleToday,
    carryoverFlexible,
    unscheduledFlexible,
    upcoming,
    completedToday,
  };
}

export const HABIT_WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

export function normalizeHabitDaysOfWeek(days: unknown): number[] {
  if (!Array.isArray(days)) return [];
  const valid = new Set<number>();
  for (const item of days) {
    const n = typeof item === 'number' ? Math.trunc(item) : Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      valid.add(n);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

export function getYmdWeekday(ymd: string): number {
  const parsed = parseFlexibleDate(ymd);
  if (parsed) return parsed.getDay();
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0, 0).getDay();
}

export function isHabitScheduledOnYmd(
  habit: Pick<Habit, 'cadence' | 'daysOfWeek'>,
  ymd: string
): boolean {
  if (habit.cadence !== 'dias_especificos') return true;
  const days = normalizeHabitDaysOfWeek(habit.daysOfWeek);
  return days.includes(getYmdWeekday(ymd));
}

export function formatHabitCadenceLabel(
  habit: Pick<Habit, 'cadence' | 'targetPerWeek' | 'daysOfWeek'>
): string {
  if (habit.cadence === 'diario') return 'Diário';
  if (habit.cadence === 'dias_especificos') {
    const days = normalizeHabitDaysOfWeek(habit.daysOfWeek);
    if (days.length === 0) return 'Dias específicos';
    if (days.length === 7) return 'Todos os dias';
    return days.map((d) => HABIT_WEEKDAY_LABELS[d]).join(' · ');
  }
  return `${habit.targetPerWeek}x por semana`;
}

export interface HabitStats {
  doneToday: boolean;
  scheduledToday: boolean;
  last7Count: number;
  last7Target: number;
  last7Percent: number;
  last30Count: number;
  last30Target: number;
  last30Percent: number;
  recentDays: Array<{ ymd: string; completed: boolean; scheduled: boolean }>;
  toneLabel: string;
}

/**
 * Non-punitive habit metrics focusing on gentle frequency & consistency over 7 and 30 days.
 */
export function computeHabitStats(
  habit: Habit,
  logs: HabitLog[],
  todayYmd: string
): HabitStats {
  const logDates = new Set(
    logs.filter((l) => l.habitId === habit.id).map((l) => l.date)
  );
  const scheduledToday = isHabitScheduledOnYmd(habit, todayYmd);

  const recentDays: Array<{ ymd: string; completed: boolean; scheduled: boolean }> = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const ymd = shiftYmd(todayYmd, offset);
    recentDays.push({
      ymd,
      completed: logDates.has(ymd),
      scheduled: isHabitScheduledOnYmd(habit, ymd),
    });
  }

  const last7Count = recentDays.filter((d) => d.completed).length;
  const scheduled7Count = recentDays.filter((d) => d.scheduled).length;
  const last7Target =
    habit.cadence === 'diario'
      ? 7
      : habit.cadence === 'dias_especificos'
        ? Math.max(1, scheduled7Count)
        : Math.max(1, Math.min(7, habit.targetPerWeek));
  const last7Percent = Math.min(100, Math.round((last7Count / last7Target) * 100));

  let last30Count = 0;
  let scheduled30Count = 0;
  for (let offset = -29; offset <= 0; offset += 1) {
    const ymd = shiftYmd(todayYmd, offset);
    if (logDates.has(ymd)) last30Count += 1;
    if (isHabitScheduledOnYmd(habit, ymd)) scheduled30Count += 1;
  }
  const last30Target =
    habit.cadence === 'diario'
      ? 30
      : habit.cadence === 'dias_especificos'
        ? Math.max(1, scheduled30Count)
        : Math.max(1, Math.round((Math.max(1, Math.min(7, habit.targetPerWeek)) * 30) / 7));
  const last30Percent = Math.min(100, Math.round((last30Count / last30Target) * 100));

  let toneLabel = 'Sem registros recentes — retome no seu ritmo';
  if (habit.paused) {
    toneLabel = 'Pausado intencionalmente';
  } else if (last7Percent >= 85) {
    toneLabel = 'Ritmo consistente nesta semana';
  } else if (last7Count > 0) {
    toneLabel = 'Em movimento esta semana';
  } else if (habit.cadence === 'dias_especificos' && !scheduledToday) {
    toneLabel = 'Folga prevista hoje — segue sua programação semanal';
  } else if (last30Count > 0) {
    toneLabel = 'Presente no mês — pronto para retomar';
  }

  return {
    doneToday: logDates.has(todayYmd),
    scheduledToday,
    last7Count,
    last7Target,
    last7Percent,
    last30Count,
    last30Target,
    last30Percent,
    recentDays,
    toneLabel,
  };
}

export interface ModerateAlert {
  id: string;
  kind: 'inbox' | 'upcoming' | 'stalled';
  title: string;
  detail: string;
  actionLabel: string;
  targetModule: 'entrada' | 'rotina' | 'projetos' | 'objetivos';
  targetId?: string;
}

export function computeModerateAlerts(params: {
  prefs: AlertPreferences;
  records: KnowledgeRecord[];
  projects: Project[];
  milestones: ProjectMilestone[];
  todayYmd: string;
  dismissedIds: string[];
  now?: Date;
}): ModerateAlert[] {
  const { prefs, records, projects, milestones, todayYmd, dismissedIds } = params;
  const now = params.now ?? parseFlexibleDate(todayYmd) ?? new Date();
  if (!prefs.enabled || prefs.maxVisible <= 0) return [];

  const alerts: ModerateAlert[] = [];
  const dismissed = new Set(dismissedIds);

  // 1. Inbox triagem reminder (moderate threshold)
  if (prefs.showInboxAlert) {
    const pendingInbox = records.filter(
      (r) => r.recordType === 'entrada' && r.status !== 'arquivado' && r.archivedAt === null
    ).length;
    const id = `alert-inbox-${pendingInbox >= prefs.inboxThreshold ? 'over' : 'ok'}`;
    if (pendingInbox >= prefs.inboxThreshold && !dismissed.has(id)) {
      alerts.push({
        id,
        kind: 'inbox',
        title: `${pendingInbox} itens aguardando triagem na Entrada`,
        detail: `Acima do limite suave configurado (${prefs.inboxThreshold}). Reserve alguns minutos quando for conveniente.`,
        actionLabel: 'Revisar Entrada',
        targetModule: 'entrada',
      });
    }
  }

  // 2. Upcoming fixed commitments or milestones within upcomingDays
  if (prefs.showUpcomingAlert) {
    const horizonYmd = shiftYmd(todayYmd, Math.max(1, prefs.upcomingDays));
    const soonCommitments = records
      .filter((r) => {
        if (r.status !== 'ativo' || r.archivedAt !== null) return false;
        const isTimedCommitment =
          r.recordType === 'compromisso' ||
          (isTaskRecordType(r.recordType) && !r.isFlexible && Boolean(r.scheduledTime));
        if (!isTimedCommitment) return false;
        const range = getTaskEffectiveRange(r);
        if (!range) return false;
        return range.end >= todayYmd && range.start <= horizonYmd;
      })
      .sort((a, b) => {
        const ra = getTaskEffectiveRange(a)?.start ?? '';
        const rb = getTaskEffectiveRange(b)?.start ?? '';
        return ra.localeCompare(rb);
      });

    if (soonCommitments.length > 0) {
      const next = soonCommitments[0];
      const nextDate = getTaskEffectiveRange(next)?.start ?? next.scheduledDate ?? todayYmd;
      const id = `alert-commit-${next.id}`;
      if (!dismissed.has(id)) {
        const when =
          nextDate === todayYmd
            ? `hoje${next.scheduledTime ? ` às ${next.scheduledTime}` : ''}`
            : `${formatShortDate(nextDate, now)}${next.scheduledTime ? ` às ${next.scheduledTime}` : ''}`;
        alerts.push({
          id,
          kind: 'upcoming',
          title: `Tarefa agendada próxima: ${next.title}`,
          detail:
            soonCommitments.length > 1
              ? `Prevista para ${when}. Há mais ${soonCommitments.length - 1} nos próximos ${prefs.upcomingDays} dias.`
              : `Prevista para ${when}.`,
          actionLabel: 'Abrir tarefas',
          targetModule: 'rotina',
          targetId: next.id,
        });
      }
    }

    const soonMilestones = milestones
      .filter(
        (m) =>
          !m.completed &&
          m.targetDate != null &&
          m.targetDate >= todayYmd &&
          m.targetDate <= horizonYmd
      )
      .sort((a, b) => (a.targetDate ?? '').localeCompare(b.targetDate ?? ''));

    if (soonMilestones.length > 0) {
      const nextM = soonMilestones[0];
      const proj = projects.find((p) => p.id === nextM.projectId);
      const id = `alert-milestone-${nextM.id}`;
      if (!dismissed.has(id)) {
        alerts.push({
          id,
          kind: 'upcoming',
          title: `Marco previsto: ${nextM.title}`,
          detail: `${proj ? `${proj.name} · ` : ''}Meta em ${formatShortDate(nextM.targetDate!, now)}.`,
          actionLabel: 'Ver projeto',
          targetModule: 'projetos',
          targetId: nextM.projectId,
        });
      }
    }
  }

  // 3. Stalled active projects
  if (prefs.showStalledAlert) {
    const cutoffMs = now.getTime() - prefs.stalledProjectDays * 24 * 60 * 60 * 1000;
    const stalled = projects.filter((p) => {
      if (p.status !== 'em_desenvolvimento') return false;
      const latestRecordMs = records
        .filter((r) => r.projectId === p.id && r.archivedAt === null)
        .reduce((max, r) => Math.max(max, parseFlexibleDate(r.updatedAt)?.getTime() ?? 0), 0);
      const lastTouch = Math.max(parseFlexibleDate(p.updatedAt)?.getTime() ?? 0, latestRecordMs);
      return lastTouch > 0 && lastTouch <= cutoffMs;
    });
    if (stalled.length > 0) {
      const proj = stalled[0];
      const id = `alert-stalled-${proj.id}`;
      if (!dismissed.has(id)) {
        alerts.push({
          id,
          kind: 'stalled',
          title: `Projeto sem movimentação recente: ${proj.name}`,
          detail: `Última atualização há mais de ${prefs.stalledProjectDays} dias (${formatShortDate(proj.updatedAt, now)}).`,
          actionLabel: 'Abrir projeto',
          targetModule: 'projetos',
          targetId: proj.id,
        });
      }
    }
  }

  return alerts.slice(0, prefs.maxVisible);
}

export function extractUniqueTags(records: KnowledgeRecord[]): string[] {
  const seen = new Map<string, string>();
  for (const rec of records) {
    for (const tag of rec.tags) {
      const key = normalizeText(tag.label);
      if (key && !seen.has(key)) {
        seen.set(key, tag.label.trim());
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export interface TagSuggestion {
  label: string;
  count: number;
}

export function extractTagSuggestions(
  records: KnowledgeRecord[],
  query = '',
  excludeLabels: string[] = [],
  limit = 12
): TagSuggestion[] {
  const counts = new Map<string, { label: string; count: number }>();
  const excluded = new Set(excludeLabels.map((l) => normalizeText(l)).filter(Boolean));
  const qNorm = normalizeText(query.replace(/^#/, ''));

  for (const rec of records) {
    if (rec.status === 'arquivado' || rec.archivedAt !== null) continue;
    const seenInRec = new Set<string>();
    for (const tag of rec.tags) {
      const clean = tag.label.trim();
      const key = normalizeText(clean);
      if (!key || seenInRec.has(key) || excluded.has(key)) continue;
      seenInRec.add(key);
      const prev = counts.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        counts.set(key, { label: clean, count: 1 });
      }
    }
  }

  return Array.from(counts.values())
    .filter((item) => !qNorm || normalizeText(item.label).includes(qNorm))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'))
    .slice(0, Math.max(1, limit));
}

export function exportRecordsToMarkdown(
  records: KnowledgeRecord[],
  areas: LifeArea[],
  projects: Project[],
  exportedAt: string
): string {
  const areaById = new Map(areas.map((a) => [a.id, a.name]));
  const projectById = new Map(projects.map((p) => [p.id, p.name]));

  const lines: string[] = [
    '# Anotaí — Exportação da Biblioteca',
    '',
    `Exportado em: ${exportedAt}`,
    `Total de registros: ${records.length}`,
    '',
    '---',
    '',
  ];

  for (const rec of records) {
    const areaNames = rec.areaIds
      .map((id) => areaById.get(id))
      .filter(Boolean)
      .join(', ');
    const projectName = rec.projectId ? projectById.get(rec.projectId) : null;
    lines.push(`## ${rec.title}`);
    lines.push('');
    const metaParts = [
      `Tipo: ${RECORD_TYPE_LABELS[rec.recordType]}`,
      `Privacidade: ${PRIVACY_LABELS[rec.privacyLevel]}`,
      `Versão: v${rec.version}`,
      `Atualizado: ${formatShortDate(rec.updatedAt)}`,
    ];
    if (rec.epistemicType !== 'nao_definido') {
      metaParts.push(`Natureza: ${EPISTEMIC_LABELS[rec.epistemicType]}`);
    }
    if (areaNames) metaParts.push(`Áreas: ${areaNames}`);
    if (projectName) {
      metaParts.push(
        rec.frontName
          ? `Projeto: ${projectName} (${rec.frontName})`
          : `Projeto: ${projectName}`
      );
    }
    if (rec.tags.length > 0) {
      metaParts.push(`Etiquetas: ${rec.tags.map((t) => t.label).join(', ')}`);
    }
    lines.push(`_${metaParts.join(' · ')}_`);
    lines.push('');
    if (rec.isLocked) {
      lines.push('_Conteúdo protegido no cofre criptográfico (AES-256-GCM). Desbloqueie o cofre antes de exportar em texto legível._');
      lines.push('');
    } else {
      if (rec.content.trim()) {
        lines.push(rec.content.trim());
        lines.push('');
      }
      if (rec.sourceUrl.trim()) {
        lines.push(
          `Fonte: ${rec.sourceLabel ? `${rec.sourceLabel} — ` : ''}${rec.sourceUrl}`
        );
        lines.push('');
      }
    }
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Escapes a value per RFC 4180 and neutralizes spreadsheet formula injection
 * (cells starting with =, +, -, @, tab, or carriage return).
 */
export function escapeCsvCell(raw: string): string {
  let safe = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(safe)) {
    safe = `'${safe}`;
  }
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportRecordsToCsv(
  records: KnowledgeRecord[],
  areas: LifeArea[],
  projects: Project[],
  now: Date = new Date()
): string {
  const areaById = new Map(areas.map((a) => [a.id, a.name]));
  const projectById = new Map(projects.map((p) => [p.id, p.name]));

  const headers = [
    'ID',
    'Título',
    'Tipo',
    'Status',
    'Natureza epistêmica',
    'Privacidade',
    'Criptografado',
    'Áreas',
    'Projeto',
    'Frente',
    'Etiquetas',
    'Data rotina',
    'Hora',
    'Fonte',
    'URL da fonte',
    'Versão',
    'Atualizado em',
    'Conteúdo',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const rec of records) {
    const locked = Boolean(rec.isLocked);
    const areaNames = rec.areaIds
      .map((id) => areaById.get(id))
      .filter(Boolean)
      .join('; ');
    const projectName = rec.projectId ? projectById.get(rec.projectId) ?? '' : '';
    const tagNames = rec.tags.map((t) => t.label).join('; ');

    const cols = [
      rec.id,
      locked ? '[Protegido no cofre]' : rec.title,
      RECORD_TYPE_LABELS[rec.recordType],
      rec.status,
      EPISTEMIC_LABELS[rec.epistemicType],
      PRIVACY_LABELS[rec.privacyLevel],
      rec.isEncrypted ? 'Sim' : 'Não',
      areaNames,
      projectName,
      rec.frontName ?? '',
      tagNames,
      rec.scheduledDate ? formatShortDate(rec.scheduledDate, now) : '',
      rec.scheduledTime ?? '',
      locked ? '' : rec.sourceLabel,
      locked ? '' : rec.sourceUrl,
      `v${rec.version}`,
      formatShortDate(rec.updatedAt, now),
      locked ? '[Conteúdo protegido no cofre AES-256-GCM]' : rec.content,
    ];
    rows.push(cols.map(escapeCsvCell).join(','));
  }

  // UTF-8 BOM ensures Excel/Numbers opens Brazilian Portuguese accents properly
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

