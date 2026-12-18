import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Habit,
  HabitLog,
  KnowledgeRecord,
  LifeArea,
  MonthlyFinanceSnapshot,
  PeriodicReview,
  Project,
  RadarItem,
} from '../types/anotai';
import {
  DEFAULT_ALERT_PREFERENCES,
  DEFAULT_FINANCE_HOOK_CONFIG,
} from '../types/anotai';
import {
  areDashboardConfigsEqual,
  canUploadRecordToCloud,
  deserializeAreaFromCloud,
  deserializeProjectFromCloud,
  deserializeRecordFromCloud,
  normalizeDashboardConfig,
  serializeAreaForCloud,
  serializeFinanceSnapshotForCloud,
  serializeHabitForCloud,
  serializeHabitLogForCloud,
  serializeProjectForCloud,
  serializeRadarItemForCloud,
  serializeRecordForCloud,
  serializeReviewForCloud,
  serializeWorkspaceConfigForCloud,
  stripInlineAttachmentBlobs,
  toFirestoreSafeId,
} from './cloudSync';

const BASE_RECORD: KnowledgeRecord = {
  id: 'rec-abc-123',
  recordType: 'nota',
  title: 'Nota de teste',
  content: 'Conteúdo pessoal estruturado.',
  areaIds: ['area-pessoal'],
  projectId: null,
  frontName: null,
  status: 'ativo',
  epistemicType: 'fato',
  privacyLevel: 'pessoal',
  tags: [{ label: 'orçamento', dimension: 'assunto' }],
  sourceUrl: 'https://exemplo.com/doc',
  sourceLabel: 'Portal oficial',
  attachments: [
    {
      id: 'att-1',
      name: 'foto.png',
      mimeType: 'image/png',
      sizeBytes: 245000,
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA',
      createdAt: '2026-12-08T10:00:00.000Z',
    },
  ],
  linkedRecordIds: [],
  isFlexible: true,
  scheduledDate: null,
  version: 2,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  archivedAt: null,
};

test('toFirestoreSafeId normalizes illegal chars and caps length at 128', () => {
  assert.equal(toFirestoreSafeId('rec/123$bad id!'), 'rec_123_bad_id_');
  const huge = 'a'.repeat(200);
  assert.equal(toFirestoreSafeId(huge).length, 128);
  assert.equal(toFirestoreSafeId('   ', 'fallback'), 'fallback_id');
  assert.match(toFirestoreSafeId('hab-1_2026-12-08'), /^[a-zA-Z0-9_\-]+$/);
});

test('canUploadRecordToCloud blocks plaintext sensivel records and allows sealed AES-256-GCM records', () => {
  assert.equal(canUploadRecordToCloud(BASE_RECORD), true);

  const plaintextSensitive: KnowledgeRecord = {
    ...BASE_RECORD,
    privacyLevel: 'sensivel',
    isEncrypted: false,
    encryptedPayload: null,
    content: 'segredo em texto aberto',
  };
  assert.equal(canUploadRecordToCloud(plaintextSensitive), false);

  const leakedContentSensitive: KnowledgeRecord = {
    ...plaintextSensitive,
    isEncrypted: true,
    encryptedPayload: {
      v: 1,
      alg: 'AES-256-GCM',
      iv: 'MTIzNDU2Nzg5MDEy',
      ciphertext: 'YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=',
    },
    content: 'ainda tem texto aberto!',
  };
  assert.equal(canUploadRecordToCloud(leakedContentSensitive), false);

  const sealedSensitive: KnowledgeRecord = {
    ...leakedContentSensitive,
    title: 'Registro protegido no cofre',
    content: '',
    sourceUrl: '',
    sourceLabel: '',
    attachments: [],
  };
  assert.equal(canUploadRecordToCloud(sealedSensitive), true);
});

test('stripInlineAttachmentBlobs removes base64 dataUrl while keeping metadata', () => {
  const { metadataList, strippedCount } = stripInlineAttachmentBlobs(BASE_RECORD.attachments);
  assert.equal(strippedCount, 1);
  assert.equal(metadataList.length, 1);
  assert.equal(metadataList[0].name, 'foto.png');
  assert.equal(metadataList[0].sizeBytes, 245000);
  assert.equal('dataUrl' in metadataList[0], false);
});

