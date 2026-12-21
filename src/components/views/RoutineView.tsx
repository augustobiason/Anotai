import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  Clock,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import { useAuth } from '../../context/AuthContext';
import {
  toggleSpaceHabitLog,
  upsertSpaceHabit,
} from '../../services/spaceModulesSync';
import { SANDBOX_TEST_UID } from '../../utils/rbac';
import type { Habit, HabitCadence, KnowledgeRecord } from '../../types/anotai';
import { HABIT_PERIOD_LABELS } from '../../types/anotai';
import {
  HABIT_WEEKDAY_LABELS,
  computeHabitStats,
  formatHabitCadenceLabel,
  formatTaskPeriodBadge,
  isHabitScheduledOnYmd,
  isTaskRecordType,
  normalizeHabitDaysOfWeek,
  partitionRoutineItems,
  sortWithFavoritesAndOrder,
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
import { SharedHabitMemberDots } from '../SharedHabitMemberDots';
import {
  SharedScopeSelector,
  type SharedScopeSelection,
} from '../SharedScopeSelector';
import { TemporalProximityBadge } from '../TemporalProximityBadge';
import { resolveTaskProximityYmd } from '../../utils/temporalProximity';

type RoutineTab = 'hoje' | 'calendario' | 'acoes' | 'habitos';

export function RoutineView() {
  const { user, isTestMode, coupleModeEnabled } = useAuth();
  const currentUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || '';
  const currentDisplayName = user?.displayName || user?.email?.split('@')[0] || 'Você';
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
    reorderRoutineTask,
    toggleFavoriteRecord,
    setOpenRecordId,
    createHabit,
    updateHabit,
    reorderHabit,
    toggleFavoriteHabit,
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
  const [quickMultiDay, setQuickMultiDay] = useState(false);
  const [quickEndDate, setQuickEndDate] = useState(() => shiftYmd(todayYmd, 2));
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
  const [hDaysOfWeek, setHDaysOfWeek] = useState<number[]>([1, 3, 5]);
  const [hPeriod, setHPeriod] = useState<Habit['preferredPeriod']>('manha');
  const [hSharedScope, setHSharedScope] = useState<SharedScopeSelection>({
    scope: 'private',
    spaceId: null,
    spaceName: null,
    spaceType: null,
  });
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
    const filtered = records.filter((r) => {
      if (r.status === 'arquivado' || r.archivedAt !== null) return false;
      if (!isTaskRecordType(r.recordType)) return false;
      if (actionStatus === 'abertas' && r.status !== 'ativo') return false;
      if (actionStatus === 'aguardando' && r.status !== 'aguardando') return false;
      if (actionStatus === 'concluidas' && r.status !== 'concluido') return false;
      if (actionArea !== 'todas' && !r.areaIds.includes(actionArea)) return false;
      if (actionProject !== 'todos' && r.projectId !== actionProject) return false;
      return true;
    });
    return sortWithFavoritesAndOrder(filtered, (a, b) => {
      const da = a.startDate ?? a.scheduledDate ?? '9999-12-31';
      const db = b.startDate ?? b.scheduledDate ?? '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [records, actionStatus, actionArea, actionProject]);

  const activeHabits = useMemo(
    () =>
      sortWithFavoritesAndOrder(
        habits.filter((h) => !h.archived && (showPausedHabits || !h.paused)),
        (a, b) => a.createdAt.localeCompare(b.createdAt)
      ),
    [habits, showPausedHabits]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim()) {
      setQuickError('Escreva o título da tarefa antes de adicionar.');
      return;
    }
    setQuickError('');
    const isFixed = quickKind === 'compromisso';
    let startDate: string | null = null;
    let endDate: string | null = null;
    let scheduledDate: string | null = quickDate || null;
    if (quickMultiDay) {
      const s = quickDate || todayYmd;
      const eDate = quickEndDate && quickEndDate >= s ? quickEndDate : s;
      startDate = s;
      endDate = eDate;
      scheduledDate = s;
    }
    await createRecord({
      recordType: 'tarefa',
      title: quickTitle.trim(),
      content: '',
      isFlexible: !isFixed,
      scheduledDate,
      startDate,
      endDate,
      scheduledTime: isFixed && quickTime ? quickTime : null,
    });
    setQuickTitle('');
    setQuickTime('');
    setQuickMultiDay(false);
    notify(
      isFixed
        ? 'Tarefa com horário fixo registrada.'
        : startDate && endDate && startDate !== endDate
          ? 'Tarefa contínua adicionada para vários dias.'
          : 'Tarefa adicionada em Tarefas de hoje.',
      'ok'
    );
  };

  const handleToggleDone = async (rec: KnowledgeRecord) => {
    const nextStatus = rec.status === 'concluido' ? 'ativo' : 'concluido';
    await updateRecord(
      rec.id,
      { status: nextStatus },
      nextStatus === 'concluido' ? 'Marcado como concluído' : 'Reaberto em Tarefas e hábitos'
    );
    notify(nextStatus === 'concluido' ? 'Concluído.' : 'Item reaberto.', 'ok');
  };

  const handleMoveToDate = async (rec: KnowledgeRecord, targetDate: string | null, label: string) => {
    await updateRecord(
      rec.id,
      { scheduledDate: targetDate, startDate: null, endDate: null },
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
    setHDaysOfWeek([1, 3, 5]);
    setHPeriod('manha');
    setHSharedScope({ scope: 'private', spaceId: null, spaceName: null, spaceType: null });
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
    const existingDays = normalizeHabitDaysOfWeek(habit.daysOfWeek);
    setHDaysOfWeek(existingDays.length > 0 ? existingDays : [1, 3, 5]);
    setHPeriod(habit.preferredPeriod);
    setHSharedScope({
      scope: habit.sharedScope || 'private',
      spaceId: habit.sharedSpaceId ?? null,
      spaceName: habit.sharedSpaceName ?? null,
      spaceType: habit.sharedSpaceType ?? null,
    });
    setHError('');
    setHabitModalOpen(true);
  };

  const toggleHabitWeekday = (dayIndex: number) => {
    setHDaysOfWeek((prev) => {
      const next = prev.includes(dayIndex)
        ? prev.filter((d) => d !== dayIndex)
        : [...prev, dayIndex];
      return normalizeHabitDaysOfWeek(next);
    });
    if (hError) setHError('');
  };

  const handleSaveHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateHabitInput(hName);
    if (!check.valid) {
      setHError(check.errors.name ?? 'Nome inválido.');
      return;
    }
    const normalizedDays = normalizeHabitDaysOfWeek(hDaysOfWeek);
    if (hCadence === 'dias_especificos' && normalizedDays.length === 0) {
      setHError('Selecione pelo menos um dia da semana.');
      return;
    }
    const payload = {
      name: hName,
      description: hDesc,
      areaId: hAreaId || null,
      cadence: hCadence,
      targetPerWeek:
        hCadence === 'diario'
          ? 7
          : hCadence === 'dias_especificos'
            ? normalizedDays.length
            : hTarget,
      daysOfWeek: hCadence === 'dias_especificos' ? normalizedDays : undefined,
      preferredPeriod: hPeriod,
      sharedScope: hSharedScope.scope,
      sharedSpaceId: hSharedScope.spaceId,
      sharedSpaceName: hSharedScope.spaceName,
      sharedSpaceType: hSharedScope.spaceType,
    };
    let savedHabit: Habit | null = null;
    if (editingHabit) {
      await updateHabit(editingHabit.id, payload);
      savedHabit = { ...editingHabit, ...payload };
      notify('Hábito atualizado.', 'ok');
    } else {
      savedHabit = await createHabit(payload);
    }

    if (
      savedHabit &&
      hSharedScope.scope !== 'private' &&
      hSharedScope.spaceId &&
      currentUid
    ) {
      try {
        await upsertSpaceHabit({
          spaceId: hSharedScope.spaceId,
          uid: currentUid,
          displayName: currentDisplayName,
          isTestMode,
          habit: {
            id: savedHabit.id,
            name: savedHabit.name,
            description: savedHabit.description,
            cadence: savedHabit.cadence,
            targetPerWeek: savedHabit.targetPerWeek,
            daysOfWeek: savedHabit.daysOfWeek,
            preferredPeriod: savedHabit.preferredPeriod,
            paused: savedHabit.paused,
            archived: savedHabit.archived,
          },
        });
      } catch {
        notify('Hábito salvo localmente; erro ao sincronizar com o grupo.', 'alert');
      }
    }

    setHabitModalOpen(false);
  };

  const handleToggleHabitWithSpace = async (habit: Habit, dateYmd: string) => {
    const existing = habitLogs.find(
      (l) => !l.deletedAt && l.habitId === habit.id && l.date === dateYmd
    );
    const nextCompleted = !existing;
    await toggleHabitLog(habit.id, dateYmd);
    if (habit.sharedSpaceId && habit.sharedScope !== 'private' && currentUid) {
      try {
        await toggleSpaceHabitLog({
          spaceId: habit.sharedSpaceId,
          habitId: habit.id,
          date: dateYmd,
          uid: currentUid,
          displayName: currentDisplayName,
          completed: nextCompleted,
          isTestMode,
        });
      } catch {
        // non-blocking cloud sync fallback
      }
    }
  };

  const renderMetaLine = (rec: KnowledgeRecord) => {
    const parts: string[] = [];
    parts.push(
      !rec.isFlexible && (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime))
        ? 'Horário fixo'
        : 'Tarefa flexível'
    );
    if (rec.scheduledDate && (!rec.startDate || rec.startDate === rec.endDate)) {
      const dateStr = formatShortDate(rec.scheduledDate);
      parts.push(rec.scheduledTime ? `${dateStr} · ${rec.scheduledTime}` : dateStr);
    } else if (rec.scheduledTime) {
      parts.push(rec.scheduledTime);
    }
    const areaLabels = rec.areaIds
      .map((id) => areaById.get(id))
      .filter((name): name is string => Boolean(name));
    if (areaLabels.length > 0) {
      parts.push(areaLabels.join(', '));
    }
    if (rec.projectId && projectById.get(rec.projectId)) {
      parts.push(projectById.get(rec.projectId)!);
    }
    return parts.join(' · ');
  };

  const scheduledHabitsToday = useMemo(
    () =>
      sortWithFavoritesAndOrder(
        habits.filter(
          (h) => !h.archived && !h.paused && isHabitScheduledOnYmd(h, todayYmd)
        ),
        (a, b) => a.createdAt.localeCompare(b.createdAt)
      ),
    [habits, todayYmd]
  );

  const doneHabitsToday = useMemo(
    () =>
      scheduledHabitsToday.filter((h) =>
        habitLogs.some((l) => l.habitId === h.id && l.date === todayYmd)
      ).length,
    [scheduledHabitsToday, habitLogs, todayYmd]
  );

  const nonPausedHabitCount = habits.filter((h) => !h.archived && !h.paused).length;
  const openActionCount = records.filter(
    (r) =>
      isTaskRecordType(r.recordType) &&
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
            Tarefas e hábitos
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Planejamento sereno: compromissos com horário fixo convivem com tarefas de um ou
            vários dias e com seus hábitos e rotina sem marcação de atraso.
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
      <div className="border-b border-[var(--border)] pb-4">
        <div
          role="tablist"
          aria-label="Visões de tarefas e hábitos"
          className="grid grid-cols-2 gap-1.5 rounded-lg bg-[var(--surface-subtle)] p-1 sm:inline-flex sm:items-center sm:gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hoje'}
            onClick={() => setTab('hoje')}
            className={`min-h-[40px] rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:py-1.5 sm:whitespace-nowrap ${
              tab === 'hoje'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-xs'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Tarefas de hoje ({partition.fixedToday.length + partition.flexibleToday.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'calendario'}
            onClick={() => setTab('calendario')}
            className={`min-h-[40px] rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:py-1.5 sm:whitespace-nowrap ${
              tab === 'calendario'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-xs'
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
            className={`min-h-[40px] rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:py-1.5 sm:whitespace-nowrap ${
              tab === 'acoes'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-xs'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Todas as tarefas ({openActionCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'habitos'}
            onClick={() => setTab('habitos')}
            className={`min-h-[40px] rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:py-1.5 sm:whitespace-nowrap ${
              tab === 'habitos'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-xs'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Hábitos e rotina ({doneHabitsToday}/{nonPausedHabitCount})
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
                Adicionar em Tarefas de hoje
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = !quickMultiDay;
                    setQuickMultiDay(next);
                    if (next && (!quickEndDate || quickEndDate < (quickDate || todayYmd))) {
                      setQuickEndDate(shiftYmd(quickDate || todayYmd, 2));
                    }
                  }}
                  aria-pressed={quickMultiDay}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    quickMultiDay
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  Vários dias
                </button>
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
                    Tarefa flexível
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
                    Horário fixo
                  </button>
                </div>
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
                    ? 'Ex.: Consulta médica ou reunião...'
                    : quickMultiDay
                      ? 'Ex.: Fechar relatório trimestral durante a semana...'
                      : 'Ex.: Revisar planejamento da semana...'
                }
                className="min-h-[42px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] sm:text-sm"
              />
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={quickDate}
                  onChange={(e) => {
                    const v = e.target.value;
                    setQuickDate(v);
                    if (quickMultiDay && v && quickEndDate < v) {
                      setQuickEndDate(v);
                    }
                  }}
                  aria-label={quickMultiDay ? 'Data inicial da tarefa' : 'Data planejada'}
                  className="min-h-[42px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-base text-[var(--foreground)] sm:text-xs"
                />
                {quickMultiDay && (
                  <input
                    type="date"
                    value={quickEndDate}
                    min={quickDate || todayYmd}
                    onChange={(e) => setQuickEndDate(e.target.value)}
                    aria-label="Data final da tarefa"
                    className="min-h-[42px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-base text-[var(--foreground)] sm:text-xs"
                  />
                )}
                {quickKind === 'compromisso' && (
                  <input
                    type="time"
                    value={quickTime}
                    onChange={(e) => setQuickTime(e.target.value)}
                    aria-label="Horário do compromisso"
                    className="min-h-[42px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-base text-[var(--foreground)] sm:text-xs"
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

          {/* Responsive grid: 1-col linear on mobile, 2-col structured grid on desktop */}
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            {/* 1. Compromissos de hoje */}
            <section className="order-1 md:col-start-1 md:row-start-1 md:order-none">
              <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                <h2 className="flex items-center gap-2 font-display text-xl font-semibold">
                  <Clock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                  Compromissos de hoje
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
                  {partition.fixedToday.map((rec, idx) => {
                    const periodBadge = formatTaskPeriodBadge(rec, todayYmd);
                    const fixedIds = partition.fixedToday.map((item) => item.id);
                    return (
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
                            <div className="flex shrink-0 items-center gap-1">
                              {rec.scheduledTime && (
                                <span className="font-mono-tabular mr-1 text-xs font-medium text-[var(--accent)]">
                                  {rec.scheduledTime}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => void toggleFavoriteRecord(rec.id)}
                                aria-label={
                                  rec.isFavorite
                                    ? `Remover "${rec.title}" dos favoritos`
                                    : `Favoritar "${rec.title}"`
                                }
                                aria-pressed={Boolean(rec.isFavorite)}
                                className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                                  rec.isFavorite
                                    ? 'text-[var(--accent)]'
                                    : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                                }`}
                              >
                                <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                              </button>
                              {partition.fixedToday.length > 1 && (
                                <>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => void reorderRoutineTask(rec.id, 'up', fixedIds)}
                                    aria-label={`Mover "${rec.title}" para cima`}
                                    className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === partition.fixedToday.length - 1}
                                    onClick={() => void reorderRoutineTask(rec.id, 'down', fixedIds)}
                                    aria-label={`Mover "${rec.title}" para baixo`}
                                    className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                            <TemporalProximityBadge
                              targetYmd={resolveTaskProximityYmd(rec, todayYmd)}
                              todayYmd={todayYmd}
                            />
                            <span>· {renderMetaLine(rec)}</span>
                            {periodBadge && (
                              <span className="font-mono-tabular rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)]">
                                {periodBadge}
                              </span>
                            )}
                            {calendarLinkedRecordIds.has(rec.id) && (
                              <span className="text-[var(--accent)]">· Calendar</span>
                            )}
                            {rec.tags.map((t) => (
                              <span
                                key={t.label}
                                className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]"
                              >
                                #{t.label}
                              </span>
                            ))}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 2. Tarefas de hoje */}
            <section className="order-2 md:col-start-2 md:row-start-1 md:order-none">
              <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                <h2 className="font-display text-xl font-semibold">Tarefas de hoje</h2>
                <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                  {partition.flexibleToday.length}
                </span>
              </div>
              {partition.flexibleToday.length === 0 ? (
                <p className="py-6 text-sm text-[var(--muted)]">
                  Dia leve. Puxe uma tarefa abaixo ou adicione algo no campo acima quando fizer
                  sentido.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {partition.flexibleToday.map((rec, idx) => {
                    const periodBadge = formatTaskPeriodBadge(rec, todayYmd);
                    const flexIds = partition.flexibleToday.map((item) => item.id);
                    return (
                      <li
                        key={rec.id}
                        className="flex flex-col justify-between gap-2 py-3.5 sm:flex-row sm:items-start"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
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
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                              <TemporalProximityBadge
                                targetYmd={resolveTaskProximityYmd(rec, todayYmd)}
                                todayYmd={todayYmd}
                              />
                              <span>· {renderMetaLine(rec)}</span>
                              {periodBadge && (
                                <span className="font-mono-tabular rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)]">
                                  {periodBadge}
                                </span>
                              )}
                              {rec.tags.map((t) => (
                                <span
                                  key={t.label}
                                  className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]"
                                >
                                  #{t.label}
                                </span>
                              ))}
                            </p>
                          </div>
                        </div>
                        <div className="ml-8 flex shrink-0 items-center gap-1.5 sm:ml-0">
                          {!periodBadge && (
                            <button
                              type="button"
                              onClick={() => void handleMoveToDate(rec, tomorrowYmd, 'amanhã')}
                              className="mr-0.5 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
                            >
                              Passar para amanhã
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void toggleFavoriteRecord(rec.id)}
                            aria-label={
                              rec.isFavorite
                                ? `Remover "${rec.title}" dos favoritos`
                                : `Favoritar "${rec.title}"`
                            }
                            aria-pressed={Boolean(rec.isFavorite)}
                            className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                              rec.isFavorite
                                ? 'text-[var(--accent)]'
                                : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                          </button>
                          {partition.flexibleToday.length > 1 && (
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => void reorderRoutineTask(rec.id, 'up', flexIds)}
                                aria-label={`Mover "${rec.title}" para cima`}
                                className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === partition.flexibleToday.length - 1}
                                onClick={() => void reorderRoutineTask(rec.id, 'down', flexIds)}
                                aria-label={`Mover "${rec.title}" para baixo`}
                                className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 3. Em aberto de dias anteriores */}
            {partition.carryoverFlexible.length > 0 && (
              <section className="order-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/60 p-4 sm:p-5 md:col-start-2 md:row-start-2 md:order-none">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      Em aberto de dias anteriores
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--muted)]">
                      Decida com calma o que trazer para hoje, reagendar ou deixar na lista geral.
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
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
                          <TemporalProximityBadge
                            targetYmd={resolveTaskProximityYmd(rec, todayYmd)}
                            todayYmd={todayYmd}
                            emptyLabel="Sem data"
                          />
                          {rec.projectId && projectById.get(rec.projectId) && (
                            <span>· {projectById.get(rec.projectId)}</span>
                          )}
                        </div>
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
              </section>
            )}

            {/* 4. Hábitos e rotina */}
            {nonPausedHabitCount > 0 && (
              <section className="order-4 md:col-span-2 md:row-start-3 md:order-none">
                <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-2.5">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">
                    Hábitos e rotina
                  </h3>
                  <button
                    type="button"
                    onClick={() => setTab('habitos')}
                    className="text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Ver evolução ({doneHabitsToday}/{scheduledHabitsToday.length})
                  </button>
                </div>
                {scheduledHabitsToday.length === 0 ? (
                  <p className="py-3 text-xs text-[var(--muted)]">
                    Nenhum hábito programado para hoje.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {scheduledHabitsToday.map((habit, idx) => {
                      const stats = computeHabitStats(habit, habitLogs, todayYmd);
                      return (
                        <li
                          key={habit.id}
                          className="flex items-center justify-between gap-3 py-3"
                        >
                          <button
                            type="button"
                            onClick={() => void handleToggleHabitWithSpace(habit, todayYmd)}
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
                          <div className="flex shrink-0 items-center gap-1.5">
                            {habit.sharedSpaceId &&
                              habit.sharedScope !== 'private' &&
                              (coupleModeEnabled ||
                                (habit.sharedScope !== 'couple' &&
                                  habit.sharedSpaceType !== 'couple')) && (
                              <SharedHabitMemberDots
                                spaceId={habit.sharedSpaceId}
                                spaceName={habit.sharedSpaceName}
                                habitId={habit.id}
                                dateYmd={todayYmd}
                                uid={currentUid}
                                isTestMode={isTestMode}
                              />
                            )}
                            <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                              {stats.last7Count}/{stats.last7Target} sem
                            </span>
                            <button
                              type="button"
                              onClick={() => void toggleFavoriteHabit(habit.id)}
                              aria-label={
                                habit.isFavorite
                                  ? `Remover hábito "${habit.name}" dos favoritos`
                                  : `Favoritar hábito "${habit.name}"`
                              }
                              aria-pressed={Boolean(habit.isFavorite)}
                              className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                                habit.isFavorite
                                  ? 'text-[var(--accent)]'
                                  : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                              }`}
                            >
                              <Star className={`h-3.5 w-3.5 ${habit.isFavorite ? 'fill-current' : ''}`} />
                            </button>
                            {scheduledHabitsToday.length > 1 && (
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() =>
                                    void reorderHabit(
                                      habit.id,
                                      'up',
                                      scheduledHabitsToday.map((h) => h.id)
                                    )
                                  }
                                  aria-label={`Mover hábito "${habit.name}" para cima`}
                                  className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === scheduledHabitsToday.length - 1}
                                  onClick={() =>
                                    void reorderHabit(
                                      habit.id,
                                      'down',
                                      scheduledHabitsToday.map((h) => h.id)
                                    )
                                  }
                                  aria-label={`Mover hábito "${habit.name}" para baixo`}
                                  className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {/* 5. Próximos dias (Radar futuro) */}
            {partition.upcoming.length > 0 && (
              <section className="order-5 md:col-start-1 md:row-start-2 md:order-none">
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
                  {partition.upcoming.slice(0, 5).map((rec) => {
                    const periodBadge = formatTaskPeriodBadge(rec, todayYmd);
                    return (
                      <li key={rec.id} className="py-3">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className="group flex w-full items-center justify-between gap-3 text-left"
                        >
                          <span className="truncate text-sm text-[var(--foreground)] group-hover:text-[var(--accent)]">
                            {rec.title}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5">
                            <TemporalProximityBadge
                              targetYmd={resolveTaskProximityYmd(rec, todayYmd)}
                              todayYmd={todayYmd}
                              time={rec.scheduledTime}
                            />
                            {periodBadge && (
                              <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                                ({periodBadge})
                              </span>
                            )}
                            {calendarLinkedRecordIds.has(rec.id) && (
                              <span className="text-[11px] text-[var(--accent)]">· Calendar</span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {/* Completed today */}
            {partition.completedToday.length > 0 && (
              <section className="order-6 md:col-span-2 md:row-start-4 md:order-none">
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
              </section>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CALENDÁRIO VISUAL (7d / 14d / Mês / Ano) */}
      {tab === 'calendario' && (
        <RoutineCalendar
          todayYmd={todayYmd}
          records={records}
          projects={projects}
          habits={habits}
          habitLogs={habitLogs}
          calendarLinkedRecordIds={calendarLinkedRecordIds}
          onOpenRecord={(id) => setOpenRecordId(id)}
          onToggleRecordDone={handleToggleDone}
          onToggleHabitLog={toggleHabitLog}
          onQuickCreateForDate={async ({ title, isFixed, date, time }) => {
            await createRecord({
              recordType: 'tarefa',
              title,
              content: '',
              isFlexible: !isFixed,
              scheduledDate: date,
              scheduledTime: isFixed && time ? time : null,
            });
            notify(
              isFixed ? 'Tarefa com horário fixo registrada.' : 'Tarefa adicionada.',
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
              Nenhuma tarefa encontrada neste filtro.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
              {allActions.map((rec, idx) => {
                const done = rec.status === 'concluido';
                const periodBadge = formatTaskPeriodBadge(rec, todayYmd);
                const orderedActionIds = allActions.map((a) => a.id);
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
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                          <span>{renderMetaLine(rec)}</span>
                          {periodBadge && (
                            <span className="font-mono-tabular rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)]">
                              {periodBadge}
                            </span>
                          )}
                          {rec.tags.map((t) => (
                            <span
                              key={t.label}
                              className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]"
                            >
                              #{t.label}
                            </span>
                          ))}
                        </p>
                      </div>
                    </div>
                    <div className="ml-8 flex shrink-0 items-center gap-2 text-xs sm:ml-0">
                      {!done && rec.scheduledDate !== todayYmd && !periodBadge && (
                        <button
                          type="button"
                          onClick={() => void handleMoveToDate(rec, todayYmd, 'hoje')}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          Planejar para hoje
                        </button>
                      )}
                      <TemporalProximityBadge
                        targetYmd={resolveTaskProximityYmd(rec, todayYmd)}
                        todayYmd={todayYmd}
                        time={rec.scheduledTime}
                        mutedOnly={done}
                        emptyLabel="Sem data"
                      />
                      <button
                        type="button"
                        onClick={() => void toggleFavoriteRecord(rec.id)}
                        aria-label={
                          rec.isFavorite
                            ? `Remover "${rec.title}" dos favoritos`
                            : `Favoritar "${rec.title}"`
                        }
                        aria-pressed={Boolean(rec.isFavorite)}
                        className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                          rec.isFavorite
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                      </button>
                      {allActions.length > 1 && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void reorderRoutineTask(rec.id, 'up', orderedActionIds)}
                            aria-label={`Mover "${rec.title}" para cima`}
                            className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === allActions.length - 1}
                            onClick={() => void reorderRoutineTask(rec.id, 'down', orderedActionIds)}
                            aria-label={`Mover "${rec.title}" para baixo`}
                            className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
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
              {activeHabits.map((habit, idx) => {
                const stats = computeHabitStats(habit, habitLogs, todayYmd);
                const areaName = habit.areaId ? areaById.get(habit.areaId) : null;

                return (
                  <article key={habit.id} className="p-5 sm:p-6">
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-[var(--muted)]">
                          {formatHabitCadenceLabel(habit)}
                          {' · '}
                          {HABIT_PERIOD_LABELS[habit.preferredPeriod]}
                          {areaName ? ` · ${areaName}` : ''}
                          {habit.paused ? ' · Pausado' : ''}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <h2 className="font-display text-xl font-semibold text-[var(--foreground)]">
                            {habit.name}
                          </h2>
                          {((habit.sharedSpaceName &&
                            (coupleModeEnabled || habit.sharedSpaceType !== 'couple')) ||
                            (coupleModeEnabled && habit.sharedScope === 'couple')) && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                              <Users className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                              <span>{habit.sharedSpaceName || 'Casal'}</span>
                            </span>
                          )}
                          {habit.sharedSpaceId &&
                            habit.sharedScope !== 'private' &&
                            (coupleModeEnabled ||
                              (habit.sharedScope !== 'couple' &&
                                habit.sharedSpaceType !== 'couple')) && (
                            <SharedHabitMemberDots
                              spaceId={habit.sharedSpaceId}
                              spaceName={habit.sharedSpaceName}
                              habitId={habit.id}
                              dateYmd={todayYmd}
                              uid={currentUid}
                              isTestMode={isTestMode}
                            />
                          )}
                        </div>
                        {habit.description && (
                          <p className="mt-1 text-sm text-[var(--muted)]">{habit.description}</p>
                        )}
                        <p className="mt-2 text-xs text-[var(--muted)]">{stats.toneLabel}</p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void toggleFavoriteHabit(habit.id)}
                          aria-label={
                            habit.isFavorite
                              ? `Remover hábito "${habit.name}" dos favoritos`
                              : `Favoritar hábito "${habit.name}"`
                          }
                          aria-pressed={Boolean(habit.isFavorite)}
                          className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                            habit.isFavorite
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${habit.isFavorite ? 'fill-current' : ''}`}
                            strokeWidth={1.75}
                          />
                        </button>
                        {activeHabits.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() =>
                                void reorderHabit(
                                  habit.id,
                                  'up',
                                  activeHabits.map((h) => h.id)
                                )
                              }
                              aria-label={`Mover hábito "${habit.name}" para cima`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === activeHabits.length - 1}
                              onClick={() =>
                                void reorderHabit(
                                  habit.id,
                                  'down',
                                  activeHabits.map((h) => h.id)
                                )
                              }
                              aria-label={`Mover hábito "${habit.name}" para baixo`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          </>
                        )}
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
                              onClick={() => void handleToggleHabitWithSpace(habit, day.ymd)}
                              aria-pressed={day.completed}
                              aria-label={`${habit.name} em ${formatShortDate(day.ymd)}`}
                              title={
                                day.scheduled
                                  ? formatShortDate(day.ymd)
                                  : `${formatShortDate(day.ymd)} (folga prevista)`
                              }
                              className={`flex min-h-[52px] min-w-[42px] flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-1.5 text-[11px] transition-colors sm:min-w-[54px] ${
                                day.completed
                                  ? 'border-[var(--status-ok)] bg-[var(--status-ok-soft)] font-medium text-[var(--status-ok)]'
                                  : !day.scheduled
                                    ? 'border-dashed border-[var(--border)] bg-[var(--surface-subtle)]/50 text-[var(--muted-soft)] opacity-70 hover:opacity-100'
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
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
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
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="hab-cadence" className="mb-1 block text-xs text-[var(--muted)]">
                    Cadência
                  </label>
                  <select
                    id="hab-cadence"
                    value={hCadence}
                    onChange={(e) => {
                      const next = e.target.value as HabitCadence;
                      setHCadence(next);
                      if (next === 'dias_especificos' && hDaysOfWeek.length === 0) {
                        setHDaysOfWeek([1, 3, 5]);
                      }
                      if (hError) setHError('');
                    }}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                  >
                    <option value="diario">Diário (7x/sem)</option>
                    <option value="semanal">Semanal flexível</option>
                    <option value="dias_especificos">Dias específicos</option>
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
                      className="font-mono-tabular w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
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
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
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

              {hCadence === 'dias_especificos' && (
                <div>
                  <span className="mb-1.5 block text-xs text-[var(--muted)]">
                    Dias da semana ({hDaysOfWeek.length} selecionado{hDaysOfWeek.length === 1 ? '' : 's'})
                  </span>
                  <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Dias da semana do hábito">
                    {HABIT_WEEKDAY_LABELS.map((label, dayIdx) => {
                      const active = hDaysOfWeek.includes(dayIdx);
                      return (
                        <button
                          key={label}
                          type="button"
                          onClick={() => toggleHabitWeekday(dayIdx)}
                          aria-pressed={active}
                          className={`flex min-h-[44px] items-center justify-center rounded-lg border text-xs font-medium transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="hab-area" className="mb-1 block text-xs text-[var(--muted)]">
                    Área da vida
                  </label>
                  <select
                    id="hab-area"
                    value={hAreaId}
                    onChange={(e) => setHAreaId(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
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
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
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

              <div className="border-t border-[var(--border)] pt-3">
                <SharedScopeSelector
                  id="hab-shared-scope"
                  uid={currentUid}
                  isTestMode={isTestMode}
                  value={hSharedScope}
                  onChange={setHSharedScope}
                />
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
