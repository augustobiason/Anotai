import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVersionRestore,
  computeEpistemicBreakdown,
  computeHabitStats,
  computeModerateAlerts,
  computeObjectiveProgress,
  computeProjectMilestoneProgress,
  computeProjectTaskProgress,
  getNextPendingProjectTask,
  createVersionSnapshot,
  deriveTitleFromCapture,
  escapeCsvCell,
  exportRecordsToCsv,
  exportRecordsToMarkdown,
  extractFirstSafeUrl,
  extractTagSuggestions,
  extractUrlHostname,
  filterRecords,
  formatTaskPeriodBadge,
  isSafeUrl,
  isTaskActiveOnDate,
  isTaskRecordType,
  matchAutoRules,
  migrateLegacyOpportunityRecord,
  migrateLegacyOpportunityRecords,
  normalizeRecordType,
  partitionRoutineItems,
  validateAreaInput,
  validateCaptureInput,
  validateHabitInput,
  validateMilestoneInput,
  validateObjectiveInput,
} from './domain';
import {
  buildConflictLineDiff,
  buildMergedRecord,
  detectRecordConflicts,
} from './conflicts';
import {
  formatDateTime,
  formatShortDate,
  formatTodayLong,
  shiftYmd,
} from './format';
import type {
  AlertPreferences,
  AutoRule,
  Habit,
  HabitLog,
  KnowledgeRecord,
  Objective,
  Project,
  ProjectMilestone,
} from '../types/anotai';

const sampleRules: AutoRule[] = [
  {
    id: 'r1',
    name: 'Política Avaré',
    keywords: ['avaré', 'câmara', 'vereador', 'plano diretor'],
    enabled: true,
    suggestAreaId: 'area-jornalismo',
    suggestProjectId: 'proj-politica-avare',
    suggestFrontName: 'Observatório municipal',
    suggestRecordType: 'referencia',
    suggestEpistemicType: 'fato',
    suggestTags: ['Avaré', 'Legislação'],
    createdAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'r2',
    name: 'Regra desativada',
    keywords: ['avaré'],
    enabled: false,
    suggestAreaId: 'area-pessoal',
    suggestProjectId: null,
    suggestFrontName: null,
    suggestRecordType: null,
    suggestEpistemicType: null,
    suggestTags: [],
    createdAt: '2026-12-01T10:00:00.000Z',
  },
];

const baseRecord: KnowledgeRecord = {
  id: 'rec-1',
  recordType: 'referencia',
  title: 'Revisão do Plano Diretor de Avaré',
  content: 'Audiência pública realizada na Câmara Municipal.',
  areaIds: ['area-jornalismo'],
  projectId: 'proj-politica-avare',
  frontName: 'Observatório municipal',
  status: 'ativo',
  epistemicType: 'fato',
  privacyLevel: 'pessoal',
  tags: [{ label: 'Urbanismo', dimension: 'assunto' }],
  sourceUrl: 'https://camaraavare.sp.gov.br/diario',
  sourceLabel: 'Diário Oficial',
  attachments: [],
  linkedRecordIds: [],
  isFlexible: true,
  scheduledDate: null,
  version: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  archivedAt: null,
};

test('isSafeUrl allows http/https and empty, blocks javascript/data schemes', () => {
  assert.equal(isSafeUrl(''), true);
  assert.equal(isSafeUrl('https://exemplo.com.br/materia'), true);
  assert.equal(isSafeUrl('http://localhost:3000'), true);
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<h1>x</h1>'), false);
  assert.equal(isSafeUrl('nao-e-url'), false);
});

test('matchAutoRules performs accent-insensitive matching and ignores disabled rules', () => {
  const res = matchAutoRules(
    'Projeto na Camara de Avare sobre o Plano Diretor',
    sampleRules
  );
  assert.equal(res.length, 1);
  assert.equal(res[0].ruleId, 'r1');
  assert.equal(res[0].matchedKeywords.length, 3);
  assert.equal(res[0].projectId, 'proj-politica-avare');
});

test('validateCaptureInput rejects empty submissions and invalid URLs', () => {
  const empty = validateCaptureInput({ title: '  ', content: '', sourceUrl: '' });
  assert.equal(empty.valid, false);
  assert.ok(empty.errors.title);

  const badUrl = validateCaptureInput({
    title: 'Nota',
    content: '',
    sourceUrl: 'javascript:void(0)',
  });
  assert.equal(badUrl.valid, false);
  assert.ok(badUrl.errors.sourceUrl);

  const ok = validateCaptureInput({
    title: '',
    content: 'Ideia de coluna sobre drenagem urbana',
    sourceUrl: '',
  });
  assert.equal(ok.valid, true);
});

