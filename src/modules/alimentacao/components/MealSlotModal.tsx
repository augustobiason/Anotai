import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, FileText, Search, X } from 'lucide-react';
import { SheetDragHandle } from '../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../hooks/useSwipeToDismiss';
import type { MealRecipe, MealSlotEntry, MealType } from '../types/mealPlan';
import { MEAL_TYPE_LABELS, MEAL_TYPE_ORDER } from '../types/mealPlan';
import { getWeekDays, normalizeIngredientText } from '../utils/mealHelpers';

interface MealSlotModalProps {
  open: boolean;
  weekKey: string;
  initialDayYmd: string;
  initialMealType?: MealType;
  initialRecipe?: MealRecipe | null;
  editingSlot?: { dayYmd: string; slot: MealSlotEntry } | null;
  recipes: MealRecipe[];
  onClose: () => void;
  onSave: (payload: {
    editingFromDayYmd?: string;
    editingSlotId?: string;
    dayYmd: string;
    mealType: MealType;
    kind: 'recipe' | 'note';
    recipeId: string;
    title: string;
    note: string;
  }) => Promise<void>;
}

export const MealSlotModal: React.FC<MealSlotModalProps> = ({
  open,
  weekKey,
  initialDayYmd,
  initialMealType = 'almoco',
  initialRecipe = null,
  editingSlot = null,
  recipes,
  onClose,
  onSave,
}) => {
  const weekDays = useMemo(() => getWeekDays(weekKey), [weekKey]);

  const [dayYmd, setDayYmd] = useState(initialDayYmd);
  const [mealType, setMealType] = useState<MealType>(initialMealType);
  const [kind, setKind] = useState<'recipe' | 'note'>('recipe');
  const [recipeId, setRecipeId] = useState('');
  const [recipeQuery, setRecipeQuery] = useState('');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteDetails, setNoteDetails] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingSlot) {
      setDayYmd(editingSlot.dayYmd);
      setMealType(editingSlot.slot.mealType);
      setKind(editingSlot.slot.kind);
      setRecipeId(editingSlot.slot.recipeId);
      setNoteTitle(editingSlot.slot.kind === 'note' ? editingSlot.slot.title : '');
      setNoteDetails(editingSlot.slot.note || '');
    } else if (initialRecipe) {
      setDayYmd(initialDayYmd);
      setMealType(initialMealType);
      setKind('recipe');
      setRecipeId(initialRecipe.id);
      setNoteTitle('');
      setNoteDetails('');
    } else {
      setDayYmd(initialDayYmd);
      setMealType(initialMealType);
      setKind(recipes.length > 0 ? 'recipe' : 'note');
      setRecipeId(recipes[0]?.id || '');
      setNoteTitle('');
      setNoteDetails('');
    }
    setRecipeQuery('');
    setError('');
    setSaving(false);
  }, [editingSlot, initialDayYmd, initialMealType, initialRecipe, open, recipes]);

  const filteredRecipes = useMemo(() => {
    const q = normalizeIngredientText(recipeQuery);
    if (!q) return recipes;
    return recipes.filter(
      (r) =>
        normalizeIngredientText(r.title).includes(q) ||
        normalizeIngredientText(r.category).includes(q)
    );
  }, [recipeQuery, recipes]);

  const swipe = useSwipeToDismiss({
    open,
    enabled: !saving,
    onClose,
  });

  if (!open) return null;

  const selectedRecipe = recipes.find((r) => r.id === recipeId) || null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (kind === 'recipe') {
      if (!selectedRecipe) {
        setError('Selecione uma receita salva ou mude para Anotação livre.');
        return;
      }
      setSaving(true);
      try {
        await onSave({
          editingFromDayYmd: editingSlot?.dayYmd,
          editingSlotId: editingSlot?.slot.id,
          dayYmd,
          mealType,
          kind: 'recipe',
          recipeId: selectedRecipe.id,
          title: selectedRecipe.title,
          note: noteDetails.trim(),
        });
        onClose();
      } finally {
        setSaving(false);
      }
      return;
    }

    const cleanNoteTitle = noteTitle.trim();
    if (!cleanNoteTitle) {
      setError('Digite a anotação da refeição (ex.: Marmita ou Sobra do almoço).');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        editingFromDayYmd: editingSlot?.dayYmd,
        editingSlotId: editingSlot?.slot.id,
        dayYmd,
        mealType,
        kind: 'note',
        recipeId: '',
        title: cleanNoteTitle,
        note: noteDetails.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-slot-modal-title"
    >
      <div
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:max-w-lg sm:rounded-2xl"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" className="pt-3 !mt-0" />
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
          <h2 id="meal-slot-modal-title" className="text-base font-semibold text-[var(--foreground)]">
            {editingSlot ? 'Editar ou mover refeição' : 'Planejar refeição'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            aria-label="Fechar"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            {error && (
              <div className="rounded-xl border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                  Dia da semana
                </label>
                <select
                  value={dayYmd}
                  onChange={(e) => setDayYmd(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                >
                  {weekDays.map((d) => (
                    <option key={d.ymd} value={d.ymd}>
                      {d.shortLabel} • {d.dayNum} ({d.fullLabel})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                  Refeição
                </label>
                <select
                  value={mealType}
                  onChange={(e) => setMealType(e.target.value as MealType)}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                >
                  {MEAL_TYPE_ORDER.map((type) => (
                    <option key={type} value={type}>
                      {MEAL_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
              <button
                type="button"
                onClick={() => setKind('recipe')}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                  kind === 'recipe'
                    ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Receita salva</span>
              </button>
              <button
                type="button"
                onClick={() => setKind('note')}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                  kind === 'note'
                    ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Anotação livre</span>
              </button>
            </div>

            {kind === 'recipe' ? (
              <div className="space-y-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
                    strokeWidth={1.75}
                  />
                  <input
                    type="text"
                    value={recipeQuery}
                    onChange={(e) => setRecipeQuery(e.target.value)}
                    placeholder="Buscar receita salva..."
                    className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                  />
                </div>

                {filteredRecipes.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border)] px-3 py-4 text-center text-xs text-[var(--muted)]">
                    Nenhuma receita encontrada. Você pode usar Anotação livre ou criar uma receita no caderno.
                  </div>
                ) : (
                  <div className="max-h-52 divide-y divide-[var(--border)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]">
                    {filteredRecipes.map((rec) => {
                      const active = recipeId === rec.id;
                      return (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => setRecipeId(rec.id)}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--surface)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[var(--foreground)]">
                              {rec.title}
                            </p>
                            <p className="truncate text-[11px] text-[var(--muted)]">
                              {rec.category}
                              {rec.prepTime ? ` • ${rec.prepTime}` : ''}
                            </p>
                          </div>
                          {active && (
                            <span className="shrink-0 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-foreground)]">
                              Selecionada
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                  Anotação da refeição
                </label>
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Ex.: Marmita de frango, Sobra de ontem, Lanche fora..."
                  maxLength={200}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                Observação curta (opcional)
              </label>
              <input
                type="text"
                value={noteDetails}
                onChange={(e) => setNoteDetails(e.target.value)}
                placeholder="Ex.: Descongelar na noite anterior"
                maxLength={300}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? 'Salvando...' : editingSlot ? 'Salvar alteração' : 'Adicionar ao cardápio'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
