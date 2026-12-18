import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateSplitAmounts,
  computeCoupleSettlement,
  restorePrivateAmount,
} from '../src/modules/financeiro/utils/coupleSplit';
import { applyRule } from '../src/modules/financeiro/utils/financeRules';
import type {
  CustomRule,
  SharedCoupleTransaction,
  Transaction,
} from '../src/modules/financeiro/types/finance';

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 1,
    date: '2026-12-18',
    bank: 'Nubank',
    desc: 'Mercado Central',
    cat: 'Mercado',
    val: -100,
    mod: 'Crédito',
    kind: 'variavel',
    ign: false,
    orig: 'Mercado Central',
    ...overrides,
  };
}

function makeSharedDoc(
  overrides: Partial<SharedCoupleTransaction>
): SharedCoupleTransaction {
  return {
    id: 'stx_a_1',
    coupleId: 'couple_1',
    createdByUid: 'user_a',
    createdByName: 'Alice',
    paidBy: 'user_a',
    paidByName: 'Alice',
    sourceTxId: 1,
    date: '2026-12-18',
    desc: 'Mercado Central',
    cat: 'Mercado',
    bank: 'Nubank',
    mod: 'Crédito',
    amount: 100,
    type: 'despesa',
    splitPercentage: 50,
    myShare: 50,
    partnerShare: 50,
    splitMode: '50_50',
    note: '',
    deletedAt: null,
    clientCreatedAt: '2026-12-18T10:00:00.000Z',
    clientUpdatedAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

function makeRule(overrides: Partial<CustomRule>): CustomRule {
  return {
    id: 10,
    kw: 'mercado',
    bank: '',
    flow: '',
    cat: 'Mercado',
    kind: '',
    mod: '',
    ign: '',
    simp: '',
    tag: '',
    ...overrides,
  };
}

test('calculateSplitAmounts splits 50/50, 60/40, 70/30 and preserves cents on odd amounts', () => {
  const split50 = calculateSplitAmounts(-100.01, 50);
  assert.equal(split50.splitPercentage, 50);
  assert.equal(split50.partnerPercentage, 50);
  assert.equal(split50.myVal, -50.01);
  assert.equal(split50.partnerVal, -50);
  assert.equal(Math.round((split50.myAbs + split50.partnerAbs) * 100) / 100, 100.01);

  const split60 = calculateSplitAmounts(-200, 60);
  assert.equal(split60.myVal, -120);
  assert.equal(split60.partnerVal, -80);

  const split70Income = calculateSplitAmounts(300, 70);
  assert.equal(split70Income.myVal, 210);
  assert.equal(split70Income.partnerVal, 90);
});

test('restorePrivateAmount recovers 100% from totalVal or splitPercentage', () => {
  assert.equal(
    restorePrivateAmount(makeTx({ val: -50, totalVal: -100, splitPercentage: 50 })),
    -100
  );
  assert.equal(
    restorePrivateAmount(makeTx({ val: -60, totalVal: null, splitPercentage: 60 })),
    -100
  );
  assert.equal(
    restorePrivateAmount(makeTx({ val: -125.5, totalVal: null, splitPercentage: null })),
    -125.5
  );
});

test('applyRule applies 50/50 split on share=casal idempotently and restores 100% on share=privado', () => {
  const coupleRule = makeRule({
    id: 10,
    kw: 'mercado',
    cat: 'Mercado',
    share: 'casal',
  });
  const tx = makeTx({ val: -150 });
  const matched = applyRule(tx, [coupleRule], 'couple_1');
  assert.equal(matched, true);
  assert.equal(tx.coupleId, 'couple_1');
  assert.equal(tx.totalVal, -150);
  assert.equal(tx.splitPercentage, 50);
  assert.equal(tx.val, -75);

  // Running rule again must not double-halve
  applyRule(tx, [coupleRule], 'couple_1');
  assert.equal(tx.totalVal, -150);
  assert.equal(tx.val, -75);

  // Rule reverting back to private restores 100%
  const privateRule = makeRule({
    id: 11,
    kw: 'mercado',
    cat: 'Mercado',
    share: 'privado',
  });
  applyRule(tx, [privateRule], 'couple_1');
  assert.equal(tx.coupleId, null);
  assert.equal(tx.splitPercentage, null);
  assert.equal(tx.totalVal, null);
  assert.equal(tx.val, -150);
});

test('computeCoupleSettlement excludes soft-deleted items and computes net couple balance', () => {
  const docs: SharedCoupleTransaction[] = [
    // Alice paid 100 (50/50) -> Bob owes Alice +50
    makeSharedDoc({
      id: 'stx_1',
      createdByUid: 'user_a',
      paidBy: 'user_a',
      amount: 100,
      splitPercentage: 50,
      myShare: 50,
      partnerShare: 50,
    }),
    // Bob paid 100 (60% Bob / 40% Alice) -> Alice owes Bob -40
    makeSharedDoc({
      id: 'stx_2',
      createdByUid: 'user_b',
      paidBy: 'user_b',
      amount: 100,
      splitPercentage: 60,
      myShare: 60,
      partnerShare: 40,
      splitMode: 'proporcional',
    }),
    // Soft-deleted expense must be ignored
    makeSharedDoc({
      id: 'stx_deleted',
      createdByUid: 'user_a',
      paidBy: 'user_a',
      amount: 500,
      myShare: 250,
      partnerShare: 250,
      deletedAt: 1700000000000,
    }),
  ];

  const aliceSummary = computeCoupleSettlement(docs, 'user_a');
  assert.equal(aliceSummary.activeCount, 2);
  assert.equal(aliceSummary.totalSharedExpenses, 200);
  assert.equal(aliceSummary.myTotalPaid, 100);
  assert.equal(aliceSummary.partnerTotalPaid, 100);
  assert.equal(aliceSummary.netBalance, 10);

  const bobSummary = computeCoupleSettlement(docs, 'user_b');
  assert.equal(bobSummary.netBalance, -10);
});
