import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Plus,
  ShoppingBag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { subscribeSharedSpaces } from '../../../services/sharedSpacesService';
import {
  softDeleteSpaceShoppingItem,
  softDeleteSpaceShoppingList,
  subscribeSpaceShoppingCategories,
  subscribeSpaceShoppingItems,
  subscribeSpaceShoppingLists,
  upsertSpaceShoppingCategory,
  upsertSpaceShoppingItem,
  upsertSpaceShoppingList,
  type SpaceShoppingCategoryDoc,
  type SpaceShoppingItemDoc,
  type SpaceShoppingListDoc,
} from '../../../services/spaceModulesSync';
import type { SharedSpace } from '../../../types/sharedSpaces';

interface SpaceShoppingPanelProps {
  uid: string;
  displayName: string;
  isTestMode: boolean;
  onToast?: (message: string) => void;
}

export const SpaceShoppingPanel: React.FC<SpaceShoppingPanelProps> = ({
  uid,
  displayName,
  isTestMode,
  onToast,
}) => {
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const [expanded, setExpanded] = useState(true);
  const [selectedSpaceId, setSelectedSpaceId] = useState('');
  const [lists, setLists] = useState<SpaceShoppingListDoc[]>([]);
  const [selectedListId, setSelectedListId] = useState('');
  const [categories, setCategories] = useState<SpaceShoppingCategoryDoc[]>([]);
  const [items, setItems] = useState<SpaceShoppingItemDoc[]>([]);

  const [newListName, setNewListName] = useState('');
  const [creatingList, setCreatingList] = useState(false);
  const [confirmDeleteListId, setConfirmDeleteListId] = useState<string | null>(null);

  const [newCatName, setNewCatName] = useState('');
  const [showNewCat, setShowNewCat] = useState(false);

  const [itemDraft, setItemDraft] = useState('');
  const [selectedCatId, setSelectedCatId] = useState('geral');

  useEffect(() => {
    if (!uid) {
      setSpaces([]);
      return;
    }
    return subscribeSharedSpaces({
      uid,
      isTestMode,
      onSpaces: (next) => {
        const nonCouple = next.filter((s) => s.type !== 'couple');
        setSpaces(nonCouple);
      },
    });
  }, [uid, isTestMode]);

  useEffect(() => {
    if (spaces.length === 0) {
      setSelectedSpaceId('');
      return;
    }
    if (!spaces.some((s) => s.id === selectedSpaceId)) {
      setSelectedSpaceId(spaces[0].id);
    }
  }, [spaces, selectedSpaceId]);

  useEffect(() => {
    if (!uid || !selectedSpaceId) {
      setLists([]);
      setCategories([]);
      return;
    }
    const unsubLists = subscribeSpaceShoppingLists(selectedSpaceId, uid, isTestMode, (next) => {
      setLists(next);
    });
    const unsubCats = subscribeSpaceShoppingCategories(selectedSpaceId, uid, isTestMode, (next) => {
      setCategories(next);
    });
    return () => {
      unsubLists();
      unsubCats();
    };
  }, [selectedSpaceId, uid, isTestMode]);

  useEffect(() => {
    if (lists.length === 0) {
      setSelectedListId('');
      return;
    }
    if (!lists.some((l) => l.id === selectedListId)) {
      setSelectedListId(lists[0].id);
    }
  }, [lists, selectedListId]);

  useEffect(() => {
    if (!uid || !selectedSpaceId || !selectedListId) {
      setItems([]);
      return;
    }
    return subscribeSpaceShoppingItems(selectedSpaceId, selectedListId, uid, isTestMode, setItems);
  }, [selectedSpaceId, selectedListId, uid, isTestMode]);

  useEffect(() => {
    if (categories.length === 0) {
      setSelectedCatId('geral');
    } else if (selectedCatId !== 'geral' && !categories.some((c) => c.id === selectedCatId)) {
      setSelectedCatId(categories[0].id);
    }
  }, [categories, selectedCatId]);

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === selectedSpaceId) || null,
    [spaces, selectedSpaceId]
  );

  const pendingItems = useMemo(() => items.filter((i) => !i.checked), [items]);
  const checkedItems = useMemo(() => items.filter((i) => i.checked), [items]);

  if (spaces.length === 0) {
    return null;
  }

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || !selectedSpaceId) return;
    try {
      const created = await upsertSpaceShoppingList(selectedSpaceId, uid, isTestMode, {
        name: trimmed,
        sortOrder: lists.length + 1,
      });
      setNewListName('');
      setCreatingList(false);
      setSelectedListId(created.id);
      onToast?.(`Lista "${created.name}" criada para ${activeSpace?.name || 'o grupo'}.`);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível criar a lista.');
    }
  };

  const handleDeleteList = async (listId: string) => {
    if (!selectedSpaceId) return;
    try {
      await softDeleteSpaceShoppingList(selectedSpaceId, uid, listId, isTestMode);
      setConfirmDeleteListId(null);
      onToast?.('Lista do grupo removida.');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível remover a lista.');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed || !selectedSpaceId) return;
    try {
      const created = await upsertSpaceShoppingCategory(selectedSpaceId, uid, isTestMode, {
        name: trimmed,
        sortOrder: categories.length + 1,
      });
      setNewCatName('');
      setShowNewCat(false);
      setSelectedCatId(created.id);
      onToast?.(`Categoria "${created.name}" adicionada.`);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível criar a categoria.');
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemDraft.trim();
    if (!trimmed || !selectedSpaceId || !selectedListId) return;
    const cat = categories.find((c) => c.id === selectedCatId);
    try {
      await upsertSpaceShoppingItem({
        spaceId: selectedSpaceId,
        listId: selectedListId,
        uid,
        displayName,
        isTestMode,
        item: {
          name: trimmed,
          categoryId: cat?.id || 'geral',
          categoryName: cat?.name || 'Geral',
        },
      });
      setItemDraft('');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível adicionar o item.');
    }
  };

  const handleToggleItem = async (item: SpaceShoppingItemDoc) => {
    const nextChecked = !item.checked;
    try {
      await upsertSpaceShoppingItem({
        spaceId: selectedSpaceId,
        listId: selectedListId,
        uid,
        displayName,
        isTestMode,
        item: {
          id: item.id,
          name: item.name,
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          checked: nextChecked,
          checkedByUid: nextChecked ? uid : null,
          checkedByName: nextChecked ? displayName || 'Você' : null,
          checkedAt: nextChecked ? new Date().toISOString() : null,
        },
      });
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível atualizar o item.');
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await softDeleteSpaceShoppingItem(selectedSpaceId, selectedListId, uid, itemId, isTestMode);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Não foi possível remover o item.');
    }
  };

  const activeList = lists.find((l) => l.id === selectedListId) || null;

  return (
    <section
      aria-label="Listas de compras com amigos e grupos"
      className="card w-full min-w-0 space-y-4 !p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="inline-flex min-h-[40px] items-center gap-2 text-left"
        >
          {expanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
          )}
          <Layers className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
          <div>
            <h2 className="text-sm font-semibold text-[var(--foreground)]">
              Listas com Amigos & Grupos
            </h2>
            <p className="text-[11px] text-[var(--muted)]">
              Sincronizadas em tempo real com cada espaço compartilhado.
            </p>
          </div>
        </button>

        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)] tabular-nums">
          <Users className="h-3 w-3" strokeWidth={1.75} />
          <span>{spaces.length} {spaces.length === 1 ? 'espaço' : 'espaços'}</span>
        </span>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-[var(--border)] pt-3.5">
          {/* Space Selector */}
          <div className="flex flex-wrap items-center gap-2">
            {spaces.map((space) => {
              const active = space.id === selectedSpaceId;
              return (
                <button
                  key={space.id}
                  type="button"
                  onClick={() => {
                    setSelectedSpaceId(space.id);
                    setConfirmDeleteListId(null);
                  }}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {space.type === 'group' ? (
                    <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  ) : (
                    <Users className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  )}
                  <span className="truncate">{space.name}</span>
                  <span className="font-mono-tabular text-[11px] opacity-80 tabular-nums">
                    ({space.memberIds.length})
                  </span>
                </button>
              );
            })}
          </div>

          {/* Lists Strip for Selected Space */}
          <div className="flex flex-wrap items-center gap-2">
            {lists.map((list) => {
              const active = list.id === selectedListId;
              return (
                <div
                  key={list.id}
                  className={`inline-flex min-h-[40px] items-center overflow-hidden rounded-lg border text-xs font-medium ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedListId(list.id)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 px-3 py-1.5"
                  >
                    <ShoppingBag className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{list.name}</span>
                  </button>
                  {active && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteListId((prev) => (prev === list.id ? null : list.id))
                      }
                      aria-label={`Remover lista ${list.name}`}
                      className="flex min-h-[40px] min-w-[34px] items-center justify-center border-l border-current/20 hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => setCreatingList((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Nova lista no espaço</span>
            </button>
          </div>

          {activeList && confirmDeleteListId === activeList.id && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-alert)]/40 bg-[var(--status-alert-soft)]/60 px-3 py-2 text-xs">
              <span className="text-[var(--foreground)]">
                Remover a lista &ldquo;{activeList.name}&rdquo; para todo o grupo?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleDeleteList(activeList.id)}
                  className="min-h-[36px] rounded-md bg-[var(--status-alert)] px-2.5 text-xs font-medium text-white"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteListId(null)}
                  className="min-h-[36px] rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--foreground)]"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {creatingList && (
            <form onSubmit={handleCreateList} className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Ex.: Churrasco sábado, Viagem praia..."
                maxLength={120}
                className="min-h-[44px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[16px] text-[var(--foreground)] sm:text-sm"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={!newListName.trim()}
                  className="min-h-[44px] rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] disabled:opacity-50"
                >
                  Criar lista
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingList(false)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)]"
                  aria-label="Cancelar nova lista"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </form>
          )}

          {!activeList ? (
            <p className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-subtle)]/50 px-4 py-5 text-center text-xs text-[var(--muted)]">
              Crie uma lista em <strong>{activeSpace?.name}</strong> para compartilhar compras em tempo real.
            </p>
          ) : (
            <div className="space-y-3">
              {/* Quick Add Item + Category */}
              <form onSubmit={handleAddItem} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={itemDraft}
                  onChange={(e) => setItemDraft(e.target.value)}
                  placeholder={`Adicionar item em ${activeList.name}...`}
                  maxLength={140}
                  className="min-h-[44px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[16px] text-[var(--foreground)] sm:text-sm"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={selectedCatId}
                    onChange={(e) => setSelectedCatId(e.target.value)}
                    aria-label="Categoria do item no grupo"
                    className="min-h-[44px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[16px] text-[var(--foreground)] sm:w-40 sm:flex-none sm:text-sm"
                  >
                    <option value="geral">Geral</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowNewCat((v) => !v)}
                    aria-label="Nova categoria no grupo"
                    title="Nova categoria"
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:border-[var(--border-strong)]"
                  >
                    <Plus className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                  <button
                    type="submit"
                    disabled={!itemDraft.trim()}
                    className="min-h-[44px] shrink-0 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] disabled:opacity-50"
                  >
                    Adicionar
                  </button>
                </div>
              </form>

              {showNewCat && (
                <form onSubmit={handleCreateCategory} className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="Nova categoria (ex.: Bebidas, Carnes, Limpeza)..."
                    maxLength={80}
                    className="min-h-[44px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[16px] text-[var(--foreground)] sm:text-sm"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={!newCatName.trim()}
                      className="min-h-[44px] rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 text-xs font-medium text-[var(--accent)] disabled:opacity-50"
                    >
                      Salvar categoria
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewCat(false)}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)]"
                      aria-label="Fechar nova categoria"
                    >
                      <X className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </form>
              )}

              {/* Items List */}
              {pendingItems.length === 0 && checkedItems.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--muted)]">
                  Nenhum item nesta lista ainda. Adicione acima para sincronizar com todos.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--background)]">
                  {[...pendingItems, ...checkedItems].map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-1 pr-1.5 transition-colors hover:bg-[var(--surface-subtle)]/60"
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={item.checked}
                        aria-label={item.checked ? `Desmarcar ${item.name}` : `Marcar ${item.name} como pego`}
                        onClick={() => void handleToggleItem(item)}
                        className="flex min-h-[48px] min-w-[44px] shrink-0 items-center justify-center"
                      >
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-[6px] border-2 transition-colors ${
                            item.checked
                              ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                              : 'border-[var(--border-strong)] bg-[var(--surface)]'
                          }`}
                        >
                          {item.checked && <Check className="h-3 w-3" strokeWidth={2.75} />}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleToggleItem(item)}
                        className="flex min-h-[48px] min-w-0 flex-1 flex-col justify-center py-1.5 text-left"
                      >
                        <span
                          className={`break-words text-sm leading-snug ${
                            item.checked
                              ? 'text-[var(--muted)] line-through'
                              : 'font-medium text-[var(--foreground)]'
                          }`}
                        >
                          {item.name}
                        </span>
                        <span className="truncate text-[11px] text-[var(--muted)]">
                          {item.categoryName} · adicionado por {item.addedByName || 'Membro'}
                          {item.checked && item.checkedByName
                            ? ` · marcado por ${item.checkedByName}`
                            : ''}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteItem(item.id)}
                        aria-label={`Remover ${item.name}`}
                        className="flex min-h-[44px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