test('serializeRecordForCloud clamps bounds, omits undefined, strips blobs, and round-trips cleanly', () => {
  const { docId, docData, strippedCount } = serializeRecordForCloud('uid-owner-1', {
    ...BASE_RECORD,
    title: 'X'.repeat(650),
  });
  assert.equal(docId, 'rec-abc-123');
  assert.equal(strippedCount, 1);
  assert.equal(docData.title.length, 500);
  assert.equal(docData.ownerUid, 'uid-owner-1');
  for (const [k, v] of Object.entries(docData)) {
    assert.notEqual(v, undefined, `Field ${k} must not be undefined for Firestore`);
  }

  const restored = deserializeRecordFromCloud(docData as unknown as Record<string, unknown>);
  assert.equal(restored.id, 'rec-abc-123');
  assert.equal(restored.version, 2);
  assert.equal(restored.attachments.length, 1);
  assert.equal(restored.attachments[0].dataUrl, undefined);
});

test('serializeReviewForCloud and serializeFinanceSnapshotForCloud produce exact blueprint keys', () => {
  const rev: PeriodicReview = {
    id: 'rev-2026-W50',
    periodType: 'semanal',
    periodKey: '2026-W50',
    periodLabel: 'Semana 50 · 07/dez a 13/dez',
    startDate: '2026-12-07',
    endDate: '2026-12-13',
    status: 'rascunho',
    metrics: {
      completedRecords: 2,
      createdRecords: 4,
      inboxCreated: 1,
      inboxPendingNow: 3,
      milestonesCompleted: 1,
      activeProjectsTouched: 2,
      activeProjectsTotal: 3,
      decisionsLogged: 1,
      opportunitiesOpen: 2,
      habitLogsCount: 5,
      habitTargetCount: 14,
      radarResolvedCount: 0,
      radarPendingNow: 3,
      epistemicFacts: 2,
      epistemicHypotheses: 1,
      epistemicProposals: 1,
    },
    checklist: [{ id: 'c1', label: 'Triar entrada', done: true, targetModule: 'entrada' }],
    highlights: 'Avanço estável.',
    blockers: '',
    learnings: '',
    decisions: '',
    nextPriorities: ['Fechar pauta'],
    rhythmNote: 'equilibrado',
    linkedFinanceMonth: null,
    completedAt: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T11:00:00.000Z',
  };
  const { docData: revDoc } = serializeReviewForCloud('uid-1', rev);
  assert.equal(revDoc.periodKey, '2026-W50');
  assert.equal(revDoc.linkedFinanceMonth, null);

  const fin: MonthlyFinanceSnapshot = {
    id: 'fin-2026-12',
    monthKey: '2026-12',
    status: 'equilibrado',
    sourceApp: 'Planilha',
    savingsRatePct: 120, // should clamp to 100
    reserveProgressPct: 68,
    incomeTotal: null,
    expenseTotal: null,
    linkedObjectiveId: null,
    note: 'Sem surpresas.',
    privacyLevel: 'restrito',
    importedVia: 'manual',
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
  };
  const { docData: finDoc } = serializeFinanceSnapshotForCloud('uid-1', fin);
  assert.equal(finDoc.savingsRatePct, 100);
  assert.equal(finDoc.privacyLevel, 'restrito');
});

test('serializeAreaForCloud preserves expanded icons and falls back safely on unknown icon', () => {
  const musicArea: LifeArea = {
    id: 'area-cultura',
    name: 'Cultura e Música',
    description: 'Concertos, discos e estudos.',
    icon: 'music',
    order: 4,
    archived: false,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
  };
  const { docData } = serializeAreaForCloud('uid-1', musicArea);
  assert.equal(docData.icon, 'music');

  const restored = deserializeAreaFromCloud(docData as unknown as Record<string, unknown>);
  assert.equal(restored.icon, 'music');

  const fallback = deserializeAreaFromCloud({
    ...(docData as unknown as Record<string, unknown>),
    icon: 'nonexistent-icon',
  });
  assert.equal(fallback.icon, 'folder');
});

test('serializeRecordForCloud and deserializeRecordFromCloud preserve startDate/endDate and normalize legacy types', () => {
  const { docData } = serializeRecordForCloud('uid-owner-1', {
    ...BASE_RECORD,
    id: 'rec-span-1',
    recordType: 'acao',
    scheduledDate: '2026-12-10',
    startDate: '2026-12-10',
    endDate: '2026-12-14',
  });
  assert.equal(docData.recordType, 'tarefa');
  assert.equal(docData.startDate, '2026-12-10');
  assert.equal(docData.endDate, '2026-12-14');

  const restored = deserializeRecordFromCloud({
    ...(docData as unknown as Record<string, unknown>),
    recordType: 'decisao',
  });
  assert.equal(restored.recordType, 'nota');
  assert.equal(restored.startDate, '2026-12-10');
  assert.equal(restored.endDate, '2026-12-14');
});

