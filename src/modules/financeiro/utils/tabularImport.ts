import type * as XLSXType from 'xlsx';
import type { BankFormat, CategoryConfig, CustomRule, Modality, Transaction } from '../types/finance';
import {
  allCatsOf,
  applyRule,
  catMap,
  classify,
  migrateRow,
} from './financeRules';
import { dupId, hasTag, norm, pad } from './format';
import { bankFromOrg, dateParse, decodeBuf, num, resolveCat, yearFor } from './parsers';

export type ColumnMappingRole =
  | 'ignore'
  | 'date'
  | 'desc'
  | 'amount'
  | 'income'
  | 'expense'
  | 'bank'
  | 'cat'
  | 'tags';

export const COLUMN_ROLE_OPTIONS: Array<{ value: ColumnMappingRole; label: string }> = [
  { value: 'ignore', label: 'Ignorar' },
  { value: 'date', label: 'Data' },
  { value: 'desc', label: 'Descrição' },
  { value: 'amount', label: 'Valor' },
  { value: 'income', label: 'Entrada (+)' },
  { value: 'expense', label: 'Saída (-)' },
  { value: 'bank', label: 'Banco / Cartão' },
  { value: 'cat', label: 'Categoria' },
  { value: 'tags', label: 'Tags' },
];

export interface TabularSheetData {
  name: string;
  rows: string[][];
  colCount: number;
}

export interface TabularSource {
  sourceName: string;
  fileKind: string;
  sheets: TabularSheetData[];
  activeSheetIndex: number;
  suggestedBank: string;
}

export const OFFICIAL_BANKS = [
  'Nubank',
  'Banco do Brasil',
  'Santander',
  'Ticket',
  'Pluxee',
  'Amazon',
] as const;

const BANK_EXACT_ALIASES: Record<string, string> = {
  nubank: 'Nubank',
  nu: 'Nubank',
  'nu pagamentos': 'Nubank',
  nupay: 'Nubank',
  nuconta: 'Nubank',
  'nu conta': 'Nubank',
  'cartao nubank': 'Nubank',
  'nubank credito': 'Nubank',
  'nubank debito': 'Nubank',
  roxinho: 'Nubank',

  bb: 'Banco do Brasil',
  'banco do brasil': 'Banco do Brasil',
  bbrasil: 'Banco do Brasil',
  ourocard: 'Banco do Brasil',
  'cartao bb': 'Banco do Brasil',
  'bb credito': 'Banco do Brasil',
  'bb debito': 'Banco do Brasil',
  'conta bb': 'Banco do Brasil',

  santander: 'Santander',
  'banco santander': 'Santander',
  'cartao santander': 'Santander',
  'santander sx': 'Santander',
  'santander way': 'Santander',
  'santander select': 'Santander',
  'santander free': 'Santander',

  ticket: 'Ticket',
  tkt: 'Ticket',
  'ticket restaurante': 'Ticket',
  'ticket alimentacao': 'Ticket',
  'ticket flex': 'Ticket',
  'cartao ticket': 'Ticket',

  pluxee: 'Pluxee',
  sodexo: 'Pluxee',
  'pluxee alimentacao': 'Pluxee',
  'pluxee refeicao': 'Pluxee',
  'sodexo alimentacao': 'Pluxee',
  'sodexo refeicao': 'Pluxee',
  'cartao pluxee': 'Pluxee',
  'cartao sodexo': 'Pluxee',

  amazon: 'Amazon',
  'cartao amazon': 'Amazon',
  'amazon prime': 'Amazon',
  'bradescard amazon': 'Amazon',
};

const BANK_CONTAINS_RULES: Array<[RegExp, string]> = [
  [/\b(nubank|nu\s*pagamentos|nuconta|nupay)\b/, 'Nubank'],
  [/\b(banco\s+do\s+brasil|ourocard|bbrasil)\b|\bbb\b/, 'Banco do Brasil'],
  [/\bsantander\b/, 'Santander'],
  [/\bticket\b/, 'Ticket'],
  [/\b(pluxee|sodexo)\b/, 'Pluxee'],
  [/\bamazon\b/, 'Amazon'],
];

