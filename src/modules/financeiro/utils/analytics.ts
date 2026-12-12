import type {
  AnalysisPeriod,
  AuditConfig,
  BudgetConfig,
  CategoryConfig,
  EconomyConfig,
  SubsConfig,
  Transaction,
} from '../types/finance';
import {
  MES,
  brl,
  curYM,
  dim,
  dmy,
  dupKey,
  keyNorm,
  mean,
  med,
  mname,
  norm,
  pad,
  pct,
  prevYM,
  sum,
  ymOf,
} from './format';
import { DEFAULT_FIXED_PRESERVED, catMap } from './financeRules';

export const monthsOf = (rs: Transaction[]): string[] =>
  [...new Set(rs.map((r) => r.date.slice(0, 7)))].sort();

export function fullMonths(rs: Transaction[]): string[] {
  const ms = monthsOf(rs);
  if (ms.length < 2) return ms;
  const last = ms[ms.length - 1];
  const md = Math.max(...rs.filter((r) => r.date.startsWith(last)).map((r) => +r.date.slice(8)));
  return md < 25 ? ms.slice(0, -1) : ms;
}

export function latestDataYM(rows: Transaction[]): string {
  const ds = rows.map((r) => r.date).filter(Boolean).sort();
  return ds.length ? ds[ds.length - 1].slice(0, 7) : '';
}

export function smartDefaultAP(rows: Transaction[]): AnalysisPeriod {
  const cur = curYM();
  const hasCur = rows.some((r) => r.date && r.date.startsWith(cur));
  const ym = hasCur ? cur : latestDataYM(rows) || cur;
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { mode: 'month', ym, d0: `${ym}-01`, d1: `${ym}-${pad(last)}` };
}

export function apMatch(r: Transaction, ap: AnalysisPeriod): boolean {
  return (!ap.d0 || r.date >= ap.d0) && (!ap.d1 || r.date <= ap.d1);
}

export function refMonth(rows: Transaction[], excFn: (r: Transaction) => boolean): string {
  const c = curYM();
  const ex = rows.filter((r) => r.val < 0 && !excFn(r));
  if (ex.some((r) => r.date.startsWith(c))) return c;
  const ms = [...new Set(ex.map((r) => ymOf(r.date)))].sort();
  return ms.length ? ms[ms.length - 1] : c;
}

export function apRefMonth(
  ap: AnalysisPeriod,
  rows: Transaction[],
  excFn: (r: Transaction) => boolean
): string {
  if (ap.mode === 'month' && /^\d{4}-\d{2}$/.test(ap.ym || '')) return ap.ym;
  if (ap.d1 && /^\d{4}-\d{2}/.test(ap.d1)) return ap.d1.slice(0, 7);
  if (ap.d0 && /^\d{4}-\d{2}/.test(ap.d0)) return ap.d0.slice(0, 7);
  return refMonth(rows, excFn);
}

export function fmtApDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
  const [y, m, d] = iso.split('-');
  const curY = String(new Date().getFullYear());
  if (y !== curY) return `${d}/${m}/${y}`;
  return `${d}/${(MES[+m - 1] || '').toLowerCase()}`;
}

export function apNoticeText(ap: AnalysisPeriod): string {
  if (ap.d0 && ap.d1) return `Análise restrita a: ${fmtApDate(ap.d0)} a ${fmtApDate(ap.d1)}`;
  if (ap.d0) return `Análise restrita a: a partir de ${fmtApDate(ap.d0)}`;
  if (ap.d1) return `Análise restrita a: até ${fmtApDate(ap.d1)}`;
  return 'Análise restrita a: todo o histórico';
}

export function isExcludedRow(
  r: Transaction,
  catCfg: CategoryConfig,
  ignoreNeutral: boolean
): boolean {
  return Boolean(r.ign) || (ignoreNeutral && catCfg.excl.includes(r.cat));
}

export function spendBy(
  rows: Transaction[],
  ym: string,
  excFn: (r: Transaction) => boolean,
  maxDay?: number
): Record<string, number> {
  const by: Record<string, number> = {};
  rows.forEach((r) => {
    if (
      r.val < 0 &&
      !excFn(r) &&
      r.date.startsWith(ym) &&
      (!maxDay || +r.date.slice(8, 10) <= maxDay)
    ) {
      const c = r.cat || 'Sem categoria';
      by[c] = (by[c] || 0) - r.val;
    }
  });
  return by;
}

