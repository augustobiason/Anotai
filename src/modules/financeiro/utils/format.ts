export const MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export const pad = (n: number): string => String(n).padStart(2, '0');

export const safeHex = (c?: string, fb = '#A94A2A'): string =>
  /^#[0-9a-fA-F]{6}$/.test(String(c || '')) ? String(c) : fb;

export const safeCsvCell = (v: unknown): string => {
  const s = String(v == null ? '' : v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
};

export const norm = (s: unknown): string =>
  String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export const brl = (v: number): string =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const pct = (x: number): string =>
  Number(x || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';

export const sum = (a: number[]): number => a.reduce((s, x) => s + x, 0);

export const mean = (a: number[]): number => (a.length ? sum(a) / a.length : 0);

export const med = (a: number[]): number => {
  const v = [...a].sort((x, y) => x - y);
  const n = v.length;
  if (!n) return 0;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
};

export const dmy = (d: string): string => String(d || '').split('-').reverse().join('/');

export const ymOf = (d: string): string => String(d || '').slice(0, 7);

export const mlab = (k: string): string => {
  const monthIdx = Number(k.slice(5, 7)) - 1;
  return `${MES[monthIdx] || k.slice(5, 7)} ${k.slice(0, 4)}`;
};

export const az = (a: string, b: string): number =>
  String(a).localeCompare(String(b), 'pt-BR', { sensitivity: 'base' });

export const dim = (ym: string): number => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};

export const curYM = (): string => {
  const t = new Date();
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}`;
};

export const prevYM = (ym: string, k = 1): string => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 - k, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

export const apFromYm = (ym: string) => ({
  mode: 'month' as const,
  ym,
  d0: `${ym}-01`,
  d1: `${ym}-${pad(dim(ym))}`,
});

export const mname = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
};

export const isoOffset = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const stamp = (): string => new Date().toISOString().slice(0, 10);

export const nowHM = (): string =>
  new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export const TAGRE = /(^|\s)#([\p{L}\p{N}_-]+)/gu;

export const tagsOf = (d: string): string[] => {
  const t: string[] = [];
  String(d || '').replace(TAGRE, (m, _a, b: string) => {
    t.push(b.toLowerCase());
    return m;
  });
  return [...new Set(t)];
};

export const hasTag = (desc: string, t: string): boolean =>
  tagsOf(desc).includes(String(t || '').toLowerCase());

export const keyNorm = (d: string): string =>
  norm(d)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/parcela\s*\d+\/\d+/g, ' ')
    .replace(/[0-9*_.\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const dupKey = (r: { date: string; desc: string; val: number }): string =>
  `${r.date}|${r.desc}|${Number(r.val || 0).toFixed(2)}`;

export const dupId = (r: { date: string; desc: string; val: number; bank: string }): string =>
  `${r.date}|${norm(r.desc)}|${Number(r.val || 0).toFixed(2)}|${r.bank}`;