export function normalizeCanonicalBankHint(raw: string): string {
  const n = norm(raw).replace(/[-_/.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return '';
  if (BANK_EXACT_ALIASES[n]) return BANK_EXACT_ALIASES[n];
  for (const [rx, target] of BANK_CONTAINS_RULES) {
    if (rx.test(n)) return target;
  }
  return '';
}

export function getOfficialBankCatalog(formats: BankFormat[]): string[] {
  const seen = new Set<string>();
  const catalog: string[] = [];
  const pushUnique = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const key = norm(clean);
    if (key === 'planilha integral' || key === 'importado') return;
    if (key === 'bb') {
      if (!seen.has('banco do brasil')) {
        seen.add('banco do brasil');
        catalog.push('Banco do Brasil');
      }
      return;
    }
    if (!seen.has(key)) {
      seen.add(key);
      catalog.push(clean);
    }
  };

  OFFICIAL_BANKS.forEach(pushUnique);
  formats.forEach((f) => pushUnique(f.name));
  return catalog;
}

export type BankResolution =
  | { status: 'matched'; canonical: string }
  | { status: 'unknown'; raw: string }
  | { status: 'empty' };

export function resolveOfficialBank(rawBank: string, formats: BankFormat[]): BankResolution {
  const trimmed = String(rawBank || '').trim();
  if (!trimmed) return { status: 'empty' };

  const normalized = norm(trimmed).replace(/[-_/.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return { status: 'empty' };

  if (BANK_EXACT_ALIASES[normalized]) {
    return { status: 'matched', canonical: BANK_EXACT_ALIASES[normalized] };
  }

  for (const [rx, canonical] of BANK_CONTAINS_RULES) {
    if (rx.test(normalized)) {
      return { status: 'matched', canonical };
    }
  }

  for (const fmt of formats) {
    const fn = norm(fmt.name);
    if (!fn || fn === 'planilha integral' || fn === 'importado') continue;
    if (normalized === fn || (fmt.abbr && normalized === norm(fmt.abbr))) {
      return {
        status: 'matched',
        canonical: fn === 'bb' ? 'Banco do Brasil' : fmt.name,
      };
    }
  }

  return { status: 'unknown', raw: trimmed };
}

function normalizeGridRows(rawRows: string[][]): TabularSheetData['rows'] {
  const cleanedRows = rawRows
    .map((row) => row.map((cell) => String(cell ?? '').trim()))
    .filter((row) => row.some((cell) => cell !== ''));

  let maxCols = 0;
  cleanedRows.forEach((row) => {
    for (let i = row.length - 1; i >= 0; i--) {
      if (row[i] !== '') {
        if (i + 1 > maxCols) maxCols = i + 1;
        break;
      }
    }
  });
  if (maxCols === 0) return [];
  return cleanedRows.map((row) => {
    const out = row.slice(0, maxCols);
    while (out.length < maxCols) out.push('');
    return out;
  });
}

function parseDelimitedMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstNonEmpty = clean.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  if (!firstNonEmpty) return [];

  const countDelim = (line: string, ch: string): number => {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') inQuotes = !inQuotes;
      else if (line[i] === ch && !inQuotes) count++;
    }
    return count;
  };

  const candidates = ['\t', ';', ','] as const;
  const delim = [...candidates]
    .map((d) => ({ d, count: countDelim(firstNonEmpty, d) }))
    .sort((a, b) => b.count - a.count)[0];

  const sep = delim.count > 0 ? delim.d : ';';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      row.push(field.trim());
      field = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  return rows;
}

function formatXlsxCell(
  XLSX: typeof XLSXType,
  cell: XLSXType.CellObject | undefined
): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';

  if (cell.t === 'd' && cell.v instanceof Date) {
    const dt = cell.v;
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }

  if (cell.t === 'n' && typeof cell.v === 'number') {
    const fmt = String(cell.z || '');
    const isExcelDate =
      (fmt && fmt !== 'General' && XLSX.SSF.is_date(fmt)) ||
      (cell.w && /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(cell.w.trim()));

    if (isExcelDate && cell.v >= 1 && cell.v < 2958466) {
      const parsed = XLSX.SSF.parse_date_code(cell.v);
      if (parsed && parsed.y >= 1900 && parsed.m >= 1 && parsed.d >= 1) {
        return `${String(parsed.y).padStart(4, '0')}-${pad(parsed.m)}-${pad(parsed.d)}`;
      }
    }

    return Number.isFinite(cell.v) ? String(cell.v) : '';
  }

  return String(cell.w ?? cell.v ?? '').trim();
}

