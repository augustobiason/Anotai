import type { KnowledgeRecord } from '../types/anotai';
import { isSafeUrl } from './domain';

export interface GoogleCalendarListItem {
  id: string;
  summary: string;
  summaryOverride?: string;
  description?: string;
  backgroundColor?: string;
  foregroundColor?: string;
  accessRole: 'freeBusyReader' | 'reader' | 'writer' | 'owner' | string;
  primary?: boolean;
  selected?: boolean;
  hidden?: boolean;
}

export interface GoogleCalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  status?: string;
  etag?: string;
  updated?: string;
  calendarId?: string;
  calendarSummary?: string;
  calendarBackgroundColor?: string;
  start: {
    date?: string; // YYYY-MM-DD (all-day)
    dateTime?: string; // RFC3339
    timeZone?: string;
  };
  end: {
    date?: string;
    dateTime?: string;
    timeZone?: string;
  };
}

export interface ParsedCalendarTiming {
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string | null; // HH:MM
  endTime: string | null; // HH:MM
  allDay: boolean;
}

export interface CalendarSyncConflict {
  hasConflict: boolean;
  changedFields: Array<'title' | 'date' | 'time'>;
  localDate: string | null;
  localTime: string | null;
  remoteDate: string;
  remoteTime: string | null;
}

export interface ExtractedDateHit {
  ymd: string; // YYYY-MM-DD
  matchedText: string;
}

export interface GmailPayloadPart {
  mimeType?: string;
  body?: {
    data?: string;
    size?: number;
  };
  parts?: GmailPayloadPart[];
}

export interface GmailMessageHeader {
  name: string;
  value: string;
}

export interface GmailMessageRaw {
  id: string;
  threadId?: string;
  snippet?: string;
  internalDate?: string;
  labelIds?: string[];
  payload?: GmailPayloadPart & {
    headers?: GmailMessageHeader[];
  };
}

export interface GmailMessageParsed {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  dateIso: string;
  snippet: string;
  bodyText: string;
  webUrl: string;
  extractedDates: ExtractedDateHit[];
}

const PT_MONTH_MAP: Record<string, number> = {
  jan: 1,
  janeiro: 1,
  fev: 2,
  fevereiro: 2,
  mar: 3,
  marco: 3,
  abr: 4,
  abril: 4,
  mai: 5,
  maio: 5,
  jun: 6,
  junho: 6,
  jul: 7,
  julho: 7,
  ago: 8,
  agosto: 8,
  set: 9,
  setembro: 9,
  out: 10,
  outubro: 10,
  nov: 11,
  novembro: 11,
  dez: 12,
  dezembro: 12,
};

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function toValidYmd(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const probe = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/**
 * Extracts deduplicated valid YYYY-MM-DD dates from Portuguese email or note text.
 * Supports: dd/mm/aaaa, dd/mm/aa, dd/mm, dd de <mês> [de aaaa], and YYYY-MM-DD.
 */
export function extractDatesFromPortugueseText(
  text: string,
  refYear: number = new Date().getFullYear()
): ExtractedDateHit[] {
  if (!text || !text.trim()) return [];
  const seen = new Set<string>();
  const hits: ExtractedDateHit[] = [];

  const pushHit = (ymd: string | null, matchedText: string) => {
    if (!ymd || seen.has(ymd)) return;
    seen.add(ymd);
    hits.push({ ymd, matchedText: matchedText.trim() });
  };

  // 1. ISO YYYY-MM-DD
  const isoRegex = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
  for (const m of text.matchAll(isoRegex)) {
    pushHit(toValidYmd(Number(m[1]), Number(m[2]), Number(m[3])), m[0]);
  }

  // 2. dd/mm/aaaa or dd/mm/aa
  const fullSlashRegex = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/g;
  for (const m of text.matchAll(fullSlashRegex)) {
    const rawYear = Number(m[3]);
    const year = m[3].length === 2 ? 2000 + rawYear : rawYear;
    pushHit(toValidYmd(year, Number(m[2]), Number(m[1])), m[0]);
  }

  // 3. dd de <mês pt-BR> [de aaaa]
  const normalized = stripAccents(text);
  const ptLongRegex =
    /\b(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)(?:\s+de\s+(20\d{2}))?\b/gi;
  for (const m of normalized.matchAll(ptLongRegex)) {
    const month = PT_MONTH_MAP[m[2].toLowerCase()];
    const year = m[3] ? Number(m[3]) : refYear;
    if (month) {
      pushHit(toValidYmd(year, month, Number(m[1])), m[0]);
    }
  }

  // 4. Short dd/mm (not preceded or followed by /digit to avoid matching fullSlashRegex)
  const shortSlashRegex = /(?<!\/\d{0,4})\b(\d{1,2})\/(\d{1,2})\b(?!\/\d)/g;
  for (const m of text.matchAll(shortSlashRegex)) {
    pushHit(toValidYmd(refYear, Number(m[2]), Number(m[1])), m[0]);
  }

  return hits.sort((a, b) => a.ymd.localeCompare(b.ymd));
}

/**
 * Decodes Gmail URL-safe base64 payload data safely into UTF-8 text.
 */
export function decodeBase64UrlUtf8(input: string): string {
  if (!input) return '';
  const standard = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (standard.length % 4)) % 4;
  const padded = standard + '='.repeat(padLen);

  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf-8');
  } catch {
    return '';
  }
}

