import test from 'node:test';
import assert from 'node:assert/strict';
import type { KnowledgeRecord } from '../types/anotai';
import {
  daysBetweenYmd,
  drawAnotherResurfaceRecord,
  getResurfaceEligibleRecords,
  markResurfaceAction,
  resolveDailyResurfaceState,
  type ResurfaceStorageLike,
} from './resurfacing';

function createMemoryStorage(): ResurfaceStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function makeNote(overrides: Partial<KnowledgeRecord> & { id: string; title: string; createdAt: string }): KnowledgeRecord {
  return {
    recordType: 'nota',
    content: 'Conteúdo da nota',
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
    updatedAt: overrides.createdAt,
    archivedAt: null,
    ...overrides,
  };
}

test('daysBetweenYmd computes exact calendar day differences across months', () => {
  assert.equal(daysBetweenYmd('2026-12-01', '2026-12-17'), 16);
  assert.equal(daysBetweenYmd('2026-12-02', '2026-12-17'), 15);
});

test('getResurfaceEligibleRecords filters to unarchived notes/references saved more than 15 days ago', () => {
  const todayYmd = '2026-12-17';
  const eligibleOld = makeNote({
    id: 'n-old-16',
    title: 'Nota antiga elegível',
    createdAt: '2026-12-01T10:00:00.000Z', // 16 days
  });
  const exactly15Days = makeNote({
    id: 'n-15',
    title: 'Nota com exatos 15 dias',
    createdAt: '2026-12-02T10:00:00.000Z', // 15 days -> not > 15
  });
  const archivedOld = makeNote({
    id: 'n-arch',
    title: 'Nota arquivada',
    createdAt: '2026-11-01T10:00:00.000Z',
    status: 'arquivado',
    archivedAt: '2026-11-10T10:00:00.000Z',
  });
  const taskOld = makeNote({
    id: 't-old',
    recordType: 'tarefa',
    title: 'Tarefa antiga',
    createdAt: '2026-11-01T10:00:00.000Z',
  });
  const inboxOld = makeNote({
    id: 'e-old',
    recordType: 'entrada',
    title: 'Entrada antiga',
    createdAt: '2026-11-01T10:00:00.000Z',
  });
  const lockedOld = makeNote({
    id: 'l-old',
    title: 'Nota trancada',
    createdAt: '2026-11-01T10:00:00.000Z',
    isLocked: true,
  });

  const result = getResurfaceEligibleRecords(
    [eligibleOld, exactly15Days, archivedOld, taskOld, inboxOld, lockedOld],
    todayYmd
  );
  assert.deepEqual(result.map((r) => r.id), ['n-old-16']);
});

test('resolveDailyResurfaceState keeps daily pick consistent and applies 15-day cooldown on Manter ativa', () => {
  const storage = createMemoryStorage();
  const noteA = makeNote({
    id: 'n-a',
    title: 'Ideia A',
    createdAt: '2026-11-01T10:00:00.000Z',
  });
  const noteB = makeNote({
    id: 'n-b',
    title: 'Ideia B',
    createdAt: '2026-11-05T10:00:00.000Z',
  });

  const first = resolveDailyResurfaceState({
    records: [noteA, noteB],
    todayYmd: '2026-12-17',
    uid: 'user-1',
    storage,
  });
  assert.ok(first.record);
  const pickedId = first.record.id;

  // Calling again on same day preserves the same pick
  const second = resolveDailyResurfaceState({
    records: [noteA, noteB],
    todayYmd: '2026-12-17',
    uid: 'user-1',
    storage,
  });
  assert.equal(second.record?.id, pickedId);

  // Marking "Manter ativa" records today's action and puts the note on a 15-day cooldown
  markResurfaceAction({
    uid: 'user-1',
    todayYmd: '2026-12-17',
    recordId: pickedId,
    action: 'kept',
    storage,
  });

  const afterActionToday = resolveDailyResurfaceState({
    records: [noteA, noteB],
    todayYmd: '2026-12-17',
    uid: 'user-1',
    storage,
  });
  assert.equal(afterActionToday.state.action, 'kept');

  // Next day should pick the OTHER note (since pickedId is cooled down until 2027-01-01)
  const nextDay = resolveDailyResurfaceState({
    records: [noteA, noteB],
    todayYmd: '2026-12-18',
    uid: 'user-1',
    storage,
  });
  assert.equal(nextDay.state.action, null);
  assert.notEqual(nextDay.record?.id, pickedId);

  // Drawing another when multiple eligible exist cycles to the next item
  const storage2 = createMemoryStorage();
  const initial2 = resolveDailyResurfaceState({
    records: [noteA, noteB],
    todayYmd: '2026-12-17',
    uid: 'user-2',
    storage: storage2,
  });
  const cycled = drawAnotherResurfaceRecord({
    records: [noteA, noteB],
    todayYmd: '2026-12-17',
    uid: 'user-2',
    currentRecordId: initial2.record?.id ?? null,
    storage: storage2,
  });
  assert.notEqual(cycled.record?.id, initial2.record?.id);
});
