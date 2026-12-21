import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFeaturedEntry,
  getDefaultFeaturedEntries,
  moveFeaturedEntry,
  parseStoredFeaturedEntries,
  removeFeaturedEntry,
  resolveFeaturedEntries,
} from './featured';
import type { LifeArea, Project } from '../types/anotai';

const projects: Project[] = [
  {
    id: 'p-trip',
    slug: 'viagem-ferias',
    name: 'Viagem de férias',
    purpose: '',
    areaIds: ['a-1'],
    mode: 'complexo',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: ['Roteiro', 'Hospedagem', 'Orçamento', 'Documentos'],
    isFeatured: true,
    requiresEpistemicTag: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'p-app',
    name: 'Anotaí',
    purpose: '',
    areaIds: ['a-2'],
    mode: 'simples',
    status: 'em_desenvolvimento',
    nextAction: '',
    fronts: [],
    isFeatured: true,
    requiresEpistemicTag: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'p-old',
    name: 'Arquivado',
    purpose: '',
    areaIds: [],
    mode: 'simples',
    status: 'arquivado',
    nextAction: '',
    fronts: [],
    isFeatured: true,
    requiresEpistemicTag: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const areas: LifeArea[] = [
  {
    id: 'a-1',
    name: 'Cívico',
    description: '',
    icon: 'landmark',
    order: 0,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'a-arch',
    name: 'Antiga',
    description: '',
    icon: 'folder',
    order: 1,
    archived: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

test('getDefaultFeaturedEntries picks the first featured active project', () => {
  assert.deepEqual(getDefaultFeaturedEntries(projects), [{ kind: 'project', id: 'p-trip' }]);
  assert.deepEqual(getDefaultFeaturedEntries([projects[1]]), [{ kind: 'project', id: 'p-app' }]);
  assert.deepEqual(getDefaultFeaturedEntries([projects[2]]), []);
});

test('add, remove, and move featured entries handle duplicates and bounds safely', () => {
  let list = addFeaturedEntry([], { kind: 'project', id: 'p-trip' });
  list = addFeaturedEntry(list, { kind: 'project', id: 'p-trip' }); // duplicate ignored
  list = addFeaturedEntry(list, { kind: 'area', id: 'a-1' });
  assert.equal(list.length, 2);

  // Moving first item up does nothing
  assert.deepEqual(moveFeaturedEntry(list, { kind: 'project', id: 'p-trip' }, -1), list);
  // Move second item up
  const swapped = moveFeaturedEntry(list, { kind: 'area', id: 'a-1' }, -1);
  assert.deepEqual(swapped.map((e) => e.id), ['a-1', 'p-trip']);

  const removed = removeFeaturedEntry(swapped, { kind: 'project', id: 'p-trip' });
  assert.deepEqual(removed, [{ kind: 'area', id: 'a-1' }]);
});

test('resolveFeaturedEntries filters out archived/deleted items and formats metadata', () => {
  const resolved = resolveFeaturedEntries(
    [
      { kind: 'project', id: 'p-trip' },
      { kind: 'project', id: 'p-old' },
      { kind: 'area', id: 'a-1' },
      { kind: 'area', id: 'a-arch' },
      { kind: 'project', id: 'missing' },
    ],
    projects,
    areas
  );
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].label, 'Viagem de férias');
  assert.equal(resolved[0].meta, '4 frentes');
  assert.equal(resolved[1].label, 'Cívico');
  assert.equal(resolved[1].areaIcon, 'landmark');
});

test('parseStoredFeaturedEntries safely rejects invalid payloads and deduplicates', () => {
  assert.equal(parseStoredFeaturedEntries(null), null);
  assert.equal(parseStoredFeaturedEntries('not-json'), null);
  assert.deepEqual(parseStoredFeaturedEntries('[]'), []);
  assert.deepEqual(
    parseStoredFeaturedEntries(
      JSON.stringify([
        { kind: 'project', id: 'p-1' },
        { kind: 'project', id: 'p-1' },
        { kind: 'invalid', id: 'x' },
        { kind: 'area', id: '' },
        { kind: 'area', id: 'a-1' },
      ])
    ),
    [
      { kind: 'project', id: 'p-1' },
      { kind: 'area', id: 'a-1' },
    ]
  );
});

test('module entries support financeiro and alimentacao in Em destaque', () => {
  const stored = parseStoredFeaturedEntries(
    JSON.stringify([
      { kind: 'module', id: 'financeiro' },
      { kind: 'module', id: 'alimentacao' },
      { kind: 'module', id: 'desconhecido' },
    ])
  );
  assert.deepEqual(stored, [
    { kind: 'module', id: 'financeiro' },
    { kind: 'module', id: 'alimentacao' },
  ]);
  const resolved = resolveFeaturedEntries(stored || [], projects, areas);
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].label, 'Painel Financeiro');
  assert.equal(resolved[1].label, 'Alimentação Planejada');
});
