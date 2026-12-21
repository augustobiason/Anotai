import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BookOpen,
  Calendar,
  CalendarPlus,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  FileText,
  Filter,
  Pencil,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { SharedScopeSelector } from '../../components/SharedScopeSelector';
import { useAnotai } from '../../context/AnotaiContext';
import { useAuth } from '../../context/AuthContext';
import type { ShoppingCategory } from '../financeiro/types/shopping';
import { MealSlotModal } from './components/MealSlotModal';
import { RecipeDetailModal } from './components/RecipeDetailModal';
import { RecipeEditorModal } from './components/RecipeEditorModal';
import { SendToShoppingModal } from './components/SendToShoppingModal';
import { useMealPlanner } from './hooks/useMealPlanner';
import type {
  AggregatedShoppingIngredient,
  MealRecipe,
  MealSlotEntry,
  MealType,
} from './types/mealPlan';
import { MEAL_TYPE_LABELS, RECIPE_CATEGORIES } from './types/mealPlan';
import {
  collectIngredientsFromRecipes,
  collectWeekPlanIngredients,
  formatWeekRangeLabel,
  getSundayWeekKey,
  getWeekDays,
  normalizeIngredientText,
  parseHomeIngredientTerms,
  recipeMatchesHomeIngredients,
  shiftWeekKey,
  sortMealSlots,
  toLocalYmd,
} from './utils/mealHelpers';

interface AlimentacaoViewProps {
  onToast?: (message: string) => void;
}

type ActiveTab = 'cardapio' | 'receitas';

