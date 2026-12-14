import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSandboxShoppingSeed,
  buildShoppingCatalogId,
  buildSmartSuggestions,
  createDefaultShoppingCategories,
  groupPendingItemsByCategory,
  mergeCategoriesWithDefaults,
  normalizeShoppingName,
} from '../src/modules/financeiro/utils/shoppingHelpers';
import type { ShoppingCatalogEntry, ShoppingItem } from '../src/modules/financeiro/types/shopping';

test('default categories cleanly partition couple-shared vs individual scopes', () => {
  const defaults = createDefaultShoppingCategories('user_1', 'couple_1_2');
  const shared = defaults.filter((c) => c.isShared).map((c) => c.name);
  const individual = defaults.filter((c) => !c.isShared).map((c) => c.name);

  assert.deepEqual(shared, ['Mercado', 'Casa', 'Feira / Hortifrúti']);
  assert.deepEqual(individual, ['Pessoal', 'Farmácia / Cuidados', 'Outros']);

  const merged = mergeCategoriesWithDefaults(
    [
      {
        id: 'cat_casal_pet',
        ownerUid: 'user_1',
        coupleId: 'couple_1_2',
        name: 'Pet',
        isShared: true,
        isDefault: false,
        sortOrder: 70,
        clientCreatedAt: '2026-01-01T00:00:00Z',
        clientUpdatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    'user_1',
    'couple_1_2'
  );
  assert.equal(merged.length, 7);
  assert.equal(merged[6].name, 'Pet');
  assert.equal(merged[6].isShared, true);
});

test('normalizeShoppingName and deterministic catalog ID prevent duplicates across accents and case', () => {
  const a = normalizeShoppingName('  Café   em Grãos ');
  const b = normalizeShoppingName('cafe em graos');
  assert.equal(a, b);
  assert.equal(
    buildShoppingCatalogId('cat_mercado', a),
    buildShoppingCatalogId('cat_mercado', b)
  );
});

test('buildSmartSuggestions ranks by frequency, excludes active pending items, and supports live autocomplete', () => {
  const categories = createDefaultShoppingCategories('user_1', 'couple_1_2');
  const catalog: ShoppingCatalogEntry[] = [
    {
      id: 'c1',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Leite integral',
      normalizedName: 'leite integral',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      usageCount: 10,
      lastAddedAt: '2026-10-05T10:00:00Z',
      clientCreatedAt: '2026-10-01T10:00:00Z',
      clientUpdatedAt: '2026-10-05T10:00:00Z',
    },
    {
      id: 'c2',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Café em grãos',
      normalizedName: 'cafe em graos',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      usageCount: 8,
      lastAddedAt: '2026-10-06T10:00:00Z',
      clientCreatedAt: '2026-10-01T10:00:00Z',
      clientUpdatedAt: '2026-10-06T10:00:00Z',
    },
    {
      id: 'c3',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Banana prata',
      normalizedName: 'banana prata',
      categoryId: 'cat_feira',
      categoryName: 'Feira / Hortifrúti',
      isShared: true,
      usageCount: 5,
      lastAddedAt: '2026-10-04T10:00:00Z',
      clientCreatedAt: '2026-10-01T10:00:00Z',
      clientUpdatedAt: '2026-10-04T10:00:00Z',
    },
    {
      id: 'c4',
      ownerUid: 'user_1',
      coupleId: '',
      name: 'Creme dental',
      normalizedName: 'creme dental',
      categoryId: 'cat_farmacia',
      categoryName: 'Farmácia / Cuidados',
      isShared: false,
      usageCount: 6,
      lastAddedAt: '2026-10-03T10:00:00Z',
      clientCreatedAt: '2026-10-01T10:00:00Z',
      clientUpdatedAt: '2026-10-03T10:00:00Z',
    },
  ];

  const activeItems: ShoppingItem[] = [
    {
      id: 'i1',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Leite integral',
      normalizedName: 'leite integral',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      checked: false, // Pending -> excluded from suggestions
      checkedByUid: '',
      checkedAt: '',
      addedByUid: 'user_1',
      addedByName: 'Augusto',
      clientCreatedAt: '2026-10-07T10:00:00Z',
      clientUpdatedAt: '2026-10-07T10:00:00Z',
    },
    {
      id: 'i2',
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Café em grãos',
      normalizedName: 'cafe em graos',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      checked: true, // Already in Pegos -> still eligible as suggestion
      checkedByUid: 'user_1',
      checkedAt: '2026-10-07T09:00:00Z',
      addedByUid: 'user_1',
      addedByName: 'Augusto',
      clientCreatedAt: '2026-10-07T08:00:00Z',
      clientUpdatedAt: '2026-10-07T09:00:00Z',
    },
  ];

  const allSuggestions = buildSmartSuggestions({
    catalog,
    activeItems,
    selectedCategoryId: 'all',
    query: '',
    categories,
  });
  assert.deepEqual(
    allSuggestions.map((s) => s.name),
    ['Café em grãos', 'Creme dental', 'Banana prata']
  );

  const mercadoFiltered = buildSmartSuggestions({
    catalog,
    activeItems,
    selectedCategoryId: 'cat_mercado',
    query: '',
    categories,
  });
  assert.deepEqual(
    mercadoFiltered.map((s) => s.name),
    ['Café em grãos']
  );

  const autocomplete = buildSmartSuggestions({
    catalog,
    activeItems,
    selectedCategoryId: 'all',
    query: 'ban',
    categories,
  });
  assert.deepEqual(
    autocomplete.map((s) => s.name),
    ['Banana prata']
  );
});

test('groupPendingItemsByCategory groups unchecked items by category and respects filters', () => {
  const seed = buildSandboxShoppingSeed('sandbox_test_user');
  const allGroups = groupPendingItemsByCategory(seed.items, seed.categories, 'all');
  assert.ok(allGroups.length >= 3);
  for (const g of allGroups) {
    assert.ok(g.items.every((i) => !i.checked));
  }

  const farmaciaOnly = groupPendingItemsByCategory(seed.items, seed.categories, 'cat_farmacia');
  assert.equal(farmaciaOnly.length, 1);
  assert.equal(farmaciaOnly[0].category.id, 'cat_farmacia');
  assert.equal(farmaciaOnly[0].items[0].name, 'Protetor solar facial');
});
