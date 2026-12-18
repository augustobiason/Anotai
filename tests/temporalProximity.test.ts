import assert from 'node:assert/strict';
import test from 'node:test';
import { getTemporalProximity, resolveTaskProximityYmd } from '../src/utils/temporalProximity';

const REF_NOW = new Date(2026, 11, 17, 12, 0, 0); // 2026-12-17
const TODAY_YMD = '2026-12-17';

test('getTemporalProximity returns Hoje, Amanhã, Em X dias and Atrasado há X dias with dd/mmm', () => {
  const today = getTemporalProximity('2026-12-17', TODAY_YMD, REF_NOW);
  assert.ok(today);
  assert.equal(today.label, 'Hoje');
  assert.equal(today.shortDate, '17/dez');
  assert.equal(today.tone, 'today');
  assert.equal(today.diffDays, 0);

  const tomorrow = getTemporalProximity('2026-12-18', TODAY_YMD, REF_NOW);
  assert.ok(tomorrow);
  assert.equal(tomorrow.label, 'Amanhã');
  assert.equal(tomorrow.shortDate, '18/dez');
  assert.equal(tomorrow.tone, 'tomorrow');

  const twoDays = getTemporalProximity('2026-12-19', TODAY_YMD, REF_NOW);
  assert.ok(twoDays);
  assert.equal(twoDays.label, 'Em 2 dias');
  assert.equal(twoDays.shortDate, '19/dez');
  assert.equal(twoDays.tone, 'soon');

  const threeDays = getTemporalProximity('2026-12-20', TODAY_YMD, REF_NOW);
  assert.ok(threeDays);
  assert.equal(threeDays.label, 'Em 3 dias');
  assert.equal(threeDays.shortDate, '20/dez');
  assert.equal(threeDays.tone, 'soon');

  const billToday = getTemporalProximity('2026-12-17', TODAY_YMD, REF_NOW, 3, {
    todayLabel: 'Vence hoje',
  });
  assert.ok(billToday);
  assert.equal(billToday.label, 'Vence hoje');
  assert.equal(billToday.tone, 'today');

  const overdue1 = getTemporalProximity('2026-12-16', TODAY_YMD, REF_NOW);
  assert.ok(overdue1);
  assert.equal(overdue1.label, 'Atrasado há 1 dia');
  assert.equal(overdue1.shortDate, '16/dez');
  assert.equal(overdue1.tone, 'overdue');

  const overdue3 = getTemporalProximity('2026-12-14', TODAY_YMD, REF_NOW);
  assert.ok(overdue3);
  assert.equal(overdue3.label, 'Atrasado há 3 dias');
  assert.equal(overdue3.shortDate, '14/dez');
  assert.equal(overdue3.tone, 'overdue');
});

test('getTemporalProximity returns null label for dates beyond 3 days and dd/mm/aa beyond 3 months', () => {
  const fourDays = getTemporalProximity('2026-12-21', TODAY_YMD, REF_NOW);
  assert.ok(fourDays);
  assert.equal(fourDays.label, null);
  assert.equal(fourDays.shortDate, '21/dez');
  assert.equal(fourDays.tone, 'upcoming');
  assert.equal(fourDays.isUrgentOrOverdue, false);

  const farFuture = getTemporalProximity('2027-06-30', TODAY_YMD, REF_NOW);
  assert.ok(farFuture);
  assert.equal(farFuture.label, null);
  assert.equal(farFuture.shortDate, '30/06/27');
});

test('getTemporalProximity returns null for empty or invalid dates', () => {
  assert.equal(getTemporalProximity(null, TODAY_YMD, REF_NOW), null);
  assert.equal(getTemporalProximity('', TODAY_YMD, REF_NOW), null);
  assert.equal(getTemporalProximity('invalid', TODAY_YMD, REF_NOW), null);
});

test('resolveTaskProximityYmd prioritizes dueDate, handles scheduledDate, and avoids false overdue on ongoing multi-day spans', () => {
  assert.equal(
    resolveTaskProximityYmd({ dueDate: '2026-12-18', scheduledDate: '2026-12-20' }, TODAY_YMD),
    '2026-12-18'
  );
  assert.equal(
    resolveTaskProximityYmd({ scheduledDate: '2026-12-19' }, TODAY_YMD),
    '2026-12-19'
  );
  // Multi-day span currently in progress (15/12 -> 20/12 on 17/12): target is endDate
  assert.equal(
    resolveTaskProximityYmd({ startDate: '2026-12-15', endDate: '2026-12-20' }, TODAY_YMD),
    '2026-12-20'
  );
  // Future multi-day span (20/12 -> 24/12 on 17/12): target is startDate
  assert.equal(
    resolveTaskProximityYmd({ startDate: '2026-12-20', endDate: '2026-12-24' }, TODAY_YMD),
    '2026-12-20'
  );
});
