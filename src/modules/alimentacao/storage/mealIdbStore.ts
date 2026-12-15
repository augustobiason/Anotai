import { localRepo } from '../../../db/indexedDb';
import { buildUserIndexedDbName, SANDBOX_TEST_UID } from '../../../utils/rbac';
import type { PartnerLink } from '../../financeiro/types/finance';
import type { MealPendingOp, MealRecipe, WeeklyMealPlan } from '../types/mealPlan';
import { buildSandboxMealSeed } from '../utils/mealHelpers';

const STORE_RECIPES = 'recipes';
const STORE_PLANS = 'meal_plans';
const STORE_FIN_CONFIGS = 'fin_configs';
const STORE_META = 'meta';

const META_PENDING_OPS_KEY = 'meal_pending_ops';
const META_COUPLE_ID_KEY = 'meal_couple_id';
const META_SANDBOX_SEEDED_KEY = 'meal_sandbox_seeded';

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function readMetaVal<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'object') return fallback;
  if ('value' in raw) {
    const v = (raw as { value?: T }).value;
    return v === undefined || v === null ? fallback : v;
  }
  return fallback;
}

export class MealIdbStore {
  private db: IDBDatabase | null = null;
  private effectiveUid: string;
  private dbName: string;
  private isTestMode: boolean;

  constructor(uid: string, isTestMode: boolean) {
    this.isTestMode = isTestMode;
    this.effectiveUid = isTestMode ? SANDBOX_TEST_UID : uid;
    this.dbName = buildUserIndexedDbName(this.effectiveUid);
  }

  get name(): string {
    return this.dbName;
  }

  async open(): Promise<void> {
    if (this.db) return;
    this.db = await localRepo.openForUid(this.effectiveUid);
    if (this.isTestMode) {
      await this.seedSandboxIfNeeded();
    }
  }

  close(): void {
    this.db = null;
  }

  private async ensureDb(): Promise<IDBDatabase> {
    if (!this.db) await this.open();
    return this.db!;
  }

  private async seedSandboxIfNeeded(): Promise<void> {
    const db = this.db!;
    const txRead = db.transaction([STORE_META, STORE_RECIPES, STORE_PLANS], 'readonly');
    const [seededMeta, existingRecipes, existingPlans] = await Promise.all([
      reqPromise<unknown>(txRead.objectStore(STORE_META).get(META_SANDBOX_SEEDED_KEY)),
      reqPromise<MealRecipe[]>(txRead.objectStore(STORE_RECIPES).getAll()),
      reqPromise<WeeklyMealPlan[]>(txRead.objectStore(STORE_PLANS).getAll()),
    ]);
    await txDone(txRead);

    const alreadySeeded = readMetaVal<boolean>(seededMeta, false);
    if (alreadySeeded || existingRecipes.length > 0 || existingPlans.length > 0) {
      return;
    }

    const seed = buildSandboxMealSeed(this.effectiveUid);
    const txWrite = db.transaction([STORE_RECIPES, STORE_PLANS, STORE_META], 'readwrite');
    seed.recipes.forEach((r) => txWrite.objectStore(STORE_RECIPES).put(r));
    seed.mealPlans.forEach((p) => txWrite.objectStore(STORE_PLANS).put(p));
    txWrite.objectStore(STORE_META).put({ key: META_SANDBOX_SEEDED_KEY, value: true });
    txWrite
      .objectStore(STORE_META)
      .put({ key: META_COUPLE_ID_KEY, value: 'couple_sandbox_casal' });
    await txDone(txWrite);
  }

  async loadAll(): Promise<{
    recipes: MealRecipe[];
    mealPlans: WeeklyMealPlan[];
    pendingOps: MealPendingOp[];
    cachedCoupleId: string;
    partnerLink: PartnerLink | null;
  }> {
    const db = await this.ensureDb();
    const tx = db.transaction(
      [STORE_RECIPES, STORE_PLANS, STORE_FIN_CONFIGS, STORE_META],
      'readonly'
    );
    const [rawRecipes, rawPlans, rawPartnerCfg, pendingMeta, coupleMeta, shoppingCoupleMeta] =
      await Promise.all([
        reqPromise<MealRecipe[]>(tx.objectStore(STORE_RECIPES).getAll()),
        reqPromise<WeeklyMealPlan[]>(tx.objectStore(STORE_PLANS).getAll()),
        reqPromise<{ key: string; value?: PartnerLink } | undefined>(
          tx.objectStore(STORE_FIN_CONFIGS).get('partner')
        ),
        reqPromise<unknown>(tx.objectStore(STORE_META).get(META_PENDING_OPS_KEY)),
        reqPromise<unknown>(tx.objectStore(STORE_META).get(META_COUPLE_ID_KEY)),
        reqPromise<unknown>(tx.objectStore(STORE_META).get('fin_shopping_couple_id')),
      ]);
    await txDone(tx);

    const mealCouple = readMetaVal<string>(coupleMeta, '');
    const shopCouple = readMetaVal<string>(shoppingCoupleMeta, '');
    const cachedCoupleId = (typeof mealCouple === 'string' && mealCouple) || (typeof shopCouple === 'string' ? shopCouple : '');
    const pendingOps = readMetaVal<MealPendingOp[]>(pendingMeta, []);
    const partnerVal = rawPartnerCfg?.value;
    const partnerLink =
      partnerVal && typeof partnerVal === 'object' && partnerVal.partnerUid ? partnerVal : null;

    return {
      recipes: (rawRecipes || []).sort((a, b) =>
        b.clientUpdatedAt.localeCompare(a.clientUpdatedAt)
      ),
      mealPlans: rawPlans || [],
      pendingOps: Array.isArray(pendingOps) ? pendingOps : [],
      cachedCoupleId,
      partnerLink,
    };
  }

  async saveRecipe(recipe: MealRecipe): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_RECIPES], 'readwrite');
    tx.objectStore(STORE_RECIPES).put(recipe);
    await txDone(tx);
  }

  async deleteRecipe(recipeId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_RECIPES], 'readwrite');
    tx.objectStore(STORE_RECIPES).delete(recipeId);
    await txDone(tx);
  }

  async replaceRecipes(recipes: MealRecipe[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_RECIPES], 'readwrite');
    const store = tx.objectStore(STORE_RECIPES);
    store.clear();
    for (const r of recipes) {
      store.put(r);
    }
    await txDone(tx);
  }

  async saveMealPlan(plan: WeeklyMealPlan): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_PLANS], 'readwrite');
    tx.objectStore(STORE_PLANS).put(plan);
    await txDone(tx);
  }

  async deleteMealPlan(weekKey: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_PLANS], 'readwrite');
    tx.objectStore(STORE_PLANS).delete(weekKey);
    await txDone(tx);
  }

  async replaceMealPlans(plans: WeeklyMealPlan[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_PLANS], 'readwrite');
    const store = tx.objectStore(STORE_PLANS);
    store.clear();
    for (const p of plans) {
      store.put(p);
    }
    await txDone(tx);
  }

  async savePendingOps(ops: MealPendingOp[]): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_PENDING_OPS_KEY, value: ops });
    await txDone(tx);
  }

  async saveCachedCoupleId(coupleId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({ key: META_COUPLE_ID_KEY, value: coupleId });
    await txDone(tx);
  }
}