/**
 * Strips HTML markup into clean plain text without touching the DOM (XSS-safe).
 */
export function stripHtmlToPlainText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function extractGmailBodyText(payload?: GmailPayloadPart): string {
  if (!payload) return '';
  let plainFound = '';
  let htmlFound = '';

  const walk = (part: GmailPayloadPart) => {
    const mime = (part.mimeType ?? '').toLowerCase();
    if (mime === 'text/plain' && part.body?.data && !plainFound) {
      plainFound = decodeBase64UrlUtf8(part.body.data).trim();
    } else if (mime === 'text/html' && part.body?.data && !htmlFound) {
      htmlFound = stripHtmlToPlainText(decodeBase64UrlUtf8(part.body.data));
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  };

  walk(payload);

  if (plainFound) return plainFound;
  if (htmlFound) return htmlFound;
  if (payload.body?.data) {
    return decodeBase64UrlUtf8(payload.body.data).trim();
  }
  return '';
}

export function buildGmailWebUrl(messageId: string): string {
  const safeId = encodeURIComponent(messageId.trim());
  return `https://mail.google.com/mail/u/0/#all/${safeId}`;
}

export function parseGmailMessage(
  raw: GmailMessageRaw,
  refYear: number = new Date().getFullYear()
): GmailMessageParsed {
  const headers = raw.payload?.headers ?? [];
  const getHeader = (name: string): string => {
    const found = headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
    return found?.value?.trim() ?? '';
  };

  const subject = getHeader('Subject') || '(Sem assunto)';
  const from = getHeader('From') || 'Remetente desconhecido';
  const rawDate = getHeader('Date');
  let dateIso = new Date().toISOString();
  if (raw.internalDate && /^\d+$/.test(raw.internalDate)) {
    const ms = Number(raw.internalDate);
    if (Number.isFinite(ms)) dateIso = new Date(ms).toISOString();
  } else if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) dateIso = parsed.toISOString();
  }

  const snippet = (raw.snippet ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();

  const bodyText = extractGmailBodyText(raw.payload) || snippet;
  const emailYear = new Date(dateIso).getFullYear() || refYear;
  const extractedDates = extractDatesFromPortugueseText(`${subject}\n${bodyText}`, emailYear);

  return {
    id: raw.id,
    threadId: raw.threadId || raw.id,
    subject,
    from,
    dateIso,
    snippet,
    bodyText,
    webUrl: buildGmailWebUrl(raw.id),
    extractedDates,
  };
}

