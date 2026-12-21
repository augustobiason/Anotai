import React, { useEffect, useMemo, useState } from 'react';
import { Check, Lock, ShoppingCart, Users, X } from 'lucide-react';
import { SheetDragHandle } from '../../../components/SheetDragHandle';
import { useAuth } from '../../../context/AuthContext';
import { useSwipeToDismiss } from '../../../hooks/useSwipeToDismiss';
import type { ShoppingCategory, ShoppingItem } from '../../financeiro/types/shopping';
import { normalizeShoppingName } from '../../financeiro/utils/shoppingHelpers';
import type { AggregatedShoppingIngredient } from '../types/mealPlan';

interface SendToShoppingModalProps {
  open: boolean;
  sourceLabel: string;
  ingredients: AggregatedShoppingIngredient[];
  categories: ShoppingCategory[];
  existingShoppingItems: ShoppingItem[];
  onClose: () => void;
  onConfirm: (category: ShoppingCategory, selectedNames: string[]) => Promise<void>;
}

export const SendToShoppingModal: React.FC<SendToShoppingModalProps> = ({
  open,
  sourceLabel,
  ingredients,
  categories,
  existingShoppingItems,
  onClose,
  onConfirm,
}) => {
  const { coupleModeEnabled } = useAuth();
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedKeys(new Set(ingredients.map((i) => i.key)));
    const preferred =
      categories.find((c) => c.id === 'cat_mercado') ||
      categories.find((c) => c.isShared) ||
      categories[0];
    setSelectedCategoryId(preferred?.id || '');
  }, [categories, ingredients, open]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === selectedCategoryId) || categories[0] || null,
    [categories, selectedCategoryId]
  );

  const pendingNormInTarget = useMemo(() => {
    if (!activeCategory) return new Set<string>();
    return new Set(
      existingShoppingItems
        .filter((it) => !it.checked && it.categoryId === activeCategory.id)
        .map((it) => normalizeShoppingName(it.name))
    );
  }, [activeCategory, existingShoppingItems]);

  const swipe = useSwipeToDismiss({
    open,
    enabled: !submitting,
    onClose,
  });

  if (!open) return null;

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allSelected = ingredients.length > 0 && selectedKeys.size === ingredients.length;

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(ingredients.map((i) => i.key)));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCategory || selectedKeys.size === 0 || submitting) return;
    setSubmitting(true);
    try {
      const chosen = ingredients
        .filter((i) => selectedKeys.has(i.key))
        .map((i) => i.name);
      await onConfirm(activeCategory, chosen);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!submitting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-shopping-title"
    >
      <div
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:max-w-lg sm:rounded-2xl"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" className="pt-3 !mt-0" />
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2
              id="send-shopping-title"
              className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]"
            >
              <ShoppingCart className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <span className="truncate">Enviar para Lista de Compras</span>
            </h2>
            <p className="mt-0.5 truncate text-xs text-[var(--muted)]">{sourceLabel}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            aria-label="Fechar modal"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            <div>
              <label className="mb-2 block text-xs font-medium text-[var(--foreground)]">
                Categoria destino na Lista de Compras
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {categories.map((cat) => {
                  const active = activeCategory?.id === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--foreground)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <span className="truncate">{cat.name}</span>
                      {coupleModeEnabled && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                          {cat.isShared ? (
                            <>
                              <Users className="h-3 w-3" strokeWidth={1.75} />
                              <span>Casal</span>
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3" strokeWidth={1.75} />
                              <span>Privada</span>
                            </>
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--foreground)]">
                  Desmarque o que você já tem em casa ({selectedKeys.size}/{ingredients.length})
                </p>
                {ingredients.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleAll}
                    className="text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    {allSelected ? 'Desmarcar todos' : 'Marcar todos'}
                  </button>
                )}
              </div>

              {ingredients.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] px-3 py-5 text-center text-xs text-[var(--muted)]">
                  Nenhum ingrediente encontrado para exportar.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]">
                  {ingredients.map((item) => {
                    const checked = selectedKeys.has(item.key);
                    const alreadyPending = pendingNormInTarget.has(
                      normalizeShoppingName(item.name)
                    );
                    return (
                      <label
                        key={item.key}
                        className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--surface)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleKey(item.key)}
                          className="sr-only"
                        />
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                              : 'border-[var(--border-strong)] bg-[var(--surface)]'
                          }`}
                        >
                          {checked && <Check className="h-3.5 w-3.5" strokeWidth={2.25} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-sm font-medium ${
                              checked
                                ? 'text-[var(--foreground)]'
                                : 'text-[var(--muted)] line-through'
                            }`}
                          >
                            {item.displayLabel}
                          </p>
                          {item.sources.length > 0 && (
                            <p className="truncate text-[11px] text-[var(--muted)]">
                              {item.sources.join(' • ')}
                            </p>
                          )}
                        </div>
                        {alreadyPending && (
                          <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                            Já na lista
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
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
              disabled={submitting || !activeCategory || selectedKeys.size === 0}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ShoppingCart className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>
                {submitting
                  ? 'Enviando...'
                  : `Enviar ${selectedKeys.size} item(ns)`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