export interface RecurringItem {
  desc: string;
  cat: string;
  sign: number;
  items: Transaction[];
  months: number;
  per: number;
  avg: number;
  cv: number;
  nM: number;
  dsd: number;
  fx: boolean;
  vr: boolean;
}

export function recurring(rs: Transaction[]): RecurringItem[] {
  const ms = monthsOf(rs);
  const nM = ms.length;
  if (nM < 2) return [];
  const g: Record<string, { desc: string; cat: string; sign: number; items: Transaction[] }> = {};
  rs.forEach((r) => {
    const k = (r.val < 0 ? 'o' : 'i') + '|' + keyNorm(r.desc);
    if (!g[k]) {
      g[k] = {
        desc: r.desc.replace(/\s*-?\s*Parcela\s*\d+\/\d+/i, ''),
        cat: r.cat || 'Sem categoria',
        sign: r.val < 0 ? -1 : 1,
        items: [],
      };
    }
    g[k].items.push(r);
  });
  return Object.values(g)
    .map((x) => {
      const mm = new Set(x.items.map((i) => i.date.slice(0, 7)));
      const am = x.items.map((i) => Math.abs(i.val));
      const avg = mean(am);
      const sd = Math.sqrt(mean(am.map((a) => (a - avg) ** 2)));
      const dd = x.items.map((i) => +i.date.slice(8));
      const dm = mean(dd);
      const dsd = Math.sqrt(mean(dd.map((a) => (a - dm) ** 2)));
      const fx = x.items.filter((i) => i.kind === 'fixa').length > x.items.length / 2;
      const vr = x.items.filter((i) => i.kind === 'variavel').length > x.items.length / 2;
      return {
        ...x,
        months: mm.size,
        per: x.items.length / mm.size,
        avg,
        cv: avg ? sd / avg : 0,
        nM,
        dsd,
        fx,
        vr,
      };
    })
    .filter(
      (x) =>
        !x.vr &&
        (x.fx
          ? x.months >= 2
          : x.months >= Math.max(2, Math.ceil(nM * 0.6)) && x.per <= 1.5 && x.dsd <= 4)
    )
    .sort((a, b) => b.avg - a.avg);
}

export interface SubItem {
  k: string;
  name: string;
  habit: number;
  day: number;
  paid: boolean;
  paidDay: string;
  change: { from: number; to: number; pct: number } | null;
  marked: boolean;
  ref: string;
}

export function subsData(
  rows: Transaction[],
  ap: AnalysisPeriod,
  catCfg: CategoryConfig,
  subsCfg: SubsConfig,
  excFn: (r: Transaction) => boolean
): SubItem[] {
  const ref = apRefMonth(ap, rows, excFn);
  const W3 = [ref, prevYM(ref), prevYM(ref, 2)];
  const exc2 = new Set(catCfg.excl);
  const groups: Record<string, Transaction[]> = {};
  const out: SubItem[] = [];

  rows.forEach((r) => {
    if (r.val >= 0 || r.ign || (ap.d1 && r.date > ap.d1)) return;
    const k = keyNorm(r.desc);
    if (!k) return;
    (groups[k] = groups[k] || []).push(r);
  });

  Object.entries(groups).forEach(([k, gRows]) => {
    if (subsCfg.ignored.includes(k)) return;
    const byM: Record<string, Transaction[]> = {};
    gRows.forEach((r) => {
      (byM[ymOf(r.date)] = byM[ymOf(r.date)] || []).push(r);
    });
    const mo = Object.keys(byM)
      .sort()
      .map((m) => ({
        m,
        val: -sum(byM[m].map((x) => x.val)),
        n: byM[m].length,
        day: +byM[m][0].date.slice(8, 10),
        row: byM[m][byM[m].length - 1],
      }));
    const marked = subsCfg.marked.includes(k);
    const last = mo.slice(-3);
    if (!marked) {
      if (gRows.every((r) => exc2.has(r.cat)) || mo.some((x) => x.n > 2)) return;
      const pres = mo.filter((x) => W3.includes(x.m));
      if (pres.length < 2 || !pres.some((x) => x.m === ref || x.m === W3[1])) return;
      const m0 = med(last.map((x) => x.val));
      const d0 = med(last.map((x) => x.day));
      if (last.some((x) => Math.abs(x.val - m0) > m0 * 0.35 || Math.abs(x.day - d0) > 7)) return;
    }
    const day = Math.round(med(last.map((x) => x.day)));
    const inRef = mo.find((x) => x.m === ref);
    const latest = inRef || mo[mo.length - 1];
    const before = mo.filter((x) => x.m < latest.m).slice(-1)[0];
    let change: { from: number; to: number; pct: number } | null = null;
    if (
      before &&
      Math.abs(latest.val - before.val) >= 0.5 &&
      Math.abs(latest.val / before.val - 1) >= 0.01
    ) {
      change = {
        from: before.val,
        to: latest.val,
        pct: (latest.val / before.val - 1) * 100,
      };
    }
    out.push({
      k,
      name: latest.row.desc,
      habit: med(last.map((x) => x.val)),
      day: Math.min(day, dim(ref)),
      paid: !!inRef,
      paidDay: inRef ? inRef.row.date : '',
      change,
      marked,
      ref,
    });
  });

  return out.sort((a, b) => a.day - b.day || a.name.localeCompare(b.name, 'pt-BR'));
}

