import * as pdfjsLib from 'pdfjs-dist';
import type {
  BankFormat,
  CategoryConfig,
  CustomRule,
  Modality,
  Transaction,
  TxKind,
} from '../types/finance';
import { norm, pad } from './format';
import {
  MODS,
  allCatsOf,
  applyRule,
  catMap,
  classify,
  migrateRow,
} from './financeRules';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

const MESX: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

const SG = '[-−–‑‒―﹣－]';

export function num(s: unknown, decPref: 'auto' | ',' | '.' = 'auto'): number {
  const str = String(s ?? '');
  const toks = [...str.matchAll(/\d[\d.,]*/g)];
  if (!toks.length) return NaN;
  let m = toks[toks.length - 1];
  if (toks.length > 1) {
    const dc = toks.filter((x) => /[.,]\d{1,2}$/.test(x[0]));
    if (dc.length) m = dc[dc.length - 1];
  }
  const idx = m.index ?? 0;
  const bf = str.slice(0, idx);
  const af = str.slice(idx + m[0].length);
  const neg =
    new RegExp(SG + '{1,2}$').test(bf) ||
    new RegExp(SG + '{1,2}\\s*R\\$\\s*$', 'i').test(bf) ||
    new RegExp('R\\$\\s*' + SG + '{1,2}\\s?$', 'i').test(bf) ||
    new RegExp('^' + SG).test(af) ||
    (/\($/.test(bf) && /^\s*\)/.test(af));

  const d = m[0].replace(/[.,]+$/, '');
  let pos = -1;
  const lc = d.lastIndexOf(',');
  const ld = d.lastIndexOf('.');
  if (lc > -1 && ld > -1) pos = Math.max(lc, ld);
  else if (lc > -1 || ld > -1) {
    const sep = lc > -1 ? ',' : '.';
    const p = Math.max(lc, ld);
    const after = d.length - p - 1;
    const n = d.split(sep).length - 1;
    if (n === 1 && (after !== 3 || decPref === sep)) pos = p;
  }
  const v =
    pos > -1
      ? parseFloat(d.slice(0, pos).replace(/[.,]/g, '') + '.' + d.slice(pos + 1))
      : parseFloat(d.replace(/[.,]/g, ''));
  return neg ? -v : v;
}

