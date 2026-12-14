import type { Habit, HabitLog, KnowledgeRecord } from '../types/anotai';
import {
  getTaskEffectiveRange,
  isHabitScheduledOnYmd,
  isTaskActiveOnDate,
  isTaskRecordType,
} from './domain';
import { formatShortDate, parseFlexibleDate, shiftYmd, toYmd } from './format';

export type CalendarRangeMode = '7d' | '14d' | 'month' | 'year';

export type CalendarLayerFilter = 'all' | 'actions' | 'habits' | `habit:${string}`;

export interface MonthGridCell {
  ymd: string;
  day: number;
  inCurrentMonth: boolean;
}

export interface YearMonthBlock {
  year: number;
  monthIndex: number; // 0..11
  label: string;
  shortLabel: string;
  cells: MonthGridCell[];
}

export interface DayActivitySummary {
  ymd: string;
  fixedCommitments: KnowledgeRecord[];
  flexibleActions: KnowledgeRecord[];
  completedActions: KnowledgeRecord[];
  totalActionsCount: number;
  habitsDoneIds: string[];
  habitsTotalCount: number;
  /** Strictly non-punitive visual intensity: 0 = quiet day, 4 = full active day */
  intensity: 0 | 1 | 2 | 3 | 4;
}

export const CALENDAR_WEEKDAYS_SUN = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

const PT_BR_MONTHS_CAP = [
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
] as const;

const PT_BR_MONTHS_SHORT_CAP = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

/** Returns true when a YYYY-MM-DD date falls on Sunday (0) or Saturday (6). */
export function isWeekendYmd(ymd: string): boolean {
  const parsed = parseFlexibleDate(ymd);
  if (!parsed) return false;
  const day = parsed.getDay();
  return day === 0 || day === 6;
}

/** Returns the Sunday (YYYY-MM-DD) starting the week containing `ymd`. */
export function startOfSundayWeekYmd(ymd: string): string {
  const parsed = parseFlexibleDate(ymd) ?? new Date();
  const jsDay = parsed.getDay(); // 0 = Sun, 1 = Mon, ... 6 = Sat
  return shiftYmd(toYmd(parsed), -jsDay);
}

/** Builds `count` (7 or 14) consecutive YYYY-MM-DD dates aligned to Sunday of `anchorYmd`'s week. */
export function buildWeekRangeDays(anchorYmd: string, count: 7 | 14): string[] {
  const start = startOfSundayWeekYmd(anchorYmd);
  const days: string[] = [];
  for (let i = 0; i < count; i += 1) {
    days.push(shiftYmd(start, i));
  }
  return days;
}

/** Builds a Sunday-first calendar grid (35 or 42 cells) for `year` and `monthIndex` (0..11). */
export function buildMonthGrid(year: number, monthIndex: number): MonthGridCell[] {
  const firstDay = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const daysInMonth = new Date(year, monthIndex + 1, 0, 12, 0, 0, 0).getDate();
  const leadingEmpty = firstDay.getDay(); // 0=Sun..6=Sat

  const totalUsed = leadingEmpty + daysInMonth;
  const totalCells = totalUsed <= 35 ? 35 : 42;
  const firstGridYmd = shiftYmd(toYmd(firstDay), -leadingEmpty);

  const cells: MonthGridCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const cellYmd = shiftYmd(firstGridYmd, i);
    const parsed = parseFlexibleDate(cellYmd)!;
    cells.push({
      ymd: cellYmd,
      day: parsed.getDate(),
      inCurrentMonth: parsed.getMonth() === monthIndex && parsed.getFullYear() === year,
    });
  }
  return cells;
}

/** Builds all 12 monthly grids for a given year. */
export function buildYearMonths(year: number): YearMonthBlock[] {
  return PT_BR_MONTHS_CAP.map((label, monthIndex) => ({
    year,
    monthIndex,
    label,
    shortLabel: PT_BR_MONTHS_SHORT_CAP[monthIndex],
    cells: buildMonthGrid(year, monthIndex),
  }));
}