export function dupGroups(rows: Transaction[]): Array<{ key: string; rows: Transaction[] }> {
  const g: Record<string, Transaction[]> = {};
  rows.forEach((r) => {
    const k = dupKey(r);
    (g[k] = g[k] || []).push(r);
  });
  return Object.entries(g)
    .filter(([, l]) => l.length > 1)
    .map(([k, l]) => ({ key: 'dup|' + k, rows: l }));
}

export function outliers(
  rows: Transaction[],
  excFn: (r: Transaction) => boolean
): Array<{ key: string; row: Transaction; why: string }> {
  const ex = rows.filter((r) => r.val < 0 && !excFn(r));
  const byKey: Record<string, Transaction[]> = {};
  ex.forEach((r) => {
    const k = keyNorm(r.desc);
    (byKey[k] = byKey[k] || []).push(r);
  });
  const reg = new Set(Object.keys(byKey).filter((k) => byKey[k].length >= 4));
  const byCat: Record<string, Transaction[]> = {};
  ex.forEach((r) => {
    if (!reg.has(keyNorm(r.desc))) {
      const c = r.cat || 'Sem categoria';
      (byCat[c] = byCat[c] || []).push(r);
    }
  });
  const out: Array<{ key: string; row: Transaction; why: string }> = [];
  ex.forEach((r) => {
    const a = Math.abs(r.val);
    const k = keyNorm(r.desc);
    let why = '';
    if (reg.has(k)) {
      const h = byKey[k].map((x) => Math.abs(x.val));
      const m = med(h);
      const mad = med(h.map((x) => Math.abs(x - m)));
      if (a > m * 2.5 && a - m > Math.max(80, 4 * 1.4826 * mad)) {
        why = `${pct((a / m - 1) * 100)} acima do habitual de "${r.desc}"`;
      }
    } else {
      const h = (byCat[r.cat || 'Sem categoria'] || []).map((x) => Math.abs(x.val));
      if (h.length >= 8) {
        const m = med(h);
        const mad = med(h.map((x) => Math.abs(x - m)));
        if (a > 2 * m && a > m + 3.5 * 1.4826 * Math.max(mad, m * 0.1)) {
          why = `${(a / m).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}x a mediana da categoria "${r.cat || 'Sem categoria'}"`;
        }
      }
    }
    if (why) out.push({ key: `out|${r.date}|${r.desc}|${r.val.toFixed(2)}|${r.bank}`, row: r, why });
  });
  return out.sort((a, b) => Math.abs(b.row.val) - Math.abs(a.row.val));
}

export interface IrrFlag {
  t: 'dup' | 'out';
  key: string;
  why?: string;
}

export interface IrrDataResult {
  n: number;
  ids: Record<number, IrrFlag[]>;
  dismissed: number;
}

export function computeIrrData(
  rows: Transaction[],
  audCfg: AuditConfig,
  excFn: (r: Transaction) => boolean,
  fmatchFn: (r: Transaction) => boolean
): IrrDataResult {
  const dis = new Set(audCfg.dismissed);
  const ids: Record<number, IrrFlag[]> = {};
  let n = 0;
  let dismissed = 0;

  dupGroups(rows).forEach((g) => {
    if (!g.rows.some(fmatchFn)) return;
    if (dis.has(g.key)) {
      dismissed++;
      return;
    }
    n++;
    g.rows.forEach((r) => {
      (ids[r.id] = ids[r.id] || []).push({ t: 'dup', key: g.key });
    });
  });

  outliers(rows, excFn).forEach((o) => {
    if (!fmatchFn(o.row)) return;
    if (dis.has(o.key)) {
      dismissed++;
      return;
    }
    n++;
    (ids[o.row.id] = ids[o.row.id] || []).push({ t: 'out', key: o.key, why: o.why });
  });

  return { n, ids, dismissed };
}

