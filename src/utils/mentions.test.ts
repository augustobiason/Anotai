import test from 'node:test';
import assert from 'node:assert/strict';
import type { KnowledgeRecord, Project } from '../types/anotai';
import {
  applyMentionInsertion,
  buildMentionCandidates,
  computeBacklinksForProject,
  computeBacklinksForRecord,
  extractMentionedRecordIds,
  filterMentionCandidates,
  findActiveMentionTrigger,
} from './mentions';

function makeRecord(overrides: Partial<KnowledgeRecord> & { id: string; title: string }): KnowledgeRecord {
  return {
    recordType: 'nota',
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
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> & { id: string; name: string }): Project {
  return {
    purpose: '',
    areaIds: [],
    mode: 'simples',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: [],
    isFeatured: false,
    requiresEpistemicTag: false,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

test('findActiveMentionTrigger detects [[ and @ triggers while ignoring emails', () => {
  const bracket = findActiveMentionTrigger('Revisar [[Plano', 15);
  assert.deepEqual(bracket, {
    trigger: '[[',
    startIndex: 8,
    endIndex: 15,
    query: 'Plano',
  });

  const atMention = findActiveMentionTrigger('Conectar com @Mob', 17);
  assert.deepEqual(atMention, {
    trigger: '@',
    startIndex: 13,
    endIndex: 17,
    query: 'Mob',
  });

  assert.equal(findActiveMentionTrigger('contato@empresa.com', 19), null);
  assert.equal(findActiveMentionTrigger('Já fechado [[Nota]] aqui', 24), null);
});

test('applyMentionInsertion replaces trigger and query with [[Title]]', () => {
  const text = 'Ver @mobil para detalhes';
  const trigger = findActiveMentionTrigger(text, 10);
  assert.ok(trigger);
  const res = applyMentionInsertion(text, trigger, 'Mobilidade Urbana');
  assert.equal(res.nextValue, 'Ver [[Mobilidade Urbana]] para detalhes');
});

test('computeBacklinksForRecord and computeBacklinksForProject find citations across notes, tasks, and projects', () => {
  const projA = makeProject({
    id: 'proj-a',
    name: 'Mobilidade Urbana',
    purpose: 'Articulado com [[Plano Diretor]] e revisão de metas.',
  });
  const projB = makeProject({
    id: 'proj-b',
    name: 'Saúde Pública',
  });

  const noteTarget = makeRecord({
    id: 'rec-target',
    title: 'Plano Diretor',
    content: 'Documento base',
  });
  const noteReferencingBoth = makeRecord({
    id: 'rec-1',
    title: 'Reunião de planejamento',
    content: 'Nota ligada a [[Plano Diretor]] e ao projeto @Mobilidade Urbana.',
    updatedAt: '2026-12-10T10:00:00.000Z',
  });
  const taskReferencingProject = makeRecord({
    id: 'rec-2',
    recordType: 'tarefa',
    title: 'Enviar ofício de [[Mobilidade Urbana]]',
    updatedAt: '2026-12-12T10:00:00.000Z',
  });
  const archivedNote = makeRecord({
    id: 'rec-archived',
    title: 'Rascunho antigo',
    content: '[[Plano Diretor]]',
    status: 'arquivado',
    archivedAt: '2026-12-05T10:00:00.000Z',
  });
  const lockedNote = makeRecord({
    id: 'rec-locked',
    title: 'Privado',
    content: '[[Plano Diretor]]',
    isLocked: true,
  });

  const allRecords = [noteTarget, noteReferencingBoth, taskReferencingProject, archivedNote, lockedNote];
  const allProjects = [projA, projB];

  const recordBacklinks = computeBacklinksForRecord(noteTarget, allRecords, allProjects);
  assert.deepEqual(
    recordBacklinks.map((c) => `${c.kind}:${c.id}`),
    ['note:rec-1', 'project:proj-a']
  );

  const projectBacklinks = computeBacklinksForProject(projA, allRecords, allProjects);
  assert.deepEqual(
    projectBacklinks.map((c) => `${c.kind}:${c.id}`),
    ['task:rec-2', 'note:rec-1']
  );

  const mentionedIds = extractMentionedRecordIds(
    'Relacionar com [[Plano Diretor]] hoje',
    allRecords,
    'rec-1'
  );
  assert.deepEqual(mentionedIds, ['rec-target']);
});

test('buildMentionCandidates and filterMentionCandidates exclude locked/archived and rank exact/prefix matches first', () => {
  const proj = makeProject({ id: 'p1', name: 'Anotai Roadmap' });
  const r1 = makeRecord({ id: 'r1', title: 'Roadmap 2027', isFavorite: true });
  const r2 = makeRecord({ id: 'r2', title: 'Ideia de roadmap simples' });
  const rLocked = makeRecord({ id: 'r3', title: 'Segredo Roadmap', isLocked: true });

  const candidates = buildMentionCandidates({
    records: [r1, r2, rLocked],
    projects: [proj],
  });
  assert.equal(candidates.some((c) => c.id === 'r3'), false);

  const filtered = filterMentionCandidates(candidates, 'roadmap');
  assert.equal(filtered[0].id, 'r1');
});
