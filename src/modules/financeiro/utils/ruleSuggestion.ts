import type { CustomRule, Transaction } from '../types/finance';
import { norm } from './format';

export interface RecurrentRuleSuggestion {
  id: number;
  kw: string;
  bank: string;
  flow: '' | 'in' | 'out';
  cat: string;
  displayCondition: string;
  matchingTxIds: number[];
  matchCount: number;
}

const NOISE_WORDS = new Set([
  'pix',
  'enviado',
  'enviada',
  'recebido',
  'recebida',
  'transferencia',
  'transf',
  'ted',
  'doc',
  'pagto',
  'pgto',
  'pagamento',
  'compra',
  'cartao',
  'credito',
  'debito',
  'deb',
  'cred',
  'no',
  'na',
  'nos',
  'nas',
  'em',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'para',
  'por',
  'com',
  'via',
  'parcela',
  'parc',
  'fatura',
  'saque',
  'estorno',
  'tarifa',
  'juros',
  'iof',
  'ltda',
  'eireli',
  'epp',
  'sa',
  'me',
  'br',
  'sp',
  'rj',
  'mg',
  'avare',
  'paulo',
  'sao',
  'outro',
  'outros',
  'lancamento',
  'importado',
]);

export function extractKeywordCandidate(desc: string, orig?: string): string {
  const source = (desc || orig || '').trim();
  if (!source) return '';

  // Remove tags (#algo), installments (01/12), dates, currency amounts, and symbols
  const cleaned = source
    .replace(/#[\w\p{L}\p{N}_-]+/gu, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/r\$\s*[\d.,]+/gi, ' ')
    .replace(/[*_/|()[\]{}.,;:!?"'`~+=\\-]+/g, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const tokens = cleaned
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !NOISE_WORDS.has(norm(t)));

  if (tokens.length === 0) return '';

  const first = tokens[0];
  if (first.length >= 4) {
    // If second token is short and descriptive (e.g. "POSTO SHELL", "MERCADO LIVRE"), keep pair if compact
    if (
      tokens.length >= 2 &&
      tokens[1].length >= 3 &&
      first.length + 1 + tokens[1].length <= 22 &&
      /^(posto|mercado|supermercado|farmacia|drogaria|clinica|hospital|loja|casa|padaria|auto|café|cafe)$/i.test(
        norm(first)
      )
    ) {
      return `${first} ${tokens[1]}`.slice(0, 28);
    }
    return first.slice(0, 28);
  }

  if (tokens.length >= 2) {
    const pair = `${tokens[0]} ${tokens[1]}`.trim();
    if (pair.length >= 4) return pair.slice(0, 28);
  }

  return first.length >= 3 ? first : '';
}

function hasExistingMatchingRule(
  rules: CustomRule[],
  candidate: { kw: string; bank: string; flow: '' | 'in' | 'out'; cat: string }
): boolean {
  const ck = norm(candidate.kw);
  const cb = norm(candidate.bank);
  return rules.some((r) => {
    const rk = norm(r.kw);
    const rb = norm(r.bank);
    const rc = norm(r.cat);
    if (rc !== norm(candidate.cat)) return false;
    if (ck && rk && (rk === ck || ck.includes(rk) || rk.includes(ck))) {
      if (!rb || rb === cb) return true;
    }
    if (!ck && cb && !rk && rb === cb && (r.flow || '') === candidate.flow) {
      return true;
    }
    return false;
  });
}

export function findMatchingTransactionsForRule(
  rule: { kw: string; bank: string; flow: '' | 'in' | 'out'; cat: string },
  allTransactions: Transaction[],
  excludeTxId?: number
): Transaction[] {
  const nk = norm(rule.kw);
  const nb = norm(rule.bank);
  if (!nk && !nb) return [];

  return allTransactions.filter((r) => {
    if (excludeTxId !== undefined && r.id === excludeTxId) return false;
    if (norm(r.cat) === norm(rule.cat)) return false;
    if (rule.flow === 'out' && r.val >= 0) return false;
    if (rule.flow === 'in' && r.val <= 0) return false;
    if (nb && norm(r.bank) !== nb) return false;
    if (nk) {
      const hay = norm(`${r.orig || ''} ${r.desc}`);
      if (!hay.includes(nk)) return false;
    }
    return true;
  });
}

export function detectRecurrentRuleSuggestion(params: {
  editedTx: Transaction;
  newCat: string;
  allTransactions: Transaction[];
  existingRules: CustomRule[];
}): RecurrentRuleSuggestion | null {
  const { editedTx, newCat, allTransactions, existingRules } = params;
  const cleanCat = (newCat || '').trim();
  if (!cleanCat || norm(cleanCat) === 'outros') return null;

  const kw = extractKeywordCandidate(editedTx.desc, editedTx.orig);
  const nk = norm(kw);
  const bank = (editedTx.bank || '').trim();
  const nb = norm(bank);
  const flow: '' | 'in' | 'out' = editedTx.val < 0 ? 'out' : editedTx.val > 0 ? 'in' : '';

  if (nk && nk.length >= 3) {
    const totalKeywordHits = allTransactions.filter((r) =>
      norm(`${r.orig || ''} ${r.desc}`).includes(nk)
    );
    const matchingOther = findMatchingTransactionsForRule(
      { kw, bank: '', flow: '', cat: cleanCat },
      allTransactions,
      editedTx.id
    );

    const isRecurrent = totalKeywordHits.length >= 2 || matchingOther.length >= 1;
    const isStrongMerchant = nk.length >= 4 && !NOISE_WORDS.has(nk);

    if (
      (isRecurrent || isStrongMerchant) &&
      !hasExistingMatchingRule(existingRules, { kw, bank: '', flow: '', cat: cleanCat })
    ) {
      return {
        id: Date.now(),
        kw,
        bank: '',
        flow: '',
        cat: cleanCat,
        displayCondition: kw,
        matchingTxIds: matchingOther.map((t) => t.id),
        matchCount: matchingOther.length,
      };
    }
  }

  // Fallback: detect recurring bank/account pattern when keyword isn't distinctive
  if (nb && nb !== 'outro' && nb !== 'outros' && nb !== 'importado') {
    const sameBankSameFlow = allTransactions.filter(
      (r) =>
        norm(r.bank) === nb &&
        (flow === '' || (flow === 'out' ? r.val < 0 : r.val > 0))
    );
    const matchingOther = findMatchingTransactionsForRule(
      { kw: '', bank, flow, cat: cleanCat },
      allTransactions,
      editedTx.id
    );
    if (
      sameBankSameFlow.length >= 2 &&
      matchingOther.length >= 1 &&
      !hasExistingMatchingRule(existingRules, { kw: '', bank, flow, cat: cleanCat })
    ) {
      const flowText = flow === 'out' ? 'saídas' : flow === 'in' ? 'entradas' : 'lançamentos';
      return {
        id: Date.now(),
        kw: '',
        bank,
        flow,
        cat: cleanCat,
        displayCondition: `${bank} (${flowText})`,
        matchingTxIds: matchingOther.map((t) => t.id),
        matchCount: matchingOther.length,
      };
    }
  }

  return null;
}

export function detectBatchRuleSuggestion(
  approvedItems: Array<{ tx: Transaction; newCat: string }>,
  allTransactions: Transaction[],
  existingRules: CustomRule[]
): RecurrentRuleSuggestion | null {
  let best: RecurrentRuleSuggestion | null = null;
  for (const item of approvedItems) {
    const cand = detectRecurrentRuleSuggestion({
      editedTx: item.tx,
      newCat: item.newCat,
      allTransactions,
      existingRules,
    });
    if (!cand) continue;
    if (!best || cand.matchCount > best.matchCount) {
      best = cand;
    }
  }
  return best;
}
