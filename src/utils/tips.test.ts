import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_MODULE_IDS,
  CONTEXTUAL_TIPS,
  getAllTipsForModule,
  getVisibleTipsForModule,
  stepTipIndex,
} from './tips';

test('every Anotaí module has at least 2 unique contextual tips', () => {
  const seenIds = new Set<string>();
  for (const tip of CONTEXTUAL_TIPS) {
    assert.ok(!seenIds.has(tip.id), `Duplicate tip id: ${tip.id}`);
    seenIds.add(tip.id);
    assert.ok(tip.title.trim().length > 3);
    assert.ok(tip.body.trim().length > 15);
  }
  for (const mod of ALL_MODULE_IDS) {
    const tips = getAllTipsForModule(mod);
    assert.ok(tips.length >= 2, `Module ${mod} should have at least 2 tips, got ${tips.length}`);
  }
});

test('getVisibleTipsForModule excludes dismissed tip IDs cleanly', () => {
  const allInicio = getAllTipsForModule('inicio');
  const visible = getVisibleTipsForModule('inicio', [allInicio[0].id]);
  assert.equal(visible.length, allInicio.length - 1);
  assert.ok(!visible.some((t) => t.id === allInicio[0].id));
});

test('stepTipIndex wraps cleanly forward, backward, and on empty lists', () => {
  assert.equal(stepTipIndex(0, 0, 1), 0);
  assert.equal(stepTipIndex(0, 3, 1), 1);
  assert.equal(stepTipIndex(2, 3, 1), 0);
  assert.equal(stepTipIndex(0, 3, -1), 2);
  assert.equal(stepTipIndex(99, 2, 1), 0);
});
