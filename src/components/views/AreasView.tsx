import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Pencil,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import type { AreaIconKey, LifeArea } from '../../types/anotai';
import {
  EPISTEMIC_LABELS,
  PROJECT_STATUS_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import { sortWithFavoritesAndOrder, validateAreaInput } from '../../utils/domain';
import { formatShortDate } from '../../utils/format';
import {
  AREA_ICON_CATEGORY_LABELS,
  AREA_ICON_OPTIONS,
  AreaIcon,
  type AreaIconCategory,
} from '../AreaIcon';

export function AreasView({ embedded = false }: { embedded?: boolean } = {}) {
  const {
    areas,
    projects,
    records,
    selectedAreaId,
    setSelectedAreaId,
    openProjectWorkspace,
    openReviewsTab,
    openQuickCapture,
    setOpenRecordId,
    createArea,
    updateArea,
    reorderArea,
    toggleFavoriteArea,
  } = useAnotai();

  const [showArchived, setShowArchived] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingArea, setEditingArea] = useState<LifeArea | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState<AreaIconKey>('folder');
  const [error, setError] = useState('');

  const sortedAreas = useMemo(
    () => sortWithFavoritesAndOrder(areas, (a, b) => a.order - b.order),
    [areas]
  );
  const visibleAreas = useMemo(
    () => sortedAreas.filter((a) => (showArchived ? a.archived : !a.archived)),
    [sortedAreas, showArchived]
  );
  const visibleAreaIds = useMemo(() => visibleAreas.map((a) => a.id), [visibleAreas]);

  const selectedArea = useMemo(
    () => areas.find((a) => a.id === selectedAreaId) ?? null,
    [areas, selectedAreaId]
  );

  const openCreate = () => {
    setEditingArea(null);
    setName('');
    setDescription('');
    setIcon('folder');
    setError('');
    setFormOpen(true);
  };

  const openEdit = (area: LifeArea) => {
    setEditingArea(area);
    setName(area.name);
    setDescription(area.description);
    setIcon(area.icon);
    setError('');
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateAreaInput(name);
    if (!check.valid) {
      setError(check.errors.name ?? 'Nome inválido.');
      return;
    }
    if (editingArea) {
      await updateArea(editingArea.id, { name, description, icon });
    } else {
      await createArea({ name, description, icon });
    }
    setFormOpen(false);
  };

  if (selectedArea) {
    const areaProjects = projects.filter(
      (p) => p.areaIds.includes(selectedArea.id) && p.status !== 'arquivado'
    );
    const areaRecords = records.filter(
      (r) => r.areaIds.includes(selectedArea.id) && r.status !== 'arquivado'
    );

    return (
      <div className="space-y-8">
        <div>
          <button
            type="button"
            onClick={() => setSelectedAreaId(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Áreas da vida
          </button>

          <div className="mt-4 flex flex-col justify-between gap-4 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-end">
            <div className="flex items-start gap-3.5">
              <div className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)]">
                <AreaIcon icon={selectedArea.icon} className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-3xl font-semibold tracking-tight">
                  {selectedArea.name}
                </h1>
                {selectedArea.description && (
                  <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
                    {selectedArea.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {selectedArea.id === 'area-financas' && (
                <button
                  type="button"
                  onClick={() => openReviewsTab('financas')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
                >
                  Indicadores financeiros
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleFavoriteArea(selectedArea.id)}
                aria-label={selectedArea.isFavorite ? 'Remover dos favoritos' : 'Favoritar área'}
                aria-pressed={Boolean(selectedArea.isFavorite)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                  selectedArea.isFavorite
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${selectedArea.isFavorite ? 'fill-current' : ''}`} />
                {selectedArea.isFavorite ? 'Favorita' : 'Favoritar'}
              </button>
              <button
                type="button"
                onClick={() => openEdit(selectedArea)}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
              >
                <Pencil className="h-3.5 w-3.5" />
                Editar área
              </button>
              <button
                type="button"
                onClick={() =>
                  openQuickCapture({
                    recordType: 'nota',
                    areaIds: [selectedArea.id],
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo registro
              </button>
            </div>
          </div>
        </div>

        <section>
          <h2 className="border-b border-[var(--border)] pb-2.5 text-sm font-semibold">
            Projetos vinculados ({areaProjects.length})
          </h2>
          {areaProjects.length === 0 ? (
            <p className="py-6 text-sm text-[var(--muted)]">
              Nenhum projeto vinculado a esta área ainda.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {areaProjects.map((proj) => (
                <li key={proj.id}>
                  <button
                    type="button"
                    onClick={() => openProjectWorkspace(proj.id)}
                    className="group flex w-full flex-col justify-between gap-1 py-4 text-left sm:flex-row sm:items-baseline"
                  >
                    <div>
                      <p className="font-display text-base font-semibold group-hover:text-[var(--accent)]">
                        {proj.name}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--muted)]">{proj.purpose}</p>
                    </div>
                    <span className="shrink-0 text-xs text-[var(--muted)]">
                      {PROJECT_STATUS_LABELS[proj.status]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="border-b border-[var(--border)] pb-2.5 text-sm font-semibold">
            Registros nesta área ({areaRecords.length})
          </h2>
          {areaRecords.length === 0 ? (
            <p className="py-6 text-sm text-[var(--muted)]">
              Nenhum registro classificado nesta área ainda.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {areaRecords.map((rec) => (
                <li key={rec.id}>
                  <button
                    type="button"
                    onClick={() => setOpenRecordId(rec.id)}
                    className="group flex w-full flex-col justify-between gap-1 py-3.5 text-left sm:flex-row sm:items-baseline"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium group-hover:text-[var(--accent)]">
                        {rec.title}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--muted)]">
                        {RECORD_TYPE_LABELS[rec.recordType]}
                        {rec.epistemicType !== 'nao_definido'
                          ? ` · ${EPISTEMIC_LABELS[rec.epistemicType]}`
                          : ''}
                        {rec.frontName ? ` · ${rec.frontName}` : ''}
                      </p>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                      {formatShortDate(rec.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {formOpen && (
          <AreaFormModal
            editing={Boolean(editingArea)}
            name={name}
            description={description}
            icon={icon}
            error={error}
            onNameChange={(v) => {
              setName(v);
              if (error) setError('');
            }}
            onDescriptionChange={setDescription}
            onIconChange={setIcon}
            onSubmit={handleSave}
            onClose={() => setFormOpen(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header
        className={`flex flex-col justify-between gap-4 sm:flex-row sm:items-end ${
          embedded ? 'sm:justify-end' : ''
        }`}
      >
        {!embedded && (
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">Áreas da vida</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
              Estrutura principal do Anotaí. Personalize, reordene ou crie novas áreas conforme suas
              prioridades evoluírem.
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[var(--surface-subtle)] p-1">
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                !showArchived
                  ? 'bg-[var(--surface)] text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              Ativas
            </button>
            <button
              type="button"
              onClick={() => setShowArchived(true)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                showArchived
                  ? 'bg-[var(--surface)] text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              Arquivadas
            </button>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Nova área
          </button>
        </div>
      </header>

      {visibleAreas.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-12 text-center">
          <p className="text-sm text-[var(--muted)]">
            {showArchived ? 'Nenhuma área arquivada.' : 'Nenhuma área cadastrada.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          {visibleAreas.map((area, index) => {
            const projCount = projects.filter(
              (p) => p.areaIds.includes(area.id) && p.status !== 'arquivado'
            ).length;
            const recCount = records.filter(
              (r) => r.areaIds.includes(area.id) && r.status !== 'arquivado'
            ).length;

            return (
              <li
                key={area.id}
                className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:px-5 sm:py-4"
              >
                <button
                  type="button"
                  onClick={() => setSelectedAreaId(area.id)}
                  className="group flex min-w-0 flex-1 items-start gap-3.5 text-left"
                >
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--muted)] group-hover:text-[var(--accent)]">
                    <AreaIcon icon={area.icon} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                        {String(index + 1).padStart(2, '0')}.
                      </span>
                      <h2 className="font-display text-base font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
                        {area.name}
                      </h2>
                    </div>
                    {area.description && (
                      <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                        {area.description}
                      </p>
                    )}
                    <p className="font-mono-tabular mt-1.5 text-xs text-[var(--muted-soft)]">
                      {projCount} {projCount === 1 ? 'projeto' : 'projetos'} · {recCount}{' '}
                      {recCount === 1 ? 'registro' : 'registros'}
                    </p>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                  {!showArchived && (
                    <>
                      <button
                        type="button"
                        onClick={() => void toggleFavoriteArea(area.id)}
                        aria-label={
                          area.isFavorite
                            ? `Remover "${area.name}" dos favoritos`
                            : `Favoritar "${area.name}"`
                        }
                        aria-pressed={Boolean(area.isFavorite)}
                        className={`flex h-9 w-9 items-center justify-center rounded-md transition-colors ${
                          area.isFavorite
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${area.isFavorite ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => void reorderArea(area.id, 'up', visibleAreaIds)}
                        aria-label={`Mover "${area.name}" para cima`}
                        className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === visibleAreas.length - 1}
                        onClick={() => void reorderArea(area.id, 'down', visibleAreaIds)}
                        aria-label={`Mover "${area.name}" para baixo`}
                        className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(area)}
                    aria-label={`Editar "${area.name}"`}
                    className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateArea(area.id, { archived: !area.archived })}
                    aria-label={
                      area.archived ? `Restaurar "${area.name}"` : `Arquivar "${area.name}"`
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                  >
                    {area.archived ? (
                      <ArchiveRestore className="h-3.5 w-3.5" />
                    ) : (
                      <Archive className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {formOpen && (
        <AreaFormModal
          editing={Boolean(editingArea)}
          name={name}
          description={description}
          icon={icon}
          error={error}
          onNameChange={(v) => {
            setName(v);
            if (error) setError('');
          }}
          onDescriptionChange={setDescription}
          onIconChange={setIcon}
          onSubmit={handleSave}
          onClose={() => setFormOpen(false)}
        />
      )}
    </div>
  );
}

interface AreaFormModalProps {
  editing: boolean;
  name: string;
  description: string;
  icon: AreaIconKey;
  error: string;
  onNameChange: (v: string) => void;
  onDescriptionChange: (v: string) => void;
  onIconChange: (v: AreaIconKey) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

function AreaFormModal({
  editing,
  name,
  description,
  icon,
  error,
  onNameChange,
  onDescriptionChange,
  onIconChange,
  onSubmit,
  onClose,
}: AreaFormModalProps) {
  const [iconQuery, setIconQuery] = useState('');
  const [iconCategory, setIconCategory] = useState<AreaIconCategory | 'todos'>('todos');

  const selectedOption = useMemo(
    () => AREA_ICON_OPTIONS.find((o) => o.key === icon) ?? AREA_ICON_OPTIONS[0],
    [icon]
  );

  const filteredIcons = useMemo(() => {
    const normalize = (v: string) =>
      v
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
    const q = normalize(iconQuery);
    return AREA_ICON_OPTIONS.filter((opt) => {
      if (iconCategory !== 'todos' && !q && opt.category !== iconCategory) return false;
      if (!q) return true;
      return (
        normalize(opt.label).includes(q) ||
        normalize(opt.key).includes(q) ||
        normalize(opt.keywords ?? '').includes(q)
      );
    });
  }, [iconQuery, iconCategory]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="area-modal-title"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-3">
          <h2 id="area-modal-title" className="font-display text-lg font-semibold">
            {editing ? 'Editar área' : 'Nova área da vida'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar formulário de área"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-4 overflow-y-auto pr-0.5">
          <div>
            <label htmlFor="area-name" className="mb-1 block text-xs text-[var(--muted)]">
              Nome da área
            </label>
            <input
              id="area-name"
              type="text"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="Ex.: Cultura e literatura"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            />
            {error && (
              <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                {error}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="area-desc" className="mb-1 block text-xs text-[var(--muted)]">
              Finalidade / descrição
            </label>
            <textarea
              id="area-desc"
              rows={2}
              value={description}
              onChange={(e) => onDescriptionChange(e.target.value)}
              placeholder="Que tipo de objetivos, projetos e notas pertencem a esta área?"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            />
          </div>

          <fieldset className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <legend className="text-xs text-[var(--muted)]">
                Ícone vetorial ({AREA_ICON_OPTIONS.length} opções)
              </legend>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
                <AreaIcon icon={selectedOption.key} className="h-3.5 w-3.5 text-[var(--accent)]" />
                {selectedOption.label}
              </span>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-soft)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="search"
                value={iconQuery}
                onChange={(e) => setIconQuery(e.target.value)}
                placeholder="Filtrar ícones (ex.: música, casa, saúde, viagem)..."
                aria-label="Filtrar ícones da área"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] py-1.5 pl-8 pr-3 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-soft)]"
              />
            </div>

            {!iconQuery.trim() && (
              <div className="flex flex-wrap gap-1 border-b border-[var(--border)] pb-2">
                {(
                  ['todos', 'essenciais', 'vida', 'trabalho', 'cultura', 'organizacao'] as const
                ).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setIconCategory(cat)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                      iconCategory === cat
                        ? 'bg-[var(--surface-subtle)] text-[var(--accent)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {AREA_ICON_CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>
            )}

            {filteredIcons.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--muted)]">
                Nenhum ícone encontrado para &ldquo;{iconQuery}&rdquo;.
              </p>
            ) : (
              <div className="grid max-h-48 grid-cols-6 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-7">
                {filteredIcons.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onIconChange(opt.key)}
                    aria-label={opt.label}
                    aria-pressed={icon === opt.key}
                    title={opt.label}
                    className={`flex h-10 items-center justify-center rounded-lg border transition-colors ${
                      icon === opt.key
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] text-[var(--muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <AreaIcon icon={opt.key} className="h-4 w-4" />
                  </button>
                ))}
              </div>
            )}
          </fieldset>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="min-h-[40px] rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
          >
            {editing ? 'Salvar área' : 'Criar área'}
          </button>
        </div>
      </form>
    </div>
  );
}
