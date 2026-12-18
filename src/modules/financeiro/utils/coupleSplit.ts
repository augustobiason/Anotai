import type { CoupleSettlementSummary, SharedCoupleTransaction, Transaction } from '../types/finance';

export interface SplitCalculationResult {
  totalVal: number;
  absTotal: number;
  splitPercentage: number;
  partnerPercentage: number;
  myVal: number;
  partnerVal: number;
  myAbs: number;
  partnerAbs: number;
}

export function clampSplitPercentage(pct: number): number {
  if (!Number.isFinite(pct)) return 50;
  return Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * Computes signed and absolute shares from a signed total amount (`totalVal`)
 * and the owner's split percentage (`0..100`).
 * Preserves sign (negative = expense, positive = income) and prevents cent rounding drift.
 */
export function calculateSplitAmounts(
  signedTotal: number,
  splitPercentage = 50
): SplitCalculationResult {
  const safeTotal = round2(signedTotal);
  const absTotal = round2(Math.abs(safeTotal));
  const pct = clampSplitPercentage(splitPercentage);
  const partnerPct = round2(100 - pct);
  const myAbs = round2(absTotal * (pct / 100));
  const partnerAbs = round2(absTotal - myAbs);
  const sign = safeTotal < 0 ? -1 : 1;

  return {
    totalVal: safeTotal,
    absTotal,
    splitPercentage: pct,
    partnerPercentage: partnerPct,
    myVal: myAbs === 0 ? 0 : round2(sign * myAbs),
    partnerVal: partnerAbs === 0 ? 0 : round2(sign * partnerAbs),
    myAbs,
    partnerAbs,
  };
}

/**
 * Recovers 100% of the signed original amount when reverting a shared transaction back to private.
 */
export function restorePrivateAmount(tx: Pick<Transaction, 'val' | 'totalVal' | 'sharedWith' | 'splitPercentage'>): number {
  if (typeof tx.totalVal === 'number' && Number.isFinite(tx.totalVal) && tx.totalVal !== 0) {
    return round2(tx.totalVal);
  }
  if (tx.sharedWith && typeof tx.sharedWith.totalVal === 'number' && Number.isFinite(tx.sharedWith.totalVal) && tx.sharedWith.totalVal !== 0) {
    return round2(tx.sharedWith.totalVal);
  }
  if (
    typeof tx.splitPercentage === 'number' &&
    Number.isFinite(tx.splitPercentage) &&
    tx.splitPercentage > 0 &&
    tx.splitPercentage < 100
  ) {
    return round2(tx.val / (tx.splitPercentage / 100));
  }
  return round2(tx.val);
}

export function makeSharedTxId(uid: string, txClientId: number): string {
  const cleanUid = String(uid || 'usr')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 24);
  const safeNum = Math.abs(Math.round(Number(txClientId) || Date.now()));
  return `stx_${cleanUid}_${safeNum}`;
}

export function hashSharedTxIdToNegativeId(sharedTxId: string): number {
  let h = 0;
  for (let i = 0; i < sharedTxId.length; i++) {
    h = ((h << 5) - h + sharedTxId.charCodeAt(i)) | 0;
  }
  const positive = Math.abs(h) || 1;
  return -(100000 + positive);
}

export function computeCoupleSettlement(
  sharedTxs: SharedCoupleTransaction[],
  currentUid: string
): CoupleSettlementSummary {
  let totalSharedExpenses = 0;
  let totalSharedIncomes = 0;
  let myTotalPaid = 0;
  let partnerTotalPaid = 0;
  let myResponsibility = 0;
  let partnerResponsibility = 0;
  let netBalance = 0;
  let activeCount = 0;

  for (const stx of sharedTxs) {
    if (stx.deletedAt) continue;
    activeCount += 1;

    const amount = round2(Math.abs(stx.amount));
    const ownerShare = round2(Math.abs(stx.myShare));
    const otherShare = round2(Math.abs(stx.partnerShare));
    const iPaidOrCreated = stx.paidBy === currentUid || (!stx.paidBy && stx.createdByUid === currentUid);

    if (stx.type === 'despesa') {
      totalSharedExpenses = round2(totalSharedExpenses + amount);
      if (iPaidOrCreated) {
        myTotalPaid = round2(myTotalPaid + amount);
        myResponsibility = round2(myResponsibility + ownerShare);
        partnerResponsibility = round2(partnerResponsibility + otherShare);
        netBalance = round2(netBalance + otherShare);
      } else {
        partnerTotalPaid = round2(partnerTotalPaid + amount);
        myResponsibility = round2(myResponsibility + otherShare);
        partnerResponsibility = round2(partnerResponsibility + ownerShare);
        netBalance = round2(netBalance - otherShare);
      }
    } else {
      totalSharedIncomes = round2(totalSharedIncomes + amount);
      if (iPaidOrCreated) {
        netBalance = round2(netBalance - otherShare);
      } else {
        netBalance = round2(netBalance + otherShare);
      }
    }
  }

  return {
    activeCount,
    totalSharedExpenses,
    totalSharedIncomes,
    myTotalPaid,
    partnerTotalPaid,
    myResponsibility,
    partnerResponsibility,
    netBalance,
  };
}