function readSheetToMatrix(XLSX: typeof XLSXType, ws: XLSXType.WorkSheet): string[][] {
  const ref = ws['!ref'];
  if (!ref) return [];
  const range = XLSX.utils.decode_range(ref);
  const maxRows = Math.min(range.e.r, range.s.r + 50000);
  const maxCols = Math.min(range.e.c, range.s.c + 40);
  const rows: string[][] = [];

  for (let r = range.s.r; r <= maxRows; r++) {
    const line: string[] = [];
    for (let c = range.s.c; c <= maxCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      line.push(formatXlsxCell(XLSX, ws[addr] as XLSXType.CellObject | undefined));
    }
    if (line.some((v) => v !== '')) {
      rows.push(line);
    }
  }
  return rows;
}

export function isSpreadsheetFilename(fileName: string, mimeType = ''): boolean {
  const lower = fileName.toLowerCase();
  const mime = mimeType.toLowerCase();
  return (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.ods') ||
    mime.includes('spreadsheetml') ||
    mime.includes('ms-excel') ||
    mime.includes('opendocument.spreadsheet')
  );
}

export async function parseTabularFileBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType = ''
): Promise<TabularSource> {
  const lower = fileName.toLowerCase();
  const suggestedBank = normalizeCanonicalBankHint(bankFromOrg('', fileName));

  if (isSpreadsheetFilename(fileName, mimeType)) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellDates: false,
      cellNF: true,
      cellText: true,
    });
    const sheets: TabularSheetData[] = wb.SheetNames.map((name) => {
      const ws = wb.Sheets[name];
      const rows = normalizeGridRows(ws ? readSheetToMatrix(XLSX, ws) : []);
      return {
        name,
        rows,
        colCount: rows[0]?.length || 0,
      };
    }).filter((s) => s.rows.length > 0);

    if (!sheets.length) {
      throw new Error('Nenhuma aba com dados foi encontrada nesta planilha Excel.');
    }

    return {
      sourceName: fileName,
      fileKind: lower.endsWith('.xls') ? 'Excel (.xls)' : lower.endsWith('.ods') ? 'ODS' : 'Excel (.xlsx)',
      sheets,
      activeSheetIndex: 0,
      suggestedBank,
    };
  }

  const text = decodeBuf(buffer);
  const rows = normalizeGridRows(parseDelimitedMatrix(text));
  if (!rows.length) {
    throw new Error(`Nenhuma linha tabular válida encontrada em "${fileName}".`);
  }

  const fileKind =
    mimeType === 'text/csv' && !lower.endsWith('.csv')
      ? 'Planilha Google'
      : lower.endsWith('.tsv')
        ? 'TSV'
        : lower.endsWith('.txt')
          ? 'Texto delimitado'
          : 'CSV';

  return {
    sourceName: fileName,
    fileKind,
    sheets: [
      {
        name: 'Dados',
        rows,
        colCount: rows[0]?.length || 0,
      },
    ],
    activeSheetIndex: 0,
    suggestedBank,
  };
}

export function parseTabularPastedText(
  text: string,
  sourceName = 'Texto colado'
): TabularSource {
  const rows = normalizeGridRows(parseDelimitedMatrix(text));
  if (!rows.length) {
    throw new Error('Cole linhas separadas por tabulação, ponto e vírgula ou vírgula.');
  }
  return {
    sourceName,
    fileKind: 'Planilha colada',
    sheets: [
      {
        name: 'Texto colado',
        rows,
        colCount: rows[0]?.length || 0,
      },
    ],
    activeSheetIndex: 0,
    suggestedBank: '',
  };
}

