const PT_BR_MONTHS_SHORT = [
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
] as const;

const PT_BR_WEEKDAYS_LONG = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

const PT_BR_WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 9)}`;
}

/**
 * Parses an ISO timestamp or YYYY-MM-DD date string safely without shifting
 * pure calendar dates backward in negative UTC offsets.
 */
export function parseFlexibleDate(value: string): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const localDate = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (
      localDate.getFullYear() !== year ||
      localDate.getMonth() !== month - 1 ||
      localDate.getDate() !== day
    ) {
      return null;
    }
    return localDate;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

const PT_BR_MONTHS_LONG = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

/**
 * Formats a date as `dd/mmm` (e.g. `07/dez`).
 * If the date is more than 3 calendar months away (past or future) from `now`,
 * formats as `dd/mm/aa` (e.g. `18/06/26`, `30/06/27`).
 */
export function formatShortDate(isoOrYmd: string, now: Date = new Date()): string {
  const date = parseFlexibleDate(isoOrYmd);
  if (!date) return '—';

  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const mmm = PT_BR_MONTHS_SHORT[date.getMonth()];
  const yy = String(date.getFullYear()).slice(-2);

  const dateDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
  const threeMonthsAhead = new Date(now.getFullYear(), now.getMonth() + 3, now.getDate());

  if (dateDay < threeMonthsAgo || dateDay > threeMonthsAhead) {
    return `${dd}/${mm}/${yy}`;
  }
  return `${dd}/${mmm}`;
}

export function formatDateTime(iso: string, now: Date = new Date()): string {
  const date = parseFlexibleDate(iso);
  if (!date) return '—';
  const datePart = formatShortDate(iso, now);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${datePart} · ${hh}:${mm}`;
}

export function formatTodayLong(now: Date = new Date()): string {
  const weekday = PT_BR_WEEKDAYS_LONG[now.getDay()];
  const day = now.getDate();
  const month = PT_BR_MONTHS_LONG[now.getMonth()];
  const year = now.getFullYear();
  return `${weekday}, ${day} de ${month} de ${year}`;
}

export function toYmd(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftYmd(baseYmd: string, deltaDays: number): string {
  const parsed = parseFlexibleDate(baseYmd) ?? new Date();
  const next = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() + deltaDays, 12);
  return toYmd(next);
}

export function getWeekdayShort(ymd: string): string {
  const parsed = parseFlexibleDate(ymd);
  if (!parsed) return '';
  return PT_BR_WEEKDAYS_SHORT[parsed.getDay()];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
