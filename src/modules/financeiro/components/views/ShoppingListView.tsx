import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Lock,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useShoppingList } from '../../hooks/useShoppingList';
import {
  DEFAULT_CATEGORY_ID,
  buildSmartSuggestions,
  groupPendingItemsByCategory,
} from '../../utils/shoppingHelpers';

export const ShoppingListView: React.FC = () => {
  const { user, isTestMode } = useFinance();
  const {
    ready,
    categories,
    items,
    catalog,
    hasCoupleSpace,
    partnerName,
    addItem,
    toggleItemChecked,
    deleteItem,
    clearCheckedItems,
    createCategory,
    deleteCategory,
    deleteCatalogSuggestion,
  } = useShoppingList();

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | 'all'>('all');
  const [targetCategoryId, setTargetCategoryId] = useState<string>(DEFAULT_CATEGORY_ID);
  const [itemDraft, setItemDraft] = useState('');
  const [pegosExpanded, setPegosExpanded] = useState(true);

  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatShared, setNewCatShared] = useState(true);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const newCatInputRef = useRef<HTMLInputElement | null>(null);

  // Sync quick-add target category when user clicks a specific category pill
  useEffect(() => {
    if (selectedCategoryId !== 'all') {
      const exists = categories.some((c) => c.id === selectedCategoryId);
      if (exists) {
        setTargetCategoryId(selectedCategoryId);
      } else {
        setSelectedCategoryId('all');
      }
    } else if (!categories.some((c) => c.id === targetCategoryId)) {
      setTargetCategoryId(categories[0]?.id || DEFAULT_CATEGORY_ID);
    }
  }, [selectedCategoryId, categories, targetCategoryId]);

  useEffect(() => {
    if (newCatOpen) {
      const t = window.setTimeout(() => newCatInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [newCatOpen]);

  const pendingCountsByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (!item.checked) {
        map.set(item.categoryId, (map.get(item.categoryId) || 0) + 1);
      }
    }
    return map;
  }, [items]);

  const totalPendingCount = useMemo(
    () => items.filter((item) => !item.checked).length,
    [items]
  );

  const pendingSections = useMemo(
    () => groupPendingItemsByCategory(items, categories, selectedCategoryId),
    [items, categories, selectedCategoryId]
  );

  const checkedItems = useMemo(
    () =>
      items
        .filter(
          (item) =>
            item.checked &&
            (selectedCategoryId === 'all' || item.categoryId === selectedCategoryId)
        )
        .sort((a, b) => (b.checkedAt || b.clientUpdatedAt).localeCompare(a.checkedAt || a.clientUpdatedAt)),
    [items, selectedCategoryId]
  );

  const suggestions = useMemo(
    () =>
      buildSmartSuggestions({
        catalog,
        activeItems: items,
        selectedCategoryId,
        query: itemDraft,
        categories,
        maxTotal: 12,
      }),
    [catalog, items, selectedCategoryId, itemDraft, categories]
  );

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemDraft.trim();
    if (!trimmed) return;
    const catToUse =
      selectedCategoryId !== 'all' ? selectedCategoryId : targetCategoryId;
    const ok = await addItem(trimmed, catToUse);
    if (ok) {
      setItemDraft('');
      inputRef.current?.focus();
    }
  };

  const handleAddSuggestion = async (name: string, categoryId: string) => {
    const ok = await addItem(name, categoryId);
    if (ok && itemDraft.trim()) {
      setItemDraft('');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    const created = await createCategory(trimmed, newCatShared);
    if (created) {
      setNewCatName('');
      setNewCatOpen(false);
      setSelectedCategoryId(created.id);
      setTargetCategoryId(created.id);
    }
  };

  if (!ready) {
    return (
      <div className="flex min-h-[240px] items-center justify-center text-sm text-[var(--muted)]">
        Carregando lista de compras...
      </div>
    );
  }

  const activeCategory =
    selectedCategoryId !== 'all' ? categoryById.get(selectedCategoryId) : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Subtle Couple Sync Status (only shown when shared categories aren't linked to a couple yet) */}
      {!isTestMode && !hasCoupleSpace && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--muted)]">
          <div className="flex items-center gap-2 min-w-0">
            <Users size={14} className="shrink-0 text-[var(--accent)]" />
            <span>
              Categorias do casal funcionam offline agora e sincronizam automaticamente quando um parceiro estiver vinculado.
            </span>
          </div>
          <Link
            to="/financeiro/configuracoes?tab=geral"
            className="shrink-0 font-semibold text-[var(--accent)] hover:underline"
          >
            Vincular casal
          </Link>
        </div>
      )}

      {hasCoupleSpace && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5">
            <Users size={13} className="text-[var(--accent)]" />
            <span>
              {partnerName
                ? `Compartilhado com ${partnerName} nas categorias do casal`
                : 'Categorias do casal sincronizadas em tempo real'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock size={12} />
            <span>Categorias individuais privadas</span>
          </span>
        </div>
      )}

      {/* Horizontal Scrollable Category Filter Bar */}
      <div className="space-y-2">
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Categorias da lista de compras"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategoryId === 'all'}
            onClick={() => setSelectedCategoryId('all')}
            className={`inline-flex min-h-[44px] sm:min-h-[36px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
              selectedCategoryId === 'all'
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <span>Todas</span>
            {totalPendingCount > 0 && (
              <span
                className={`rounded-[var(--radius-sm)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums ${
                  selectedCategoryId === 'all'
                    ? 'bg-black/15 text-current'
                    : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                }`}
              >
                {totalPendingCount}
              </span>
            )}
          </button>

          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            const count = pendingCountsByCategory.get(cat.id) || 0;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategoryId(cat.id)}
                title={cat.isShared ? 'Compartilhada com o casal' : 'Individual (privada)'}
                className={`inline-flex min-h-[44px] sm:min-h-[36px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                {cat.isShared ? (
                  <Users
                    size={13}
                    className={active ? 'text-current' : 'text-[var(--accent)]'}
                    aria-hidden="true"
                  />
                ) : (
                  <Lock
                    size={12}
                    className={active ? 'text-current' : 'text-[var(--muted)]'}
                    aria-hidden="true"
                  />
                )}
                <span>{cat.name}</span>
                {count > 0 && (
                  <span
                    className={`rounded-[var(--radius-sm)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums ${
                      active
                        ? 'bg-black/15 text-current'
                        : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setNewCatOpen((open) => !open)}
            className="inline-flex min-h-[44px] sm:min-h-[36px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Plus size={13} />
            <span>Nova Categoria</span>
          </button>
        </div>

        {/* Inline Category Creator */}
        {newCatOpen && (
          <form
            onSubmit={handleCreateCategory}
            className="card space-y-3 border-[var(--border-strong)] bg-[var(--surface)] !p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">
                Nova categoria de compras
              </span>
              <button
                type="button"
                onClick={() => setNewCatOpen(false)}
                className="icon-square-btn icon-square-btn--sm"
                aria-label="Fechar criação de categoria"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <input
                ref={newCatInputRef}
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                maxLength={60}
                placeholder="Nome da categoria (ex.: Pet, Churrasco)..."
                aria-label="Nome da nova categoria"
                className="pf-input min-h-[44px] flex-1 !text-[16px] sm:!text-sm"
              />

              <button
                type="button"
                role="switch"
                aria-checked={newCatShared}
                onClick={() => setNewCatShared((v) => !v)}
                className={`inline-flex min-h-[44px] items-center justify-between gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-xs font-medium transition-colors ${
                  newCatShared
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {newCatShared ? <Users size={14} /> : <Lock size={14} />}
                  <span>Compartilhar com o casal</span>
                </span>
                <span
                  className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                    newCatShared ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                {newCatShared
                  ? 'Visível e editável por ambos em tempo real.'
                  : 'Privada: visível apenas na sua conta.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewCatOpen(false)}
                  className="btn btn-secondary btn--sm min-h-[40px]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!newCatName.trim()}
                  className="btn btn-primary btn--sm min-h-[40px] disabled:opacity-50"
                >
                  Criar categoria
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Quick-Add Form + Smart Suggestions */}
      <div className="card space-y-3 !p-3.5 sm:!p-4">
        <form onSubmit={handleQuickAdd} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={itemDraft}
              onChange={(e) => setItemDraft(e.target.value)}
              maxLength={140}
              autoComplete="off"
              enterKeyHint="done"
              placeholder="Adicionar item (ex.: Frutas, Pão, Suco)..."
              aria-label="Adicionar item na lista de compras"
              className="pf-input min-h-[44px] w-full flex-1 !text-[16px]"
            />
            <button
              type="submit"
              disabled={!itemDraft.trim()}
              aria-label="Adicionar item"
              className="btn btn-primary min-h-[44px] min-w-[44px] shrink-0 justify-center px-3.5 disabled:opacity-45 sm:hidden"
            >
              <Plus size={18} />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={selectedCategoryId !== 'all' ? selectedCategoryId : targetCategoryId}
              onChange={(e) => {
                const nextId = e.target.value;
                setTargetCategoryId(nextId);
                if (selectedCategoryId !== 'all') {
                  setSelectedCategoryId(nextId);
                }
              }}
              aria-label="Categoria de destino do item"
              className="pf-select min-h-[44px] flex-1 !text-[16px] sm:w-48 sm:flex-none sm:!text-sm"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} ({cat.isShared ? 'Casal' : 'Individual'})
                </option>
              ))}
            </select>

            <button
              type="submit"
              disabled={!itemDraft.trim()}
              aria-label="Adicionar item"
              className="btn btn-primary hidden min-h-[44px] min-w-[44px] shrink-0 justify-center px-4 disabled:opacity-45 sm:inline-flex"
            >
              <Plus size={17} />
              <span>Adicionar</span>
            </button>
          </div>
        </form>

        {/* Smart Suggestions Strip */}
        {suggestions.length > 0 && (
          <div className="border-t border-[var(--border)] pt-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles size={12} className="text-[var(--accent)]" />
                <span>
                  {itemDraft.trim()
                    ? 'Sugestões correspondentes'
                    : activeCategory
                      ? `Sugestões frequentes · ${activeCategory.name}`
                      : 'Sugestões frequentes'}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((entry) => {
                const cat = categoryById.get(entry.categoryId);
                return (
                  <div
                    key={entry.id}
                    className="inline-flex items-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] transition-colors hover:border-[var(--border-strong)]"
                  >
                    <button
                      type="button"
                      onClick={() => void handleAddSuggestion(entry.name, entry.categoryId)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 px-2.5 py-1 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                      title={`Adicionar "${entry.name}" em ${cat?.name || entry.categoryName}`}
                    >
                      <Plus size={12} className="shrink-0 text-[var(--accent)]" />
                      <span>{entry.name}</span>
                      {selectedCategoryId === 'all' && (
                        <span className="text-[10px] text-[var(--muted)]">
                          · {cat?.name || entry.categoryName}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteCatalogSuggestion(entry.id)}
                      aria-label={`Remover ${entry.name} das sugestões`}
                      title="Remover das sugestões frequentes"
                      className="inline-flex min-h-[38px] min-w-[32px] items-center justify-center border-l border-[var(--border)] text-[var(--muted-soft)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Pending Items Grouped by Category */}
      {pendingSections.length === 0 ? (
        <div className="card flex flex-col items-center justify-center gap-2 py-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] bg-[var(--surface-subtle)] text-[var(--muted)]">
            <ShoppingBag size={20} />
          </div>
          <p className="text-sm font-semibold text-[var(--foreground)]">
            {activeCategory
              ? `Nenhum item pendente em ${activeCategory.name}`
              : 'Sua lista de compras está em dia'}
          </p>
          <p className="max-w-sm text-xs text-[var(--muted)]">
            Adicione um item acima ou toque em uma sugestão frequente para preencher sua previsão de compras.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {pendingSections.map(({ category, items: sectionItems }) => (
            <section key={category.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="!m-0 !bg-none !p-0 font-display text-sm font-semibold text-[var(--foreground)] truncate">
                    {category.name}
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-medium ${
                      category.isShared
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                    }`}
                  >
                    {category.isShared ? <Users size={11} /> : <Lock size={11} />}
                    <span>{category.isShared ? 'Casal' : 'Individual'}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                    {sectionItems.length} {sectionItems.length === 1 ? 'item' : 'itens'}
                  </span>
                  {!category.isDefault && (
                    <button
                      type="button"
                      onClick={() => void deleteCategory(category.id)}
                      aria-label={`Excluir categoria ${category.name}`}
                      title="Excluir categoria personalizada"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-soft)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="card divide-y divide-[var(--border)] overflow-hidden !p-0">
                {sectionItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-1 pr-1.5 transition-colors hover:bg-[var(--surface-subtle)]/55"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={false}
                      aria-label={`Marcar ${item.name} como pego`}
                      onClick={() => void toggleItemChecked(item.id)}
                      className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center text-[var(--muted)]"
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-[6px] border-2 border-[var(--border-strong)] bg-[var(--background)] transition-colors hover:border-[var(--accent)]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void toggleItemChecked(item.id)}
                      className="flex min-h-[48px] flex-1 flex-col justify-center py-2 text-left"
                    >
                      <span className="text-[15px] font-medium leading-snug text-[var(--foreground)]">
                        {item.name}
                      </span>
                      {item.isShared &&
                        item.addedByUid &&
                        item.addedByUid !== user.uid &&
                        item.addedByName && (
                          <span className="text-[11px] text-[var(--muted)]">
                            adicionado por {item.addedByName}
                          </span>
                        )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void deleteItem(item.id)}
                      aria-label={`Excluir ${item.name}`}
                      title="Remover item"
                      className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted-soft)] transition-colors hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Custom empty-category deletion shortcut when filtering a custom category with 0 pending items */}
      {activeCategory && !activeCategory.isDefault && pendingSections.length === 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              void deleteCategory(activeCategory.id);
              setSelectedCategoryId('all');
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:border-[var(--status-alert)] hover:text-[var(--status-alert)]"
          >
            <Trash2 size={13} />
            <span>Excluir categoria "{activeCategory.name}"</span>
          </button>
        </div>
      )}

      {/* Collapsible Bottom "Pegos" Section */}
      {checkedItems.length > 0 && (
        <section className="space-y-2 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setPegosExpanded((v) => !v)}
              aria-expanded={pegosExpanded}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-md)] px-1.5 text-sm font-semibold text-[var(--muted)] hover:text-[var(--foreground)]"
            >
              {pegosExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <span>Pegos</span>
              <span className="rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-xs tabular-nums">
                {checkedItems.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void clearCheckedItems(selectedCategoryId)}
              className="btn btn-secondary btn--sm min-h-[40px]"
            >
              <Trash2 size={13} />
              <span>Limpar itens pegos</span>
            </button>
          </div>

          {pegosExpanded && (
            <div className="card divide-y divide-[var(--border)] overflow-hidden !p-0 opacity-85">
              {checkedItems.map((item) => {
                const cat = categoryById.get(item.categoryId);
                return (
                  <div
                    key={item.id}
                    className="flex items-center gap-1 pr-1.5 transition-colors hover:bg-[var(--surface-subtle)]/40"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={true}
                      aria-label={`Desmarcar ${item.name}`}
                      onClick={() => void toggleItemChecked(item.id)}
                      className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center"
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-[6px] bg-[var(--status-ok)] text-white">
                        <Check size={13} strokeWidth={2.75} />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void toggleItemChecked(item.id)}
                      className="flex min-h-[48px] flex-1 items-center justify-between gap-2 py-2 text-left"
                    >
                      <span className="text-[15px] text-[var(--muted)] line-through">
                        {item.name}
                      </span>
                      {selectedCategoryId === 'all' && (
                        <span className="shrink-0 text-[11px] text-[var(--muted-soft)]">
                          {cat?.name || item.categoryName}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void deleteItem(item.id)}
                      aria-label={`Excluir ${item.name}`}
                      title="Remover item"
                      className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted-soft)] transition-colors hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
