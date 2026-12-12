import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cosineSimilarity,
  filterRecordsByAiScopes,
  formatAiScopeLabel,
  generateLocalRadarSignals,
  isAiBlockedRecord,
  isAiRestrictedRecord,
  partitionRecordsForAi,
  resolveAiScopeEntries,
  sanitizeRecordForAiPayload,
  scoreToMatchTier,
  toggleAiScope,
} from './aiPrivacy';
import type { KnowledgeRecord, LifeArea, Project, RadarItem } from '../types/anotai';

const baseRec: KnowledgeRecord = {
  id: 'rec-base',
  recordType: 'nota',
  title: 'Sessão ordinária da Câmara',
  content: 'Resumo da audiência sobre mobilidade urbana.',
  areaIds: ['area-jornalismo'],
  projectId: 'proj-politica-avare',
  frontName: 'Observatório municipal',
  status: 'ativo',
  epistemicType: 'fato',
  privacyLevel: 'pessoal',
  tags: [{ label: 'Avaré', dimension: 'assunto' }],
  sourceUrl: 'https://camaraavare.sp.gov.br/ata',
  sourceLabel: 'Ata oficial',
  attachments: [
    {
      id: 'att-1',
      name: 'foto.png',
      mimeType: 'image/png',
      sizeBytes: 1234,
      dataUrl: 'data:image/png;base64,AAAABBBBCCCC',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  linkedRecordIds: [],
  isFlexible: true,
  scheduledDate: null,
  version: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  archivedAt: null,
};

test('privacy classifiers strictly block Sensível and locked records, and gate Restrito', () => {
  const pessoal = baseRec;
  const restrito: KnowledgeRecord = { ...baseRec, id: 'rec-r', privacyLevel: 'restrito' };
  const sensivel: KnowledgeRecord = { ...baseRec, id: 'rec-s', privacyLevel: 'sensivel' };
  const lockedPessoal: KnowledgeRecord = { ...baseRec, id: 'rec-l', isLocked: true };

  assert.equal(isAiBlockedRecord(pessoal), false);
  assert.equal(isAiBlockedRecord(restrito), false);
  assert.equal(isAiBlockedRecord(sensivel), true);
  assert.equal(isAiBlockedRecord(lockedPessoal), true);

  assert.equal(isAiRestrictedRecord(pessoal), false);
  assert.equal(isAiRestrictedRecord(restrito), true);
  assert.equal(isAiRestrictedRecord(sensivel), false);
  assert.equal(isAiRestrictedRecord({ privacyLevel: 'restrito', isLocked: true }), false);

  const partDefault = partitionRecordsForAi([pessoal, restrito, sensivel, lockedPessoal]);
  assert.deepEqual(
    partDefault.eligible.map((r) => r.id),
    ['rec-base']
  );
  assert.equal(partDefault.blockedSensitiveCount, 2);
  assert.deepEqual(
    partDefault.pendingRestricted.map((r) => r.id),
    ['rec-r']
  );

  const partAllowed = partitionRecordsForAi(
    [pessoal, restrito, sensivel],
    new Set(['rec-r', 'rec-s'])
  );
  assert.deepEqual(
    partAllowed.eligible.map((r) => r.id),
    ['rec-base', 'rec-r']
  );
  assert.equal(partAllowed.blockedSensitiveCount, 1);
  assert.equal(partAllowed.pendingRestricted.length, 0);
});

test('sanitizeRecordForAiPayload throws on Sensível/locked and strips inline attachment dataUrl', () => {
  assert.throws(() =>
    sanitizeRecordForAiPayload({ ...baseRec, privacyLevel: 'sensivel' })
  );
  assert.throws(() =>
    sanitizeRecordForAiPayload({ ...baseRec, isLocked: true })
  );

  const clean = sanitizeRecordForAiPayload({
    ...baseRec,
    sourceUrl: 'javascript:alert(1)',
  });
  assert.equal(clean.id, 'rec-base');
  assert.equal(clean.sourceUrl, '');
  assert.equal('attachments' in clean, false);
  assert.equal('encryptedPayload' in clean, false);
  assert.equal(JSON.stringify(clean).includes('AAAABBBBCCCC'), false);
});

test('cosineSimilarity and scoreToMatchTier compute accurate normalized similarity', () => {
  assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 2], [1]), 0);
  assert.equal(scoreToMatchTier(0.8), 'Alta');
  assert.equal(scoreToMatchTier(0.6), 'Média');
  assert.equal(scoreToMatchTier(0.4), 'Relacionada');
});

