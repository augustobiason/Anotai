import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Flame,
  ArrowDown,
  ArrowUp,
  FolderKanban,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  Star,
  Trash2,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import type { Habit, KnowledgeRecord, LifeArea, Project } from '../types/anotai';
import {
  featuredKey,
  resolveFeaturedEntries,
  type FeaturedEntryRef,
} from '../utils/featured';
import { AreaIcon } from './AreaIcon';

interface FeaturedEditorModalProps {
  entries: FeaturedEntryRef[];
  projects: Project[];
  areas: LifeArea[];
  habits?: Habit[];
  records?: KnowledgeRecord[];
  onAdd: (entry: FeaturedEntryRef) => void;
  onRemove: (entry: FeaturedEntryRef) => void;
  onMove: (entry: FeaturedEntryRef, direction: -1 | 1) => void;
  onResetDefault: () => void;
  onClose: () => void;
}

export function FeaturedEditorModal({
  entries,
  projects,
  areas,
  habits = [],
  records = [],
  onAdd,
  onRemove,
  onMove,
  onResetDefault,
  onClose,
}: FeaturedEditorModalProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const pinnedSet = useMemo(() => new Set(entries.map(featuredKey)), [entries]);
  const resolvedPinned = useMemo(
    () => resolveFeaturedEntries(entries, projects, areas, habits, records),
    [entries, projects, areas, habits, records]
  );

  const normalize = (v: string) =>
    v
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const q = normalize(query);

  const activeProjects = useMemo(
    () =>
      projects
        .filter((p) => p.status !== 'arquivado')
        .filter((p) => !q || normalize(p.name).includes(q))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [projects, q]
  );

  const activeAreas = useMemo(
    () =>
      areas
        .filter((a) => !a.archived)
        .filter((a) => !q || normalize(a.name).includes(q))
        .sort((a, b) => a.order - b.order),
    [areas, q]
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="featured-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 pb-safe"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-3">
          <div>
            <h2 id="featured-modal-title" className="font-display text-lg font-semibold">
              Editar &ldquo;Em destaque&rdquo;
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Escolha quais projetos, áreas da vida ou módulos ficam fixados no menu lateral.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar editor de destaques"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-5 overflow-y-auto pr-0.5">
          {/* Currently pinned */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[var(--muted)]">
                Fixados agora ({resolvedPinned.length})
              </h3>
              <button
                type="button"
                onClick={onResetDefault}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
              >
                <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                Restaurar padrão
              </button>
            </div>

            {resolvedPinned.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--border)] px-3.5 py-3 text-xs text-[var(--muted)]">
                Nenhum item fixado. Adicione projetos ou áreas abaixo para criar atalhos rápidos.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--background)]">
                {resolvedPinned.map((item, idx) => {
                  const ref: FeaturedEntryRef = { kind: item.kind, id: item.id };
                  return (
                    <li
                      key={item.key}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {item.kind === 'module' && item.id === 'alimentacao' ? (
                          <UtensilsCrossed
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        ) : item.kind === 'module' && item.id === 'compras' ? (
                          <ShoppingCart
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        ) : item.kind === 'module' ? (
                          <Wallet
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        ) : item.kind === 'area' && item.areaIcon ? (
                          <AreaIcon
                            icon={item.areaIcon}
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                          />
                        ) : item.kind === 'habit' ? (
                          <Flame
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        ) : item.kind === 'record' ? (
                          <CheckSquare
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <FolderKanban
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        )}
                        <span className="truncate font-medium text-[var(--foreground)]">
                          {item.label}
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--muted-soft)]">
                          {item.meta}
                        </span>
                      </span>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => onMove(ref, -1)}
                          disabled={idx === 0}
                          aria-label={`Subir "${item.label}"`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMove(ref, 1)}
                          disabled={idx === resolvedPinned.length - 1}
                          aria-label={`Descer "${item.label}"`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemove(ref)}
                          aria-label={`Remover "${item.label}" dos destaques`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="flex items-center gap-1.5 text-[11px] text-[var(--muted-soft)]">
              <Star className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
              <span>
                Itens marcados com estrela em Projetos, Tarefas, Áreas e Biblioteca também aparecem automaticamente em Em destaque.
              </span>
            </p>
          </section>

          {/* Search available items */}
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-soft)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar projeto ou área para adicionar..."
              aria-label="Buscar projeto ou área para destacar"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] py-2 pl-8 pr-3 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-soft)]"
            />
          </div>

          {/* Modules catalog */}
          {(!q ||
            normalize('painel financeiro').includes(q) ||
            normalize('lista de compras').includes(q) ||
            normalize('alimentacao planejada').includes(q)) && (
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-[var(--muted)]">Módulos</h3>
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                {[
                  { id: 'financeiro', label: 'Painel Financeiro', icon: Wallet },
                  { id: 'compras', label: 'Lista de Compras', icon: ShoppingCart },
                  { id: 'alimentacao', label: 'Alimentação Planejada', icon: UtensilsCrossed },
                ]
                  .filter((mod) => !q || normalize(mod.label).includes(q))
                  .map((mod) => {
                    const ModIcon = mod.icon;
                    const ref: FeaturedEntryRef = { kind: 'module', id: mod.id };
                    const isPinned = pinnedSet.has(featuredKey(ref));
                    return (
                      <li key={mod.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                        <span className="flex min-w-0 items-center gap-2">
                          <ModIcon
                            className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                            strokeWidth={1.75}
                          />
                          <span className="truncate font-medium text-[var(--foreground)]">
                            {mod.label}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => (isPinned ? onRemove(ref) : onAdd(ref))}
                          aria-label={
                            isPinned
                              ? `Remover "${mod.label}" dos destaques`
                              : `Adicionar "${mod.label}" aos destaques`
                          }
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            isPinned
                              ? 'border-[var(--border)] text-[var(--muted)] hover:border-[var(--status-alert)]/40 hover:text-[var(--status-alert)]'
                              : 'border-[var(--border)] text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]'
                          }`}
                        >
                          {isPinned ? (
                            'Remover'
                          ) : (
                            <>
                              <Plus className="h-3 w-3" strokeWidth={2} />
                              Adicionar
                            </>
                          )}
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </section>
          )}

          {/* Projects catalog */}
          <section className="space-y-2">
            <h3 className="text-xs font-medium text-[var(--muted)]">Projetos</h3>
            {activeProjects.length === 0 ? (
              <p className="text-xs text-[var(--muted-soft)]">Nenhum projeto encontrado.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                {activeProjects.map((proj) => {
                  const ref: FeaturedEntryRef = { kind: 'project', id: proj.id };
                  const isPinned = pinnedSet.has(featuredKey(ref));
                  return (
                    <li
                      key={proj.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderKanban
                          className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                          strokeWidth={1.75}
                        />
                        <span className="truncate font-medium text-[var(--foreground)]">
                          {proj.name}
                        </span>
                        {proj.fronts.length > 0 && (
                          <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--muted-soft)]">
                            {proj.fronts.length}{' '}
                            {proj.fronts.length === 1 ? 'frente' : 'frentes'}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => (isPinned ? onRemove(ref) : onAdd(ref))}
                        aria-label={
                          isPinned
                            ? `Remover projeto "${proj.name}" dos destaques`
                            : `Adicionar projeto "${proj.name}" aos destaques`
                        }
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          isPinned
                            ? 'border-[var(--border)] text-[var(--muted)] hover:border-[var(--status-alert)]/40 hover:text-[var(--status-alert)]'
                            : 'border-[var(--border)] text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]'
                        }`}
                      >
                        {isPinned ? (
                          'Remover'
                        ) : (
                          <>
                            <Plus className="h-3 w-3" strokeWidth={2} />
                            Adicionar
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Life areas catalog */}
          <section className="space-y-2">
            <h3 className="text-xs font-medium text-[var(--muted)]">Áreas da vida</h3>
            {activeAreas.length === 0 ? (
              <p className="text-xs text-[var(--muted-soft)]">Nenhuma área encontrada.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                {activeAreas.map((area) => {
                  const ref: FeaturedEntryRef = { kind: 'area', id: area.id };
                  const isPinned = pinnedSet.has(featuredKey(ref));
                  return (
                    <li
                      key={area.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <AreaIcon
                          icon={area.icon}
                          className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                        />
                        <span className="truncate font-medium text-[var(--foreground)]">
                          {area.name}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => (isPinned ? onRemove(ref) : onAdd(ref))}
                        aria-label={
                          isPinned
                            ? `Remover área "${area.name}" dos destaques`
                            : `Adicionar área "${area.name}" aos destaques`
                        }
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          isPinned
                            ? 'border-[var(--border)] text-[var(--muted)] hover:border-[var(--status-alert)]/40 hover:text-[var(--status-alert)]'
                            : 'border-[var(--border)] text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]'
                        }`}
                      >
                        {isPinned ? (
                          'Remover'
                        ) : (
                          <>
                            <Plus className="h-3 w-3" strokeWidth={2} />
                            Adicionar
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <div className="mt-5 flex items-center justify-end border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
