import type { ConfigStoreMap, ThemePreference, Transaction } from '../types/finance';
import { dmy, safeCsvCell, stamp } from './format';
import { migrateRow, normRule } from './financeRules';

const HDR = [
  'Data',
  'Banco Origem',
  'Descrição',
  'Modalidade',
  'Categoria',
  'Valor',
  'Tipo',
  'Ignorar nos gráficos',
];

const KL: Record<string, string> = { fixa: 'Fixa', variavel: 'Variável' };

function tail(r: Transaction): string[] {
  return [KL[r.kind] || '', r.ign ? 'Sim' : 'Não'];
}

export function downloadBlob(name: string, blob: Blob): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

const CRCT = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRCT[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipFiles(files: Array<{ name: string; text: string }>): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const cent: Uint8Array[] = [];
  let off = 0;
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

  files.forEach((f) => {
    const nm = enc.encode(f.name);
    const data = enc.encode(f.text);
    const crc = crc32(data);
    const sz = data.length;
    const lh = new Uint8Array([
      0x50, 0x4b, 3, 4, ...u16(20), 0, 0, 0, 0, 0, 0, 0, 0, ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), 0, 0,
    ]);
    parts.push(lh, nm, data);
    cent.push(
      new Uint8Array([
        0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), 0, 0, 0, 0, 0, 0, 0, 0, ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32(off),
      ]),
      nm
    );
    off += lh.length + nm.length + sz;
  });

  const cs = cent.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([
    0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(cs), ...u32(off), 0, 0,
  ]);
  const blobParts: BlobPart[] = [...parts, ...cent, end].map((u) => {
    const copy = new Uint8Array(u.byteLength);
    copy.set(u);
    return copy.buffer;
  });
  return new Blob(blobParts, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

type XlsxCell = string | number | { n: number; s: number };

export function makeXlsx(aoa: XlsxCell[][]): Blob {
  const X = (s: unknown) =>
    String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || c));
  const L = (i: number) => String.fromCharCode(65 + i);
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const RN = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rows = aoa
    .map(
      (row, ri) =>
        `<row r="${ri + 1}">` +
        row
          .map((c, ci) => {
            const ref = L(ci) + (ri + 1);
            return c !== null && typeof c === 'object'
              ? `<c r="${ref}" s="${c.s}"><v>${c.n}</v></c>`
              : `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="3"' : ''}><is><t xml:space="preserve">${X(safeCsvCell(c))}</t></is></c>`;
          })
          .join('') +
        '</row>'
    )
    .join('');

  const W = [12, 16, 42, 12, 26, 14, 10, 20]
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  return zipFiles([
    {
      name: '[Content_Types].xml',
      text: `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      text: `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RN}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      text: `${H}<workbook xmlns="${NS}" xmlns:r="${RN}"><sheets><sheet name="Lançamentos" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RN}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RN}/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      text: `${H}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      text: `${H}<worksheet xmlns="${NS}"><cols>${W}</cols><sheetData>${rows}</sheetData></worksheet>`,
    },
  ]);
}

export function buildCsvBlob(rows: Transaction[]): Blob {
  const q = (x: unknown) => `"${safeCsvCell(x).replace(/"/g, '""')}"`;
  const lines = [HDR.map(q).join(';')].concat(
    rows.map((r) =>
      [
        q(dmy(r.date)),
        q(r.bank),
        q(r.desc),
        q(r.mod),
        q(r.cat),
        r.val.toFixed(2).replace('.', ','),
        ...tail(r).map(q),
      ].join(';')
    )
  );
  return new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

export function exportCsv(rows: Transaction[]): string {
  if (!rows.length) return 'Não há lançamentos para exportar.';
  downloadBlob(`lancamentos-${stamp()}.csv`, buildCsvBlob(rows));
  return `CSV gerado com ${rows.length} lançamento(s).`;
}

export function buildXlsxBlob(rows: Transaction[]): Blob {
  const ser = (d: string) => {
    const [y, m, dd] = d.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, dd) / 86400000) + 25569;
  };
  const aoa: XlsxCell[][] = [
    HDR,
    ...rows.map((r): XlsxCell[] => [
      { n: ser(r.date), s: 1 },
      r.bank,
      r.desc,
      r.mod,
      r.cat,
      { n: r.val, s: 2 },
      ...tail(r),
    ]),
  ];
  return makeXlsx(aoa);
}