test('deriveTitleFromCapture extracts clean headline from content or URL hostname', () => {
  assert.equal(
    deriveTitleFromCapture('', 'Primeira linha da pauta\nSegunda linha', ''),
    'Primeira linha da pauta'
  );
  assert.equal(
    deriveTitleFromCapture('', '', 'https://www.camaraavare.sp.gov.br/noticias'),
    'Link salvo — camaraavare.sp.gov.br'
  );
});

test('validateAreaInput enforces non-empty area names', () => {
  assert.equal(validateAreaInput('').valid, false);
  assert.equal(validateAreaInput('A').valid, false);
  assert.equal(validateAreaInput('Cultura').valid, true);
});

test('filterRecords filters by accent-insensitive query, epistemic type, archive flag, and inbox exclusion', () => {
  const inboxItem: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-2',
    recordType: 'entrada',
    title: 'Lembrar de ligar para fonte',
    content: 'Verificar horário da sessão',
    epistemicType: 'nao_definido',
  };
  const archivedItem: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-3',
    title: 'Rascunho antigo do Plano Diretor',
    status: 'arquivado',
    archivedAt: '2026-12-03T10:00:00.000Z',
  };

  const found = filterRecords([baseRecord, inboxItem, archivedItem], {
    query: 'revisao avare',
    areaId: 'todas',
    projectId: 'todos',
    frontName: 'todas',
    recordType: 'todos',
    epistemicType: 'fato',
    privacyLevel: 'todos',
    tag: 'todas',
    includeArchived: false,
    excludeInbox: true,
  });

  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'rec-1');

  const withArchived = filterRecords([baseRecord, archivedItem], {
    query: 'plano diretor',
    areaId: 'todas',
    projectId: 'todos',
    frontName: 'todas',
    recordType: 'todos',
    epistemicType: 'todos',
    privacyLevel: 'todos',
    tag: 'todas',
    includeArchived: true,
  });
  assert.equal(withArchived.length, 2);
});

test('version snapshot creation and restore preserve history and increment version', () => {
  const v1 = createVersionSnapshot(
    baseRecord,
    'Versão inicial',
    'ver-1',
    '2026-12-02T10:00:00.000Z'
  );
  const edited: KnowledgeRecord = {
    ...baseRecord,
    title: 'Título alterado por engano',
    content: 'Conteúdo sobrescrito',
    version: 2,
    updatedAt: '2026-12-04T10:00:00.000Z',
  };
  const restored = applyVersionRestore(edited, v1, '2026-12-05T10:00:00.000Z');
  assert.equal(restored.title, baseRecord.title);
  assert.equal(restored.content, baseRecord.content);
  assert.equal(restored.version, 3);
});

test('computeEpistemicBreakdown counts active records accurately', () => {
  const list: KnowledgeRecord[] = [
    baseRecord,
    { ...baseRecord, id: 'r2', epistemicType: 'proposta' },
    { ...baseRecord, id: 'r3', epistemicType: 'proposta' },
    {
      ...baseRecord,
      id: 'r4',
      epistemicType: 'fato',
      status: 'arquivado',
      archivedAt: '2026-12-04T00:00:00.000Z',
    },
  ];
  const counts = computeEpistemicBreakdown(list);
  assert.equal(counts.find((c) => c.type === 'fato')?.count, 1);
  assert.equal(counts.find((c) => c.type === 'proposta')?.count, 2);
  assert.equal(counts.find((c) => c.type === 'hipotese')?.count, 0);
});

test('exportRecordsToMarkdown includes title, metadata, and source link', () => {
  const md = exportRecordsToMarkdown(
    [baseRecord],
    [
      {
        id: 'area-jornalismo',
        name: 'Jornalismo e Política Avaré',
        description: '',
        icon: 'newspaper',
        order: 3,
        archived: false,
        createdAt: '',
        updatedAt: '',
      },
    ],
    [],
    '2026-12-07'
  );
  assert.ok(md.includes('## Revisão do Plano Diretor de Avaré'));
  assert.ok(md.includes('Natureza: Fato comprovado'));
  assert.ok(md.includes('https://camaraavare.sp.gov.br/diario'));
});

