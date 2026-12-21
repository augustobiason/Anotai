import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAnotai } from '../../../../context/AnotaiContext';
import { useAuth } from '../../../../context/AuthContext';
import { SANDBOX_TEST_UID } from '../../../../utils/rbac';
import { useShoppingList } from '../../hooks/useShoppingList';
import {
  DEFAULT_CATEGORY_ID,
  buildSmartSuggestions,
  groupPendingItemsByCategory,
} from '../../utils/shoppingHelpers';
import { SpaceShoppingPanel } from '../SpaceShoppingPanel';

const COUPLE_NOTICE_DISMISSED_KEY = 'anotai_shopping_couple_notice_dismissed';

interface ShoppingListViewProps {
  onToast?: (message: string) => void;
}

export const ShoppingListView: React.FC<ShoppingListViewProps> = ({ onToast }) => {
  const { user, isTestMode, coupleModeEnabled } = useAuth();
  const { openProfile } = useAnotai();
  const currentUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || '';
  const {
    ready,
    coupleResolved,
    syncingNow,
    lastSyncAt,
    syncError,
    sharedCategoryCount,
    categories,
    items,
    catalog,
    hasCoupleSpace,
    partnerName,
    refreshNow,
    addItem,
    updateItem,
    toggleItemChecked,
    deleteItem,
    clearCheckedItems,
    createCategory,
    updateCategory,
    deleteCategory,
    deleteCatalogSuggestion,
  } = useShoppingList(onToast);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | 'all'>('all');
  const [targetCategoryId, setTargetCategoryId] = useState<string>(DEFAULT_CATEGORY_ID);
  const [itemDraft, setItemDraft] = useState('');
  const [suggestionsExpanded, setSuggestionsExpanded] = useState(false);
  const [pegosExpanded, setPegosExpanded] = useState(true);
  const [coupleNoticeDismissed, setCoupleNoticeDismissed] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        window.sessionStorage.getItem(COUPLE_NOTICE_DISMISSED_KEY) === '1'
      );
    } catch {
      return false;
    }
  });

  const dismissCoupleNotice = () => {
    setCoupleNoticeDismissed(true);
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(COUPLE_NOTICE_DISMISSED_KEY, '1');
      }
    } catch {
      // ignore sessionStorage restrictions
    }
  };

  // Item editing state
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editItemCategoryId, setEditItemCategoryId] = useState(DEFAULT_CATEGORY_ID);

  // Category creation / edit / delete confirmation states
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatShared, setNewCatShared] = useState(true);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatShared, setEditCatShared] = useState(true);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const editItemInputRef = useRef<HTMLInputElement | null>(null);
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
    if (editingItemId) {
      const t = window.setTimeout(() => editItemInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [editingItemId]);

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

  const pendingCountsByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (!item.checked) {
        map.set(item.categoryId, (map.get(item.categoryId) || 0) + 1);
      }
    }
    return map;
  }, [items]);

  const totalPending = useMemo(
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
        .sort((a, b) =>
          (b.checkedAt || b.clientUpdatedAt).localeCompare(a.checkedAt || a.clientUpdatedAt)
        ),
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

  const formattedSyncTime = useMemo(() => {
    if (!lastSyncAt) return '';
    const d = new Date(lastSyncAt);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }, [lastSyncAt]);

  const startEditItem = (item: (typeof items)[number]) => {
    const fallbackCatId = categoryById.has(item.categoryId)
      ? item.categoryId
      : categories[0]?.id || DEFAULT_CATEGORY_ID;
    setEditingItemId(item.id);
    setEditItemName(item.name);
    setEditItemCategoryId(fallbackCatId);
  };

  const handleSaveItemEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItemId) return;
    const ok = await updateItem(editingItemId, {
      name: editItemName,
      categoryId: editItemCategoryId,
    });
    if (ok) {
      setEditingItemId(null);
    }
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemDraft.trim();
    if (!trimmed) return;
    const catToUse = selectedCategoryId !== 'all' ? selectedCategoryId : targetCategoryId;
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
    const created = await createCategory(trimmed, coupleModeEnabled ? newCatShared : false);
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
    const preservedShared = categoryById.get(editingCatId)?.isShared ?? false;
    const ok = await updateCategory(editingCatId, {
      name: editCatName,
      isShared: coupleModeEnabled ? editCatShared : preservedShared,
    });
    if (ok) {
      setEditingCatId(null);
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

  const toggleNewCategoryOpen = () => {
    setNewCatOpen((open) => {
      const next = !open;
      if (next) {
        setNewCatShared(true);
      }
      return next;
    });
    setEditingCatId(null);
    setConfirmDeleteCatId(null);
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-5 overflow-x-hidden pb-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
            Lista de Compras
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            {coupleModeEnabled
              ? 'Checklist por categorias do casal e individuais, sem impacto no saldo financeiro.'
              : 'Checklist por categorias individuais e de grupos, sem impacto no saldo financeiro.'}
          </p>

          {(isTestMode || syncError || coupleModeEnabled) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {isTestMode ? (
                <span className="text-[var(--muted)]">Modo Sandbox local</span>
              ) : syncError ? (
                <span className="inline-flex items-center gap-1.5 text-[var(--status-alert)]">
                  <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
                  <span>Erro na sincronização: {syncError}</span>
                </span>
              ) : coupleModeEnabled ? (
                !coupleResolved ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--muted)]">
                    <RefreshCw size={12} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                    <span>Verificando vínculo do casal...</span>
                  </span>
                ) : hasCoupleSpace ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--muted)]">
                    <CheckCircle2
                      size={13}
                      className="shrink-0 text-[var(--status-ok)]"
                      aria-hidden="true"
                    />
                    <span>
                      {partnerName ? `Sincronizado com ${partnerName}` : 'Sincronizado com casal'} ·{' '}
                      <span className="tabular-nums">{sharedCategoryCount}</span>{' '}
                      {sharedCategoryCount === 1 ? 'lista' : 'listas'}
                      {formattedSyncTime ? (
                        <>
                          {' '}
                          · <span className="tabular-nums">{formattedSyncTime}</span>
                        </>
                      ) : null}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--status-alert)]">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
                      <span>Casal não vinculado — listas compartilhadas aguardando vínculo</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => openProfile('grupos')}
                      className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline"
                    >
                      Vincular casal
                    </button>
                  </span>
                )
              ) : null}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {!isTestMode && (
            <button
              type="button"
              onClick={() => void refreshNow()}
              disabled={syncingNow}
              aria-label="Atualizar lista de compras agora"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-60 sm:min-h-[40px]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncingNow ? 'motion-safe:animate-spin' : ''}`}
                strokeWidth={2}
                aria-hidden="true"
              />
              <span>{syncingNow ? 'Atualizando...' : 'Atualizar agora'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleNewCategoryOpen}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] sm:min-h-[40px]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Nova categoria</span>
          </button>
        </div>
      </header>

      {/* Horizontal Scrollable Categories Bar */}
      <section aria-label="Categorias de compras" className="w-full min-w-0 max-w-full space-y-2">
        <div
          className="flex w-full min-w-0 max-w-full items-center gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Categorias da lista de compras"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategoryId === 'all'}
            onClick={() => setSelectedCategoryId('all')}
            className={`inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
              selectedCategoryId === 'all'
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <span>Todas</span>
            {totalPending > 0 && (
              <span
                className={`rounded-[var(--radius-sm)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums ${
                  selectedCategoryId === 'all'
                    ? 'bg-black/15 text-current'
                    : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                }`}
              >
                {totalPending}
              </span>
            )}
          </button>

          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            const count = pendingCountsByCategory.get(cat.id) || 0;
            if (active) {
              return (
                <div
                  key={cat.id}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)] transition-colors"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    onClick={() => setSelectedCategoryId(cat.id)}
                    title={
                      coupleModeEnabled
                        ? cat.isShared
                          ? 'Compartilhada com o casal'
                          : 'Privada (Só minha)'
                        : undefined
                    }
                    className="inline-flex min-h-[44px] sm:min-h-[38px] max-w-[180px] items-center gap-1.5 py-1.5 pl-3 pr-2 text-xs font-semibold text-current"
                  >
                    {coupleModeEnabled &&
                      (cat.isShared ? (
                        <Users size={13} className="shrink-0 opacity-90" aria-hidden="true" />
                      ) : (
                        <Lock size={12} className="shrink-0 opacity-90" aria-hidden="true" />
                      ))}
                    <span className="truncate">{cat.name}</span>
                    {count > 0 && (
                      <span className="shrink-0 rounded-[var(--radius-sm)] bg-black/15 px-1.5 py-0.5 font-mono-tabular text-[11px] text-current tabular-nums">
                        {count}
                      </span>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center border-l border-current/20 pl-0.5 pr-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCatId(cat.id);
                        setEditCatName(cat.name);
                        setEditCatShared(cat.isShared);
                        setNewCatOpen(false);
                        setConfirmDeleteCatId(null);
                      }}
                      aria-label={`Editar categoria ${cat.name}`}
                      title="Editar categoria"
                      className="inline-flex min-h-[36px] min-w-[32px] items-center justify-center rounded-[var(--radius-sm)] text-current/90 transition-colors hover:bg-black/15 hover:text-current"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteCatId((prev) => (prev === cat.id ? null : cat.id));
                        setEditingCatId(null);
                        setNewCatOpen(false);
                      }}
                      aria-label={`Excluir categoria ${cat.name}`}
                      title="Excluir categoria"
                      className="inline-flex min-h-[36px] min-w-[32px] items-center justify-center rounded-[var(--radius-sm)] text-current/90 transition-colors hover:bg-black/15 hover:text-current"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => {
                  setSelectedCategoryId(cat.id);
                  setConfirmDeleteCatId(null);
                }}
                title={
                  coupleModeEnabled
                    ? cat.isShared
                      ? 'Compartilhada com o casal'
                      : 'Privada (Só minha)'
                    : undefined
                }
                className="inline-flex min-h-[44px] sm:min-h-[38px] max-w-[200px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                {coupleModeEnabled &&
                  (cat.isShared ? (
                    <Users size={13} className="shrink-0 opacity-85" aria-hidden="true" />
                  ) : (
                    <Lock size={12} className="shrink-0 opacity-85" aria-hidden="true" />
                  ))}
                <span className="truncate">{cat.name}</span>
                {count > 0 && (
                  <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={toggleNewCategoryOpen}
            className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Plus size={13} />
            <span>Nova Categoria</span>
          </button>
        </div>

        {/* Confirm delete banner (shown only after clicking Trash inside the active category pill) */}
        {activeCategory && confirmDeleteCatId === activeCategory.id && editingCatId !== activeCategory.id && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--status-alert)]/40 bg-[var(--status-alert-soft)]/50 px-3 py-2 text-xs">
            <span className="min-w-0 font-medium text-[var(--foreground)]">
              Excluir a categoria &ldquo;{activeCategory.name}&rdquo;?
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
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
                Nova categoria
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
                placeholder="Nome da categoria (ex.: Pet, Bebidas, Padaria)..."
                aria-label="Nome da nova categoria"
                className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
              />

              {coupleModeEnabled && (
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
                    <span>
                      {newCatShared ? 'Compartilhada com o casal' : 'Privada (Só minha)'}
                    </span>
                  </span>
                  <span
                    className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      newCatShared
                        ? 'bg-[var(--accent)] justify-end'
                        : 'bg-[var(--border-strong)] justify-start'
                    }`}
                  >
                    <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                  </span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                {coupleModeEnabled
                  ? newCatShared
                    ? partnerName
                      ? `Todos os itens desta categoria sincronizam com ${partnerName}.`
                      : 'Todos os itens desta categoria sincronizam com o casal.'
                    : 'Categoria privada: os itens ficam visíveis apenas na sua conta.'
                  : 'Categoria pessoal: os itens ficam visíveis apenas na sua conta.'}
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

              {coupleModeEnabled && (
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
                    <span>
                      {editCatShared ? 'Compartilhada com o casal' : 'Privada (Só minha)'}
                    </span>
                  </span>
                  <span
                    className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      editCatShared
                        ? 'bg-[var(--accent)] justify-end'
                        : 'bg-[var(--border-strong)] justify-start'
                    }`}
                  >
                    <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                  </span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                {coupleModeEnabled
                  ? categoryById.get(editingCatId)?.isShared !== editCatShared
                    ? editCatShared
                      ? 'Ao salvar, todos os itens desta categoria passam a sincronizar com o casal.'
                      : 'Ao salvar, todos os itens desta categoria passam a ficar visíveis só para você.'
                    : 'Altere o nome ou defina se a categoria é compartilhada com o casal ou privada.'
                  : 'Altere o nome da categoria.'}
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
      </section>

      {/* Quick-Add Form + Collapsible Smart Suggestions */}
      <div className="card w-full min-w-0 space-y-3 !p-3.5 sm:!p-4">
        <form
          onSubmit={handleQuickAdd}
          className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:items-center"
        >
          <div className="flex w-full min-w-0 flex-1 items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={itemDraft}
              onChange={(e) => setItemDraft(e.target.value)}
              maxLength={140}
              autoComplete="off"
              enterKeyHint="done"
              placeholder={
                activeCategory
                  ? `Adicionar item em ${activeCategory.name}...`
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

          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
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
              className="pf-select min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:w-52 sm:flex-none sm:!text-sm"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {coupleModeEnabled
                    ? `${cat.name} (${cat.isShared ? 'Casal' : 'Privada'})`
                    : cat.name}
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

        {/* Collapsible Frequent Suggestions Block (Collapsed by default) */}
        {suggestions.length > 0 && (
          <div className="border-t border-[var(--border)] pt-2.5">
            <button
              type="button"
              onClick={() => setSuggestionsExpanded((v) => !v)}
              aria-expanded={suggestionsExpanded}
              className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-1 text-left text-xs font-medium text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                {suggestionsExpanded ? (
                  <ChevronDown size={15} className="shrink-0" />
                ) : (
                  <ChevronRight size={15} className="shrink-0" />
                )}
                <Sparkles size={13} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">
                  {activeCategory
                    ? `Sugestões frequentes · ${activeCategory.name}`
                    : 'Sugestões frequentes'}
                </span>
                <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-[11px] tabular-nums">
                  {suggestions.length}
                </span>
              </span>
              <span className="shrink-0 text-[11px] text-[var(--muted-soft)]">
                {suggestionsExpanded ? 'Ocultar' : 'Mostrar'}
              </span>
            </button>

            {suggestionsExpanded && (
              <div className="mt-2 flex flex-wrap gap-1.5">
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
                        className="inline-flex min-h-[40px] min-w-0 items-center gap-1.5 px-2.5 py-1 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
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
                        className="inline-flex min-h-[40px] min-w-[34px] shrink-0 items-center justify-center border-l border-[var(--border)] text-[var(--muted-soft)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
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
            Adicione um produto acima para começar a organizar suas compras por categoria.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {pendingSections.map(({ category, items: sectionItems }) => (
            <section key={category.id} className="w-full min-w-0 space-y-1.5">
              {selectedCategoryId === 'all' && (
                <div className="flex min-w-0 items-center justify-between gap-2 px-1">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <h3 className="!m-0 !bg-none !p-0 truncate font-display text-sm font-semibold text-[var(--foreground)]">
                      {category.name}
                    </h3>
                    {coupleModeEnabled && (
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[10px] font-medium ${
                          category.isShared
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                        }`}
                      >
                        {category.isShared ? <Users size={10} /> : <Lock size={10} />}
                        <span>{category.isShared ? 'Casal' : 'Privada'}</span>
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                      {sectionItems.length}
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
                          className="inline-flex min-h-[36px] items-center rounded-[var(--radius-sm)] bg-[var(--status-alert)] px-2 py-0.5 text-[11px] font-medium text-white"
                        >
                          Excluir
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(null)}
                          className="btn btn-secondary btn--sm min-h-[36px] !px-2 !text-[11px]"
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
                          className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-soft)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(category.id)}
                          aria-label={`Excluir categoria ${category.name}`}
                          title="Excluir categoria"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-soft)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="card w-full min-w-0 divide-y divide-[var(--border)] overflow-hidden !p-0">
                {sectionItems.map((item) => {
                  const isEditing = editingItemId === item.id;
                  if (isEditing) {
                    return (
                      <form
                        key={item.id}
                        onSubmit={handleSaveItemEdit}
                        className="flex w-full min-w-0 flex-col gap-2.5 bg-[var(--surface-subtle)]/50 p-3"
                      >
                        <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            ref={editItemInputRef}
                            type="text"
                            value={editItemName}
                            onChange={(e) => setEditItemName(e.target.value)}
                            maxLength={140}
                            placeholder="Nome do produto..."
                            aria-label="Editar nome do produto"
                            className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
                          />
                          <select
                            value={editItemCategoryId}
                            onChange={(e) => setEditItemCategoryId(e.target.value)}
                            aria-label="Editar categoria do produto"
                            className="pf-select min-h-[44px] w-full min-w-0 !text-[16px] sm:w-48 sm:!text-sm"
                          >
                            {categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {coupleModeEnabled
                                  ? `${cat.name} (${cat.isShared ? 'Casal' : 'Privada'})`
                                  : cat.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingItemId(null)}
                            className="btn btn-secondary btn--sm min-h-[40px]"
                          >
                            <X size={14} />
                            <span>Cancelar</span>
                          </button>
                          <button
                            type="submit"
                            disabled={!editItemName.trim()}
                            className="btn btn-primary btn--sm min-h-[40px] disabled:opacity-50"
                          >
                            <Check size={14} />
                            <span>Salvar</span>
                          </button>
                        </div>
                      </form>
                    );
                  }

                  return (
                    <div
                      key={item.id}
                      className="flex w-full min-w-0 items-center gap-0.5 pr-1 transition-colors hover:bg-[var(--surface-subtle)]/55"
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={false}
                        aria-label={`Marcar ${item.name} como pego`}
                        onClick={() => void toggleItemChecked(item.id)}
                        className="flex min-h-[48px] min-w-[44px] shrink-0 items-center justify-center text-[var(--muted)]"
                      >
                        <span className="flex h-5 w-5 items-center justify-center rounded-[6px] border-2 border-[var(--border-strong)] bg-[var(--background)] transition-colors hover:border-[var(--accent)]" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggleItemChecked(item.id)}
                        className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center py-2 text-left"
                      >
                        <span className="w-full break-words [overflow-wrap:anywhere] text-[15px] font-medium leading-snug text-[var(--foreground)]">
                          {item.name}
                        </span>
                        {item.isShared &&
                          item.addedByUid &&
                          item.addedByUid !== currentUid &&
                          item.addedByName && (
                            <span className="truncate text-[11px] text-[var(--muted)]">
                              adicionado por {item.addedByName}
                            </span>
                          )}
                      </button>

                      <button
                        type="button"
                        onClick={() => startEditItem(item)}
                        aria-label={`Editar ${item.name}`}
                        title="Editar produto"
                        className="flex min-h-[44px] min-w-[40px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted-soft)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                      >
                        <Pencil size={15} />
                      </button>

                      <button
                        type="button"
                        onClick={() => void deleteItem(item.id)}
                        aria-label={`Excluir ${item.name}`}
                        title="Remover item"
                        className="flex min-h-[44px] min-w-[40px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted-soft)] transition-colors hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Collapsible Bottom "Pegos" Section */}
      {checkedItems.length > 0 && (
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
              onClick={() => void clearCheckedItems(selectedCategoryId)}
              className="btn btn-secondary btn--sm min-h-[40px]"
            >
              <Trash2 size={13} />
              <span>Limpar itens pegos</span>
            </button>
          </div>

          {pegosExpanded && (
            <div className="card w-full min-w-0 divide-y divide-[var(--border)] overflow-hidden !p-0 opacity-90">
              {checkedItems.map((item) => {
                const cat = categoryById.get(item.categoryId);
                const isEditing = editingItemId === item.id;
                if (isEditing) {
                  return (
                    <form
                      key={item.id}
                      onSubmit={handleSaveItemEdit}
                      className="flex w-full min-w-0 flex-col gap-2.5 bg-[var(--surface-subtle)]/50 p-3"
                    >
                      <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          ref={editItemInputRef}
                          type="text"
                          value={editItemName}
                          onChange={(e) => setEditItemName(e.target.value)}
                          maxLength={140}
                          placeholder="Nome do produto..."
                          aria-label="Editar nome do produto"
                          className="pf-input min-h-[44px] w-full min-w-0 flex-1 !text-[16px] sm:!text-sm"
                        />
                        <select
                          value={editItemCategoryId}
                          onChange={(e) => setEditItemCategoryId(e.target.value)}
                          aria-label="Editar categoria do produto"
                          className="pf-select min-h-[44px] w-full min-w-0 !text-[16px] sm:w-48 sm:!text-sm"
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {coupleModeEnabled
                                ? `${c.name} (${c.isShared ? 'Casal' : 'Privada'})`
                                : c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingItemId(null)}
                          className="btn btn-secondary btn--sm min-h-[40px]"
                        >
                          <X size={14} />
                          <span>Cancelar</span>
                        </button>
                        <button
                          type="submit"
                          disabled={!editItemName.trim()}
                          className="btn btn-primary btn--sm min-h-[40px] disabled:opacity-50"
                        >
                          <Check size={14} />
                          <span>Salvar</span>
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={item.id}
                    className="flex w-full min-w-0 items-center gap-0.5 pr-1 transition-colors hover:bg-[var(--surface-subtle)]/40"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={true}
                      aria-label={`Desmarcar ${item.name}`}
                      onClick={() => void toggleItemChecked(item.id)}
                      className="flex min-h-[48px] min-w-[44px] shrink-0 items-center justify-center"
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
                      <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[15px] text-[var(--muted)] line-through">
                        {item.name}
                      </span>
                      {selectedCategoryId === 'all' && (
                        <span className="max-w-[110px] shrink-0 truncate text-[11px] text-[var(--muted-soft)]">
                          {cat?.name || item.categoryName}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => startEditItem(item)}
                      aria-label={`Editar ${item.name}`}
                      title="Editar produto"
                      className="flex min-h-[44px] min-w-[40px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted-soft)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                    >
                      <Pencil size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => void deleteItem(item.id)}
                      aria-label={`Excluir ${item.name}`}
                      title="Remover item"
                      className="flex min-h-[44px] min-w-[40px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted-soft)] transition-colors hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Group & Friend Shared Shopping Lists */}
      <SpaceShoppingPanel
        uid={currentUid}
        displayName={user?.displayName || user?.email?.split('@')[0] || 'Você'}
        isTestMode={isTestMode}
        onToast={onToast}
      />

      {/* Dismissible Floating Couple Sync Notice */}
      {coupleModeEnabled && !isTestMode && !coupleNoticeDismissed && (
        <aside
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] left-4 right-4 z-40 flex items-start gap-2.5 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-xs text-[var(--muted)] shadow-[var(--shadow-popover)] sm:left-auto sm:right-6 sm:max-w-sm lg:bottom-6"
        >
          <Users size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-words leading-relaxed text-[var(--foreground)]">
              {hasCoupleSpace
                ? partnerName
                  ? `Categorias compartilhadas sincronizam em tempo real com ${partnerName}.`
                  : 'Categorias compartilhadas sincronizam em tempo real com o casal.'
                : 'Categorias compartilhadas funcionam offline e sincronizam em tempo real quando o casal estiver vinculado.'}
            </p>
            {!hasCoupleSpace && (
              <button
                type="button"
                onClick={() => openProfile('grupos')}
                className="inline-block font-semibold text-[var(--accent)] hover:underline"
              >
                Vincular casal
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={dismissCoupleNotice}
            aria-label="Fechar aviso"
            title="Fechar aviso"
            className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
          >
            <X size={14} />
          </button>
        </aside>
      )}
    </div>
  );
};
