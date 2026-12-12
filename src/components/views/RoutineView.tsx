import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import type { Habit, HabitCadence, KnowledgeRecord } from '../../types/anotai';
import { HABIT_PERIOD_LABELS } from '../../types/anotai';
import {
  computeHabitStats,
  partitionRoutineItems,
  validateHabitInput,
} from '../../utils/domain';
import {
  formatShortDate,
  formatTodayLong,
  getWeekdayShort,
  shiftYmd,
  toYmd,
} from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { RoutineCalendar } from '../RoutineCalendar';

type RoutineTab = 'hoje' | 'calendario' | 'acoes' | 'habitos';

export function RoutineView() {
  const {
    records,
    areas,
    projects,
    habits,
    habitLogs,
    externalRefs,
    openIntegrations,
    createRecord,
    updateRecord,
    setOpenRecordId,
    createHabit,
    updateHabit,
    deleteHabit,
    toggleHabitLog,
    notify,
  } = useAnotai();

  const calendarLinkedRecordIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ref of externalRefs) {
      if (ref.provider === 'google_calendar' && ref.recordId) {
        ids.add(ref.recordId);
      }
    }
    return ids;
  }, [externalRefs]);

  const todayYmd = useMemo(() => toYmd(), []);
  const tomorrowYmd = useMemo(() => shiftYmd(todayYmd, 1), [todayYmd]);

  const [tab, setTab] = useState<RoutineTab>('hoje');

  // Inline quick add for Hoje
  const [quickTitle, setQuickTitle] = useState('');
  const [quickKind, setQuickKind] = useState<'flexivel' | 'compromisso'>('flexivel');
  const [quickDate, setQuickDate] = useState(todayYmd);
  const [quickTime, setQuickTime] = useState('');
  const [quickError, setQuickError] = useState('');

  // Actions filters
  const [actionStatus, setActionStatus] = useState<'abertas' | 'aguardando' | 'concluidas'>('abertas');
  const [actionArea, setActionArea] = useState<string>('todas');
  const [actionProject, setActionProject] = useState<string>('todos');

  // Habit modal state
  const [showPausedHabits, setShowPausedHabits] = useState(false);
  const [habitModalOpen, setHabitModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [hName, setHName] = useState('');
  const [hDesc, setHDesc] = useState('');
  const [hAreaId, setHAreaId] = useState('');
  const [hCadence, setHCadence] = useState<HabitCadence>('semanal');
  const [hTarget, setHTarget] = useState(4);
  const [hPeriod, setHPeriod] = useState<Habit['preferredPeriod']>('manha');
  const [hError, setHError] = useState('');
  const [confirmDeleteHabitId, setConfirmDeleteHabitId] = useState<string | null>(null);

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const partition = useMemo(
    () => partitionRoutineItems(records, todayYmd),
    [records, todayYmd]
  );

  const allActions = useMemo(() => {
    return records
      .filter((r) => {
        if (r.status === 'arquivado' || r.archivedAt !== null) return false;
        if (r.recordType !== 'acao' && r.recordType !== 'compromisso') return false;
        if (actionStatus === 'abertas' && r.status !== 'ativo') return false;
        if (actionStatus === 'aguardando' && r.status !== 'aguardando') return false;
        if (actionStatus === 'concluidas' && r.status !== 'concluido') return false;
        if (actionArea !== 'todas' && !r.areaIds.includes(actionArea)) return false;
        if (actionProject !== 'todos' && r.projectId !== actionProject) return false;
        return true;
      })
      .sort((a, b) => {
        const da = a.scheduledDate ?? '9999-12-31';
        const db = b.scheduledDate ?? '9999-12-31';
        if (da !== db) return da.localeCompare(db);
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [records, actionStatus, actionArea, actionProject]);

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.archived && (showPausedHabits || !h.paused)),
    [habits, showPausedHabits]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim()) {
      setQuickError('Escreva a atividade ou compromisso antes de adicionar.');
      return;
    }
    setQuickError('');
    const isFixed = quickKind === 'compromisso';
    await createRecord({
      recordType: isFixed ? 'compromisso' : 'acao',
      title: quickTitle.trim(),
      content: '',
      isFlexible: !isFixed,
      scheduledDate: quickDate || null,
      scheduledTime: isFixed && quickTime ? quickTime : null,
    });
    setQuickTitle('');
    setQuickTime('');
    notify(
      isFixed ? 'Compromisso fixo registrado.' : 'Atividade flexível adicionada.',
      'ok'
    );
  };

  const handleToggleDone = async (rec: KnowledgeRecord) => {
    const nextStatus = rec.status === 'concluido' ? 'ativo' : 'concluido';
    await updateRecord(
      rec.id,
      { status: nextStatus },
      nextStatus === 'concluido' ? 'Marcado como concluído' : 'Reaberto na rotina'
    );
    notify(nextStatus === 'concluido' ? 'Concluído.' : 'Item reaberto.', 'ok');
  };

  const handleMoveToDate = async (rec: KnowledgeRecord, targetDate: string | null, label: string) => {
    await updateRecord(
      rec.id,
      { scheduledDate: targetDate },
      `Reorganizado: ${label}`
    );
    notify(`Movido para ${label}.`, 'neutral');
  };

  const openCreateHabit = () => {
    setEditingHabit(null);
    setHName('');
    setHDesc('');
    setHAreaId('');
    setHCadence('semanal');
    setHTarget(4);
    setHPeriod('manha');
    setHError('');
    setHabitModalOpen(true);
  };

  const openEditHabit = (habit: Habit) => {
    setEditingHabit(habit);
    setHName(habit.name);
    setHDesc(habit.description);
    setHAreaId(habit.areaId ?? '');
    setHCadence(habit.cadence);
    setHTarget(habit.targetPerWeek);
    setHPeriod(habit.preferredPeriod);
    setHError('');
    setHabitModalOpen(true);
  };

  const handleSaveHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateHabitInput(hName);
    if (!check.valid) {
      setHError(check.errors.name ?? 'Nome inválido.');
      return;
    }
    const payload = {
      name: hName,
      description: hDesc,
      areaId: hAreaId || null,
      cadence: hCadence,
      targetPerWeek: hCadence === 'diario' ? 7 : hTarget,
      preferredPeriod: hPeriod,
    };
    if (editingHabit) {
      await updateHabit(editingHabit.id, payload);
      notify('Hábito atualizado.', 'ok');
    } else {
      await createHabit(payload);
    }
    setHabitModalOpen(false);
  };

  const renderMetaLine = (rec: KnowledgeRecord) => {
    const parts: string[] = [];
    parts.push(
      rec.recordType === 'compromisso' && !rec.isFlexible
        ? 'Compromisso fixo'
        : 'Atividade flexível'
    );
    if (rec.scheduledDate) {
      const dateStr = formatShortDate(rec.scheduledDate);
      parts.push(rec.scheduledTime ? `${dateStr} · ${rec.scheduledTime}` : dateStr);
    }
    if (rec.projectId && projectById.get(rec.projectId)) {
      parts.push(projectById.get(rec.projectId)!);
    } else if (rec.areaIds[0] && areaById.get(rec.areaIds[0])) {
      parts.push(areaById.get(rec.areaIds[0])!);
    }
    return parts.join(' · ');
  };

  const doneHabitsToday = useMemo(
    () =>
      habits.filter(
        (h) =>
          !h.archived &&
          !h.paused &&
          habitLogs.some((l) => l.habitId === h.id && l.date === todayYmd)
      ).length,
    [habits, habitLogs, todayYmd]
  );

  const nonPausedHabitCount = habits.filter((h) => !h.archived && !h.paused).length;
  const openActionCount = records.filter(
    (r) =>
      (r.recordType === 'acao' || r.recordType === 'compromisso') &&
      r.status === 'ativo' &&
      r.archivedAt === null
  ).length;

  const confirmDeleteHabit = confirmDeleteHabitId
    ? habits.find((h) => h.id === confirmDeleteHabitId) ?? null
    : null;

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="font-mono-tabular text-xs text-[var(--muted)]">{formatTodayLong()}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">
            Rotina e hábitos
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Planejamento sereno: compromissos fixos convivem com atividades flexíveis que nunca
            ficam marcadas como atrasadas automaticamente.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => openIntegrations('calendar')}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <Calendar className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
            Google Calendar
          </button>
          {tab === 'habitos' && (
            <button
              type="button"
              onClick={openCreateHabit}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              Novo hábito
            </button>
          )}
        </div>
      </header>

      {/* Tabs */}
      <div className="overflow-x-auto border-b border-[var(--border)] pb-4">
        <div
          role="tablist"
          aria-label="Visões de rotina e hábitos"
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hoje'}
            onClick={() => setTab('hoje')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'hoje'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Hoje ({partition.fixedToday.length + partition.flexibleToday.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'calendario'}
            onClick={() => setTab('calendario')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'calendario'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Calendário
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'acoes'}
            onClick={() => setTab('acoes')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'acoes'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Todas as ações ({openActionCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'habitos'}
            onClick={() => setTab('habitos')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'habitos'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Hábitos ({doneHabitsToday}/{nonPausedHabitCount})
          </button>
        </div>
      </div>

      {/* TAB 1: HOJE */}
      {tab === 'hoje' && (
        <div className="space-y-8">
          {/* Inline planner composer */}
          <form
            onSubmit={(e) => void handleQuickAdd(e)}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
              <label htmlFor="routine-quick-title" className="text-xs font-medium text-[var(--muted)]">
                Adicionar à rotina
              </label>
              <div className="inline-flex items-center gap-1 rounded-md bg-[var(--surface-subtle)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setQuickKind('flexivel')}
                  className={`rounded px-2.5 py-1 font-medium transition-colors ${
                    quickKind === 'flexivel'
                      ? 'bg-[var(--surface)] text-[var(--foreground)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Atividade flexível
                </button>
                <button
                  type="button"
                  onClick={() => setQuickKind('compromisso')}
                  className={`rounded px-2.5 py-1 font-medium transition-colors ${
                    quickKind === 'compromisso'
                      ? 'bg-[var(--surface)] text-[var(--foreground)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Compromisso fixo
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <input
                id="routine-quick-title"
                type="text"
                value={quickTitle}
                onChange={(e) => {
                  setQuickTitle(e.target.value);
                  if (quickError) setQuickError('');
                }}
                placeholder={
                  quickKind === 'compromisso'
                    ? 'Ex.: Consulta médica ou audiência pública...'
                    : 'Ex.: Revisar rascunho da coluna...'
                }
                className="min-h-[42px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm text-[var(--foreground)]"
              />
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={quickDate}
                  onChange={(e) => setQuickDate(e.target.value)}
                  aria-label="Data planejada"
                  className="min-h-[42px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs text-[var(--foreground)]"
                />
                {quickKind === 'compromisso' && (
                  <input
                    type="time"
                    value={quickTime}
                    onChange={(e) => setQuickTime(e.target.value)}
                    aria-label="Horário do compromisso"
                    className="min-h-[42px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs text-[var(--foreground)]"
                  />
                )}
                <button
                  type="submit"
                  className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Adicionar
                </button>
              </div>
            </div>
            {quickError && (
              <p className="mt-2 text-xs text-[var(--status-alert)]" role="alert">
                {quickError}
              </p>
            )}
          </form>

          {/* 2-column Hoje layout: Compromissos fixos + Atividades flexíveis */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <section className="lg:col-span-5">
              <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                <h2 className="flex items-center gap-2 font-display text-xl font-semibold">
                  <Clock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                  Compromissos fixos
                </h2>
                <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                  {partition.fixedToday.length}
                </span>
              </div>
              {partition.fixedToday.length === 0 ? (
                <p className="py-6 text-sm text-[var(--muted)]">
                  Nenhum compromisso com horário fixo para hoje.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {partition.fixedToday.map((rec) => (
                    <li key={rec.id} className="flex items-start gap-3 py-3.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleDone(rec)}
                        aria-label={`Concluir "${rec.title}"`}
                        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border-strong)] hover:border-[var(--accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(rec.id)}
                            className="text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                          >
                            {rec.title}
                          </button>
                          {rec.scheduledTime && (
                            <span className="font-mono-tabular shrink-0 text-xs font-medium text-[var(--accent)]">
                              {rec.scheduledTime}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          {renderMetaLine(rec)}
                          {calendarLinkedRecordIds.has(rec.id) && (
                            <span className="text-[var(--accent)]"> · Calendar</span>
                          )}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {/* Upcoming preview */}
              {partition.upcoming.length > 0 && (
                <div className="mt-8">
                  <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-2.5">
                    <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                      <Calendar className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} aria-hidden="true" />
                      Próximos dias
                    </h3>
                    <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                      {partition.upcoming.length}
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--border)]">
                    {partition.upcoming.slice(0, 5).map((rec) => (
                      <li key={rec.id} className="py-3">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className="group flex w-full items-baseline justify-between gap-3 text-left"
                        >
                          <span className="truncate text-sm text-[var(--foreground)] group-hover:text-[var(--accent)]">
                            {rec.title}
                          </span>
                          <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                            {rec.scheduledDate ? formatShortDate(rec.scheduledDate) : ''}
                            {rec.scheduledTime ? ` · ${rec.scheduledTime}` : ''}
                            {calendarLinkedRecordIds.has(rec.id) ? ' · Calendar' : ''}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="space-y-8 lg:col-span-7">
              <div>
                <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                  <h2 className="font-display text-xl font-semibold">Atividades flexíveis de hoje</h2>
                  <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                    {partition.flexibleToday.length}
                  </span>
                </div>
                {partition.flexibleToday.length === 0 ? (
                  <p className="py-6 text-sm text-[var(--muted)]">
                    Dia leve. Puxe uma atividade abaixo ou adicione algo no campo acima quando
                    fizer sentido.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {partition.flexibleToday.map((rec) => (
                      <li
                        key={rec.id}
                        className="flex flex-col justify-between gap-2 py-3.5 sm:flex-row sm:items-start"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <button
                            type="button"
                            onClick={() => void handleToggleDone(rec)}
                            aria-label={`Concluir "${rec.title}"`}
                            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border-strong)] hover:border-[var(--accent)]"
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setOpenRecordId(rec.id)}
                              className="text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                            >
                              {rec.title}
                            </button>
                            <p className="mt-0.5 text-xs text-[var(--muted)]">
                              {renderMetaLine(rec)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleMoveToDate(rec, tomorrowYmd, 'amanhã')}
                          className="ml-8 self-start text-xs text-[var(--muted)] hover:text-[var(--foreground)] sm:ml-0 sm:shrink-0"
                        >
                          Passar para amanhã
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Carryover from previous days — explicitly non-punitive */}
              {partition.carryoverFlexible.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/60 p-4 sm:p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--foreground)]">
                        Em aberto de dias anteriores
                      </h3>
                      <p className="mt-0.5 text-xs text-[var(--muted)]">
                        Sem marcação de atraso. Decida com calma o que trazer para hoje ou deixar
                        na lista geral.
                      </p>
                    </div>
                    <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                      {partition.carryoverFlexible.length}
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--border)]">
                    {partition.carryoverFlexible.map((rec) => (
                      <li
                        key={rec.id}
                        className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(rec.id)}
                            className="text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                          >
                            {rec.title}
                          </button>
                          <p className="mt-0.5 text-xs text-[var(--muted)]">
                            Prevista em{' '}
                            <span className="font-mono-tabular">
                              {rec.scheduledDate ? formatShortDate(rec.scheduledDate) : '—'}
                            </span>
                            {rec.projectId && projectById.get(rec.projectId)
                              ? ` · ${projectById.get(rec.projectId)}`
                              : ''}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => void handleMoveToDate(rec, todayYmd, 'hoje')}
                            className="font-medium text-[var(--accent)] hover:underline"
                          >
                            Trazer para hoje
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMoveToDate(rec, null, 'sem data')}
                            className="text-[var(--muted)] hover:text-[var(--foreground)]"
                          >
                            Deixar sem data
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleDone(rec)}
                            className="text-[var(--muted)] hover:text-[var(--status-ok)]"
                          >
                            Concluir
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Quick habits check-in bar inside Hoje */}
              {nonPausedHabitCount > 0 && (
                <div>
                  <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-2.5">
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      Hábitos de hoje
                    </h3>
                    <button
                      type="button"
                      onClick={() => setTab('habitos')}
                      className="text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      Ver evolução ({doneHabitsToday}/{nonPausedHabitCount})
                    </button>
                  </div>
                  <ul className="divide-y divide-[var(--border)]">
                    {habits
                      .filter((h) => !h.archived && !h.paused)
                      .map((habit) => {
                        const stats = computeHabitStats(habit, habitLogs, todayYmd);
                        return (
                          <li
                            key={habit.id}
                            className="flex items-center justify-between gap-3 py-3"
                          >
                            <button
                              type="button"
                              onClick={() => void toggleHabitLog(habit.id, todayYmd)}
                              aria-pressed={stats.doneToday}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            >
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                                  stats.doneToday
                                    ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                                    : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                                }`}
                              >
                                {stats.doneToday && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                              </span>
                              <span
                                className={`truncate text-sm ${
                                  stats.doneToday
                                    ? 'text-[var(--muted)]'
                                    : 'font-medium text-[var(--foreground)]'
                                }`}
                              >
                                {habit.name}
                              </span>
                            </button>
                            <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                              {stats.last7Count}/{stats.last7Target} sem
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              )}

              {/* Completed today */}
              {partition.completedToday.length > 0 && (
                <div>
                  <p className="border-b border-[var(--border)] pb-2 text-xs text-[var(--muted)]">
                    Concluídas hoje ({partition.completedToday.length})
                  </p>
                  <ul className="divide-y divide-[var(--border)]">
                    {partition.completedToday.map((rec) => (
                      <li key={rec.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                        <span className="flex min-w-0 items-center gap-2.5 text-[var(--muted)] line-through">
                          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" strokeWidth={2} />
                          <span className="truncate">{rec.title}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleToggleDone(rec)}
                          aria-label={`Reabrir "${rec.title}"`}
                          className="inline-flex shrink-0 items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reabrir
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: CALENDÁRIO VISUAL (7d / 14d / Mês / Ano) */}
      {tab === 'calendario' && (
        <RoutineCalendar
          todayYmd={todayYmd}
          records={records}
          habits={habits}
          habitLogs={habitLogs}
          calendarLinkedRecordIds={calendarLinkedRecordIds}
          onOpenRecord={(id) => setOpenRecordId(id)}
          onToggleRecordDone={handleToggleDone}
          onToggleHabitLog={toggleHabitLog}
          onQuickCreateForDate={async ({ title, isFixed, date, time }) => {
            await createRecord({
              recordType: isFixed ? 'compromisso' : 'acao',
              title,
              content: '',
              isFlexible: !isFixed,
              scheduledDate: date,
              scheduledTime: isFixed && time ? time : null,
            });
            notify(
              isFixed ? 'Compromisso fixo registrado.' : 'Atividade flexível adicionada.',
              'ok'
            );
          }}
        />
      )}

      {/* TAB 3: TODAS AS AÇÕES */}
      {tab === 'acoes' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
              {(
                [
                  { id: 'abertas', label: 'Abertas' },
                  { id: 'aguardando', label: 'Aguardando' },
                  { id: 'concluidas', label: 'Concluídas' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setActionStatus(opt.id)}
                  className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    actionStatus === opt.id
                      ? 'bg-[var(--surface)] text-[var(--foreground)]'
                      : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={actionArea}
                onChange={(e) => setActionArea(e.target.value)}
                aria-label="Filtrar ações por área"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
              >
                <option value="todas">Todas as áreas</option>
                {activeAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={actionProject}
                onChange={(e) => setActionProject(e.target.value)}
                aria-label="Filtrar ações por projeto"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
              >
                <option value="todos">Todos os projetos</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {allActions.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-12 text-center text-sm text-[var(--muted)]">
              Nenhuma ação encontrada neste filtro.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
              {allActions.map((rec) => {
                const done = rec.status === 'concluido';
                return (
                  <li
                    key={rec.id}
                    className="flex flex-col justify-between gap-2 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <button
                        type="button"
                        onClick={() => void handleToggleDone(rec)}
                        aria-label={done ? `Reabrir "${rec.title}"` : `Concluir "${rec.title}"`}
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                          done
                            ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                            : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {done && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                      </button>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                            done ? 'text-[var(--muted)] line-through' : 'text-[var(--foreground)]'
                          }`}
                        >
                          {rec.title}
                        </button>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">{renderMetaLine(rec)}</p>
                      </div>
                    </div>
                    <div className="ml-8 flex shrink-0 items-center gap-3 text-xs sm:ml-0">
                      {!done && rec.scheduledDate !== todayYmd && (
                        <button
                          type="button"
                          onClick={() => void handleMoveToDate(rec, todayYmd, 'hoje')}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          Planejar para hoje
                        </button>
                      )}
                      <span className="font-mono-tabular text-[var(--muted-soft)]">
                        {rec.scheduledDate ? formatShortDate(rec.scheduledDate) : 'Sem data'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* TAB 3: HÁBITOS NÃO-PUNITIVOS */}
      {tab === 'habitos' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--muted)]">
              Acompanhamento por frequência e constância — falhar um dia não zera sua evolução.
            </p>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={showPausedHabits}
                onChange={(e) => setShowPausedHabits(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Mostrar pausados
            </label>
          </div>

          {activeHabits.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-12 text-center">
              <p className="text-sm text-[var(--muted)]">
                Nenhum hábito ativo no momento.
              </p>
              <button
                type="button"
                onClick={openCreateHabit}
                className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Criar primeiro hábito
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              {activeHabits.map((habit) => {
                const stats = computeHabitStats(habit, habitLogs, todayYmd);
                const areaName = habit.areaId ? areaById.get(habit.areaId) : null;

                return (
                  <article key={habit.id} className="p-5 sm:p-6">
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-[var(--muted)]">
                          {habit.cadence === 'diario'
                            ? 'Diário'
                            : `${habit.targetPerWeek}x por semana`}
                          {' · '}
                          {HABIT_PERIOD_LABELS[habit.preferredPeriod]}
                          {areaName ? ` · ${areaName}` : ''}
                          {habit.paused ? ' · Pausado' : ''}
                        </p>
                        <h2 className="mt-1 font-display text-xl font-semibold text-[var(--foreground)]">
                          {habit.name}
                        </h2>
                        {habit.description && (
                          <p className="mt-1 text-sm text-[var(--muted)]">{habit.description}</p>
                        )}
                        <p className="mt-2 text-xs text-[var(--muted)]">{stats.toneLabel}</p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void updateHabit(habit.id, { paused: !habit.paused }).then(() =>
                              notify(
                                habit.paused ? 'Hábito retomado.' : 'Hábito pausado sem penalidade.',
                                'neutral'
                              )
                            )
                          }
                          aria-label={habit.paused ? `Retomar "${habit.name}"` : `Pausar "${habit.name}"`}
                          title={habit.paused ? 'Retomar' : 'Pausar sem penalidade'}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          {habit.paused ? (
                            <Play className="h-3.5 w-3.5" strokeWidth={1.75} />
                          ) : (
                            <Pause className="h-3.5 w-3.5" strokeWidth={1.75} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditHabit(habit)}
                          aria-label={`Editar hábito "${habit.name}"`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteHabitId(habit.id)}
                          aria-label={`Remover hábito "${habit.name}"`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    {/* 7-day interactive grid + frequency stats */}
                    <div className="mt-5 flex flex-col justify-between gap-4 border-t border-[var(--border)] pt-4 md:flex-row md:items-center">
                      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                        {stats.recentDays.map((day) => {
                          const isToday = day.ymd === todayYmd;
                          return (
                            <button
                              key={day.ymd}
                              type="button"
                              onClick={() => void toggleHabitLog(habit.id, day.ymd)}
                              aria-pressed={day.completed}
                              aria-label={`${habit.name} em ${formatShortDate(day.ymd)}`}
                              title={formatShortDate(day.ymd)}
                              className={`flex min-h-[52px] min-w-[42px] flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-1.5 text-[11px] transition-colors sm:min-w-[54px] ${
                                day.completed
                                  ? 'border-[var(--status-ok)] bg-[var(--status-ok-soft)] font-medium text-[var(--status-ok)]'
                                  : isToday
                                    ? 'border-[var(--accent)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                                    : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                              }`}
                            >
                              <span>{getWeekdayShort(day.ymd)}</span>
                              <span className="font-mono-tabular text-[10px]">
                                {day.completed ? (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                                ) : (
                                  formatShortDate(day.ymd).slice(0, 2)
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-6 text-xs md:justify-end">
                        <div>
                          <p className="text-[var(--muted)]">Últimos 7 dias</p>
                          <p className="font-mono-tabular mt-0.5 text-base font-medium text-[var(--foreground)]">
                            {stats.last7Count}/{stats.last7Target}{' '}
                            <span className="text-xs text-[var(--muted)]">
                              ({stats.last7Percent}%)
                            </span>
                          </p>
                        </div>
                        <div className="h-8 w-px bg-[var(--border)]" aria-hidden="true" />
                        <div>
                          <p className="text-[var(--muted)]">Últimos 30 dias</p>
                          <p className="font-mono-tabular mt-0.5 text-base font-medium text-[var(--foreground)]">
                            {stats.last30Count}d{' '}
                            <span className="text-xs text-[var(--muted)]">
                              ({stats.last30Percent}%)
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Habit Modal */}
      {habitModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="habit-modal-title"
          onClick={() => setHabitModalOpen(false)}
        >
          <form
            onSubmit={(e) => void handleSaveHabit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-3">
              <h2 id="habit-modal-title" className="font-display text-lg font-semibold">
                {editingHabit ? 'Editar hábito' : 'Novo hábito'}
              </h2>
              <button
                type="button"
                onClick={() => setHabitModalOpen(false)}
                aria-label="Fechar formulário de hábito"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="hab-name" className="mb-1 block text-xs text-[var(--muted)]">
                  Nome do hábito
                </label>
                <input
                  id="hab-name"
                  type="text"
                  value={hName}
                  onChange={(e) => {
                    setHName(e.target.value);
                    if (hError) setHError('');
                  }}
                  placeholder="Ex.: Escrever 15 minutos por dia"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
                {hError && (
                  <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                    {hError}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="hab-desc" className="mb-1 block text-xs text-[var(--muted)]">
                  Descrição leve (opcional)
                </label>
                <input
                  id="hab-desc"
                  type="text"
                  value={hDesc}
                  onChange={(e) => setHDesc(e.target.value)}
                  placeholder="Qual é a versão mínima sustentável?"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="hab-cadence" className="mb-1 block text-xs text-[var(--muted)]">
                    Cadência
                  </label>
                  <select
                    id="hab-cadence"
                    value={hCadence}
                    onChange={(e) => setHCadence(e.target.value as HabitCadence)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  >
                    <option value="diario">Diário (7x/sem)</option>
                    <option value="semanal">Semanal flexível</option>
                  </select>
                </div>
                {hCadence === 'semanal' ? (
                  <div>
                    <label htmlFor="hab-target" className="mb-1 block text-xs text-[var(--muted)]">
                      Dias por semana
                    </label>
                    <input
                      id="hab-target"
                      type="number"
                      min={1}
                      max={7}
                      value={hTarget}
                      onChange={(e) => setHTarget(Number(e.target.value))}
                      className="font-mono-tabular w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="hab-period-1" className="mb-1 block text-xs text-[var(--muted)]">
                      Período preferido
                    </label>
                    <select
                      id="hab-period-1"
                      value={hPeriod}
                      onChange={(e) => setHPeriod(e.target.value as Habit['preferredPeriod'])}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                    >
                      {(Object.keys(HABIT_PERIOD_LABELS) as Habit['preferredPeriod'][]).map((p) => (
                        <option key={p} value={p}>
                          {HABIT_PERIOD_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="hab-area" className="mb-1 block text-xs text-[var(--muted)]">
                    Área da vida
                  </label>
                  <select
                    id="hab-area"
                    value={hAreaId}
                    onChange={(e) => setHAreaId(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  >
                    <option value="">Opcional</option>
                    {activeAreas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                {hCadence === 'semanal' && (
                  <div>
                    <label htmlFor="hab-period-2" className="mb-1 block text-xs text-[var(--muted)]">
                      Período preferido
                    </label>
                    <select
                      id="hab-period-2"
                      value={hPeriod}
                      onChange={(e) => setHPeriod(e.target.value as Habit['preferredPeriod'])}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                    >
                      {(Object.keys(HABIT_PERIOD_LABELS) as Habit['preferredPeriod'][]).map((p) => (
                        <option key={p} value={p}>
                          {HABIT_PERIOD_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setHabitModalOpen(false)}
                className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                {editingHabit ? 'Salvar hábito' : 'Criar hábito'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteHabit)}
        title="Remover hábito?"
        description={
          confirmDeleteHabit
            ? `"${confirmDeleteHabit.name}" e seus registros de frequência serão removidos. Se quiser apenas dar um tempo, use o botão Pausar.`
            : ''
        }
        confirmLabel="Remover"
        destructive
        onCancel={() => setConfirmDeleteHabitId(null)}
        onConfirm={() => {
          if (confirmDeleteHabit) void deleteHabit(confirmDeleteHabit.id);
          setConfirmDeleteHabitId(null);
        }}
      />
    </div>
  );
}