export function parseGoogleCalendarTiming(event: GoogleCalendarEventItem): ParsedCalendarTiming {
  if (event.start.date) {
    return {
      scheduledDate: event.start.date.slice(0, 10),
      scheduledTime: null,
      endTime: null,
      allDay: true,
    };
  }
  const startDt = event.start.dateTime ? new Date(event.start.dateTime) : new Date();
  const endDt = event.end.dateTime ? new Date(event.end.dateTime) : null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const scheduledDate = `${startDt.getFullYear()}-${pad(startDt.getMonth() + 1)}-${pad(
    startDt.getDate()
  )}`;
  const scheduledTime = `${pad(startDt.getHours())}:${pad(startDt.getMinutes())}`;
  const endTime = endDt && !Number.isNaN(endDt.getTime())
    ? `${pad(endDt.getHours())}:${pad(endDt.getMinutes())}`
    : null;
  return {
    scheduledDate,
    scheduledTime,
    endTime,
    allDay: false,
  };
}

/**
 * Privacy guard: sensitive/locked vault records must NEVER be exported to external Google Calendar.
 */
export function isCalendarExportBlocked(record: Pick<KnowledgeRecord, 'privacyLevel' | 'isLocked'>): boolean {
  return record.privacyLevel === 'sensivel' || Boolean(record.isLocked);
}

/**
 * Compares a local linked commitment with its Google Calendar event without silent overwrite.
 */
export function detectCalendarConflicts(
  localRecord: Pick<KnowledgeRecord, 'title' | 'scheduledDate' | 'scheduledTime'>,
  remoteEvent: GoogleCalendarEventItem
): CalendarSyncConflict {
  const remoteTiming = parseGoogleCalendarTiming(remoteEvent);
  const changedFields: Array<'title' | 'date' | 'time'> = [];

  if (localRecord.title.trim() !== (remoteEvent.summary || '').trim()) {
    changedFields.push('title');
  }
  if ((localRecord.scheduledDate ?? null) !== remoteTiming.scheduledDate) {
    changedFields.push('date');
  }
  if ((localRecord.scheduledTime ?? null) !== remoteTiming.scheduledTime) {
    changedFields.push('time');
  }

  return {
    hasConflict: changedFields.length > 0,
    changedFields,
    localDate: localRecord.scheduledDate ?? null,
    localTime: localRecord.scheduledTime ?? null,
    remoteDate: remoteTiming.scheduledDate,
    remoteTime: remoteTiming.scheduledTime,
  };
}

function addOneDayYmd(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1, 12);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface CalendarEventWritePayload {
  summary: string;
  description?: string;
  start: { date?: string; dateTime?: string; timeZone?: string };
  end: { date?: string; dateTime?: string; timeZone?: string };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

/**
 * Builds a Google Calendar v3 event payload from a local Anotaí commitment record.
 */
export function buildGoogleCalendarEventPayload(
  record: Pick<KnowledgeRecord, 'title' | 'content' | 'scheduledDate' | 'scheduledTime'>,
  durationMinutes = 60,
  timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo'
): CalendarEventWritePayload {
  const dateYmd = record.scheduledDate || new Date().toISOString().slice(0, 10);
  const summary = record.title.trim() || 'Compromisso Anotaí';
  const description = record.content.trim()
    ? `${record.content.trim()}\n\nSincronizado manualmente a partir do Anotaí.`
    : 'Sincronizado manualmente a partir do Anotaí.';

  const timeMatch = record.scheduledTime ? /^(\d{2}):(\d{2})$/.exec(record.scheduledTime.trim()) : null;
  if (!timeMatch) {
    return {
      summary,
      description,
      start: { date: dateYmd },
      end: { date: addOneDayYmd(dateYmd) },
    };
  }

  const [year, month, day] = dateYmd.split('-').map(Number);
  const startDate = new Date(year, month - 1, day, Number(timeMatch[1]), Number(timeMatch[2]), 0);
  const endDate = new Date(startDate.getTime() + Math.max(15, durationMinutes) * 60_000);

  return {
    summary,
    description,
    start: { dateTime: startDate.toISOString(), timeZone },
    end: { dateTime: endDate.toISOString(), timeZone },
  };
}

export function buildCalendarDateRange(
  baseYmd: string,
  pastDays = 7,
  futureDays = 30
): { timeMin: string; timeMax: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseYmd);
  const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0) : new Date();
  const min = new Date(base.getFullYear(), base.getMonth(), base.getDate() - pastDays, 0, 0, 0);
  const max = new Date(base.getFullYear(), base.getMonth(), base.getDate() + futureDays, 23, 59, 59);
  return {
    timeMin: min.toISOString(),
    timeMax: max.toISOString(),
  };
}

