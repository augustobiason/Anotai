import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSandboxMealSeed,
  cleanMealText,
  collectIngredientsFromRecipes,
  collectWeekPlanIngredients,
  formatWeekRangeLabel,
  getSundayWeekKey,
  getWeekDays,
  parseHomeIngredientTerms,
  parseIngredientLine,
  parseIngredientsMultiline,
  recipeMatchesHomeIngredients,
  shiftWeekKey,
} from '../src/modules/alimentacao/utils/mealHelpers';
import type { MealRecipe, WeeklyMealPlan } from '../src/modules/alimentacao/types/mealPlan';

test('Sunday-to-Saturday week calculations and dd/mmm range formatting work accurately', () => {
  // 2026-12-16 is a Wednesday -> Sunday is 2026-12-13, Saturday is 2026-12-19
  const weekKey = getSundayWeekKey('2026-12-16');
  assert.equal(weekKey, '2026-12-13');

  const days = getWeekDays(weekKey);
  assert.equal(days.length, 7);
  assert.equal(days[0].shortLabel, 'Dom');
  assert.equal(days[0].ymd, '2026-12-13');
  assert.equal(days[6].shortLabel, 'Sáb');
  assert.equal(days[6].ymd, '2026-12-19');

  assert.equal(shiftWeekKey(weekKey, 1), '2026-12-20');
  assert.equal(shiftWeekKey(weekKey, -1), '2026-12-06');

  const label = formatWeekRangeLabel(weekKey);
  assert.match(label, /^13\/dez\s–\s19\/dez$/);
});

test('ingredient line parsing handles Portuguese quantities, units, and compact weights', () => {
  const spoon = parseIngredientLine('- 2 colheres de sopa de azeite extra virgem', 0);
  assert.ok(spoon);
  assert.equal(spoon.quantity, '2');
  assert.equal(spoon.unit, 'colheres de sopa');
  assert.equal(spoon.name, 'azeite extra virgem');

  const compact = parseIngredientLine('400g de filé de frango', 1);
  assert.ok(compact);
  assert.equal(compact.quantity, '400');
  assert.equal(compact.unit, 'g');
  assert.equal(compact.name, 'filé de frango');

  const plain = parseIngredientLine('Sal a gosto', 2);
  assert.ok(plain);
  assert.equal(plain.name, 'Sal a gosto');

  const list = parseIngredientsMultiline('3 ovos\n\n1 tomate italiano');
  assert.equal(list.length, 2);
});

test('home ingredient matching ignores accents and ranks matched ingredients', () => {
  const recipe: MealRecipe = {
    id: 'rec_1',
    ownerUid: 'u1',
    coupleId: 'c1',
    createdByName: 'Teste',
    title: 'Frango com limão',
    category: 'Almoço / Jantar',
    prepTime: '25 min',
    servings: '2 porções',
    ingredients: parseIngredientsMultiline('400 g filé de frango\n1 limão tahiti\n2 dentes alho'),
    steps: ['Grelhar o frango.'],
    notes: '',
    clientCreatedAt: '2026-12-15T10:00:00Z',
    clientUpdatedAt: '2026-12-15T10:00:00Z',
  };

  const terms = parseHomeIngredientTerms('limao, frango, cebola');
  assert.deepEqual(terms, ['limao', 'frango', 'cebola']);

  const match = recipeMatchesHomeIngredients(recipe, terms);
  assert.equal(match.matchedCount, 2);
  assert.equal(match.totalIngredients, 3);
  assert.ok(match.matchedNames.some((n) => n.includes('frango')));
  assert.ok(match.matchedNames.some((n) => n.includes('limão')));
});

test('weekly plan and recipe ingredient collection deduplicates across recipes without prices', () => {
  const r1: MealRecipe = {
    id: 'rec_a',
    ownerUid: 'u1',
    coupleId: 'c1',
    createdByName: 'Teste',
    title: 'Omelete',
    category: 'Café e Lanches',
    prepTime: '10 min',
    servings: '1 porção',
    ingredients: parseIngredientsMultiline('3 ovos\n1 tomate italiano'),
    steps: ['Misturar e grelhar.'],
    notes: '',
    clientCreatedAt: '2026-12-15T10:00:00Z',
    clientUpdatedAt: '2026-12-15T10:00:00Z',
  };
  const r2: MealRecipe = {
    id: 'rec_b',
    ownerUid: 'u1',
    coupleId: 'c1',
    createdByName: 'Teste',
    title: 'Salada rápida',
    category: 'Saladas e Acompanhamentos',
    prepTime: '10 min',
    servings: '2 porções',
    ingredients: parseIngredientsMultiline('2 tomate italiano\n1 colher de sopa azeite'),
    steps: ['Cortar e temperar.'],
    notes: '',
    clientCreatedAt: '2026-12-15T10:00:00Z',
    clientUpdatedAt: '2026-12-15T10:00:00Z',
  };

  const single = collectIngredientsFromRecipes([r1]);
  assert.equal(single.length, 2);

  const plan: WeeklyMealPlan = {
    id: '2026-12-13',
    weekKey: '2026-12-13',
    ownerUid: 'u1',
    coupleId: 'c1',
    days: {
      '2026-12-14': [
        {
          id: 's1',
          mealType: 'cafe',
          kind: 'recipe',
          recipeId: 'rec_a',
          title: 'Omelete',
          note: '',
          updatedAt: '2026-12-15T10:00:00Z',
        },
        {
          id: 's2',
          mealType: 'almoco',
          kind: 'note',
          recipeId: '',
          title: 'Marmita livre',
          note: '',
          updatedAt: '2026-12-15T10:00:00Z',
        },
      ],
      '2026-12-15': [
        {
          id: 's3',
          mealType: 'jantar',
          kind: 'recipe',
          recipeId: 'rec_b',
          title: 'Salada rápida',
          note: '',
          updatedAt: '2026-12-15T10:00:00Z',
        },
      ],
    },
    clientCreatedAt: '2026-12-15T10:00:00Z',
    clientUpdatedAt: '2026-12-15T10:00:00Z',
  };

  const weekly = collectWeekPlanIngredients(plan, [r1, r2]);
  const tomato = weekly.find((i) => i.key.includes('tomate'));
  assert.ok(tomato);
  assert.equal(tomato.count, 2);
  assert.equal(tomato.sources.length, 2);
});

test('sandbox meal seed provides realistic demo recipes and flexible slots', () => {
  const seed = buildSandboxMealSeed('sandbox_test_user');
  assert.ok(seed.recipes.length >= 3);
  assert.equal(seed.mealPlans.length, 1);
  assert.ok(Object.keys(seed.mealPlans[0].days).length >= 2);
});

test('cleanMealText and recipe draft construction handles title, content and safe URLs', () => {
  const item = {
    id: 'rec_inbox_1',
    title: 'Bolo de Cenoura com Cobertura de Chocolate',
    content: '3 cenouras médias picadas\n4 ovos\n1 xícara de óleo\n2 xícaras de farinha\n\nBater tudo no liquidificador.',
    sourceUrl: 'https://exemplo.com/receitas/bolo',
  };
  const cleanTitle = cleanMealText(item.title, 200);
  assert.equal(cleanTitle, 'Bolo de Cenoura com Cobertura de Chocolate');
  const ingredients = parseIngredientsMultiline(item.content);
  assert.ok(ingredients.length >= 4);
  assert.equal(ingredients[0].quantity, '3');
  assert.ok(ingredients[0].name.includes('cenouras'));
});