test('formatShortDate uses dd/mmm within 3 calendar months and dd/mm/aa beyond 3 months', () => {
  const refNow = new Date(2026, 11, 7, 12, 0, 0); // 07/dez/2026

  assert.equal(formatShortDate('2026-12-07', refNow), '07/dez');
  assert.equal(formatShortDate('2026-11-26', refNow), '26/nov');
  // Exact 3-month past boundary: still dd/mmm
  assert.equal(formatShortDate('2026-09-07', refNow), '07/set');
  // 1 day beyond 3 calendar months ago: switches to dd/mm/aa
  assert.equal(formatShortDate('2026-09-06', refNow), '06/09/26');
  assert.equal(formatShortDate('2026-06-18', refNow), '18/06/26');
  assert.equal(formatShortDate('2025-12-07', refNow), '07/12/25');
  // Future dates: within 3 months -> dd/mmm; beyond -> dd/mm/aa
  assert.equal(formatShortDate('2027-01-15', refNow), '15/jan');
  assert.equal(formatShortDate('2027-03-07', refNow), '07/mar');
  assert.equal(formatShortDate('2027-03-08', refNow), '08/03/27');
  assert.equal(formatShortDate('2027-06-30', refNow), '30/06/27');
  // Invalid values
  assert.equal(formatShortDate('', refNow), '—');
  assert.equal(formatShortDate('2026-02-31', refNow), '—');
});

test('formatDateTime follows dd/mmm & dd/mm/aa rules and formatTodayLong uses full date', () => {
  const refNow = new Date(2026, 11, 7, 15, 30, 0);
  const recentLocal = new Date(2026, 11, 5, 9, 45, 0).toISOString();
  const oldLocal = new Date(2026, 6, 14, 8, 5, 0).toISOString();

  assert.equal(formatDateTime(recentLocal, refNow), '05/dez · 09:45');
  assert.equal(formatDateTime(oldLocal, refNow), '14/07/26 · 08:05');
  assert.equal(formatTodayLong(refNow), 'Segunda-feira, 7 de dezembro de 2026');
  assert.equal(
    validateCaptureInput({ title: '', content: '', sourceUrl: '', attachmentCount: 1 }).valid,
    true
  );
});

test('Stage 2 validators reject empty or too-short titles and names', () => {
  assert.equal(validateObjectiveInput('').valid, false);
  assert.equal(validateObjectiveInput('AB').valid, false);
  assert.equal(validateObjectiveInput('Ler 12 livros').valid, true);

  assert.equal(validateMilestoneInput(' ').valid, false);
  assert.equal(validateMilestoneInput('X').valid, false);
  assert.equal(validateMilestoneInput('Etapa 1').valid, true);

  assert.equal(validateHabitInput('').valid, false);
  assert.equal(validateHabitInput('A').valid, false);
  assert.equal(validateHabitInput('Caminhada').valid, true);
});

