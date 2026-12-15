import type {
  AggregatedShoppingIngredient,
  MealRecipe,
  MealRecipeIngredient,
  MealSlotEntry,
  MealType,
  WeeklyMealPlan,
} from '../types/mealPlan';
import { MEAL_TYPE_ORDER } from '../types/mealPlan';

const WEEKDAY_SHORT_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;
const WEEKDAY_FULL_LABELS = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

const UNIT_TOKENS = new Set([
  'g',
  'gr',
  'grama',
  'gramas',
  'kg',
  'quilo',
  'quilos',
  'ml',
  'l',
  'litro',
  'litros',
  'xicara',
  'xicaras',
  'colher',
  'colheres',
  'unidade',
  'unidades',
  'un',
  'dente',
  'dentes',
  'fatia',
  'fatias',
  'pitada',
  'pitadas',
  'lata',
  'latas',
  'caixa',
  'caixas',
  'pacote',
  'pacotes',
  'maco',
  'macos',
  'ramo',
  'ramos',
  'folha',
  'folhas',
  'copo',
  'copos',
  'pote',
  'potes',
]);

export function cleanMealText(raw: unknown, maxLen = 200): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeIngredientText(raw: string): string {
  return cleanMealText(raw, 180)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function sanitizeMealId(raw: string, fallbackPrefix = 'meal'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export function buildRecipeId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `rec_${Date.now().toString(36)}_${rand}`;
}

export function buildMealSlotId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `slot_${Date.now().toString(36)}_${rand}`;
}

export function toLocalYmd(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalYmd(ymd: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!match) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(year, month, day);
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
  const d = parseLocalYmd(ymd);
  d.setDate(d.getDate() + deltaDays);
  return toLocalYmd(d);
}

export function getSundayWeekKey(ymd?: string): string {
  const base = ymd ? parseLocalYmd(ymd) : new Date();
  const local = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const weekday = local.getDay(); // 0 = Sunday ... 6 = Saturday
  local.setDate(local.getDate() - weekday);
  return toLocalYmd(local);
}

export function shiftWeekKey(weekKey: string, deltaWeeks: number): string {
  return getSundayWeekKey(addDaysToYmd(getSundayWeekKey(weekKey), deltaWeeks * 7));
}

export interface WeekDayDescriptor {
  ymd: string;
  shortLabel: string;
  dayNum: string;
  fullLabel: string;
  weekdayIndex: number;
}

export function getWeekDays(weekKey: string): WeekDayDescriptor[] {
  const start = getSundayWeekKey(weekKey);
  return Array.from({ length: 7 }, (_, idx) => {
    const ymd = addDaysToYmd(start, idx);
    const d = parseLocalYmd(ymd);
    return {
      ymd,
      shortLabel: WEEKDAY_SHORT_LABELS[idx],
      dayNum: String(d.getDate()).padStart(2, '0'),
      fullLabel: WEEKDAY_FULL_LABELS[idx],
      weekdayIndex: idx,
    };
  });
}

function formatDayMonthPt(ymd: string): string {
  const d = parseLocalYmd(ymd);
  const day = String(d.getDate()).padStart(2, '0');
  const rawMonth = new Intl.DateTimeFormat('pt-BR', { month: 'short' })
    .format(d)
    .replace(/\./g, '')
    .trim()
    .toLowerCase();
  return `${day}/${rawMonth}`;
}

export function formatWeekRangeLabel(weekKey: string): string {
  const sunday = getSundayWeekKey(weekKey);
  const saturday = addDaysToYmd(sunday, 6);
  return `${formatDayMonthPt(sunday)} – ${formatDayMonthPt(saturday)}`;
}

