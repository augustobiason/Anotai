import {
  findOrCreateDriveFolder,
  listDriveFilesInFolder,
  uploadFileToDriveFolder,
  type DriveFileSummary,
  type DriveFolderRef,
} from '../../../services/googleWorkspaceApi';
import type { CalendarEventWritePayload, GoogleCalendarEventItem } from '../../../utils/googleWorkspace';
import { parseGoogleCalendarTiming } from '../../../utils/googleWorkspace';
import type {
  BankFormat,
  ConfigStoreMap,
  ThemePreference,
  Transaction,
} from '../types/finance';
import type { SubItem } from '../utils/analytics';
import { brl, stamp } from '../utils/format';
import {
  buildBackupJsonString,
  buildCsvBlob,
  buildXlsxBlob,
  parseBackupText,
  type ParsedBackupPayload,
} from '../utils/exporters';
import {
  bankFromOrg,
  decodeBuf,
  extractPdfLines,
  parseOFX,
  parseSantanderPDF,
  type ParsedRow,
} from '../utils/parsers';
import {
  parseTabularFileBuffer,
  type TabularSource,
} from '../utils/tabularImport';

export const FINANCE_DRIVE_FOLDER_NAME = 'Anotaí — Financeiro';

export type ParsedDriveFinanceResult =
  | {
      kind: 'backup';
      fileName: string;
      parsed: ParsedBackupPayload;
    }
  | {
      kind: 'statement';
      fileName: string;
      fileKind: string;
      bank: string;
      rows: ParsedRow[];
    }
  | {
      kind: 'tabular';
      fileName: string;
      tabular: TabularSource;
    };

export function parseDriveFinanceBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType: string
): Promise<ParsedDriveFinanceResult> {
  return (async () => {
    const lower = fileName.toLowerCase();
    const isPdf = lower.endsWith('.pdf') || mimeType === 'application/pdf';

    if (isPdf) {
      const lines = await extractPdfLines(buffer);
      const res = parseSantanderPDF(lines, fileName);
      return {
        kind: 'statement',
        fileName,
        fileKind: res.kind || 'PDF',
        bank: res.bank,
        rows: res.rows,
      };
    }

    if (
      lower.endsWith('.xlsx') ||
      lower.endsWith('.xls') ||
      lower.endsWith('.ods') ||
      mimeType.includes('spreadsheetml') ||
      mimeType.includes('ms-excel')
    ) {
      const tabular = await parseTabularFileBuffer(buffer, fileName, mimeType);
      return {
        kind: 'tabular',
        fileName,
        tabular,
      };
    }

    const text = decodeBuf(buffer);
    const trimmed = text.trim();

    if (
      lower.endsWith('.json') ||
      mimeType === 'application/json' ||
      (trimmed.startsWith('{') && trimmed.includes('"lancamentos"'))
    ) {
      const parsed = parseBackupText(text);
      return {
        kind: 'backup',
        fileName,
        parsed,
      };
    }

    if (lower.endsWith('.ofx') || /<OFX>/i.test(text)) {
      const res = parseOFX(text);
      return {
        kind: 'statement',
        fileName,
        fileKind: 'OFX',
        bank: bankFromOrg(res.org, fileName),
        rows: res.rows,
      };
    }

    const tabular = await parseTabularFileBuffer(buffer, fileName, mimeType);
    return {
      kind: 'tabular',
      fileName,
      tabular,
    };
  })();
}

async function resolveFinanceDriveFolder(
  accessToken: string,
  knownFolderId?: string
): Promise<DriveFolderRef> {
  if (knownFolderId) {
    try {
      // Verify the cached folder still exists and is accessible; otherwise recreate/find
      await listDriveFilesInFolder(accessToken, knownFolderId, 1);
      return { id: knownFolderId, name: FINANCE_DRIVE_FOLDER_NAME };
    } catch {
      // fall through to findOrCreateDriveFolder
    }
  }
  return findOrCreateDriveFolder(accessToken, FINANCE_DRIVE_FOLDER_NAME);
}

