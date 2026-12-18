import type {
  AuditConfig,
  BankFormat,
  BudgetConfig,
  CategoryConfig,
  CategoryMetaItem,
  CustomRule,
  EconomyConfig,
  InterfaceConfig,
  Modality,
  PartnerConfig,
  SubsConfig,
  Transaction,
  TxKind,
} from '../types/finance';
import { az, hasTag, norm, safeHex } from './format';
import { calculateSplitAmounts, restorePrivateAmount } from './coupleSplit';

export const DEFAULT_OUT = [
  'Alimentação (Mercado)',
  'Alimentação (Restaurantes)',
  'Bebidas e Festas',
  'Educação',
  'Impostos e Tarifas',
  'Lazer e Entretenimento',
  'Moradia e Contas',
  'Outros',
  'Presentes',
  'Saúde e Bem-Estar',
  'Serviços e Assinaturas',
  'Trabalho',
  'Transporte',
  'Transporte Público',
  'Vestuário',
  'Viagens',
];

export const DEFAULT_IN = [
  'Salário',
  'Benefício',
  'Bônus / 13º',
  'Freela / Renda Extra',
  'Reembolsos e Estornos',
  'Outros',
];

export const DEFAULT_NEUTRAL = [
  'Investimentos',
  'Pagamento de Fatura',
  'Reembolsáveis',
  'Transferências entre Contas',
];

export const CAT_ICONS = [
  'shopping-cart',
  'utensils',
  'wine',
  'graduation-cap',
  'landmark',
  'film',
  'home',
  'package',
  'gift',
  'heart-pulse',
  'smartphone',
  'briefcase',
  'car',
  'bus',
  'shirt',
  'plane',
  'trending-up',
  'credit-card',
  'arrow-left-right',
  'rotate-ccw',
  'wallet',
  'coins',
  'banknote',
  'piggy-bank',
  'receipt',
  'coffee',
  'dumbbell',
  'stethoscope',
  'music',
  'gamepad-2',
  'wrench',
  'zap',
  'shield',
  'trophy',
  'baby',
  'dog',
] as const;

export const DEFAULT_CAT_META: Record<string, CategoryMetaItem> = {
  'Alimentação (Mercado)': { color: '#2F6F4E', icon: 'shopping-cart' },
  'Alimentação (Restaurantes)': { color: '#D47251', icon: 'utensils' },
  'Bebidas e Festas': { color: '#B45309', icon: 'wine' },
  Educação: { color: '#2563EB', icon: 'graduation-cap' },
  'Impostos e Tarifas': { color: '#7C3AED', icon: 'receipt' },
  'Lazer e Entretenimento': { color: '#DB2777', icon: 'film' },
  'Moradia e Contas': { color: '#A94A2A', icon: 'home' },
  Outros: { color: '#64748B', icon: 'package' },
  Presentes: { color: '#E11D48', icon: 'gift' },
  'Saúde e Bem-Estar': { color: '#059669', icon: 'heart-pulse' },
  'Serviços e Assinaturas': { color: '#4F46E5', icon: 'smartphone' },
  Trabalho: { color: '#0F766E', icon: 'briefcase' },
  Transporte: { color: '#EA580C', icon: 'car' },
  'Transporte Público': { color: '#0284C7', icon: 'bus' },
  Vestuário: { color: '#9333EA', icon: 'shirt' },
  Viagens: { color: '#0D9488', icon: 'plane' },
  Salário: { color: '#2F6F4E', icon: 'wallet' },
  Benefício: { color: '#00A86B', icon: 'coins' },
  'Bônus / 13º': { color: '#15803D', icon: 'trophy' },
  'Freela / Renda Extra': { color: '#0D9488', icon: 'banknote' },
  'Reembolsos e Estornos': { color: '#0284C7', icon: 'rotate-ccw' },
  Investimentos: { color: '#4F46E5', icon: 'trending-up' },
  'Pagamento de Fatura': { color: '#64748B', icon: 'credit-card' },
  Reembolsáveis: { color: '#A86414', icon: 'receipt' },
  'Transferências entre Contas': { color: '#0EA5E9', icon: 'arrow-left-right' },
};

export const PAL = [
  '#A94A2A',
  '#2F6F4E',
  '#2563EB',
  '#A86414',
  '#7C3AED',
  '#0D9488',
  '#DB2777',
  '#EA580C',
  '#0284C7',
  '#059669',
  '#9333EA',
  '#64748B',
];

export const GRAY = '#7A756D';

