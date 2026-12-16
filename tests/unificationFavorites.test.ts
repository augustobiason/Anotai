import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterRecords,
  migrateObjectivesToProjects,
  partitionRoutineItems,
  resolveProjectHorizon,
  sortWithFavoritesAndOrder,
} from '../src/utils/domain';
import { resolveAutoFeaturedEntries } from '../src/utils/featured';
import type {
  Habit,
  KnowledgeRecord,
  LifeArea,
  MonthlyFinanceSnapshot,
  Objective,
  Project,
} from '../src/types/anotai';

const NOW = '2026-06-15T12:00:00.000Z';

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    name: 'Projeto Teste',
    purpose: 'Propósito',
    areaIds: ['area-1'],
    objectiveId: null,
    mode: 'simples',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: [],
    isFeatured: false,
    isFavorite: false,
    requiresEpistemicTag: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeObjective(overrides: Partial<Objective> = {}): Objective {
  return {
    id: 'obj-1',
    title: 'Objetivo Teste',
    purpose: 'Propósito do objetivo',
    areaIds: ['area-1'],
    horizon: 'curto',
    status: 'em_desenvolvimento',
    targetDate: '2026-12-31',
    progressMode: 'manual',
    manualProgress: 45,
    indicatorLabel: 'Indicador X',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRecord(overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  return {
    id: 'rec-1',
    recordType: 'tarefa',
    title: 'Tarefa teste',
    content: '',
    areaIds: ['area-1'],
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
    scheduledDate: '2026-06-15',
    scheduledTime: null,
    startDate: null,
    endDate: null,
    dueDate: null,
    order: null,
    isFavorite: false,
    deviceId: 'dev-test',
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    ...overrides,
  };
}

test('migrateObjectivesToProjects enriches single-linked project without duplicating cards and migrates standalone objectives idempotently', () => {
  const objLinked = makeObjective({
    id: 'obj-linked',
    title: 'Objetivo Vinculado',
    horizon: 'longo',
    targetDate: '2027-01-01',
    indicatorLabel: 'Meta 2027',
    progressMode: 'manual',
    manualProgress: 60,
  });
  const objStandalone = makeObjective({
    id: 'obj-solo',
    title: 'Hábito Contínuo de Saúde',
    horizon: 'continuo',
    targetDate: null,
    progressMode: 'auto',
    manualProgress: 0,
    indicatorLabel: '',
  });
  const objMulti = makeObjective({
    id: 'obj-multi',
    title: 'Programa Amplo',
    horizon: 'medio',
  });

  const projSingle = makeProject({
    id: 'proj-single',
    name: 'Projeto Existente',
    objectiveId: 'obj-linked',
    purpose: '',
    isFeatured: true,
    isFavorite: undefined,
  });
  const projMultiA = makeProject({ id: 'proj-ma', name: 'Frente A', objectiveId: 'obj-multi' });
  const projMultiB = makeProject({ id: 'proj-mb', name: 'Frente B', objectiveId: 'obj-multi' });

  const recFromObj = makeRecord({ id: 'rec-from-obj', objectiveId: 'obj-solo', projectId: null });
  const recAlreadyProj = makeRecord({
    id: 'rec-both',
    objectiveId: 'obj-linked',
    projectId: 'proj-single',
  });

  const snap: MonthlyFinanceSnapshot = {
    id: 'fin-1',
    monthKey: '2026-06',
    status: 'equilibrado',
    savingsRatePct: 20,
    reserveProgressPct: 50,
    incomeTotal: null,
    expenseTotal: null,
    note: '',
    linkedObjectiveId: 'obj-solo',
    privacyLevel: 'restrito',
    importedVia: 'manual',
    sourceApp: '',
    updatedAt: NOW,
    createdAt: NOW,
  };

  const first = migrateObjectivesToProjects({
    objectives: [objLinked, objStandalone, objMulti],
    projects: [projSingle, projMultiA, projMultiB],
    records: [recFromObj, recAlreadyProj],
    financeSnapshots: [snap],
  });

  assert.equal(first.changed, true);
  // 3 original projects + 1 standalone + 1 multi-linked deterministic = 5 (single-linked NOT duplicated)
  assert.equal(first.projects.length, 5);

  const enriched = first.projects.find((p) => p.id === 'proj-single')!;
  assert.equal(enriched.objectiveId, null);
  assert.equal(enriched.horizon, 'longo');
  assert.equal(enriched.targetDate, '2027-01-01');
  assert.equal(enriched.indicatorLabel, 'Meta 2027');
  assert.equal(enriched.progressMode, 'manual');
  assert.equal(enriched.manualProgress, 60);
  assert.equal(enriched.purpose, objLinked.purpose);
  assert.equal(enriched.isFavorite, true);

  const soloProj = first.projects.find((p) => p.id === 'proj_obj_obj-solo')!;
  assert.equal(soloProj.name, 'Hábito Contínuo de Saúde');
  assert.equal(soloProj.horizon, 'continuo');
  assert.equal(soloProj.mode, 'continuo');

  const multiDet = first.projects.find((p) => p.id === 'proj_obj_obj-multi')!;
  assert.equal(multiDet.horizon, 'medio');
  assert.equal(first.projects.find((p) => p.id === 'proj-ma')!.objectiveId, null);
  assert.equal(first.projects.find((p) => p.id === 'proj-mb')!.objectiveId, null);

  assert.equal(first.records.find((r) => r.id === 'rec-from-obj')!.projectId, 'proj_obj_obj-solo');
  assert.equal(first.records.find((r) => r.id === 'rec-from-obj')!.objectiveId, null);
  assert.equal(first.records.find((r) => r.id === 'rec-both')!.projectId, 'proj-single');
  assert.equal(first.records.find((r) => r.id === 'rec-both')!.objectiveId, null);
  assert.equal(first.financeSnapshots[0].linkedObjectiveId, 'proj_obj_obj-solo');

  // Idempotency on re-import of standalone/multi objectives (deterministic IDs prevent duplicates)
  const reimport = migrateObjectivesToProjects({
    objectives: [objStandalone, objMulti],
    projects: first.projects,
    records: first.records,
    financeSnapshots: first.financeSnapshots,
  });
  assert.equal(reimport.projects.length, 5);
  assert.equal(reimport.updatedRecords.length, 0);
  assert.equal(reimport.updatedFinanceSnapshots.length, 0);

  // No-op after objectives store is cleared locally
  const cleared = migrateObjectivesToProjects({
    objectives: [],
    projects: first.projects,
    records: first.records,
    financeSnapshots: first.financeSnapshots,
  });
  assert.equal(cleared.changed, false);
  assert.equal(cleared.projects.length, 5);
});

test('resolveProjectHorizon prioritizes explicit horizon and falls back by project mode', () => {
  assert.equal(resolveProjectHorizon({ horizon: 'curto', mode: 'continuo' }), 'curto');
  assert.equal(resolveProjectHorizon({ horizon: 'longo', mode: 'simples' }), 'longo');
  assert.equal(resolveProjectHorizon({ mode: 'continuo' }), 'continuo');
  assert.equal(resolveProjectHorizon({ mode: 'complexo' }), 'medio');
});

test('sortWithFavoritesAndOrder pins favorites to top and respects ascending numeric order', () => {
  const items = [
    { id: 'c', isFavorite: false, order: 2, updatedAt: '2026-06-15T10:00:00Z' },
    { id: 'a', isFavorite: true, order: 5, updatedAt: '2026-06-15T08:00:00Z' },
    { id: 'b', isFavorite: false, order: 1, updatedAt: '2026-06-15T09:00:00Z' },
    { id: 'd', isFavorite: true, order: 1, updatedAt: '2026-06-15T07:00:00Z' },
  ];

  const sorted = sortWithFavoritesAndOrder(items);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ['d', 'a', 'b', 'c']
  );
});

test('filterRecords pins favorite library records at top before manual order', () => {
  const recs = [
    makeRecord({ id: 'n1', recordType: 'nota', title: 'Nota B', isFavorite: false, order: 0 }),
    makeRecord({ id: 'n2', recordType: 'nota', title: 'Nota Fav', isFavorite: true, order: 10 }),
    makeRecord({ id: 'n3', recordType: 'nota', title: 'Nota C', isFavorite: false, order: 1 }),
  ];

  const filtered = filterRecords(recs, {
    query: '',
    areaId: 'todas',
    projectId: 'todos',
    frontName: 'todas',
    recordType: 'todos',
    epistemicType: 'todos',
    privacyLevel: 'todos',
    tag: 'todas',
    includeArchived: false,
  });

  assert.deepEqual(
    filtered.map((r) => r.id),
    ['n2', 'n1', 'n3']
  );
});

test('partitionRoutineItems pins favorite tasks at top of fixedToday and flexibleToday', () => {
  const recs = [
    makeRecord({
      id: 'flex-1',
      title: 'Flex normal',
      isFlexible: true,
      isFavorite: false,
      order: 0,
      scheduledDate: '2026-06-15',
    }),
    makeRecord({
      id: 'flex-fav',
      title: 'Flex favorita',
      isFlexible: true,
      isFavorite: true,
      order: 5,
      scheduledDate: '2026-06-15',
    }),
    makeRecord({
      id: 'fix-early',
      title: 'Compromisso 08h',
      isFlexible: false,
      isFavorite: false,
      scheduledDate: '2026-06-15',
      scheduledTime: '08:00',
    }),
    makeRecord({
      id: 'fix-fav',
      title: 'Compromisso favorito 14h',
      isFlexible: false,
      isFavorite: true,
      scheduledDate: '2026-06-15',
      scheduledTime: '14:00',
    }),
  ];

  const { fixedToday, flexibleToday } = partitionRoutineItems(recs, '2026-06-15');
  assert.deepEqual(
    fixedToday.map((r) => r.id),
    ['fix-fav', 'fix-early']
  );
  assert.deepEqual(
    flexibleToday.map((r) => r.id),
    ['flex-fav', 'flex-1']
  );
});

test('resolveAutoFeaturedEntries automatically includes starred projects, areas, habits, and records without duplicates or archived items', () => {
  const projects: Project[] = [
    makeProject({ id: 'p-fav', name: 'Projeto Estrela', isFavorite: true, order: 1 }),
    makeProject({ id: 'p-arch', name: 'Projeto Arquivado', isFavorite: true, status: 'arquivado' }),
  ];
  const areas: LifeArea[] = [
    {
      id: 'a-fav',
      name: 'Saúde',
      description: '',
      icon: 'heart',
      order: 0,
      isFavorite: true,
      archived: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'a-arch',
      name: 'Antiga',
      description: '',
      icon: 'folder',
      order: 1,
      isFavorite: true,
      archived: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
  const habits: Habit[] = [
    {
      id: 'h-fav',
      name: 'Leitura diária',
      description: '',
      areaId: null,
      cadence: 'diario',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      targetPerWeek: 7,
      preferredPeriod: 'manha',
      order: 0,
      isFavorite: true,
      paused: false,
      archived: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
  const records: KnowledgeRecord[] = [
    makeRecord({ id: 'r-fav', recordType: 'nota', title: 'Nota Estrela', isFavorite: true }),
    makeRecord({
      id: 'r-arch',
      recordType: 'nota',
      title: 'Nota Arquivada',
      isFavorite: true,
      status: 'arquivado',
    }),
  ];

  const resolved = resolveAutoFeaturedEntries({
    customEntries: [
      { kind: 'module', id: 'financeiro' },
      { kind: 'project', id: 'p-fav' }, // already starred -> should not duplicate
    ],
    projects,
    areas,
    habits,
    records,
  });

  assert.deepEqual(
    resolved.map((e) => e.key),
    ['module:financeiro', 'project:p-fav', 'area:a-fav', 'habit:h-fav', 'record:r-fav']
  );
  assert.equal(resolved[1].isStarred, true);
  assert.equal(resolved[2].isStarred, true);
  assert.equal(resolved[3].isStarred, true);
  assert.equal(resolved[4].isStarred, true);
});