export async function uploadFinanceBackupToDrive(
  accessToken: string,
  params: {
    rows: Transaction[];
    configs: ConfigStoreMap;
    theme: ThemePreference;
    knownFolderId?: string;
  }
): Promise<{ folder: DriveFolderRef; file: DriveFileSummary; uploadedAt: string }> {
  const folder = await resolveFinanceDriveFolder(accessToken, params.knownFolderId);
  const json = buildBackupJsonString(params.rows, params.configs, params.theme);
  const fileName = `anotai-financeiro-backup-${stamp()}.json`;
  const file = await uploadFileToDriveFolder(accessToken, {
    name: fileName,
    mimeType: 'application/json',
    content: json,
    folderId: folder.id,
  });
  return {
    folder,
    file,
    uploadedAt: new Date().toISOString(),
  };
}

export async function uploadFinanceReportToDrive(
  accessToken: string,
  params: {
    rows: Transaction[];
    format: 'csv' | 'xlsx';
    periodLabel?: string;
    knownFolderId?: string;
  }
): Promise<{ folder: DriveFolderRef; file: DriveFileSummary }> {
  const folder = await resolveFinanceDriveFolder(accessToken, params.knownFolderId);
  const cleanLabel = (params.periodLabel || stamp())
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  const isXlsx = params.format === 'xlsx';
  const blob = isXlsx ? buildXlsxBlob(params.rows) : buildCsvBlob(params.rows);
  const fileName = `anotai-financeiro-relatorio-${cleanLabel || stamp()}.${isXlsx ? 'xlsx' : 'csv'}`;
  const mimeType = isXlsx
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'text/csv';

  const file = await uploadFileToDriveFolder(accessToken, {
    name: fileName,
    mimeType,
    content: blob,
    folderId: folder.id,
  });
  return { folder, file };
}

export async function listFinanceDriveFolderFiles(
  accessToken: string,
  knownFolderId?: string
): Promise<{ folder: DriveFolderRef; files: DriveFileSummary[] }> {
  const folder = await resolveFinanceDriveFolder(accessToken, knownFolderId);
  const files = await listDriveFilesInFolder(accessToken, folder.id, 15);
  return { folder, files };
}

// ---------------------------------------------------------------------------
// Google Calendar Billing & Card Cycle Helpers
// ---------------------------------------------------------------------------

export interface BillingCalendarCandidate {
  syncKey: string;
  kind: 'card_closing' | 'card_due' | 'subscription_due';
  title: string;
  ymd: string;
  amount: number | null;
  note: string;
  selected: boolean;
  existingEventId?: string;
  lastSyncedAt?: string;
}

