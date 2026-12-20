export type SpaceExpenseKind = 'expense' | 'settlement';
export type SpaceSplitMode = 'equal' | 'percentage' | 'exact' | 'shares';
export type SpaceRecurrence = 'none' | 'weekly' | 'monthly' | 'yearly';

export interface SpacePayerShare {
  uid: string;
  amount: number;
}

export interface SpaceParticipantShare {
  uid: string;
  shareValue: number;
  owedAmount: number;
}

export interface SpaceExpense {
  id: string;
  spaceId: string;
  kind: SpaceExpenseKind;
  title: string;
  amount: number;
  date: string;
  category: string;
  note: string;
  recurrence: SpaceRecurrence;
  splitMode: SpaceSplitMode;
  payers: SpacePayerShare[];
  participants: SpaceParticipantShare[];
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
  createdAt?: string;
  updatedAt: string;
}

export interface SpaceMemberBalance {
  uid: string;
  displayName: string;
  totalPaid: number;
  totalOwed: number;
  netBalance: number;
}

export interface SimplifiedTransfer {
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  amount: number;
}

export interface UserPersonalImpact {
  myTotalShare: number;
  myTotalPaid: number;
  myNetBalance: number;
  mySettlementsPaid: number;
  mySettlementsReceived: number;
  activeExpenseCount: number;
  activeSettlementCount: number;
}

export const SPLIT_MODE_LABELS: Record<SpaceSplitMode, string> = {
  equal: 'Igualitário',
  percentage: 'Porcentagem (%)',
  exact: 'Valor exato',
  shares: 'Cotas/Partes',
};

export const SPLIT_MODE_SHORT_LABELS: Record<SpaceSplitMode, string> = {
  equal: 'Igual',
  percentage: '%',
  exact: 'Exato',
  shares: 'Cotas',
};

export const RECURRENCE_LABELS: Record<SpaceRecurrence, string> = {
  none: 'Pontual',
  weekly: 'Semanal',
  monthly: 'Mensal',
  yearly: 'Anual',
};

export const DEFAULT_SPLIT_CATEGORIES = [
  'Geral',
  'Alimentação',
  'Viagem',
  'Casa',
  'Lazer',
  'Transporte',
  'Mercado',
  'Contas',
] as const;

export function roundCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseCurrencyInput(raw: string): number {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
    .replace(',', '.')
    .replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? roundCents(n) : 0;
}

export interface SplitComputationResult {
  participants: SpaceParticipantShare[];
  totalAssigned: number;
  totalInput: number;
  diff: number;
  isValid: boolean;
  errorMessage: string;
}

/**
 * Distributes `amount` in exact cents across selected participants using the requested mode.
 */