export const AlimentacaoView: React.FC<AlimentacaoViewProps> = ({
  onToast,
}) => {
  const { coupleModeEnabled } = useAuth();
  const { openAiSettings } = useAnotai();
  const {
    ready,
    uid,
    isLinkedCouple,
    isTestMode,
    recipes,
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
  } = useMealPlanner(onToast);

  const todayYmd = useMemo(() => toLocalYmd(), []);
  const currentWeekKey = useMemo(() => getSundayWeekKey(todayYmd), [todayYmd]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('cardapio');
  const [selectedWeekKey, setSelectedWeekKey] = useState<string>(currentWeekKey);

  // Recipe filtering state
  const [recipeSearch, setRecipeSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [homeInput, setHomeInput] = useState('');
  const [homeTerms, setHomeTerms] = useState<string[]>([]);

  // Modals state
  const [detailRecipeId, setDetailRecipeId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorOpenWithAi, setEditorOpenWithAi] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<MealRecipe | null>(null);

  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [slotInitialDay, setSlotInitialDay] = useState(todayYmd);
  const [slotInitialRecipe, setSlotInitialRecipe] = useState<MealRecipe | null>(null);
  const [editingSlotState, setEditingSlotState] = useState<{
    dayYmd: string;
    slot: MealSlotEntry;
  } | null>(null);

  const [shoppingExportState, setShoppingExportState] = useState<{
    open: boolean;
    sourceLabel: string;
    ingredients: AggregatedShoppingIngredient[];
  }>({
    open: false,
    sourceLabel: '',
    ingredients: [],
  });

  const activePlan = planByWeek.get(selectedWeekKey) || null;
  const weekDays = useMemo(() => getWeekDays(selectedWeekKey), [selectedWeekKey]);
  const weekRangeLabel = useMemo(
    () => formatWeekRangeLabel(selectedWeekKey),
    [selectedWeekKey]
  );

  const recipeById = useMemo(
    () => new Map(recipes.map((r) => [r.id, r])),
    [recipes]
  );

  const detailRecipe = detailRecipeId ? recipeById.get(detailRecipeId) || null : null;

  const weekShoppingIngredients = useMemo(
    () => collectWeekPlanIngredients(activePlan, recipes),
    [activePlan, recipes]
  );

  const totalWeekSlots = useMemo(() => {
    if (!activePlan) return 0;
    return Object.values(activePlan.days).reduce(
      (acc, list) => acc + (Array.isArray(list) ? list.length : 0),
      0
    );
  }, [activePlan]);

  // Combine confirmed homeTerms + live typed token if >= 2 chars
  const effectiveHomeTerms = useMemo(() => {
    const live = parseHomeIngredientTerms(homeInput);
    return Array.from(new Set([...homeTerms, ...live]));
  }, [homeInput, homeTerms]);

  const filteredRecipes = useMemo(() => {
    const q = normalizeIngredientText(recipeSearch);
    const results = recipes
      .map((recipe) => {
        if (selectedCategory !== 'all' && recipe.category !== selectedCategory) {
          return null;
        }
        if (q) {
          const hay = normalizeIngredientText(
            `${recipe.title} ${recipe.category} ${recipe.notes} ${recipe.ingredients
              .map((i) => i.rawText)
              .join(' ')}`
          );
          if (!hay.includes(q)) return null;
        }
        const match = recipeMatchesHomeIngredients(recipe, effectiveHomeTerms);
        if (effectiveHomeTerms.length > 0 && match.matchedCount === 0) {
          return null;
        }
        return { recipe, match };
      })
      .filter((x): x is { recipe: MealRecipe; match: ReturnType<typeof recipeMatchesHomeIngredients> } => x !== null);

    if (effectiveHomeTerms.length > 0) {
      results.sort((a, b) => {
        if (b.match.matchedCount !== a.match.matchedCount) {
          return b.match.matchedCount - a.match.matchedCount;
        }
        return a.recipe.title.localeCompare(b.recipe.title, 'pt-BR', { sensitivity: 'base' });
      });
    }
    return results;
  }, [effectiveHomeTerms, recipeSearch, recipes, selectedCategory]);

  const handleOpenAiSettings = () => {
    openAiSettings();
  };

  const handleAddHomeTerm = () => {
    const parsed = parseHomeIngredientTerms(homeInput);
    if (parsed.length === 0) return;
    setHomeTerms((prev) => Array.from(new Set([...prev, ...parsed])));
    setHomeInput('');
  };

  const handleRemoveHomeTerm = (term: string) => {
    setHomeTerms((prev) => prev.filter((t) => t !== term));
  };

  const openNewRecipeEditor = (withAiPaste = false) => {
    setEditingRecipe(null);
    setEditorOpenWithAi(withAiPaste);
    setEditorOpen(true);
  };

  const openEditRecipeEditor = (recipe: MealRecipe) => {
    setDetailRecipeId(null);
    setEditingRecipe(recipe);
    setEditorOpenWithAi(false);
    setEditorOpen(true);
  };

  const openAddMealSlot = (dayYmd: string, recipe?: MealRecipe) => {
    setEditingSlotState(null);
    setSlotInitialRecipe(recipe || null);
    setSlotInitialDay(
      weekDays.some((d) => d.ymd === dayYmd) ? dayYmd : weekDays[0]?.ymd || todayYmd
    );
    setSlotModalOpen(true);
  };

  const openEditMealSlot = (dayYmd: string, slot: MealSlotEntry) => {
    setSlotInitialRecipe(null);
    setEditingSlotState({ dayYmd, slot });
    setSlotModalOpen(true);
  };

  const openWeekShoppingExport = async () => {
    await refreshShoppingContext();
    setShoppingExportState({
      open: true,
      sourceLabel: `Cardápio da semana (${weekRangeLabel})`,
      ingredients: weekShoppingIngredients,
    });
  };

  const openRecipeShoppingExport = async (recipe: MealRecipe) => {
    await refreshShoppingContext();
    setShoppingExportState({
      open: true,
      sourceLabel: recipe.title,
      ingredients: collectIngredientsFromRecipes([recipe]),
    });
  };

  const handleConfirmShoppingExport = async (
    category: ShoppingCategory,
    selectedNames: string[]
  ) => {
    await exportIngredientsToShoppingList(category, selectedNames);
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-5 overflow-x-hidden pb-8">
      {/* Header */}
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
            Alimentação Planejada
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Cardápio semanal flexível, caderno de receitas e envio direto para a Lista de Compras{' '}
            <span aria-hidden="true">·</span>{' '}
            {isTestMode
              ? 'Modo Sandbox local'
              : coupleModeEnabled && isLinkedCouple
                ? 'Sincronizado com o casal'
                : 'Salvo na sua conta'}.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openNewRecipeEditor(false)}
          className="inline-flex min-h-[40px] self-start shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          <span>Nova receita</span>
        </button>
      </header>

      {/* Primary View Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid w-full grid-cols-2 gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-1 sm:w-auto sm:min-w-[320px]">
          <button
            type="button"
            onClick={() => setActiveTab('cardapio')}
            className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition-colors sm:text-sm ${
              activeTab === 'cardapio'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            <Calendar className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Cardápio semanal</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('receitas')}
            className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition-colors sm:text-sm ${
              activeTab === 'receitas'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Receitas ({recipes.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openNewRecipeEditor(true)}
            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] sm:flex-initial"
          >
            <ClipboardPaste className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <span>Colar receita/texto</span>
          </button>
        </div>
      </div>

      {!ready ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--muted)]">
          Carregando cardápio e receitas...
        </div>
      ) : activeTab === 'cardapio' ? (
        <section className="space-y-4">
          {/* Week Navigation & Actions */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedWeekKey((k) => shiftWeekKey(k, -1))}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                  aria-label="Semana anterior"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                </button>
                <div className="min-w-[148px] px-2 text-center">
                  <p className="text-sm font-semibold text-[var(--foreground)]">{weekRangeLabel}</p>
                  <p className="text-[11px] text-[var(--muted)]">
                    Dom a Sáb • {totalWeekSlots} refeição(ões) ativa(s)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedWeekKey((k) => shiftWeekKey(k, 1))}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                  aria-label="Próxima semana"
                >
                  <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                </button>
                {selectedWeekKey !== currentWeekKey && (
                  <button
                    type="button"
                    onClick={() => setSelectedWeekKey(currentWeekKey)}
                    className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                  >
                    Hoje
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-[180px] flex-1 sm:flex-initial">
                  <SharedScopeSelector
                    id="meal-plan-shared-scope"
                    uid={uid}
                    isTestMode={isTestMode}
                    compact
                    label=""
                    value={{
                      scope:
                        activePlan?.sharedScope ||
                        (activePlan?.coupleId ? 'couple' : 'private'),
                      spaceId: activePlan?.sharedSpaceId ?? null,
                      spaceName: activePlan?.sharedSpaceName ?? null,
                      spaceType:
                        activePlan?.sharedScope === 'couple'
                          ? 'couple'
                          : activePlan?.sharedSpaceId
                            ? 'group'
                            : null,
                    }}
                    onChange={(next) =>
                      void shareMealPlanWithSpace(selectedWeekKey, {
                        scope: next.scope,
                        spaceId: next.spaceId,
                        spaceName: next.spaceName,
                      })
                    }
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void copyPreviousWeek(selectedWeekKey)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Copiar semana anterior</span>
                </button>
                <button
                  type="button"
                  onClick={() => void openWeekShoppingExport()}
                  disabled={weekShoppingIngredients.length === 0}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ShoppingCart className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Enviar ingredientes para Lista de Compras</span>
                </button>
              </div>
            </div>
          </div>

          {/* Flexible Dom-Sab Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {weekDays.map((day) => {
              const isToday = day.ymd === todayYmd;
              const rawSlots = activePlan?.days[day.ymd] || [];
              const slots = sortMealSlots(rawSlots);

              return (
                <article
                  key={day.ymd}
                  className={`flex min-w-0 flex-col rounded-2xl border bg-[var(--surface)] p-3.5 transition-colors sm:p-4 ${
                    isToday
                      ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/20'
                      : 'border-[var(--border)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`inline-flex h-8 min-w-[44px] items-center justify-center rounded-lg px-2 text-xs font-semibold ${
                          isToday
                            ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                            : 'border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                        }`}
                      >
                        {day.shortLabel} {day.dayNum}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[var(--foreground)]">
                          {day.fullLabel}
                        </p>
                        {isToday && (
                          <p className="text-[11px] font-medium text-[var(--accent)]">Hoje</p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openAddMealSlot(day.ymd)}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-elevated)]"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Refeição</span>
                    </button>
                  </div>

                  {slots.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {slots.map((slot) => {
                        const linkedRecipe =
                          slot.kind === 'recipe' && slot.recipeId
                            ? recipeById.get(slot.recipeId) || null
                            : null;
                        return (
                          <div
                            key={slot.id}
                            className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                                  {MEAL_TYPE_LABELS[slot.mealType as MealType] || 'Refeição'}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[10px] text-[var(--muted)]">
                                  {slot.kind === 'recipe' ? (
                                    <>
                                      <ChefHat className="h-3 w-3" strokeWidth={1.75} />
                                      <span>Receita</span>
                                    </>
                                  ) : (
                                    <>
                                      <FileText className="h-3 w-3" strokeWidth={1.75} />
                                      <span>Anotação</span>
                                    </>
                                  )}
                                </span>
                              </div>

                              {linkedRecipe ? (
                                <button
                                  type="button"
                                  onClick={() => setDetailRecipeId(linkedRecipe.id)}
                                  className="mt-1 block max-w-full text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                                >
                                  {linkedRecipe.title}
                                </button>
                              ) : (
                                <p className="mt-1 text-sm font-medium text-[var(--foreground)]">
                                  {slot.title}
                                </p>
                              )}

                              {slot.note && (
                                <p className="mt-0.5 text-xs text-[var(--muted)]">{slot.note}</p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void duplicateMealSlot(selectedWeekKey, day.ymd, slot.id)
                                }
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                                title="Duplicar refeição"
                                aria-label="Duplicar refeição"
                              >
                                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditMealSlot(day.ymd, slot)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                                title="Mover de dia ou editar"
                                aria-label="Mover de dia ou editar"
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void removeMealSlot(selectedWeekKey, day.ymd, slot.id)
                                }
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--status-alert)]"
                                title="Remover refeição"
                                aria-label="Remover refeição"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          {/* Recipe Filters */}
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:p-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="relative sm:col-span-2">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={recipeSearch}
                  onChange={(e) => setRecipeSearch(e.target.value)}
                  placeholder="Buscar por título ou ingrediente..."
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] pl-9 pr-3 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none sm:text-sm"
                />
              </div>

              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                aria-label="Filtrar por categoria de receita"
                className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              >
                <option value="all">Todas as categorias</option>
                {RECIPE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter by home available ingredients */}
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)] sm:shrink-0">
                  <Filter className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>O que tenho em casa:</span>
                </div>
                <div className="flex flex-1 gap-2">
                  <input
                    type="text"
                    value={homeInput}
                    onChange={(e) => setHomeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddHomeTerm();
                      }
                    }}
                    placeholder="Ex.: frango, tomate, arroz"
                    className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleAddHomeTerm}
                    disabled={!homeInput.trim()}
                    className="min-h-[40px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
                  >
                    Filtrar
                  </button>
                </div>
              </div>

              {homeTerms.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {homeTerms.map((term) => (
                    <span
                      key={term}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]"
                    >
                      <span>{term}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveHomeTerm(term)}
                        className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--foreground)]"
                        aria-label={`Remover filtro ${term}`}
                      >
                        <X className="h-3 w-3" strokeWidth={2} />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setHomeTerms([]);
                      setHomeInput('');
                    }}
                    className="text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                  >
                    Limpar ingredientes
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Recipe Cards Grid */}
          {filteredRecipes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
              <p className="text-sm font-medium text-[var(--foreground)]">
                Nenhuma receita encontrada para os filtros atuais.
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Crie uma receita manualmente ou cole um texto com a opção de extração por IA.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredRecipes.map(({ recipe, match }) => (
                <article
                  key={recipe.id}
                  className="flex min-w-0 flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]">
                          {recipe.category}
                        </span>
                        {((recipe.sharedSpaceName &&
                          (coupleModeEnabled || recipe.sharedScope !== 'couple')) ||
                          (coupleModeEnabled && recipe.sharedScope === 'couple')) && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                            <Users className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                            <span>
                              {recipe.sharedSpaceName || 'Casal'}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
                        {recipe.prepTime && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" strokeWidth={1.75} />
                            {recipe.prepTime}
                          </span>
                        )}
                        <span>{recipe.ingredients.length} ingred.</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDetailRecipeId(recipe.id)}
                      className="mt-2 block text-left text-base font-semibold leading-snug text-[var(--foreground)] hover:text-[var(--accent)]"
                    >
                      {recipe.title}
                    </button>

                    {effectiveHomeTerms.length > 0 && match.matchedCount > 0 && (
                      <p className="mt-1.5 text-xs font-medium text-[var(--accent)]">
                        Combina com {match.matchedNames.join(', ')} ({match.matchedCount}/
                        {effectiveHomeTerms.length})
                      </p>
                    )}

                    {recipe.notes && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-[var(--muted)]">
                        {recipe.notes}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-3">
                    <button
                      type="button"
                      onClick={() => setDetailRecipeId(recipe.id)}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]"
                    >
                      <ChefHat className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      <span>Abrir / Cozinhar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void openRecipeShoppingExport(recipe)}
                      disabled={recipe.ingredients.length === 0}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
                      title="Enviar ingredientes para Lista de Compras"
                    >
                      <ShoppingCart className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      <span className="hidden sm:inline">Compras</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openAddMealSlot(todayYmd, recipe)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                      title="Adicionar ao cardápio da semana"
                    >
                      <CalendarPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditRecipeEditor(recipe)}
                      className="flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--foreground)]"
                      title="Editar receita"
                      aria-label="Editar receita"
                    >
                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Modals */}
      <RecipeDetailModal
        recipe={detailRecipe}
        onClose={() => setDetailRecipeId(null)}
        onEdit={openEditRecipeEditor}
        onDelete={deleteRecipe}
        onSendIngredients={(rec) => void openRecipeShoppingExport(rec)}
        onScheduleInWeek={(rec) => {
          setDetailRecipeId(null);
          openAddMealSlot(todayYmd, rec);
        }}
      />

      <RecipeEditorModal
        open={editorOpen}
        editingRecipe={editingRecipe}
        initialOpenAiPaste={editorOpenWithAi}
        onClose={() => setEditorOpen(false)}
        onSave={async (input) => {
          await saveRecipe(input);
        }}
        onOpenAiSettings={handleOpenAiSettings}
      />

      <MealSlotModal
        open={slotModalOpen}
        weekKey={selectedWeekKey}
        initialDayYmd={slotInitialDay}
        initialRecipe={slotInitialRecipe}
        editingSlot={editingSlotState}
        recipes={recipes}
        onClose={() => setSlotModalOpen(false)}
        onSave={async (payload) => {
          if (payload.editingSlotId && payload.editingFromDayYmd) {
            await updateMealSlot(
              selectedWeekKey,
              payload.editingFromDayYmd,
              payload.editingSlotId,
              {
                dayYmd: payload.dayYmd,
                mealType: payload.mealType,
                kind: payload.kind,
                recipeId: payload.recipeId,
                title: payload.title,
                note: payload.note,
              }
            );
          } else {
            await addMealSlot({
              weekKey: selectedWeekKey,
              dayYmd: payload.dayYmd,
              mealType: payload.mealType,
              kind: payload.kind,
              recipeId: payload.recipeId,
              title: payload.title,
              note: payload.note,
            });
          }
        }}
      />

      <SendToShoppingModal
        open={shoppingExportState.open}
        sourceLabel={shoppingExportState.sourceLabel}
        ingredients={shoppingExportState.ingredients}
        categories={shoppingCategories}
        existingShoppingItems={shoppingItems}
        onClose={() => setShoppingExportState((s) => ({ ...s, open: false }))}
        onConfirm={handleConfirmShoppingExport}
      />
    </div>
  );
};