test('computeProjectMilestoneProgress and computeObjectiveProgress calculate auto and manual progress', () => {
  const proj: Project = {
    id: 'p-1',
    name: 'Anotaí',
    purpose: 'Sistema pessoal',
    areaIds: ['area-projetos'],
    objectiveId: 'obj-1',
    mode: 'complexo',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: [],
    isFeatured: true,
    requiresEpistemicTag: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
  const milestones: ProjectMilestone[] = [
    {
      id: 'm1',
      projectId: 'p-1',
      title: 'Marco 1',
      description: '',
      frontName: null,
      targetDate: '2026-12-10',
      completed: true,
      completedAt: '2026-12-05T10:00:00.000Z',
      order: 1,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'm2',
      projectId: 'p-1',
      title: 'Marco 2',
      description: '',
      frontName: null,
      targetDate: '2026-12-20',
      completed: false,
      completedAt: null,
      order: 2,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'm3',
      projectId: 'p-1',
      title: 'Marco 3',
      description: '',
      frontName: null,
      targetDate: '2027-01-10',
      completed: true,
      completedAt: '2026-12-06T10:00:00.000Z',
      order: 3,
      createdAt: '',
      updatedAt: '',
    },
  ];

  const projProg = computeProjectMilestoneProgress('p-1', milestones);
  assert.deepEqual(projProg, { completed: 2, total: 3, percent: 67 });
  assert.deepEqual(computeProjectMilestoneProgress('p-empty', milestones), {
    completed: 0,
    total: 0,
    percent: 0,
  });

  const objAuto: Objective = {
    id: 'obj-1',
    title: 'Consolidar Anotaí',
    purpose: '',
    areaIds: ['area-projetos'],
    horizon: 'medio',
    status: 'em_desenvolvimento',
    targetDate: null,
    progressMode: 'auto',
    manualProgress: 20,
    indicatorLabel: '',
    createdAt: '',
    updatedAt: '',
  };
  const autoRes = computeObjectiveProgress(objAuto, [proj], milestones);
  assert.equal(autoRes.source, 'auto');
  assert.equal(autoRes.percent, 67);
  assert.equal(autoRes.completedMilestones, 2);
  assert.equal(autoRes.totalMilestones, 3);

  const manualFallback = computeObjectiveProgress(
    { ...objAuto, manualProgress: 135 },
    [proj],
    []
  );
  assert.equal(manualFallback.source, 'manual');
  assert.equal(manualFallback.percent, 100);

  // Unified task-based calculation with direct objective tasks + linked project tasks
  const proj2: Project = {
    ...proj,
    id: 'p-2',
    objectiveId: 'obj-1',
  };
  const unifiedRecords: KnowledgeRecord[] = [
    {
      ...baseRecord,
      id: 'pt-1',
      recordType: 'tarefa',
      projectId: 'p-1',
      status: 'concluido',
    },
    {
      ...baseRecord,
      id: 'pt-2',
      recordType: 'tarefa',
      projectId: 'p-1',
      status: 'ativo',
    },
    {
      ...baseRecord,
      id: 'ot-1',
      recordType: 'tarefa',
      projectId: null,
      objectiveId: 'obj-1',
      status: 'concluido',
    },
  ];
  assert.deepEqual(computeProjectTaskProgress('p-1', unifiedRecords), {
    completed: 1,
    total: 2,
    percent: 50,
  });
  const unifiedObjProg = computeObjectiveProgress(objAuto, [proj, proj2], unifiedRecords);
  assert.equal(unifiedObjProg.source, 'auto');
  assert.equal(unifiedObjProg.percent, 75);
  assert.equal(unifiedObjProg.completedTasks, 2);
  assert.equal(unifiedObjProg.totalTasks, 3);
});

test('partitionRoutineItems sorts fixed commitments by time and moves prior-day flexible items to carryoverFlexible calmly', () => {
  const today = '2026-12-07';
  const items: KnowledgeRecord[] = [
    {
      ...baseRecord,
      id: 'fix-late',
      recordType: 'compromisso',
      isFlexible: false,
      scheduledDate: today,
      scheduledTime: '16:00',
    },
    {
      ...baseRecord,
      id: 'fix-early',
      recordType: 'compromisso',
      isFlexible: false,
      scheduledDate: today,
      scheduledTime: '09:30',
    },
    {
      ...baseRecord,
      id: 'flex-today',
      recordType: 'acao',
      isFlexible: true,
      scheduledDate: today,
    },
    {
      ...baseRecord,
      id: 'flex-prev',
      recordType: 'acao',
      isFlexible: true,
      scheduledDate: '2026-12-05',
    },
    {
      ...baseRecord,
      id: 'upcoming-1',
      recordType: 'acao',
      isFlexible: true,
      scheduledDate: '2026-12-10',
    },
    {
      ...baseRecord,
      id: 'unsched-1',
      recordType: 'acao',
      isFlexible: true,
      scheduledDate: null,
    },
    {
      ...baseRecord,
      id: 'done-today',
      recordType: 'acao',
      status: 'concluido',
      scheduledDate: today,
    },
  ];

  const part = partitionRoutineItems(items, today);
  assert.deepEqual(
    part.fixedToday.map((r) => r.id),
    ['fix-early', 'fix-late']
  );
  assert.deepEqual(
    part.flexibleToday.map((r) => r.id),
    ['flex-today']
  );
  assert.deepEqual(
    part.carryoverFlexible.map((r) => r.id),
    ['flex-prev']
  );
  assert.deepEqual(
    part.upcoming.map((r) => r.id),
    ['upcoming-1']
  );
  assert.deepEqual(
    part.unscheduledFlexible.map((r) => r.id),
    ['unsched-1']
  );
  assert.deepEqual(
    part.completedToday.map((r) => r.id),
    ['done-today']
  );
});

test('computeHabitStats produces non-punitive 7d/30d stats for daily, weekly, and paused habits', () => {
  const today = '2026-12-07';
  const weeklyHabit: Habit = {
    id: 'h-walk',
    name: 'Caminhada',
    description: '',
    areaId: 'area-saude',
    cadence: 'semanal',
    targetPerWeek: 4,
    preferredPeriod: 'manha',
    paused: false,
    archived: false,
    createdAt: '',
    updatedAt: '',
  };
  const logs: HabitLog[] = [
    { id: '1', habitId: 'h-walk', date: today, createdAt: '' },
    { id: '2', habitId: 'h-walk', date: shiftYmd(today, -2), createdAt: '' },
    { id: '3', habitId: 'h-walk', date: shiftYmd(today, -4), createdAt: '' },
    { id: '4', habitId: 'h-walk', date: shiftYmd(today, -6), createdAt: '' },
    { id: '5', habitId: 'h-walk', date: shiftYmd(today, -15), createdAt: '' },
  ];

  const stats = computeHabitStats(weeklyHabit, logs, today);
  assert.equal(stats.doneToday, true);
  assert.equal(stats.last7Count, 4);
  assert.equal(stats.last7Target, 4);
  assert.equal(stats.last7Percent, 100);
  assert.equal(stats.last30Count, 5);
  assert.equal(stats.recentDays.length, 7);
  assert.equal(stats.toneLabel, 'Ritmo consistente nesta semana');

  const pausedStats = computeHabitStats({ ...weeklyHabit, paused: true }, [], today);
  assert.equal(pausedStats.doneToday, false);
  assert.equal(pausedStats.toneLabel, 'Pausado intencionalmente');
});

test('computeModerateAlerts respects enabled flag, thresholds, dismissedIds, and maxVisible cap', () => {
  const today = '2026-12-07';
  const now = new Date(2026, 11, 7, 12, 0, 0);
  const prefs: AlertPreferences = {
    enabled: true,
    showInboxAlert: true,
    inboxThreshold: 2,
    showUpcomingAlert: true,
    upcomingDays: 3,
    showStalledAlert: true,
    stalledProjectDays: 14,
    showOpportunityAlert: true,
    opportunityReviewDays: 7,
    maxVisible: 2,
  };
  const records: KnowledgeRecord[] = [
    { ...baseRecord, id: 'in-1', recordType: 'entrada' },
    { ...baseRecord, id: 'in-2', recordType: 'entrada' },
    {
      ...baseRecord,
      id: 'com-1',
      recordType: 'compromisso',
      title: 'Sessão na Câmara',
      scheduledDate: '2026-12-08',
      scheduledTime: '18:00',
    },
    {
      ...baseRecord,
      id: 'opp-1',
      recordType: 'oportunidade',
      title: 'Bolsa de jornalismo',
      status: 'aguardando',
      updatedAt: '2026-11-20T10:00:00.000Z',
    },
  ];
  const stalledProj: Project = {
    id: 'p-old',
    name: 'Projeto Parado',
    purpose: '',
    areaIds: [],
    mode: 'simples',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: [],
    isFeatured: false,
    requiresEpistemicTag: false,
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-10T10:00:00.000Z',
  };

  const disabled = computeModerateAlerts({
    prefs: { ...prefs, enabled: false },
    records,
    projects: [stalledProj],
    milestones: [],
    todayYmd: today,
    dismissedIds: [],
    now,
  });
  assert.equal(disabled.length, 0);

  const capped = computeModerateAlerts({
    prefs,
    records,
    projects: [stalledProj],
    milestones: [],
    todayYmd: today,
    dismissedIds: [],
    now,
  });
  assert.equal(capped.length, 2);
  assert.equal(capped[0].kind, 'inbox');
  assert.equal(capped[1].kind, 'upcoming');

  const afterDismiss = computeModerateAlerts({
    prefs: { ...prefs, maxVisible: 4 },
    records,
    projects: [stalledProj],
    milestones: [],
    todayYmd: today,
    dismissedIds: ['alert-inbox-over'],
    now,
  });
  assert.equal(afterDismiss.some((a) => a.kind === 'inbox'), false);
  assert.equal(afterDismiss.some((a) => a.kind === 'stalled'), true);
});

test('detectRecordConflicts separates new, unchanged, and divergent records without silent overwrite', () => {
  const unchanged: KnowledgeRecord = { ...baseRecord };
  const modified: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-div',
    title: 'Versão editada no computador',
    content: 'Linha 1\nLinha local',
    version: 3,
    tags: [{ label: 'Local', dimension: 'assunto' }],
  };
  const incomingModified: KnowledgeRecord = {
    ...modified,
    title: 'Versão editada no iPhone',
    content: 'Linha 1\nLinha iPhone',
    version: 2,
    tags: [{ label: 'iPhone', dimension: 'origem' }],
  };
  const brandNew: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-new-ios',
    title: 'Pauta capturada no iPhone',
  };

  const report = detectRecordConflicts(
    [unchanged, modified],
    [unchanged, incomingModified, brandNew],
    'iPhone pessoal',
    '2026-12-07T18:00:00.000Z'
  );

  assert.equal(report.unchangedCount, 1);
  assert.deepEqual(
    report.toAdd.map((r) => r.id),
    ['rec-new-ios']
  );
  assert.equal(report.conflicts.length, 1);
  const conf = report.conflicts[0];
  assert.equal(conf.recordId, 'rec-div');
  assert.ok(conf.changedFields.includes('title'));
  assert.ok(conf.changedFields.includes('content'));
  assert.ok(conf.changedFields.includes('tags'));

  const diff = buildConflictLineDiff(modified.content, incomingModified.content);
  assert.equal(diff[0].kind, 'same');
  assert.ok(diff.some((d) => d.kind === 'local' && d.text === 'Linha local'));
  assert.ok(diff.some((d) => d.kind === 'incoming' && d.text === 'Linha iPhone'));

  // Local choice preserves incoming copy as immutable conflict snapshot
  const keepLocal = buildMergedRecord(modified, conf, 'local', undefined, '2026-12-07T18:05:00.000Z');
  assert.equal(keepLocal.resolvedRecord.version, 4);
  assert.equal(keepLocal.resolvedRecord.title, modified.title);
  assert.equal(keepLocal.historySnapshots.length, 1);
  assert.equal(keepLocal.historySnapshots[0].isConflictSnapshot, true);
  assert.equal(keepLocal.historySnapshots[0].snapshot.title, incomingModified.title);

  // Remote choice preserves local copy
  const keepRemote = buildMergedRecord(modified, conf, 'remoto', undefined, '2026-12-07T18:05:00.000Z');
  assert.equal(keepRemote.resolvedRecord.version, 4);
  assert.equal(keepRemote.resolvedRecord.title, incomingModified.title);
  assert.equal(keepRemote.historySnapshots[0].snapshot.title, modified.title);

  // Manual merge preserves BOTH snapshots and combines tags
  const merged = buildMergedRecord(
    modified,
    conf,
    'mesclado',
    {
      title: 'Título combinado',
      content: 'Linha 1\nLinha local\nLinha iPhone',
      metadataFrom: 'local',
      combineTags: true,
    },
    '2026-12-07T18:05:00.000Z'
  );
  assert.equal(merged.resolvedRecord.version, 4);
  assert.equal(merged.resolvedRecord.title, 'Título combinado');
  assert.equal(merged.resolvedRecord.tags.length, 2);
  assert.equal(merged.historySnapshots.length, 2);
  assert.ok(merged.historySnapshots.every((s) => s.isConflictSnapshot));
  assert.equal(merged.resolvedConflict.status, 'resolvido');
  assert.equal(merged.resolvedConflict.resolution, 'mesclado');
});

