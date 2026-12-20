import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_CONFIGURED,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';

const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const DATE_RX = /^\d{4}-\d{2}-\d{2}$/;
const QUERY_LIMIT = 200;
const SANDBOX_PREFIX = 'anotai_space_mod_v1_';
const SANDBOX_EVENT = 'anotai:space-module-changed';

export interface SpaceShoppingListDoc {
  id: string;
  spaceId: string;
  name: string;
  sortOrder: number;
  archived: boolean;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceShoppingCategoryDoc {
  id: string;
  spaceId: string;
  name: string;
  sortOrder: number;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceShoppingItemDoc {
  id: string;
  spaceId: string;
  listId: string;
  name: string;
  categoryId: string;
  categoryName: string;
  checked: boolean;
  addedByUid: string;
  addedByName: string;
  checkedByUid: string | null;
  checkedByName: string | null;
  checkedAt: string | null;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceHabitLogDoc {
  id: string;
  spaceId: string;
  habitId: string;
  date: string;
  uid: string;
  displayName: string;
  completed: boolean;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceProjectDoc {
  id: string;
  spaceId: string;
  name: string;
  purpose: string;
  status: string;
  nextAction: string;
  targetDate: string | null;
  fronts: string[];
  notes: string;
  tasks: Array<{ id: string; title: string; done: boolean }>;
  createdByName: string;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceRecipeDoc {
  id: string;
  spaceId: string;
  title: string;
  category: string;
  prepTime: string;
  servings: string;
  ingredients: Array<{ id: string; name: string; quantity: string; unit: string; rawText: string }>;
  steps: string[];
  notes: string;
  createdByName: string;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceMealPlanDoc {
  id: string;
  spaceId: string;
  weekKey: string;
  days: Record<string, Array<{ id: string; mealType: string; kind: string; recipeId: string; title: string; note: string; updatedAt: string }>>;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface SpaceHabitDoc {
  id: string;
  spaceId: string;
  name: string;
  description: string;
  cadence: string;
  targetPerWeek: number;
  daysOfWeek: number[];
  preferredPeriod: 'manha' | 'tarde' | 'noite' | 'qualquer';
  paused: boolean;
  archived: boolean;
  createdByName: string;
  createdBy: string;
  deletedAt: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

function sanitizeId(raw: string, prefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  return cleaned && VALID_ID_RX.test(cleaned)
    ? cleaned
    : `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function buildSpaceDocId(prefix: string): string {
  return sanitizeId(`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, prefix);
}

function canCloud(uid: string, spaceId: string, isTestMode: boolean, requireVerified = false): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid) || !spaceId || !VALID_ID_RX.test(spaceId)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

function readSandbox<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${SANDBOX_PREFIX}${key}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeSandbox<T>(key: string, rows: T[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${SANDBOX_PREFIX}${key}`, JSON.stringify(rows));
    window.dispatchEvent(new CustomEvent(SANDBOX_EVENT, { detail: { key } }));
  } catch {
    // ignore quota errors
  }
}

function subscribeSandbox<T extends { deletedAt: number | null }>(
  key: string,
  onData: (rows: T[]) => void
): Unsubscribe {
  const emit = () => onData(readSandbox<T>(key).filter((r) => r.deletedAt === null));
  emit();
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ key?: string }>).detail;
    if (!detail?.key || detail.key === key) emit();
  };
  window.addEventListener(SANDBOX_EVENT, handler);
  return () => window.removeEventListener(SANDBOX_EVENT, handler);
}

function subscribeCloudCollection<T extends { id: string; deletedAt: number | null }>(params: {
  pathSegments: string[];
  pathLabel: string;
  uid: string;
  spaceId: string;
  isTestMode: boolean;
  sandboxKey: string;
  onData: (rows: T[]) => void;
}): Unsubscribe {
  const { pathSegments, pathLabel, uid, spaceId, isTestMode, sandboxKey, onData } = params;
  if (!uid || !spaceId) {
    onData([]);
    return () => {};
  }
  if (isTestMode || !FIREBASE_CONFIGURED) {
    return subscribeSandbox<T>(sandboxKey, onData);
  }
  if (!auth.currentUser || auth.currentUser.uid !== uid || !VALID_ID_RX.test(spaceId)) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, pathSegments[0], ...pathSegments.slice(1)),
    limit(QUERY_LIMIT)
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => ({ ...(d.data() as T), id: d.id }))
        .filter((r) => r.deletedAt === null);
      onData(rows);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, pathLabel);
      } catch (wrapped) {
        console.warn(`[SpaceSync] Erro em ${pathLabel}:`, wrapped);
      }
    }
  );
}

async function upsertCloudDoc<T extends { id: string; spaceId: string; createdBy: string; deletedAt: number | null; clientCreatedAt: string; clientUpdatedAt: string }>(params: {
  pathSegments: string[];
  pathLabel: string;
  uid: string;
  isTestMode: boolean;
  sandboxKey: string;
  payload: T;
  mutableKeys: Array<keyof T>;
}): Promise<void> {
  const { pathSegments, pathLabel, uid, isTestMode, sandboxKey, payload, mutableKeys } = params;
  if (isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandbox<T>(sandboxKey);
    const idx = existing.findIndex((r) => r.id === payload.id);
    const next = idx >= 0 ? existing.map((r) => (r.id === payload.id ? { ...r, ...payload } : r)) : [payload, ...existing];
    writeSandbox(sandboxKey, next);
    return;
  }
  if (!canCloud(uid, payload.spaceId, isTestMode, true)) {
    throw new Error('Verifique sua conta Google e conexão para sincronizar com o grupo.');
  }
  const ref = doc(db, pathSegments[0], ...pathSegments.slice(1));
  try {
    const snap = await getDoc(ref);
    const mutable: Record<string, unknown> = {
      deletedAt: payload.deletedAt,
      clientUpdatedAt: payload.clientUpdatedAt,
      updatedAt: serverTimestamp(),
    };
    for (const k of mutableKeys) {
      mutable[String(k)] = payload[k];
    }
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        ...mutable,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, mutable);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, pathLabel);
  }
}

async function softDeleteCloudDoc<T extends { id: string; deletedAt: number | null; clientUpdatedAt: string }>(params: {
  pathSegments: string[];
  pathLabel: string;
  uid: string;
  spaceId: string;
  docId: string;
  isTestMode: boolean;
  sandboxKey: string;
}): Promise<void> {
  const { pathSegments, pathLabel, uid, spaceId, docId, isTestMode, sandboxKey } = params;
  const deletedAt = Date.now();
  const nowIso = new Date(deletedAt).toISOString();
  if (isTestMode || !FIREBASE_CONFIGURED) {
    const existing = readSandbox<T>(sandboxKey);
    writeSandbox(
      sandboxKey,
      existing.map((r) => (r.id === docId ? { ...r, deletedAt, clientUpdatedAt: nowIso } : r))
    );
    return;
  }
  if (!canCloud(uid, spaceId, isTestMode, true)) return;
  try {
    await updateDoc(doc(db, pathSegments[0], ...pathSegments.slice(1)), {
      deletedAt,
      clientUpdatedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, pathLabel);
  }
}

// =========================================================================
// SHOPPING LISTS, CATEGORIES & ITEMS IN FRIENDS / GROUPS
// =========================================================================

export function subscribeSpaceShoppingLists(
  spaceId: string,
  uid: string,
  isTestMode: boolean,
  onData: (rows: SpaceShoppingListDoc[]) => void
): Unsubscribe {
  return subscribeCloudCollection<SpaceShoppingListDoc>({
    pathSegments: ['shared_spaces', spaceId, 'shopping_lists'],
    pathLabel: `shared_spaces/${spaceId}/shopping_lists`,
    uid,
    spaceId,
    isTestMode,
    sandboxKey: `shp_lists_${spaceId}`,
    onData: (rows) => onData([...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt-BR'))),
  });
}

export async function upsertSpaceShoppingList(
  spaceId: string,
  uid: string,
  isTestMode: boolean,
  list: { id?: string; name: string; sortOrder?: number; archived?: boolean }
): Promise<SpaceShoppingListDoc> {
  const nowIso = new Date().toISOString();
  const id = list.id ? sanitizeId(list.id, 'lst') : buildSpaceDocId('lst');
  const payload: SpaceShoppingListDoc = {
    id,
    spaceId,
    name: list.name.trim().slice(0, 160),
    sortOrder: list.sortOrder ?? 100,
    archived: Boolean(list.archived),
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'shopping_lists', id],
    pathLabel: `shared_spaces/${spaceId}/shopping_lists/${id}`,
    uid,
    isTestMode,
    sandboxKey: `shp_lists_${spaceId}`,
    payload,
    mutableKeys: ['name', 'sortOrder', 'archived'],
  });
  return payload;
}

export async function softDeleteSpaceShoppingList(
  spaceId: string,
  uid: string,
  listId: string,
  isTestMode: boolean
): Promise<void> {
  await softDeleteCloudDoc<SpaceShoppingListDoc>({
    pathSegments: ['shared_spaces', spaceId, 'shopping_lists', listId],
    pathLabel: `shared_spaces/${spaceId}/shopping_lists/${listId}`,
    uid,
    spaceId,
    docId: listId,
    isTestMode,
    sandboxKey: `shp_lists_${spaceId}`,
  });
}

export function subscribeSpaceShoppingCategories(
  spaceId: string,
  uid: string,
  isTestMode: boolean,
  onData: (rows: SpaceShoppingCategoryDoc[]) => void
): Unsubscribe {
  return subscribeCloudCollection<SpaceShoppingCategoryDoc>({
    pathSegments: ['shared_spaces', spaceId, 'shopping_categories'],
    pathLabel: `shared_spaces/${spaceId}/shopping_categories`,
    uid,
    spaceId,
    isTestMode,
    sandboxKey: `shp_cats_${spaceId}`,
    onData: (rows) => onData([...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt-BR'))),
  });
}

export async function upsertSpaceShoppingCategory(
  spaceId: string,
  uid: string,
  isTestMode: boolean,
  cat: { id?: string; name: string; sortOrder?: number }
): Promise<SpaceShoppingCategoryDoc> {
  const nowIso = new Date().toISOString();
  const id = cat.id ? sanitizeId(cat.id, 'cat') : buildSpaceDocId('cat');
  const payload: SpaceShoppingCategoryDoc = {
    id,
    spaceId,
    name: cat.name.trim().slice(0, 160),
    sortOrder: cat.sortOrder ?? 100,
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'shopping_categories', id],
    pathLabel: `shared_spaces/${spaceId}/shopping_categories/${id}`,
    uid,
    isTestMode,
    sandboxKey: `shp_cats_${spaceId}`,
    payload,
    mutableKeys: ['name', 'sortOrder'],
  });
  return payload;
}

export function subscribeSpaceShoppingItems(
  spaceId: string,
  listId: string,
  uid: string,
  isTestMode: boolean,
  onData: (rows: SpaceShoppingItemDoc[]) => void
): Unsubscribe {
  return subscribeCloudCollection<SpaceShoppingItemDoc>({
    pathSegments: ['shared_spaces', spaceId, 'shopping_lists', listId, 'items'],
    pathLabel: `shared_spaces/${spaceId}/shopping_lists/${listId}/items`,
    uid,
    spaceId,
    isTestMode,
    sandboxKey: `shp_items_${spaceId}_${listId}`,
    onData: (rows) =>
      onData(
        [...rows].sort(
          (a, b) => Number(a.checked) - Number(b.checked) || b.clientUpdatedAt.localeCompare(a.clientUpdatedAt)
        )
      ),
  });
}

export async function upsertSpaceShoppingItem(params: {
  spaceId: string;
  listId: string;
  uid: string;
  displayName: string;
  isTestMode: boolean;
  item: {
    id?: string;
    name: string;
    categoryId: string;
    categoryName: string;
    checked?: boolean;
    checkedByUid?: string | null;
    checkedByName?: string | null;
    checkedAt?: string | null;
  };
}): Promise<SpaceShoppingItemDoc> {
  const { spaceId, listId, uid, displayName, isTestMode, item } = params;
  const nowIso = new Date().toISOString();
  const id = item.id ? sanitizeId(item.id, 'itm') : buildSpaceDocId('itm');
  const payload: SpaceShoppingItemDoc = {
    id,
    spaceId,
    listId,
    name: item.name.trim().slice(0, 160),
    categoryId: sanitizeId(item.categoryId || 'geral', 'cat'),
    categoryName: (item.categoryName || 'Geral').trim().slice(0, 80),
    checked: Boolean(item.checked),
    addedByUid: uid,
    addedByName: (displayName || 'Você').slice(0, 120),
    checkedByUid: item.checkedByUid ?? null,
    checkedByName: item.checkedByName ?? null,
    checkedAt: item.checkedAt ?? null,
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'shopping_lists', listId, 'items', id],
    pathLabel: `shared_spaces/${spaceId}/shopping_lists/${listId}/items/${id}`,
    uid,
    isTestMode,
    sandboxKey: `shp_items_${spaceId}_${listId}`,
    payload,
    mutableKeys: ['name', 'categoryId', 'categoryName', 'checked', 'checkedByUid', 'checkedByName', 'checkedAt'],
  });
  return payload;
}

export async function softDeleteSpaceShoppingItem(
  spaceId: string,
  listId: string,
  uid: string,
  itemId: string,
  isTestMode: boolean
): Promise<void> {
  await softDeleteCloudDoc<SpaceShoppingItemDoc>({
    pathSegments: ['shared_spaces', spaceId, 'shopping_lists', listId, 'items', itemId],
    pathLabel: `shared_spaces/${spaceId}/shopping_lists/${listId}/items/${itemId}`,
    uid,
    spaceId,
    docId: itemId,
    isTestMode,
    sandboxKey: `shp_items_${spaceId}_${listId}`,
  });
}

// =========================================================================
// SHARED PROJECTS
// =========================================================================

export async function upsertSpaceProject(params: {
  spaceId: string;
  uid: string;
  displayName: string;
  isTestMode: boolean;
  project: {
    id: string;
    name: string;
    purpose: string;
    status: string;
    nextAction: string;
    targetDate?: string | null;
    fronts: string[];
    notes?: string;
    tasks?: Array<{ id: string; title: string; done: boolean }>;
  };
}): Promise<void> {
  const { spaceId, uid, displayName, isTestMode, project } = params;
  const nowIso = new Date().toISOString();
  const id = sanitizeId(project.id, 'prj');
  const payload: SpaceProjectDoc = {
    id,
    spaceId,
    name: project.name.trim().slice(0, 160),
    purpose: (project.purpose || '').trim().slice(0, 2000),
    status: (project.status || 'ativo').slice(0, 40),
    nextAction: (project.nextAction || '').trim().slice(0, 500),
    targetDate: project.targetDate || null,
    fronts: (project.fronts || []).slice(0, 30),
    notes: (project.notes || '').slice(0, 10000),
    tasks: (project.tasks || []).slice(0, 100),
    createdByName: (displayName || 'Você').slice(0, 120),
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'projects', id],
    pathLabel: `shared_spaces/${spaceId}/projects/${id}`,
    uid,
    isTestMode,
    sandboxKey: `prj_${spaceId}`,
    payload,
    mutableKeys: ['name', 'purpose', 'status', 'nextAction', 'targetDate', 'fronts', 'notes', 'tasks'],
  });
}

// =========================================================================
// SHARED RECIPES & MEAL PLANS
// =========================================================================

export async function upsertSpaceRecipe(params: {
  spaceId: string;
  uid: string;
  displayName: string;
  isTestMode: boolean;
  recipe: {
    id: string;
    title: string;
    category: string;
    prepTime: string;
    servings: string;
    ingredients: Array<{ id: string; name: string; quantity: string; unit: string; rawText: string }>;
    steps: string[];
    notes: string;
  };
}): Promise<void> {
  const { spaceId, uid, displayName, isTestMode, recipe } = params;
  const nowIso = new Date().toISOString();
  const id = sanitizeId(recipe.id, 'rcp');
  const payload: SpaceRecipeDoc = {
    id,
    spaceId,
    title: recipe.title.trim().slice(0, 160),
    category: (recipe.category || 'Outro').slice(0, 80),
    prepTime: (recipe.prepTime || '').slice(0, 60),
    servings: (recipe.servings || '').slice(0, 60),
    ingredients: (recipe.ingredients || []).slice(0, 100),
    steps: (recipe.steps || []).slice(0, 100),
    notes: (recipe.notes || '').slice(0, 2000),
    createdByName: (displayName || 'Você').slice(0, 120),
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'recipes', id],
    pathLabel: `shared_spaces/${spaceId}/recipes/${id}`,
    uid,
    isTestMode,
    sandboxKey: `rcp_${spaceId}`,
    payload,
    mutableKeys: ['title', 'category', 'prepTime', 'servings', 'ingredients', 'steps', 'notes'],
  });
}

export async function upsertSpaceMealPlan(params: {
  spaceId: string;
  weekKey: string;
  uid: string;
  isTestMode: boolean;
  days: SpaceMealPlanDoc['days'];
}): Promise<void> {
  const { spaceId, weekKey, uid, isTestMode, days } = params;
  const nowIso = new Date().toISOString();
  const id = sanitizeId(weekKey, 'wk');
  const payload: SpaceMealPlanDoc = {
    id,
    spaceId,
    weekKey: id,
    days,
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'meal_plans', id],
    pathLabel: `shared_spaces/${spaceId}/meal_plans/${id}`,
    uid,
    isTestMode,
    sandboxKey: `meal_${spaceId}`,
    payload,
    mutableKeys: ['days'],
  });
}

// =========================================================================
// SHARED HABITS & DAILY MEMBER COMPLETION LOGS
// =========================================================================

export async function upsertSpaceHabit(params: {
  spaceId: string;
  uid: string;
  displayName: string;
  isTestMode: boolean;
  habit: {
    id: string;
    name: string;
    description: string;
    cadence: string;
    targetPerWeek: number;
    daysOfWeek?: number[];
    preferredPeriod: 'manha' | 'tarde' | 'noite' | 'qualquer';
    paused: boolean;
    archived: boolean;
  };
}): Promise<void> {
  const { spaceId, uid, displayName, isTestMode, habit } = params;
  const nowIso = new Date().toISOString();
  const id = sanitizeId(habit.id, 'hab');
  const payload: SpaceHabitDoc = {
    id,
    spaceId,
    name: habit.name.trim().slice(0, 160),
    description: (habit.description || '').slice(0, 1000),
    cadence: (habit.cadence || 'diario').slice(0, 40),
    targetPerWeek: Math.max(1, Math.min(7, habit.targetPerWeek || 7)),
    daysOfWeek: (habit.daysOfWeek || []).slice(0, 7),
    preferredPeriod: habit.preferredPeriod,
    paused: Boolean(habit.paused),
    archived: Boolean(habit.archived),
    createdByName: (displayName || 'Você').slice(0, 120),
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'habits', id],
    pathLabel: `shared_spaces/${spaceId}/habits/${id}`,
    uid,
    isTestMode,
    sandboxKey: `hab_${spaceId}`,
    payload,
    mutableKeys: ['name', 'description', 'cadence', 'targetPerWeek', 'daysOfWeek', 'preferredPeriod', 'paused', 'archived'],
  });
}

export async function toggleSpaceHabitLog(params: {
  spaceId: string;
  habitId: string;
  date: string;
  uid: string;
  displayName: string;
  completed: boolean;
  isTestMode: boolean;
}): Promise<void> {
  const { spaceId, habitId, date, uid, displayName, completed, isTestMode } = params;
  if (!DATE_RX.test(date)) return;
  const nowIso = new Date().toISOString();
  const logId = sanitizeId(`${date}_${uid}`, 'log');
  const payload: SpaceHabitLogDoc = {
    id: logId,
    spaceId,
    habitId,
    date,
    uid,
    displayName: (displayName || 'Você').slice(0, 120),
    completed,
    createdBy: uid,
    deletedAt: null,
    clientCreatedAt: nowIso,
    clientUpdatedAt: nowIso,
  };
  await upsertCloudDoc({
    pathSegments: ['shared_spaces', spaceId, 'habits', habitId, 'logs', logId],
    pathLabel: `shared_spaces/${spaceId}/habits/${habitId}/logs/${logId}`,
    uid,
    isTestMode,
    sandboxKey: `hablog_${spaceId}_${habitId}`,
    payload,
    mutableKeys: ['completed', 'displayName'],
  });
}

export function subscribeSpaceHabitLogs(
  spaceId: string,
  habitId: string,
  uid: string,
  isTestMode: boolean,
  onData: (rows: SpaceHabitLogDoc[]) => void
): Unsubscribe {
  return subscribeCloudCollection<SpaceHabitLogDoc>({
    pathSegments: ['shared_spaces', spaceId, 'habits', habitId, 'logs'],
    pathLabel: `shared_spaces/${spaceId}/habits/${habitId}/logs`,
    uid,
    spaceId,
    isTestMode,
    sandboxKey: `hablog_${spaceId}_${habitId}`,
    onData,
  });
}