export function exportXlsx(rows: Transaction[]): string {
  if (!rows.length) return 'Não há lançamentos para exportar.';
  downloadBlob(`lancamentos-${stamp()}.xlsx`, buildXlsxBlob(rows));
  return `Excel gerado com ${rows.length} lançamento(s).`;
}

export async function copyTsv(rows: Transaction[]): Promise<string> {
  if (!rows.length) return 'Não há lançamentos para exportar.';
  const tsv = [HDR.join('\t')]
    .concat(
      rows.map((r) =>
        [
          dmy(r.date),
          safeCsvCell(r.bank),
          safeCsvCell(r.desc),
          safeCsvCell(r.mod),
          safeCsvCell(r.cat),
          r.val.toFixed(2).replace('.', ','),
          ...tail(r).map(safeCsvCell),
        ].join('\t')
      )
    )
    .join('\n');
  try {
    await navigator.clipboard.writeText(tsv);
    return `${rows.length} lançamento(s) copiado(s) para Google Planilhas.`;
  } catch {
    return 'Não foi possível copiar automaticamente.';
  }
}

export function buildBackupJsonString(
  rows: Transaction[],
  configs: ConfigStoreMap,
  theme: ThemePreference
): string {
  const payload = {
    app: 'Painel Financeiro',
    version: 3,
    exportedAt: new Date().toISOString(),
    theme,
    data: {
      lancamentos: rows,
      categorias: configs.categorias,
      regras: configs.regras.rules,
      formatos: configs.formatos.formats,
      metas: configs.metas,
      assinaturas: configs.assinaturas,
      auditoria: configs.auditoria,
      interface: configs.interface,
      economia: configs.economia,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function exportBackupJson(
  rows: Transaction[],
  configs: ConfigStoreMap,
  theme: ThemePreference
): void {
  const json = buildBackupJsonString(rows, configs, theme);
  downloadBlob(
    `painel-financeiro-backup-${stamp()}.json`,
    new Blob([json], { type: 'application/json' })
  );
}

export interface ParsedBackupPayload {
  rows: Transaction[];
  configs: Partial<ConfigStoreMap>;
  theme?: ThemePreference;
  exportedAt?: string;
}

export function parseBackupText(text: string): ParsedBackupPayload {
  const obj = JSON.parse(text);
  const d = obj && obj.data ? obj.data : obj;
  if (!d || !Array.isArray(d.lancamentos)) {
    throw new Error('Arquivo JSON inválido: lista "lancamentos" ausente.');
  }
  const rows: Transaction[] = d.lancamentos
    .filter((r: unknown): r is Record<string, unknown> => {
      const rec = r as Record<string, unknown>;
      return (
        Boolean(rec) &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(rec.date || '')) &&
        typeof rec.val === 'number' &&
        Number.isFinite(rec.val)
      );
    })
    .map((r: Record<string, unknown>, i: number) =>
      migrateRow({
        id: Number(r.id) || i + 1,
        date: String(r.date),
        bank: String(r.bank || ''),
        desc: String(r.desc || ''),
        cat: String(r.cat || 'Outros'),
        val: Math.round(Number(r.val) * 100) / 100,
        mod: String(r.mod || '') as Transaction['mod'],
        kind: (r.kind === 'fixa' || r.kind === 'variavel' ? r.kind : '') as Transaction['kind'],
        ign: Boolean(r.ign),
        orig: String(r.orig || ''),
      })
    );

  const configs: Partial<ConfigStoreMap> = {};
  if (d.categorias) configs.categorias = d.categorias;
  if (Array.isArray(d.regras)) {
    configs.regras = { v: 2, rules: d.regras.map((r: Record<string, unknown>) => normRule(r)) };
  }
  if (Array.isArray(d.formatos)) {
    configs.formatos = { v: 1, formats: d.formatos };
  }
  if (d.metas) configs.metas = d.metas;
  if (d.assinaturas) configs.assinaturas = d.assinaturas;
  if (d.auditoria) configs.auditoria = d.auditoria;
  if (d.interface) configs.interface = d.interface;
  if (d.economia) configs.economia = d.economia;

  return {
    rows,
    configs,
    theme: obj.theme === 'light' || obj.theme === 'dark' || obj.theme === 'auto' ? obj.theme : undefined,
    exportedAt: typeof obj?.exportedAt === 'string' ? obj.exportedAt : undefined,
  };
}

export async function parseBackupFile(file: File): Promise<ParsedBackupPayload> {
  const text = await file.text();
  return parseBackupText(text);
}