export const BANK_OFFICIAL: Record<string, { bg: string; fg: string }> = {
  nubank: { bg: '#6E4E8E', fg: '#FFFFFF' },
  santander: { bg: '#B23B38', fg: '#FFFFFF' },
  'banco do brasil': { bg: '#B68E2E', fg: '#1F1E1C' },
  bb: { bg: '#B68E2E', fg: '#1F1E1C' },
  ticket: { bg: '#8E3A4D', fg: '#FFFFFF' },
  pluxee: { bg: '#357F5B', fg: '#FFFFFF' },
  amazon: { bg: '#485B70', fg: '#FFFFFF' },
};

export const LEGACY_BANK_HEX = new Set([
  '#820AD1',
  '#EC0000',
  '#F9DD16',
  '#B8001F',
  '#00EB5E',
  '#232F3E',
]);

export const BANK_ABBR: Record<string, string> = {
  nubank: 'NUB',
  'nu pagamentos': 'NUB',
  santander: 'SAN',
  'banco do brasil': 'BB',
  bb: 'BB',
  ticket: 'TKT',
  pluxee: 'PLX',
  sodexo: 'PLX',
  amazon: 'AMZ',
  itau: 'ITA',
  bradesco: 'BRA',
  inter: 'INT',
  c6: 'C6B',
  'c6 bank': 'C6B',
  caixa: 'CEF',
};

export function bankAbbr(name: string, formats: BankFormat[] = []): string {
  const n = norm(name);
  if (!n) return '';
  const fmt = formats.find((f) => norm(f.name) === n);
  if (fmt?.abbr && fmt.abbr.trim()) return fmt.abbr.trim().toUpperCase().slice(0, 6);
  if (BANK_ABBR[n]) return BANK_ABBR[n];
  for (const [k, v] of Object.entries(BANK_ABBR)) {
    if (n.includes(k)) return v;
  }
  const clean = n.replace(/[^a-z0-9]/g, '').toUpperCase();
  return (clean || 'BCO').slice(0, 3);
}

export function bankTheme(name: string, formats: BankFormat[] = []): { bg: string; fg: string } {
  const n = norm(name);
  const f = formats.find((x) => norm(x.name) === n);
  if (f && f.color) {
    const hex = safeHex(f.color, '#A94A2A').toUpperCase();
    if (!LEGACY_BANK_HEX.has(hex)) {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      return { bg: hex, fg: lum > 0.62 ? '#1F1E1C' : '#FFFFFF' };
    }
  }
  for (const [k, v] of Object.entries(BANK_OFFICIAL)) {
    if (n === k || n.includes(k)) return v;
  }
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { bg: PAL[h % PAL.length], fg: '#FFFFFF' };
}

export const LEGACY_CAT_MAP: Record<string, string> = {
  Lazer: 'Lazer e Entretenimento',
  Casa: 'Moradia e Contas',
  'Fatura de Cartão': 'Pagamento de Fatura',
  'Saúde/Bem-Estar/Estética': 'Saúde e Bem-Estar',
  'Serviços e tecnologia': 'Serviços e Assinaturas',
  'Transporte (público)': 'Transporte Público',
  Freela: 'Freela / Renda Extra',
  Bônus: 'Bônus / 13º',
  Empréstimo: 'Outros',
};

export const MODS: Modality[] = ['', 'Crédito', 'Débito', 'Dinheiro', 'Pix', 'Benefício'];