export const ECON_PROFILES = [
  { id: 'equilibrado' as const, name: 'Equilibrado', desc: 'Mantém o padrão atual sem cortes forçados.' },
  { id: 'economico' as const, name: 'Econômico', desc: 'Corte moderado sobre gastos variáveis.' },
  { id: 'foco' as const, name: 'Foco Total', desc: 'Redução intensa para acelerar metas.' },
];

export function econVarCats(econ: EconomyConfig, catCfg: CategoryConfig): string[] {
  if (Array.isArray(econ.varCats)) {
    return econ.varCats.filter((c) => catCfg.out.includes(c));
  }
  const fix = new Set(DEFAULT_FIXED_PRESERVED.map((c) => catMap(c, catCfg.ren)));
  return catCfg.out.filter((c) => !fix.has(c));
}

export const TIPS: Record<string, { t: string; c: number; x: string }> = {
  'Alimentação (Restaurantes)': {
    t: 'Restaurantes e delivery',
    c: 20,
    x: 'Planeje marmitas semanais e limite o delivery a ocasiões definidas.',
  },
  'Bebidas e Festas': {
    t: 'Bares e festas',
    c: 25,
    x: 'Defina um teto por saída e acompanhe gastos de conveniência.',
  },
  'Alimentação (Mercado)': {
    t: 'Compras de mercado',
    c: 10,
    x: 'Compre com lista fechada e compare atacado para itens de despensa.',
  },
  Transporte: {
    t: 'Transporte por app e carro',
    c: 20,
    x: 'Agrupe deslocamentos e avalie transporte público em horários de pico.',
  },
  Viagens: {
    t: 'Viagens',
    c: 15,
    x: 'Crie uma reserva mensal dedicada para viagens em vez de concentrar em um mês.',
  },
  'Lazer e Entretenimento': {
    t: 'Lazer e entretenimento',
    c: 15,
    x: 'Alterne serviços de streaming e revise ingressos/assinaturas pouco usados.',
  },
  Vestuário: {
    t: 'Vestuário',
    c: 25,
    x: 'Aguarde 48 horas antes de compras por impulso.',
  },
  Presentes: {
    t: 'Presentes',
    c: 20,
    x: 'Mapeie datas anuais e dilua os gastos ao longo do ano.',
  },
  'Saúde e Bem-Estar': {
    t: 'Saúde e bem-estar',
    c: 10,
    x: 'Use genéricos quando aplicável e revise mensalidades recorrentes.',
  },
  'Serviços e Assinaturas': {
    t: 'Serviços e assinaturas',
    c: 15,
    x: 'Renegocie planos de telefonia/internet e cancele assinaturas ociosas.',
  },
};

export interface PriorityTip {
  t: string;
  ev: string;
  x: string;
  m: string;
  save: number;
  score: number;
}

