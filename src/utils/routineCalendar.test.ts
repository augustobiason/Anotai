import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALENDAR_WEEKDAYS_SUN,
  buildDaySummaryIndex,
  buildMonthGrid,
  buildWeekRangeDays,
  buildYearMonths,
  formatCalendarRangeTitle,
  isWeekendYmd,
  shiftCalendarAnchor,
  startOfSundayWeekYmd,
  summarizeDayActivity,
} from './routineCalendar';
import type { Habit, HabitLog, KnowledgeRecord } from '../types/anotai';

const makeRec = (overrides: Partial<KnowledgeRecord>): KnowledgeRecord => ({
  id: 'rec-1',
  recordType: 'acao',
  title: 'Revisar nota',
  content: '',
  areaIds: [],
  projectId: null,
  frontName: null,
  status: 'ativo',
  epistemicType: 'nao_definido',
  privacyLevel: 'pessoal',
  tags: [],
  sourceUrl: '',
  sourceLabel: '',
  attachments: [],
  linkedRecordIds: [],
  isFlexible: true,
  scheduledDate: '2026-12-08',
  scheduledTime: null,
  version: 1,
  createdAt: '2026-12-08T08:00:00Z',
  updatedAt: '2026-12-08T08:00:00Z',
  archivedAt: null,
  ...overrides,
});

const makeHabit = (id: string, overrides: Partial<Habit> = {}): Habit => ({
  id,
  name: `Hábito ${id}`,
  description: '',
  areaId: null,
  cadence: 'diario',
  targetPerWeek: 7,
  preferredPeriod: 'manha',
  paused: false,
  archived: false,
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
  ...overrides,
});