export const MAPA: Record<string, string> = {
  autopass: 'Transporte Público',
  'bilhete unico': 'Transporte Público',
  sptrans: 'Transporte Público',
  'emv metro': 'Transporte Público',
  'metro*': 'Transporte Público',
  'passagem metro': 'Transporte Público',
  aliansce: 'Transporte',
  biapark: 'Transporte',
  'escala stop': 'Transporte',
  'felix fagundes posto': 'Transporte',
  'posto pauliceia': 'Transporte',
  preferencepark: 'Transporte',
  'unidas locadora': 'Transporte',
  uber: 'Transporte',
  barerestaurante: 'Alimentação (Restaurantes)',
  'buona fatia': 'Alimentação (Restaurantes)',
  'chevere cozinha': 'Alimentação (Restaurantes)',
  jaffa: 'Alimentação (Restaurantes)',
  keeta: 'Alimentação (Restaurantes)',
  'zig *tropico': 'Alimentação (Restaurantes)',
  dieusimenehilaire: 'Alimentação (Mercado)',
  'estacao das frutas': 'Alimentação (Mercado)',
  'familia ting': 'Alimentação (Mercado)',
  meyreyumiushida: 'Alimentação (Mercado)',
  'mp *60575524claud': 'Alimentação (Mercado)',
  'mp *eudesdeolivei': 'Alimentação (Mercado)',
  'mp *frutas': 'Alimentação (Mercado)',
  'mp *yurianjosdear': 'Alimentação (Mercado)',
  'sacolao higienopolis': 'Alimentação (Mercado)',
  'cervejaria 2 irmas': 'Bebidas e Festas',
  oxxo: 'Bebidas e Festas',
  marcosmariano: 'Bebidas e Festas',
  lucianoaparecidog: 'Bebidas e Festas',
  andreaugustode: 'Bebidas e Festas',
  convenincia: 'Bebidas e Festas',
  'boteco mondego': 'Bebidas e Festas',
  'ze bolim': 'Bebidas e Festas',
  'banca do paulo afonso': 'Educação',
  bombonier: 'Saúde e Bem-Estar',
  bordao: 'Saúde e Bem-Estar',
  drogaria: 'Saúde e Bem-Estar',
  'ferreiro barber': 'Saúde e Bem-Estar',
  zigpay: 'Saúde e Bem-Estar',
  'atos departamento': 'Moradia e Contas',
  shopee: 'Moradia e Contas',
  'zw presentes': 'Moradia e Contas',
  comgas: 'Moradia e Contas',
  'condominio edificio manaca': 'Moradia e Contas',
  'enel distribuicao': 'Moradia e Contas',
  grpqa: 'Moradia e Contas',
  pernambucanas: 'Vestuário',
  'guarda chuva': 'Vestuário',
  aliexpress: 'Vestuário',
  veljstore: 'Vestuário',
  'loja 31 - sapattu': 'Presentes',
  'guilherme krainer': 'Presentes',
  'pix vitoria': 'Presentes',
  'vans*order': 'Presentes',
  'apple.com/bill': 'Serviços e Assinaturas',
  'conta vivo': 'Serviços e Assinaturas',
  vivoeasy: 'Serviços e Assinaturas',
  kalunga: 'Serviços e Assinaturas',
  'ministerio da defesa': 'Impostos e Tarifas',
  fmu: 'Educação',
  rendimentos: 'Investimentos',
  'transferencia realizada': 'Transferências entre Contas',
  'enl parafusos': 'Trabalho',
  spfc: 'Lazer e Entretenimento',
  'sesc internet': 'Lazer e Entretenimento',
  'animall vet': 'Outros',
};

export const MAPA_SORT = Object.entries(MAPA).sort((a, b) => b[0].length - a[0].length);

export const SUB: Record<string, [string[], string][]> = {
  'banca do paulo afonso': [[['nubank'], 'Lazer e Entretenimento']],
  oxxo: [[['pluxee', 'ticket'], 'Alimentação (Mercado)']],
};

export const RULES_IN: [RegExp, string][] = [
  [/pagamento recebido|pagamento de fatura|fatura/, 'Pagamento de Fatura'],
  [/rendimento|resgate|investiment|cdb|tesouro/, 'Investimentos'],
  [/transferencia entre contas|mesma titularidade/, 'Transferências entre Contas'],
  [/reembolso|estorno|devolucao/, 'Reembolsos e Estornos'],
  [/proventos|salario|folha|holerite|vencimento/, 'Salário'],
  [/freela|honorario|prestacao de servico|nota fiscal/, 'Freela / Renda Extra'],
  [/recarga|beneficio|vale refeicao|vale alimentacao|pluxee|ticket/, 'Benefício'],
  [/bonus|13o|decimo terceiro|gratificacao|participacao nos lucros|plr/, 'Bônus / 13º'],
];