test('filterRecords and exportRecordsToMarkdown never leak locked encrypted record content', () => {
  const lockedRec: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-locked',
    privacyLevel: 'sensivel',
    isEncrypted: true,
    isLocked: true,
    title: 'Registro protegido no cofre',
    content: 'segredo-nao-pode-ser-encontrado',
    tags: [{ label: 'CofreTag', dimension: 'assunto' }],
  };

  const searchSecret = filterRecords([lockedRec], {
    query: 'segredo',
    areaId: 'todas',
    projectId: 'todos',
    frontName: 'todas',
    recordType: 'todos',
    epistemicType: 'todos',
    privacyLevel: 'todos',
    tag: 'todas',
    includeArchived: false,
  });
  assert.equal(searchSecret.length, 0);

  const md = exportRecordsToMarkdown([lockedRec], [], [], '07/dez');
  assert.equal(md.includes('segredo-nao-pode-ser-encontrado'), false);
  assert.ok(md.includes('AES-256-GCM'));
});

test('escapeCsvCell and exportRecordsToCsv neutralize formulas, include BOM, redact locked items, and format dd/mmm dates', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(escapeCsvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(escapeCsvCell('-1+1'), "'-1+1");
  assert.equal(escapeCsvCell('@IMPORT'), "'@IMPORT");
  assert.equal(escapeCsvCell('Texto, com "aspas"'), '"Texto, com ""aspas"""');

  const refNow = new Date(2026, 11, 7, 12, 0, 0);
  const formulaRec: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-csv-1',
    title: '=HYPERLINK("http://evil")',
    content: 'Conteúdo normal, com vírgula',
    updatedAt: '2026-12-02T12:00:00.000Z',
  };
  const lockedRec: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-csv-2',
    privacyLevel: 'sensivel',
    isEncrypted: true,
    isLocked: true,
    title: 'SEGREDO',
    content: 'TEXTO_SECRETO',
    sourceUrl: 'https://privado.exemplo.com',
  };

  const csv = exportRecordsToCsv([formulaRec, lockedRec], [], [], refNow);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")"'));
  assert.ok(csv.includes('02/dez'));
  assert.ok(csv.includes('[Protegido no cofre]'));
  assert.equal(csv.includes('TEXTO_SECRETO'), false);
  assert.equal(csv.includes('https://privado.exemplo.com'), false);
});