export function computePriorityTips(rs: Transaction[], catCfg: CategoryConfig): PriorityTip[] {
  const inc = sum(rs.filter((r) => r.val > 0).map((r) => r.val));
  const outs = rs.filter((r) => r.val < 0);
  const ms = monthsOf(rs);
  const fm = fullMonths(rs);
  const nM = Math.max(1, ms.length);
  const cm: Record<string, Record<string, number>> = {};

  outs.forEach((r) => {
    const cn = r.cat || 'Sem categoria';
    const c = (cm[cn] = cm[cn] || {});
    const k = r.date.slice(0, 7);
    c[k] = (c[k] || 0) - r.val;
  });

  const avgOut = mean(fm.map((m) => sum(Object.values(cm).map((c) => c[m] || 0))));
  const outTips: PriorityTip[] = [];

  Object.entries(cm).forEach(([cat, c]) => {
    const tipKey = Object.keys(TIPS).find((k) => catMap(k, catCfg.ren) === cat);
    if (!tipKey) return;
    const tp = TIPS[tipKey];
    const v = fm.map((m) => c[m] || 0);
    const avg = mean(v);
    const share = avgOut ? (avg / avgOut) * 100 : 0;
    const pk = v.length ? Math.max(...v) : 0;
    const pi = v.indexOf(pk);
    const others = mean(v.filter((_, i) => i !== pi));
    const spike = fm.length >= 3 && pk > others * 1.3 && pk - others >= 100;
    const l = v[v.length - 1] || 0;
    const p = v[v.length - 2] || 0;
    const grow = fm.length >= 2 && p > 0 && l > p * 1.2 && l - p >= 60;
    if (!(share >= 8 || spike || grow)) return;
    const ev = [`Média de ${brl(avg)}/mês (${pct(share)} das saídas)`];
    if (spike) ev.push(`pico em ${MES[+fm[pi].slice(5) - 1]} ${fm[pi].slice(0, 4)}: ${brl(pk)}`);
    if (grow) ev.push(`alta de ${pct((l / p - 1) * 100)} no último mês completo`);
    const save = (avg * tp.c) / 100;
    outTips.push({
      t: tp.t,
      ev: ev.join('; ') + '.',
      x: tp.x,
      m: `Meta: cortar ${tp.c}% ≈ ${brl(save)} / mês`,
      save,
      score: save * (spike || grow ? 1.5 : 1),
    });
  });

  const rec = recurring(rs).filter((x) => x.sign < 0);
  const subCats = ['Serviços e Assinaturas', 'Lazer e Entretenimento', 'Saúde e Bem-Estar'].map((c) =>
    catMap(c, catCfg.ren)
  );
  const subs = rec.filter((x) => x.cv <= 0.03 && x.avg <= 200 && subCats.includes(x.cat));
  if (subs.length) {
    const s = sum(subs.map((x) => x.avg));
    outTips.push({
      t: 'Assinaturas e serviços fixos',
      ev: `${subs.length} cobranças mensais fixas somam ${brl(s)}.`,
      x: 'Cancele o que não foi usado nos últimos 30 dias.',
      m: `Meta: cortar 25% ≈ ${brl(s * 0.25)} / mês`,
      save: s * 0.25,
      score: s * 0.25,
    });
  }

  const rate = inc > 0 ? (inc - -sum(outs.map((r) => r.val))) / inc : null;
  if (rate !== null && rate < 0.15) {
    const save = (inc / nM) * 0.1;
    outTips.push({
      t: rate < 0 ? 'Saídas acima da renda' : 'Reserva automática',
      ev: `${rate < 0 ? 'As saídas superam as entradas' : 'A sobra é de ' + pct(rate * 100) + ' da renda'} no período.`,
      x: 'Programe uma transferência automática logo após o salário.',
      m: `Meta: guardar ${brl(save)} / mês`,
      save,
      score: rate < 0 ? 1e6 : save,
    });
  }

  return outTips.sort((a, b) => b.score - a.score);
}

const INVT: [string, RegExp][] = [
  ['CDB', /\b(cdb|rdb)\b/],
  ['Poupança', /poupan/],
  ['Tesouro', /tesouro|selic/],
  ['LCI/LCA', /\blc[ia]\b/],
  ['Fundos', /fundo|\bfii\b/],
  ['Ações', /acoes|\bbolsa\b|corretora/],
];

export function invType(d: string): string {
  const n = norm(d);
  const t = INVT.find(([, re]) => re.test(n));
  return t ? t[0] : 'Outros investimentos';
}

