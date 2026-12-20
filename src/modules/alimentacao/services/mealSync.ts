import {
  collection,
  deleteDoc,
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
} from '../../../lib/firebase';
import {
  upsertShoppingCatalogCloud,
  upsertShoppingItemCloud,
} from '../../financeiro/services/shoppingSync';
import { ShoppingIdbStore } from '../../financeiro/storage/shoppingIdbStore';
import type { PartnerLink } from '../../financeiro/types/finance';
import type {
  ShoppingCatalogEntry,
  ShoppingCategory,
  ShoppingItem,
  ShoppingPendingOp,
} from '../../financeiro/types/shopping';
import {
  DEFAULT_PRIVATE_LIST_ID,
  DEFAULT_SHARED_LIST_ID,
  buildShoppingCatalogId,
  buildShoppingItemId,
  cleanDisplayShoppingName,
  normalizeShoppingName,
} from '../../financeiro/utils/shoppingHelpers';
import { isSafeUrl } from '../../../utils/domain';
import { MealIdbStore } from '../storage/mealIdbStore';
import type {
  MealRecipe,
  MealRecipeIngredient,
  MealSlotEntry,
  MealType,
  WeeklyMealPlan,
} from '../types/mealPlan';
import { MEAL_TYPE_ORDER } from '../types/mealPlan';
import {
  buildRecipeId,
  cleanMealText,
  parseIngredientsMultiline,
  sanitizeMealId,
} from '../utils/mealHelpers';

const MEAL_RECIPES_LIMIT = 200;
const MEAL_PLANS_LIMIT = 60;
const VALID_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;

function canUseMealFirestore(
  uid: string,
  isTestMode: boolean,
  requireVerified = false
): boolean {
  if (isTestMode || !FIREBASE_CONFIGURED) return false;
  if (!uid || !VALID_ID_RX.test(uid)) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (requireVerified && !auth.currentUser.emailVerified) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

function mapIngredientRaw(raw: unknown, idx: number): MealRecipeIngredient | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = cleanMealText(obj.name || obj.rawText, 140);
  if (!name) return null;
  const rawText = cleanMealText(obj.rawText || name, 180);
  return {
    id: sanitizeMealId(String(obj.id || `ing_${idx + 1}`), 'ing'),
    name,
    quantity: cleanMealText(obj.quantity, 30),
    unit: cleanMealText(obj.unit, 40),
    rawText,
  };
}

function mapRecipeDoc(
  docId: string,
  data: Record<string, unknown>,
  coupleId: string
): MealRecipe | null {
  const title = cleanMealText(data.title, 200);
  if (!title) return null;
  const rawIngredients = Array.isArray(data.ingredients) ? data.ingredients : [];
  const ingredients = rawIngredients
    .map((item, idx) => mapIngredientRaw(item, idx))
    .filter((x): x is MealRecipeIngredient => x !== null)
    .slice(0, 80);
  const steps = Array.isArray(data.steps)
    ? data.steps
        .filter((s): s is string => typeof s === 'string')
        .map((s) => cleanMealText(s, 600))
        .filter(Boolean)
        .slice(0, 60)
    : [];

  return {
    id: sanitizeMealId(String(data.id || docId), 'rec'),
    ownerUid: String(data.ownerUid || ''),
    coupleId: String(data.coupleId || coupleId),
    createdByName: cleanMealText(data.createdByName || 'Usuário', 120) || 'Usuário',
    title,
    category: cleanMealText(data.category || 'Almoço / Jantar', 60) || 'Almoço / Jantar',
    prepTime: cleanMealText(data.prepTime, 60),
    servings: cleanMealText(data.servings, 60),
    ingredients,
    steps,
    notes: String(data.notes || '').trim().slice(0, 2000),
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
  };
}

function mapSlotRaw(raw: unknown): MealSlotEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const mealType = (MEAL_TYPE_ORDER as ReadonlyArray<string>).includes(String(obj.mealType))
    ? (String(obj.mealType) as MealType)
    : 'almoco';
  const kind = obj.kind === 'recipe' ? 'recipe' : 'note';
  const title = cleanMealText(obj.title, 200);
  if (!title) return null;
  return {
    id: sanitizeMealId(String(obj.id || ''), 'slot'),
    mealType,
    kind,
    recipeId: kind === 'recipe' ? sanitizeMealId(String(obj.recipeId || ''), 'rec') : '',
    title,
    note: cleanMealText(obj.note, 300),
    updatedAt: String(obj.updatedAt || new Date().toISOString()).slice(0, 40),
  };
}