test('extractFirstSafeUrl detects valid http/https links cleanly and trims trailing punctuation', () => {
  assert.equal(
    extractFirstSafeUrl('Ler pauta em https://camaraavare.sp.gov.br/pauta. Depois revisar.'),
    'https://camaraavare.sp.gov.br/pauta'
  );
  assert.equal(
    extractFirstSafeUrl('Veja (https://exemplo.com.br/relatorio?id=42), urgente!'),
    'https://exemplo.com.br/relatorio?id=42'
  );
  assert.equal(
    extractFirstSafeUrl('Wiki https://pt.wikipedia.org/wiki/Avaré_(São_Paulo).'),
    'https://pt.wikipedia.org/wiki/Avar%C3%A9_(S%C3%A3o_Paulo)'
  );
  assert.equal(extractFirstSafeUrl('Ignorar javascript:alert(1) e texto comum'), '');
  assert.equal(extractFirstSafeUrl('Sem ponto https://localhost/teste'), '');
  assert.equal(extractUrlHostname('https://www.camaraavare.sp.gov.br/pauta'), 'camaraavare.sp.gov.br');
});

test('normalizeRecordType maps legacy types to 4 canonical types and preserves task checks', () => {
  assert.equal(normalizeRecordType('entrada'), 'entrada');
  assert.equal(normalizeRecordType('tarefa'), 'tarefa');
  assert.equal(normalizeRecordType('acao'), 'tarefa');
  assert.equal(normalizeRecordType('compromisso'), 'tarefa');
  assert.equal(normalizeRecordType('nota'), 'nota');
  assert.equal(normalizeRecordType('ideia'), 'nota');
  assert.equal(normalizeRecordType('decisao'), 'nota');
  assert.equal(normalizeRecordType('oportunidade'), 'nota');
  assert.equal(normalizeRecordType('referencia'), 'referencia');

  assert.equal(isTaskRecordType('tarefa'), true);
  assert.equal(isTaskRecordType('acao'), true);
  assert.equal(isTaskRecordType('compromisso'), true);
  assert.equal(isTaskRecordType('nota'), false);
  assert.equal(isTaskRecordType('referencia'), false);
});