export function dateParse(s: unknown, ano: number): string | null {
  const str = String(s ?? '').trim();
  let m: RegExpMatchArray | null;
  if ((m = str.match(/(\d{4})-(\d{2})-(\d{2})/))) return m[0];
  if ((m = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)))
    return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  if ((m = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{2})\b/)))
    return `20${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  if ((m = str.match(/^(\d{1,2})\/(\d{1,2})\b/))) return `${ano}-${pad(+m[2])}-${pad(+m[1])}`;
  if ((m = norm(str).match(/(\d{1,2})\s+de\s+([a-z]+)(?:\s+de\s+(\d{4}))?/))) {
    const mo = MESX[m[2]];
    if (mo) return `${m[3] || ano}-${pad(mo)}-${pad(+m[1])}`;
  }
  return null;
}

export function yearFor(dd: number, mm: number): number {
  const now = new Date();
  const y = now.getFullYear();
  return new Date(y, mm - 1, dd) > new Date(now.getTime() + 45 * 864e5) ? y - 1 : y;
}

export function dateY(s: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\s*$/.exec(s || '');
  return dateParse(s || '', m ? yearFor(+m[1], +m[2]) : new Date().getFullYear());
}

export function cells(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === delim && !q) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function delimOf(l: string): string {
  return l.includes('\t') ? '\t' : l.includes(';') ? ';' : ',';
}

export interface ParsedRow {
  date: string;
  desc: string;
  raw?: string;
  val: number;
  bank?: string;
  cat?: string;
  mod?: Modality;
  kind?: TxKind;
  ign?: boolean;
  faithful?: boolean;
}

function splitSheet(text: string, need: number): string[] {
  const L = text.split(/\r?\n/).filter((l) => l.trim());
  if (L.length < need) {
    throw new Error('Cole a linha de cabeçalho e pelo menos uma linha de dados.');
  }
  L[0] = L[0].replace(/^\ufeff/, '');
  return L;
}

export const resolveCat = (x: string, cfg: CategoryConfig): string => {
  const mapped = catMap((x || '').trim(), cfg.ren);
  const all = allCatsOf(cfg);
  return mapped ? all.find((c) => norm(c) === norm(mapped)) || mapped : '';
};

export const MODN = (x: string): Modality =>
  (MODS.find((m) => m && norm(m) === norm(x)) || '') as Modality;

export const KINDN = (x: string): TxKind =>
  /fix|recorr/.test(norm(x)) ? 'fixa' : /vari/.test(norm(x)) ? 'variavel' : '';

export function parseCols(
  f: BankFormat,
  text: string,
  cfg: CategoryConfig
): { rows: ParsedRow[]; skipped: number } {
  const L = splitSheet(text, 2);
  const d = delimOf(L[0]);
  const H = cells(L[0], d).map(norm);
  const find = (name: string, req?: boolean) => {
    if (!name) return -1;
    const i = H.indexOf(norm(name));
    if (i < 0 && req) throw new Error(`Cabeçalho "${name}" não encontrado.`);
    return i;
  };
  const iD = find(f.cData, true);
  const iS = find(f.cDesc, true);
  const iV = find(f.cValor, true);
  const iB = find(f.cBank);
  const iC = find(f.cCat);
  const dec = f.dec || 'auto';
  const rows: ParsedRow[] = [];
  let skipped = 0;

  L.slice(1).forEach((l) => {
    const r = cells(l, d);
    const dt = dateY(r[iD] || '');
    const n = num(r[iV] || '', dec);
    const ds = (r[iS] || '').trim();
    if (!dt || !Number.isFinite(n) || !ds) {
      skipped++;
      return;
    }
    const v = f.inv ? -n : n;
    const cat = iC >= 0 ? resolveCat(r[iC], cfg) : '';
    rows.push({
      date: dt,
      desc: ds.replace(/\s+/g, ' '),
      val: Math.round(v * 100) / 100,
      bank: iB >= 0 ? (r[iB] || '').trim() : '',
      cat,
      faithful: !!cat,
    });
  });

  return { rows, skipped };
}

export function parseAmazon(f: BankFormat, text: string): { rows: ParsedRow[]; skipped: number } {
  const T = text.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  const MON = '(?:R\\$\\s*)?-?\\d{1,3}(?:[.,]\\d{3})*[.,]\\d{2}-?|(?:R\\$\\s*)?-?\\d+[.,]\\d{2}-?';
  const RX = new RegExp(
    '(\\d{2}/\\d{2}(?:/\\d{2,4})?)\\s+(.+?)\\s+(' +
      MON +
      ')(?=\\s+\\d{2}/\\d{2}(?!\\d)|[ \\t]*(?:\\n|$))',
    'gs'
  );
  const dec = f.dec || 'auto';
  const rows: ParsedRow[] = [];
  let m: RegExpExecArray | null;
  let skipped = 0;
  while ((m = RX.exec(T))) {
    const ds = m[1];
    const desc = m[2].replace(/\s+/g, ' ').trim();
    const dd = +ds.slice(0, 2);
    const mm = +ds.slice(3, 5);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || !desc) {
      skipped++;
      continue;
    }
    if (/^(total|saldo|vencimento|limite|valor total|pagamento minimo|encargos|juros)\b/.test(norm(desc))) {
      skipped++;
      continue;
    }
    let n = num(m[3], dec);
    if (!Number.isFinite(n)) {
      skipped++;
      continue;
    }
    if (n > 0 && /pagamento|estorno|credito|devolu/.test(norm(desc))) n = -n;
    const dt = dateParse(ds, yearFor(dd, mm));
    if (!dt) {
      skipped++;
      continue;
    }
    rows.push({
      date: dt,
      desc,
      raw: desc,
      val: Math.round((f.inv ? -n : n) * 100) / 100,
    });
  }
  return { rows, skipped };
}

const BBT: [string, RegExp][] = [
  ['pix', /\bpix\b/],
  ['tarifa', /\b(tarifa|tar|cesta de servicos|iof|anuidade|juros)\b/],
  ['boleto', /\b(boleto|pagto|pagamento de conta|convenio)\b/],
  ['transf', /\b(transfer\w*|ted|doc)\b/],
  ['saque', /\bsaque\b/],
  ['proventos', /\b(proventos|salario|folha)\b/],
  ['deposito', /\bdeposito\b/],
  ['invest', /\b(rendimentos?|aplicacao|resgate|poupanca)\b/],
  ['cartao', /(compra (com|no) cartao|cartao|debito)/],
];
const BBMOD: Record<string, Modality> = {
  pix: 'Pix',
  cartao: 'Débito',
  tarifa: 'Débito',
  boleto: 'Débito',
  transf: 'Débito',
  saque: 'Débito',
};
const BBLBL: Record<string, string> = {
  tarifa: 'Tarifa',
  boleto: 'Boleto',
  transf: 'Transferência',
  saque: 'Saque',
  proventos: 'Proventos',
  deposito: 'Depósito',
  invest: 'Aplicação',
};
const BBP: Record<string, RegExp> = {
  pix: /^pix\s*(?:[-–:]\s*)?(?:enviado|recebido|transferido|transf\.?|pagamento|compra|qr ?code)?\s*(?:[-–:]\s*)?/i,
  cartao: /^(?:compra\s+(?:com|no)\s+cart[aã]o(?:\s+d[eé]bito)?|cart[aã]o\s+d[eé]bito|d[eé]bito\s*(?:autom[aÃ¡]tico)?)\s*(?:[-–:]\s*)?/i,
  tarifa: /^(?:tarifa(?:\s+banc[aá]ria)?|tar\.?|iof|cesta\s+de\s+servi[cç]os?)\s*(?:[-–:]\s*)?/i,
  boleto: /^(?:pagamento\s+de\s+boleto|pagto\.?\s+boleto|pagamento\s+de\s+conta|boleto|pagto\.?)\s*(?:[-–:]\s*)?/i,
  transf: /^(?:transfer[eê]ncia(?:\s+(?:realizada|recebida|enviada))?|ted|doc)\s*(?:[-–:]\s*)?/i,
  saque: /^saque(?:\s+(?:em\s+)?(?:caixa|atm|terminal))?\s*(?:[-–:]\s*)?/i,
  proventos: /^(?:recebimento\s+de\s+proventos|proventos|sal[aá]rio)\s*(?:[-–:]\s*)?/i,
  deposito: /^dep[oó]sito(?:\s+(?:em\s+)?(?:dinheiro|cheque|online))?\s*(?:[-–:]\s*)?/i,
  invest: /^(?:rendimentos?|aplica[cç][aã]o|resgate)\s*(?:[-–:]\s*)?/i,
};

function bbClean(raw: string): string {
  let t = ' ' + raw + ' ';
  t = t
    .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, ' ')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, ' ')
    .replace(/\bag(?:[eê]ncia)?\.?\s*\d{3,5}(?:-[\dxX])?\b/gi, ' ')
    .replace(/\b(?:c\/c|cc|conta)\.?\s*\d{3,}(?:-[\dxX])?\b/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?:[-\s]+\d{1,2}:\d{2}(?::\d{2})?)?/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/[*#_]+/g, ' ');
  return t
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(\s+\d{1,3})+$/, '')
    .replace(/^[\s\-–:;,.]+|[\s\-–:;,.]+$/g, '');
}

function bbDesc(raw: string, type: string): string {
  const t = bbClean(raw);
  const rest = type && BBP[type] ? t.replace(BBP[type], '').trim() : t;
  if (type === 'pix') return rest || 'Pix';
  if (type === 'cartao') return rest || 'Compra no cartão';
  return BBLBL[type] ? (rest ? `${BBLBL[type]}: ${rest}` : BBLBL[type]) : rest || t;
}

export function parseBB(f: BankFormat, text: string): { rows: ParsedRow[]; skipped: number } {
  const dec = f.dec || ',';
  const MONRX = /(?:^|\s)((?:[-−–]\s?)?(?:R\$\s?)?(?:\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2}))(?:\s?-)?(?:\s+([CD]))?(?=\s|$)/gi;
  const DTRX = /\b(\d{2}\/\d{2}\/\d{4}|\d{2}\/\d{2}\/\d{2}|\d{4}-\d{2}-\d{2})\b/;
  const rows: ParsedRow[] = [];
  let skipped = 0;
  let ctx: string | null = null;

  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((l) => {
      const dm = DTRX.exec(l);
      const dt = dm ? dateParse(dm[1], new Date().getFullYear()) : ctx;
      const rest = dm ? l.replace(dm[0], ' ') : l;
      if (dm && !/\d[.,]\d{2}\b/.test(rest) && !rest.trim().replace(/\W/g, '')) {
        ctx = dt;
        return;
      }
      if (dm) ctx = dt;
      const ms = [...rest.matchAll(MONRX)];
      if (!ms.length || !dt) {
        if (dm) skipped++;
        return;
      }
      let pick = ms[ms.length - 1];
      if (ms.length >= 2 && ms[ms.length - 1][2] && ms[ms.length - 2][2]) pick = ms[ms.length - 2];
      const n = num(pick[1], dec);
      const fl = norm(l);
      if (!Number.isFinite(n)) {
        skipped++;
        return;
      }
      const suf = (pick[2] || '').toUpperCase();
      let neg: boolean;
      if (/\bsaida\b/.test(fl)) neg = true;
      else if (/\bentrada\b/.test(fl)) neg = false;
      else if (suf === 'D') neg = true;
      else if (suf === 'C') neg = false;
      else if (n < 0) neg = true;
      else neg = !/(recebid|recebimento|deposito|credito|estorno|rendimento|proventos|salario|resgate)/.test(fl);

      let raw = rest.replace(pick[0], ' ');
      if (ms.length >= 2 && pick !== ms[ms.length - 1]) raw = raw.replace(ms[ms.length - 1][0], ' ');
      raw = raw.replace(/\b(entrada|sa[ií]da)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const nr = norm(raw);
      const type = (BBT.find(([, rx]) => rx.test(nr)) || [])[0] || '';
      let v = Math.abs(n) * (neg ? -1 : 1);
      let cat = '';
      if (/comgas|condominio edificio manaca|enel|grpqa/.test(nr)) {
        v /= 2;
        cat = 'Moradia e Contas';
      }
      rows.push({
        date: dt,
        desc: bbDesc(raw, type),
        raw,
        val: Math.round(v * 100) / 100,
        mod: BBMOD[type] || '',
        cat,
      });
    });

  return { rows, skipped };
}

export function parseSheet(
  f: BankFormat,
  text: string,
  cfg: CategoryConfig
): { rows: ParsedRow[]; skipped: number } {
  const L = splitSheet(text, 1);
  const d = delimOf(L[0]);
  const hasH = !/\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(L[0]);
  const H = hasH ? cells(L[0], d).map(norm) : [];
  const ix = (...ks: string[]) => H.findIndex((h) => ks.some((k) => h === k || h.startsWith(k)));
  const I = hasH
    ? {
        d: ix('data'),
        b: ix('banco'),
        s: ix('descricao', 'historico'),
        m: ix('modalidade'),
        c: ix('categoria'),
        v: ix('valor'),
        k: ix('tipo'),
        g: ix('ignorar'),
      }
    : { d: 0, b: 1, s: 2, m: 3, c: 4, v: 5, k: 6, g: 7 };
  if (I.d < 0 || I.v < 0) throw new Error('Cabeçalhos "Data" e "Valor" não encontrados.');
  const dec = f.dec || 'auto';
  const rows: ParsedRow[] = [];
  let skipped = 0;

  (hasH ? L.slice(1) : L).forEach((l) => {
    const r = cells(l, d);
    const dt = dateY(r[I.d] || '');
    const n = num(r[I.v] || '', dec);
    if (!dt || !Number.isFinite(n)) {
      skipped++;
      return;
    }
    rows.push({
      date: dt,
      desc: (r[I.s] || '').replace(/\s+/g, ' ').trim() || '(sem descrição)',
      val: Math.round(n * 100) / 100,
      bank: I.b >= 0 ? (r[I.b] || '').trim() : '',
      mod: MODN(r[I.m]),
      cat: resolveCat(r[I.c], cfg),
      kind: KINDN(r[I.k]),
      ign: /^(sim|s|1|true|x)/.test(norm(r[I.g])),
      faithful: true,
    });
  });

  return { rows, skipped };
}

export function parseFormat(
  f: BankFormat,
  text: string,
  cfg: CategoryConfig
): { rows: ParsedRow[]; skipped: number } {
  const m = f.mode || 'cols';
  return m === 'amazon'
    ? parseAmazon(f, text)
    : m === 'bb'
      ? parseBB(f, text)
      : m === 'sheet'
        ? parseSheet(f, text, cfg)
        : parseCols(f, text, cfg);
}

export const decodeBuf = (ab: ArrayBuffer): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(ab);
  } catch {
    return new TextDecoder('windows-1252').decode(ab);
  }
};

export function parseOFX(t: string): { rows: ParsedRow[]; org: string } {
  const org = (
    (/<ORG>([^<\r\n]+)/i.exec(t) || [])[1] ||
    (/<FID>([^<\r\n]+)/i.exec(t) || [])[1] ||
    ''
  ).trim();
  const rows: ParsedRow[] = [];
  t.split(/<STMTTRN>/i)
    .slice(1)
    .forEach((b) => {
      b = b.split(/<\/STMTTRN>/i)[0];
      const f = (n: string) => {
        const m = new RegExp('<' + n + '>([^<\\r\\n]*)', 'i').exec(b);
        return m ? m[1].trim() : '';
      };
      const dt = f('DTPOSTED').match(/^(\d{4})(\d{2})(\d{2})/);
      const amt = f('TRNAMT');
      if (!dt || !amt) return;
      const val = Number(amt.replace(',', '.'));
      if (!Number.isFinite(val) || val === 0) return;
      const memo = f('MEMO');
      const name = f('NAME');
      rows.push({
        date: `${dt[1]}-${dt[2]}-${dt[3]}`,
        desc: (memo || name || f('TRNTYPE')).replace(/\s+/g, ' ').trim(),
        raw: [name, memo].filter(Boolean).join(' - ') || memo,
        val: Math.round(val * 100) / 100,
      });
    });
  return { rows, org };
}

function csvSplit(l: string, sep: string): string[] {
  const o: string[] = [];
  let c = '';
  let q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (ch === '"') {
      if (q && l[i + 1] === '"') {
        c += '"';
        i++;
      } else q = !q;
    } else if (ch === sep && !q) {
      o.push(c);
      c = '';
    } else c += ch;
  }
  o.push(c);
  return o.map((x) => x.trim());
}

function isoDate(t: string): string {
  const str = String(t).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(str);
  if (!m) return '';
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

export function parseCsvGeneric(text: string): { rows: ParsedRow[] } {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  if (lines.length < 2) return { rows: [] };
  const sep = [';', '\t', ',']
    .map((x) => [x, lines[0].split(x).length] as const)
    .sort((a, b) => b[1] - a[1])[0][0];
  const head = csvSplit(lines[0], sep).map((h) => norm(h));
  const ix = (...re: RegExp[]) => head.findIndex((h) => re.some((r) => r.test(h)));
  const iD = ix(/^data|^date|^dt\b/);
  const iT = ix(/descri|historico|lancamento|estabelecimento|title|memo|nome/);
  const iV = ix(/^valor|^amount|^value|^vlr/);
  if (iD < 0 || iT < 0 || iV < 0) return { rows: [] };
  const rows: ParsedRow[] = [];
  lines.slice(1).forEach((l) => {
    const c = csvSplit(l, sep);
    const dt = isoDate(c[iD] || '');
    const val = num(c[iV] || '');
    if (!dt || !Number.isFinite(val) || val === 0 || !(c[iT] || '').trim()) return;
    rows.push({
      date: dt,
      desc: c[iT].replace(/\s+/g, ' ').trim(),
      raw: c[iT],
      val: Math.round(val * 100) / 100,
    });
  });
  return { rows };
}

export function bankFromOrg(org: string, fname: string): string {
  const t = norm((org || '') + ' ' + (fname || ''));
  return /nubank|nu pagamentos/.test(t)
    ? 'Nubank'
    : /banco do brasil|\bbb\b|bbrasil/.test(t)
      ? 'BB'
      : /santander/.test(t)
        ? 'Santander'
        : /ticket/.test(t)
          ? 'Ticket'
          : /pluxee|sodexo/.test(t)
            ? 'Pluxee'
            : /amazon/.test(t)
              ? 'Amazon'
              : (org || '').trim();
}

export async function extractPdfLines(ab: ArrayBuffer): Promise<string[]> {
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
  const lines: string[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const rows: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];
    tc.items.forEach((it) => {
      if (!('str' in it)) return;
      const str = (it.str || '').trim();
      if (!str) return;
      const x = it.transform[4];
      const y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x, str });
    });
    rows
      .sort((a, b) => b.y - a.y)
      .forEach((r) => {
        r.items.sort((a, b) => a.x - b.x);
        lines.push(r.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim());
      });
  }
  return lines;
}

export function parseSantanderPDF(
  lines: string[],
  fileName: string
): { rows: ParsedRow[]; bank: string; kind: string } {
  const full = lines.join('\n');
  const nf = norm(full + ' ' + fileName);
  const isSantander = /santander/.test(nf);
  const isFatura = /fatura|cartao|vencimento|parcelamento|resumo da fatura|pagamento minimo/.test(nf);
  const ym = /\b(202\d)\b/.exec(full);
  const baseYear = ym ? +ym[1] : new Date().getFullYear();
  const MON = /(?:R\$\s*)?([-−]?\d{1,3}(?:\.\d{3})*,\d{2}[-−]?)(?:\s*([CD]))?\s*$/i;
  const DTRX = /^(\d{2}\/\d{2}(?:\/\d{2,4})?)\s+(.+)/;
  const IGNORE = /^(saldo anterior|saldo final|saldo do dia|saldo bloqueado|total da fatura|pagamento minimo|encargos|resumo|limite|cotacao|data\s+descri|lancamentos|total de)/;
  const rows: ParsedRow[] = [];

  lines.forEach((l) => {
    const m = DTRX.exec(l);
    if (!m) return;
    const vm = MON.exec(m[2]);
    if (!vm) return;
    const desc = m[2].slice(0, vm.index).replace(/\s+/g, ' ').trim();
    if (!desc || IGNORE.test(norm(desc))) return;
    let n = num(vm[1], ',');
    if (!Number.isFinite(n) || n === 0) return;
    const cd = (vm[2] || '').toUpperCase();
    if (isFatura) {
      if (/pagamento|estorno|credito|desconto/.test(norm(desc))) n = Math.abs(n);
      else n = -Math.abs(n);
    } else if (cd === 'D') n = -Math.abs(n);
    else if (cd === 'C') n = Math.abs(n);
    const ds = m[1];
    const dd = +ds.slice(0, 2);
    const mm = +ds.slice(3, 5);
    const dt = dateParse(ds, ds.length > 5 ? baseYear : yearFor(dd, mm));
    if (!dt) return;
    rows.push({
      date: dt,
      desc,
      raw: desc,
      val: Math.round(n * 100) / 100,
      mod: isFatura ? 'Crédito' : /\bpix\b/i.test(desc) ? 'Pix' : 'Débito',
    });
  });

  return {
    rows,
    bank: isSantander ? 'Santander' : bankFromOrg('', fileName) || 'PDF',
    kind: isSantander
      ? isFatura
        ? 'PDF Santander (Fatura)'
        : 'PDF Santander (Extrato)'
      : 'PDF Extrato',
  };
}

export function buildTxFromParsed(
  r: ParsedRow,
  opts: {
    format?: BankFormat | null;
    overrideBank?: string;
    invertSign?: boolean;
    catCfg: CategoryConfig;
    rules: CustomRule[];
    defaultCoupleId?: string;
  }
): Omit<Transaction, 'id'> {
  const { format, overrideBank, invertSign, catCfg, rules, defaultCoupleId } = opts;
  const raw = r.raw || r.desc;
  let val = r.val;
  if (!format && invertSign) val = -val;
  val = Math.round(val * 100) / 100;

  const bank = format
    ? r.bank || ((format.mode || 'cols') === 'sheet' ? '' : format.name)
    : overrideBank || 'Importado';

  const row: Transaction = migrateRow(
    {
      id: 0,
      bank,
      date: r.date,
      desc: r.desc,
      orig: raw.slice(0, 200),
      mod: r.mod || (/\bpix\b/.test(norm(raw)) ? 'Pix' : format?.mod || ''),
      cat: '',
      val,
      kind: r.kind || '',
      ign: Boolean(r.ign),
    },
    catCfg.ren
  );

  let finalized: Transaction = row;
  if (r.faithful) {
    finalized.cat = r.cat || '';
    finalized = migrateRow(finalized, catCfg.ren);
  } else {
    const all = allCatsOf(catCfg);
    const sug = r.cat ? catMap(r.cat, catCfg.ren) : '';
    finalized.cat = all.includes(sug) ? sug : classify(raw, val, bank, catCfg);
    if (format?.mod === 'Benefício' && val > 0) finalized.cat = 'Benefício';
    applyRule(finalized, rules, defaultCoupleId);
    finalized = migrateRow(finalized, catCfg.ren);
  }

  const { id: _ignored, ...rest } = finalized;
  return rest;
}
