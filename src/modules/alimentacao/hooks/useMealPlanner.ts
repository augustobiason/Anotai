import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { auth, FIREBASE_CONFIGURED } from '../../../lib/firebase';
import {
  resolveCoupleSpaceForShopping,
  subscribeCoupleSpaceForShopping,
} from '../../financeiro/services/shoppingSync';
import type { PartnerLink } from '../../financeiro/types/finance';
import type { ShoppingCategory, ShoppingItem } from '../../financeiro/types/shopping';
import {
  deleteMealPlanCloud,
  deleteRecipeCloud,
  fetchPartnerLinkHint,
  loadShoppingContextForMealExport,
  sendIngredientsToShoppingList,
  subscribeCoupleMealPlans,
  subscribeCoupleRecipes,
  upsertMealPlanCloud,
  upsertRecipeCloud,
} from '../services/mealSync';
import {
  upsertSpaceMealPlan,
  upsertSpaceRecipe,
} from '../../../services/spaceModulesSync';
import { MealIdbStore } from '../storage/mealIdbStore';
import type {
  MealPendingOp,
  MealRecipe,
  MealRecipeIngredient,
  MealSlotEntry,
  MealType,
  WeeklyMealPlan,
} from '../types/mealPlan';
import {
  addDaysToYmd,
  buildMealSlotId,
  buildRecipeId,
  cleanMealText,
  getSundayWeekKey,
  getWeekDays,
  shiftWeekKey,
  sortMealSlots,
} from '../utils/mealHelpers';

export interface SaveRecipeInput {
  id?: string;
  title: string;
  category: string;
  prepTime: string;
  servings: string;
  ingredients: MealRecipeIngredient[];
  steps: string[];
  notes: string;
  sharedScope?: 'private' | 'couple' | 'space';
  sharedSpaceId?: string | null;
  sharedSpaceName?: string | null;
}

export interface AddMealSlotInput {
  weekKey: string;
  dayYmd: string;
  mealType: MealType;
  kind: 'recipe' | 'note';
  recipeId?: string;
  title: string;
  note?: string;
}

