import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingList,
} from '../types/shopping';

export const DEFAULT_SHARED_LIST_ID = 'list_casal_principal';
export const DEFAULT_PRIVATE_LIST_ID = 'list_privada_principal';

export const DEFAULT_SHOPPING_LISTS: ReadonlyArray<{
  id: string;
  name: string;
  isShared: boolean;
  sortOrder: number;
}> = [
  { id: DEFAULT_PRIVATE_LIST_ID, name: 'Minha Lista Privada', isShared: false, sortOrder: 10 },
];

export const DEFAULT_SHOPPING_CATEGORIES: ReadonlyArray<{
  id: string;
  name: string;
  isShared: boolean;
  sortOrder: number;
}> = [
  { id: 'cat_mercado', name: 'Mercado', isShared: true, sortOrder: 10 },
  { id: 'cat_casa', name: 'Casa', isShared: true, sortOrder: 20 },
  { id: 'cat_feira', name: 'Feira / Hortifrúti', isShared: true, sortOrder: 30 },
  { id: 'cat_pessoal', name: 'Pessoal', isShared: false, sortOrder: 40 },
  { id: 'cat_farmacia', name: 'Farmácia / Cuidados', isShared: false, sortOrder: 50 },
  { id: 'cat_outros', name: 'Outros', isShared: false, sortOrder: 60 },
];

export const DEFAULT_CATEGORY_ID = 'cat_mercado';