export const RULES: [RegExp, string][] = [
  [/\bmetro\b|bilhete unico|autopass|sptrans|cptm|onibus/, 'Transporte Público'],
  [/pagamento (de )?fatura|pagamento recebido|pgto fatura|\bfatura\b/i, 'Pagamento de Fatura'],
  [/transferencia entre contas|mesma titularidade/i, 'Transferências entre Contas'],
  [/imposto|iptu|ipva|darf|tarifa|anuidade|iof/i, 'Impostos e Tarifas'],
  [/comgas|condominio|enel|grpqa|aluguel|sabesp|vivo fibra/i, 'Moradia e Contas'],
  [/mercado|supermerc|assa[ií]|carrefour|extra|atacad|hortifruti|padaria|sacol[aã]o|pao de a/i, 'Alimentação (Mercado)'],
  [/ifood|restaurante|lanchon|pizz|burger|mc ?donald|outback|rappi|cafe|caf[eé]/i, 'Alimentação (Restaurantes)'],
  [/uber|99 ?pop|99app|posto|shell|ipiranga|sem parar|estaciona/i, 'Transporte'],
  [/drogaria|droga|farm[aá]cia|raia|pacheco|academia|smart ?fit|clinica|dentista|barbear|salao/i, 'Saúde e Bem-Estar'],
  [/netflix|spotify|cinema|ingresso|steam|playstation|disney|hbo|prime video|youtube|spfc|morumbi/i, 'Lazer e Entretenimento'],
  [/amazon|google|apple|icloud|openai|anthropic|claude|vivo|claro|tim |internet|microsoft/i, 'Serviços e Assinaturas'],
  [/curso|udemy|faculdade|escola|livraria|alura/i, 'Educação'],
  [/hotel|airbnb|latam|gol linhas|azul linhas|booking|decolar/i, 'Viagens'],
  [/investiment|cdb|tesouro|rendimento|aplica/i, 'Investimentos'],
  [/zara|renner|c&a|riachuelo|shein|netshoes|centauro/i, 'Vestuário'],
];

export const SEED_RULES: CustomRule[] = [
  { id: 1, kw: 'netflix', bank: '', cat: 'Lazer e Entretenimento', kind: 'fixa', mod: '', ign: 'nao', simp: 'Netflix', tag: '' },
  { id: 2, kw: 'spotify', bank: '', cat: 'Lazer e Entretenimento', kind: 'fixa', mod: '', ign: 'nao', simp: 'Spotify', tag: '' },
  { id: 3, kw: 'enel distribuicao', bank: '', cat: 'Moradia e Contas', kind: 'fixa', mod: '', ign: 'nao', simp: 'Enel', tag: '' },
  { id: 4, kw: 'comgas', bank: '', cat: 'Moradia e Contas', kind: 'fixa', mod: '', ign: 'nao', simp: 'Comgas', tag: '' },
  { id: 5, kw: 'uber', bank: '', cat: 'Transporte', kind: 'variavel', mod: '', ign: 'nao', simp: 'Uber', tag: '' },
  { id: 6, kw: 'estorno', bank: '', cat: 'Reembolsos e Estornos', kind: 'variavel', mod: '', ign: 'sim', simp: '', tag: '' },
  { id: 7, kw: 'reembolso', bank: '', cat: 'Reembolsos e Estornos', kind: 'variavel', mod: '', ign: 'sim', simp: '', tag: '' },
];

export const SEED_FORMATS: BankFormat[] = [
  { id: 1, name: 'Nubank', abbr: 'NUB', mode: 'cols', cData: 'date', cDesc: 'title', cValor: 'amount', cBank: '', cCat: '', inv: true, dec: '.', mod: 'Crédito', color: '#6E4E8E' },
  { id: 2, name: 'Santander', abbr: 'SAN', mode: 'cols', cData: 'Data', cDesc: 'Descrição', cValor: 'Valor', cBank: '', cCat: '', inv: false, dec: ',', mod: '', color: '#B23B38' },
  { id: 3, name: 'Amazon', abbr: 'AMZ', mode: 'amazon', cData: '', cDesc: '', cValor: '', cBank: '', cCat: '', inv: true, dec: ',', mod: 'Crédito', color: '#485B70' },
  { id: 4, name: 'BB', abbr: 'BB', mode: 'bb', cData: '', cDesc: '', cValor: '', cBank: '', cCat: '', inv: false, dec: ',', mod: '', color: '#B68E2E' },
  { id: 5, name: 'Ticket', abbr: 'TKT', mode: 'cols', cData: 'Data', cDesc: 'Estabelecimento', cValor: 'Valor', cBank: '', cCat: '', inv: false, dec: ',', mod: 'Benefício', color: '#8E3A4D' },
  { id: 6, name: 'Pluxee', abbr: 'PLX', mode: 'cols', cData: 'Data', cDesc: 'Descrição', cValor: 'Valor', cBank: '', cCat: '', inv: false, dec: ',', mod: 'Benefício', color: '#357F5B' },
  { id: 7, name: 'Planilha Integral', abbr: 'PLN', mode: 'sheet', cData: '', cDesc: '', cValor: '', cBank: '', cCat: '', inv: false, dec: 'auto', mod: '', color: '#7A756D' },
];

export const DEFAULT_FIXED_PRESERVED = [
  'Moradia e Contas',
  'Saúde e Bem-Estar',
  'Educação',
  'Transporte Público',
];

export const DEFHIDE_COLS = ['sel', 'n', 'mod', 'kind', 'ign'];

