import type {
  FinanceQualitativeStatus,
  Habit,
  HabitLog,
  KnowledgeRecord,
  LifeArea,
  MonthlyFinanceSnapshot,
  PeriodicReview,
  Project,
  ProjectMilestone,
  RadarItem,
  ReviewChecklistItem,
  ReviewMetricsSnapshot,
  ReviewPeriodType,
} from '../types/anotai';
import { FINANCE_STATUS_LABELS, REVIEW_RHYTHM_LABELS } from '../types/anotai';
import { isHabitScheduledOnYmd, isTaskRecordType } from './domain';

const SHORT_MONTHS_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

const LONG_MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function parseYmdUtc(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function toYmdUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysYmd(ymd: string, delta: number): string {
  const d = parseYmdUtc(ymd);
  d.setUTCDate(d.getUTCDate() + delta);
  return toYmdUtc(d);
}

function formatDayMonthPt(ymd: string): string {
  const [, m, d] = ymd.split('-').map(Number);
  const mon = SHORT_MONTHS_PT[(m || 1) - 1] ?? 'jan';
  return `${String(d || 1).padStart(2, '0')}/${mon}`;
}

export interface PeriodWindow {
  periodType: ReviewPeriodType;
  periodKey: string;
  periodLabel: string;
  startDate: string; // YYYY-MM-DD (inclusive)
  endDate: string; // YYYY-MM-DD (inclusive)
  daysCount: number;
}

/** Computes ISO-8601 Monday..Sunday week window for a given YYYY-MM-DD date. */
export function getIsoWeekWindow(referenceYmd: string): PeriodWindow {
  const d = parseYmdUtc(referenceYmd);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  // ISO week number using Thursday in the same week
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - (jan4Day - 1));
  const weekNum = Math.round((monday.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) + 1;

  const startDate = toYmdUtc(monday);
  const endDate = toYmdUtc(sunday);
  const periodKey = `${isoYear}-W${String(weekNum).padStart(2, '0')}`;
  const periodLabel = `Semana ${String(weekNum).padStart(2, '0')} · ${formatDayMonthPt(startDate)} a ${formatDayMonthPt(endDate)}`;

  return {
    periodType: 'semanal',
    periodKey,
    periodLabel,
    startDate,
    endDate,
    daysCount: 7,
  };
}

export function shiftWeekReference(referenceYmd: string, deltaWeeks: number): string {
  return addDaysYmd(referenceYmd, deltaWeeks * 7);
}

/** Computes full calendar month window for YYYY-MM. */
export function getMonthWindow(monthKey: string): PeriodWindow {
  const [rawY, rawM] = monthKey.split('-').map(Number);
  const year = rawY && rawY >= 1970 ? rawY : 2026;
  const month = rawM && rawM >= 1 && rawM <= 12 ? rawM : 1;
  const first = new Date(Date.UTC(year, month - 1, 1));
  const last = new Date(Date.UTC(year, month, 0));
  const normalizedKey = `${year}-${String(month).padStart(2, '0')}`;
  const monthName = LONG_MONTHS_PT[month - 1] ?? 'Janeiro';

  return {
    periodType: 'mensal',
    periodKey: normalizedKey,
    periodLabel: `${monthName} de ${year}`,
    startDate: toYmdUtc(first),
    endDate: toYmdUtc(last),
    daysCount: last.getUTCDate(),
  };
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [rawY, rawM] = monthKey.split('-').map(Number);
  const d = new Date(Date.UTC(rawY || 2026, (rawM || 1) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabelPt(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const name = LONG_MONTHS_PT[(m || 1) - 1] ?? 'Mês';
  return `${name} de ${y || 2026}`;
}

export function buildDefaultReviewChecklist(periodType: ReviewPeriodType): ReviewChecklistItem[] {
  if (periodType === 'semanal') {
    return [
      { id: 'chk-inbox', label: 'Zerar ou triar capturas acumuladas na Entrada', done: false, targetModule: 'entrada' },
      { id: 'chk-routine', label: 'Rever tarefas agendadas e flexíveis em aberto', done: false, targetModule: 'rotina' },
      { id: 'chk-projects', label: 'Confirmar a próxima ação dos projetos ativos', done: false, targetModule: 'projetos' },
      { id: 'chk-radar', label: 'Avaliar sugestões pendentes no Radar', done: false, targetModule: 'radar' },
      { id: 'chk-next', label: 'Escolher de 3 a 4 prioridades realistas para a próxima semana', done: false },
    ];
  }
  return [
    { id: 'chk-m-obj', label: 'Revisar avanço e horizonte dos objetivos ativos', done: false, targetModule: 'objetivos' },
    { id: 'chk-m-proj', label: 'Encerrar, pausar ou ajustar projetos de longa duração', done: false, targetModule: 'projetos' },
    { id: 'chk-m-hab', label: 'Observar a constância gentil dos hábitos e rotina no mês', done: false, targetModule: 'rotina' },
    { id: 'chk-m-fin', label: 'Atualizar o resumo mensal na integração financeira', done: false },
    { id: 'chk-m-backup', label: 'Fazer uma cópia de segurança JSON em Configurações', done: false, targetModule: 'configuracoes' },
  ];
}

function isoToYmd(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '';
  return iso.slice(0, 10);
}

function inRange(ymd: string, startDate: string, endDate: string): boolean {
  if (!ymd || ymd.length < 10) return false;
  return ymd >= startDate && ymd <= endDate;
}

export interface ComputeReviewMetricsInput {
  window: PeriodWindow;
  records: KnowledgeRecord[];
  projects: Project[];
  milestones: ProjectMilestone[];
  habits: Habit[];
  habitLogs: HabitLog[];
  radarItems: RadarItem[];
}

export function computeReviewMetrics(input: ComputeReviewMetricsInput): ReviewMetricsSnapshot {
  const { window, records, projects, milestones, habits, habitLogs, radarItems } = input;
  const { startDate, endDate, daysCount } = window;

  let completedRecords = 0;
  let createdRecords = 0;
  let inboxCreated = 0;
  let inboxPendingNow = 0;
  let decisionsLogged = 0;
  let opportunitiesOpen = 0;
  let epistemicFacts = 0;
  let epistemicHypotheses = 0;
  let epistemicProposals = 0;
  const touchedProjects = new Set<string>();

  for (const rec of records) {
    const isArchived = rec.status === 'arquivado' || rec.archivedAt !== null;
    const createdYmd = isoToYmd(rec.createdAt);
    const updatedYmd = isoToYmd(rec.updatedAt);

    if (rec.recordType === 'entrada' && !isArchived) {
      inboxPendingNow += 1;
    }
    if ((rec.recordType === 'oportunidade' || Boolean(rec.opportunityMeta)) && !isArchived && rec.status !== 'concluido') {
      opportunitiesOpen += 1;
    }
    if (inRange(createdYmd, startDate, endDate)) {
      createdRecords += 1;
      if (rec.recordType === 'entrada') inboxCreated += 1;
    }
    if (rec.status === 'concluido' && inRange(updatedYmd, startDate, endDate)) {
      completedRecords += 1;
    }
    if (
      rec.recordType === 'decisao' &&
      (inRange(createdYmd, startDate, endDate) || inRange(updatedYmd, startDate, endDate))
    ) {
      decisionsLogged += 1;
    }
    if (
      rec.projectId &&
      !isArchived &&
      (inRange(createdYmd, startDate, endDate) || inRange(updatedYmd, startDate, endDate))
    ) {
      touchedProjects.add(rec.projectId);
    }
    if (!isArchived && (inRange(createdYmd, startDate, endDate) || inRange(updatedYmd, startDate, endDate))) {
      if (rec.epistemicType === 'fato') epistemicFacts += 1;
      if (rec.epistemicType === 'hipotese') epistemicHypotheses += 1;
      if (rec.epistemicType === 'proposta') epistemicProposals += 1;
    }
  }

  let milestonesCompleted = 0;
  const countedMigratedIds = new Set<string>();
  for (const rec of records) {
    const isArchived = rec.status === 'arquivado' || rec.archivedAt !== null;
    if (
      !isArchived &&
      rec.projectId &&
      isTaskRecordType(rec.recordType) &&
      rec.status === 'concluido' &&
      inRange(isoToYmd(rec.updatedAt), startDate, endDate)
    ) {
      milestonesCompleted += 1;
      countedMigratedIds.add(rec.id);
      touchedProjects.add(rec.projectId);
    }
  }
  for (const ms of milestones) {
    if (
      !countedMigratedIds.has(`task_ms_${ms.id}`) &&
      ms.completed &&
      inRange(isoToYmd(ms.completedAt || ms.updatedAt), startDate, endDate)
    ) {
      milestonesCompleted += 1;
      touchedProjects.add(ms.projectId);
    }
  }

  const activeProjects = projects.filter((p) => p.status === 'em_desenvolvimento');
  const activeProjectIds = new Set(activeProjects.map((p) => p.id));
  const activeProjectsTouched = Array.from(touchedProjects).filter((id) =>
    activeProjectIds.has(id)
  ).length;

  const activeHabits = habits.filter((h) => !h.archived && !h.paused);
  const activeHabitIds = new Set(activeHabits.map((h) => h.id));
  const habitLogsCount = habitLogs.filter(
    (log) => activeHabitIds.has(log.habitId) && inRange(log.date, startDate, endDate)
  ).length;
  const weeksFactor = daysCount / 7;
  const habitTargetCount = activeHabits.reduce(
    (sum, h) => sum + computeHabitTargetInWindow(h, startDate, endDate, weeksFactor),
    0
  );

  const radarPendingNow = radarItems.filter((r) => r.status === 'pendente').length;
  const radarResolvedCount = radarItems.filter(
    (r) =>
      (r.status === 'aceita' || r.status === 'convertida' || r.status === 'arquivada') &&
      inRange(isoToYmd(r.updatedAt), startDate, endDate)
  ).length;

  return {
    completedRecords,
    createdRecords,
    inboxCreated,
    inboxPendingNow,
    milestonesCompleted,
    activeProjectsTouched,
    activeProjectsTotal: activeProjects.length,
    decisionsLogged,
    opportunitiesOpen,
    habitLogsCount,
    habitTargetCount,
    radarResolvedCount,
    radarPendingNow,
    epistemicFacts,
    epistemicHypotheses,
    epistemicProposals,
  };
}

export interface AreaActivityBreakdown {
  areaId: string;
  areaName: string;
  periodCount: number;
  totalActiveCount: number;
  sharePct: number;
}

export function computeAreaActivityBreakdown(
  areas: LifeArea[],
  records: KnowledgeRecord[],
  window: PeriodWindow
): AreaActivityBreakdown[] {
  const activeAreas = areas.filter((a) => !a.archived).sort((a, b) => a.order - b.order);
  const rows = activeAreas.map((area) => {
    let periodCount = 0;
    let totalActiveCount = 0;
    for (const rec of records) {
      if (rec.status === 'arquivado' || rec.archivedAt !== null) continue;
      if (!rec.areaIds.includes(area.id)) continue;
      totalActiveCount += 1;
      const c = isoToYmd(rec.createdAt);
      const u = isoToYmd(rec.updatedAt);
      if (inRange(c, window.startDate, window.endDate) || inRange(u, window.startDate, window.endDate)) {
        periodCount += 1;
      }
    }
    return { areaId: area.id, areaName: area.name, periodCount, totalActiveCount, sharePct: 0 };
  });

  const sumPeriod = rows.reduce((acc, r) => acc + r.periodCount, 0);
  const sumTotal = rows.reduce((acc, r) => acc + r.totalActiveCount, 0);
  const denom = sumPeriod > 0 ? sumPeriod : sumTotal || 1;

  return rows
    .map((r) => ({
      ...r,
      sharePct: Math.round(((sumPeriod > 0 ? r.periodCount : r.totalActiveCount) / denom) * 100),
    }))
    .sort((a, b) => b.periodCount - a.periodCount || b.totalActiveCount - a.totalActiveCount);
}

function computeHabitTargetInWindow(
  habit: Habit,
  startDate: string,
  endDate: string,
  weeksFactor: number
): number {
  if (habit.cadence === 'dias_especificos') {
    let count = 0;
    let cursor = startDate;
    let guard = 0;
    while (cursor <= endDate && guard < 400) {
      if (isHabitScheduledOnYmd(habit, cursor)) {
        count += 1;
      }
      cursor = addDaysYmd(cursor, 1);
      guard += 1;
    }
    return count;
  }
  return Math.max(1, Math.round(habit.targetPerWeek * weeksFactor));
}

export function computeHabitPeriodConsistency(
  habits: Habit[],
  habitLogs: HabitLog[],
  window: PeriodWindow
): Array<{ habit: Habit; done: number; target: number; pct: number }> {
  const active = habits.filter((h) => !h.archived);
  const weeksFactor = window.daysCount / 7;
  return active.map((habit) => {
    const done = habitLogs.filter(
      (log) => log.habitId === habit.id && inRange(log.date, window.startDate, window.endDate)
    ).length;
    const target = computeHabitTargetInWindow(habit, window.startDate, window.endDate, weeksFactor);
    const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : done > 0 ? 100 : 0;
    return { habit, done, target: Math.max(1, target), pct };
  });
}

export function formatDeltaLabel(current: number, previous: number | undefined): string {
  if (previous === undefined) return '';
  const diff = current - previous;
  if (diff === 0) return 'igual ao anterior';
  return diff > 0 ? `+${diff} vs anterior` : `${diff} vs anterior`;
}

export function exportReviewToMarkdown(
  review: PeriodicReview,
  financeSnapshot?: MonthlyFinanceSnapshot | null,
  includeMonetaryValues = false
): string {
  const lines: string[] = [];
  const kind = review.periodType === 'semanal' ? 'Revisão semanal' : 'Revisão mensal';
  lines.push(`# ${kind} — ${review.periodLabel}`);
  lines.push('');
  lines.push(`- **Período:** ${review.startDate} a ${review.endDate}`);
  lines.push(`- **Situação:** ${review.status === 'concluida' ? 'Concluída' : 'Rascunho'}`);
  if (review.rhythmNote) {
    lines.push(`- **Ritmo percebido:** ${REVIEW_RHYTHM_LABELS[review.rhythmNote]}`);
  }
  lines.push('');
  lines.push('## Resumo consolidado');
  lines.push(`- Registros concluídos no período: ${review.metrics.completedRecords}`);
  lines.push(`- Novos registros criados: ${review.metrics.createdRecords}`);
  lines.push(`- Itens pendentes na Entrada: ${review.metrics.inboxPendingNow}`);
  lines.push(
    `- Projetos ativos com movimento: ${review.metrics.activeProjectsTouched}/${review.metrics.activeProjectsTotal}`
  );
  lines.push(`- Tarefas de projeto concluídas: ${review.metrics.milestonesCompleted}`);
  lines.push(
    `- Hábitos registrados: ${review.metrics.habitLogsCount}/${review.metrics.habitTargetCount}`
  );
  lines.push(`- Decisões registradas: ${review.metrics.decisionsLogged}`);
  lines.push(`- Sugestões do Radar tratadas: ${review.metrics.radarResolvedCount}`);

  if (financeSnapshot) {
    lines.push('');
    lines.push('## Resumo financeiro mensal (indicador leve)');
    lines.push(`- **Situação:** ${FINANCE_STATUS_LABELS[financeSnapshot.status]}`);
    if (financeSnapshot.sourceApp) {
      lines.push(`- **Origem:** ${financeSnapshot.sourceApp}`);
    }
    if (financeSnapshot.savingsRatePct !== null) {
      lines.push(`- **Taxa de poupança:** ${financeSnapshot.savingsRatePct}%`);
    }
    if (financeSnapshot.reserveProgressPct !== null) {
      lines.push(`- **Reserva / meta:** ${financeSnapshot.reserveProgressPct}%`);
    }
    if (includeMonetaryValues) {
      if (financeSnapshot.incomeTotal !== null) {
        lines.push(`- **Entradas resumidas:** R$ ${financeSnapshot.incomeTotal.toFixed(2)}`);
      }
      if (financeSnapshot.expenseTotal !== null) {
        lines.push(`- **Saídas resumidas:** R$ ${financeSnapshot.expenseTotal.toFixed(2)}`);
      }
    }
    if (financeSnapshot.note.trim()) {
      lines.push(`- **Síntese:** ${financeSnapshot.note.trim()}`);
    }
  }

  const section = (title: string, body: string) => {
    lines.push('');
    lines.push(`## ${title}`);
    lines.push(body.trim() || '_Sem anotações._');
  };

  section('Principais avanços', review.highlights);
  section('Pendências e pontos de atenção', review.blockers);
  section('Aprendizados', review.learnings);
  section('Decisões', review.decisions);

  lines.push('');
  lines.push(
    review.periodType === 'semanal'
      ? '## Prioridades da próxima semana'
      : '## Foco do próximo mês'
  );
  const cleanPrios = review.nextPriorities.map((p) => p.trim()).filter(Boolean);
  if (cleanPrios.length === 0) {
    lines.push('_Nenhuma prioridade definida._');
  } else {
    for (const prio of cleanPrios) {
      lines.push(`- [ ] ${prio}`);
    }
  }

  if (review.checklist.length > 0) {
    lines.push('');
    lines.push('## Checklist da revisão');
    for (const item of review.checklist) {
      lines.push(`- [${item.done ? 'x' : ' '}] ${item.label}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export interface ParsedFinanceImportRow {
  monthKey: string;
  status: FinanceQualitativeStatus;
  sourceApp: string;
  savingsRatePct: number | null;
  reserveProgressPct: number | null;
  incomeTotal: number | null;
  expenseTotal: number | null;
  note: string;
  importedVia: 'json' | 'csv';
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[R$%\s]/g, '');
  if (!cleaned) return null;
  // Support Brazilian decimal format "1.234,56" or "22,5"
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function clampPct(val: number | null): number | null {
  if (val === null) return null;
  return Math.max(0, Math.min(100, Math.round(val * 10) / 10));
}

function normalizeFinanceStatus(raw: unknown): FinanceQualitativeStatus {
  const txt = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (txt === 'folga' || txt === 'positivo' || txt === 'superavit') return 'folga';
  if (txt === 'atencao' || txt === 'atenção' || txt === 'alerta' || txt === 'deficit') {
    return 'atencao';
  }
  return 'equilibrado';
}

function isValidMonthKey(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(val.trim());
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parses a summarized monthly finance file (JSON or CSV) exported by the user's external app.
 * Never expects or stores individual daily transactions — only monthly indicator rows.
 */
export function parseFinanceSummaryImport(
  rawText: string,
  fallbackAppName = ''
): { rows: ParsedFinanceImportRow[]; error?: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { rows: [], error: 'O arquivo selecionado está vazio.' };
  }

  // Try JSON first when starts with { or [
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { months?: unknown; snapshots?: unknown }).months)
          ? (parsed as { months: unknown[] }).months
          : parsed &&
              typeof parsed === 'object' &&
              Array.isArray((parsed as { snapshots?: unknown }).snapshots)
            ? (parsed as { snapshots: unknown[] }).snapshots
            : [parsed];

      const rows: ParsedFinanceImportRow[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const mkRaw = obj.monthKey ?? obj.mes ?? obj.month;
        if (!isValidMonthKey(mkRaw)) continue;
        rows.push({
          monthKey: mkRaw.trim(),
          status: normalizeFinanceStatus(obj.status ?? obj.situacao),
          sourceApp:
            typeof (obj.sourceApp ?? obj.origem) === 'string'
              ? String(obj.sourceApp ?? obj.origem).trim().slice(0, 80)
              : fallbackAppName,
          savingsRatePct: clampPct(
            parseOptionalNumber(obj.savingsRatePct ?? obj.taxa_poupanca ?? obj.poupanca_pct)
          ),
          reserveProgressPct: clampPct(
            parseOptionalNumber(obj.reserveProgressPct ?? obj.meta_reserva_pct ?? obj.reserva_pct)
          ),
          incomeTotal: parseOptionalNumber(obj.incomeTotal ?? obj.receitas ?? obj.entradas),
          expenseTotal: parseOptionalNumber(obj.expenseTotal ?? obj.despesas ?? obj.saidas),
          note:
            typeof (obj.note ?? obj.observacao ?? obj.sintese) === 'string'
              ? String(obj.note ?? obj.observacao ?? obj.sintese).trim().slice(0, 500)
              : '',
          importedVia: 'json',
        });
      }
      if (rows.length === 0) {
        return {
          rows: [],
          error:
            'Nenhum mês válido encontrado no JSON. Informe "monthKey" ou "mes" no formato AAAA-MM (ex.: 2026-11).',
        };
      }
      return { rows };
    } catch {
      return { rows: [], error: 'JSON inválido. Verifique a estrutura do arquivo de resumo mensal.' };
    }
  }

  // Otherwise parse CSV (supports comma or semicolon separator)
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return {
      rows: [],
      error: 'CSV precisa conter cabeçalho e ao menos uma linha mensal (formato AAAA-MM).',
    };
  }
  const sep = lines[0].includes(';') ? ';' : ',';
  const headers = splitCsvLine(lines[0], sep).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const col = (...names: string[]) => headers.findIndex((h) => names.includes(h));

  const idxMonth = col('mes', 'month', 'monthkey', 'month_key');
  if (idxMonth === -1) {
    return {
      rows: [],
      error: 'Coluna obrigatória "mes" (AAAA-MM) não encontrada no cabeçalho do CSV.',
    };
  }
  const idxStatus = col('status', 'situacao', 'situação');
  const idxSource = col('origem', 'sourceapp', 'source_app', 'app');
  const idxSavings = col('taxa_poupanca', 'poupanca_pct', 'savingsratepct', 'savings_rate_pct');
  const idxReserve = col('reserva_pct', 'meta_reserva_pct', 'reserveprogresspct', 'reserve_progress_pct');
  const idxIncome = col('receitas', 'entradas', 'incometotal', 'income_total');
  const idxExpense = col('despesas', 'saidas', 'expensetotal', 'expense_total');
  const idxNote = col('sintese', 'observacao', 'observação', 'nota', 'note');

  const rows: ParsedFinanceImportRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i], sep);
    const mk = cells[idxMonth]?.trim();
    if (!isValidMonthKey(mk)) continue;
    rows.push({
      monthKey: mk,
      status: normalizeFinanceStatus(idxStatus >= 0 ? cells[idxStatus] : 'equilibrado'),
      sourceApp:
        idxSource >= 0 && cells[idxSource]
          ? cells[idxSource].slice(0, 80)
          : fallbackAppName,
      savingsRatePct: clampPct(idxSavings >= 0 ? parseOptionalNumber(cells[idxSavings]) : null),
      reserveProgressPct: clampPct(idxReserve >= 0 ? parseOptionalNumber(cells[idxReserve]) : null),
      incomeTotal: idxIncome >= 0 ? parseOptionalNumber(cells[idxIncome]) : null,
      expenseTotal: idxExpense >= 0 ? parseOptionalNumber(cells[idxExpense]) : null,
      note: idxNote >= 0 && cells[idxNote] ? cells[idxNote].slice(0, 500) : '',
      importedVia: 'csv',
    });
  }

  if (rows.length === 0) {
    return {
      rows: [],
      error: 'Nenhuma linha com mês válido (AAAA-MM) encontrada no CSV.',
    };
  }
  return { rows };
}

export const SAMPLE_FINANCE_JSON_TEMPLATE = JSON.stringify(
  {
    schema: 'anotai-finance-summary/v1',
    snapshots: [
      {
        monthKey: '2026-12',
        status: 'equilibrado',
        sourceApp: 'Meu app financeiro',
        savingsRatePct: 18,
        reserveProgressPct: 68,
        note: 'Mês dentro do previsto, sem despesas extraordinárias.',
      },
    ],
  },
  null,
  2
);

export const SAMPLE_FINANCE_CSV_TEMPLATE = [
  'mes;status;taxa_poupanca;reserva_pct;origem;sintese',
  '2026-12;equilibrado;18,5;68;Meu app financeiro;Mês dentro do previsto sem despesas extraordinárias',
].join('\n');