/** Shifts the calendar anchor date backward (-1) or forward (+1) according to the active range mode. */
export function shiftCalendarAnchor(
  anchorYmd: string,
  range: CalendarRangeMode,
  direction: -1 | 1
): string {
  const parsed = parseFlexibleDate(anchorYmd) ?? new Date();
  if (range === '7d') return shiftYmd(toYmd(parsed), direction * 7);
  if (range === '14d') return shiftYmd(toYmd(parsed), direction * 14);
  if (range === 'month') {
    const next = new Date(parsed.getFullYear(), parsed.getMonth() + direction, 1, 12, 0, 0, 0);
    return toYmd(next);
  }
  const nextYear = new Date(parsed.getFullYear() + direction, 0, 1, 12, 0, 0, 0);
  return toYmd(nextYear);
}

/** Formats a calm Portuguese title describing the active range window. */
export function formatCalendarRangeTitle(
  anchorYmd: string,
  range: CalendarRangeMode,
  now: Date = new Date()
): string {
  const parsed = parseFlexibleDate(anchorYmd) ?? now;
  if (range === 'year') {
    return String(parsed.getFullYear());
  }
  if (range === 'month') {
    return `${PT_BR_MONTHS_CAP[parsed.getMonth()]} de ${parsed.getFullYear()}`;
  }
  const days = buildWeekRangeDays(anchorYmd, range === '7d' ? 7 : 14);
  const first = days[0];
  const last = days[days.length - 1];
  return `${formatShortDate(first, now)} – ${formatShortDate(last, now)}`;
}

/** Formats a full Portuguese day caption like "Terça-feira, 08/dez". */
export function formatSelectedDayHeading(ymd: string, now: Date = new Date()): string {
  const parsed = parseFlexibleDate(ymd);
  if (!parsed) return ymd;
  const weekdays = [
    'Domingo',
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
  ];
  return `${weekdays[parsed.getDay()]}, ${formatShortDate(ymd, now)}`;
}

/** Summarizes all scheduled actions, fixed commitments, and habit check-ins for a single day. */
export function summarizeDayActivity(
  ymd: string,
  records: KnowledgeRecord[],
  habits: Habit[],
  habitLogs: HabitLog[],
  filter: CalendarLayerFilter = 'all'
): DayActivitySummary {
  const showActions = filter === 'all' || filter === 'actions';
  const specificHabitId = filter.startsWith('habit:') ? filter.slice('habit:'.length) : null;
  const showHabits = filter === 'all' || filter === 'habits' || specificHabitId !== null;

  const fixedCommitments: KnowledgeRecord[] = [];
  const flexibleActions: KnowledgeRecord[] = [];
  const completedActions: KnowledgeRecord[] = [];

  if (showActions) {
    for (const rec of records) {
      if (rec.archivedAt !== null || rec.status === 'arquivado') continue;
      if (!isTaskRecordType(rec.recordType)) continue;
      if (!isTaskActiveOnDate(rec, ymd)) continue;

      const isFixed =
        !rec.isFlexible && (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime));
      if (rec.status === 'concluido') {
        completedActions.push(rec);
      } else if (isFixed) {
        fixedCommitments.push(rec);
      } else {
        flexibleActions.push(rec);
      }
    }
    fixedCommitments.sort((a, b) =>
      (a.scheduledTime ?? '99:99').localeCompare(b.scheduledTime ?? '99:99')
    );
  }

  const eligibleHabits = showHabits
    ? habits.filter((h) => {
        if (h.archived || h.paused) return false;
        if (!isHabitScheduledOnYmd(h, ymd)) return false;
        if (specificHabitId) return h.id === specificHabitId;
        return true;
      })
    : [];

  const eligibleIds = new Set(eligibleHabits.map((h) => h.id));
  const habitsDoneIds: string[] = [];
  if (showHabits && eligibleIds.size > 0) {
    for (const log of habitLogs) {
      if (log.date === ymd && eligibleIds.has(log.habitId) && !habitsDoneIds.includes(log.habitId)) {
        habitsDoneIds.push(log.habitId);
      }
    }
  }

  const totalActionsCount =
    fixedCommitments.length + flexibleActions.length + completedActions.length;
  const habitsTotalCount = eligibleHabits.length;

  // Non-punitive visual intensity calculation
  let intensity: 0 | 1 | 2 | 3 | 4 = 0;
  if (specificHabitId) {
    intensity = habitsDoneIds.length > 0 ? 4 : 0;
  } else if (filter === 'habits') {
    if (habitsDoneIds.length === 0) intensity = 0;
    else if (habitsTotalCount <= 1) intensity = 4;
    else {
      const ratio = habitsDoneIds.length / habitsTotalCount;
      if (ratio >= 0.99) intensity = 4;
      else if (ratio >= 0.65) intensity = 3;
      else if (ratio >= 0.35) intensity = 2;
      else intensity = 1;
    }
  } else if (filter === 'actions') {
    if (totalActionsCount === 0) intensity = 0;
    else if (totalActionsCount === 1) intensity = 1;
    else if (totalActionsCount === 2) intensity = 2;
    else if (totalActionsCount <= 4) intensity = 3;
    else intensity = 4;
  } else {
    const score = totalActionsCount + habitsDoneIds.length;
    if (score === 0) intensity = 0;
    else if (score === 1) intensity = 1;
    else if (score <= 3) intensity = 2;
    else if (score <= 5) intensity = 3;
    else intensity = 4;
  }

  return {
    ymd,
    fixedCommitments,
    flexibleActions,
    completedActions,
    totalActionsCount,
    habitsDoneIds,
    habitsTotalCount,
    intensity,
  };
}

