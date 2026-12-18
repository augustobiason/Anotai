import type { KnowledgeRecord } from '../types/anotai';
import { partitionRoutineItems } from './domain';
import { shiftYmd } from './format';

/**
 * Returns pending Inbox records (`recordType === 'entrada'`, non-deleted, non-archived)
 * sorted newest-first for focused one-at-a-time triage.
 */
export function getPendingInboxQueue(records: KnowledgeRecord[]): KnowledgeRecord[] {
  return records
    .filter(
      (r) =>
        !r.deletedAt &&
        r.recordType === 'entrada' &&
        r.status !== 'arquivado' &&
        r.archivedAt === null
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Computes the ordered priority queue for "Foco Agora":
 * 1. Fixed commitments / timed tasks for today
 * 2. Flexible tasks scheduled for today (favorites & manual order first)
 * 3. Carryover tasks from recent days
 * 4. Unscheduled active tasks (favorites & manual order first)
 * 5. Upcoming scheduled tasks
 */
export function buildFocusTaskQueue(
  records: KnowledgeRecord[],
  todayYmd: string
): KnowledgeRecord[] {
  const activeOnly = records.filter(
    (r) => !r.deletedAt && r.status === 'ativo' && r.archivedAt === null
  );
  const {
    fixedToday,
    flexibleToday,
    carryoverFlexible,
    unscheduledFlexible,
    upcoming,
  } = partitionRoutineItems(activeOnly, todayYmd);

  const sortUnscheduled = [...unscheduledFlexible].sort((a, b) => {
    const favA = a.isFavorite ? 1 : 0;
    const favB = b.isFavorite ? 1 : 0;
    if (favA !== favB) return favB - favA;
    const oa = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
    const ob = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return a.createdAt.localeCompare(b.createdAt);
  });

  return [
    ...fixedToday,
    ...flexibleToday,
    ...carryoverFlexible,
    ...sortUnscheduled,
    ...upcoming,
  ];
}

/**
 * Formats seconds as MM:SS with zero-padding for tabular timer display.
 */
export function formatTimerClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(clamped / 60)).padStart(2, '0');
  const ss = String(clamped % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * Returns quick scheduling dates relative to todayYmd:
 * - tomorrowYmd: +1 day
 * - nextWeekYmd: +7 days
 */
export function getQuickScheduleDates(todayYmd: string): {
  tomorrowYmd: string;
  nextWeekYmd: string;
} {
  return {
    tomorrowYmd: shiftYmd(todayYmd, 1),
    nextWeekYmd: shiftYmd(todayYmd, 7),
  };
}
