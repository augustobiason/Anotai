import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PRIVATE_LIST_ID,
  DEFAULT_SHARED_LIST_ID,
  buildSandboxShoppingSeed,
  buildShoppingCatalogId,
  buildSmartSuggestions,
  createDefaultShoppingCategories,
  createDefaultShoppingLists,
  groupPendingItemsByCategory,
  mergeCategoriesWithDefaults,
  mergeListsWithDefaults,
  normalizeLegacyShoppingItem,
  normalizeShoppingName,
} from '../src/modules/financeiro/utils/shoppingHelpers';
import type { ShoppingCatalogEntry, ShoppingItem } from '../src/modules/financeiro/types/shopping';

test('default lists start with private list only and categories partition couple-shared vs private scopes', () => {
  const defaultLists = createDefaultShoppingLists('user_1', 'couple_1_2');
  assert.equal(defaultLists.length, 1);
  assert.equal(defaultLists[0].id, DEFAULT_PRIVATE_LIST_ID);
  assert.equal(defaultLists[0].name, 'Minha Lista Privada');
  assert.equal(defaultLists[0].isShared, false);

  const mergedLists = mergeListsWithDefaults(
    [
      {
        id: 'lst_casal_churrasco',
        ownerUid: 'user_1',
        coupleId: 'couple_1_2',
        name: 'Churrasco',
        isShared: true,
        isDefault: false,
        sortOrder: 30,
        archived: false,
        clientCreatedAt: '2026-01-01T00:00:00Z',
        clientUpdatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    'user_1',
    'couple_1_2'
  );
  assert.equal(mergedLists.length, 2);
  assert.equal(mergedLists[0].id, DEFAULT_PRIVATE_LIST_ID);
  assert.equal(mergedLists[1].name, 'Churrasco');
  assert.equal(mergedLists[1].isShared, true);
  assert.equal(
    mergedLists.some((l) => l.id === DEFAULT_SHARED_LIST_ID),
    false
  );

  // Tombstone protection prevents deleted default list from resurrecting
  const mergedWithoutDeletedDefault = mergeListsWithDefaults(
    mergedLists,
    'user_1',
    'couple_1_2',
    [DEFAULT_PRIVATE_LIST_ID]
  );
  assert.equal(mergedWithoutDeletedDefault.length, 1);
  assert.equal(mergedWithoutDeletedDefault[0].id, 'lst_casal_churrasco');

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
      {
        id: 'cat_mercado',
        ownerUid: 'user_1',
        coupleId: '',
        name: 'Supermercado',
        isShared: false,
        isDefault: true,
        sortOrder: 10,
        clientCreatedAt: '2026-01-01T00:00:00Z',
        clientUpdatedAt: '2026-01-02T00:00:00Z',
      },
    ],
    'user_1',
    'couple_1_2',
    ['cat_outros']
  );
  assert.equal(merged.length, 6);
  assert.equal(merged[0].name, 'Supermercado');
  assert.equal(merged[0].isShared, false);
  assert.equal(merged[5].name, 'Pet');
  assert.equal(merged.some((c) => c.id === 'cat_outros'), false);
});

test('normalizeLegacyShoppingItem assigns default shared or private listId without data loss', () => {
  const legacyShared = {
    id: 'shp_legacy_1',
    listId: '',
    ownerUid: 'user_1',
    coupleId: 'couple_1_2',
    name: 'Café',
    normalizedName: 'cafe',
    categoryId: 'cat_mercado',
    categoryName: 'Mercado',
    isShared: true,
    checked: false,
    checkedByUid: '',
    checkedAt: '',
    addedByUid: 'user_1',
    addedByName: 'Augusto',
    clientCreatedAt: '2026-10-07T10:00:00Z',
    clientUpdatedAt: '2026-10-07T10:00:00Z',
  } as ShoppingItem;

  const legacyPrivate = { ...legacyShared, id: 'shp_legacy_2', isShared: false };
  assert.equal(normalizeLegacyShoppingItem(legacyShared).listId, DEFAULT_SHARED_LIST_ID);
  assert.equal(normalizeLegacyShoppingItem(legacyPrivate).listId, DEFAULT_PRIVATE_LIST_ID);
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

test('buildSmartSuggestions ranks by frequency, scopes exclusion to activeListId, and supports autocomplete', () => {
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
      listId: DEFAULT_SHARED_LIST_ID,
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Leite integral',
      normalizedName: 'leite integral',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      checked: false,
      checkedByUid: '',
      checkedAt: '',
      addedByUid: 'user_1',
      addedByName: 'Augusto',
      clientCreatedAt: '2026-10-07T10:00:00Z',
      clientUpdatedAt: '2026-10-07T10:00:00Z',
    },
    {
      id: 'i2',
      listId: DEFAULT_SHARED_LIST_ID,
      ownerUid: 'user_1',
      coupleId: 'couple_1_2',
      name: 'Café em grãos',
      normalizedName: 'cafe em graos',
      categoryId: 'cat_mercado',
      categoryName: 'Mercado',
      isShared: true,
      checked: true,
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
    activeListId: DEFAULT_SHARED_LIST_ID,
    selectedCategoryId: 'all',
    query: '',
    categories,
  });
  assert.deepEqual(
    allSuggestions.map((s) => s.name),
    ['Café em grãos', 'Creme dental', 'Banana prata']
  );

  // When switching to private list, Leite integral is not pending there, so it surfaces again
  const privateListSuggestions = buildSmartSuggestions({
    catalog,
    activeItems,
    activeListId: DEFAULT_PRIVATE_LIST_ID,
    selectedCategoryId: 'cat_mercado',
    query: '',
    categories,
  });
  assert.deepEqual(
    privateListSuggestions.map((s) => s.name),
    ['Leite integral', 'Café em grãos']
  );

  const autocomplete = buildSmartSuggestions({
    catalog,
    activeItems,
    activeListId: DEFAULT_SHARED_LIST_ID,
    selectedCategoryId: 'all',
    query: 'ban',
    categories,
  });
  assert.deepEqual(
    autocomplete.map((s) => s.name),
    ['Banana prata']
  );
});

test('groupPendingItemsByCategory isolates items per activeListId and respects category filter', () => {
  const seed = buildSandboxShoppingSeed('sandbox_test_user');
  const sharedGroups = groupPendingItemsByCategory(
    seed.items,
    seed.categories,
    'all',
    'lst_casal_fds_demo'
  );
  assert.equal(sharedGroups.length, 2);
  for (const g of sharedGroups) {
    assert.ok(g.items.every((i) => !i.checked && i.listId === 'lst_casal_fds_demo'));
  }

  const privateGroups = groupPendingItemsByCategory(
    seed.items,
    seed.categories,
    'cat_farmacia',
    DEFAULT_PRIVATE_LIST_ID
  );
  assert.equal(privateGroups.length, 1);
  assert.equal(privateGroups[0].category.id, 'cat_farmacia');
  assert.equal(privateGroups[0].items[0].name, 'Protetor solar facial');
});