export function suggestColumnMappings(
  rows: string[][],
  skipRows = 1
): ColumnMappingRole[] {
  const colCount = rows[0]?.length || 0;
  const mappings: ColumnMappingRole[] = Array(colCount).fill('ignore');
  if (!colCount || !rows.length) return mappings;

  const headerIdx = skipRows > 0 ? Math.min(skipRows - 1, rows.length - 1) : 0;
  const headerRow = rows[headerIdx] || [];
  const used = new Set<ColumnMappingRole>();

  const claim = (colIdx: number, role: ColumnMappingRole) => {
    if (role !== 'amount' && role !== 'income' && role !== 'expense' && used.has(role)) return;
    if (used.has(role)) return;
    mappings[colIdx] = role;
    used.add(role);
  };

  // Pass 1: Header name heuristics
  if (skipRows > 0) {
    headerRow.forEach((rawHeader, idx) => {
      const h = norm(rawHeader);
      if (!h) return;

      if (/^(data|date|dt|vencimento|dt\s+lanc)/.test(h)) {
        claim(idx, 'date');
      } else if (/descri|historico|estabelecimento|lancamento|memo|title|nome/.test(h)) {
        claim(idx, 'desc');
      } else if (/^(entrada|credito|receita|deposito|entradas)/.test(h)) {
        claim(idx, 'income');
      } else if (/^(saida|debito|despesa|gasto|saidas)/.test(h)) {
        claim(idx, 'expense');
      } else if (/^(valor|amount|value|vlr|quantia|total)/.test(h)) {
        claim(idx, 'amount');
      } else if (/banco|cartao|conta|origem|instituic|emissor|portador/.test(h)) {
        claim(idx, 'bank');
      } else if (/categ|grupo|classif/.test(h)) {
        claim(idx, 'cat');
      } else if (/tag|etiqueta|marcador/.test(h)) {
        claim(idx, 'tags');
      }
    });
  }

  return mappings;
}

export function parseFlexibleDate(raw: string, fallbackYear: number): string | null {
  const str = String(raw || '').trim();
  if (!str) return null;

  // ISO YYYY-MM-DD or timestamp
  let m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${pad(mo)}-${pad(d)}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  m = str.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${pad(mo)}-${pad(d)}`;
    }
  }

  // DD/MM (without year)
  m = str.match(/^(\d{1,2})[./-](\d{1,2})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${yearFor(d, mo)}-${pad(mo)}-${pad(d)}`;
    }
  }

  // Fallback to Excel serial number if numeric (e.g. 45321 -> 2024-01-30)
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = Math.floor(Number(str));
    if (serial >= 25000 && serial <= 70000) {
      // Excel 1900 epoch with Lotus 1900 leap-year offset: serial >= 61 maps to UTC(1899, 11, 30) + serial days
      const dt = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
      const y = dt.getUTCFullYear();
      const mo = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      if (y >= 1968 && mo >= 1 && d >= 1) {
        return `${String(y).padStart(4, '0')}-${pad(mo)}-${pad(d)}`;
      }
    }
  }

  return dateParse(str, fallbackYear);
}

export interface UnknownBankOccurrence {
  rawKey: string;
  label: string;
  count: number;
}

export interface MappedBankAnalysis {
  hasBankColumn: boolean;
  recognizedCount: number;
  unknownEntries: UnknownBankOccurrence[];
}