export function buildFinancialContext(params: {
  allRows: Transaction[];
  shownRows: Transaction[];
  ap: AnalysisPeriod;
  catCfg: CategoryConfig;
  budCfg: BudgetConfig;
  subsCfg: SubsConfig;
  ignoreNeutral: boolean;
  isTestMode: boolean;
}): string {
  const { allRows, shownRows, ap, catCfg, budCfg, subsCfg, ignoreNeutral, isTestMode } = params;
  const excFn = (r: Transaction) => isExcludedRow(r, catCfg, ignoreNeutral);
  const inc = sum(shownRows.filter((r) => r.val > 0).map((r) => r.val));
  const out = -sum(shownRows.filter((r) => r.val < 0).map((r) => r.val));

  const byCat: Record<string, number> = {};
  const byMonth: Record<string, { in: number; out: number }> = {};
  shownRows.forEach((r) => {
    if (r.val < 0) {
      const c = r.cat || 'Sem categoria';
      byCat[c] = (byCat[c] || 0) - r.val;
    }
    const m = ymOf(r.date);
    if (!byMonth[m]) byMonth[m] = { in: 0, out: 0 };
    if (r.val > 0) byMonth[m].in += r.val;
    else byMonth[m].out -= r.val;
  });

  const topCats = Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([c, v]) => `- ${c}: ${brl(v)}`)
    .join('\n');

  const mList = Object.entries(byMonth)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-6)
    .map(([m, v]) => `- ${m}: Entradas ${brl(v.in)}, Saídas ${brl(v.out)}, Saldo ${brl(v.in - v.out)}`)
    .join('\n');

  const invCat = catMap('Investimentos', catCfg.ren);
  const invRows = allRows.filter((r) => r.cat === invCat && (!ap.d1 || r.date <= ap.d1));
  const pat = sum(invRows.map((r) => -r.val));

  const refM = apRefMonth(ap, allRows, excFn);
  const curBud = spendBy(allRows, refM, excFn);
  const buds = Object.entries(budCfg.tetos)
    .filter(([, v]) => v > 0)
    .map(([c, t]) => `- ${c}: gasto ${brl(curBud[c] || 0)} de teto ${brl(t)}`)
    .join('\n');

  const subs = subsData(allRows, ap, catCfg, subsCfg, excFn)
    .slice(0, 12)
    .map((s) => `- ${s.name}: ~${brl(s.habit)}/mês (dia ${s.day})`)
    .join('\n');

  const recent = shownRows
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 25)
    .map((r) => `${r.date} | ${r.bank} | ${r.desc} | ${r.cat} | ${r.val.toFixed(2)}`)
    .join('\n');

  return `Resumo Financeiro Atual (${isTestMode ? 'MODO SANDBOX' : 'DADOS REAIS DO USUÁRIO'} · ${apNoticeText(ap)}):
- Lançamentos analisados: ${shownRows.length}
- Total de Entradas: ${brl(inc)}
- Total de Saídas: ${brl(out)}
- Saldo do período: ${brl(inc - out)}
- Patrimônio Alocado (Investimentos): ${brl(pat)}

Principais Categorias de Gasto:
${topCats || 'Sem gastos no período.'}

Evolução Mensal (últimos meses):
${mList || 'Sem histórico mensal.'}

Metas de Orçamento (${mname(refM)}):
${buds || 'Nenhuma meta cadastrada.'}

Assinaturas / Contas Fixas Identificadas:
${subs || 'Nenhuma assinatura identificada.'}

Últimos 25 Lançamentos:
${recent || 'Nenhum lançamento.'}`;
}

export function escHtml(s: unknown): string {
  return String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  );
}

export function mdToSafeHtml(md: string): string {
  const inline = (s: string) => {
    let t = escHtml(s);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    return t;
  };
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inUl = false;
  let inOl = false;
  let inTbl = false;

  const closeLists = () => {
    if (inUl) {
      html += '</ul>';
      inUl = false;
    }
    if (inOl) {
      html += '</ol>';
      inOl = false;
    }
  };
  const closeTbl = () => {
    if (inTbl) {
      html += '</tbody></table>';
      inTbl = false;
    }
  };

  for (const raw of lines) {
    const l = raw.trim();
    if (!l) {
      closeLists();
      closeTbl();
      continue;
    }
    if (/^\|.*\|$/.test(l)) {
      closeLists();
      const cols = l
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      if (cols.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (!inTbl) {
        html += '<table><thead><tr>' + cols.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
        inTbl = true;
      } else {
        html += '<tr>' + cols.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
      }
      continue;
    }
    closeTbl();
    const hm = /^(#{1,4})\s+(.*)$/.exec(l);
    if (hm) {
      closeLists();
      const lv = hm[1].length <= 2 ? 'h3' : 'h4';
      html += `<${lv}>${inline(hm[2])}</${lv}>`;
      continue;
    }
    const um = /^[-*]\s+(.*)$/.exec(l);
    if (um) {
      if (inOl) {
        html += '</ol>';
        inOl = false;
      }
      if (!inUl) {
        html += '<ul>';
        inUl = true;
      }
      html += `<li>${inline(um[1])}</li>`;
      continue;
    }
    const om = /^\d+[.)]\s+(.*)$/.exec(l);
    if (om) {
      if (inUl) {
        html += '</ul>';
        inUl = false;
      }
      if (!inOl) {
        html += '<ol>';
        inOl = true;
      }
      html += `<li>${inline(om[1])}</li>`;
      continue;
    }
    closeLists();
    html += `<p>${inline(l)}</p>`;
  }
  closeLists();
  closeTbl();
  return html || '<p></p>';
}

export { dmy };