function mapMealPlanDoc(
  docId: string,
  data: Record<string, unknown>,
  coupleId: string
): WeeklyMealPlan | null {
  const weekKey = String(data.weekKey || docId).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) return null;
  const rawDays = data.days && typeof data.days === 'object' ? (data.days as Record<string, unknown>) : {};
  const days: Record<string, MealSlotEntry[]> = {};
  for (const [ymd, slotsRaw] of Object.entries(rawDays).slice(0, 7)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || !Array.isArray(slotsRaw)) continue;
    const mapped = slotsRaw
      .map(mapSlotRaw)
      .filter((s): s is MealSlotEntry => s !== null)
      .slice(0, 20);
    if (mapped.length > 0) {
      days[ymd] = mapped;
    }
  }

  return {
    id: weekKey,
    weekKey,
    ownerUid: String(data.ownerUid || ''),
    coupleId: String(data.coupleId || coupleId),
    days,
    clientCreatedAt: String(data.clientCreatedAt || new Date().toISOString()),
    clientUpdatedAt: String(data.clientUpdatedAt || new Date().toISOString()),
  };
}

export async function fetchPartnerLinkHint(
  uid: string,
  isTestMode: boolean
): Promise<PartnerLink | null> {
  if (!canUseMealFirestore(uid, isTestMode, false)) return null;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'financeiro', 'settings', 'configs', 'partner'));
    if (!snap.exists()) return null;
    const payload = snap.data()?.payload as PartnerLink | undefined;
    if (payload && typeof payload === 'object' && payload.partnerUid) {
      return payload;
    }
    return null;
  } catch {
    return null;
  }
}

export function subscribeCoupleRecipes(
  uid: string,
  coupleId: string,
  isTestMode: boolean,
  onRecipes: (recipes: MealRecipe[]) => void
): Unsubscribe {
  if (!coupleId || !VALID_ID_RX.test(coupleId)) return () => {};
  if (!canUseMealFirestore(uid, isTestMode, false)) return () => {};

  const path = `shared_finances/${coupleId}/recipes`;
  return onSnapshot(
    query(collection(db, 'shared_finances', coupleId, 'recipes'), limit(MEAL_RECIPES_LIMIT)),
    (snap) => {
      const list: MealRecipe[] = [];
      snap.forEach((d) => {
        const parsed = mapRecipeDoc(d.id, d.data() as Record<string, unknown>, coupleId);
        if (parsed) list.push(parsed);
      });
      list.sort((a, b) => b.clientUpdatedAt.localeCompare(a.clientUpdatedAt));
      onRecipes(list);
    },
    (err) => {
      console.warn(`Listener ${path} falhou:`, err);
    }
  );
}

export function subscribeCoupleMealPlans(
  uid: string,
  coupleId: string,
  isTestMode: boolean,
  onPlans: (plans: WeeklyMealPlan[]) => void
): Unsubscribe {
  if (!coupleId || !VALID_ID_RX.test(coupleId)) return () => {};
  if (!canUseMealFirestore(uid, isTestMode, false)) return () => {};

  const path = `shared_finances/${coupleId}/meal_plans`;
  return onSnapshot(
    query(collection(db, 'shared_finances', coupleId, 'meal_plans'), limit(MEAL_PLANS_LIMIT)),
    (snap) => {
      const list: WeeklyMealPlan[] = [];
      snap.forEach((d) => {
        const parsed = mapMealPlanDoc(d.id, d.data() as Record<string, unknown>, coupleId);
        if (parsed) list.push(parsed);
      });
      onPlans(list);
    },
    (err) => {
      console.warn(`Listener ${path} falhou:`, err);
    }
  );
}