export function useMealPlanner(onToast?: (message: string) => void) {
  const { user, userProfile, isTestMode } = useAuth();
  const uid = user?.uid || '';
  const displayName =
    userProfile?.displayName || user?.displayName || user?.email || 'Usuário';

  const [ready, setReady] = useState(false);
  const [coupleId, setCoupleId] = useState('');
  const [partnerLink, setPartnerLink] = useState<PartnerLink | null>(null);
  const [recipes, setRecipes] = useState<MealRecipe[]>([]);
  const [mealPlans, setMealPlans] = useState<WeeklyMealPlan[]>([]);
  const [shoppingCategories, setShoppingCategories] = useState<ShoppingCategory[]>([]);
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);

  const storeRef = useRef<MealIdbStore | null>(null);
  const pendingOpsRef = useRef<MealPendingOp[]>([]);
  const recipesRef = useRef<MealRecipe[]>([]);
  const mealPlansRef = useRef<WeeklyMealPlan[]>([]);
  const coupleIdRef = useRef<string>('');
  const flushingRef = useRef(false);

  recipesRef.current = recipes;
  mealPlansRef.current = mealPlans;
  coupleIdRef.current = coupleId;

  const notify = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast]
  );

  const canSyncCloud = useCallback(
    (targetCoupleId?: string) => {
      const cid = targetCoupleId ?? coupleIdRef.current;
      return (
        !isTestMode &&
        FIREBASE_CONFIGURED &&
        Boolean(uid) &&
        Boolean(cid) &&
        auth.currentUser?.uid === uid &&
        Boolean(auth.currentUser.emailVerified) &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      );
    },
    [isTestMode, uid]
  );

  const persistPendingOps = useCallback(async (ops: MealPendingOp[]) => {
    pendingOpsRef.current = ops;
    if (storeRef.current) {
      await storeRef.current.savePendingOps(ops);
    }
  }, []);

  const queueOp = useCallback(
    async (op: MealPendingOp) => {
      const next = [...pendingOpsRef.current];
      const idx = next.findIndex((o) => o.opKey === op.opKey);
      if (idx >= 0) next[idx] = op;
      else next.push(op);
      await persistPendingOps(next);
    },
    [persistPendingOps]
  );

  const refreshShoppingContext = useCallback(async () => {
    if (!uid) return;
    const ctx = await loadShoppingContextForMealExport(uid, isTestMode);
    setShoppingCategories(ctx.categories);
    setShoppingItems(ctx.items);
  }, [isTestMode, uid]);

  const flushPendingOps = useCallback(
    async (resolvedCoupleId?: string) => {
      const cid = resolvedCoupleId ?? coupleIdRef.current;
      if (flushingRef.current || !canSyncCloud(cid)) return;
      flushingRef.current = true;
      try {
        // Adopt any local recipes/plans saved before coupleId was linked
        const store = storeRef.current;
        const localRecipesToAdopt = recipesRef.current.filter((r) => !r.coupleId);
        if (localRecipesToAdopt.length > 0 && store) {
          const adopted = recipesRef.current.map((r) =>
            r.coupleId ? r : { ...r, coupleId: cid }
          );
          setRecipes(adopted);
          for (const rec of adopted) {
            if (!localRecipesToAdopt.some((x) => x.id === rec.id)) continue;
            await store.saveRecipe(rec);
            await upsertRecipeCloud(uid, cid, rec, isTestMode);
          }
        }

        const localPlansToAdopt = mealPlansRef.current.filter((p) => !p.coupleId);
        if (localPlansToAdopt.length > 0 && store) {
          const adopted = mealPlansRef.current.map((p) =>
            p.coupleId ? p : { ...p, coupleId: cid }
          );
          setMealPlans(adopted);
          for (const plan of adopted) {
            if (!localPlansToAdopt.some((x) => x.weekKey === plan.weekKey)) continue;
            await store.saveMealPlan(plan);
            await upsertMealPlanCloud(uid, cid, plan, isTestMode);
          }
        }

        if (pendingOpsRef.current.length === 0) return;

        const remaining: MealPendingOp[] = [];
        for (const op of pendingOpsRef.current) {
          const opCoupleId = op.coupleId || cid;
          if (!opCoupleId) {
            remaining.push(op);
            continue;
          }
          try {
            if (op.entity === 'recipe') {
              if (op.action === 'delete') {
                await deleteRecipeCloud(uid, opCoupleId, op.docId, isTestMode);
              } else {
                const target = recipesRef.current.find((r) => r.id === op.docId);
                if (target) {
                  await upsertRecipeCloud(
                    uid,
                    opCoupleId,
                    { ...target, coupleId: opCoupleId },
                    isTestMode
                  );
                }
              }
            } else if (op.entity === 'meal_plan') {
              if (op.action === 'delete') {
                await deleteMealPlanCloud(uid, opCoupleId, op.docId, isTestMode);
              } else {
                const target = mealPlansRef.current.find((p) => p.weekKey === op.docId);
                if (target) {
                  await upsertMealPlanCloud(
                    uid,
                    opCoupleId,
                    { ...target, coupleId: opCoupleId },
                    isTestMode
                  );
                }
              }
            }
          } catch {
            remaining.push(op);
          }
        }
        await persistPendingOps(remaining);
      } finally {
        flushingRef.current = false;
      }
    },
    [canSyncCloud, isTestMode, persistPendingOps, uid]
  );

  // Initial IndexedDB load
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;

    const init = async () => {
      const store = new MealIdbStore(uid, isTestMode);
      await store.open();
      if (cancelled) {
        store.close();
        return;
      }
      storeRef.current = store;
      const loaded = await store.loadAll();
      if (cancelled) return;

      pendingOpsRef.current = loaded.pendingOps;
      setRecipes(loaded.recipes);
      setMealPlans(loaded.mealPlans);
      setPartnerLink(loaded.partnerLink);
      if (loaded.cachedCoupleId) {
        setCoupleId(loaded.cachedCoupleId);
      }
      await refreshShoppingContext();
      setReady(true);

      if (!isTestMode) {
        const remotePartner = await fetchPartnerLinkHint(uid, false);
        if (!cancelled && remotePartner && (!loaded.partnerLink || loaded.partnerLink.partnerUid !== remotePartner.partnerUid)) {
          setPartnerLink(remotePartner);
        }
        const resolvedCid = await resolveCoupleSpaceForShopping(
          uid,
          remotePartner || loaded.partnerLink,
          false
        );
        if (!cancelled && resolvedCid) {
          setCoupleId(resolvedCid);
          await store.saveCachedCoupleId(resolvedCid);
          void flushPendingOps(resolvedCid);
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
      storeRef.current?.close();
      storeRef.current = null;
    };
  }, [flushPendingOps, isTestMode, refreshShoppingContext, uid]);

  // Subscribe to couple space resolution
  useEffect(() => {
    if (!uid || !ready) return;
    return subscribeCoupleSpaceForShopping(uid, partnerLink, isTestMode, (nextCid) => {
      const normalized = nextCid || '';
      setCoupleId(normalized);
      if (normalized && storeRef.current) {
        void storeRef.current.saveCachedCoupleId(normalized);
        void flushPendingOps(normalized);
      }
    });
  }, [flushPendingOps, isTestMode, partnerLink, ready, uid]);

  // Subscribe to Firestore recipes & meal_plans for coupleId
  useEffect(() => {
    if (!uid || !ready || !coupleId || isTestMode) return;

    const unsubRecipes = subscribeCoupleRecipes(uid, coupleId, false, (cloudRecipes) => {
      const pendingUpserts = new Set(
        pendingOpsRef.current
          .filter((o) => o.entity === 'recipe' && o.action === 'upsert')
          .map((o) => o.docId)
      );
      const pendingDeletes = new Set(
        pendingOpsRef.current
          .filter((o) => o.entity === 'recipe' && o.action === 'delete')
          .map((o) => o.docId)
      );

      const mergedMap = new Map<string, MealRecipe>();
      for (const r of cloudRecipes) {
        if (!pendingDeletes.has(r.id)) mergedMap.set(r.id, r);
      }
      for (const local of recipesRef.current) {
        if (!local.coupleId || pendingUpserts.has(local.id)) {
          mergedMap.set(local.id, local);
        }
      }
      const next = Array.from(mergedMap.values()).sort((a, b) =>
        b.clientUpdatedAt.localeCompare(a.clientUpdatedAt)
      );
      setRecipes(next);
      void storeRef.current?.replaceRecipes(next);
    });

    const unsubPlans = subscribeCoupleMealPlans(uid, coupleId, false, (cloudPlans) => {
      const pendingUpserts = new Set(
        pendingOpsRef.current
          .filter((o) => o.entity === 'meal_plan' && o.action === 'upsert')
          .map((o) => o.docId)
      );
      const pendingDeletes = new Set(
        pendingOpsRef.current
          .filter((o) => o.entity === 'meal_plan' && o.action === 'delete')
          .map((o) => o.docId)
      );

      const mergedMap = new Map<string, WeeklyMealPlan>();
      for (const p of cloudPlans) {
        if (!pendingDeletes.has(p.weekKey)) mergedMap.set(p.weekKey, p);
      }
      for (const local of mealPlansRef.current) {
        if (!local.coupleId || pendingUpserts.has(local.weekKey)) {
          mergedMap.set(local.weekKey, local);
        }
      }
      const next = Array.from(mergedMap.values());
      setMealPlans(next);
      void storeRef.current?.replaceMealPlans(next);
    });

    return () => {
      unsubRecipes();
      unsubPlans();
    };
  }, [coupleId, isTestMode, ready, uid]);

  // Flush queued ops when back online
  useEffect(() => {
    const handleOnline = () => {
      void flushPendingOps();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [flushPendingOps]);

  const planByWeek = useMemo(() => {
    const map = new Map<string, WeeklyMealPlan>();
    for (const p of mealPlans) {
      map.set(p.weekKey, p);
    }
    return map;
  }, [mealPlans]);

  const persistPlan = useCallback(
    async (nextPlan: WeeklyMealPlan) => {
      const hasAnySlot = Object.values(nextPlan.days).some(
        (arr) => Array.isArray(arr) && arr.length > 0
      );

      if (!hasAnySlot) {
        setMealPlans((prev) => prev.filter((p) => p.weekKey !== nextPlan.weekKey));
        await storeRef.current?.deleteMealPlan(nextPlan.weekKey);
        if (canSyncCloud()) {
          try {
            await deleteMealPlanCloud(uid, coupleIdRef.current, nextPlan.weekKey, isTestMode);
          } catch {
            await queueOp({
              opKey: `meal_plan::${nextPlan.weekKey}`,
              entity: 'meal_plan',
              action: 'delete',
              docId: nextPlan.weekKey,
              coupleId: coupleIdRef.current,
              queuedAt: new Date().toISOString(),
            });
          }
        } else if (!isTestMode) {
          await queueOp({
            opKey: `meal_plan::${nextPlan.weekKey}`,
            entity: 'meal_plan',
            action: 'delete',
            docId: nextPlan.weekKey,
            coupleId: coupleIdRef.current,
            queuedAt: new Date().toISOString(),
          });
        }
        return;
      }

      setMealPlans((prev) => {
        const idx = prev.findIndex((p) => p.weekKey === nextPlan.weekKey);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = nextPlan;
          return copy;
        }
        return [...prev, nextPlan];
      });
      await storeRef.current?.saveMealPlan(nextPlan);

      if (canSyncCloud()) {
        try {
          await upsertMealPlanCloud(uid, coupleIdRef.current, nextPlan, isTestMode);
        } catch {
          await queueOp({
            opKey: `meal_plan::${nextPlan.weekKey}`,
            entity: 'meal_plan',
            action: 'upsert',
            docId: nextPlan.weekKey,
            coupleId: coupleIdRef.current,
            queuedAt: new Date().toISOString(),
          });
        }
      } else if (!isTestMode) {
        await queueOp({
          opKey: `meal_plan::${nextPlan.weekKey}`,
          entity: 'meal_plan',
          action: 'upsert',
          docId: nextPlan.weekKey,
          coupleId: coupleIdRef.current,
          queuedAt: new Date().toISOString(),
        });
      }
    },
    [canSyncCloud, isTestMode, queueOp, uid]
  );

  const saveRecipe = useCallback(
    async (input: SaveRecipeInput): Promise<MealRecipe> => {
      const nowIso = new Date().toISOString();
      const existing = input.id
        ? recipesRef.current.find((r) => r.id === input.id)
        : undefined;
      const cid = coupleIdRef.current || existing?.coupleId || '';
      const recipe: MealRecipe = {
        id: existing?.id || buildRecipeId(),
        ownerUid: existing?.ownerUid || uid,
        coupleId: cid,
        createdByName: existing?.createdByName || cleanMealText(displayName, 120) || 'Usuário',
        title: cleanMealText(input.title, 200) || 'Receita sem título',
        category: cleanMealText(input.category, 60) || 'Almoço / Jantar',
        prepTime: cleanMealText(input.prepTime, 60),
        servings: cleanMealText(input.servings, 60),
        ingredients: input.ingredients.slice(0, 80),
        steps: input.steps.map((s) => cleanMealText(s, 600)).filter(Boolean).slice(0, 60),
        notes: String(input.notes || '').trim().slice(0, 2000),
        sharedScope: input.sharedScope ?? existing?.sharedScope ?? (cid ? 'couple' : 'private'),
        sharedSpaceId:
          input.sharedSpaceId !== undefined ? input.sharedSpaceId : existing?.sharedSpaceId ?? null,
        sharedSpaceName:
          input.sharedSpaceName !== undefined
            ? input.sharedSpaceName
            : existing?.sharedSpaceName ?? null,
        clientCreatedAt: existing?.clientCreatedAt || nowIso,
        clientUpdatedAt: nowIso,
      };

      setRecipes((prev) => {
        const filtered = prev.filter((r) => r.id !== recipe.id);
        return [recipe, ...filtered];
      });
      await storeRef.current?.saveRecipe(recipe);

      if (canSyncCloud(cid)) {
        try {
          await upsertRecipeCloud(uid, cid, recipe, isTestMode);
        } catch {
          await queueOp({
            opKey: `recipe::${recipe.id}`,
            entity: 'recipe',
            action: 'upsert',
            docId: recipe.id,
            coupleId: cid,
            queuedAt: nowIso,
          });
        }
      } else if (!isTestMode) {
        await queueOp({
          opKey: `recipe::${recipe.id}`,
          entity: 'recipe',
          action: 'upsert',
          docId: recipe.id,
          coupleId: cid,
          queuedAt: nowIso,
        });
      }

      if (recipe.sharedSpaceId && recipe.sharedScope !== 'private' && uid) {
        try {
          await upsertSpaceRecipe({
            spaceId: recipe.sharedSpaceId,
            uid,
            displayName,
            isTestMode,
            recipe: {
              id: recipe.id,
              title: recipe.title,
              category: recipe.category,
              prepTime: recipe.prepTime,
              servings: recipe.servings,
              ingredients: recipe.ingredients,
              steps: recipe.steps,
              notes: recipe.notes,
            },
          });
        } catch {
          notify('Receita salva localmente; não foi possível sincronizar com o grupo agora.');
        }
      }

      notify(existing ? 'Receita atualizada.' : 'Receita salva no caderno.');
      return recipe;
    },
    [canSyncCloud, displayName, isTestMode, notify, queueOp, uid]
  );

  const deleteRecipe = useCallback(
    async (recipeId: string) => {
      const target = recipesRef.current.find((r) => r.id === recipeId);
      if (!target) return;
      const cid = target.coupleId || coupleIdRef.current;

      setRecipes((prev) => prev.filter((r) => r.id !== recipeId));
      await storeRef.current?.deleteRecipe(recipeId);

      if (canSyncCloud(cid)) {
        try {
          await deleteRecipeCloud(uid, cid, recipeId, isTestMode);
        } catch {
          await queueOp({
            opKey: `recipe::${recipeId}`,
            entity: 'recipe',
            action: 'delete',
            docId: recipeId,
            coupleId: cid,
            queuedAt: new Date().toISOString(),
          });
        }
      } else if (!isTestMode) {
        await queueOp({
          opKey: `recipe::${recipeId}`,
          entity: 'recipe',
          action: 'delete',
          docId: recipeId,
          coupleId: cid,
          queuedAt: new Date().toISOString(),
        });
      }

      notify('Receita removida do caderno.');
    },
    [canSyncCloud, isTestMode, notify, queueOp, uid]
  );

  const getOrInitPlan = useCallback(
    (weekKey: string): WeeklyMealPlan => {
      const normKey = getSundayWeekKey(weekKey);
      const existing = planByWeek.get(normKey);
      const nowIso = new Date().toISOString();
      return (
        existing || {
          id: normKey,
          weekKey: normKey,
          ownerUid: uid,
          coupleId: coupleIdRef.current,
          days: {},
          clientCreatedAt: nowIso,
          clientUpdatedAt: nowIso,
        }
      );
    },
    [planByWeek, uid]
  );

  const addMealSlot = useCallback(
    async (input: AddMealSlotInput) => {
      const base = getOrInitPlan(input.weekKey);
      const nowIso = new Date().toISOString();
      const slot: MealSlotEntry = {
        id: buildMealSlotId(),
        mealType: input.mealType,
        kind: input.kind,
        recipeId: input.kind === 'recipe' ? input.recipeId || '' : '',
        title: cleanMealText(input.title, 200) || 'Refeição planejada',
        note: cleanMealText(input.note, 300),
        updatedAt: nowIso,
      };
      const prevDaySlots = base.days[input.dayYmd] || [];
      const nextDays = {
        ...base.days,
        [input.dayYmd]: sortMealSlots([...prevDaySlots, slot]),
      };
      await persistPlan({
        ...base,
        coupleId: base.coupleId || coupleIdRef.current,
        days: nextDays,
        clientUpdatedAt: nowIso,
      });
      notify('Refeição adicionada ao cardápio.');
    },
    [getOrInitPlan, notify, persistPlan]
  );

  const updateMealSlot = useCallback(
    async (
      weekKey: string,
      fromDayYmd: string,
      slotId: string,
      patch: {
        dayYmd: string;
        mealType: MealType;
        kind: 'recipe' | 'note';
        recipeId?: string;
        title: string;
        note?: string;
      }
    ) => {
      const base = getOrInitPlan(weekKey);
      const nowIso = new Date().toISOString();
      const sourceList = [...(base.days[fromDayYmd] || [])];
      const existing = sourceList.find((s) => s.id === slotId);
      if (!existing) return;

      const updatedSlot: MealSlotEntry = {
        ...existing,
        mealType: patch.mealType,
        kind: patch.kind,
        recipeId: patch.kind === 'recipe' ? patch.recipeId || '' : '',
        title: cleanMealText(patch.title, 200) || existing.title,
        note: cleanMealText(patch.note, 300),
        updatedAt: nowIso,
      };

      const nextDays: Record<string, MealSlotEntry[]> = { ...base.days };
      const filteredSource = sourceList.filter((s) => s.id !== slotId);
      if (filteredSource.length > 0) {
        nextDays[fromDayYmd] = filteredSource;
      } else {
        delete nextDays[fromDayYmd];
      }

      const targetList = nextDays[patch.dayYmd] || [];
      nextDays[patch.dayYmd] = sortMealSlots([...targetList, updatedSlot]);

      await persistPlan({
        ...base,
        coupleId: base.coupleId || coupleIdRef.current,
        days: nextDays,
        clientUpdatedAt: nowIso,
      });
      notify(fromDayYmd !== patch.dayYmd ? 'Refeição movida de dia.' : 'Refeição atualizada.');
    },
    [getOrInitPlan, notify, persistPlan]
  );

  const duplicateMealSlot = useCallback(
    async (weekKey: string, sourceDayYmd: string, slotId: string, targetDayYmd?: string) => {
      const base = getOrInitPlan(weekKey);
      const source = (base.days[sourceDayYmd] || []).find((s) => s.id === slotId);
      if (!source) return;
      const destYmd = targetDayYmd || sourceDayYmd;
      const nowIso = new Date().toISOString();
      const clone: MealSlotEntry = {
        ...source,
        id: buildMealSlotId(),
        updatedAt: nowIso,
      };
      const nextDays = {
        ...base.days,
        [destYmd]: sortMealSlots([...(base.days[destYmd] || []), clone]),
      };
      await persistPlan({
        ...base,
        coupleId: base.coupleId || coupleIdRef.current,
        days: nextDays,
        clientUpdatedAt: nowIso,
      });
      notify('Refeição duplicada.');
    },
    [getOrInitPlan, notify, persistPlan]
  );

  const removeMealSlot = useCallback(
    async (weekKey: string, dayYmd: string, slotId: string) => {
      const base = getOrInitPlan(weekKey);
      const nextDay = (base.days[dayYmd] || []).filter((s) => s.id !== slotId);
      const nextDays = { ...base.days };
      if (nextDay.length > 0) {
        nextDays[dayYmd] = nextDay;
      } else {
        delete nextDays[dayYmd];
      }
      await persistPlan({
        ...base,
        coupleId: base.coupleId || coupleIdRef.current,
        days: nextDays,
        clientUpdatedAt: new Date().toISOString(),
      });
      notify('Refeição removida do dia.');
    },
    [getOrInitPlan, notify, persistPlan]
  );

  const copyPreviousWeek = useCallback(
    async (targetWeekKey: string): Promise<boolean> => {
      const normTarget = getSundayWeekKey(targetWeekKey);
      const prevWeekKey = shiftWeekKey(normTarget, -1);
      const prevPlan = planByWeek.get(prevWeekKey);
      if (!prevPlan) {
        notify('A semana anterior não possui refeições registradas.');
        return false;
      }

      const prevEntries = Object.entries(prevPlan.days || {}).filter(
        ([, slots]) => Array.isArray(slots) && slots.length > 0
      );
      if (prevEntries.length === 0) {
        notify('A semana anterior não possui refeições registradas.');
        return false;
      }

      const targetBase = getOrInitPlan(normTarget);
      const targetDays = getWeekDays(normTarget);
      const nextDays: Record<string, MealSlotEntry[]> = { ...targetBase.days };
      const nowIso = new Date().toISOString();

      let copiedCount = 0;
      for (const [prevYmd, slots] of prevEntries) {
        const shiftedYmd = addDaysToYmd(prevYmd, 7);
        const validTarget = targetDays.some((d) => d.ymd === shiftedYmd)
          ? shiftedYmd
          : targetDays[0].ymd;
        const cloned = slots.map((s) => ({
          ...s,
          id: buildMealSlotId(),
          updatedAt: nowIso,
        }));
        copiedCount += cloned.length;
        nextDays[validTarget] = sortMealSlots([...(nextDays[validTarget] || []), ...cloned]);
      }

      await persistPlan({
        ...targetBase,
        coupleId: targetBase.coupleId || coupleIdRef.current,
        days: nextDays,
        clientUpdatedAt: nowIso,
      });
      notify(`${copiedCount} refeição(ões) copiada(s) da semana anterior.`);
      return true;
    },
    [getOrInitPlan, notify, persistPlan, planByWeek]
  );

  const exportIngredientsToShoppingList = useCallback(
    async (category: ShoppingCategory, ingredientNames: string[]) => {
      if (!uid || ingredientNames.length === 0) return;
      const result = await sendIngredientsToShoppingList({
        uid,
        displayName,
        isTestMode,
        coupleId: coupleIdRef.current,
        category,
        ingredientNames,
      });
      await refreshShoppingContext();
      const totalInserted = result.addedCount + result.reactivatedCount;
      if (totalInserted > 0 && result.skippedCount > 0) {
        notify(
          `${totalInserted} ingrediente(s) enviado(s) para ${category.name} (${result.skippedCount} já estava(m) pendente(s)).`
        );
      } else if (totalInserted > 0) {
        notify(`${totalInserted} ingrediente(s) adicionado(s) em ${category.name}.`);
      } else {
        notify(`Todos os itens selecionados já estavam pendentes em ${category.name}.`);
      }
      return result;
    },
    [displayName, isTestMode, notify, refreshShoppingContext, uid]
  );

  const shareMealPlanWithSpace = useCallback(
    async (
      weekKey: string,
      selection: {
        scope: 'private' | 'couple' | 'space';
        spaceId: string | null;
        spaceName: string | null;
      }
    ) => {
      const base = getOrInitPlan(weekKey);
      const nowIso = new Date().toISOString();
      const updated: WeeklyMealPlan = {
        ...base,
        sharedScope: selection.scope,
        sharedSpaceId: selection.spaceId,
        sharedSpaceName: selection.spaceName,
        clientUpdatedAt: nowIso,
      };
      await persistPlan(updated);
      if (selection.scope !== 'private' && selection.spaceId && uid) {
        try {
          await upsertSpaceMealPlan({
            spaceId: selection.spaceId,
            weekKey: updated.weekKey,
            uid,
            isTestMode,
            days: updated.days,
          });
          notify(`Cardápio da semana compartilhado com ${selection.spaceName || 'o espaço'}.`);
        } catch {
          notify('Cardápio salvo localmente; erro ao sincronizar com o grupo.');
        }
      } else if (selection.scope === 'private') {
        notify('Cardápio definido como privado.');
      } else if (selection.scope === 'couple') {
        notify('Cardápio compartilhado com o casal.');
      }
    },
    [getOrInitPlan, isTestMode, notify, persistPlan, uid]
  );

  return {
    ready,
    uid,
    coupleId,
    isLinkedCouple: Boolean(coupleId),
    isTestMode,
    recipes,
    mealPlans,
    planByWeek,
    shoppingCategories,
    shoppingItems,
    refreshShoppingContext,
    saveRecipe,
    deleteRecipe,
    addMealSlot,
    updateMealSlot,
    duplicateMealSlot,
    removeMealSlot,
    copyPreviousWeek,
    shareMealPlanWithSpace,
    exportIngredientsToShoppingList,
  };
}
