import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarCheck2,
  Compass,
  FileText,
  FolderKanban,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  Target,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { useGeminiKeyStatus } from '../hooks/useGeminiKeyStatus';
import { isGeminiKeyConfigError, requestAiSemanticSearch } from '../services/aiClient';
import type { AiSearchMatch } from '../types/anotai';
import { EPISTEMIC_LABELS, RECORD_TYPE_LABELS } from '../types/anotai';
import {
  partitionRecordsForAi,
  sanitizeRecordForAiPayload,
} from '../utils/aiPrivacy';
import { filterRecords, normalizeText } from '../utils/domain';
import { AreaIcon } from './AreaIcon';
import { ConfirmDialog } from './ConfirmDialog';
import { MissingGeminiKeyNotice } from './MissingGeminiKeyNotice';
import { formatShortDate } from '../utils/format';

const TIER_LABELS: Record<AiSearchMatch['tier'], string> = {
  Alta: 'Relevância alta',
  Média: 'Relevância média',
  Relacionada: 'Relacionada',
};

export function GlobalSearchModal() {
  const {
    searchOpen,
    setSearchOpen,
    setActiveModule,
    areas,
    objectives,
    projects,
    habits,
    records,
    isOnline,
    openAreaDetail,
    openProjectWorkspace,
    setOpenRecordId,
    openAiSettings,
  } = useAnotai();
  const { user } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);

  const [mode, setMode] = useState<'textual' | 'contextual'>('textual');
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);

  const [aiMatches, setAiMatches] = useState<AiSearchMatch[] | null>(null);
  const [aiSearchedQuery, setAiSearchedQuery] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiMissingKey, setAiMissingKey] = useState(false);
  const [allowedRestrictedIds, setAllowedRestrictedIds] = useState<string[]>([]);
  const [confirmRestrictedOpen, setConfirmRestrictedOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (geminiKey.configured) {
      setAiMissingKey(false);
      setAiError('');
    }
  }, [geminiKey.configured]);

  useEffect(() => {
    if (!searchOpen) return;
    setQuery('');
    setAiMatches(null);
    setAiSearchedQuery('');
    setAiError('');
    setAiMissingKey(false);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmRestrictedOpen) setSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, confirmRestrictedOpen, setSearchOpen]);

  const qNorm = normalizeText(query);

  const matchedAreas = useMemo(() => {
    if (!qNorm) return [];
    return areas
      .filter((a) => !a.archived && normalizeText(`${a.name} ${a.description}`).includes(qNorm))
      .slice(0, 4);
  }, [areas, qNorm]);

  const matchedProjects = useMemo(() => {
    if (!qNorm) return projects.slice(0, 3);
    return projects
      .filter((p) => normalizeText(`${p.name} ${p.purpose} ${p.fronts.join(' ')}`).includes(qNorm))
      .slice(0, 4);
  }, [projects, qNorm]);

  const matchedObjectives = useMemo(() => {
    if (!qNorm) return [];
    const tokens = qNorm.split(/\s+/).filter(Boolean);
    return objectives
      .filter((o) => {
        if (!includeArchived && o.status === 'arquivado') return false;
        const corpus = normalizeText(`${o.title} ${o.purpose} ${o.indicatorLabel}`);
        return tokens.every((t) => corpus.includes(t));
      })
      .slice(0, 4);
  }, [objectives, qNorm, includeArchived]);

  const matchedHabits = useMemo(() => {
    if (!qNorm) return [];
    const tokens = qNorm.split(/\s+/).filter(Boolean);
    return habits
      .filter((h) => {
        if (h.archived) return false;
        const corpus = normalizeText(`${h.name} ${h.description}`);
        return tokens.every((t) => corpus.includes(t));
      })
      .slice(0, 4);
  }, [habits, qNorm]);

  const matchedRecords = useMemo(() => {
    return filterRecords(records, {
      query,
      areaId: 'todas',
      projectId: 'todos',
      frontName: 'todas',
      recordType: 'todos',
      epistemicType: 'todos',
      privacyLevel: 'todos',
      tag: 'todas',
      includeArchived,
    }).slice(0, 10);
  }, [records, query, includeArchived]);

  const poolForAi = useMemo(
    () =>
      includeArchived
        ? records
        : records.filter((r) => r.status !== 'arquivado' && r.archivedAt === null),
    [records, includeArchived]
  );

  const aiPartition = useMemo(
    () => partitionRecordsForAi(poolForAi, new Set(allowedRestrictedIds)),
    [poolForAi, allowedRestrictedIds]
  );

  const recordById = useMemo(
    () => new Map(records.map((r) => [r.id, r])),
    [records]
  );

  const runContextualSearch = async () => {
    const clean = query.trim();
    if (clean.length < 3 || aiLoading) return;
    setAiError('');
    setAiMissingKey(false);
    if (!geminiKey.configured) {
      setAiMatches(null);
      setAiMissingKey(true);
      setAiError(
        'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para usar a busca contextual.'
      );
      return;
    }
    if (!isOnline) {
      setAiError(
        'Sem conexão com a internet. Alterne para "Textual (local)" para buscar offline.'
      );
      return;
    }
    if (aiPartition.eligible.length === 0) {
      setAiError('Não há registros elegíveis para busca contextual.');
      return;
    }
    setAiLoading(true);
    try {
      const sanitized = aiPartition.eligible
        .slice(0, 80)
        .map((r) => sanitizeRecordForAiPayload(r, 600));
      const res = await requestAiSemanticSearch({
        query: clean,
        records: sanitized,
        limit: 12,
      });
      setAiMatches(res.matches);
      setAiSearchedQuery(clean);
    } catch (err) {
      setAiMatches(null);
      setAiMissingKey(isGeminiKeyConfigError(err));
      setAiError(
        err instanceof Error ? err.message : 'Falha ao executar busca contextual com IA.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  if (!searchOpen) return null;

  const hasResults =
    matchedAreas.length > 0 ||
    matchedObjectives.length > 0 ||
    matchedProjects.length > 0 ||
    matchedHabits.length > 0 ||
    matchedRecords.length > 0;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-3 pb-safe pt-12 backdrop-blur-[2px] sm:pt-20"
        role="dialog"
        aria-modal="true"
        aria-label="Busca global no Anotaí"
        onClick={() => setSearchOpen(false)}
      >
        <div
          className="w-full max-w-2xl overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)]"
          onClick={(e) => e.stopPropagation()}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === 'contextual') void runContextualSearch();
            }}
            className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3"
          >
            {mode === 'contextual' ? (
              <Compass
                className="h-4 w-4 shrink-0 text-[var(--accent)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <Search
                className="h-4 w-4 shrink-0 text-[var(--muted)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <label htmlFor="global-search-input" className="sr-only">
              Pesquisar registros, projetos, áreas e fontes
            </label>
            <input
              id="global-search-input"
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                mode === 'contextual'
                  ? 'Descreva a ideia ou contexto e pressione Enter...'
                  : 'Buscar em notas, pautas, projetos, fontes ou etiquetas...'
              }
              className="w-full bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:outline-none"
            />
            {mode === 'contextual' && (
              <button
                type="submit"
                disabled={aiLoading || query.trim().length < 3 || !isOnline}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {aiLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>Buscar com IA</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              aria-label="Fechar busca"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2 text-xs text-[var(--muted)]">
            <div className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] p-0.5">
              <button
                type="button"
                aria-pressed={mode === 'textual'}
                onClick={() => {
                  setMode('textual');
                  setAiError('');
                }}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  mode === 'textual'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Textual (local)
              </button>
              <button
                type="button"
                aria-pressed={mode === 'contextual'}
                onClick={() => setMode('contextual')}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  mode === 'contextual'
                    ? 'bg-[var(--surface)] text-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Contextual (IA)
              </button>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Incluir arquivados
            </label>
          </div>

          {mode === 'contextual' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2 text-[11px] text-[var(--muted)]">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                <span>
                  <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                    {aiPartition.blockedSensitiveCount}
                  </span>{' '}
                  {aiPartition.blockedSensitiveCount === 1
                    ? 'Sensível excluído'
                    : 'Sensíveis excluídos'}
                  {' · '}
                  <span className="font-mono-tabular">{aiPartition.eligible.length}</span> no índice
                </span>
              </span>
              {aiPartition.pendingRestricted.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmRestrictedOpen(true)}
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  <Lock className="h-3 w-3" strokeWidth={1.8} />
                  <span>Incluir Restrito ({aiPartition.pendingRestricted.length})</span>
                </button>
              )}
              {allowedRestrictedIds.length > 0 && aiPartition.pendingRestricted.length === 0 && (
                <button
                  type="button"
                  onClick={() => setAllowedRestrictedIds([])}
                  className="hover:text-[var(--foreground)] hover:underline"
                >
                  Revogar Restrito
                </button>
              )}
            </div>
          )}

          <div className="max-h-[60vh] overflow-y-auto p-2">
            {mode === 'contextual' ? (
              <div className="space-y-3 p-2">
                {!geminiKey.configured && !aiError && (
                  <MissingGeminiKeyNotice onConfigure={openAiSettings} compact />
                )}

                {aiError &&
                  (aiMissingKey ? (
                    <MissingGeminiKeyNotice
                      message={aiError}
                      onConfigure={openAiSettings}
                      compact
                    />
                  ) : (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--status-alert-soft)] px-3.5 py-2.5 text-xs"
                    >
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-alert)]"
                        strokeWidth={1.75}
                      />
                      <span className="text-[var(--foreground)]">{aiError}</span>
                    </div>
                  ))}

                {aiLoading ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--muted)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                    <span>Calculando proximidade semântica com Gemini...</span>
                  </div>
                ) : aiMatches === null ? (
                  <div className="px-4 py-10 text-center text-xs leading-relaxed text-[var(--muted)]">
                    <p className="text-sm font-medium text-[var(--foreground)]">
                      Busca por significado e tema
                    </p>
                    <p className="mt-1">
                      Digite pelo menos 3 caracteres e clique em <strong>Buscar com IA</strong> (ou
                      pressione Enter) para encontrar notas relacionadas mesmo sem palavras exatas.
                    </p>
                  </div>
                ) : aiMatches.length === 0 ? (
                  <div className="px-4 py-10 text-center text-sm text-[var(--muted)]">
                    Nenhum registro próximo encontrado para &ldquo;{aiSearchedQuery}&rdquo;.
                  </div>
                ) : (
                  <div>
                    <p className="px-2.5 pb-1.5 text-xs font-medium text-[var(--muted)]">
                      Resultados contextuais para &ldquo;{aiSearchedQuery}&rdquo; ({aiMatches.length})
                    </p>
                    <ul className="divide-y divide-[var(--border)]">
                      {aiMatches.map((match) => {
                        const rec = recordById.get(match.recordId);
                        if (!rec) return null;
                        return (
                          <li key={match.recordId}>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenRecordId(rec.id);
                                setSearchOpen(false);
                              }}
                              className="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-subtle)]"
                            >
                              <div className="flex min-w-0 items-start gap-2.5">
                                <FileText
                                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]"
                                  strokeWidth={1.75}
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-[var(--foreground)]">
                                    {rec.title}
                                  </p>
                                  <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                                    <span
                                      className={
                                        match.tier === 'Alta'
                                          ? 'font-medium text-[var(--accent)]'
                                          : 'text-[var(--foreground)]'
                                      }
                                    >
                                      {TIER_LABELS[match.tier]}
                                    </span>
                                    {' · '}
                                    {RECORD_TYPE_LABELS[rec.recordType]}
                                    {rec.epistemicType !== 'nao_definido'
                                      ? ` · ${EPISTEMIC_LABELS[rec.epistemicType]}`
                                      : ''}
                                    {rec.frontName ? ` · ${rec.frontName}` : ''}
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                                {formatShortDate(rec.updatedAt)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            ) : !hasResults ? (
              <div className="px-4 py-10 text-center text-sm text-[var(--muted)]">
                Nenhum resultado encontrado para &ldquo;{query}&rdquo;.
              </div>
            ) : (
            <div className="space-y-3 p-1">
              {matchedAreas.length > 0 && (
                <div>
                  <p className="px-2.5 pb-1 text-xs font-medium text-[var(--muted)]">
                    Áreas da vida
                  </p>
                  <ul>
                    {matchedAreas.map((area) => (
                      <li key={area.id}>
                        <button
                          type="button"
                          onClick={() => {
                            openAreaDetail(area.id);
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <AreaIcon icon={area.icon} className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                            <span className="truncate font-medium">{area.name}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted-soft)]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {matchedProjects.length > 0 && (
                <div>
                  <p className="px-2.5 pb-1 text-xs font-medium text-[var(--muted)]">
                    {qNorm ? 'Projetos' : 'Projetos em destaque'}
                  </p>
                  <ul>
                    {matchedProjects.map((proj) => (
                      <li key={proj.id}>
                        <button
                          type="button"
                          onClick={() => {
                            openProjectWorkspace(proj.id);
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <FolderKanban className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                            <span className="truncate font-medium">{proj.name}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted-soft)]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {matchedObjectives.length > 0 && (
                <div>
                  <p className="px-2.5 pb-1 text-xs font-medium text-[var(--muted)]">Objetivos</p>
                  <ul>
                    {matchedObjectives.map((obj) => (
                      <li key={obj.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModule('objetivos');
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Target className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                            <span className="truncate font-medium">{obj.title}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted-soft)]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {matchedHabits.length > 0 && (
                <div>
                  <p className="px-2.5 pb-1 text-xs font-medium text-[var(--muted)]">Hábitos</p>
                  <ul>
                    {matchedHabits.map((hab) => (
                      <li key={hab.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModule('rotina');
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <CalendarCheck2 className="h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
                            <span className="truncate font-medium">{hab.name}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted-soft)]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {matchedRecords.length > 0 && (
                <div>
                  <p className="px-2.5 pb-1 text-xs font-medium text-[var(--muted)]">
                    {qNorm ? `Registros (${matchedRecords.length})` : 'Atualizados recentemente'}
                  </p>
                  <ul className="divide-y divide-[var(--border)]">
                    {matchedRecords.map((rec) => (
                      <li key={rec.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenRecordId(rec.id);
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            {rec.isLocked ? (
                              <Lock
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                                strokeWidth={1.75}
                                aria-label="Protegido no cofre"
                              />
                            ) : (
                              <FileText
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]"
                                strokeWidth={1.75}
                              />
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-[var(--foreground)]">
                                {rec.title}
                              </p>
                              <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                                {RECORD_TYPE_LABELS[rec.recordType]}
                                {rec.epistemicType !== 'nao_definido'
                                  ? ` · ${EPISTEMIC_LABELS[rec.epistemicType]}`
                                  : ''}
                                {rec.frontName ? ` · ${rec.frontName}` : ''}
                                {rec.sourceLabel ? ` · ${rec.sourceLabel}` : ''}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                            {formatShortDate(rec.updatedAt)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRestrictedOpen}
        title="Incluir registros Restritos na busca contextual?"
        description={`Autoriza incluir os registros abaixo no cálculo de relevância com IA nesta sessão? Registros Sensíveis continuam excluídos.\n\n${aiPartition.pendingRestricted
          .slice(0, 8)
          .map((r) => `• ${r.title}`)
          .join('\n')}${
          aiPartition.pendingRestricted.length > 8
            ? `\n• e mais ${aiPartition.pendingRestricted.length - 8} item(ns)`
            : ''
        }`}
        confirmLabel="Incluir nesta sessão"
        onCancel={() => setConfirmRestrictedOpen(false)}
        onConfirm={() => {
          setAllowedRestrictedIds((prev) =>
            Array.from(
              new Set([...prev, ...aiPartition.pendingRestricted.map((r) => r.id)])
            )
          );
          setConfirmRestrictedOpen(false);
        }}
      />
    </>
  );
}
