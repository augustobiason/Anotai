import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODULE_TOURS,
  SEEN_TOURS_STORAGE_KEY,
  TOUR_MODULE_IDS,
  getSeenTours,
  isTourSeen,
  markTourSeen,
  resetSeenTours,
  resolveTourIdForModule,
} from './tours';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

test('all 7 required modules have 2 to 3 concise unique steps', () => {
  assert.deepEqual(
    [...TOUR_MODULE_IDS],
    ['inicio', 'entrada', 'projetos', 'rotina', 'compras', 'alimentacao', 'financeiro']
  );

  const seenStepIds = new Set<string>();
  for (const id of TOUR_MODULE_IDS) {
    const tour = MODULE_TOURS[id];
    assert.ok(tour, `Missing tour for ${id}`);
    assert.ok(
      tour.steps.length >= 2 && tour.steps.length <= 3,
      `Tour ${id} must have 2-3 steps, got ${tour.steps.length}`
    );
    for (const step of tour.steps) {
      assert.ok(!seenStepIds.has(step.id), `Duplicate step id: ${step.id}`);
      seenStepIds.add(step.id);
      assert.ok(step.title.trim().length > 3);
      assert.ok(step.body.trim().length > 15);
    }
  }
});

test('seen_tours storage helpers persist, deduplicate, and reset cleanly', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(getSeenTours(storage), []);
  assert.equal(isTourSeen('inicio', storage), false);

  markTourSeen('inicio', storage);
  markTourSeen('inicio', storage);
  markTourSeen('financeiro', storage);

  assert.deepEqual(getSeenTours(storage), ['inicio', 'financeiro']);
  assert.equal(isTourSeen('inicio', storage), true);
  assert.equal(isTourSeen('compras', storage), false);
  assert.deepEqual(JSON.parse(storage.getItem(SEEN_TOURS_STORAGE_KEY) || '[]'), [
    'inicio',
    'financeiro',
  ]);

  resetSeenTours(storage);
  assert.deepEqual(getSeenTours(storage), []);
});

test('resolveTourIdForModule maps supported modules and ignores unsupported ones', () => {
  assert.equal(resolveTourIdForModule('inicio'), 'inicio');
  assert.equal(resolveTourIdForModule('entrada'), 'entrada');
  assert.equal(resolveTourIdForModule('financeiro'), 'financeiro');
  assert.equal(resolveTourIdForModule('configuracoes'), null);
});
