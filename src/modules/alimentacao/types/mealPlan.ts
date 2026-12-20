export type MealType = 'cafe' | 'almoco' | 'lanche' | 'jantar';

export const MEAL_TYPE_ORDER: ReadonlyArray<MealType> = [
  'cafe',
  'almoco',
  'lanche',
  'jantar',
];

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
  cafe: 'Café da Manhã',
  almoco: 'Almoço',
  lanche: 'Lanche',
  jantar: 'Jantar',
};

export const RECIPE_CATEGORIES = [
  'Café e Lanches',
  'Almoço / Jantar',
  'Saladas e Acompanhamentos',
  'Sopas e Caldos',
  'Massas',
  'Doces e Sobremesas',
  'Outro',
] as const;

export type RecipeCategory = (typeof RECIPE_CATEGORIES)[number];

export interface MealRecipeIngredient {
  id: string;
  name: string;
  quantity: string;
  unit: string;
  rawText: string;
}

export interface MealRecipe {
  id: string;
  ownerUid: string;
  coupleId: string;
  createdByName: string;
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
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface MealSlotEntry {
  id: string;
  mealType: MealType;
  kind: 'recipe' | 'note';
  recipeId: string;
  title: string;
  note: string;
  updatedAt: string;
}

export interface WeeklyMealPlan {
  id: string;
  weekKey: string;
  ownerUid: string;
  coupleId: string;
  days: Record<string, MealSlotEntry[]>;
  sharedScope?: 'private' | 'couple' | 'space';
  sharedSpaceId?: string | null;
  sharedSpaceName?: string | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface MealPendingOp {
  opKey: string;
  entity: 'recipe' | 'meal_plan';
  action: 'upsert' | 'delete';
  docId: string;
  coupleId: string;
  queuedAt: string;
}

export interface AggregatedShoppingIngredient {
  key: string;
  name: string;
  displayLabel: string;
  count: number;
  sources: string[];
  checked: boolean;
}
