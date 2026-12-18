import { formatShortDate, toYmd } from './format';

export type TemporalProximityTone = 'overdue' | 'today' | 'tomorrow' | 'soon' | 'upcoming';

export interface TemporalProximityInfo {
  targetYmd: string;
  diffDays: number;
  label: string | null;
  shortDate: string;
  tone: TemporalProximityTone;
  isUrgentOrOverdue: boolean;
}

function parseYmdToUtcDays(ymd: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || !month || !day) return null;
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/**
 * Computes human-friendly temporal proximity labels ("Hoje", "Amanhã", "Em 2 dias",
 * "Atrasado há X dias") alongside a compact dd/mmm date string.
 */
export function getTemporalProximity(
  targetYmd: string | null | undefined,
  todayYmd?: string,
  now: Date = new Date(),
  maxUpcomingBadgeDays = 3,
  options?: { todayLabel?: 'Hoje' | 'Vence hoje' }
): TemporalProximityInfo | null {
  if (!targetYmd) return null;
  const cleanTarget = targetYmd.trim().slice(0, 10);
  const targetDays = parseYmdToUtcDays(cleanTarget);
  if (targetDays === null) return null;

  const resolvedTodayYmd = todayYmd ? todayYmd.trim().slice(0, 10) : toYmd(now);
  const todayDays = parseYmdToUtcDays(resolvedTodayYmd);
  if (todayDays === null) return null;

  const diffDays = targetDays - todayDays;
  const shortDate = formatShortDate(cleanTarget, now);

  if (diffDays < 0) {
    const overdue = Math.abs(diffDays);
    return {
      targetYmd: cleanTarget,
      diffDays,
      label: overdue === 1 ? 'Atrasado há 1 dia' : `Atrasado há ${overdue} dias`,
      shortDate,
      tone: 'overdue',
      isUrgentOrOverdue: true,
    };
  }

  if (diffDays === 0) {
    return {
      targetYmd: cleanTarget,
      diffDays: 0,
      label: options?.todayLabel ?? 'Hoje',
      shortDate,
      tone: 'today',
      isUrgentOrOverdue: true,
    };
  }

  if (diffDays === 1) {
    return {
      targetYmd: cleanTarget,
      diffDays: 1,
      label: 'Amanhã',
      shortDate,
      tone: 'tomorrow',
      isUrgentOrOverdue: true,
    };
  }

  if (diffDays <= maxUpcomingBadgeDays) {
    return {
      targetYmd: cleanTarget,
      diffDays,
      label: `Em ${diffDays} dias`,
      shortDate,
      tone: 'soon',
      isUrgentOrOverdue: true,
    };
  }

  return {
    targetYmd: cleanTarget,
    diffDays,
    label: null,
    shortDate,
    tone: 'upcoming',
    isUrgentOrOverdue: false,
  };
}

/**
 * Resolves the relevant target YYYY-MM-DD date for a task record, accounting for
 * dueDate, scheduledDate, and multi-day start/end spans.
 */
export function resolveTaskProximityYmd(
  rec: {
    dueDate?: string | null;
    scheduledDate?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  },
  todayYmd: string = toYmd()
): string | null {
  if (rec.dueDate && rec.dueDate.length >= 10) {
    return rec.dueDate.slice(0, 10);
  }
  const s = rec.startDate && rec.startDate.length >= 10 ? rec.startDate.slice(0, 10) : null;
  const e = rec.endDate && rec.endDate.length >= 10 ? rec.endDate.slice(0, 10) : null;
  const sched =
    rec.scheduledDate && rec.scheduledDate.length >= 10 ? rec.scheduledDate.slice(0, 10) : null;

  if (s && e) {
    const start = s <= e ? s : e;
    const end = s <= e ? e : s;
    return todayYmd < start ? start : end;
  }
  if (s && !e) {
    if (sched && sched > s) return todayYmd < s ? s : sched;
    return s;
  }
  if (!s && e) {
    if (sched && sched <= e) return todayYmd < sched ? sched : e;
    return e;
  }
  return sched;
}