test('normalizeDashboardConfig resolves colSpan defaults, splits entrada_projetos, persists maxItems, and strips oportunidades', () => {
  const defaults = normalizeDashboardConfig([]);
  assert.deepEqual(
    defaults.map((b) => ({
      id: b.id,
      colSpan: b.colSpan,
      visible: b.visible,
      maxItems: b.maxItems,
    })),
    [
      { id: 'captura', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'resumo', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'hoje', colSpan: 2, visible: true, maxItems: undefined },
      { id: 'financas', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'alertas', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'lembrar', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'entrada', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'projetos_destaque', colSpan: 1, visible: true, maxItems: 4 },
      { id: 'objetivos', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'biblioteca', colSpan: 1, visible: true, maxItems: undefined },
      { id: 'areas', colSpan: 2, visible: true, maxItems: undefined },
    ]
  );

  const legacyOnlyCalendar = [
    { id: 'captura', visible: true },
    { id: 'calendario_semana', visible: false },
    { id: 'entrada_projetos', visible: false, colSpan: 2 },
    { id: 'oportunidades', visible: true, colSpan: 1 },
    { id: 'resumo', visible: true },
  ];
  const migrated = normalizeDashboardConfig(legacyOnlyCalendar);
  assert.equal(migrated[0].id, 'captura');
  assert.equal(migrated[0].colSpan, 1);
  assert.equal(migrated[1].id, 'hoje');
  assert.equal(migrated[1].visible, false);
  assert.equal(migrated[1].colSpan, 2);
  assert.equal(migrated[2].id, 'entrada');
  assert.equal(migrated[2].visible, false);
  assert.equal(migrated[2].colSpan, 1);
  assert.equal(migrated[3].id, 'projetos_destaque');
  assert.equal(migrated[3].visible, false);
  assert.equal(migrated[3].colSpan, 1);
  assert.equal(migrated[3].maxItems, 4);
  assert.equal(migrated.some((b) => (b.id as string) === 'calendario_semana'), false);
  assert.equal(migrated.some((b) => (b.id as string) === 'entrada_projetos'), false);
  assert.equal(migrated.some((b) => (b.id as string) === 'oportunidades'), false);

  const legacyWithBoth = [
    { id: 'captura', visible: true, colSpan: 2 },
    { id: 'calendario_semana', visible: false },
    { id: 'hoje', visible: true, colSpan: 1 },
    { id: 'projetos_destaque', visible: true, colSpan: 2, maxItems: 6 },
  ];
  const deduped = normalizeDashboardConfig(legacyWithBoth);
  assert.equal(deduped.filter((b) => b.id === 'hoje').length, 1);
  assert.equal(deduped[0].colSpan, 2);
  assert.equal(deduped[1].id, 'hoje');
  assert.equal(deduped[1].visible, true);
  assert.equal(deduped[1].colSpan, 1);
  const featBlock = deduped.find((b) => b.id === 'projetos_destaque')!;
  assert.equal(featBlock.colSpan, 2);
  assert.equal(featBlock.maxItems, 6);

  const toggledSpan = deduped.map((b) =>
    b.id === 'captura' ? { ...b, colSpan: 1 as const } : b
  );
  const changedCount = deduped.map((b) =>
    b.id === 'projetos_destaque' ? { ...b, maxItems: 2 as const } : b
  );
  assert.equal(areDashboardConfigsEqual(deduped, deduped), true);
  assert.equal(areDashboardConfigsEqual(deduped, toggledSpan), false);
  assert.equal(areDashboardConfigsEqual(deduped, changedCount), false);

  const cloudPayload = serializeWorkspaceConfigForCloud({
    ownerUid: 'uid-1',
    aiAutonomyLevel: 2,
    vaultMetadata: null,
    dashboardConfig: deduped,
    alertPreferences: DEFAULT_ALERT_PREFERENCES,
    financeHookConfig: DEFAULT_FINANCE_HOOK_CONFIG,
    clientUpdatedAt: '2026-12-16T10:00:00.000Z',
  });
  assert.equal(cloudPayload.dashboardConfig[0].id, 'captura');
  assert.equal(cloudPayload.dashboardConfig[0].colSpan, 2);
  assert.equal(cloudPayload.dashboardConfig[1].id, 'hoje');
  assert.equal(cloudPayload.dashboardConfig[1].colSpan, 1);
  const cloudFeat = cloudPayload.dashboardConfig.find((b) => b.id === 'projetos_destaque')!;
  assert.equal(cloudFeat.maxItems, 6);
});