test('isTaskActiveOnDate and formatTaskPeriodBadge support continuous multi-day periods', () => {
  const multiDay: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-multiday',
    recordType: 'tarefa',
    scheduledDate: '2026-12-10',
    startDate: '2026-12-10',
    endDate: '2026-12-14',
    isFlexible: true,
  };
  assert.equal(isTaskActiveOnDate(multiDay, '2026-12-09'), false);
  assert.equal(isTaskActiveOnDate(multiDay, '2026-12-10'), true);
  assert.equal(isTaskActiveOnDate(multiDay, '2026-12-12'), true);
  assert.equal(isTaskActiveOnDate(multiDay, '2026-12-14'), true);
  assert.equal(isTaskActiveOnDate(multiDay, '2026-12-15'), false);

  const badge = formatTaskPeriodBadge(multiDay, '2026-12-12', new Date(2026, 11, 12, 12));
  assert.equal(badge, 'Dia 3/5 · Até 14/dez');

  const singleDay: KnowledgeRecord = {
    ...baseRecord,
    recordType: 'tarefa',
    scheduledDate: '2026-12-12',
    startDate: null,
    endDate: null,
  };
  assert.equal(formatTaskPeriodBadge(singleDay, '2026-12-12'), null);
});

test('extractTagSuggestions ranks by frequency, ignores accents, and excludes already-selected tags', () => {
  const recs: KnowledgeRecord[] = [
    { ...baseRecord, id: 'r1', tags: [{ label: 'São Paulo', dimension: 'situacao' }, { label: 'saude', dimension: 'assunto' }] },
    { ...baseRecord, id: 'r2', tags: [{ label: 'sao paulo', dimension: 'situacao' }, { label: 'Trabalho', dimension: 'assunto' }] },
    { ...baseRecord, id: 'r3', tags: [{ label: 'Trabalho', dimension: 'assunto' }, { label: 'sao paulo', dimension: 'situacao' }] },
    { ...baseRecord, id: 'r4', status: 'arquivado', archivedAt: '2026-12-08T10:00:00.000Z', tags: [{ label: 'Arquivada', dimension: 'assunto' }] },
  ];

  const all = extractTagSuggestions(recs);
  assert.equal(all[0].label, 'São Paulo');
  assert.equal(all[0].count, 3);
  assert.equal(all[1].label, 'Trabalho');
  assert.equal(all[1].count, 2);
  assert.ok(!all.some((t) => t.label === 'Arquivada'));

  const filtered = extractTagSuggestions(recs, '#sao', ['São Paulo']);
  assert.equal(filtered.length, 0);

  const searchSaude = extractTagSuggestions(recs, 'saud');
  assert.deepEqual(searchSaude.map((s) => s.label), ['saude']);
});

