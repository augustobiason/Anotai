import test from 'node:test';
import assert from 'node:assert/strict';
import type { KnowledgeRecord, Project } from '../types/anotai';
import {
  compareIsoTimestamps,
  detectRecordConflicts,
  planTimestampEntityMerge,
} from './conflicts';

function makeRecord(overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  return {
    id: 'rec-1',
    recordType: 'nota',
    title: 'Nota base',
    content: 'Conteúdo inicial',
    areaIds: ['area-1'],
    projectId: null,
    frontName: null,
    status: 'ativo',
    epistemicType: 'fato',
    privacyLevel: 'pessoal',
    tags: [],
    sourceUrl: '',
    sourceLabel: '',
    attachments: [],
    linkedRecordIds: [],
    isFlexible: true,
    scheduledDate: null,
    deviceId: 'dev-desktop',
    version: 1,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

test('compareIsoTimestamps orders UTC and offset timestamps accurately by epoch ms', () => {
  assert.equal(
    compareIsoTimestamps('2026-12-10T10:05:00.000Z', '2026-12-10T10:02:00.000Z'),
    1
  );
  assert.equal(
    compareIsoTimestamps('2026-12-10T09:00:00-03:00', '2026-12-10T12:00:00.000Z'),
    0
  );
  assert.equal(
    compareIsoTimestamps('2026-12-10T09:59:00.000Z', '2026-12-10T10:00:00.000Z'),
    -1
  );
});

test('offline edit on mobile + edit on desktop before sync ALWAYS triggers SyncConflict without silent overwrite', () => {
  const lastSyncedAt = '2026-12-10T10:00:00.000Z';

  // Mobile edited offline at 10:05 (queued in sync_queue with baseVersion 1)
  const localMobile = makeRecord({
    title: 'Nota editada offline no celular',
    content: 'Parágrafo adicionado no avião.',
    deviceId: 'dev-mobile',
    version: 2,
    updatedAt: '2026-12-10T10:05:00.000Z',
  });

  // Desktop edited at 10:02 (earlier timestamp!) or 10:08 and synced to Firebase
  const remoteDesktopEarlier = makeRecord({
    title: 'Nota editada no computador',
    content: 'Outro ajuste feito no desktop.',
    deviceId: 'dev-desktop',
    version: 2,
    updatedAt: '2026-12-10T10:02:00.000Z',
  });

  const report = detectRecordConflicts(
    [localMobile],
    [remoteDesktopEarlier],
    'Nuvem (Desktop)',
    '2026-12-10T10:10:00.000Z',
    {
      dirtyRecordIds: new Set(['rec-1']),
      dirtyBaseVersions: new Map([['rec-1', 1]]),
      lastSyncedAt,
      currentDeviceId: 'dev-mobile',
    }
  );

  assert.equal(report.conflicts.length, 1);
  assert.equal(report.toFastForward.length, 0);
  assert.equal(report.conflicts[0].localSnapshot.title, 'Nota editada offline no celular');
  assert.equal(report.conflicts[0].incomingSnapshot.title, 'Nota editada no computador');
});

test('one-sided offline edit pushes cleanly without spurious conflict when remote stayed unchanged', () => {
  const lastSyncedAt = '2026-12-10T10:00:00.000Z';

  const localMobile = makeRecord({
    title: 'Editado só no celular offline',
    deviceId: 'dev-mobile',
    version: 2,
    updatedAt: '2026-12-10T10:05:00.000Z',
  });
  const remoteUntouched = makeRecord({
    title: 'Nota base',
    deviceId: 'dev-desktop',
    version: 1,
    updatedAt: '2026-12-10T10:00:00.000Z',
  });

  const report = detectRecordConflicts(
    [localMobile],
    [remoteUntouched],
    'Nuvem',
    '2026-12-10T10:10:00.000Z',
    {
      dirtyRecordIds: new Set(['rec-1']),
      dirtyBaseVersions: new Map([['rec-1', 1]]),
      lastSyncedAt,
      currentDeviceId: 'dev-mobile',
    }
  );

  assert.equal(report.conflicts.length, 0);
  assert.equal(report.toFastForward.length, 0);
  assert.equal(report.unchangedCount, 1);
});

test('clean remote edit when local was untouched fast-forwards via updatedAt', () => {
  const lastSyncedAt = '2026-12-10T10:00:00.000Z';

  const localUntouched = makeRecord({
    title: 'Nota base',
    version: 1,
    updatedAt: '2026-12-10T10:00:00.000Z',
  });
  const remoteNewer = makeRecord({
    title: 'Atualizada no computador',
    deviceId: 'dev-desktop',
    version: 2,
    updatedAt: '2026-12-10T10:04:00.000Z',
  });

  const report = detectRecordConflicts(
    [localUntouched],
    [remoteNewer],
    'Nuvem',
    '2026-12-10T10:10:00.000Z',
    {
      dirtyRecordIds: new Set(),
      lastSyncedAt,
      currentDeviceId: 'dev-mobile',
    }
  );

  assert.equal(report.conflicts.length, 0);
  assert.equal(report.toFastForward.length, 1);
  assert.equal(report.toFastForward[0].incoming.title, 'Atualizada no computador');
});

test('planTimestampEntityMerge blocks silent overwrite on divergent projects and fast-forwards untouched ones', () => {
  const baseProj = (id: string, name: string, updatedAt: string): Project => ({
    id,
    name,
    purpose: 'Propósito',
    areaIds: ['area-1'],
    objectiveId: null,
    mode: 'simples',
    status: 'em_desenvolvimento',
    nextAction: 'Próximo passo',
    fronts: [],
    isFeatured: false,
    requiresEpistemicTag: false,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt,
  });

  const local = [
    baseProj('p-diverged', 'Local offline', '2026-12-10T10:05:00.000Z'),
    baseProj('p-untouched', 'Antigo', '2026-12-10T10:00:00.000Z'),
  ];
  const remote = [
    baseProj('p-diverged', 'Editado no PC', '2026-12-10T10:02:00.000Z'),
    baseProj('p-untouched', 'Novo do PC', '2026-12-10T10:04:00.000Z'),
  ];

  const plan = planTimestampEntityMerge(
    local,
    remote,
    (a, b) => a.name === b.name,
    {
      dirtyIds: new Set(['p-diverged']),
      lastSyncedAt: '2026-12-10T10:00:00.000Z',
    }
  );

  assert.deepEqual(plan.divergentIds, ['p-diverged']);
  assert.equal(plan.toUpdate.length, 1);
  assert.equal(plan.toUpdate[0].id, 'p-untouched');
});