export function defaultCategoryConfig(): CategoryConfig {
  return {
    v: 2,
    out: [...DEFAULT_OUT],
    inn: [...DEFAULT_IN],
    neu: [...DEFAULT_NEUTRAL],
    meta: JSON.parse(JSON.stringify(DEFAULT_CAT_META)) as Record<string, CategoryMetaItem>,
    ren: {},
    excl: [...DEFAULT_NEUTRAL],
  };
}

export function defaultBudgetConfig(): BudgetConfig {
  return { v: 1, tetos: {} };
}

export function defaultSubsConfig(): SubsConfig {
  return { v: 1, marked: [], ignored: [] };
}

export function defaultAuditConfig(): AuditConfig {
  return { dismissed: [] };
}

export function defaultInterfaceConfig(): InterfaceConfig {
  return {
    labels: {},
    order: [],
    layout: {},
    hideCols: [...DEFHIDE_COLS],
    colWidths: {},
    ignoreNeutral: true,
  };
}

export function defaultEconomyConfig(): EconomyConfig {
  return {
    v: 1,
    profile: 'economico',
    cuts: { equilibrado: 0, economico: 25, foco: 40 },
    varCats: null,
  };
}

export function defaultPartnerConfig(): PartnerConfig {
  return { partnerLink: null };
}

export function catMap(c: string, ren: Record<string, string> = {}): string {
  if (!c) return '';
  if (LEGACY_CAT_MAP[c]) return LEGACY_CAT_MAP[c];
  if (c === 'SPFC') return 'Lazer e Entretenimento';
  return ren[c] || c;
}

export function allCatsOf(cfg: CategoryConfig): string[] {
  const o = catMap('Outros', cfg.ren);
  const cmp = (a: string, b: string) => Number(a === o) - Number(b === o) || az(a, b);
  return [...new Set([...cfg.out, ...cfg.inn, ...cfg.neu])].sort(cmp);
}

export function catMetaOf(c: string, cfg: CategoryConfig): CategoryMetaItem {
  if (!c || c === 'Sem categoria') return { color: GRAY, icon: 'tag' };
  if (cfg.meta[c]) return { color: safeHex(cfg.meta[c].color, GRAY), icon: cfg.meta[c].icon || 'tag' };
  const all = allCatsOf(cfg);
  const idx = Math.max(0, all.indexOf(c));
  return { color: PAL[idx % PAL.length], icon: 'tag' };
}

export function migrateRow(r: Transaction, ren: Record<string, string> = {}): Transaction {
  const copy: Transaction = { ...r };
  const c = String(copy.cat || '').trim();
  if (c === 'SPFC') {
    copy.cat = 'Lazer e Entretenimento';
    if (!hasTag(copy.desc, 'spfc')) copy.desc = (String(copy.desc || '') + ' #SPFC').trim();
  } else if (c === 'Lazer') {
    copy.cat = 'Lazer e Entretenimento';
  } else if (LEGACY_CAT_MAP[c]) {
    copy.cat = LEGACY_CAT_MAP[c];
  } else if (ren[c]) {
    copy.cat = ren[c];
  }
  return copy;
}

export function classify0(desc: string, val: number, bk = ''): string {
  const n = norm(desc);
  const nb = norm(bk);
  if (val > 0) {
    for (const [r, c] of RULES_IN) if (r.test(n)) return c;
    return 'Outros';
  }
  for (const [k, c] of MAPA_SORT) {
    if (n.includes(k)) {
      const sr = (SUB[k] || []).find((x) => x[0].some((b) => nb.includes(b)));
      return sr ? sr[1] : c;
    }
  }
  for (const [r, c] of RULES) if (r.test(n)) return c;
  return 'Outros';
}

export function classify(desc: string, val: number, bk: string, cfg: CategoryConfig): string {
  const c = catMap(classify0(desc, val, bk), cfg.ren);
  const all = allCatsOf(cfg);
  return all.includes(c) ? c : '';
}

