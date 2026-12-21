import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultReviewChecklist,
  computeAreaActivityBreakdown,
  computeReviewMetrics,
  exportReviewToMarkdown,
  formatDeltaLabel,
  getIsoWeekWindow,
  getMonthWindow,
  parseFinanceSummaryImport,
  shiftMonthKey,
  shiftWeekReference,
} from './reviews';
import type {
  Habit,
  HabitLog,
  KnowledgeRecord,
  LifeArea,
  MonthlyFinanceSnapshot,
  PeriodicReview,
  Project,
  ProjectMilestone,
  RadarItem,
} from '../types/anotai';

test('getIsoWeekWindow computes Monday..Sunday and ISO week key accurately', () => {
  // 2026-12-08 is a Tuesday in ISO week 50 of 2026
  const win = getIsoWeekWindow('2026-12-08');
  assert.equal(win.periodKey, '2026-W50');
  assert.equal(win.startDate, '2026-12-07');
  assert.equal(win.endDate, '2026-12-13');
  assert.equal(win.daysCount, 7);

  // Sunday stays in the same ISO week
  const sun = getIsoWeekWindow('2026-12-13');
  assert.equal(sun.periodKey, '2026-W50');
  assert.equal(sun.startDate, '2026-12-07');

  const prev = getIsoWeekWindow(shiftWeekReference('2026-12-08', -1));
  assert.equal(prev.periodKey, '2026-W49');
  assert.equal(prev.startDate, '2026-11-30');
  assert.equal(prev.endDate, '2026-12-06');
});

test('getMonthWindow and shiftMonthKey handle year rollovers and leap/short months', () => {
  const dec = getMonthWindow('2026-12');
  assert.equal(dec.startDate, '2026-12-01');
  assert.equal(dec.endDate, '2026-12-31');
  assert.equal(dec.daysCount, 31);
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01');
  assert.equal(shiftMonthKey('2026-01', -1), '2025-12');

  const feb = getMonthWindow('2026-02');
  assert.equal(feb.endDate, '2026-02-28');
});