export function computeParticipantShares(
  totalAmount: number,
  mode: SpaceSplitMode,
  selected: Array<{ uid: string; rawValue?: number }>
): SplitComputationResult {
  const total = roundCents(totalAmount);
  const totalCents = Math.round(total * 100);
  const cleanSelected = selected.filter((item) => item.uid.trim().length > 0);

  if (totalCents <= 0) {
    return {
      participants: [],
      totalAssigned: 0,
      totalInput: 0,
      diff: 0,
      isValid: false,
      errorMessage: 'Informe um valor maior que R$ 0,00.',
    };
  }

  if (cleanSelected.length === 0) {
    return {
      participants: [],
      totalAssigned: 0,
      totalInput: 0,
      diff: total,
      isValid: false,
      errorMessage: 'Selecione pelo menos um participante.',
    };
  }

  if (mode === 'equal') {
    const baseCents = Math.floor(totalCents / cleanSelected.length);
    let remainder = totalCents - baseCents * cleanSelected.length;
    const participants: SpaceParticipantShare[] = cleanSelected.map((item) => {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder -= 1;
      return {
        uid: item.uid,
        shareValue: 1,
        owedAmount: (baseCents + extra) / 100,
      };
    });
    return {
      participants,
      totalAssigned: total,
      totalInput: cleanSelected.length,
      diff: 0,
      isValid: true,
      errorMessage: '',
    };
  }

  if (mode === 'percentage') {
    const pcts = cleanSelected.map((item) => {
      const v = Number(item.rawValue ?? 0);
      return Number.isFinite(v) && v >= 0 ? roundCents(v) : 0;
    });
    const pctSum = roundCents(pcts.reduce((acc, v) => acc + v, 0));
    const pctDiff = roundCents(100 - pctSum);

    let assignedCents = 0;
    const participants: SpaceParticipantShare[] = cleanSelected.map((item, idx) => {
      const sharePct = pcts[idx];
      let cents: number;
      if (idx === cleanSelected.length - 1 && Math.abs(pctDiff) <= 0.01) {
        cents = totalCents - assignedCents;
      } else {
        cents = Math.round((totalCents * sharePct) / 100);
      }
      assignedCents += cents;
      return {
        uid: item.uid,
        shareValue: sharePct,
        owedAmount: cents / 100,
      };
    });

    const isValid = Math.abs(pctDiff) <= 0.05;
    return {
      participants,
      totalAssigned: roundCents(assignedCents / 100),
      totalInput: pctSum,
      diff: pctDiff,
      isValid,
      errorMessage: isValid
        ? ''
        : `As porcentagens somam ${pctSum.toLocaleString('pt-BR')}% (faltam ${pctDiff.toLocaleString('pt-BR')}%).`,
    };
  }

  if (mode === 'exact') {
    const values = cleanSelected.map((item) => {
      const v = Number(item.rawValue ?? 0);
      return Number.isFinite(v) && v >= 0 ? roundCents(v) : 0;
    });
    const sumExact = roundCents(values.reduce((acc, v) => acc + v, 0));
    const diff = roundCents(total - sumExact);
    const isValid = Math.abs(diff) <= 0.01;
    const participants: SpaceParticipantShare[] = cleanSelected.map((item, idx) => ({
      uid: item.uid,
      shareValue: values[idx],
      owedAmount: values[idx],
    }));

    return {
      participants,
      totalAssigned: sumExact,
      totalInput: sumExact,
      diff,
      isValid,
      errorMessage: isValid
        ? ''
        : diff > 0
          ? `Faltam R$ ${diff.toFixed(2).replace('.', ',')} para fechar o total.`
          : `Excede o total em R$ ${Math.abs(diff).toFixed(2).replace('.', ',')}.`,
    };
  }

  // mode === 'shares'
  const quotas = cleanSelected.map((item) => {
    const v = Number(item.rawValue ?? 0);
    return Number.isFinite(v) && v > 0 ? roundCents(v) : 0;
  });
  const totalQuotas = roundCents(quotas.reduce((acc, v) => acc + v, 0));
  if (totalQuotas <= 0) {
    return {
      participants: cleanSelected.map((item) => ({ uid: item.uid, shareValue: 0, owedAmount: 0 })),
      totalAssigned: 0,
      totalInput: 0,
      diff: total,
      isValid: false,
      errorMessage: 'Informe pelo menos 1 cota maior que zero.',
    };
  }

  const rawCents = quotas.map((q) => (totalCents * q) / totalQuotas);
  const floorCents = rawCents.map((c) => Math.floor(c));
  let remainder = totalCents - floorCents.reduce((acc, c) => acc + c, 0);
  const fractions = rawCents
    .map((c, idx) => ({ idx, frac: c - Math.floor(c) }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remainder; i++) {
    floorCents[fractions[i % fractions.length].idx] += 1;
  }

  const participants: SpaceParticipantShare[] = cleanSelected.map((item, idx) => ({
    uid: item.uid,
    shareValue: quotas[idx],
    owedAmount: floorCents[idx] / 100,
  }));

  return {
    participants,
    totalAssigned: total,
    totalInput: totalQuotas,
    diff: 0,
    isValid: true,
    errorMessage: '',
  };
}

export function validatePayers(
  totalAmount: number,
  payers: SpacePayerShare[]
): { isValid: boolean; totalPaid: number; diff: number; errorMessage: string } {
  const total = roundCents(totalAmount);
  const cleanPayers = payers.filter((p) => p.uid.trim().length > 0 && p.amount > 0);
  if (cleanPayers.length === 0) {
    return {
      isValid: false,
      totalPaid: 0,
      diff: total,
      errorMessage: 'Informe quem pagou a despesa.',
    };
  }
  const totalPaid = roundCents(cleanPayers.reduce((acc, p) => acc + roundCents(p.amount), 0));
  const diff = roundCents(total - totalPaid);
  const isValid = Math.abs(diff) <= 0.01;
  return {
    isValid,
    totalPaid,
    diff,
    errorMessage: isValid
      ? ''
      : diff > 0
        ? `Faltam R$ ${diff.toFixed(2).replace('.', ',')} nos pagamentos.`
        : `Os pagamentos excedem o total em R$ ${Math.abs(diff).toFixed(2).replace('.', ',')}.`,
  };
}

export function computeSpaceBalances(
  expenses: SpaceExpense[],
  memberIds: string[],
  memberNames: Record<string, string>,
  currentUid?: string
): SpaceMemberBalance[] {
  const map = new Map<string, SpaceMemberBalance>();

  const ensureMember = (uid: string) => {
    if (!uid) return null;
    let entry = map.get(uid);
    if (!entry) {
      const label =
        uid === currentUid
          ? memberNames[uid] || 'Você'
          : memberNames[uid] || `Contato (${uid.slice(0, 6)})`;
      entry = {
        uid,
        displayName: label,
        totalPaid: 0,
        totalOwed: 0,
        netBalance: 0,
      };
      map.set(uid, entry);
    }
    return entry;
  };

  for (const uid of memberIds) {
    ensureMember(uid);
  }

  for (const exp of expenses) {
    if (exp.deletedAt !== null) continue;
    for (const payer of exp.payers) {
      const m = ensureMember(payer.uid);
      if (m) m.totalPaid = roundCents(m.totalPaid + Number(payer.amount || 0));
    }
    for (const part of exp.participants) {
      const m = ensureMember(part.uid);
      if (m) m.totalOwed = roundCents(m.totalOwed + Number(part.owedAmount || 0));
    }
  }

  const list = Array.from(map.values()).map((m) => ({
    ...m,
    netBalance: roundCents(m.totalPaid - m.totalOwed),
  }));

  return list.sort((a, b) => {
    if (currentUid) {
      if (a.uid === currentUid && b.uid !== currentUid) return -1;
      if (b.uid === currentUid && a.uid !== currentUid) return 1;
    }
    return b.netBalance - a.netBalance;
  });
}

/**
 * Simplifies mutual debts into the minimal set of transfers using greedy matching.
 */
export function simplifyDebts(balances: SpaceMemberBalance[]): SimplifiedTransfer[] {
  const debtors = balances
    .filter((b) => b.netBalance < -0.009)
    .map((b) => ({ uid: b.uid, name: b.displayName, remaining: Math.abs(b.netBalance) }))
    .sort((a, b) => b.remaining - a.remaining);

  const creditors = balances
    .filter((b) => b.netBalance > 0.009)
    .map((b) => ({ uid: b.uid, name: b.displayName, remaining: b.netBalance }))
    .sort((a, b) => b.remaining - a.remaining);

  const transfers: SimplifiedTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const settled = roundCents(Math.min(debtor.remaining, creditor.remaining));

    if (settled >= 0.01) {
      transfers.push({
        fromUid: debtor.uid,
        fromName: debtor.name,
        toUid: creditor.uid,
        toName: creditor.name,
        amount: settled,
      });
    }

    debtor.remaining = roundCents(debtor.remaining - settled);
    creditor.remaining = roundCents(creditor.remaining - settled);

    if (debtor.remaining < 0.01) i += 1;
    if (creditor.remaining < 0.01) j += 1;
  }

  return transfers;
}

