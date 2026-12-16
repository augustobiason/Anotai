import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderKanban,
  Plus,
} from 'lucide-react';
import type { Habit, HabitLog, KnowledgeRecord, Project } from '../types/anotai';
import {
  CALENDAR_WEEKDAYS_SUN,
  buildDaySummaryIndex,
  buildMonthGrid,
  buildWeekRangeDays,
  buildYearMonths,
  formatCalendarRangeTitle,
  formatSelectedDayHeading,
  isWeekendYmd,
  shiftCalendarAnchor,
  type CalendarLayerFilter,
  type CalendarRangeMode,
  type DayActivitySummary,
} from '../utils/routineCalendar';
import { formatShortDate, getWeekdayShort, parseFlexibleDate } from '../utils/format';
import { isHabitScheduledOnYmd } from '../utils/domain';

interface RoutineCalendarProps {
  todayYmd: string;
  records: KnowledgeRecord[];
  projects?: Project[];
  habits: Habit[];
  habitLogs: HabitLog[];
  calendarLinkedRecordIds: Set<string>;
  onOpenRecord: (id: string) => void;
  onToggleRecordDone: (rec: KnowledgeRecord) => Promise<void>;
  onToggleHabitLog: (habitId: string, ymd: string) => Promise<void>;
  onQuickCreateForDate: (input: {
    title: string;
    isFixed: boolean;
    date: string;
    time: string;
  }) => Promise<void>;
}

const RANGE_OPTIONS: Array<{ id: CalendarRangeMode; label: string }> = [
  { id: '7d', label: 'Semana' },
  { id: '14d', label: '2 semanas' },
  { id: 'month', label: 'Mês' },
  { id: 'year', label: 'Ano' },
];

/** Calm, non-punitive warm sage heatmap levels (works in both light & dark modes). */
function getIntensityCellClass(
  intensity: DayActivitySummary['intensity'],
  isWeekend = false
): string {
  switch (intensity) {
    case 1:
      return 'bg-[var(--status-ok)]/18 text-[var(--foreground)]';
    case 2:
      return 'bg-[var(--status-ok)]/36 text-[var(--foreground)]';
    case 3:
      return 'bg-[var(--status-ok)]/58 text-[var(--foreground)] font-medium';
    case 4:
      return 'bg-[var(--status-ok)]/82 text-white font-medium';
    default:
      return isWeekend
        ? 'bg-[var(--weekend-surface)] text-[var(--muted)]'
        : 'bg-[var(--surface-subtle)] text-[var(--muted)]';
  }
}

