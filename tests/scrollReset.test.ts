import assert from 'node:assert/strict';
import test from 'node:test';
import { scrollToTop } from '../src/utils/scrollReset';

test('scrollToTop executes safely and does not throw in test environment', () => {
  assert.doesNotThrow(() => {
    scrollToTop();
  });
});
