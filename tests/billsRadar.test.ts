import assert from 'node:assert/strict';
import test from 'node:test';
import { filterUrgentBills } from '../src/services/billsSync';
import type { FinanceBill } from '../src/modules/financeiro/types/finance';

const TODAY_YMD = '2026-12-18';

function makeBill(overrides: Partial<FinanceBill>): FinanceBill {
  return {
    id: 'bill_1',
    ownerUid: 'user_a',
    coupleId: '',
    isShared: false,
    description: 'Conta teste',
    amount: 100,
    dueDate: TODAY_YMD,
    cat: 'Moradia',
    bank: 'Nubank',
    mod: 'Pix',
    status: 'pendente',
    paidAt: '',
    paidByUid: '',
    deletedAt: null,
    clientCreatedAt: '2026-12-10T10:00:00.000Z',
    clientUpdatedAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

test('filterUrgentBills includes overdue and 0..3 days pending bills from both personal and couple scopes', () => {
  const bills: FinanceBill[] = [
    makeBill({ id: 'later4', dueDate: '2026-12-22', description: 'Vence em 4 dias' }),
    makeBill({ id: 'paid_today', dueDate: '2026-12-18', status: 'pago', description: 'Já paga' }),
    makeBill({ id: 'deleted_today', dueDate: '2026-12-18', deletedAt: 123456, description: 'Excluída' }),
    makeBill({ id: 'due3', dueDate: '2026-12-21', isShared: true, coupleId: 'couple_1', description: 'Internet Casal' }),
    makeBill({ id: 'due0', dueDate: '2026-12-18', description: 'Luz Hoje' }),
    makeBill({ id: 'overdue2', dueDate: '2026-12-16', isShared: true, coupleId: 'couple_1', description: 'Condomínio Atrasado' }),
    makeBill({ id: 'due1', dueDate: '2026-12-19', description: 'Água Amanhã' }),
  ];

  const urgent = filterUrgentBills(bills, TODAY_YMD, 3);
  assert.deepEqual(
    urgent.map((u) => u.bill.id),
    ['overdue2', 'due0', 'due1', 'due3']
  );
  assert.equal(urgent[0].isOverdue, true);
  assert.equal(urgent[0].diffDays, -2);
  assert.equal(urgent[1].isOverdue, false);
  assert.equal(urgent[1].diffDays, 0);
  assert.equal(urgent[3].diffDays, 3);
});

test('filterUrgentBills returns empty array when no bills are overdue or due within 3 days', () => {
  const bills: FinanceBill[] = [
    makeBill({ id: 'far', dueDate: '2026-12-25', status: 'pendente' }),
    makeBill({ id: 'paid', dueDate: '2026-12-17', status: 'pago' }),
  ];

  assert.deepEqual(filterUrgentBills(bills, TODAY_YMD, 3), []);
});
