import React, { useEffect, useState } from 'react';
import {
  CalendarPlus,
  Check,
  ChefHat,
  Clock,
  Pencil,
  ShoppingCart,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { SheetDragHandle } from '../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../hooks/useSwipeToDismiss';
import type { MealRecipe } from '../types/mealPlan';
import { formatIngredientDisplay } from '../utils/mealHelpers';

interface RecipeDetailModalProps {
  recipe: MealRecipe | null;
  onClose: () => void;
  onEdit: (recipe: MealRecipe) => void;
  onDelete: (recipeId: string) => Promise<void>;
  onSendIngredients: (recipe: MealRecipe) => void;
  onScheduleInWeek: (recipe: MealRecipe) => void;
}

export const RecipeDetailModal: React.FC<RecipeDetailModalProps> = ({
  recipe,
  onClose,
  onEdit,
  onDelete,
  onSendIngredients,
  onScheduleInWeek,
}) => {
  const [cookingMode, setCookingMode] = useState(false);
  const [checkedIngredientIds, setCheckedIngredientIds] = useState<Set<string>>(new Set());
  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setCookingMode(false);
    setCheckedIngredientIds(new Set());
    setActiveStepIdx(null);
    setConfirmDelete(false);
    setDeleting(false);
  }, [recipe?.id]);

  const swipe = useSwipeToDismiss({
    open: Boolean(recipe),
    enabled: !deleting,
    onClose,
  });

  if (!recipe) return null;

  const toggleIngredient = (id: string) => {
    setCheckedIngredientIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete(recipe.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!deleting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="recipe-detail-title"
    >
      <div
        className="flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:max-w-2xl sm:rounded-2xl"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" className="pt-3 !mt-0" />
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]">
                {recipe.category}
              </span>
              {recipe.prepTime && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
                  <Clock className="h-3 w-3" strokeWidth={1.75} />
                  {recipe.prepTime}
                </span>
              )}
              {recipe.servings && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
                  <Users className="h-3 w-3" strokeWidth={1.75} />
                  {recipe.servings}
                </span>
              )}
            </div>
            <h2
              id="recipe-detail-title"
              className="mt-1.5 text-lg font-semibold leading-snug text-[var(--foreground)]"
            >
              {recipe.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            aria-label="Fechar receita"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Mode bar & quick actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={() => setCookingMode((v) => !v)}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
              cookingMode
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:border-[var(--border-strong)]'
            }`}
          >
            <ChefHat className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{cookingMode ? 'Modo Cozinha ativo' : 'Ativar Modo Cozinha'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onScheduleInWeek(recipe)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
            >
              <CalendarPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Usar no cardápio</span>
            </button>
            <button
              type="button"
              onClick={() => onSendIngredients(recipe)}
              disabled={recipe.ingredients.length === 0}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
            >
              <ShoppingCart className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Lista de compras</span>
            </button>
            <button
              type="button"
              onClick={() => onEdit(recipe)}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
              aria-label="Editar receita"
              title="Editar receita"
            >
              <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete((v) => !v)}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--status-alert)] hover:text-[var(--status-alert)]"
              aria-label="Excluir receita"
              title="Excluir receita"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {confirmDelete && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-4 py-2.5 text-xs sm:px-5">
            <span className="font-medium text-[var(--status-alert)]">
              Excluir esta receita do caderno?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[36px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-medium text-[var(--foreground)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="min-h-[36px] rounded-lg bg-[var(--status-alert)] px-3 py-1 font-medium text-white disabled:opacity-60"
              >
                {deleting ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">
          {/* Ingredients */}
          <section>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Ingredientes ({recipe.ingredients.length})
              </h3>
              {cookingMode && recipe.ingredients.length > 0 && (
                <span className="text-xs font-medium text-[var(--accent)]">
                  {checkedIngredientIds.size}/{recipe.ingredients.length} separados
                </span>
              )}
            </div>

            {recipe.ingredients.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">Nenhum ingrediente listado.</p>
            ) : cookingMode ? (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]">
                {recipe.ingredients.map((ing) => {
                  const checked = checkedIngredientIds.has(ing.id);
                  return (
                    <label
                      key={ing.id}
                      className="flex min-h-[48px] cursor-pointer items-center gap-3 px-3.5 py-2.5"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleIngredient(ing.id)}
                        className="sr-only"
                      />
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          checked
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                            : 'border-[var(--border-strong)] bg-[var(--surface)]'
                        }`}
                      >
                        {checked && <Check className="h-4 w-4" strokeWidth={2.25} />}
                      </span>
                      <span
                        className={`text-base leading-snug ${
                          checked
                            ? 'text-[var(--muted)] line-through'
                            : 'font-medium text-[var(--foreground)]'
                        }`}
                      >
                        {formatIngredientDisplay(ing)}
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <ul className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
                {recipe.ingredients.map((ing) => (
                  <li
                    key={ing.id}
                    className="flex items-start gap-2.5 text-sm text-[var(--foreground)]"
                  >
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                    <span>{formatIngredientDisplay(ing)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Preparation steps */}
          <section>
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
              Modo de preparo ({recipe.steps.length})
            </h3>
            {recipe.steps.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">Nenhum passo informado.</p>
            ) : (
              <ol className={cookingMode ? 'space-y-3' : 'space-y-2.5'}>
                {recipe.steps.map((step, idx) => {
                  const highlighted = cookingMode && activeStepIdx === idx;
                  return (
                    <li
                      key={`${recipe.id}_step_${idx}`}
                      onClick={() => {
                        if (cookingMode) {
                          setActiveStepIdx(highlighted ? null : idx);
                        }
                      }}
                      className={`rounded-xl border transition-colors ${
                        cookingMode ? 'cursor-pointer p-4' : 'p-3'
                      } ${
                        highlighted
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`flex shrink-0 items-center justify-center rounded-lg font-semibold ${
                            cookingMode ? 'h-8 w-8 text-sm' : 'h-6 w-6 text-xs'
                          } ${
                            highlighted
                              ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)]'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <p
                          className={`min-w-0 flex-1 leading-relaxed text-[var(--foreground)] ${
                            cookingMode ? 'text-base sm:text-lg' : 'text-sm'
                          }`}
                        >
                          {step}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {recipe.notes && (
            <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Observações
              </h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--foreground)]">
                {recipe.notes}
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
