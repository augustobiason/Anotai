import test from 'node:test';
import assert from 'node:assert/strict';
import type { KnowledgeRecord } from '../types/anotai';
import {
  buildFocusTaskQueue,
  formatTimerClock,
  getPendingInboxQueue,
  getQuickScheduleDates,
} from './focusTriage';

function makeRecord(overrides: Partial<KnowledgeRecord> & { id: string; title: string }): KnowledgeRecord {
  return {
    recordType: 'entrada',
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
    scheduledDate: null,
    version: 1,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

test('getPendingInboxQueue excludes archived, deleted, and non-entrada items', () => {
  const pending1 = makeRecord({
    id: 'e1',
    title: 'Mais antiga',
    createdAt: '2026-12-10T09:00:00.000Z',
  });
  const pending2 = makeRecord({
    id: 'e2',
    title: 'Mais recente',
    createdAt: '2026-12-17T09:00:00.000Z',
  });
  const archived = makeRecord({
    id: 'e-arch',
    title: 'Arquivada',
    status: 'arquivado',
    archivedAt: '2026-12-12T10:00:00.000Z',
  });
  const deleted = makeRecord({
    id: 'e-del',
    title: 'Descartada',
    deletedAt: 1734400000000,
  });
  const note = makeRecord({
    id: 'n1',
    recordType: 'nota',
    title: 'Nota já classificada',
  });

  const queue = getPendingInboxQueue([pending1, pending2, archived, deleted, note]);
  assert.deepEqual(
    queue.map((r) => r.id),
    ['e2', 'e1']
  );
});

test('buildFocusTaskQueue prioritizes fixed today, then flexible today, carryover, unscheduled, and upcoming', () => {
  const todayYmd = '2026-12-17';
  const fixedToday = makeRecord({
    id: 't-fixed',
    recordType: 'tarefa',
    title: 'Reunião 14h',
    scheduledDate: todayYmd,
    scheduledTime: '14:00',
    isFlexible: false,
  });
  const flexToday = makeRecord({
    id: 't-flex',
    recordType: 'tarefa',
    title: 'Responder e-mail',
    scheduledDate: todayYmd,
    isFlexible: true,
  });
  const carryover = makeRecord({
    id: 't-carry',
    recordType: 'tarefa',
    title: 'Pendente de ontem',
    scheduledDate: '2026-12-16',
    isFlexible: true,
  });
  const unscheduled = makeRecord({
    id: 't-backlog',
    recordType: 'tarefa',
    title: 'Sem prazo',
    scheduledDate: null,
    isFlexible: true,
  });
  const upcoming = makeRecord({
    id: 't-up',
    recordType: 'tarefa',
    title: 'Amanhã',
    scheduledDate: '2026-12-18',
    isFlexible: true,
  });
  const doneToday = makeRecord({
    id: 't-done',
    recordType: 'tarefa',
    title: 'Já concluída',
    scheduledDate: todayYmd,
    status: 'concluido',
  });
  const deletedTask = makeRecord({
    id: 't-del',
    recordType: 'tarefa',
    title: 'Excluída',
    scheduledDate: todayYmd,
    deletedAt: 1734400000000,
  });

  const queue = buildFocusTaskQueue(
    [upcoming, unscheduled, carryover, flexToday, fixedToday, doneToday, deletedTask],
    todayYmd
  );
  assert.deepEqual(
    queue.map((t) => t.id),
    ['t-fixed', 't-flex', 't-carry', 't-backlog', 't-up']
  );
});

test('formatTimerClock and getQuickScheduleDates return accurate values', () => {
  assert.equal(formatTimerClock(25 * 60), '25:00');
  assert.equal(formatTimerClock(15 * 60), '15:00');
  assert.equal(formatTimerClock(65), '01:05');
  assert.equal(formatTimerClock(-5), '00:00');

  assert.deepEqual(getQuickScheduleDates('2026-12-17'), {
    tomorrowYmd: '2026-12-18',
    nextWeekYmd: '2026-12-24',
  });
});