export function RoutineCalendar({
  todayYmd,
  records,
  projects = [],
  habits,
  habitLogs,
  calendarLinkedRecordIds,
  onOpenRecord,
  onToggleRecordDone,
  onToggleHabitLog,
  onQuickCreateForDate,
}: RoutineCalendarProps) {
  const [range, setRange] = useState<CalendarRangeMode>('month');
  const [anchorYmd, setAnchorYmd] = useState<string>(todayYmd);
  const [selectedYmd, setSelectedYmd] = useState<string>(todayYmd);
  const [layerFilter, setLayerFilter] = useState<CalendarLayerFilter>('all');

  // Inline quick add inside selected day panel
  const [dayTitle, setDayTitle] = useState('');
  const [dayKind, setDayKind] = useState<'flexivel' | 'compromisso'>('flexivel');
  const [dayTime, setDayTime] = useState('');
  const [dayError, setDayError] = useState('');

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects]
  );

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.archived && !h.paused),
    [habits]
  );

  const selectedDayHabits = useMemo(
    () =>
      activeHabits.filter(
        (h) =>
          isHabitScheduledOnYmd(h, selectedYmd) ||
          habitLogs.some((l) => l.habitId === h.id && l.date === selectedYmd)
      ),
    [activeHabits, selectedYmd, habitLogs]
  );

  const anchorDate = useMemo(
    () => parseFlexibleDate(anchorYmd) ?? new Date(),
    [anchorYmd]
  );

  const weekDays = useMemo(
    () => (range === '7d' || range === '14d' ? buildWeekRangeDays(anchorYmd, range === '7d' ? 7 : 14) : []),
    [anchorYmd, range]
  );

  const monthCells = useMemo(
    () => (range === 'month' ? buildMonthGrid(anchorDate.getFullYear(), anchorDate.getMonth()) : []),
    [anchorDate, range]
  );

  const yearMonths = useMemo(
    () => (range === 'year' ? buildYearMonths(anchorDate.getFullYear()) : []),
    [anchorDate, range]
  );

  const visibleYmds = useMemo(() => {
    const set = new Set<string>([selectedYmd]);
    if (range === '7d' || range === '14d') {
      for (const d of weekDays) set.add(d);
    } else if (range === 'month') {
      for (const c of monthCells) set.add(c.ymd);
    } else {
      for (const m of yearMonths) {
        for (const c of m.cells) {
          if (c.inCurrentMonth) set.add(c.ymd);
        }
      }
    }
    return Array.from(set);
  }, [range, weekDays, monthCells, yearMonths, selectedYmd]);

  const summaryByYmd = useMemo(
    () => buildDaySummaryIndex(visibleYmds, records, habits, habitLogs, layerFilter),
    [visibleYmds, records, habits, habitLogs, layerFilter]
  );

  // Full unfiltered summary for the selected day inspector so user always sees full context
  const selectedFullSummary = useMemo(() => {
    const map = buildDaySummaryIndex([selectedYmd], records, habits, habitLogs, 'all');
    return map.get(selectedYmd)!;
  }, [selectedYmd, records, habits, habitLogs]);

  const periodStats = useMemo(() => {
    let targetYmds: string[] = [];
    if (range === '7d' || range === '14d') {
      targetYmds = weekDays;
    } else if (range === 'month') {
      targetYmds = monthCells.filter((c) => c.inCurrentMonth).map((c) => c.ymd);
    } else {
      targetYmds = yearMonths.flatMap((m) => m.cells.filter((c) => c.inCurrentMonth).map((c) => c.ymd));
    }
    let scheduledTotal = 0;
    let habitMarks = 0;
    let activeDays = 0;
    for (const ymd of targetYmds) {
      const s = summaryByYmd.get(ymd);
      if (!s) continue;
      scheduledTotal += s.totalActionsCount;
      habitMarks += s.habitsDoneIds.length;
      if (s.totalActionsCount > 0 || s.habitsDoneIds.length > 0) activeDays += 1;
    }
    return { scheduledTotal, habitMarks, activeDays, spanDays: targetYmds.length };
  }, [range, weekDays, monthCells, yearMonths, summaryByYmd]);

  const rangeTitle = useMemo(
    () => formatCalendarRangeTitle(anchorYmd, range),
    [anchorYmd, range]
  );

  const handleNavigate = (direction: -1 | 1) => {
    const nextAnchor = shiftCalendarAnchor(anchorYmd, range, direction);
    setAnchorYmd(nextAnchor);
  };

  const handleGoToday = () => {
    setAnchorYmd(todayYmd);
    setSelectedYmd(todayYmd);
  };

  const handleOpenMonthFromYear = (year: number, monthIndex: number) => {
    const m = String(monthIndex + 1).padStart(2, '0');
    const firstYmd = `${year}-${m}-01`;
    setAnchorYmd(firstYmd);
    setSelectedYmd(firstYmd);
    setRange('month');
  };

  const handleQuickAddDay = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = dayTitle.trim();
    if (!trimmed) {
      setDayError('Escreva o título antes de adicionar.');
      return;
    }
    setDayError('');
    await onQuickCreateForDate({
      title: trimmed,
      isFixed: dayKind === 'compromisso',
      date: selectedYmd,
      time: dayKind === 'compromisso' ? dayTime : '',
    });
    setDayTitle('');
    setDayTime('');
  };

  const renderHabitBar = (s: DayActivitySummary) => {
    if (s.habitsTotalCount === 0 || s.habitsDoneIds.length === 0) return null;
    const pct = Math.min(100, Math.round((s.habitsDoneIds.length / s.habitsTotalCount) * 100));
    return (
      <div
        className="mt-auto h-1 w-full overflow-hidden rounded-full bg-[var(--border)]"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-[var(--status-ok)] transition-[width] duration-200 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    );
  };

  const isSelectedDoneHabit = (habitId: string) =>
    selectedFullSummary.habitsDoneIds.includes(habitId);

  return (
    <div className="space-y-6">
      {/* Toolbar: range switcher + nav + filter */}
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Range mode selector */}
          <div
            role="group"
            aria-label="Período do calendário"
            className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--surface-subtle)] p-1"
          >
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={range === opt.id}
                onClick={() => setRange(opt.id)}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  range === opt.id
                    ? 'bg-[var(--surface)] text-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Layer filter */}
          <select
            value={layerFilter}
            onChange={(e) => setLayerFilter(e.target.value as CalendarLayerFilter)}
            aria-label="Filtrar camada do calendário"
            className="min-h-[34px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          >
            <option value="all">Tudo (tarefas e hábitos)</option>
            <option value="actions">Apenas tarefas e compromissos</option>
            <option value="habits">Apenas hábitos</option>
            {activeHabits.length > 0 && (
              <optgroup label="Hábito específico">
                {activeHabits.map((h) => (
                  <option key={h.id} value={`habit:${h.id}`}>
                    Hábito: {h.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* Navigation row + concise period metrics */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleNavigate(-1)}
              aria-label="Período anterior"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={handleGoToday}
              className="min-h-[32px] rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => handleNavigate(1)}
              aria-label="Próximo período"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <h2 className="ml-2 font-display text-lg font-semibold text-[var(--foreground)] sm:text-xl">
              {rangeTitle}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--muted)]">
            <span>
              <strong className="font-mono-tabular font-medium text-[var(--foreground)]">
                {periodStats.activeDays}
              </strong>
              /{periodStats.spanDays} dias ativos
            </span>
            {(layerFilter === 'all' || layerFilter === 'actions') && (
              <span>
                <strong className="font-mono-tabular font-medium text-[var(--foreground)]">
                  {periodStats.scheduledTotal}
                </strong>{' '}
                {periodStats.scheduledTotal === 1 ? 'item agendado' : 'itens agendados'}
              </span>
            )}
            {layerFilter !== 'actions' && (
              <span>
                <strong className="font-mono-tabular font-medium text-[var(--foreground)]">
                  {periodStats.habitMarks}
                </strong>{' '}
                {periodStats.habitMarks === 1 ? 'registro de hábito' : 'registros de hábitos'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* VIEW: SEMANA */}
      {range === '7d' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2.5">
            {weekDays.map((ymd) => {
              const s = summaryByYmd.get(ymd)!;
              const isToday = ymd === todayYmd;
              const isSelected = ymd === selectedYmd;
              const isWeekend = isWeekendYmd(ymd);
              const combined = [...s.fixedCommitments, ...s.flexibleActions, ...s.completedActions];
              const dayNum = formatShortDate(ymd).slice(0, 2);

              return (
                <button
                  key={ymd}
                  type="button"
                  onClick={() => setSelectedYmd(ymd)}
                  aria-pressed={isSelected}
                  data-weekend={isWeekend ? 'true' : undefined}
                  aria-label={`${getWeekdayShort(ymd)}, ${formatShortDate(ymd)}: ${s.totalActionsCount} ações e ${s.habitsDoneIds.length} de ${s.habitsTotalCount} hábitos`}
                  className={`flex min-h-[78px] flex-col rounded-lg border p-2 text-left transition-colors md:min-h-[184px] md:p-2.5 ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : isToday
                        ? `border-[var(--accent)]/60 ${
                            isWeekend
                              ? 'bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                              : 'bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                          }`
                        : isWeekend
                          ? 'border-[var(--border)] bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                          : 'border-[var(--border)] bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <div className="flex w-full items-baseline justify-between gap-1">
                    <span
                      className={`text-[10px] uppercase tracking-wide ${
                        isWeekend
                          ? 'font-semibold text-[var(--foreground)]'
                          : 'font-medium text-[var(--muted)]'
                      }`}
                    >
                      {getWeekdayShort(ymd).slice(0, 3)}
                    </span>
                    <span
                      className={`font-mono-tabular text-xs font-semibold sm:text-sm ${
                        isToday ? 'text-[var(--accent)]' : 'text-[var(--foreground)]'
                      }`}
                    >
                      {dayNum}
                    </span>
                  </div>

                  {/* Mobile compact markers */}
                  <div className="mt-2 flex flex-col gap-1 md:hidden">
                    {s.totalActionsCount > 0 && (
                      <span className="font-mono-tabular text-[10px] text-[var(--accent)]">
                        {s.totalActionsCount}a
                      </span>
                    )}
                    {s.habitsTotalCount > 0 && s.habitsDoneIds.length > 0 && (
                      <span className="font-mono-tabular text-[10px] text-[var(--status-ok)]">
                        {s.habitsDoneIds.length}/{s.habitsTotalCount}
                      </span>
                    )}
                  </div>

                  {/* Desktop rich preview */}
                  <div className="mt-2 hidden w-full flex-1 space-y-1 overflow-hidden md:block">
                    {combined.slice(0, 4).map((rec) => {
                      const isFixed =
                        !rec.isFlexible &&
                        (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime));
                      const done = rec.status === 'concluido';
                      const projName = rec.projectId ? projectById.get(rec.projectId) : null;
                      return (
                        <div
                          key={rec.id}
                          title={projName ? `${rec.title} · ${projName}` : rec.title}
                          className={`truncate rounded px-1.5 py-0.5 text-[11px] leading-tight ${
                            done
                              ? 'bg-[var(--surface-subtle)] text-[var(--muted-soft)] line-through'
                              : isFixed
                                ? 'border-l-2 border-[var(--accent)] bg-[var(--surface)] text-[var(--foreground)]'
                                : 'bg-[var(--surface-subtle)] text-[var(--foreground)]'
                          }`}
                        >
                          {rec.scheduledTime ? `${rec.scheduledTime} ` : ''}
                          {rec.title}
                          {projName ? (
                            <span className="ml-1 text-[10px] font-medium text-[var(--accent)]">
                              · {projName}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                    {combined.length > 4 && (
                      <p className="px-1 text-[10px] text-[var(--muted)]">
                        +{combined.length - 4} mais
                      </p>
                    )}
                  </div>

                  {/* Habit summary footer */}
                  {s.habitsTotalCount > 0 && (
                    <div className="mt-2 w-full space-y-1">
                      <p className="font-mono-tabular hidden text-[10px] text-[var(--muted)] md:block">
                        {s.habitsDoneIds.length}/{s.habitsTotalCount} háb.
                      </p>
                      {renderHabitBar(s)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW: 2 SEMANAS */}
      {range === '14d' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
          <div className="mb-1.5 grid grid-cols-7 gap-1 sm:gap-2">
            {CALENDAR_WEEKDAYS_SUN.map((wd, idx) => {
              const isWeekendCol = idx === 0 || idx === 6;
              return (
                <div
                  key={wd}
                  className={`rounded px-1.5 py-0.5 text-center text-[10px] uppercase tracking-wide sm:text-left ${
                    isWeekendCol
                      ? 'bg-[var(--weekend-surface)] font-semibold text-[var(--foreground)]'
                      : 'font-medium text-[var(--muted)]'
                  }`}
                >
                  {wd}
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-7 gap-1 sm:gap-2">
            {weekDays.map((ymd) => {
              const s = summaryByYmd.get(ymd)!;
              const isToday = ymd === todayYmd;
              const isSelected = ymd === selectedYmd;
              const isWeekend = isWeekendYmd(ymd);
              const combined = [...s.fixedCommitments, ...s.flexibleActions, ...s.completedActions];

              return (
                <button
                  key={ymd}
                  type="button"
                  onClick={() => setSelectedYmd(ymd)}
                  aria-pressed={isSelected}
                  data-weekend={isWeekend ? 'true' : undefined}
                  aria-label={`${formatShortDate(ymd)}: ${s.totalActionsCount} ações e ${s.habitsDoneIds.length} de ${s.habitsTotalCount} hábitos`}
                  className={`flex min-h-[68px] flex-col rounded-lg border p-1.5 text-left transition-colors sm:min-h-[116px] sm:p-2 ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : isToday
                        ? `border-[var(--accent)]/60 ${
                            isWeekend
                              ? 'bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                              : 'bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                          }`
                        : isWeekend
                          ? 'border-[var(--border)] bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                          : 'border-[var(--border)] bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <div className="flex w-full items-baseline justify-between gap-1">
                    <span
                      className={`font-mono-tabular text-[11px] font-semibold sm:text-xs ${
                        isToday ? 'text-[var(--accent)]' : 'text-[var(--foreground)]'
                      }`}
                    >
                      <span className="sm:hidden">{formatShortDate(ymd).slice(0, 2)}</span>
                      <span className="hidden sm:inline">{formatShortDate(ymd)}</span>
                    </span>
                    {s.habitsTotalCount > 0 && s.habitsDoneIds.length > 0 && (
                      <span className="font-mono-tabular hidden text-[10px] text-[var(--status-ok)] sm:inline">
                        {s.habitsDoneIds.length}/{s.habitsTotalCount}
                      </span>
                    )}
                  </div>

                  {/* Mobile micro dots */}
                  <div className="mt-1.5 flex items-center gap-1 sm:hidden">
                    {s.totalActionsCount > 0 && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                        aria-hidden="true"
                      />
                    )}
                    {s.habitsDoneIds.length > 0 && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--status-ok)]"
                        aria-hidden="true"
                      />
                    )}
                  </div>

                  {/* Desktop entries */}
                  <div className="mt-1.5 hidden w-full flex-1 space-y-1 overflow-hidden sm:block">
                    {combined.slice(0, 2).map((rec) => {
                      const projName = rec.projectId ? projectById.get(rec.projectId) : null;
                      return (
                        <div
                          key={rec.id}
                          title={projName ? `${rec.title} · ${projName}` : rec.title}
                          className={`truncate rounded px-1 py-0.5 text-[10px] leading-tight ${
                            rec.status === 'concluido'
                              ? 'text-[var(--muted-soft)] line-through'
                              : !rec.isFlexible &&
                                  (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime))
                                ? 'border-l-2 border-[var(--accent)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                                : 'bg-[var(--surface-subtle)] text-[var(--foreground)]'
                          }`}
                        >
                          {rec.scheduledTime ? `${rec.scheduledTime} ` : ''}
                          {rec.title}
                          {projName ? (
                            <span className="ml-1 text-[9px] font-medium text-[var(--accent)]">
                              · {projName}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                    {combined.length > 2 && (
                      <p className="px-0.5 text-[10px] text-[var(--muted)]">
                        +{combined.length - 2}
                      </p>
                    )}
                  </div>
                  {renderHabitBar(s)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW: MÊS */}
      {range === 'month' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
          <div className="mb-1.5 grid grid-cols-7 gap-1 sm:gap-1.5">
            {CALENDAR_WEEKDAYS_SUN.map((wd, idx) => {
              const isWeekendCol = idx === 0 || idx === 6;
              return (
                <div
                  key={wd}
                  className={`rounded px-1.5 py-0.5 text-center text-[10px] uppercase tracking-wide sm:text-left ${
                    isWeekendCol
                      ? 'bg-[var(--weekend-surface)] font-semibold text-[var(--foreground)]'
                      : 'font-medium text-[var(--muted)]'
                  }`}
                >
                  {wd}
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {monthCells.map((cell) => {
              const s = summaryByYmd.get(cell.ymd)!;
              const isToday = cell.ymd === todayYmd;
              const isSelected = cell.ymd === selectedYmd;
              const isWeekend = isWeekendYmd(cell.ymd);
              const combined = [...s.fixedCommitments, ...s.flexibleActions, ...s.completedActions];

              return (
                <button
                  key={cell.ymd}
                  type="button"
                  onClick={() => setSelectedYmd(cell.ymd)}
                  aria-pressed={isSelected}
                  data-weekend={isWeekend ? 'true' : undefined}
                  aria-label={`${formatShortDate(cell.ymd)}: ${s.totalActionsCount} ações e ${s.habitsDoneIds.length} de ${s.habitsTotalCount} hábitos`}
                  className={`flex min-h-[54px] flex-col rounded-lg border p-1.5 text-left transition-colors sm:min-h-[92px] sm:p-2 ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : isToday
                        ? `border-[var(--accent)]/60 ${
                            isWeekend
                              ? 'bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                              : 'bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                          }`
                        : cell.inCurrentMonth
                          ? isWeekend
                            ? 'border-[var(--border)] bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                            : 'border-[var(--border)] bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                          : isWeekend
                            ? 'border-transparent bg-[var(--weekend-surface)]/70 opacity-65 hover:opacity-85'
                            : 'border-transparent bg-[var(--surface-subtle)]/40 opacity-55 hover:opacity-80'
                  }`}
                >
                  <div className="flex w-full items-baseline justify-between gap-1">
                    <span
                      className={`font-mono-tabular text-[11px] sm:text-xs ${
                        isToday
                          ? 'font-semibold text-[var(--accent)]'
                          : cell.inCurrentMonth
                            ? 'font-medium text-[var(--foreground)]'
                            : 'text-[var(--muted-soft)]'
                      }`}
                    >
                      {cell.day}
                    </span>
                    {s.habitsTotalCount > 0 && s.habitsDoneIds.length > 0 && (
                      <span className="font-mono-tabular hidden text-[10px] text-[var(--status-ok)] md:inline">
                        {s.habitsDoneIds.length}/{s.habitsTotalCount}
                      </span>
                    )}
                  </div>

                  {/* Mobile micro dots */}
                  <div className="mt-1 flex items-center gap-1 sm:hidden">
                    {s.totalActionsCount > 0 && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                        aria-hidden="true"
                      />
                    )}
                    {s.habitsDoneIds.length > 0 && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--status-ok)]"
                        aria-hidden="true"
                      />
                    )}
                  </div>

                  {/* Desktop preview lines */}
                  <div className="mt-1 hidden w-full flex-1 space-y-0.5 overflow-hidden sm:block">
                    {combined.slice(0, 2).map((rec) => {
                      const projName = rec.projectId ? projectById.get(rec.projectId) : null;
                      return (
                        <div
                          key={rec.id}
                          title={projName ? `${rec.title} · ${projName}` : rec.title}
                          className={`truncate rounded px-1 py-0.5 text-[10px] leading-tight ${
                            rec.status === 'concluido'
                              ? 'text-[var(--muted-soft)] line-through'
                              : !rec.isFlexible &&
                                  (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime))
                                ? 'border-l-2 border-[var(--accent)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                                : 'bg-[var(--surface-subtle)] text-[var(--foreground)]'
                          }`}
                        >
                          {rec.title}
                          {projName ? (
                            <span className="ml-1 text-[9px] font-medium text-[var(--accent)]">
                              · {projName}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                    {combined.length > 2 && (
                      <p className="px-0.5 text-[10px] text-[var(--muted)]">
                        +{combined.length - 2}
                      </p>
                    )}
                  </div>
                  {renderHabitBar(s)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW: ANO */}
      {range === 'year' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {yearMonths.map((month) => {
              let monthActive = 0;
              for (const c of month.cells) {
                if (!c.inCurrentMonth) continue;
                const s = summaryByYmd.get(c.ymd);
                if (s && s.intensity > 0) monthActive += 1;
              }
              return (
                <section
                  key={month.monthIndex}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
                >
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenMonthFromYear(month.year, month.monthIndex)}
                      className="font-display text-sm font-semibold text-[var(--foreground)] transition-colors hover:text-[var(--accent)]"
                      title={`Abrir ${month.label} em detalhe`}
                    >
                      {month.label}
                    </button>
                    <span className="font-mono-tabular text-[10px] text-[var(--muted-soft)]">
                      {monthActive}d
                    </span>
                  </div>
                  <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[9px]">
                    {CALENDAR_WEEKDAYS_SUN.map((w, idx) => (
                      <span
                        key={w}
                        className={
                          idx === 0 || idx === 6
                            ? 'font-semibold text-[var(--foreground)]'
                            : 'text-[var(--muted-soft)]'
                        }
                      >
                        {w[0]}
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {month.cells.map((cell) => {
                      if (!cell.inCurrentMonth) {
                        return <span key={cell.ymd} className="h-6" aria-hidden="true" />;
                      }
                      const s = summaryByYmd.get(cell.ymd)!;
                      const isToday = cell.ymd === todayYmd;
                      const isSelected = cell.ymd === selectedYmd;
                      const isWeekend = isWeekendYmd(cell.ymd);

                      return (
                        <button
                          key={cell.ymd}
                          type="button"
                          onClick={() => setSelectedYmd(cell.ymd)}
                          aria-pressed={isSelected}
                          data-weekend={isWeekend ? 'true' : undefined}
                          aria-label={`${formatShortDate(cell.ymd)}: ${s.totalActionsCount} ações, ${s.habitsDoneIds.length} hábitos`}
                          title={`${formatShortDate(cell.ymd)} · ${s.totalActionsCount} ações · ${s.habitsDoneIds.length}/${s.habitsTotalCount} hábitos`}
                          className={`font-mono-tabular flex h-6 items-center justify-center rounded text-[10px] transition-colors ${getIntensityCellClass(
                            s.intensity,
                            isWeekend
                          )} ${
                            isSelected
                              ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]'
                              : isToday
                                ? 'ring-1 ring-[var(--accent)]'
                                : ''
                          }`}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--muted)]">
            <span>Clique no nome de um mês para abri-lo em detalhe ou em qualquer dia abaixo.</span>
            <div className="flex items-center gap-1.5">
              <span>Tranquilo</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  className={`inline-block h-3 w-3 rounded-sm ${getIntensityCellClass(lvl)}`}
                  aria-hidden="true"
                />
              ))}
              <span>Mais ativo</span>
            </div>
          </div>
        </div>
      )}

      {/* Selected Day Detail Panel */}
      <section
        aria-label="Detalhes do dia selecionado"
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-[var(--accent)]">
              {selectedYmd === todayYmd ? 'Hoje' : 'Dia selecionado'}
            </p>
            <h3 className="mt-0.5 font-display text-xl font-semibold text-[var(--foreground)]">
              {formatSelectedDayHeading(selectedYmd)}
            </h3>
          </div>
          <span className="font-mono-tabular text-xs text-[var(--muted)]">
            {selectedFullSummary.totalActionsCount}{' '}
            {selectedFullSummary.totalActionsCount === 1 ? 'item' : 'itens'} ·{' '}
            {selectedFullSummary.habitsDoneIds.length}/{selectedFullSummary.habitsTotalCount} hábitos
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Scheduled items for selected day */}
          <div className="space-y-4 lg:col-span-7">
            <p className="text-xs font-medium text-[var(--muted)]">
              Tarefas e compromissos planejados
            </p>

            {selectedFullSummary.totalActionsCount === 0 ? (
              <p className="text-sm text-[var(--muted)]">
                Nenhuma tarefa ou compromisso planejado para esta data.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {[
                  ...selectedFullSummary.fixedCommitments,
                  ...selectedFullSummary.flexibleActions,
                  ...selectedFullSummary.completedActions,
                ].map((rec) => {
                  const done = rec.status === 'concluido';
                  const isFixed =
                    !rec.isFlexible &&
                    (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime));
                  const projName = rec.projectId ? projectById.get(rec.projectId) : null;
                  return (
                    <li key={rec.id} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() => void onToggleRecordDone(rec)}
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
                            onClick={() => onOpenRecord(rec.id)}
                            className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                              done ? 'text-[var(--muted)] line-through' : 'text-[var(--foreground)]'
                            }`}
                          >
                            {rec.title}
                          </button>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                            {projName && (
                              <span className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                                <FolderKanban className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                                {projName}
                              </span>
                            )}
                            <span>
                              {isFixed ? 'Horário fixo' : 'Tarefa flexível'}
                              {rec.scheduledTime ? ` · ${rec.scheduledTime}` : ''}
                              {calendarLinkedRecordIds.has(rec.id) ? ' · Calendar' : ''}
                            </span>
                          </p>
                        </div>
                      </div>
                      {isFixed && rec.scheduledTime && (
                        <span className="font-mono-tabular inline-flex shrink-0 items-center gap-1 text-xs text-[var(--accent)]">
                          <Clock className="h-3 w-3" strokeWidth={1.75} />
                          {rec.scheduledTime}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Quick-add directly into selected date */}
            <form
              onSubmit={(e) => void handleQuickAddDay(e)}
              className="space-y-2 border-t border-[var(--border)] pt-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={dayTitle}
                  onChange={(e) => {
                    setDayTitle(e.target.value);
                    if (dayError) setDayError('');
                  }}
                  placeholder={`Adicionar em ${formatShortDate(selectedYmd)}...`}
                  aria-label={`Nova atividade para ${formatShortDate(selectedYmd)}`}
                  className="min-h-[38px] min-w-[180px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
                />
                <select
                  value={dayKind}
                  onChange={(e) => setDayKind(e.target.value as 'flexivel' | 'compromisso')}
                  aria-label="Tipo de item no dia"
                  className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
                >
                  <option value="flexivel">Flexível</option>
                  <option value="compromisso">Fixo</option>
                </select>
                {dayKind === 'compromisso' && (
                  <input
                    type="time"
                    value={dayTime}
                    onChange={(e) => setDayTime(e.target.value)}
                    aria-label="Horário do compromisso no dia"
                    className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-xs text-[var(--foreground)]"
                  />
                )}
                <button
                  type="submit"
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Incluir
                </button>
              </div>
              {dayError && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {dayError}
                </p>
              )}
            </form>
          </div>

          {/* Habits check-in for selected day */}
          <div className="space-y-3 border-t border-[var(--border)] pt-4 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
            <p className="text-xs font-medium text-[var(--muted)]">
              Hábitos em {formatShortDate(selectedYmd)}
            </p>
            {selectedDayHabits.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">
                {activeHabits.length > 0
                  ? 'Nenhum hábito programado para esta data.'
                  : 'Nenhum hábito ativo cadastrado.'}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {selectedDayHabits.map((habit) => {
                  const done = isSelectedDoneHabit(habit.id);
                  return (
                    <li key={habit.id} className="py-2">
                      <button
                        type="button"
                        onClick={() => void onToggleHabitLog(habit.id, selectedYmd)}
                        aria-pressed={done}
                        className="flex w-full items-center gap-2.5 text-left"
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                            done
                              ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                              : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                          }`}
                        >
                          {done && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                        </span>
                        <span
                          className={`truncate text-sm ${
                            done
                              ? 'text-[var(--muted)]'
                              : 'font-medium text-[var(--foreground)]'
                          }`}
                        >
                          {habit.name}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
