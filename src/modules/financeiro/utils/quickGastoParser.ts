import type { EntryModalInitialDraft } from '../components/modals/EntryModal';
import type { ConfigStoreMap, Modality } from '../types/finance';
import { allCatsOf, applyRule, catMap, classify } from './financeRules';
import { norm, stamp } from './format';

export interface PendingQuickExpense {
  rawPrompt: string;
  amount?: number;
  desc?: string;
  bank?: string;
  cat?: string;
  date?: string;
  mod?: Modality;
}

const KNOWN_BANKS: Array<[RegExp, string, Modality?]> = [
  [/\bnubank\b|\bnu\b/i, 'Nubank', 'Crédito'],
  [/\bsantander\b/i, 'Santander', 'Crédito'],
  [/\bbanco do brasil\b|\bbb\b/i, 'BB', 'Débito'],
  [/\bamazon\b/i, 'Amazon', 'Crédito'],
  [/\bticket\b/i, 'Ticket', 'Benefício'],
  [/\bpluxee\b|\bsodexo\b/i, 'Pluxee', 'Benefício'],
  [/\bitau\b|\bitaú\b/i, 'Itaú', 'Crédito'],
  [/\binter\b/i, 'Inter', 'Débito'],
  [/\bc6\b/i, 'C6 Bank', 'Crédito'],
];

const KNOWN_MODS: Array<[RegExp, Modality]> = [
  [/\bpix\b/i, 'Pix'],
  [/\bcr[eé]dito\b/i, 'Crédito'],
  [/\bd[eé]bito\b/i, 'Débito'],
  [/\bdinheiro\b/i, 'Dinheiro'],
  [/\bbenef[ií]cio\b|\bvr\b|\bva\b/i, 'Benefício'],
];

function parsePositiveAmount(raw: string): number | null {
  const cleaned = raw.replace(/[R$\s]/gi, '').trim();
  if (!cleaned) return null;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const val = Number(normalized);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
}

export function parseQuickExpenseParams(search: string): PendingQuickExpense | null {
  const params = new URLSearchParams(search);
  const hasQuickParam = params.has('gasto') || params.get('fin') === '1';
  if (!hasQuickParam) return null;

  const rawGasto = (params.get('gasto') ?? '').trim();
  const rawValor = (params.get('valor') ?? '').trim();
  const rawDesc = (params.get('desc') ?? '').trim();
  const rawCat = (params.get('cat') ?? '').trim();
  const rawBank = (params.get('banco') ?? params.get('bank') ?? '').trim();
  const rawDate = (params.get('data') ?? params.get('date') ?? '').trim();

  const rawPrompt =
    rawGasto || [rawDesc, rawValor ? `R$ ${rawValor}` : '', rawBank, rawCat].filter(Boolean).join(' ').trim();
  if (!rawPrompt) return null;

  let amount = rawValor ? parsePositiveAmount(rawValor) ?? undefined : undefined;
  let workingText = rawDesc || rawGasto;

  if (!amount && workingText) {
    const match = workingText.match(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|\d+(?:[.,]\d{1,2})?)/i);
    if (match) {
      const parsedNum = parsePositiveAmount(match[1]);
      if (parsedNum !== null) {
        amount = parsedNum;
        workingText = workingText.replace(match[0], ' ').trim();
      }
    }
  }

  let bank = rawBank || undefined;
  let mod: Modality | undefined;
  for (const [re, canonicalBank, defaultMod] of KNOWN_BANKS) {
    if (re.test(workingText) || (rawBank && re.test(rawBank))) {
      bank = bank || canonicalBank;
      if (!mod && defaultMod) mod = defaultMod;
      workingText = workingText.replace(re, ' ').trim();
      break;
    }
  }

  for (const [re, detectedMod] of KNOWN_MODS) {
    if (re.test(workingText)) {
      mod = detectedMod;
      workingText = workingText.replace(re, ' ').trim();
      break;
    }
  }

  const cleanDesc = workingText
    .replace(/\b(no|na|com|via|em|por|de)\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;

  return {
    rawPrompt,
    amount,
    desc: cleanDesc || undefined,
    bank,
    cat: rawCat || undefined,
    date: validDate,
    mod,
  };
}

export function buildQuickExpenseDraft(
  pending: PendingQuickExpense,
  configs: ConfigStoreMap
): EntryModalInitialDraft {
  if (!pending.amount || pending.amount <= 0 || !pending.desc) {
    return { prompt: pending.rawPrompt };
  }

  const allCats = allCatsOf(configs.categorias);
  const val = -Math.abs(pending.amount);
  const bank = pending.bank || configs.formatos.formats[0]?.name || 'Outros';
  const mod: Modality = pending.mod || 'Débito';
  const date = pending.date || stamp();

  let cat = '';
  if (pending.cat) {
    const targetNorm = norm(pending.cat);
    const matched = allCats.find((c) => norm(c) === targetNorm);
    if (matched) cat = matched;
  }
  if (!cat) {
    cat = classify(pending.desc, val, bank, configs.categorias) || catMap('Outros', configs.categorias.ren);
  }

  const draftRow = {
    id: 0,
    date,
    desc: pending.desc,
    cat,
    val,
    bank,
    mod,
    kind: '' as const,
    ign: false,
    orig: pending.rawPrompt,
  };
  applyRule(draftRow, configs.regras.rules);

  return {
    prompt: pending.rawPrompt,
    previewItem: {
      date: draftRow.date,
      desc: draftRow.desc,
      cat: draftRow.cat || catMap('Outros', configs.categorias.ren),
      val: draftRow.val,
      bank: draftRow.bank,
      mod: draftRow.mod,
    },
  };
}