test('computeReviewMetrics consolidates period records, milestones, habits, and radar', () => {
  const win = getIsoWeekWindow('2026-12-08');
  const projects: Project[] = [
    {
      id: 'p1',
      name: 'Organização da casa',
      purpose: '',
      areaIds: ['a1'],
      mode: 'continuo',
      status: 'em_desenvolvimento',
      nextAction: 'Revisar orçamento',
      fronts: [],
      isFeatured: true,
      requiresEpistemicTag: true,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-12-08T00:00:00Z',
    },
    {
      id: 'p2',
      name: 'Outro projeto',
      purpose: '',
      areaIds: ['a2'],
      mode: 'simples',
      status: 'em_desenvolvimento',
      nextAction: '',
      fronts: [],
      isFeatured: false,
      requiresEpistemicTag: false,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
    },
  ];
  const records: KnowledgeRecord[] = [
    {
      id: 'r1',
      recordType: 'acao',
      title: 'Organizar documentos',
      content: 'Feito',
      areaIds: ['a1'],
      projectId: 'p1',
      frontName: null,
      status: 'concluido',
      epistemicType: 'fato',
      privacyLevel: 'pessoal',
      tags: [],
      sourceUrl: '',
      sourceLabel: '',
      attachments: [],
      linkedRecordIds: [],
      isFlexible: true,
      scheduledDate: '2026-12-08',
      version: 1,
      createdAt: '2026-12-07T10:00:00Z',
      updatedAt: '2026-12-08T12:00:00Z',
      archivedAt: null,
    },
    {
      id: 'r2',
      recordType: 'entrada',
      title: 'Nova captura',
      content: 'Link solto',
      areaIds: [],
      projectId: null,
      frontName: null,
      status: 'ativo',
      epistemicType: 'hipotese',
      privacyLevel: 'pessoal',
      tags: [],
      sourceUrl: '',
      sourceLabel: '',
      attachments: [],
      linkedRecordIds: [],
      isFlexible: true,
      scheduledDate: null,
      version: 1,
      createdAt: '2026-12-08T15:00:00Z',
      updatedAt: '2026-12-08T15:00:00Z',
      archivedAt: null,
    },
    {
      id: 'r3',
      recordType: 'decisao',
      title: 'Decisão antiga fora da semana',
      content: '',
      areaIds: ['a1'],
      projectId: 'p1',
      frontName: null,
      status: 'ativo',
      epistemicType: 'proposta',
      privacyLevel: 'pessoal',
      tags: [],
      sourceUrl: '',
      sourceLabel: '',
      attachments: [],
      linkedRecordIds: [],
      isFlexible: true,
      scheduledDate: null,
      version: 1,
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-02T10:00:00Z',
      archivedAt: null,
    },
  ];
  const milestones: ProjectMilestone[] = [
    {
      id: 'm1',
      projectId: 'p1',
      title: 'Marco 1',
      description: '',
      frontName: null,
      targetDate: '2026-12-10',
      completed: true,
      completedAt: '2026-12-08T18:00:00Z',
      order: 1,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-12-08T18:00:00Z',
    },
  ];
  const habits: Habit[] = [
    {
      id: 'h1',
      name: 'Leitura',
      description: '',
      areaId: 'a1',
      cadence: 'diario',
      targetPerWeek: 5,
      preferredPeriod: 'noite',
      paused: false,
      archived: false,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
  ];
  const habitLogs: HabitLog[] = [
    { id: 'h1_2026-12-07', habitId: 'h1', date: '2026-12-07', createdAt: '2026-12-07T20:00:00Z' },
    { id: 'h1_2026-12-08', habitId: 'h1', date: '2026-12-08', createdAt: '2026-12-08T20:00:00Z' },
    { id: 'h1_2026-11-29', habitId: 'h1', date: '2026-11-29', createdAt: '2026-11-29T20:00:00Z' },
  ];
  const radarItems: RadarItem[] = [
    {
      id: 'rad1',
      title: 'Sugestão convertida',
      summary: 's',
      justification: 'j',
      category: 'conexao',
      priority: 'alta',
      epistemicType: 'proposta',
      status: 'convertida',
      origin: 'local',
      sourceRecordIds: [],
      areaIds: [],
      projectId: 'p1',
      suggestedRecordType: 'ideia',
      convertedRecordId: 'r1',
      createdAt: '2026-12-07T00:00:00Z',
      updatedAt: '2026-12-08T10:00:00Z',
    },
  ];

  const m = computeReviewMetrics({
    window: win,
    records,
    projects,
    milestones,
    habits,
    habitLogs,
    radarItems,
  });

  assert.equal(m.completedRecords, 1);
  assert.equal(m.createdRecords, 2);
  assert.equal(m.inboxCreated, 1);
  assert.equal(m.inboxPendingNow, 1);
  assert.equal(m.milestonesCompleted, 2);
  assert.equal(m.activeProjectsTouched, 1);
  assert.equal(m.activeProjectsTotal, 2);
  assert.equal(m.decisionsLogged, 0);
  assert.equal(m.habitLogsCount, 2);
  assert.equal(m.habitTargetCount, 5);
  assert.equal(m.radarResolvedCount, 1);
  assert.equal(m.epistemicFacts, 1);
  assert.equal(m.epistemicHypotheses, 1);

  assert.equal(formatDeltaLabel(5, 3), '+2 vs anterior');
  assert.equal(formatDeltaLabel(2, 4), '-2 vs anterior');
  assert.equal(formatDeltaLabel(3, 3), 'igual ao anterior');

  const areas: LifeArea[] = [
    { id: 'a1', name: 'Casa', description: '', icon: 'home', order: 0, archived: false, createdAt: '', updatedAt: '' },
    { id: 'a2', name: 'Saúde', description: '', icon: 'heart', order: 1, archived: false, createdAt: '', updatedAt: '' },
  ];
  const breakdown = computeAreaActivityBreakdown(areas, records, win);
  assert.equal(breakdown[0].areaId, 'a1');
  assert.equal(breakdown[0].periodCount, 1);
  assert.equal(breakdown[0].sharePct, 100);
});

test('parseFinanceSummaryImport parses JSON and semicolon CSV with BR decimals safely', () => {
  const csv = [
    'mes;status;taxa_poupanca;reserva_pct;receitas;despesas;origem;sintese',
    '2026-11;folga;22,5;70;8.500,00;6.587,50;Organizze;Fechamento tranquilo',
    'invalido;equilibrado;10;50;;;App;Deve ignorar',
  ].join('\n');
  const resCsv = parseFinanceSummaryImport(csv);
  assert.equal(resCsv.error, undefined);
  assert.equal(resCsv.rows.length, 1);
  assert.equal(resCsv.rows[0].monthKey, '2026-11');
  assert.equal(resCsv.rows[0].status, 'folga');
  assert.equal(resCsv.rows[0].savingsRatePct, 22.5);
  assert.equal(resCsv.rows[0].incomeTotal, 8500);
  assert.equal(resCsv.rows[0].expenseTotal, 6587.5);

  const json = JSON.stringify({
    snapshots: [{ mes: '2026-12', situacao: 'atenção', poupanca_pct: 12, observacao: 'Revisar assinaturas' }],
  });
  const resJson = parseFinanceSummaryImport(json, 'Planilha');
  assert.equal(resJson.rows.length, 1);
  assert.equal(resJson.rows[0].status, 'atencao');
  assert.equal(resJson.rows[0].sourceApp, 'Planilha');
  assert.equal(resJson.rows[0].savingsRatePct, 12);

  const bad = parseFinanceSummaryImport('coluna_errada;valor\n1;2');
  assert.ok(bad.error);
});

test('exportReviewToMarkdown masks monetary values unless explicitly enabled', () => {
  const win = getMonthWindow('2026-11');
  const review: PeriodicReview = {
    id: 'rev-1',
    periodType: 'mensal',
    periodKey: '2026-11',
    periodLabel: win.periodLabel,
    startDate: win.startDate,
    endDate: win.endDate,
    status: 'concluida',
    metrics: {
      completedRecords: 6,
      createdRecords: 12,
      inboxCreated: 5,
      inboxPendingNow: 2,
      milestonesCompleted: 2,
      activeProjectsTouched: 3,
      activeProjectsTotal: 3,
      decisionsLogged: 2,
      opportunitiesOpen: 1,
      habitLogsCount: 40,
      habitTargetCount: 56,
      radarResolvedCount: 2,
      radarPendingNow: 1,
      epistemicFacts: 3,
      epistemicHypotheses: 2,
      epistemicProposals: 1,
    },
    checklist: buildDefaultReviewChecklist('mensal'),
    highlights: 'Avanço consistente em Viagem de férias.',
    blockers: 'Falta confirmar reserva de hospedagem.',
    learnings: 'Separar fato e hipótese acelera revisão.',
    decisions: 'Manter rotina flexível sem atraso automático.',
    nextPriorities: ['Fechar lista de compras da viagem'],
    rhythmNote: 'equilibrado',
    linkedFinanceMonth: '2026-11',
    completedAt: '2026-12-01T10:00:00Z',
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  };
  const snap: MonthlyFinanceSnapshot = {
    id: 'fin-2026-11',
    monthKey: '2026-11',
    status: 'equilibrado',
    sourceApp: 'App externo',
    savingsRatePct: 20,
    reserveProgressPct: 65,
    incomeTotal: 9000,
    expenseTotal: 7200,
    linkedObjectiveId: null,
    note: 'Sem surpresas.',
    privacyLevel: 'restrito',
    importedVia: 'manual',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const mdMasked = exportReviewToMarkdown(review, snap, false);
  assert.ok(mdMasked.includes('Revisão mensal — Novembro de 2026'));
  assert.ok(mdMasked.includes('Taxa de poupança:** 20%'));
  assert.equal(mdMasked.includes('9000'), false);

  const mdWithAmounts = exportReviewToMarkdown(review, snap, true);
  assert.ok(mdWithAmounts.includes('R$ 9000.00'));
});