test('serializeProjectForCloud preserves objective unification fields, favorites/order, and guards enums/empty names', () => {
  const proj: Project = {
    id: 'proj-unif-1',
    name: '   ',
    purpose: 'Unificado com horizonte e meta.',
    areaIds: ['area-1'],
    objectiveId: null,
    horizon: 'longo',
    targetDate: '2027-06-30',
    progressMode: 'manual',
    manualProgress: 135,
    indicatorLabel: 'Marcos concluídos',
    order: 3,
    mode: 'invalido' as Project['mode'],
    status: 'ativo' as unknown as Project['status'],
    nextAction: '',
    fronts: ['Frente A'],
    isFeatured: false,
    isFavorite: true,
    requiresEpistemicTag: true,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  };
  const { docData } = serializeProjectForCloud('uid-owner-1', proj);
  assert.equal(docData.name, 'Projeto');
  assert.equal(docData.horizon, 'longo');
  assert.equal(docData.targetDate, '2027-06-30');
  assert.equal(docData.progressMode, 'manual');
  assert.equal(docData.manualProgress, 100);
  assert.equal(docData.indicatorLabel, 'Marcos concluídos');
  assert.equal(docData.order, 3);
  assert.equal(docData.mode, 'simples');
  assert.equal(docData.status, 'em_desenvolvimento');
  assert.equal(docData.isFavorite, true);
  assert.equal(docData.isFeatured, true);

  const restored = deserializeProjectFromCloud(docData as unknown as Record<string, unknown>);
  assert.equal(restored.horizon, 'longo');
  assert.equal(restored.isFavorite, true);
  assert.equal(restored.order, 3);
});

test('serializeHabitForCloud, serializeAreaForCloud, and serializeRecordForCloud guard isFavorite, order, and cadence invariants', () => {
  const habit: Habit = {
    id: 'hab-1',
    name: '',
    description: '',
    areaId: null,
    cadence: 'dias_especificos',
    daysOfWeek: [],
    targetPerWeek: 3,
    preferredPeriod: 'desconhecido' as Habit['preferredPeriod'],
    paused: false,
    archived: false,
    isFavorite: true,
    order: 2,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  };
  const { docData: habDoc } = serializeHabitForCloud('uid-1', habit);
  assert.equal(habDoc.name, 'Hábito');
  assert.equal(habDoc.cadence, 'semanal');
  assert.equal(habDoc.preferredPeriod, 'qualquer');
  assert.equal(habDoc.isFavorite, true);
  assert.equal(habDoc.order, 2);

  const { docData: areaDoc } = serializeAreaForCloud('uid-1', {
    id: 'area-empty',
    name: ' ',
    description: '',
    icon: 'folder',
    order: -1,
    isFavorite: true,
    archived: false,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  });
  assert.equal(areaDoc.name, 'Área');
  assert.equal(areaDoc.order, 0);
  assert.equal(areaDoc.isFavorite, true);

  const { docData: recDoc } = serializeRecordForCloud('uid-1', {
    ...BASE_RECORD,
    isFavorite: true,
    order: 5,
    status: 'invalid' as KnowledgeRecord['status'],
    epistemicType: 'invalid' as KnowledgeRecord['epistemicType'],
    privacyLevel: 'invalid' as KnowledgeRecord['privacyLevel'],
  });
  assert.equal(recDoc.isFavorite, true);
  assert.equal(recDoc.order, 5);
  assert.equal(recDoc.status, 'ativo');
  assert.equal(recDoc.epistemicType, 'nao_definido');
  assert.equal(recDoc.privacyLevel, 'pessoal');

  const log: HabitLog = {
    id: 'hlog-1',
    habitId: 'hab-1',
    date: '2026-12-16T12:00:00Z',
    createdAt: '2026-12-16T12:00:00Z',
  };
  const { docData: logDoc } = serializeHabitLogForCloud('uid-1', log);
  assert.equal(logDoc.date, '2026-12-16');
});

test('serializeRadarItemForCloud clamps epistemicType and suggestedRecordType to allowed rule enums', () => {
  const rad: RadarItem = {
    id: 'rad-1',
    title: 'Sinal',
    summary: 'Resumo',
    justification: 'Motivo',
    category: 'conexao',
    priority: 'alta',
    epistemicType: 'opiniao' as unknown as RadarItem['epistemicType'],
    status: 'pendente',
    origin: 'local',
    sourceRecordIds: [],
    areaIds: [],
    projectId: null,
    suggestedRecordType: 'entrada' as unknown as RadarItem['suggestedRecordType'],
    convertedRecordId: null,
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  };
  const { docData } = serializeRadarItemForCloud('uid-1', rad);
  assert.equal(docData.epistemicType, 'hipotese');
  assert.equal(docData.suggestedRecordType, 'nota');
});



