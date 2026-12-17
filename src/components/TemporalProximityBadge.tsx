import React from 'react';
import { getTemporalProximity, type TemporalProximityTone } from '../utils/temporalProximity';

const BADGE_TONE_CLASSES: Record<TemporalProximityTone, string> = {
  overdue:
    'border-[var(--status-alert)]/30 bg-[var(--status-alert-soft)] text-[var(--status-alert)]',
  today: 'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]',
  tomorrow:
    'border-[var(--status-warn)]/30 bg-[var(--status-warn-soft)] text-[var(--status-warn)]',
  soon: 'border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--foreground)]',
  upcoming: '',
};

export interface TemporalProximityBadgeProps {
  targetYmd: string | null | undefined;
  todayYmd?: string;
  time?: string | null;
  /** When true (e.g., completed task or paid bill), renders only the discrete dd/mmm date without alert badges. */
  mutedOnly?: boolean;
  /** Optional fallback text when targetYmd is null/empty (e.g., "Sem data"). */
  emptyLabel?: string;
  className?: string;
}

export const TemporalProximityBadge: React.FC<TemporalProximityBadgeProps> = ({
  targetYmd,
  todayYmd,
  time,
  mutedOnly = false,
  emptyLabel,
  className = '',
}) => {
  const info = getTemporalProximity(targetYmd, todayYmd);

  if (!info) {
    if (!emptyLabel) return null;
    return (
      <span className={`font-mono-tabular text-xs text-[var(--muted-soft)] tabular-nums ${className}`}>
        {emptyLabel}
      </span>
    );
  }

  if (mutedOnly || !info.label) {
    return (
      <span className={`font-mono-tabular text-xs text-[var(--muted-soft)] tabular-nums ${className}`}>
        {info.shortDate}
        {time ? ` · ${time}` : ''}
      </span>
    );
  }

  const soonUrgentClass =
    info.tone === 'soon' && info.diffDays <= 2
      ? 'border-[var(--status-warn)]/30 bg-[var(--status-warn-soft)] text-[var(--status-warn)]'
      : BADGE_TONE_CLASSES[info.tone];

  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 tabular-nums ${className}`}>
      <span
        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-tight ${soonUrgentClass}`}
      >
        {info.label}
      </span>
      <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
        {info.shortDate}
        {time ? ` · ${time}` : ''}
      </span>
    </span>
  );
};