export function cleanDisplayShoppingName(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function normalizeShoppingName(raw: string): string {
  return cleanDisplayShoppingName(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildShoppingItemId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `shp_${Date.now().toString(36)}_${rand}`;
}

export function buildShoppingListId(name: string, isShared: boolean): string {
  const norm = normalizeShoppingName(name);
  const slug = sanitizeFirestoreId(norm.replace(/\s+/g, '_'), 'lista').slice(0, 48);
  const rand = Math.random().toString(36).slice(2, 6);
  const hash = fnv1aHex(`${isShared ? 's' : 'p'}::${norm}::${Date.now()}::${rand}`);
  return `lst_${isShared ? 'casal' : 'priv'}_${slug}_${hash}`.slice(0, 128);
}

export function buildShoppingCatalogId(categoryId: string, normalizedName: string): string {
  const safeCat = sanitizeFirestoreId(categoryId, 'cat').slice(0, 48);
  const slug = sanitizeFirestoreId(normalizedName.replace(/\s+/g, '_'), 'item').slice(0, 48);
  const hash = fnv1aHex(`${safeCat}::${normalizedName}`);
  return `scat_${safeCat}_${slug}_${hash}`.slice(0, 128);
}

export function buildShoppingCategoryId(name: string, isShared: boolean): string {
  const norm = normalizeShoppingName(name);
  const slug = sanitizeFirestoreId(norm.replace(/\s+/g, '_'), 'cat').slice(0, 48);
  const hash = fnv1aHex(`${isShared ? 's' : 'p'}::${norm}::${Date.now()}`);
  return `cat_${isShared ? 'casal' : 'priv'}_${slug}_${hash}`.slice(0, 128);
}

export function buildDeterministicCoupleId(uidA: string, uidB: string): string {
  const a = sanitizeFirestoreId(uidA, 'u1').slice(0, 56);
  const b = sanitizeFirestoreId(uidB, 'u2').slice(0, 56);
  const pair = [a, b].sort();
  return `couple_${pair[0]}_${pair[1]}`.slice(0, 128);
}

export function resolveItemListId(item: Pick<ShoppingItem, 'isShared'> & { listId?: string }): string {
  const trimmed = String(item.listId || '').trim();
  if (trimmed) return sanitizeFirestoreId(trimmed, 'lst');
  return item.isShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID;
}

export function normalizeLegacyShoppingItem(item: ShoppingItem): ShoppingItem {
  const listId = resolveItemListId(item);
  if (item.listId === listId) return item;
  return { ...item, listId };
}

export function createDefaultShoppingLists(
  uid: string,
  coupleId = '',
  nowIso = new Date().toISOString()
): ShoppingList[] {
  return DEFAULT_SHOPPING_LISTS.map((def) => ({
    id: def.id,
    ownerUid: sanitizeFirestoreId(uid, 'user'),
    coupleId: def.isShared ? coupleId : '',
    name: def.name,
    isShared: def.isShared,
    isDefault: true,
    sortOrder: def.sortOrder,
    archived: false,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  }));
}

export function mergeListsWithDefaults(
  storedLists: ShoppingList[],
  uid: string,
  coupleId = '',
  deletedListIds: string[] = []
): ShoppingList[] {
  const deletedSet = new Set(deletedListIds);
  const byId = new Map<string, ShoppingList>();
  const defaults = createDefaultShoppingLists(uid, coupleId);

  for (const def of defaults) {
    if (!deletedSet.has(def.id)) {
      byId.set(def.id, def);
    }
  }

  for (const lst of storedLists) {
    if (!lst || !lst.id || !lst.name) continue;
    if (deletedSet.has(lst.id) || lst.archived) continue;
    const def = defaults.find((d) => d.id === lst.id);
    if (def) {
      const nextShared = typeof lst.isShared === 'boolean' ? lst.isShared : def.isShared;
      byId.set(lst.id, {
        ...def,
        ...lst,
        isShared: nextShared,
        isDefault: true,
        archived: false,
        coupleId: nextShared ? lst.coupleId || coupleId : '',
      });
    } else {
      byId.set(lst.id, {
        ...lst,
        isDefault: false,
        archived: false,
        coupleId: lst.isShared ? lst.coupleId || coupleId : '',
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });
}

export function createDefaultShoppingCategories(
  uid: string,
  coupleId = '',
  nowIso = new Date().toISOString()
): ShoppingCategory[] {
  return DEFAULT_SHOPPING_CATEGORIES.map((def) => ({
    id: def.id,
    ownerUid: sanitizeFirestoreId(uid, 'user'),
    coupleId: def.isShared ? coupleId : '',
    name: def.name,
    isShared: def.isShared,
    isDefault: true,
    sortOrder: def.sortOrder,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  }));
}

export function mergeCategoriesWithDefaults(
  storedCategories: ShoppingCategory[],
  uid: string,
  coupleId = '',
  deletedCategoryIds: string[] = []
): ShoppingCategory[] {
  const deletedSet = new Set(deletedCategoryIds);
  const byId = new Map<string, ShoppingCategory>();
  const defaults = createDefaultShoppingCategories(uid, coupleId);

  for (const def of defaults) {
    if (!deletedSet.has(def.id)) {
      byId.set(def.id, def);
    }
  }

  for (const cat of storedCategories) {
    if (!cat || !cat.id || !cat.name) continue;
    if (deletedSet.has(cat.id)) continue;
    const def = defaults.find((d) => d.id === cat.id);
    if (def) {
      const nextShared = typeof cat.isShared === 'boolean' ? cat.isShared : def.isShared;
      byId.set(cat.id, {
        ...def,
        ...cat,
        isShared: nextShared,
        isDefault: true,
        coupleId: nextShared ? cat.coupleId || coupleId : '',
      });
    } else {
      byId.set(cat.id, {
        ...cat,
        isDefault: false,
        coupleId: cat.isShared ? cat.coupleId || coupleId : '',
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });
}

export interface BuildSuggestionsParams {
  catalog: ShoppingCatalogEntry[];
  activeItems: ShoppingItem[];
  activeListId?: string;
  selectedCategoryId: string | 'all';
  query: string;
  categories: ShoppingCategory[];
  maxTotal?: number;
}

export function buildSmartSuggestions({
  catalog,
  activeItems,
  activeListId,
  selectedCategoryId,
  query,
  categories,
  maxTotal = 12,
}: BuildSuggestionsParams): ShoppingCatalogEntry[] {
  const pendingKeySet = new Set(
    activeItems
      .filter((item) => !item.checked && (!activeListId || resolveItemListId(item) === activeListId))
      .map((item) => `${item.categoryId}::${normalizeShoppingName(item.name)}`)
  );

  const validCatIds = new Set(categories.map((c) => c.id));
  const normQuery = normalizeShoppingName(query);

  const candidates = catalog.filter((entry) => {
    if (!entry.name || entry.usageCount <= 0) return false;
    if (selectedCategoryId !== 'all' && entry.categoryId !== selectedCategoryId) {
      return false;
    }
    if (validCatIds.size > 0 && !validCatIds.has(entry.categoryId)) {
      return false;
    }
    const key = `${entry.categoryId}::${normalizeShoppingName(entry.name)}`;
    if (pendingKeySet.has(key)) {
      return false;
    }
    if (normQuery) {
      const normEntry = normalizeShoppingName(entry.name);
      if (!normEntry.includes(normQuery)) {
        return false;
      }
    }
    return true;
  });

  const sorted = [...candidates].sort((a, b) => {
    if (normQuery) {
      const aStarts = normalizeShoppingName(a.name).startsWith(normQuery) ? 1 : 0;
      const bStarts = normalizeShoppingName(b.name).startsWith(normQuery) ? 1 : 0;
      if (aStarts !== bStarts) return bStarts - aStarts;
    }
    if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
    return b.lastAddedAt.localeCompare(a.lastAddedAt);
  });

  if (selectedCategoryId !== 'all' || normQuery) {
    return sorted.slice(0, maxTotal);
  }

  const picked: ShoppingCatalogEntry[] = [];
  const pickedIds = new Set<string>();
  const perCategoryLimit = 3;

  for (const cat of categories) {
    const catTop = sorted
      .filter((entry) => entry.categoryId === cat.id && !pickedIds.has(entry.id))
      .slice(0, perCategoryLimit);
    for (const entry of catTop) {
      picked.push(entry);
      pickedIds.add(entry.id);
    }
  }

  for (const entry of sorted) {
    if (picked.length >= maxTotal) break;
    if (!pickedIds.has(entry.id)) {
      picked.push(entry);
      pickedIds.add(entry.id);
    }
  }

  return picked
    .sort((a, b) => {
      if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
      return b.lastAddedAt.localeCompare(a.lastAddedAt);
    })
    .slice(0, maxTotal);
}

export interface GroupedShoppingSection {
  category: ShoppingCategory;
  items: ShoppingItem[];
}

export function groupPendingItemsByCategory(
  items: ShoppingItem[],
  categories: ShoppingCategory[],
  selectedCategoryId: string | 'all',
  activeListId?: string
): GroupedShoppingSection[] {
  const pending = items.filter((item) => {
    if (item.checked) return false;
    if (activeListId && resolveItemListId(item) !== activeListId) {
      return false;
    }
    if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) {
      return false;
    }
    return true;
  });

  const byCat = new Map<string, ShoppingItem[]>();
  for (const item of pending) {
    const list = byCat.get(item.categoryId) || [];
    list.push(item);
    byCat.set(item.categoryId, list);
  }

  const sortItems = (list: ShoppingItem[]) =>
    [...list].sort((a, b) => b.clientCreatedAt.localeCompare(a.clientCreatedAt));

  const sections: GroupedShoppingSection[] = [];
  const seenCatIds = new Set<string>();

  for (const cat of categories) {
    const list = byCat.get(cat.id);
    if (list && list.length > 0) {
      sections.push({ category: cat, items: sortItems(list) });
      seenCatIds.add(cat.id);
    }
  }

  for (const [catId, list] of byCat.entries()) {
    if (!seenCatIds.has(catId) && list.length > 0) {
      const sample = list[0];
      sections.push({
        category: {
          id: catId,
          ownerUid: sample.ownerUid,
          coupleId: sample.coupleId,
          name: sample.categoryName || 'Outros',
          isShared: sample.isShared,
          isDefault: false,
          sortOrder: 999,
          clientCreatedAt: sample.clientCreatedAt,
          clientUpdatedAt: sample.clientUpdatedAt,
        },
        items: sortItems(list),
      });
    }
  }

  return sections;
}

export function buildSandboxShoppingSeed(uid: string): {
  lists: ShoppingList[];
  categories: ShoppingCategory[];
  items: ShoppingItem[];
  catalog: ShoppingCatalogEntry[];
} {
  const now = new Date();
  const iso = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const safeUid = sanitizeFirestoreId(uid, 'sandbox_test_user');
  const coupleId = 'couple_sandbox_casal';
  const defaultLists = createDefaultShoppingLists(safeUid, coupleId, iso(300));
  const extraList: ShoppingList = {
    id: 'lst_casal_fds_demo',
    ownerUid: safeUid,
    coupleId,
    name: 'Fim de semana / Churrasco',
    isShared: true,
    isDefault: false,
    sortOrder: 30,
    archived: false,
    clientCreatedAt: iso(250),
    clientUpdatedAt: iso(250),
  };
  const lists = [...defaultLists, extraList];
  const listMap = new Map(lists.map((l) => [l.id, l]));
  const categories = createDefaultShoppingCategories(safeUid, coupleId, iso(300));
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const mkItem = (
    id: string,
    name: string,
    categoryId: string,
    checked: boolean,
    minutesAgo: number,
    listId?: string
  ): ShoppingItem => {
    const cat = catMap.get(categoryId)!;
    const resolvedListId = listId || (cat.isShared ? extraList.id : DEFAULT_PRIVATE_LIST_ID);
    const parentList = listMap.get(resolvedListId) || defaultLists[0];
    return {
      id,
      listId: parentList.id,
      ownerUid: safeUid,
      coupleId: parentList.isShared ? coupleId : '',
      name,
      normalizedName: normalizeShoppingName(name),
      categoryId: cat.id,
      categoryName: cat.name,
      isShared: parentList.isShared,
      checked,
      checkedByUid: checked ? safeUid : '',
      checkedAt: checked ? iso(Math.max(1, minutesAgo - 5)) : '',
      addedByUid: safeUid,
      addedByName: 'Modo de Teste (Sandbox)',
      clientCreatedAt: iso(minutesAgo),
      clientUpdatedAt: iso(minutesAgo),
    };
  };

  const items: ShoppingItem[] = [
    mkItem('shp_demo_1', 'Café em grãos', 'cat_mercado', false, 50, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_2', 'Leite integral', 'cat_mercado', false, 45, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_3', 'Bananas prata', 'cat_feira', false, 35, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_4', 'Tomate italiano', 'cat_feira', false, 30, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_5', 'Detergente neutro', 'cat_casa', false, 25, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_6', 'Protetor solar facial', 'cat_farmacia', false, 20, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_7', 'Pão de fermentação natural', 'cat_mercado', true, 120, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_8', 'Papel toalha', 'cat_casa', true, 90, DEFAULT_PRIVATE_LIST_ID),
    mkItem('shp_demo_9', 'Carvão vegetal', 'cat_casa', false, 15, extraList.id),
    mkItem('shp_demo_10', 'Limão tahiti', 'cat_feira', false, 12, extraList.id),
  ];

  const mkCatalog = (
    name: string,
    categoryId: string,
    usageCount: number,
    minutesAgo: number
  ): ShoppingCatalogEntry => {
    const cat = catMap.get(categoryId)!;
    const normalizedName = normalizeShoppingName(name);
    return {
      id: buildShoppingCatalogId(cat.id, normalizedName),
      ownerUid: safeUid,
      coupleId: cat.isShared ? coupleId : '',
      name,
      normalizedName,
      categoryId: cat.id,
      categoryName: cat.name,
      isShared: cat.isShared,
      usageCount,
      lastAddedAt: iso(minutesAgo),
      clientCreatedAt: iso(minutesAgo + 200),
      clientUpdatedAt: iso(minutesAgo),
    };
  };

  const catalog: ShoppingCatalogEntry[] = [
    mkCatalog('Arroz integral', 'cat_mercado', 9, 180),
    mkCatalog('Azeite extra virgem', 'cat_mercado', 7, 240),
    mkCatalog('Iogurte natural', 'cat_mercado', 6, 320),
    mkCatalog('Ovos caipiras', 'cat_feira', 11, 150),
    mkCatalog('Limão tahiti', 'cat_feira', 8, 210),
    mkCatalog('Abacate', 'cat_feira', 5, 360),
    mkCatalog('Sabão líquido', 'cat_casa', 6, 400),
    mkCatalog('Saco de lixo 50L', 'cat_casa', 5, 420),
    mkCatalog('Fio dental', 'cat_farmacia', 7, 290),
    mkCatalog('Vitamina D', 'cat_farmacia', 4, 500),
    mkCatalog('Caderno de anotações', 'cat_pessoal', 3, 600),
    mkCatalog('Pilha AA', 'cat_outros', 3, 700),
  ];

  return { lists, categories, items, catalog };
}