export function parseIngredientLine(rawLine: string, idx = 0): MealRecipeIngredient | null {
  const cleaned = cleanMealText(
    String(rawLine || '').replace(/^[-*•]+\s*/, ''),
    180
  );
  if (!cleaned) return null;

  let quantity = '';
  let unit = '';
  let name = cleaned;

  // Match optional leading quantity like "2", "1,5", "1/2", "200"
  const qtyMatch = /^(\d+(?:[.,/]\d+)?)\s+(.+)$/.exec(cleaned);
  if (qtyMatch) {
    quantity = qtyMatch[1];
    const rest = qtyMatch[2].trim();

    // Handle Portuguese "colher de sopa de X" / "xícara de chá de X"
    const spoonOrCupMatch =
      /^((?:colher(?:es)?\s+de\s+(?:sopa|chá|cha|café|cafe|sobremesa)|x[ií]cara(?:s)?(?:\s+de\s+ch[aá])?))\s+(?:de\s+)?(.+)$/i.exec(
        rest
      );
    if (spoonOrCupMatch) {
      unit = cleanMealText(spoonOrCupMatch[1], 40);
      name = cleanMealText(spoonOrCupMatch[2], 140);
    } else {
      const parts = rest.split(/\s+/);
      const firstWordNorm = normalizeIngredientText(parts[0] || '');
      if (parts.length >= 2 && UNIT_TOKENS.has(firstWordNorm)) {
        unit = cleanMealText(parts[0], 30);
        const afterUnit = parts.slice(1);
        if (afterUnit[0] && ['de', 'da', 'do'].includes(afterUnit[0].toLowerCase())) {
          afterUnit.shift();
        }
        name = cleanMealText(afterUnit.join(' '), 140) || rest;
      } else {
        name = cleanMealText(rest, 140);
      }
    }
  } else {
    // Handle compact "200g de arroz" or "500ml de leite"
    const compactMatch = /^(\d+(?:[.,]\d+)?)(g|gr|kg|ml|l)\s+(?:de\s+)?(.+)$/i.exec(cleaned);
    if (compactMatch) {
      quantity = compactMatch[1];
      unit = compactMatch[2].toLowerCase();
      name = cleanMealText(compactMatch[3], 140);
    }
  }

  return {
    id: `ing_${idx + 1}_${sanitizeMealId(normalizeIngredientText(name).replace(/\s+/g, '_'), 'item').slice(0, 32)}`,
    name: name || cleaned,
    quantity,
    unit,
    rawText: cleaned,
  };
}

export function parseIngredientsMultiline(rawText: string): MealRecipeIngredient[] {
  return String(rawText || '')
    .split(/\r?\n/)
    .map((line, idx) => parseIngredientLine(line, idx))
    .filter((ing): ing is MealRecipeIngredient => ing !== null)
    .slice(0, 80);
}

export function formatIngredientDisplay(ing: MealRecipeIngredient): string {
  if (ing.rawText && ing.rawText.trim()) return ing.rawText.trim();
  const qtyUnit = [ing.quantity, ing.unit].filter(Boolean).join(' ');
  return qtyUnit ? `${qtyUnit} ${ing.name}`.trim() : ing.name;
}

export function parseHomeIngredientTerms(rawInput: string): string[] {
  return Array.from(
    new Set(
      String(rawInput || '')
        .split(/[,;\n]+/)
        .map((t) => normalizeIngredientText(t))
        .filter((t) => t.length >= 2)
    )
  );
}

export function recipeMatchesHomeIngredients(
  recipe: MealRecipe,
  homeTerms: string[]
): { matchedCount: number; totalIngredients: number; matchedNames: string[] } {
  const totalIngredients = recipe.ingredients.length;
  if (homeTerms.length === 0) {
    return { matchedCount: 0, totalIngredients, matchedNames: [] };
  }

  const matchedNames: string[] = [];
  const matchedTerms = new Set<string>();

  for (const ing of recipe.ingredients) {
    const ingNorm = normalizeIngredientText(`${ing.name} ${ing.rawText}`);
    for (const term of homeTerms) {
      if (ingNorm.includes(term)) {
        matchedTerms.add(term);
        if (!matchedNames.includes(ing.name)) {
          matchedNames.push(ing.name);
        }
      }
    }
  }

  return {
    matchedCount: matchedTerms.size,
    totalIngredients,
    matchedNames,
  };
}

