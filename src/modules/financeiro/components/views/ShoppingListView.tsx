import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ListChecks,
  Lock,
  Pencil,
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
  resolveItemListId,
} from '../../utils/shoppingHelpers';

export const ShoppingListView: React.FC = () => {
  const { user, isTestMode } = useFinance();
  const {
    ready,
    lists,
    activeListId,
    activeList,
    setActiveListId,
    createList,
    updateList,
    deleteList,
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
    updateCategory,
    deleteCategory,
    deleteCatalogSuggestion,
  } = useShoppingList();

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | 'all'>('all');
  const [targetCategoryId, setTargetCategoryId] = useState<string>(DEFAULT_CATEGORY_ID);
  const [itemDraft, setItemDraft] = useState('');
  const [pegosExpanded, setPegosExpanded] = useState(true);

  // List creation / edit / delete confirmation states
  const [newListOpen, setNewListOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListShared, setNewListShared] = useState(false);
  const [editingListOpen, setEditingListOpen] = useState(false);
  const [editListName, setEditListName] = useState('');
  const [editListShared, setEditListShared] = useState(false);
  const [confirmDeleteListId, setConfirmDeleteListId] = useState<string | null>(null);

  // Category creation / edit / delete confirmation states
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatShared, setNewCatShared] = useState(true);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatShared, setEditCatShared] = useState(true);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const newListInputRef = useRef<HTMLInputElement | null>(null);
  const editListInputRef = useRef<HTMLInputElement | null>(null);
  const newCatInputRef = useRef<HTMLInputElement | null>(null);
  const editCatInputRef = useRef<HTMLInputElement | null>(null);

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
    if (newListOpen) {
      const t = window.setTimeout(() => newListInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [newListOpen]);

  useEffect(() => {
    if (editingListOpen) {
      const t = window.setTimeout(() => editListInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [editingListOpen]);

  useEffect(() => {
    if (newCatOpen) {
      const t = window.setTimeout(() => newCatInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [newCatOpen]);

  useEffect(() => {
    if (editingCatId) {
      const t = window.setTimeout(() => editCatInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [editingCatId]);

  useEffect(() => {
    setEditingListOpen(false);
    setConfirmDeleteListId(null);
  }, [activeListId]);

  const pendingCountsByList = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (!item.checked) {
        const lid = resolveItemListId(item);
        map.set(lid, (map.get(lid) || 0) + 1);
      }
    }
    return map;
  }, [items]);

  const activeListItems = useMemo(
    () => items.filter((item) => resolveItemListId(item) === activeListId),
    [items, activeListId]
  );

  const pendingCountsByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of activeListItems) {
      if (!item.checked) {
        map.set(item.categoryId, (map.get(item.categoryId) || 0) + 1);
      }
    }
    return map;
  }, [activeListItems]);

  const totalPendingInActiveList = useMemo(
    () => activeListItems.filter((item) => !item.checked).length,
    [activeListItems]
  );

  const pendingSections = useMemo(
    () => groupPendingItemsByCategory(activeListItems, categories, selectedCategoryId, activeListId),
    [activeListItems, categories, selectedCategoryId, activeListId]
  );

  const checkedItems = useMemo(
    () =>
      activeListItems
        .filter(
          (item) =>
            item.checked &&
            (selectedCategoryId === 'all' || item.categoryId === selectedCategoryId)
        )
        .sort((a, b) =>
          (b.checkedAt || b.clientUpdatedAt).localeCompare(a.checkedAt || a.clientUpdatedAt)
        ),
    [activeListItems, selectedCategoryId]
  );

  const suggestions = useMemo(
    () =>
      buildSmartSuggestions({
        catalog,
        activeItems: activeListItems,
        activeListId,
        selectedCategoryId,
        query: itemDraft,
        categories,
        maxTotal: 12,
      }),
    [catalog, activeListItems, activeListId, selectedCategoryId, itemDraft, categories]
  );

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemDraft.trim();
    if (!trimmed) return;
    const catToUse = selectedCategoryId !== 'all' ? selectedCategoryId : targetCategoryId;
    const ok = await addItem(trimmed, catToUse, activeListId);
    if (ok) {
      setItemDraft('');
      inputRef.current?.focus();
    }
  };

  const handleAddSuggestion = async (name: string, categoryId: string) => {
    const ok = await addItem(name, categoryId, activeListId);
    if (ok && itemDraft.trim()) {
      setItemDraft('');
    }
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed) return;
    const created = await createList(trimmed, newListShared);
    if (created) {
      setNewListName('');
      setNewListOpen(false);
    }
  };

  const handleSaveListEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeList) return;
    const ok = await updateList(activeList.id, {
      name: editListName,
      isShared: editListShared,
    });
    if (ok) {
      setEditingListOpen(false);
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

  const handleSaveCategoryEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCatId) return;
    const ok = await updateCategory(editingCatId, {
      name: editCatName,
      isShared: editCatShared,
    });
    if (ok) {
      setEditingCatId(null);
    }
  };

  if (!ready) {
    return (
      <div className="flex min-h-[240px] items-center justify-center text-sm text-[var(--muted)]">
        Carregando listas de compras...
      </div>
    );
  }

  const activeCategory =
    selectedCategoryId !== 'all' ? categoryById.get(selectedCategoryId) : null;

  return (
    <div className="mx-auto w-full min-w-0 max-w-4xl space-y-5 overflow-x-hidden">
      {/* Subtle Couple Sync Status */}
      {!isTestMode && !hasCoupleSpace && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--muted)]">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Users size={14} className="shrink-0 text-[var(--accent)]" />
            <span className="min-w-0 break-words">
              Listas compartilhadas funcionam offline agora e sincronizam em tempo real assim que o casal estiver vinculado.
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

      {/* Multiple Shopping Lists Switcher */}
      <section aria-label="Suas listas de compras" className="w-full min-w-0 space-y-2.5">
        <div
          className="flex w-full min-w-0 items-center gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Listas de compras"
        >
          {lists.map((lst) => {
            const active = lst.id === activeListId;
            const pendingCount = pendingCountsByList.get(lst.id) || 0;
            return (
              <button
                key={lst.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveListId(lst.id)}
                title={lst.isShared ? 'Compartilhada com o casal' : 'Privada (Só minha)'}
                className={`inline-flex min-h-[44px] max-w-[220px] shrink-0 items-center gap-2 rounded-[var(--radius-md)] border px-3.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--surface)] text-[var(--foreground)] shadow-sm ring-1 ring-[var(--accent)]/25'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)]/60 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]'
                }`}
              >
                {lst.isShared ? (
                  <Users
                    size={14}
                    className={`shrink-0 ${active ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}
                    aria-hidden="true"
                  />
                ) : (
                  <Lock
                    size={13}
                    className={`shrink-0 ${active ? 'text-[var(--foreground)]' : 'text-[var(--muted)]'}`}
                    aria-hidden="true"
                  />
                )}
                <span className={`truncate ${active ? 'font-semibold' : ''}`}>{lst.name}</span>
                {pendingCount > 0 && (
                  <span
                    className={`shrink-0 rounded-[var(--radius-sm)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                        : 'bg-[var(--surface)] text-[var(--muted)]'
                    }`}
                  >
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setNewListOpen((v) => !v);
              setNewCatOpen(false);
              setEditingCatId(null);
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-transparent px-3.5 py-2 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Plus size={14} />
            <span>Nova Lista</span>
          </button>
        </div>

        {/* Inline New List Creator */}
        {newListOpen && (
          <form
            onSubmit={handleCreateList}
            className="card w-full min-w-0 space-y-3 border-[var(--border-strong)] bg-[var(--surface)] !p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                <ListChecks size={15} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">Criar nova lista de compras</span>
              </span>
              <button
                type="button"
                onClick={() => setNewListOpen(false)}
                className="icon-square-btn icon-square-btn--sm shrink-0"
                aria-label="Fechar criação de lista"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
              <input
                ref={newListInputRef}
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                maxLength={80}
                placeholder="Nome da lista (ex.: Churrasco, Viagem, Farmácia)..."
                aria-label="Nome da nova lista"
                className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
              />

              <button
                type="button"
                role="switch"
                aria-checked={newListShared}
                onClick={() => setNewListShared((v) => !v)}
                className={`inline-flex min-h-[44px] w-full shrink-0 items-center justify-between gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-xs font-medium transition-colors sm:w-auto ${
                  newListShared
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {newListShared ? <Users size={14} /> : <Lock size={14} />}
                  <span>{newListShared ? 'Compartilhada com o casal' : 'Privada (Só minha)'}</span>
                </span>
                <span
                  className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    newListShared ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                {newListShared
                  ? partnerName
                    ? `Todos os itens desta lista sincronizam com ${partnerName}.`
                    : 'Todos os itens desta lista ficam sincronizados para o casal.'
                  : 'Lista privada: visível exclusivamente na sua conta.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewListOpen(false)}
                  className="btn btn-secondary btn--sm min-h-[40px]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!newListName.trim()}
                  className="btn btn-primary btn--sm min-h-[40px] disabled:opacity-50"
                >
                  Criar lista
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Active List Context Header (with full Edit & Delete for every list) */}
        {activeList ? (
          <div className="w-full min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
            {editingListOpen ? (
              <form onSubmit={handleSaveListEdit} className="space-y-3">
                <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-center">
                  <input
                    ref={editListInputRef}
                    type="text"
                    value={editListName}
                    onChange={(e) => setEditListName(e.target.value)}
                    maxLength={80}
                    aria-label="Nome da lista"
                    className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
                  />

                  <button
                    type="button"
                    role="switch"
                    aria-checked={editListShared}
                    onClick={() => setEditListShared((v) => !v)}
                    className={`inline-flex min-h-[44px] w-full shrink-0 items-center justify-between gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-xs font-medium transition-colors sm:w-auto ${
                      editListShared
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {editListShared ? <Users size={14} /> : <Lock size={14} />}
                      <span>{editListShared ? 'Compartilhada com o casal' : 'Privada (Só minha)'}</span>
                    </span>
                    <span
                      className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                        editListShared
                          ? 'bg-[var(--accent)] justify-end'
                          : 'bg-[var(--border-strong)] justify-start'
                      }`}
                    >
                      <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--muted)]">
                    {editListShared !== activeList.isShared
                      ? editListShared
                        ? 'Ao salvar, a lista e seus itens serão compartilhados com o casal.'
                        : 'Ao salvar, a lista e seus itens passarão a ficar visíveis só para você.'
                      : 'Altere o nome ou o escopo de compartilhamento desta lista.'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingListOpen(false)}
                      className="btn btn-secondary btn--sm min-h-[40px]"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={!editListName.trim()}
                      className="btn btn-primary btn--sm min-h-[40px] disabled:opacity-50"
                    >
                      Salvar
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <span className="max-w-full truncate font-display text-base font-semibold text-[var(--foreground)]">
                    {activeList.name}
                  </span>
                  <span
                    className={`inline-flex max-w-full items-center gap-1 rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-medium ${
                      activeList.isShared
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                    }`}
                  >
                    {activeList.isShared ? (
                      <Users size={11} className="shrink-0" />
                    ) : (
                      <Lock size={11} className="shrink-0" />
                    )}
                    <span className="truncate">
                      {activeList.isShared
                        ? partnerName
                          ? `Casal · ${partnerName}`
                          : 'Compartilhada com o casal'
                        : 'Privada (Só minha)'}
                    </span>
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {confirmDeleteListId === activeList.id ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void deleteList(activeList.id);
                          setConfirmDeleteListId(null);
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--status-alert)] px-2.5 py-1 text-xs font-medium text-white"
                      >
                        Confirmar exclusão
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteListId(null)}
                        className="btn btn-secondary btn--sm min-h-[40px]"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditListName(activeList.name);
                          setEditListShared(activeList.isShared);
                          setEditingListOpen(true);
                          setConfirmDeleteListId(null);
                        }}
                        aria-label={`Editar lista ${activeList.name}`}
                        title="Editar lista"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteListId(activeList.id)}
                        aria-label={`Excluir lista ${activeList.name}`}
                        title="Excluir lista"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="card flex flex-col items-center justify-center gap-3 py-8 text-center">
            <p className="text-sm font-semibold text-[var(--foreground)]">
              Nenhuma lista de compras ativa
            </p>
            <p className="max-w-sm text-xs text-[var(--muted)]">
              Crie uma lista privada ou compartilhada para começar a organizar seus itens.
            </p>
            <button
              type="button"
              onClick={() => {
                setNewListShared(false);
                setNewListOpen(true);
              }}
              className="btn btn-primary btn--sm min-h-[40px]"
            >
              <Plus size={14} />
              <span>Criar nova lista</span>
            </button>
          </div>
        )}
      </section>

      {/* Horizontal Scrollable Internal Category Filter Bar */}
      <div className="w-full min-w-0 space-y-2">
        <div
          className="flex w-full min-w-0 items-center gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Categorias internas da lista"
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
            {totalPendingInActiveList > 0 && (
              <span
                className={`rounded-[var(--radius-sm)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums ${
                  selectedCategoryId === 'all'
                    ? 'bg-black/15 text-current'
                    : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                }`}
              >
                {totalPendingInActiveList}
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
                className={`inline-flex min-h-[44px] sm:min-h-[36px] max-w-[200px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className="truncate">{cat.name}</span>
                {count > 0 && (
                  <span
                    className={`shrink-0 rounded-[var(--radius-sm)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums ${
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
            onClick={() => {
              setNewCatOpen((open) => !open);
              setNewListOpen(false);
              setEditingCatId(null);
            }}
            className="inline-flex min-h-[44px] sm:min-h-[36px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Plus size={13} />
            <span>Nova Categoria</span>
          </button>
        </div>

        {/* Selected Category Quick Edit / Delete Bar */}
        {activeCategory && editingCatId !== activeCategory.id && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)]/70 px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-semibold text-[var(--foreground)]">
                {activeCategory.name}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]">
                {activeCategory.isShared ? <Users size={11} /> : <Lock size={11} />}
                <span>{activeCategory.isShared ? 'Compartilhada' : 'Privada'}</span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {confirmDeleteCatId === activeCategory.id ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void deleteCategory(activeCategory.id);
                      setConfirmDeleteCatId(null);
                      setSelectedCategoryId('all');
                    }}
                    className="inline-flex min-h-[36px] items-center rounded-[var(--radius-sm)] bg-[var(--status-alert)] px-2.5 py-1 text-xs font-medium text-white"
                  >
                    Confirmar exclusão
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCatId(null)}
                    className="btn btn-secondary btn--sm min-h-[36px]"
                  >
                    Cancelar
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCatId(activeCategory.id);
                      setEditCatName(activeCategory.name);
                      setEditCatShared(activeCategory.isShared);
                      setNewCatOpen(false);
                      setConfirmDeleteCatId(null);
                    }}
                    aria-label={`Editar categoria ${activeCategory.name}`}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                  >
                    <Pencil size={13} />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCatId(activeCategory.id)}
                    aria-label={`Excluir categoria ${activeCategory.name}`}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                  >
                    <Trash2 size={13} />
                    <span>Excluir</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Inline Category Creator */}
        {newCatOpen && (
          <form
            onSubmit={handleCreateCategory}
            className="card w-full min-w-0 space-y-3 border-[var(--border-strong)] bg-[var(--surface)] !p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">
                Nova categoria interna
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

            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
              <input
                ref={newCatInputRef}
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                maxLength={60}
                placeholder="Nome da categoria (ex.: Pet, Bebidas)..."
                aria-label="Nome da nova categoria"
                className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
              />

              <button
                type="button"
                role="switch"
                aria-checked={newCatShared}
                onClick={() => setNewCatShared((v) => !v)}
                className={`inline-flex min-h-[44px] w-full shrink-0 items-center justify-between gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-xs font-medium transition-colors sm:w-auto ${
                  newCatShared
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {newCatShared ? <Users size={14} /> : <Lock size={14} />}
                  <span>Compartilhar categoria</span>
                </span>
                <span
                  className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    newCatShared ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                A visibilidade dos itens continua seguindo o escopo da lista ativa.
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

        {/* Inline Category Editor */}
        {editingCatId && (
          <form
            onSubmit={handleSaveCategoryEdit}
            className="card w-full min-w-0 space-y-3 border-[var(--border-strong)] bg-[var(--surface)] !p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">
                Editar categoria
              </span>
              <button
                type="button"
                onClick={() => setEditingCatId(null)}
                className="icon-square-btn icon-square-btn--sm"
                aria-label="Fechar edição de categoria"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
              <input
                ref={editCatInputRef}
                type="text"
                value={editCatName}
                onChange={(e) => setEditCatName(e.target.value)}
                maxLength={60}
                placeholder="Nome da categoria..."
                aria-label="Nome da categoria"
                className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
              />

              <button
                type="button"
                role="switch"
                aria-checked={editCatShared}
                onClick={() => setEditCatShared((v) => !v)}
                className={`inline-flex min-h-[44px] w-full shrink-0 items-center justify-between gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-xs font-medium transition-colors sm:w-auto ${
                  editCatShared
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {editCatShared ? <Users size={14} /> : <Lock size={14} />}
                  <span>Compartilhar categoria</span>
                </span>
                <span
                  className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    editCatShared ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                Altere o nome ou defina se a categoria sincroniza com o casal.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCatId(null)}
                  className="btn btn-secondary btn--sm min-h-[40px]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!editCatName.trim()}
                  className="btn btn-primary btn--sm min-h-[40px] disabled:opacity-50"
                >
                  Salvar categoria
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Quick-Add Form + Smart Suggestions */}
      {activeList && (
      <div className="card w-full min-w-0 space-y-3 !p-3.5 sm:!p-4">
        <form onSubmit={handleQuickAdd} className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={itemDraft}
              onChange={(e) => setItemDraft(e.target.value)}
              maxLength={140}
              autoComplete="off"
              enterKeyHint="done"
              placeholder={
                activeList
                  ? `Adicionar item em ${activeList.name}...`
                  : 'Adicionar item (ex.: Frutas, Pão, Suco)...'
              }
              aria-label="Adicionar item na lista de compras"
              className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px]"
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

          <div className="flex min-w-0 items-center gap-2">
            <select
              value={selectedCategoryId !== 'all' ? selectedCategoryId : targetCategoryId}
              onChange={(e) => {
                const nextId = e.target.value;
                setTargetCategoryId(nextId);
                if (selectedCategoryId !== 'all') {
                  setSelectedCategoryId(nextId);
                }
              }}
              aria-label="Categoria do item"
              className="pf-select min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:w-48 sm:flex-none sm:!text-sm"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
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
                    className="inline-flex max-w-full items-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] transition-colors hover:border-[var(--border-strong)]"
                  >
                    <button
                      type="button"
                      onClick={() => void handleAddSuggestion(entry.name, entry.categoryId)}
                      className="inline-flex min-h-[38px] min-w-0 items-center gap-1.5 px-2.5 py-1 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                      title={`Adicionar "${entry.name}" em ${cat?.name || entry.categoryName}`}
                    >
                      <Plus size={12} className="shrink-0 text-[var(--accent)]" />
                      <span className="truncate">{entry.name}</span>
                      {selectedCategoryId === 'all' && (
                        <span className="shrink-0 text-[10px] text-[var(--muted)]">
                          · {cat?.name || entry.categoryName}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteCatalogSuggestion(entry.id)}
                      aria-label={`Remover ${entry.name} das sugestões`}
                      title="Remover das sugestões frequentes"
                      className="inline-flex min-h-[38px] min-w-[32px] shrink-0 items-center justify-center border-l border-[var(--border)] text-[var(--muted-soft)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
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
      )}

      {/* Pending Items Grouped by Internal Category */}
      {activeList && (pendingSections.length === 0 ? (
        <div className="card flex flex-col items-center justify-center gap-2 py-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] bg-[var(--surface-subtle)] text-[var(--muted)]">
            <ShoppingBag size={20} />
          </div>
          <p className="text-sm font-semibold text-[var(--foreground)]">
            {activeCategory
              ? `Nenhum item pendente em ${activeCategory.name}`
              : `${activeList?.name || 'Esta lista'} está em dia`}
          </p>
          <p className="max-w-sm text-xs text-[var(--muted)]">
            Adicione um item acima ou toque em uma sugestão frequente para preencher sua previsão de compras.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {pendingSections.map(({ category, items: sectionItems }) => (
            <section key={category.id} className="w-full min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <h3 className="!m-0 !bg-none !p-0 truncate font-display text-sm font-semibold text-[var(--foreground)]">
                    {category.name}
                  </h3>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                    {sectionItems.length} {sectionItems.length === 1 ? 'item' : 'itens'}
                  </span>
                  {confirmDeleteCatId === category.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void deleteCategory(category.id);
                          setConfirmDeleteCatId(null);
                          if (selectedCategoryId === category.id) setSelectedCategoryId('all');
                        }}
                        className="inline-flex min-h-[32px] items-center rounded-[var(--radius-sm)] bg-[var(--status-alert)] px-2 py-0.5 text-[11px] font-medium text-white"
                      >
                        Excluir
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCatId(null)}
                        className="btn btn-secondary btn--sm min-h-[32px] !px-2 !text-[11px]"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCatId(category.id);
                          setEditCatName(category.name);
                          setEditCatShared(category.isShared);
                          setNewCatOpen(false);
                          setConfirmDeleteCatId(null);
                        }}
                        aria-label={`Editar categoria ${category.name}`}
                        title="Editar categoria"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-soft)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCatId(category.id)}
                        aria-label={`Excluir categoria ${category.name}`}
                        title="Excluir categoria"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-soft)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="card divide-y divide-[var(--border)] overflow-hidden !p-0">
                {sectionItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-w-0 items-center gap-1 pr-1.5 transition-colors hover:bg-[var(--surface-subtle)]/55"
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
                      className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center py-2 text-left"
                    >
                      <span className="w-full break-words text-[15px] font-medium leading-snug text-[var(--foreground)]">
                        {item.name}
                      </span>
                      {item.isShared &&
                        item.addedByUid &&
                        item.addedByUid !== user.uid &&
                        item.addedByName && (
                          <span className="truncate text-[11px] text-[var(--muted)]">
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
      ))}

      {/* Collapsible Bottom "Pegos" Section */}
      {activeList && checkedItems.length > 0 && (
        <section className="w-full min-w-0 space-y-2 pt-2">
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
              onClick={() => void clearCheckedItems(selectedCategoryId, activeListId)}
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
                    className="flex min-w-0 items-center gap-1 pr-1.5 transition-colors hover:bg-[var(--surface-subtle)]/40"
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
                      className="flex min-h-[48px] min-w-0 flex-1 items-center justify-between gap-2 py-2 text-left"
                    >
                      <span className="min-w-0 flex-1 break-words text-[15px] text-[var(--muted)] line-through">
                        {item.name}
                      </span>
                      {selectedCategoryId === 'all' && (
                        <span className="max-w-[120px] shrink-0 truncate text-[11px] text-[var(--muted-soft)]">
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