export function computeUserPersonalImpact(
  expenses: SpaceExpense[],
  currentUid: string
): UserPersonalImpact {
  let myTotalShare = 0;
  let myTotalPaid = 0;
  let mySettlementsPaid = 0;
  let mySettlementsReceived = 0;
  let activeExpenseCount = 0;
  let activeSettlementCount = 0;

  for (const exp of expenses) {
    if (exp.deletedAt !== null) continue;
    const paidByMe = exp.payers
      .filter((p) => p.uid === currentUid)
      .reduce((acc, p) => acc + Number(p.amount || 0), 0);
    const owedByMe = exp.participants
      .filter((p) => p.uid === currentUid)
      .reduce((acc, p) => acc + Number(p.owedAmount || 0), 0);

    if (exp.kind === 'settlement') {
      activeSettlementCount += 1;
      mySettlementsPaid = roundCents(mySettlementsPaid + paidByMe);
      mySettlementsReceived = roundCents(mySettlementsReceived + owedByMe);
    } else {
      activeExpenseCount += 1;
      myTotalPaid = roundCents(myTotalPaid + paidByMe);
      myTotalShare = roundCents(myTotalShare + owedByMe);
    }
  }

  const myNetBalance = roundCents(
    myTotalPaid + mySettlementsPaid - (myTotalShare + mySettlementsReceived)
  );

  return {
    myTotalShare,
    myTotalPaid,
    myNetBalance,
    mySettlementsPaid,
    mySettlementsReceived,
    activeExpenseCount,
    activeSettlementCount,
  };
}