export function collectIngredientsFromRecipes(
  recipes: MealRecipe[],
  occurrencesByRecipeId?: Map<string, number>
): AggregatedShoppingIngredient[] {
  const byKey = new Map<
    string,
    {
      name: string;
      labels: string[];
      count: number;
      sources: Set<string>;
    }
  >();

  for (const recipe of recipes) {
    const mult = occurrencesByRecipeId?.get(recipe.id) ?? 1;
    if (mult <= 0) continue;

    for (const ing of recipe.ingredients) {
      const baseName = cleanMealText(ing.name || ing.rawText, 140);
      if (!baseName) continue;
      const key = normalizeIngredientText(baseName);
      if (!key) continue;

      const label = formatIngredientDisplay(ing);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          name: baseName,
          labels: [label],
          count: mult,
          sources: new Set([recipe.title]),
        });
      } else {
        existing.count += mult;
        if (!existing.labels.includes(label)) {
          existing.labels.push(label);
        }
        existing.sources.add(recipe.title);
      }
    }
  }

  return Array.from(byKey.entries())
    .map(([key, data]) => {
      const formattedName = data.name.charAt(0).toUpperCase() + data.name.slice(1);
      const displayLabel =
        data.labels.length === 1 && data.count === 1
          ? data.labels[0]
          : data.count > 1
            ? `${formattedName} (${data.count}x no cardápio)`
            : formattedName;
      return {
        key,
        name: formattedName,
        displayLabel,
        count: data.count,
        sources: Array.from(data.sources),
        checked: true,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
}

export function collectWeekPlanIngredients(
  plan: WeeklyMealPlan | null,
  recipes: MealRecipe[]
): AggregatedShoppingIngredient[] {
  if (!plan) return [];
  const recipeMap = new Map(recipes.map((r) => [r.id, r]));
  const occurrences = new Map<string, number>();

  for (const slots of Object.values(plan.days || {})) {
    if (!Array.isArray(slots)) continue;
    for (const slot of slots) {
      if (slot.kind === 'recipe' && slot.recipeId && recipeMap.has(slot.recipeId)) {
        occurrences.set(slot.recipeId, (occurrences.get(slot.recipeId) || 0) + 1);
      }
    }
  }

  const usedRecipes = Array.from(occurrences.keys())
    .map((id) => recipeMap.get(id)!)
    .filter(Boolean);

  return collectIngredientsFromRecipes(usedRecipes, occurrences);
}

export function sortMealSlots(slots: MealSlotEntry[]): MealSlotEntry[] {
  const rank = new Map<MealType, number>(MEAL_TYPE_ORDER.map((t, i) => [t, i]));
  return [...slots].sort((a, b) => {
    const ra = rank.get(a.mealType) ?? 99;
    const rb = rank.get(b.mealType) ?? 99;
    if (ra !== rb) return ra - rb;
    return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
  });
}

export function buildSandboxMealSeed(uid: string): {
  recipes: MealRecipe[];
  mealPlans: WeeklyMealPlan[];
} {
  const safeUid = sanitizeMealId(uid, 'sandbox_test_user');
  const coupleId = 'couple_sandbox_casal';
  const nowIso = new Date().toISOString();
  const weekKey = getSundayWeekKey();
  const days = getWeekDays(weekKey);

  const mkIngredients = (lines: string[]) =>
    lines
      .map((line, i) => parseIngredientLine(line, i))
      .filter((x): x is MealRecipeIngredient => x !== null);

  const recipes: MealRecipe[] = [
    {
      id: 'rec_demo_frango_limao',
      ownerUid: safeUid,
      coupleId,
      createdByName: 'Modo de Teste (Sandbox)',
      title: 'Frango grelhado com limão e arroz de brócolis',
      category: 'Almoço / Jantar',
      prepTime: '30 min',
      servings: '2 porções',
      ingredients: mkIngredients([
        '400 g filé de frango',
        '1 unidade limão tahiti',
        '2 dentes alho',
        '1 xícara arroz integral',
        '1 maço brócolis',
        '1 colher de sopa azeite extra virgem',
      ]),
      steps: [
        'Tempere o frango com alho picado, suco de limão e sal.',
        'Cozinhe o arroz integral normalmente e nos últimos 5 minutos junte o brócolis picado.',
        'Grelhe os filés no azeite por cerca de 4 minutos de cada lado até dourar.',
        'Sirva o frango fatiado com o arroz de brócolis.',
      ],
      notes: 'Ótimo para preparar uma porção extra e guardar como marmita.',
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
    {
      id: 'rec_demo_omelete_espinafre',
      ownerUid: safeUid,
      coupleId,
      createdByName: 'Modo de Teste (Sandbox)',
      title: 'Omelete cremosa de espinafre e tomate',
      category: 'Café e Lanches',
      prepTime: '12 min',
      servings: '1 porção',
      ingredients: mkIngredients([
        '3 unidades ovos caipiras',
        '1 xícara espinafre fresco',
        '1 unidade tomate italiano',
        '1 colher de sopa azeite extra virgem',
        '1 fatia queijo minas',
      ]),
      steps: [
        'Bata os ovos com uma pitada de sal e pimenta.',
        'Refogue rapidamente o espinafre e o tomate picado no azeite.',
        'Despeje os ovos, adicione o queijo em cubos e dobre ao firmar.',
      ],
      notes: 'Funciona bem no café reforçado ou em um jantar rápido.',
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
    {
      id: 'rec_demo_macarrao_molho',
      ownerUid: safeUid,
      coupleId,
      createdByName: 'Modo de Teste (Sandbox)',
      title: 'Macarrão com molho rústico de tomate e manjericão',
      category: 'Massas',
      prepTime: '25 min',
      servings: '2 porções',
      ingredients: mkIngredients([
        '250 g macarrão penne',
        '4 unidades tomate italiano',
        '2 dentes alho',
        '1 ramo manjericão fresco',
        '2 colheres de sopa azeite extra virgem',
      ]),
      steps: [
        'Cozinhe o macarrão em água fervente com sal até ficar al dente.',
        'Em uma frigideira, doure o alho no azeite e junte os tomates picados até formar molho.',
        'Misture a massa ao molho com um pouco da água do cozimento e finalize com manjericão.',
      ],
      notes: 'Rende bem para o jantar da semana.',
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
  ];

  const mondayYmd = days[1]?.ymd || weekKey;
  const wednesdayYmd = days[3]?.ymd || weekKey;
  const fridayYmd = days[5]?.ymd || weekKey;

  const mealPlans: WeeklyMealPlan[] = [
    {
      id: weekKey,
      weekKey,
      ownerUid: safeUid,
      coupleId,
      days: {
        [mondayYmd]: [
          {
            id: 'slot_demo_1',
            mealType: 'cafe',
            kind: 'recipe',
            recipeId: 'rec_demo_omelete_espinafre',
            title: 'Omelete cremosa de espinafre e tomate',
            note: '',
            updatedAt: nowIso,
          },
          {
            id: 'slot_demo_2',
            mealType: 'almoco',
            kind: 'recipe',
            recipeId: 'rec_demo_frango_limao',
            title: 'Frango grelhado com limão e arroz de brócolis',
            note: '',
            updatedAt: nowIso,
          },
        ],
        [wednesdayYmd]: [
          {
            id: 'slot_demo_3',
            mealType: 'almoco',
            kind: 'note',
            recipeId: '',
            title: 'Marmita do frango de segunda',
            note: 'Reaproveitar sobras organizadas',
            updatedAt: nowIso,
          },
          {
            id: 'slot_demo_4',
            mealType: 'jantar',
            kind: 'recipe',
            recipeId: 'rec_demo_macarrao_molho',
            title: 'Macarrão com molho rústico de tomate e manjericão',
            note: '',
            updatedAt: nowIso,
          },
        ],
        [fridayYmd]: [
          {
            id: 'slot_demo_5',
            mealType: 'jantar',
            kind: 'note',
            recipeId: '',
            title: 'Noite livre / pedir algo leve',
            note: '',
            updatedAt: nowIso,
          },
        ],
      },
      clientCreatedAt: nowIso,
      clientUpdatedAt: nowIso,
    },
  ];

  return { recipes, mealPlans };
}