test('CALENDAR_WEEKDAYS_SUN starts on Dom and isWeekendYmd detects Sun and Sat', () => {
  assert.deepEqual([...CALENDAR_WEEKDAYS_SUN], ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']);
  assert.equal(isWeekendYmd('2026-12-06'), true); // Sunday
  assert.equal(isWeekendYmd('2026-12-12'), true); // Saturday
  assert.equal(isWeekendYmd('2026-12-08'), false); // Tuesday
});

test('startOfSundayWeekYmd aligns mid-week, Saturday, and Sunday dates to Sunday', () => {
  // 2026-12-08 is Tuesday -> Sunday is 2026-12-06
  assert.equal(startOfSundayWeekYmd('2026-12-08'), '2026-12-06');
  // 2026-12-12 is Saturday -> Sunday is 2026-12-06
  assert.equal(startOfSundayWeekYmd('2026-12-12'), '2026-12-06');
  // 2026-12-13 is Sunday -> stays 2026-12-13
  assert.equal(startOfSundayWeekYmd('2026-12-13'), '2026-12-13');
});

test('buildWeekRangeDays generates exact 7 and 14 consecutive Sunday-aligned dates', () => {
  const week = buildWeekRangeDays('2026-12-10', 7);
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-12-06');
  assert.equal(week[6], '2026-12-12');

  const fortnight = buildWeekRangeDays('2026-12-10', 14);
  assert.equal(fortnight.length, 14);
  assert.equal(fortnight[0], '2026-12-06');
  assert.equal(fortnight[13], '2026-12-19');
});

test('buildMonthGrid covers leap February and year rollover with Sunday-first 35 or 42 cells', () => {
  const dec2026 = buildMonthGrid(2026, 11); // December 2026 (Dec 1 is Tuesday -> first cell is Sun Nov 29)
  assert.ok(dec2026.length === 35 || dec2026.length === 42);
  assert.equal(dec2026[0].ymd, '2026-11-29');
  const inMonthDec = dec2026.filter((c) => c.inCurrentMonth);
  assert.equal(inMonthDec.length, 31);
  assert.equal(inMonthDec[0].ymd, '2026-12-01');
  assert.equal(inMonthDec[30].ymd, '2026-12-31');

  const feb2024 = buildMonthGrid(2024, 1); // Leap year February
  assert.equal(feb2024.filter((c) => c.inCurrentMonth).length, 29);

  const yearBlocks = buildYearMonths(2026);
  assert.equal(yearBlocks.length, 12);
  assert.equal(yearBlocks[0].label, 'Janeiro');
  assert.equal(yearBlocks[11].label, 'Dezembro');
});

test('shiftCalendarAnchor navigates cleanly across 7d, 14d, month (no day-31 skip), and year', () => {
  assert.equal(shiftCalendarAnchor('2026-12-08', '7d', 1), '2026-12-15');
  assert.equal(shiftCalendarAnchor('2026-12-08', '14d', -1), '2026-11-24');
  assert.equal(shiftCalendarAnchor('2026-01-31', 'month', 1), '2026-02-01');
  assert.equal(shiftCalendarAnchor('2026-12-15', 'month', 1), '2027-01-01');
  assert.equal(shiftCalendarAnchor('2026-06-15', 'year', -1), '2025-01-01');
});

test('formatCalendarRangeTitle returns clean Portuguese headers', () => {
  const refNow = new Date(2026, 11, 8, 12);
  assert.equal(formatCalendarRangeTitle('2026-12-08', 'year', refNow), '2026');
  assert.equal(formatCalendarRangeTitle('2026-12-08', 'month', refNow), 'Dezembro de 2026');
  assert.equal(formatCalendarRangeTitle('2026-12-08', '7d', refNow), '06/dez – 12/dez');
  assert.equal(formatCalendarRangeTitle('2026-12-08', '14d', refNow), '06/dez – 19/dez');
});

test('summarizeDayActivity and buildDaySummaryIndex respect filters, paused habits, and sorting', () => {
  const records: KnowledgeRecord[] = [
    makeRec({ id: 'c2', recordType: 'compromisso', isFlexible: false, scheduledTime: '15:00' }),
    makeRec({ id: 'c1', recordType: 'compromisso', isFlexible: false, scheduledTime: '09:30' }),
    makeRec({ id: 'f1', recordType: 'acao', isFlexible: true }),
    makeRec({ id: 'd1', recordType: 'acao', status: 'concluido' }),
    makeRec({ id: 'n1', recordType: 'nota' }), // excluded
    makeRec({ id: 'arch', recordType: 'acao', status: 'arquivado', archivedAt: '2026-12-08T09:00:00Z' }), // excluded
  ];
  const habits: Habit[] = [
    makeHabit('h1'),
    makeHabit('h2'),
    makeHabit('h3', { paused: true }), // excluded
  ];
  const logs: HabitLog[] = [
    { id: 'h1_2026-12-08', habitId: 'h1', date: '2026-12-08', createdAt: '2026-12-08T08:00:00Z' },
    { id: 'h3_2026-12-08', habitId: 'h3', date: '2026-12-08', createdAt: '2026-12-08T08:00:00Z' },
  ];

  const all = summarizeDayActivity('2026-12-08', records, habits, logs, 'all');
  assert.deepEqual(all.fixedCommitments.map((r) => r.id), ['c1', 'c2']);
  assert.equal(all.flexibleActions.length, 1);
  assert.equal(all.completedActions.length, 1);
  assert.equal(all.habitsTotalCount, 2);
  assert.deepEqual(all.habitsDoneIds, ['h1']);
  assert.ok(all.intensity >= 3);

  const habitOnly = summarizeDayActivity('2026-12-08', records, habits, logs, 'habit:h1');
  assert.equal(habitOnly.totalActionsCount, 0);
  assert.equal(habitOnly.intensity, 4);

  const quiet = summarizeDayActivity('2026-12-09', records, habits, logs, 'all');
  assert.equal(quiet.intensity, 0);

  const index = buildDaySummaryIndex(['2026-12-08', '2026-12-09'], records, habits, logs, 'all');
  assert.equal(index.get('2026-12-08')?.totalActionsCount, 4);
  assert.equal(index.get('2026-12-09')?.totalActionsCount, 0);
});

test('summarizeDayActivity projects multi-day tarefa across startDate through endDate', () => {
  const spanTask = makeRec({
    id: 'span-1',
    recordType: 'tarefa',
    isFlexible: true,
    scheduledDate: '2026-12-10',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
  });

  const before = summarizeDayActivity('2026-12-09', [spanTask], [], [], 'all');
  const day1 = summarizeDayActivity('2026-12-10', [spanTask], [], [], 'all');
  const day2 = summarizeDayActivity('2026-12-11', [spanTask], [], [], 'all');
  const day3 = summarizeDayActivity('2026-12-12', [spanTask], [], [], 'all');
  const after = summarizeDayActivity('2026-12-13', [spanTask], [], [], 'all');

  assert.equal(before.totalActionsCount, 0);
  assert.equal(day1.flexibleActions.length, 1);
  assert.equal(day2.flexibleActions.length, 1);
  assert.equal(day3.flexibleActions.length, 1);
  assert.equal(after.totalActionsCount, 0);
});