test('generateLocalRadarSignals detects signals, skips Sensível records, and deduplicates existing titles', () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  const proj: Project = {
    id: 'proj-pa',
    name: 'Política Avaré',
    purpose: 'Cobertura',
    areaIds: ['area-jornalismo'],
    objectiveId: null,
    mode: 'continuo',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: ['Observatório'],
    isFeatured: true,
    requiresEpistemicTag: true,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  const unclassified: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-u1',
    projectId: 'proj-pa',
    epistemicType: 'nao_definido',
  };
  const sensitiveHyp: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-sh',
    privacyLevel: 'sensivel',
    epistemicType: 'hipotese',
    title: 'SEGREDO CONFIDENCIAL',
  };
  const staleOpp: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-opp',
    recordType: 'oportunidade',
    status: 'aguardando',
    title: 'Convite para coluna semanal',
    updatedAt: '2026-11-20T10:00:00.000Z',
  };
  const inboxItems: KnowledgeRecord[] = [1, 2, 3].map((n) => ({
    ...baseRec,
    id: `rec-in-${n}`,
    recordType: 'entrada',
    projectId: null,
    title: `Captura ${n}`,
  }));

  const firstRun = generateLocalRadarSignals({
    records: [unclassified, sensitiveHyp, staleOpp, ...inboxItems],
    projects: [proj],
    objectives: [],
    areas: [],
    existingRadarItems: [],
    now,
  });

  assert.ok(firstRun.some((s) => s.title.includes('Classificar natureza editorial')));
  assert.ok(firstRun.some((s) => s.title.includes('oportunidade aguardando')));
  assert.ok(firstRun.some((s) => s.title.includes('Definir próxima ação')));
  assert.ok(firstRun.some((s) => s.title.includes('triagem')));
  assert.equal(
    firstRun.some((s) => JSON.stringify(s).includes('SEGREDO CONFIDENCIAL')),
    false
  );

  // Deduplicates against existing non-ignored Radar items
  const secondRun = generateLocalRadarSignals({
    records: [unclassified, sensitiveHyp, staleOpp, ...inboxItems],
    projects: [proj],
    objectives: [],
    areas: [],
    existingRadarItems: firstRun as RadarItem[],
    now,
  });
  assert.equal(secondRun.length, 0);
});

test('multi-scope AI helpers toggle tokens, filter union of projects and areas, and clamp labels', () => {
  let scopes = toggleAiScope([], 'project:p1');
  scopes = toggleAiScope(scopes, 'area:a2');
  assert.deepEqual(scopes, ['project:p1', 'area:a2']);
  scopes = toggleAiScope(scopes, 'project:p1');
  assert.deepEqual(scopes, ['area:a2']);
  assert.deepEqual(toggleAiScope(scopes, 'all'), []);

  const recP1: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-p1',
    projectId: 'p1',
    areaIds: ['a1'],
  };
  const recA2: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-a2',
    projectId: null,
    areaIds: ['a2'],
  };
  const recBoth: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-both',
    projectId: 'p1',
    areaIds: ['a2'],
  };
  const recOther: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-other',
    projectId: 'p2',
    areaIds: ['a3'],
  };
  const recArchived: KnowledgeRecord = {
    ...baseRec,
    id: 'rec-arch',
    projectId: 'p1',
    areaIds: ['a2'],
    status: 'arquivado',
  };

  const allSample = [recP1, recA2, recBoth, recOther, recArchived];
  assert.deepEqual(
    filterRecordsByAiScopes(allSample, []).map((r) => r.id),
    ['rec-p1', 'rec-a2', 'rec-both', 'rec-other']
  );
  assert.deepEqual(
    filterRecordsByAiScopes(allSample, ['project:p1']).map((r) => r.id),
    ['rec-p1', 'rec-both']
  );
  assert.deepEqual(
    filterRecordsByAiScopes(allSample, ['project:p1', 'area:a2']).map((r) => r.id),
    ['rec-p1', 'rec-a2', 'rec-both']
  );

  const areas: LifeArea[] = [
    {
      id: 'a1',
      name: 'Jornalismo e Apuração',
      icon: 'newspaper',
      description: '',
      order: 1,
      archived: false,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'a2',
      name: 'Saúde e Bem-estar Integrado',
      icon: 'heart',
      description: '',
      order: 2,
      archived: false,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'a3',
      name: 'Gestão Financeira Pessoal e Patrimonial',
      icon: 'wallet',
      description: '',
      order: 3,
      archived: false,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
  ];
  const projects: Project[] = [
    {
      id: 'p1',
      name: 'Política Avaré',
      purpose: '',
      areaIds: ['a1'],
      objectiveId: null,
      mode: 'continuo',
      status: 'em_desenvolvimento',
      nextAction: '',
      fronts: [],
      isFeatured: true,
      requiresEpistemicTag: true,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'p2',
      name: 'Anotaí — Aplicativo Pessoal Multiplataforma',
      purpose: '',
      areaIds: ['a3'],
      objectiveId: null,
      mode: 'continuo',
      status: 'em_desenvolvimento',
      nextAction: '',
      fronts: [],
      isFeatured: false,
      requiresEpistemicTag: false,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
  ];

  assert.equal(formatAiScopeLabel([], areas, projects), 'Toda a base permitida');
  assert.equal(formatAiScopeLabel(['project:p1'], areas, projects), 'Projeto: Política Avaré');
  assert.equal(
    formatAiScopeLabel(['project:p1', 'area:a2'], areas, projects),
    'Projeto: Política Avaré + Área: Saúde e Bem-estar Integrado'
  );
  assert.equal(resolveAiScopeEntries(['project:p1', 'project:missing'], areas, projects).length, 1);

  const longLabel = formatAiScopeLabel(
    ['project:p1', 'project:p2', 'area:a1', 'area:a2', 'area:a3'],
    areas,
    projects
  );
  assert.ok(longLabel.length <= 120);
  assert.ok(longLabel.includes('(+'));
});