function clampDayToMonth(ym: string, day: number): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(y, m, 0).getDate();
  const safeDay = Math.max(1, Math.min(lastDay, Math.round(day)));
  return `${yStr}-${mStr}-${String(safeDay).padStart(2, '0')}`;
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function buildBillingSyncCandidates(params: {
  ym: string;
  formats: BankFormat[];
  subs: SubItem[];
  subDueDays?: Record<string, number>;
  existingCalendarRefs?: Record<string, { eventId: string; syncedAt: string; ym: string }>;
}): BillingCalendarCandidate[] {
  const { ym, formats, subs, subDueDays = {}, existingCalendarRefs = {} } = params;
  const candidates: BillingCalendarCandidate[] = [];

  for (const fmt of formats) {
    if (typeof fmt.closingDay === 'number' && fmt.closingDay >= 1 && fmt.closingDay <= 31) {
      const syncKey = `card_close:${fmt.id}:${ym}`;
      const existing = existingCalendarRefs[syncKey];
      candidates.push({
        syncKey,
        kind: 'card_closing',
        title: `Fechamento fatura · ${fmt.name}`,
        ymd: clampDayToMonth(ym, fmt.closingDay),
        amount: null,
        note: `Fechamento previsto do ciclo de ${fmt.name} (Anotaí Financeiro).`,
        selected: !existing,
        existingEventId: existing?.eventId,
        lastSyncedAt: existing?.syncedAt,
      });
    }
    if (typeof fmt.dueDay === 'number' && fmt.dueDay >= 1 && fmt.dueDay <= 31) {
      const syncKey = `card_due:${fmt.id}:${ym}`;
      const existing = existingCalendarRefs[syncKey];
      candidates.push({
        syncKey,
        kind: 'card_due',
        title: `Vencimento fatura · ${fmt.name}`,
        ymd: clampDayToMonth(ym, fmt.dueDay),
        amount: null,
        note: `Vencimento da fatura do cartão/conta ${fmt.name} (Anotaí Financeiro).`,
        selected: !existing,
        existingEventId: existing?.eventId,
        lastSyncedAt: existing?.syncedAt,
      });
    }
  }

  for (const sub of subs) {
    const effectiveDay = subDueDays[sub.k] ?? sub.day;
    if (!effectiveDay || effectiveDay < 1 || effectiveDay > 31) continue;
    const syncKey = `sub_due:${sub.k}:${ym}`;
    const existing = existingCalendarRefs[syncKey];
    candidates.push({
      syncKey,
      kind: 'subscription_due',
      title: `Vencimento · ${sub.name} (${brl(sub.habit)})`,
      ymd: clampDayToMonth(ym, effectiveDay),
      amount: sub.habit,
      note: `Conta fixa/assinatura estimada em ${brl(sub.habit)} · cobrança prevista dia ${effectiveDay} (Anotaí Financeiro).`,
      selected: !existing,
      existingEventId: existing?.eventId,
      lastSyncedAt: existing?.syncedAt,
    });
  }

  return candidates.sort((a, b) => a.ymd.localeCompare(b.ymd));
}

export function buildBillingCalendarPayload(
  candidate: BillingCalendarCandidate
): CalendarEventWritePayload {
  return {
    summary: candidate.title.trim(),
    description: candidate.note.trim(),
    start: { date: candidate.ymd },
    end: { date: addDaysYmd(candidate.ymd, 1) },
    extendedProperties: {
      private: {
        anotaiSource: 'anotai-financeiro',
        anotaiFinanceKey: candidate.syncKey,
      },
    },
  };
}

export interface CalendarMonetaryCandidate {
  eventId: string;
  date: string;
  desc: string;
  amount: number;
  snippet: string;
  calendarSummary?: string;
}

const BRL_AMOUNT_RE = /(?:R\$\s*|BRL\s*)(\d{1,3}(?:\.\d{3})*,\d{2}|\d+(?:[.,]\d{1,2})?)/i;

function parseBrazilianAmount(raw: string): number {
  const cleaned = raw.trim();
  if (!cleaned) return 0;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const val = Number(normalized);
  return Number.isFinite(val) ? Math.round(val * 100) / 100 : 0;
}

export function extractMonetaryEventsFromCalendar(
  events: GoogleCalendarEventItem[]
): CalendarMonetaryCandidate[] {
  const out: CalendarMonetaryCandidate[] = [];
  for (const ev of events) {
    const haystack = `${ev.summary || ''}\n${ev.description || ''}`;
    const match = haystack.match(BRL_AMOUNT_RE);
    if (!match) continue;
    const amount = parseBrazilianAmount(match[1]);
    if (amount <= 0) continue;
    const timing = parseGoogleCalendarTiming(ev);
    const title = (ev.summary || 'Despesa do Calendar').trim();
    const isCreditHint = /\b(receb|reembols|sal[aá]rio|pix recebido|entrada)\b/i.test(haystack);
    out.push({
      eventId: ev.id,
      date: timing.scheduledDate,
      desc: title.replace(BRL_AMOUNT_RE, '').replace(/\(\s*\)/g, '').trim() || title,
      amount: isCreditHint ? amount : -amount,
      snippet: match[0],
      calendarSummary: ev.calendarSummary,
    });
  }
  return out;
}
