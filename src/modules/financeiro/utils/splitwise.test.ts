import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeParticipantShares,
  computeSpaceBalances,
  computeUserPersonalImpact,
  parseCurrencyInput,
  simplifyDebts,
  validatePayers,
  type SpaceExpense,
} from './splitwise';

test('parseCurrencyInput handles Brazilian decimal formats safely', () => {
  assert.equal(parseCurrencyInput('150,50'), 150.5);
  assert.equal(parseCurrencyInput('1.234,56'), 1234.56);
  assert.equal(parseCurrencyInput('R$ 85,00'), 85);
  assert.equal(parseCurrencyInput('abc'), 0);
});

test('computeParticipantShares splits equal amounts with zero rounding drift', () => {
  const res = computeParticipantShares(100, 'equal', [
    { uid: 'a' },
    { uid: 'b' },
    { uid: 'c' },
  ]);
  assert.equal(res.isValid, true);
  assert.equal(res.participants.length, 3);
  const sum = res.participants.reduce((acc, p) => acc + p.owedAmount, 0);
  assert.equal(Math.round(sum * 100), 10000);
  assert.equal(res.participants[0].owedAmount, 33.34);
  assert.equal(res.participants[1].owedAmount, 33.33);
  assert.equal(res.participants[2].owedAmount, 33.33);
});

test('computeParticipantShares supports percentage, exact, and shares modes', () => {
  const pct = computeParticipantShares(200, 'percentage', [
    { uid: 'a', rawValue: 60 },
    { uid: 'b', rawValue: 40 },
  ]);
  assert.equal(pct.isValid, true);
  assert.equal(pct.participants[0].owedAmount, 120);
  assert.equal(pct.participants[1].owedAmount, 80);

  const pctInvalid = computeParticipantShares(200, 'percentage', [
    { uid: 'a', rawValue: 50 },
    { uid: 'b', rawValue: 30 },
  ]);
  assert.equal(pctInvalid.isValid, false);

  const exact = computeParticipantShares(150, 'exact', [
    { uid: 'a', rawValue: 100 },
    { uid: 'b', rawValue: 50 },
  ]);
  assert.equal(exact.isValid, true);
  assert.equal(exact.participants[0].owedAmount, 100);
  assert.equal(exact.participants[1].owedAmount, 50);

  const shares = computeParticipantShares(100, 'shares', [
    { uid: 'a', rawValue: 3 },
    { uid: 'b', rawValue: 1 },
  ]);
  assert.equal(shares.isValid, true);
  assert.equal(shares.participants[0].owedAmount, 75);
  assert.equal(shares.participants[1].owedAmount, 25);
});

test('validatePayers enforces exact match for multiple payers', () => {
  assert.equal(
    validatePayers(200, [
      { uid: 'a', amount: 120 },
      { uid: 'b', amount: 80 },
    ]).isValid,
    true
  );
  assert.equal(
    validatePayers(200, [
      { uid: 'a', amount: 100 },
      { uid: 'b', amount: 50 },
    ]).isValid,
    false
  );
});

test('simplifyDebts minimizes cross-payments and ignores soft-deleted expenses', () => {
  const expenses: SpaceExpense[] = [
    {
      id: 'e1',
      spaceId: 'grp_trip',
      kind: 'expense',
      title: 'Hotel',
      amount: 300,
      date: '2026-12-10',
      category: 'Viagem',
      note: '',
      recurrence: 'none',
      splitMode: 'equal',
      payers: [{ uid: 'augusto', amount: 300 }],
      participants: [
        { uid: 'augusto', shareValue: 1, owedAmount: 100 },
        { uid: 'joao', shareValue: 1, owedAmount: 100 },
        { uid: 'maria', shareValue: 1, owedAmount: 100 },
      ],
      createdBy: 'augusto',
      deletedAt: null,
      clientCreatedAt: '2026-12-10T10:00:00.000Z',
      clientUpdatedAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
    },
    {
      id: 'e2',
      spaceId: 'grp_trip',
      kind: 'expense',
      title: 'Jantar',
      amount: 60,
      date: '2026-12-11',
      category: 'Alimentação',
      note: '',
      recurrence: 'none',
      splitMode: 'equal',
      payers: [{ uid: 'maria', amount: 60 }],
      participants: [
        { uid: 'augusto', shareValue: 1, owedAmount: 20 },
        { uid: 'joao', shareValue: 1, owedAmount: 20 },
        { uid: 'maria', shareValue: 1, owedAmount: 20 },
      ],
      createdBy: 'maria',
      deletedAt: null,
      clientCreatedAt: '2026-12-11T10:00:00.000Z',
      clientUpdatedAt: '2026-12-11T10:00:00.000Z',
      updatedAt: '2026-12-11T10:00:00.000Z',
    },
    {
      id: 'e_deleted',
      spaceId: 'grp_trip',
      kind: 'expense',
      title: 'Cancelado',
      amount: 500,
      date: '2026-12-12',
      category: 'Geral',
      note: '',
      recurrence: 'none',
      splitMode: 'equal',
      payers: [{ uid: 'joao', amount: 500 }],
      participants: [{ uid: 'augusto', shareValue: 1, owedAmount: 500 }],
      createdBy: 'joao',
      deletedAt: 1700000000000,
      clientCreatedAt: '2026-12-12T10:00:00.000Z',
      clientUpdatedAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
    },
    // Partial settlement: João pays R$ 35 to Augusto
    {
      id: 's1',
      spaceId: 'grp_trip',
      kind: 'settlement',
      title: 'Acerto',
      amount: 35,
      date: '2026-12-13',
      category: 'Acerto',
      note: 'Pix parcial',
      recurrence: 'none',
      splitMode: 'exact',
      payers: [{ uid: 'joao', amount: 35 }],
      participants: [{ uid: 'augusto', shareValue: 35, owedAmount: 35 }],
      createdBy: 'joao',
      deletedAt: null,
      clientCreatedAt: '2026-12-13T10:00:00.000Z',
      clientUpdatedAt: '2026-12-13T10:00:00.000Z',
      updatedAt: '2026-12-13T10:00:00.000Z',
    },
  ];

  const balances = computeSpaceBalances(
    expenses,
    ['augusto', 'joao', 'maria'],
    { augusto: 'Augusto', joao: 'João', maria: 'Maria' },
    'augusto'
  );

  // Augusto: paid 300, owed 120, settled received 35 => +145
  // João: paid 0, owed 120, settled paid 35 => -85
  // Maria: paid 60, owed 120 => -60
  const transfers = simplifyDebts(balances);
  assert.equal(transfers.length, 2);
  assert.deepEqual(transfers[0], {
    fromUid: 'joao',
    fromName: 'João',
    toUid: 'augusto',
    toName: 'Augusto',
    amount: 85,
  });
  assert.deepEqual(transfers[1], {
    fromUid: 'maria',
    fromName: 'Maria',
    toUid: 'augusto',
    toName: 'Augusto',
    amount: 60,
  });

  const impact = computeUserPersonalImpact(expenses, 'augusto');
  assert.equal(impact.myTotalPaid, 300);
  assert.equal(impact.myTotalShare, 120);
  assert.equal(impact.mySettlementsReceived, 35);
  assert.equal(impact.myNetBalance, 145);
  assert.equal(impact.activeExpenseCount, 2);
  assert.equal(impact.activeSettlementCount, 1);
});
