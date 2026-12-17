import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectRecordConflicts,
  planTimestampEntityMerge,
} from '../src/utils/conflicts';
import {
  DEFAULT_SHARED_LIST_ID,
  buildSmartSuggestions,
  mergeCategoriesWithDefaults,
} from '../src/modules/financeiro/utils/shoppingHelpers';
import type { Habit, KnowledgeRecord } from '../src/types/anotai';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
} from '../src/modules/financeiro/types/shopping';

function makeRecord(overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  return {
    id: 'rec_1',
    recordType: 'nota',
    title: 'Registro teste',
    content: 'Conteúdo base',
    areaIds: [],
    projectId: null,
    objectiveId: null,
    frontName: null,
    status: 'ativo',
    epistemicType: 'nao_definido',
    privacyLevel: 'pessoal',
    isEncrypted: false,
    encryptedPayload: null,
    isLocked: false,
    tags: [],
    sourceUrl: '',
    sourceLabel: '',
    attachments: [],
    linkedRecordIds: [],
    isFlexible: true,
    scheduledDate: null,
    scheduledTime: null,
    startDate: null,
    endDate: null,
    dueDate: null,
    order: null,
    isFavorite: false,
    deviceId: 'dev_1',
    version: 1,
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-01T10:00:00.000Z',
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'hab_1',
    name: 'Leitura',
    description: '',
    areaId: null,
    cadence: 'diario',
    targetPerWeek: 7,
    preferredPeriod: 'manha',
    paused: false,
    archived: false,
    isFavorite: false,
    order: 0,
    deletedAt: null,
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

test('detectRecordConflicts keeps local tombstones deleted against stale non-deleted payloads', () => {
  const deletedMs = Date.parse('2026-10-02T12:00:00.000Z');
  const local = [
    makeRecord({
      id: 'rec_del',
      deletedAt: deletedMs,
      updatedAt: '2026-10-02T12:00:00.000Z',
    }),
  ];
  const staleIncoming = [
    makeRecord({
      id: 'rec_del',
      deletedAt: null,
      updatedAt: '2026-10-01T15:00:00.000Z',
    }),
  ];

  const report = detectRecordConflicts(
    local,
    staleIncoming,
    'Nuvem',
    '2026-10-02T12:05:00.000Z',
    {
      dirtyRecordIds: new Set(['rec_del']),
      dirtyBaseVersions: new Map([['rec_del', 1]]),
      lastSyncedAt: '2026-10-01T10:00:00.000Z',
    }
  );

  assert.equal(report.toFastForward.length, 0);
  assert.equal(report.conflicts.length, 0);
  assert.equal(report.unchangedCount, 1);
});

test('detectRecordConflicts propagates remote tombstone unless local was genuinely edited later', () => {
  const remoteDeleteMs = Date.parse('2026-10-03T10:00:00.000Z');

  const untouchedLocal = [
    makeRecord({
      id: 'rec_remote_del',
      updatedAt: '2026-10-01T10:00:00.000Z',
    }),
  ];
  const remoteTombstone = [
    makeRecord({
      id: 'rec_remote_del',
      deletedAt: remoteDeleteMs,
      updatedAt: '2026-10-03T10:00:00.000Z',
    }),
  ];

  const cleanDeleteReport = detectRecordConflicts(
    untouchedLocal,
    remoteTombstone,
    'Nuvem',
    '2026-10-03T10:05:00.000Z',
    {
      dirtyRecordIds: new Set(),
      dirtyBaseVersions: new Map(),
      lastSyncedAt: '2026-10-01T10:00:00.000Z',
    }
  );
  assert.equal(cleanDeleteReport.toFastForward.length, 1);
  assert.equal(cleanDeleteReport.toFastForward[0].incoming.deletedAt, remoteDeleteMs);
  assert.equal(cleanDeleteReport.conflicts.length, 0);

  // Local edited strictly AFTER remote tombstone -> raises reviewable conflict instead of silent data loss
  const editedLaterLocal = [
    makeRecord({
      id: 'rec_remote_del',
      title: 'Título editado offline depois',
      version: 2,
      updatedAt: '2026-10-04T09:00:00.000Z',
    }),
  ];
  const conflictReport = detectRecordConflicts(
    editedLaterLocal,
    remoteTombstone,
    'Nuvem',
    '2026-10-04T09:05:00.000Z',
    {
      dirtyRecordIds: new Set(['rec_remote_del']),
      dirtyBaseVersions: new Map([['rec_remote_del', 1]]),
      lastSyncedAt: '2026-10-01T10:00:00.000Z',
    }
  );
  assert.equal(conflictReport.conflicts.length, 1);
  assert.equal(conflictReport.toFastForward.length, 0);
});

test('planTimestampEntityMerge honors tombstones without resurrecting or blocking unrelated entities', () => {
  const remoteDeleteMs = Date.parse('2026-10-03T10:00:00.000Z');
  const localDeleteMs = Date.parse('2026-10-03T11:00:00.000Z');

  const localHabits: Habit[] = [
    makeHabit({
      id: 'hab_local_del',
      deletedAt: localDeleteMs,
      updatedAt: '2026-10-03T11:00:00.000Z',
    }),
    makeHabit({
      id: 'hab_remote_del',
      updatedAt: '2026-10-01T10:00:00.000Z',
    }),
    makeHabit({
      id: 'hab_conflict',
      name: 'Meditação editada depois',
      updatedAt: '2026-10-04T08:00:00.000Z',
    }),
  ];

  const remoteHabits: Habit[] = [
    makeHabit({
      id: 'hab_local_del',
      deletedAt: null,
      updatedAt: '2026-10-01T10:00:00.000Z',
    }),
    makeHabit({
      id: 'hab_remote_del',
      deletedAt: remoteDeleteMs,
      updatedAt: '2026-10-03T10:00:00.000Z',
    }),
    makeHabit({
      id: 'hab_conflict',
      deletedAt: remoteDeleteMs,
      updatedAt: '2026-10-03T10:00:00.000Z',
    }),
    makeHabit({
      id: 'hab_new_remote',
      name: 'Caminhada',
      updatedAt: '2026-10-04T07:00:00.000Z',
    }),
  ];

  const plan = planTimestampEntityMerge(
    localHabits,
    remoteHabits,
    (a, b) => a.name === b.name && (a.deletedAt ?? null) === (b.deletedAt ?? null),
    {
      dirtyIds: new Set(['hab_local_del', 'hab_conflict']),
      lastSyncedAt: '2026-10-01T10:00:00.000Z',
    }
  );

  assert.deepEqual(
    plan.toAdd.map((h) => h.id),
    ['hab_new_remote']
  );
  assert.deepEqual(
    plan.toUpdate.map((h) => h.id),
    ['hab_remote_del']
  );
  assert.deepEqual(plan.divergentIds, ['hab_conflict']);
});

test('mergeCategoriesWithDefaults hides tombstoned default categories and prevents resurrection', () => {
  const deletedCategory: ShoppingCategory = {
    id: 'cat_mercado',
    ownerUid: 'user_1',
    coupleId: 'couple_1_2',
    name: 'Mercado',
    isShared: true,
    isDefault: true,
    sortOrder: 10,
    deletedAt: Date.now(),
    clientCreatedAt: '2026-10-01T10:00:00.000Z',
    clientUpdatedAt: '2026-10-05T10:00:00.000Z',
  };

  const merged = mergeCategoriesWithDefaults([deletedCategory], 'user_1', 'couple_1_2');
  assert.equal(merged.some((c) => c.id === 'cat_mercado'), false);
  assert.ok(merged.length > 0);
});

test('buildSmartSuggestions excludes tombstoned catalog entries', () => {
  const categories = mergeCategoriesWithDefaults([], 'user_1', 'couple_1_2');
  const catalog: ShoppingCatalogEntry[] = [
    {
      id: 'c_active',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Café',
      normalizedName: 'cafe',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      usageCount: 4,
      lastAddedAt: '2026-10-05T10:00:00.000Z',
      deletedAt: null,
      clientCreatedAt: '2026-10-01T10:00:00.000Z',
      clientUpdatedAt: '2026-10-05T10:00:00.000Z',
    },
    {
      id: 'c_deleted',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Açúcar',
      normalizedName: 'acucar',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      usageCount: 9,
      lastAddedAt: '2026-10-05T10:00:00.000Z',
      deletedAt: 1760000000000,
      clientCreatedAt: '2026-10-01T10:00:00.000Z',
      clientUpdatedAt: '2026-10-05T10:00:00.000Z',
    },
  ];

  const suggestions = buildSmartSuggestions({
    catalog,
    activeItems: [],
    activeListId: DEFAULT_SHARED_LIST_ID,
    selectedCategoryId: 'all',
    query: '',
    categories,
  });

  assert.deepEqual(
    suggestions.map((s) => s.id),
    ['c_active']
  );
});