export function analyzeMappedBanks(params: {
  rows: string[][];
  skipRows: number;
  mappings: ColumnMappingRole[];
  formats: BankFormat[];
}): MappedBankAnalysis {
  const { rows, skipRows, mappings, formats } = params;
  const bankCol = mappings.indexOf('bank');
  if (bankCol < 0) {
    return { hasBankColumn: false, recognizedCount: 0, unknownEntries: [] };
  }

  const unknownCounts = new Map<string, { label: string; count: number }>();
  let recognizedCount = 0;
  const dataRows = rows.slice(Math.max(0, skipRows));

  for (const row of dataRows) {
    if (!row.some((c) => c !== '')) continue;
    const raw = (row[bankCol] || '').trim();
    const res = resolveOfficialBank(raw, formats);
    if (res.status === 'matched') {
      recognizedCount++;
    } else if (res.status === 'empty') {
      const prev = unknownCounts.get('__EMPTY__');
      if (prev) prev.count += 1;
      else unknownCounts.set('__EMPTY__', { label: '(Linha sem banco preenchido)', count: 1 });
    } else {
      const key = norm(res.raw);
      const prev = unknownCounts.get(key);
      if (prev) prev.count += 1;
      else unknownCounts.set(key, { label: res.raw, count: 1 });
    }
  }

  const unknownEntries: UnknownBankOccurrence[] = Array.from(unknownCounts.entries())
    .map(([rawKey, info]) => ({ rawKey, label: info.label, count: info.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'));

  return {
    hasBankColumn: true,
    recognizedCount,
    unknownEntries,
  };
}

function appendTagsToDesc(desc: string, rawTags: string): string {
  if (!rawTags.trim()) return desc;
  const tokens = rawTags
    .split(/[\s,;]+/)
    .map((t) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_-]/gu, '').trim())
    .filter(Boolean);
  let next = desc;
  for (const tag of tokens) {
    if (!hasTag(next, tag)) {
      next = `${next} #${tag}`.trim();
    }
  }
  return next;
}

export interface TabularMappedItem {
  tx: Omit<Transaction, 'id'>;
  isDup: boolean;
}

export interface TabularBuildResult {
  items: TabularMappedItem[];
  newCount: number;
  dupCount: number;
  skippedCount: number;
  autoCategorizedCount: number;
  customBanksToRegister: string[];
}

export function buildTransactionsFromTabular(params: {
  rows: string[][];
  skipRows: number;
  mappings: ColumnMappingRole[];
  fixedBank: string;
  bankOverrides: Record<string, string>;
  invertSign: boolean;
  catCfg: CategoryConfig;
  rules: CustomRule[];
  formats: BankFormat[];
  existingKeys: ReadonlySet<string>;
  defaultCoupleId?: string;
}): TabularBuildResult {
  const {
    rows,
    skipRows,
    mappings,
    fixedBank,
    bankOverrides,
    invertSign,
    catCfg,
    rules,
    formats,
    existingKeys,
    defaultCoupleId,
  } = params;

  const dateCol = mappings.indexOf('date');
  const descCol = mappings.indexOf('desc');
  const amountCol = mappings.indexOf('amount');
  const incomeCol = mappings.indexOf('income');
  const expenseCol = mappings.indexOf('expense');
  const bankCol = mappings.indexOf('bank');
  const catCol = mappings.indexOf('cat');
  const tagsCol = mappings.indexOf('tags');

  const hasValueMapping = amountCol >= 0 || incomeCol >= 0 || expenseCol >= 0;
  if (dateCol < 0 || !hasValueMapping) {
    return {
      items: [],
      newCount: 0,
      dupCount: 0,
      skippedCount: 0,
      autoCategorizedCount: 0,
      customBanksToRegister: [],
    };
  }

  const allCats = allCatsOf(catCfg);
  const officialCatalog = getOfficialBankCatalog(formats);
  const officialCatalogNorm = new Set(officialCatalog.map((b) => norm(b)));
  const customBanksSet = new Set<string>();

  const fallbackYear = new Date().getFullYear();
  const dataRows = rows.slice(Math.max(0, skipRows));

  const items: TabularMappedItem[] = [];
  let dupCount = 0;
  let skippedCount = 0;
  let autoCategorizedCount = 0;

  for (const row of dataRows) {
    if (!row.some((c) => c !== '')) continue;

    const dt = parseFlexibleDate(row[dateCol] || '', fallbackYear);
    if (!dt) {
      skippedCount++;
      continue;
    }

    let val = NaN;
    if (amountCol >= 0) {
      const rawAmt = row[amountCol] || '';
      if (rawAmt.trim() !== '') {
        val = num(rawAmt, 'auto');
      }
    } else {
      const rawIn = incomeCol >= 0 ? row[incomeCol] || '' : '';
      const rawOut = expenseCol >= 0 ? row[expenseCol] || '' : '';
      const parsedIn = rawIn.trim() ? num(rawIn, 'auto') : NaN;
      const parsedOut = rawOut.trim() ? num(rawOut, 'auto') : NaN;
      const hasIn = Number.isFinite(parsedIn) && parsedIn !== 0;
      const hasOut = Number.isFinite(parsedOut) && parsedOut !== 0;
      if (hasIn && hasOut) {
        val = Math.abs(parsedIn) - Math.abs(parsedOut);
      } else if (hasIn) {
        val = Math.abs(parsedIn);
      } else if (hasOut) {
        val = -Math.abs(parsedOut);
      } else if (
        (rawIn.trim() && Number.isFinite(parsedIn) && parsedIn === 0) ||
        (rawOut.trim() && Number.isFinite(parsedOut) && parsedOut === 0)
      ) {
        val = 0;
      }
    }

    if (!Number.isFinite(val)) {
      skippedCount++;
      continue;
    }
    if (invertSign) val = -val;
    val = Math.round(val * 100) / 100;

    const rawCat = catCol >= 0 ? (row[catCol] || '').trim() : '';
    const rawDesc = descCol >= 0 ? (row[descCol] || '').replace(/\s+/g, ' ').trim() : '';

    if (descCol >= 0 && !rawDesc) {
      skippedCount++;
      continue;
    }

    // Bank resolution: Priority 1 (mapped bank column) vs Priority 2 (single fixed bank)
    let bank = '';
    if (bankCol >= 0) {
      const rawBankCell = (row[bankCol] || '').trim();
      const res = resolveOfficialBank(rawBankCell, formats);
      if (res.status === 'matched') {
        bank = res.canonical;
      } else if (res.status === 'empty') {
        const chosen = (bankOverrides['__EMPTY__'] || '').trim();
        bank = chosen === '__CREATE__' ? '' : chosen || fixedBank.trim() || 'Importado';
      } else {
        const key = norm(res.raw);
        const override = bankOverrides[key];
        if (override === '__CREATE__') {
          bank = res.raw;
          if (!officialCatalogNorm.has(norm(res.raw))) {
            customBanksSet.add(res.raw);
          }
        } else if (override) {
          bank = override;
        } else {
          bank = res.raw;
        }
      }
    } else {
      bank = normalizeCanonicalBankHint(fixedBank) || fixedBank.trim() || 'Importado';
    }

    let baseDesc = rawDesc || rawCat || bank || 'Lançamento';
    if (tagsCol >= 0 && row[tagsCol]) {
      baseDesc = appendTagsToDesc(baseDesc, row[tagsCol]);
    }

    const guessedMod: Modality =
      /\bpix\b/.test(norm(baseDesc))
        ? 'Pix'
        : bank === 'Ticket' || bank === 'Pluxee'
          ? 'Benefício'
          : bank === 'Nubank' || bank === 'Amazon'
            ? 'Crédito'
            : '';

    let txObj: Transaction = {
      id: 0,
      date: dt,
      bank: bank.slice(0, 80),
      desc: baseDesc.slice(0, 300),
      orig: baseDesc.slice(0, 300),
      mod: guessedMod,
      cat: rawCat,
      val,
      kind: '',
      ign: false,
    };

    if (rawCat) {
      // Legacy category migration (Lazer -> Lazer e Entretenimento, SPFC -> Lazer e Entretenimento + #SPFC, etc.)
      txObj = migrateRow(txObj, catCfg.ren);
      const resolved = resolveCat(txObj.cat, catCfg);
      if (resolved && allCats.includes(resolved)) {
        txObj.cat = resolved;
      } else {
        txObj.cat = classify(txObj.orig, txObj.val, txObj.bank, catCfg);
        applyRule(txObj, rules, defaultCoupleId);
        txObj = migrateRow(txObj, catCfg.ren);
        autoCategorizedCount++;
      }
    } else {
      txObj.cat = classify(txObj.orig, txObj.val, txObj.bank, catCfg);
      applyRule(txObj, rules, defaultCoupleId);
      txObj = migrateRow(txObj, catCfg.ren);
      autoCategorizedCount++;
    }

    const { id: _ignored, ...cleanTx } = txObj;
    const isDup = existingKeys.has(dupId(cleanTx));
    if (isDup) dupCount++;
    items.push({ tx: cleanTx, isDup });
  }

  return {
    items,
    newCount: items.length - dupCount,
    dupCount,
    skippedCount,
    autoCategorizedCount,
    customBanksToRegister: Array.from(customBanksSet),
  };
}