export function formatDriveMimeLabel(mimeType?: string): string {
  if (!mimeType) return 'Arquivo do Drive';
  const lower = mimeType.toLowerCase();
  if (lower === 'application/vnd.google-apps.folder') return 'Pasta';
  if (lower === 'application/vnd.google-apps.document') return 'Documento Google';
  if (lower === 'application/vnd.google-apps.spreadsheet') return 'Planilha Google';
  if (lower === 'application/vnd.google-apps.presentation') return 'Apresentação Google';
  if (lower === 'application/vnd.google-apps.form') return 'Formulário Google';
  if (lower === 'application/pdf') return 'PDF';
  if (lower.startsWith('image/')) return 'Imagem';
  if (lower.startsWith('audio/')) return 'Áudio';
  if (lower.startsWith('video/')) return 'Vídeo';
  if (lower.includes('word') || lower.includes('opendocument.text')) return 'Documento';
  if (lower.includes('sheet') || lower.includes('excel') || lower === 'text/csv') return 'Planilha';
  return 'Arquivo';
}

export function sanitizeExternalUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  return isSafeUrl(trimmed) ? trimmed : undefined;
}

export function formatCalendarAccessRole(accessRole?: string): string {
  switch (accessRole) {
    case 'owner':
      return 'Proprietário';
    case 'writer':
      return 'Editor';
    case 'reader':
      return 'Leitura';
    case 'freeBusyReader':
      return 'Disponibilidade';
    default:
      return 'Acesso';
  }
}

export function resolveSelectedCalendarIds(
  calendars: GoogleCalendarListItem[],
  savedIds?: string[] | null
): string[] {
  if (calendars.length === 0) return [];
  const validSet = new Set(calendars.map((c) => c.id));

  if (Array.isArray(savedIds)) {
    const kept = savedIds.filter((id) => validSet.has(id));
    if (kept.length > 0 || savedIds.length === 0) {
      return Array.from(new Set(kept));
    }
  }

  const defaults = calendars
    .filter((c) => c.primary || c.selected)
    .map((c) => c.id);
  if (defaults.length > 0) return Array.from(new Set(defaults));

  const primary = calendars.find((c) => c.primary);
  return [primary ? primary.id : calendars[0].id];
}

export function sortAndUnifyCalendarEvents(
  events: GoogleCalendarEventItem[]
): GoogleCalendarEventItem[] {
  const deduped = new Map<string, GoogleCalendarEventItem>();
  for (const ev of events) {
    if (ev.status === 'cancelled') continue;
    const key = `${ev.calendarId ?? 'primary'}::${ev.id}`;
    if (!deduped.has(key)) {
      deduped.set(key, ev);
    }
  }
  return Array.from(deduped.values()).sort((a, b) => {
    const startA = a.start.dateTime || a.start.date || '';
    const startB = b.start.dateTime || b.start.date || '';
    if (startA !== startB) return startA.localeCompare(startB);
    return (a.summary || '').localeCompare(b.summary || '', 'pt-BR');
  });
}