export const parseRuleTags = (s: string): string[] => [
  ...new Set(
    String(s || '')
      .trim()
      .split(/[\s,]+/)
      .map((x) => x.replace(/^#+/, '').trim())
      .filter(Boolean)
  ),
];

export const fmtRuleTag = (s: string): string =>
  parseRuleTags(s)
    .map((t) => '#' + t)
    .join(' ');

export function normRule(r: Partial<CustomRule>, ren: Record<string, string> = {}): CustomRule {
  const share = r.share === 'casal' || r.share === 'privado' ? r.share : '';
  const flow = r.flow === 'in' || r.flow === 'out' ? r.flow : '';
  return {
    id: Number(r.id) || Date.now(),
    kw: String(r.kw || '').trim(),
    bank: String(r.bank || '').trim(),
    flow,
    cat: catMap(String(r.cat || ''), ren),
    kind: (r.kind || '') as TxKind,
    mod: (r.mod || '') as Modality,
    simp: String(r.simp || '').trim(),
    tag: fmtRuleTag(r.tag || ''),
    ign: typeof r.ign === 'boolean' ? (r.ign ? 'sim' : 'nao') : ((r.ign || '') as '' | 'sim' | 'nao'),
    share,
  };
}

export function applyRule(row: Transaction, rules: CustomRule[], defaultCoupleId?: string): boolean {
  const txt = norm((row.orig || '') + ' ' + row.desc);
  const rb = norm(row.bank || '');
  const hit = rules
    .filter((r) => {
      const k = norm(r.kw);
      const b = norm(r.bank);
      const flow = r.flow === 'in' || r.flow === 'out' ? r.flow : '';
      // Pelo menos uma condição (palavra-chave ou banco) deve existir
      if (!k && !b) return false;
      // Se tiver palavra-chave, precisa bater no texto
      if (k && !txt.includes(k)) return false;
      // Se tiver banco, precisa bater no banco do lançamento
      if (b && b !== rb) return false;
      // Se tiver tipo de movimentação, precisa bater no sinal do valor
      if (flow === 'out' && row.val >= 0) return false;
      if (flow === 'in' && row.val <= 0) return false;
      return true;
    })
    .sort((a, b) => {
      // Regras mais genéricas (só banco) rodam primeiro; regras com kw e banco rodam por último
      const flowBoostA = a.flow ? 10 : 0;
      const flowBoostB = b.flow ? 10 : 0;
      const scoreA = (a.bank && a.kw ? 200 : a.kw ? 100 : 20) + flowBoostA + norm(a.kw).length;
      const scoreB = (b.bank && b.kw ? 200 : b.kw ? 100 : 20) + flowBoostB + norm(b.kw).length;
      return scoreA - scoreB;
    });

  if (!hit.length) return false;

  hit.forEach((r) => {
    if (r.cat) row.cat = r.cat;
    if (r.kind) row.kind = r.kind;
    if (r.bank) row.bank = r.bank;
    if (r.mod) row.mod = r.mod;
    if (r.ign === 'sim') row.ign = true;
    else if (r.ign === 'nao') row.ign = false;
    if (r.simp) row.desc = r.simp;
    if (r.tag) {
      parseRuleTags(r.tag).forEach((t) => {
        if (!hasTag(row.desc, t)) row.desc = (String(row.desc || '') + ' #' + t).trim();
      });
    }
    if (r.share === 'casal') {
      if (!row.coupleId) {
        row.coupleId = defaultCoupleId || 'couple_shared';
      }
      if (typeof row.splitPercentage !== 'number') {
        const baseTotal =
          typeof row.totalVal === 'number' && Number.isFinite(row.totalVal)
            ? row.totalVal
            : row.val;
        const split = calculateSplitAmounts(baseTotal, 50);
        row.totalVal = split.totalVal;
        row.splitPercentage = 50;
        row.val = split.myVal;
      }
    } else if (r.share === 'privado') {
      if (row.coupleId || row.sharedWith || typeof row.splitPercentage === 'number' || typeof row.totalVal === 'number') {
        row.val = restorePrivateAmount(row);
      }
      row.coupleId = null;
      row.sharedWith = null;
      row.totalVal = null;
      row.splitPercentage = null;
      row.sharedTxId = null;
      row.paidBy = null;
      row.paidByName = null;
    }
  });
  return true;
}

export function buildSandboxDemoRows(cfg: CategoryConfig): Transaction[] {
  let a = 2026;
  const R = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rnd = (min: number, max: number) => min + R() * (max - min);
  const pick = <T,>(arr: T[]): T => arr[Math.floor(R() * arr.length)];
  const out: Transaction[] = [];
  let id = 0;
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
  const LAST = '2026-10';
  const modOf = (b: string): Modality =>
    (({ Pluxee: 'Benefício', Ticket: 'Benefício', Nubank: 'Crédito', Amazon: 'Crédito' }[b] || 'Débito') as Modality);

  months.forEach((m, mi) => {
    const lim = m === LAST ? 7 : m === '2026-06' || m === '2026-09' ? 30 : 31;
    const sc = m === LAST ? 0.3 : 1;
    const add = (
      d: number,
      bank: string,
      desc: string,
      cat: string,
      val: number,
      md?: Modality,
      shared?: boolean
    ) => {
      if (d > lim) return;
      const totalVal = Math.round(val * 100) / 100;
      const myVal = shared ? Math.round((totalVal / 2) * 100) / 100 : totalVal;
      const partnerVal = shared ? Math.round((totalVal - myVal) * 100) / 100 : 0;
      out.push({
        id: ++id,
        date: `${m}-${String(d).padStart(2, '0')}`,
        bank,
        desc,
        cat,
        val: myVal,
        mod: md === undefined ? modOf(bank) : md,
        kind: '',
        ign: false,
        orig: desc,
        sharedWith: shared
          ? {
              shareId: `demo_casal_${id}`,
              partnerUid: 'casal-sandbox',
              partnerEmail: 'casal@anotai.app',
              partnerName: 'Casal (Demo)',
              totalVal,
              myVal,
              partnerVal,
              status: 'accepted',
            }
          : null,
      });
    };
    const day = () => Math.ceil(rnd(1, m === LAST ? 7 : 28));
    const n = (k: number) => Math.max(1, Math.round(k * sc));

    add(5, 'BB', 'Recebimento de Proventos SECRETARIA DE GESTAO', 'Salário', 6850, '');
    add(1, 'Pluxee', 'Recarga Pluxee Alimentação', 'Benefício', 750);
    add(1, 'Ticket', 'Crédito Ticket Refeição', 'Benefício', 600);
    if (mi === 0) add(12, 'Santander', 'Pix recebido - reembolso', 'Reembolsos e Estornos', 120, 'Pix');
    if (mi === 1) add(18, 'Santander', 'Pix recebido - Freela diagramação', 'Freela / Renda Extra', 1200, 'Pix');
    if (mi === 2) add(20, 'BB', 'Bônus de desempenho', 'Bônus / 13º', 900, '');
    if (mi === 3) add(22, 'Santander', 'Pix recebido - Freela identidade visual', 'Freela / Renda Extra', 850, 'Pix');

    add(10, 'Santander', 'Boleto Aluguel Imobiliária Paulista', 'Moradia e Contas', -2150, undefined, true);
    add(10, 'BB', 'CONDOMINIO EDIFICIO MANACA', 'Moradia e Contas', -420, undefined, true);
    add(12, 'BB', 'ENEL DISTRIBUICAO SAO PAULO', 'Moradia e Contas', -rnd(95, 150), undefined, true);
    add(15, 'BB', 'COMPANHIA DE GAS DE SP COMGAS', 'Moradia e Contas', -rnd(38, 64), undefined, true);

    add(28, 'Santander', 'Conta Vivo', 'Serviços e Assinaturas', -119.9, 'Crédito');
    add(14, 'Nubank', 'Netflix', 'Lazer e Entretenimento', -55.9, undefined, true);
    add(18, 'Nubank', 'Spotify', 'Lazer e Entretenimento', -21.9);
    add(9, 'Nubank', 'APPLE.COM/BILL SAO PAULO BRA', 'Serviços e Assinaturas', -14.9);
    add(3, 'Nubank', 'Academia Smart Fit', 'Saúde e Bem-Estar', -119.9);
    add(22, 'Amazon', 'Amazon Prime', 'Serviços e Assinaturas', -19.9);
    add(9, 'Santander', 'Spfc Socio Torcedor #SPFC', 'Lazer e Entretenimento', -49, 'Crédito');
    add(30, 'Santander', 'Boleto FMU (pós-graduação)', 'Educação', -389.9);
    add(8, 'Nubank', 'Vans*Order11084425 - Parcela ' + (mi + 3) + '/7', 'Presentes', -80);
    add(5, 'BB', 'Aplicação CDB Liquidez Diária', 'Investimentos', -800);

    for (let i = 0; i < n(7); i++) {
      const b = pick(['Pluxee', 'Pluxee', 'Nubank', 'Santander']);
      add(
        day(),
        b,
        pick(['Extra Supermercado', 'Sacolão Higienópolis', 'Atacadão', 'Estação das Frutas', 'Padaria Pão de Açúcar']),
        'Alimentação (Mercado)',
        -rnd(38, 210),
        undefined,
        b === 'Nubank' && R() < 0.5
      );
    }
    const ramp = [1, 1, 1, 1.2, 1.3][mi];
    for (let i = 0; i < n([6, 7, 7, 11, 13][mi]); i++) {
      add(
        day(),
        pick(['Ticket', 'Ticket', 'Nubank', 'Nubank', 'Nubank']),
        pick(['Buona Fatia Pizza Bar', 'Jaffa', 'KeetaBR - NuPay', 'Chevere Cozinha e Bar', 'iFood *Restaurante', 'Barerestaurante']),
        'Alimentação (Restaurantes)',
        -rnd(32, 105) * ramp
      );
    }
    for (let i = 0; i < n(3); i++) {
      add(
        day(),
        pick(['Nubank', 'BB']),
        pick(['Oxxo Palmeiras', 'Boteco Mondego IV', 'Cervejaria 2 Irmãs', 'Conveniência Estação', 'Pdv*Ze Bolim']),
        'Bebidas e Festas',
        -rnd(18, 60)
      );
    }
    if (mi === 2) {
      add(16, 'Nubank', 'Zig *Festa Rooftop', 'Bebidas e Festas', -230);
      add(17, 'Nubank', 'Cervejaria 2 Irmãs - rodada', 'Bebidas e Festas', -185);
    }
    for (let i = 0; i < n(7); i++) add(day(), 'Nubank', 'Uber *Trip', 'Transporte', -rnd(14, 46));
    add(day(), 'Santander', 'Posto Pauliceia', 'Transporte', -rnd(180, 230));
    for (let i = 0; i < n(2); i++) add(day(), 'Nubank', 'Biaparkestacionamento', 'Transporte', -25);
    for (let i = 0; i < n(2); i++) add(day(), 'BB', 'SPTrans - Bilhete Único', 'Transporte Público', -60);
    add(day(), 'BB', 'AUTOPASS S.A.', 'Transporte Público', -30);
    for (let i = 0; i < n(2); i++) add(day(), 'Santander', 'Drogaria SP', 'Saúde e Bem-Estar', -rnd(28, 92));
    add(day(), 'Nubank', 'Ferreiro Barber Club', 'Saúde e Bem-Estar', -55);
    add(day(), 'Nubank', 'Shopee*Web Pires Embal', 'Moradia e Contas', -rnd(45, 120));

    if (mi === 1) {
      add(11, 'Nubank', 'C PERNAMBUCANAS LJ 632', 'Vestuário', -189.9);
      add(24, 'Santander', 'Kalunga', 'Serviços e Assinaturas', -134);
      add(6, 'Nubank', 'Animall Vet', 'Outros', -180);
      add(25, 'Nubank', 'Estorno compra Shopee', 'Reembolsos e Estornos', 89.9);
      add(12, 'Nubank', 'Uber *Trip', 'Transporte', -37.9);
      add(12, 'Nubank', 'Uber *Trip', 'Transporte', -37.9);
    }
    if (mi === 2) {
      add(8, 'Nubank', 'Loja 31 - Sapattu Mani', 'Presentes', -150);
      add(19, 'Nubank', 'SPFC INGRESSOS #SPFC', 'Lazer e Entretenimento', -120);
      add(4, 'Nubank', 'LATAM Airlines - voos', 'Viagens', -780, undefined, true);
      add(4, 'Nubank', 'Booking.com - hotel', 'Viagens', -520, undefined, true);
    }
    if (mi === 3) {
      add(13, 'Nubank', 'Shopee *VELJStore', 'Vestuário', -259);
      add(20, 'Nubank', 'Banca do Paulo Afonso', 'Lazer e Entretenimento', -42);
      add(7, 'Nubank', 'Animall Vet', 'Outros', -150);
      add(21, 'Nubank', 'Estorno Uber *Trip', 'Reembolsos e Estornos', 32.4);
      add(18, 'Nubank', 'Extra Supermercado', 'Alimentação (Mercado)', -1480);
    }
  });

  const all = allCatsOf(cfg);
  return out
    .map((r) => {
      applyRule(r, SEED_RULES);
      const m = migrateRow(r, cfg.ren);
      const mapped = catMap(m.cat, cfg.ren);
      m.cat = all.includes(mapped) ? mapped : '';
      return m;
    })
    .sort((x, y) => (x.date < y.date ? -1 : 1));
}

export function buildSandboxDemoBudgets(): BudgetConfig {
  return {
    v: 1,
    tetos: {
      'Moradia e Contas': 2850,
      'Alimentação (Mercado)': 900,
      'Alimentação (Restaurantes)': 700,
      Transporte: 480,
      'Lazer e Entretenimento': 300,
      'Bebidas e Festas': 250,
    },
  };
}

export function buildSandboxDemoSubs(): SubsConfig {
  return { v: 1, marked: ['netflix', 'spotify', 'amazon prime'], ignored: [] };
}