test('getNextPendingProjectTask returns the first non-completed project task sorted by order, date, and createdAt', () => {
  const recs: KnowledgeRecord[] = [
    {
      ...baseRecord,
      id: 't-done',
      recordType: 'tarefa',
      projectId: 'p1',
      status: 'concluido',
      order: 1,
      title: 'Concluída',
    },
    {
      ...baseRecord,
      id: 't-late',
      recordType: 'tarefa',
      projectId: 'p1',
      status: 'ativo',
      order: 3,
      scheduledDate: '2026-12-10',
      title: 'Terceira',
    },
    {
      ...baseRecord,
      id: 't-first',
      recordType: 'tarefa',
      projectId: 'p1',
      status: 'ativo',
      order: 2,
      scheduledDate: '2026-12-15',
      title: 'Segunda na ordem, primeira pendente',
    },
    {
      ...baseRecord,
      id: 'n-1',
      recordType: 'nota',
      projectId: 'p1',
      status: 'ativo',
      order: 0,
      title: 'Nota não é tarefa',
    },
  ];

  assert.equal(getNextPendingProjectTask('p1', recs)?.id, 't-first');
  assert.equal(getNextPendingProjectTask('p-none', recs), null);
});

test('migrateLegacyOpportunityRecord converts legacy opportunity to nota with #oportunidade tag and preserves metadata idempotently', () => {
  const legacy: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-opp-legacy',
    recordType: 'oportunidade',
    title: 'Convite editorial',
    content: 'Participar da edição especial.',
    tags: [{ label: 'Editorial', dimension: 'assunto' }],
    dueDate: null,
    opportunityMeta: {
      benefits: 'Alcance regional',
      conditions: 'Entrega até sexta',
      risks: 'Pouco tempo de revisão',
      decision: 'Aceitar se houver pauta livre',
      nextStep: 'Confirmar por e-mail',
      deadline: '2027-02-10',
    },
  };

  const first = migrateLegacyOpportunityRecord(legacy);
  assert.equal(first.changed, true);
  assert.equal(first.record.recordType, 'nota');
  assert.equal(first.record.opportunityMeta, undefined);
  assert.equal(first.record.dueDate, '2027-02-10');
  assert.ok(first.record.tags.some((t) => t.label === 'oportunidade'));
  assert.ok(first.record.content.includes('Participar da edição especial.'));
  assert.ok(first.record.content.includes('Benefícios: Alcance regional'));
  assert.ok(first.record.content.includes('Condições: Entrega até sexta'));
  assert.ok(first.record.content.includes('Riscos: Pouco tempo de revisão'));
  assert.ok(first.record.content.includes('Decisão: Aceitar se houver pauta livre'));
  assert.ok(first.record.content.includes('Próximo passo: Confirmar por e-mail'));
  assert.ok(first.record.content.includes('Prazo: 2027-02-10'));

  const second = migrateLegacyOpportunityRecord(first.record);
  assert.equal(second.changed, false);
  assert.equal(second.record.tags.filter((t) => t.label === 'oportunidade').length, 1);

  const lockedEncrypted: KnowledgeRecord = {
    ...baseRecord,
    id: 'rec-opp-locked',
    recordType: 'oportunidade',
    isLocked: true,
    isEncrypted: true,
    content: '',
  };
  const batch = migrateLegacyOpportunityRecords([legacy, lockedEncrypted]);
  assert.equal(batch.changed, true);
  assert.equal(batch.updatedRecords.length, 2);
  assert.equal(batch.records[1].recordType, 'nota');
  assert.ok(batch.records[1].tags.some((t) => t.label === 'oportunidade'));
  assert.equal(batch.records[1].content, '');
});