/** Builds a fast lookup map of DayActivitySummary for a list of YYYY-MM-DD keys. */
export function buildDaySummaryIndex(
  ymds: string[],
  records: KnowledgeRecord[],
  habits: Habit[],
  habitLogs: HabitLog[],
  filter: CalendarLayerFilter = 'all'
): Map<string, DayActivitySummary> {
  const showActions = filter === 'all' || filter === 'actions';
  const specificHabitId = filter.startsWith('habit:') ? filter.slice('habit:'.length) : null;
  const showHabits = filter === 'all' || filter === 'habits' || specificHabitId !== null;

  const recordsByDate = new Map<string, KnowledgeRecord[]>();
  if (showActions) {
    for (const rec of records) {
      if (rec.archivedAt !== null || rec.status === 'arquivado') continue;
      if (!isTaskRecordType(rec.recordType)) continue;
      const range = getTaskEffectiveRange(rec);
      if (!range) continue;
      for (const ymd of ymds) {
        if (ymd >= range.start && ymd <= range.end) {
          const list = recordsByDate.get(ymd);
          if (list) list.push(rec);
          else recordsByDate.set(ymd, [rec]);
        }
      }
    }
  }

  const eligibleHabits = showHabits
    ? habits.filter((h) => {
        if (h.archived || h.paused) return false;
        if (specificHabitId) return h.id === specificHabitId;
        return true;
      })
    : [];
  const eligibleIds = new Set(eligibleHabits.map((h) => h.id));

  const logsByDate = new Map<string, HabitLog[]>();
  if (showHabits && eligibleIds.size > 0) {
    for (const log of habitLogs) {
      if (!eligibleIds.has(log.habitId)) continue;
      const list = logsByDate.get(log.date);
      if (list) list.push(log);
      else logsByDate.set(log.date, [log]);
    }
  }

  const map = new Map<string, DayActivitySummary>();
  for (const ymd of ymds) {
    map.set(
      ymd,
      summarizeDayActivity(
        ymd,
        recordsByDate.get(ymd) ?? [],
        eligibleHabits,
        logsByDate.get(ymd) ?? [],
        filter
      )
    );
  }
  return map;
}