export async function upsertRecipeCloud(
  uid: string,
  coupleId: string,
  recipe: MealRecipe,
  isTestMode: boolean
): Promise<void> {
  if (!canUseMealFirestore(uid, isTestMode, true) || !coupleId) return;
  const ref = doc(db, 'shared_finances', coupleId, 'recipes', recipe.id);
  const path = `shared_finances/${coupleId}/recipes/${recipe.id}`;

  const sanitizedIngredients = recipe.ingredients.slice(0, 80).map((ing, idx) => ({
    id: sanitizeMealId(ing.id || `ing_${idx + 1}`, 'ing'),
    name: cleanMealText(ing.name, 140),
    quantity: cleanMealText(ing.quantity, 30),
    unit: cleanMealText(ing.unit, 40),
    rawText: cleanMealText(ing.rawText || ing.name, 180),
  }));
  const sanitizedSteps = recipe.steps
    .map((s) => cleanMealText(s, 600))
    .filter(Boolean)
    .slice(0, 60);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: recipe.id,
        ownerUid: uid,
        coupleId,
        createdByName: cleanMealText(recipe.createdByName || 'Usuário', 120) || 'Usuário',
        title: cleanMealText(recipe.title, 200),
        category: cleanMealText(recipe.category || 'Almoço / Jantar', 60) || 'Almoço / Jantar',
        prepTime: cleanMealText(recipe.prepTime, 60),
        servings: cleanMealText(recipe.servings, 60),
        ingredients: sanitizedIngredients,
        steps: sanitizedSteps,
        notes: String(recipe.notes || '').trim().slice(0, 2000),
        clientCreatedAt: recipe.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: recipe.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: cleanMealText(recipe.title, 200),
        category: cleanMealText(recipe.category || 'Almoço / Jantar', 60) || 'Almoço / Jantar',
        prepTime: cleanMealText(recipe.prepTime, 60),
        servings: cleanMealText(recipe.servings, 60),
        ingredients: sanitizedIngredients,
        steps: sanitizedSteps,
        notes: String(recipe.notes || '').trim().slice(0, 2000),
        clientUpdatedAt: recipe.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteRecipeCloud(
  uid: string,
  coupleId: string,
  recipeId: string,
  isTestMode: boolean
): Promise<void> {
  if (!canUseMealFirestore(uid, isTestMode, true) || !coupleId) return;
  const path = `shared_finances/${coupleId}/recipes/${recipeId}`;
  try {
    await deleteDoc(doc(db, 'shared_finances', coupleId, 'recipes', recipeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertMealPlanCloud(
  uid: string,
  coupleId: string,
  plan: WeeklyMealPlan,
  isTestMode: boolean
): Promise<void> {
  if (!canUseMealFirestore(uid, isTestMode, true) || !coupleId) return;
  const ref = doc(db, 'shared_finances', coupleId, 'meal_plans', plan.weekKey);
  const path = `shared_finances/${coupleId}/meal_plans/${plan.weekKey}`;

  const cleanDays: Record<string, MealSlotEntry[]> = {};
  for (const [ymd, slots] of Object.entries(plan.days || {}).slice(0, 7)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || !Array.isArray(slots) || slots.length === 0) continue;
    cleanDays[ymd] = slots.slice(0, 20).map((s) => ({
      id: sanitizeMealId(s.id, 'slot'),
      mealType: s.mealType,
      kind: s.kind,
      recipeId: s.kind === 'recipe' ? sanitizeMealId(s.recipeId, 'rec') : '',
      title: cleanMealText(s.title, 200),
      note: cleanMealText(s.note, 300),
      updatedAt: String(s.updatedAt || new Date().toISOString()).slice(0, 40),
    }));
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: plan.weekKey,
        weekKey: plan.weekKey,
        ownerUid: uid,
        coupleId,
        days: cleanDays,
        clientCreatedAt: plan.clientCreatedAt.slice(0, 40),
        clientUpdatedAt: plan.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        days: cleanDays,
        clientUpdatedAt: plan.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteMealPlanCloud(
  uid: string,
  coupleId: string,
  weekKey: string,
  isTestMode: boolean
): Promise<void> {
  if (!canUseMealFirestore(uid, isTestMode, true) || !coupleId) return;
  const path = `shared_finances/${coupleId}/meal_plans/${weekKey}`;
  try {
    await deleteDoc(doc(db, 'shared_finances', coupleId, 'meal_plans', weekKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadShoppingContextForMealExport(
  uid: string,
  isTestMode: boolean
): Promise<{
  categories: ShoppingCategory[];
  items: ShoppingItem[];
}> {
  const store = new ShoppingIdbStore(uid, isTestMode);
  await store.open();
  const data = await store.loadAll();
  return {
    categories: data.categories,
    items: data.items,
  };
}

export async function sendIngredientsToShoppingList(params: {
  uid: string;
  displayName: string;
  isTestMode: boolean;
  coupleId: string;
  category: ShoppingCategory;
  ingredientNames: string[];
}): Promise<{ addedCount: number; reactivatedCount: number; skippedCount: number }> {
  const { uid, displayName, isTestMode, coupleId, category, ingredientNames } = params;
  const store = new ShoppingIdbStore(uid, isTestMode);
  await store.open();
  const current = await store.loadAll();
  const resolvedCoupleId = category.isShared
    ? coupleId || current.cachedCoupleId
    : '';

  const listId = category.isShared ? DEFAULT_SHARED_LIST_ID : DEFAULT_PRIVATE_LIST_ID;
  const pendingByNorm = new Map<string, ShoppingItem>();
  const checkedByNorm = new Map<string, ShoppingItem>();
  for (const item of current.items) {
    if (item.categoryId !== category.id) continue;
    const norm = normalizeShoppingName(item.name);
    if (!item.checked) {
      pendingByNorm.set(norm, item);
    } else if (!checkedByNorm.has(norm)) {
      checkedByNorm.set(norm, item);
    }
  }

  const catalogByNorm = new Map<string, ShoppingCatalogEntry>();
  for (const entry of current.catalog) {
    if (entry.categoryId === category.id) {
      catalogByNorm.set(normalizeShoppingName(entry.name), entry);
    }
  }

  let addedCount = 0;
  let reactivatedCount = 0;
  let skippedCount = 0;
  const pendingOps = [...current.pendingOps];

  const queueOp = (op: ShoppingPendingOp) => {
    const idx = pendingOps.findIndex((o) => o.opKey === op.opKey);
    if (idx >= 0) pendingOps[idx] = op;
    else pendingOps.push(op);
  };

  for (const rawName of ingredientNames) {
    const display = cleanDisplayShoppingName(rawName).slice(0, 160);
    const norm = normalizeShoppingName(display);
    if (!display || !norm) continue;

    if (pendingByNorm.has(norm)) {
      skippedCount += 1;
      continue;
    }

    const nowIso = new Date().toISOString();
    const existingChecked = checkedByNorm.get(norm);
    let targetItem: ShoppingItem;

    if (existingChecked) {
      targetItem = {
        ...existingChecked,
        name: display,
        normalizedName: norm,
        checked: false,
        checkedByUid: '',
        checkedAt: '',
        clientUpdatedAt: nowIso,
      };
      reactivatedCount += 1;
      checkedByNorm.delete(norm);
    } else {
      targetItem = {
        id: buildShoppingItemId(),
        listId,
        ownerUid: uid,
        coupleId: resolvedCoupleId,
        name: display,
        normalizedName: norm,
        categoryId: category.id,
        categoryName: category.name,
        isShared: category.isShared,
        checked: false,
        checkedByUid: '',
        checkedAt: '',
        addedByUid: uid,
        addedByName: cleanDisplayShoppingName(displayName || 'Usuário').slice(0, 120) || 'Usuário',
        clientCreatedAt: nowIso,
        clientUpdatedAt: nowIso,
      };
      addedCount += 1;
    }

    pendingByNorm.set(norm, targetItem);
    await store.saveItem(targetItem);

    // Update catalog frequency entry
    const prevCatalog = catalogByNorm.get(norm);
    const nextCatalog: ShoppingCatalogEntry = prevCatalog
      ? {
          ...prevCatalog,
          name: display,
          normalizedName: norm,
          usageCount: prevCatalog.usageCount + 1,
          lastAddedAt: nowIso,
          clientUpdatedAt: nowIso,
        }
      : {
          id: buildShoppingCatalogId(category.id, norm),
          ownerUid: uid,
          coupleId: resolvedCoupleId,
          name: display,
          normalizedName: norm,
          categoryId: category.id,
          categoryName: category.name,
          isShared: category.isShared,
          usageCount: 1,
          lastAddedAt: nowIso,
          clientCreatedAt: nowIso,
          clientUpdatedAt: nowIso,
        };
    catalogByNorm.set(norm, nextCatalog);
    await store.saveCatalogEntry(nextCatalog);

    const canSyncCloud =
      !isTestMode &&
      FIREBASE_CONFIGURED &&
      auth.currentUser?.uid === uid &&
      auth.currentUser.emailVerified &&
      (!category.isShared || Boolean(resolvedCoupleId)) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false);

    if (canSyncCloud) {
      try {
        await upsertShoppingItemCloud(uid, resolvedCoupleId, targetItem, isTestMode);
        await upsertShoppingCatalogCloud(uid, resolvedCoupleId, nextCatalog, isTestMode);
      } catch {
        queueOp({
          opKey: `item::${targetItem.id}`,
          entity: 'item',
          action: 'upsert',
          scope: category.isShared ? 'shared' : 'personal',
          docId: targetItem.id,
          listId,
          coupleId: resolvedCoupleId,
          queuedAt: nowIso,
        });
        queueOp({
          opKey: `catalog::${nextCatalog.id}`,
          entity: 'catalog',
          action: 'upsert',
          scope: category.isShared ? 'shared' : 'personal',
          docId: nextCatalog.id,
          coupleId: resolvedCoupleId,
          queuedAt: nowIso,
        });
      }
    } else if (!isTestMode) {
      queueOp({
        opKey: `item::${targetItem.id}`,
        entity: 'item',
        action: 'upsert',
        scope: category.isShared ? 'shared' : 'personal',
        docId: targetItem.id,
        listId,
        coupleId: resolvedCoupleId,
        queuedAt: nowIso,
      });
      queueOp({
        opKey: `catalog::${nextCatalog.id}`,
        entity: 'catalog',
        action: 'upsert',
        scope: category.isShared ? 'shared' : 'personal',
        docId: nextCatalog.id,
        coupleId: resolvedCoupleId,
        queuedAt: nowIso,
      });
    }
  }

  await store.savePendingOps(pendingOps);
  return { addedCount, reactivatedCount, skippedCount };
}

export async function saveInboxItemAsRecipe(params: {
  uid: string;
  displayName: string;
  isTestMode: boolean;
  item: {
    id: string;
    title?: string;
    content?: string;
    sourceUrl?: string;
  };
  coupleId?: string;
}): Promise<MealRecipe> {
  const { uid, displayName, isTestMode, item, coupleId } = params;
  const rawTitle = cleanMealText(item.title || '', 200);
  const rawContent = String(item.content || '').trim();
  const safeUrl = item.sourceUrl && isSafeUrl(item.sourceUrl) ? item.sourceUrl.trim() : '';

  const fallbackTitle =
    rawTitle ||
    cleanMealText(rawContent.split(/\r?\n/)[0] || '', 120) ||
    'Receita da Entrada';

  const notesParts: string[] = [];
  if (rawContent && rawContent !== fallbackTitle) {
    notesParts.push(rawContent);
  }
  if (safeUrl && !rawContent.includes(safeUrl)) {
    notesParts.push(`Fonte: ${safeUrl}`);
  }

  const parsedIngredients = parseIngredientsMultiline(rawContent);

  const nowIso = new Date().toISOString();
  const store = new MealIdbStore(uid, isTestMode);
  await store.open();

  try {
    const loaded = await store.loadAll();
    const resolvedCid = coupleId || loaded.cachedCoupleId || '';
    const newRecipe: MealRecipe = {
      id: buildRecipeId(),
      ownerUid: uid,
      coupleId: resolvedCid,
      createdByName: cleanMealText(displayName, 120) || 'Usuário',
      title: fallbackTitle,
      category: 'Almoço / Jantar',
      prepTime: '',
      servings: '',
      ingredients: parsedIngredients.length > 0 ? parsedIngredients : [],
      steps: [],
      notes: notesParts.join('\n\n').slice(0, 2000),
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    };

    await store.saveRecipe(newRecipe);

    const canSyncCloud =
      !isTestMode &&
      FIREBASE_CONFIGURED &&
      Boolean(resolvedCid) &&
      auth.currentUser?.uid === uid &&
      Boolean(auth.currentUser.emailVerified) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false);

    if (canSyncCloud) {
      try {
        await upsertRecipeCloud(uid, resolvedCid, newRecipe, isTestMode);
      } catch {
        const nextOps = [
          ...loaded.pendingOps.filter((o) => o.opKey !== `recipe::${newRecipe.id}`),
          {
            opKey: `recipe::${newRecipe.id}`,
            entity: 'recipe' as const,
            action: 'upsert' as const,
            docId: newRecipe.id,
            coupleId: resolvedCid,
            queuedAt: nowIso,
          },
        ];
        await store.savePendingOps(nextOps);
      }
    } else if (!isTestMode && resolvedCid) {
      const nextOps = [
        ...loaded.pendingOps.filter((o) => o.opKey !== `recipe::${newRecipe.id}`),
        {
          opKey: `recipe::${newRecipe.id}`,
          entity: 'recipe' as const,
          action: 'upsert' as const,
          docId: newRecipe.id,
          coupleId: resolvedCid,
          queuedAt: nowIso,
        },
      ];
      await store.savePendingOps(nextOps);
    }

    return newRecipe;
  } finally {
    store.close();
  }
}

