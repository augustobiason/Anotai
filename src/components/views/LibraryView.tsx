import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  History,
  LayoutList,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Star,
  Table2,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import type {
  EpistemicType,
  PrivacyLevel,
  RecordType,
} from '../../types/anotai';
import {
  EPISTEMIC_LABELS,
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
  SELECTABLE_RECORD_TYPES,
} from '../../types/anotai';
import { extractUniqueTags, filterRecords, isSafeUrl } from '../../utils/domain';
import { formatShortDate } from '../../utils/format';

export function LibraryView({ embedded = false }: { embedded?: boolean } = {}) {
  const {
    records,
    areas,
    projects,
    setOpenRecordId,
    openQuickCapture,
    toggleFavoriteRecord,
    reorderRoutineTask,
  } = useAnotai();

  const [query, setQuery] = useState('');
  const [areaId, setAreaId] = useState('todas');
  const [projectId, setProjectId] = useState('todos');
  const [recordType, setRecordType] = useState<RecordType | 'todos'>('todos');
  const [epistemicType, setEpistemicType] = useState<EpistemicType | 'todos'>('todos');
  const [privacyLevel, setPrivacyLevel] = useState<PrivacyLevel | 'todos'>('todos');
  const [tag, setTag] = useState('todas');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [includeInbox, setIncludeInbox] = useState(false);
  const [viewMode, setViewMode] = useState<'lista' | 'tabela'>('lista');

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const allTags = useMemo(() => extractUniqueTags(records), [records]);

  const filtered = useMemo(
    () =>
      filterRecords(records, {
        query,
        areaId,
        projectId,
        frontName: 'todas',
        recordType,
        epistemicType,
        privacyLevel,
        tag,
        includeArchived,
        excludeInbox: !includeInbox && recordType !== 'entrada',
      }),
    [
      records,
      query,
      areaId,
      projectId,
      recordType,
      epistemicType,
      privacyLevel,
      tag,
      includeArchived,
      includeInbox,
    ]
  );

  const orderedIds = useMemo(() => filtered.map((r) => r.id), [filtered]);

  const hasActiveFilters =
    query.trim() !== '' ||
    areaId !== 'todas' ||
    projectId !== 'todos' ||
    recordType !== 'todos' ||
    epistemicType !== 'todos' ||
    privacyLevel !== 'todos' ||
    tag !== 'todas' ||
    includeArchived ||
    includeInbox;

  const clearFilters = () => {
    setQuery('');
    setAreaId('todas');
    setProjectId('todos');
    setRecordType('todos');
    setEpistemicType('todos');
    setPrivacyLevel('todos');
    setTag('todas');
    setIncludeArchived(false);
    setIncludeInbox(false);
  };

  return (
    <div className="space-y-6">
      <header
        className={`flex flex-col justify-between gap-4 sm:flex-row sm:items-end ${
          embedded ? 'sm:justify-end' : ''
        }`}
      >
        {!embedded && (
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">Biblioteca</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
              Base centralizada de notas, ideias, referências, fontes, decisões e oportunidades com
              histórico de versões e busca textual.
            </p>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2">
          <div className="inline-flex rounded-lg bg-[var(--surface-subtle)] p-1">
            <button
              type="button"
              onClick={() => setViewMode('lista')}
              aria-label="Visualização em lista editorial"
              aria-pressed={viewMode === 'lista'}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                viewMode === 'lista'
                  ? 'bg-[var(--surface)] text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode('tabela')}
              aria-label="Visualização em tabela densa"
              aria-pressed={viewMode === 'tabela'}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                viewMode === 'tabela'
                  ? 'bg-[var(--surface)] text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Tabela
            </button>
          </div>
          <button
            type="button"
            onClick={() => openQuickCapture({ recordType: 'nota' })}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Novo registro
          </button>
        </div>
      </header>

      {/* Filter Bar */}
      <section
        aria-label="Filtros da biblioteca"
        className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <div className="flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} aria-hidden="true" />
          <label htmlFor="lib-search" className="sr-only">
            Pesquisar na biblioteca
          </label>
          <input
            id="lib-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por título, texto, fonte ou etiqueta..."
            className="w-full bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <select
            value={areaId}
            onChange={(e) => setAreaId(e.target.value)}
            aria-label="Filtrar por área"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs"
          >
            <option value="todas">Todas as áreas</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Filtrar por projeto"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs"
          >
            <option value="todos">Todos os projetos</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={recordType}
            onChange={(e) => setRecordType(e.target.value as RecordType | 'todos')}
            aria-label="Filtrar por tipo de registro"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs"
          >
            <option value="todos">Todos os tipos</option>
            {SELECTABLE_RECORD_TYPES.map((t) => (
              <option key={t} value={t}>
                {RECORD_TYPE_LABELS[t]}
              </option>
            ))}
          </select>

          <select
            value={epistemicType}
            onChange={(e) => setEpistemicType(e.target.value as EpistemicType | 'todos')}
            aria-label="Filtrar por natureza da informação"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs"
          >
            <option value="todos">Todas as naturezas</option>
            {(Object.keys(EPISTEMIC_LABELS) as EpistemicType[]).map((k) => (
              <option key={k} value={k}>
                {EPISTEMIC_LABELS[k]}
              </option>
            ))}
          </select>

          <select
            value={privacyLevel}
            onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel | 'todos')}
            aria-label="Filtrar por privacidade"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs"
          >
            <option value="todos">Toda privacidade</option>
            {(['pessoal', 'restrito', 'sensivel'] as PrivacyLevel[]).map((lvl) => (
              <option key={lvl} value={lvl}>
                {PRIVACY_LABELS[lvl]}
              </option>
            ))}
          </select>

          <select
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            aria-label="Filtrar por etiqueta"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs"
          >
            <option value="todas">Todas as etiquetas</option>
            {allTags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[var(--muted)]">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeInbox}
                onChange={(e) => setIncludeInbox(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Incluir Entrada não triada
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Incluir arquivados
            </label>
          </div>
          <div className="flex items-center gap-4">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                Limpar filtros
              </button>
            )}
            <span className="font-mono-tabular">
              {filtered.length} {filtered.length === 1 ? 'registro' : 'registros'}
            </span>
          </div>
        </div>
      </section>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-14 text-center">
          <p className="text-sm font-medium text-[var(--foreground)]">
            Nenhum registro corresponde aos filtros atuais
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Tente ampliar a busca ou criar um novo item diretamente na Biblioteca.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
            >
              Limpar todos os filtros
            </button>
          )}
        </div>
      ) : viewMode === 'lista' ? (
        <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
          {filtered.map((rec, idx) => {
            const areaText = rec.areaIds
              .map((id) => areaById.get(id))
              .filter(Boolean)
              .join(', ');
            const projName = rec.projectId ? projectById.get(rec.projectId) : null;
            const isArchived = rec.status === 'arquivado' || rec.archivedAt !== null;

            return (
              <li key={rec.id} className="py-4">
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                  <button
                    type="button"
                    onClick={() => setOpenRecordId(rec.id)}
                    className="group min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2">
                      <h2 className="font-display text-lg font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                        {rec.title}
                      </h2>
                      {rec.privacyLevel !== 'pessoal' && (
                        <Lock
                          className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                          strokeWidth={1.75}
                          aria-label={`Privacidade: ${PRIVACY_LABELS[rec.privacyLevel]}`}
                        />
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      <span>{RECORD_TYPE_LABELS[rec.recordType]}</span>
                      {rec.epistemicType !== 'nao_definido' && (
                        <>
                          {' · '}
                          <span className="font-medium text-[var(--foreground)]">
                            {EPISTEMIC_LABELS[rec.epistemicType]}
                          </span>
                        </>
                      )}
                      {projName ? ` · ${projName}` : ''}
                      {rec.frontName ? ` / ${rec.frontName}` : ''}
                      {areaText ? ` · ${areaText}` : ''}
                      {rec.privacyLevel !== 'pessoal'
                        ? ` · ${PRIVACY_LABELS[rec.privacyLevel]}`
                        : ''}
                      {isArchived ? ' · Arquivado' : ''}
                    </p>
                    {rec.isLocked ? (
                      <p className="mt-1.5 text-xs text-[var(--muted-soft)]">
                        Conteúdo criptografado (AES-256-GCM) · clique para desbloquear o cofre.
                      </p>
                    ) : (
                      rec.content &&
                      rec.content !== rec.title && (
                        <p className="mt-1.5 line-clamp-2 max-w-3xl text-sm leading-relaxed text-[var(--muted)]">
                          {rec.content}
                        </p>
                      )
                    )}
                    {rec.tags.length > 0 && (
                      <p className="mt-1.5 text-xs text-[var(--muted-soft)]">
                        {rec.tags.map((t) => t.label).join(' · ')}
                      </p>
                    )}
                  </button>

                  <div className="flex shrink-0 items-center gap-2 text-xs text-[var(--muted-soft)]">
                    {rec.sourceUrl && isSafeUrl(rec.sourceUrl) && (
                      <a
                        href={rec.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Abrir link de "${rec.title}"`}
                        className="text-[var(--muted)] hover:text-[var(--accent)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <span className="font-mono-tabular inline-flex items-center gap-1">
                      {rec.version > 1 && <History className="h-3 w-3" aria-hidden="true" />}v
                      {rec.version}
                    </span>
                    <span className="font-mono-tabular">{formatShortDate(rec.updatedAt)}</span>
                    <button
                      type="button"
                      onClick={() => void toggleFavoriteRecord(rec.id)}
                      aria-label={
                        rec.isFavorite
                          ? `Remover "${rec.title}" dos favoritos`
                          : `Favoritar "${rec.title}"`
                      }
                      aria-pressed={Boolean(rec.isFavorite)}
                      className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                        rec.isFavorite
                          ? 'text-[var(--accent)]'
                          : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                    </button>
                    {filtered.length > 1 && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => void reorderRoutineTask(rec.id, 'up', orderedIds)}
                          aria-label={`Mover "${rec.title}" para cima`}
                          className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === filtered.length - 1}
                          onClick={() => void reorderRoutineTask(rec.id, 'down', orderedIds)}
                          aria-label={`Mover "${rec.title}" para baixo`}
                          className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full min-w-[740px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)]">
                <th className="px-4 py-2.5 font-medium">Título</th>
                <th className="px-3 py-2.5 font-medium">Tipo</th>
                <th className="px-3 py-2.5 font-medium">Natureza</th>
                <th className="px-3 py-2.5 font-medium">Projeto / Área</th>
                <th className="px-3 py-2.5 font-medium">Privacidade</th>
                <th className="px-3 py-2.5 text-right font-medium">Versão</th>
                <th className="px-3 py-2.5 text-right font-medium">Atualizado</th>
                <th className="px-4 py-2.5 text-right font-medium">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filtered.map((rec, idx) => {
                const projName = rec.projectId ? projectById.get(rec.projectId) : null;
                const firstArea = rec.areaIds[0] ? areaById.get(rec.areaIds[0]) : null;
                return (
                  <tr
                    key={rec.id}
                    className="h-10 transition-colors hover:bg-[var(--surface-subtle)]/70"
                  >
                    <td className="max-w-[280px] overflow-hidden px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setOpenRecordId(rec.id)}
                        title={rec.title}
                        className="flex w-full items-center gap-1.5 truncate text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                      >
                        {rec.isLocked && (
                          <Lock
                            className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                            strokeWidth={1.75}
                            aria-label="Protegido no cofre"
                          />
                        )}
                        <span className="truncate">{rec.title}</span>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[var(--muted)]">
                      {RECORD_TYPE_LABELS[rec.recordType]}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[var(--muted)]">
                      {rec.epistemicType === 'nao_definido'
                        ? '—'
                        : EPISTEMIC_LABELS[rec.epistemicType]}
                    </td>
                    <td className="max-w-[180px] truncate px-3 py-2.5 text-[var(--muted)]">
                      {projName ?? firstArea ?? '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[var(--muted)]">
                      {PRIVACY_LABELS[rec.privacyLevel]}
                    </td>
                    <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right text-[var(--muted)]">
                      v{rec.version}
                    </td>
                    <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right text-[var(--muted)]">
                      {formatShortDate(rec.updatedAt)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      <div className="inline-flex items-center justify-end gap-0.5">
                        <button
                          type="button"
                          onClick={() => void toggleFavoriteRecord(rec.id)}
                          aria-label={
                            rec.isFavorite
                              ? `Remover "${rec.title}" dos favoritos`
                              : `Favoritar "${rec.title}"`
                          }
                          aria-pressed={Boolean(rec.isFavorite)}
                          className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                            rec.isFavorite
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                        </button>
                        {filtered.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void reorderRoutineTask(rec.id, 'up', orderedIds)}
                              aria-label={`Mover "${rec.title}" para cima`}
                              className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === filtered.length - 1}
                              onClick={() => void reorderRoutineTask(rec.id, 'down', orderedIds)}
                              aria-label={`Mover "${rec.title}" para baixo`}
                              className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
