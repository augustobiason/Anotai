import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowUpRight,
  Check,
  Compass,
  EyeOff,
  FileText,
  Loader2,
  Lock,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAnotai } from '../../context/AnotaiContext';
import { useGeminiKeyStatus } from '../../hooks/useGeminiKeyStatus';
import { isGeminiKeyConfigError, requestAiRadarSuggestions } from '../../services/aiClient';
import type {
  RadarItem,
  RadarItemStatus,
  RecordType,
} from '../../types/anotai';
import {
  EPISTEMIC_LABELS,
  RADAR_CATEGORY_LABELS,
  RADAR_PRIORITY_LABELS,
  RADAR_STATUS_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import {
  partitionRecordsForAi,
  sanitizeRecordForAiPayload,
} from '../../utils/aiPrivacy';
import { formatShortDate } from '../../utils/format';
import { normalizeRecordType } from '../../utils/domain';
import { ConfirmDialog } from '../ConfirmDialog';
import { MissingGeminiKeyNotice } from '../MissingGeminiKeyNotice';

type ConvertibleType = Exclude<RecordType, 'entrada' | 'compromisso'>;

const CONVERT_TYPES: Array<{ value: ConvertibleType; label: string }> = [
  { value: 'tarefa', label: 'Tarefa' },
  { value: 'nota', label: 'Nota' },
  { value: 'referencia', label: 'Referência' },
];

const STATUS_TABS: Array<{ id: RadarItemStatus; label: string }> = [
  { id: 'pendente', label: RADAR_STATUS_LABELS.pendente },
  { id: 'aceita', label: RADAR_STATUS_LABELS.aceita },
  { id: 'convertida', label: RADAR_STATUS_LABELS.convertida },
  { id: 'arquivada', label: RADAR_STATUS_LABELS.arquivada },
  { id: 'ignorada', label: RADAR_STATUS_LABELS.ignorada },
];

const PRIORITY_ORDER: Record<RadarItem['priority'], number> = {
  alta: 0,
  media: 1,
  baixa: 2,
};

export function RadarView() {
  const {
    radarItems,
    records,
    areas,
    projects,
    objectives,
    isOnline,
    addRadarItems,
    updateRadarItemStatus,
    convertRadarItemToRecord,
    deleteRadarItem,
    runLocalRadarScan,
    setOpenRecordId,
    openProjectWorkspace,
    openAiAssistant,
    openAiSettings,
    notify,
  } = useAnotai();
  const { user } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);

  const [activeTab, setActiveTab] = useState<RadarItemStatus>('pendente');
  const [allowedRestrictedIds, setAllowedRestrictedIds] = useState<string[]>([]);
  const [confirmRestrictedOpen, setConfirmRestrictedOpen] = useState(false);

  const [loadingAi, setLoadingAi] = useState(false);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiMissingKey, setAiMissingKey] = useState(false);

  useEffect(() => {
    if (geminiKey.configured) {
      setAiMissingKey(false);
      setAiError('');
    }
  }, [geminiKey.configured]);

  const [targetTypeById, setTargetTypeById] = useState<Record<string, ConvertibleType>>({});
  const [convertTarget, setConvertTarget] = useState<{
    item: RadarItem;
    recordType: ConvertibleType;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RadarItem | null>(null);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const mobileActionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mobileActionsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileActionsOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (mobileActionsRef.current && !mobileActionsRef.current.contains(e.target as Node)) {
        setMobileActionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [mobileActionsOpen]);

  const activeRecords = useMemo(
    () => records.filter((r) => r.status !== 'arquivado' && r.archivedAt === null),
    [records]
  );

  const allowedRestrictedSet = useMemo(
    () => new Set(allowedRestrictedIds),
    [allowedRestrictedIds]
  );

  const privacyPartition = useMemo(
    () => partitionRecordsForAi(activeRecords, allowedRestrictedSet),
    [activeRecords, allowedRestrictedSet]
  );

  const recordById = useMemo(
    () => new Map(records.map((r) => [r.id, r])),
    [records]
  );
  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );
  const areaById = useMemo(
    () => new Map(areas.map((a) => [a.id, a.name])),
    [areas]
  );

  const countsByStatus = useMemo(() => {
    const counts: Record<RadarItemStatus, number> = {
      pendente: 0,
      aceita: 0,
      convertida: 0,
      arquivada: 0,
      ignorada: 0,
    };
    for (const item of radarItems) {
      counts[item.status] += 1;
    }
    return counts;
  }, [radarItems]);

  const visibleItems = useMemo(() => {
    return radarItems
      .filter((item) => item.status === activeTab)
      .sort((a, b) => {
        if (activeTab === 'pendente' || activeTab === 'aceita') {
          const pd = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
          if (pd !== 0) return pd;
        }
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [radarItems, activeTab]);

  const handleLocalScan = async () => {
    setScanningLocal(true);
    setAiError('');
    setAiMissingKey(false);
    try {
      const added = await runLocalRadarScan();
      if (added > 0) {
        setActiveTab('pendente');
        notify(
          `${added} ${added === 1 ? 'novo sinal local identificado' : 'novos sinais locais identificados'}.`,
          'ok'
        );
      } else {
        notify('Nenhum novo sinal local encontrado no momento.', 'neutral');
      }
    } finally {
      setScanningLocal(false);
    }
  };

  const handleGenerateAiRadar = async () => {
    setAiError('');
    setAiMissingKey(false);
    if (!geminiKey.configured) {
      setAiMissingKey(true);
      setAiError(
        'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para gerar sugestões.'
      );
      return;
    }
    if (!isOnline) {
      setAiError(
        'Sem conexão com a internet. Use "Verificar sinais locais" para atualizar o Radar offline.'
      );
      return;
    }
    if (privacyPartition.eligible.length === 0) {
      setAiError('Não há registros elegíveis para análise no momento.');
      return;
    }

    setLoadingAi(true);
    try {
      const sanitized = privacyPartition.eligible
        .slice(0, 60)
        .map((r) => sanitizeRecordForAiPayload(r, 700));
      const response = await requestAiRadarSuggestions({
        records: sanitized,
        areas: areas.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name })),
        projects: projects
          .filter((p) => p.status !== 'arquivado')
          .map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            nextAction: p.nextAction,
            requiresEpistemicTag: p.requiresEpistemicTag,
            areaIds: p.areaIds,
          })),
        objectives: objectives
          .filter((o) => o.status !== 'arquivado')
          .map((o) => ({
            id: o.id,
            title: o.title,
            horizon: o.horizon,
            status: o.status,
          })),
        existingTitles: radarItems
          .filter((item) => item.status !== 'ignorada')
          .map((item) => item.title)
          .slice(0, 40),
      });

      const created = await addRadarItems(
        response.items.map((cand) => ({
          title: cand.title,
          summary: cand.summary,
          justification: cand.justification,
          category: cand.category,
          priority: cand.priority,
          epistemicType: cand.epistemicType,
          status: 'pendente',
          origin: 'ia',
          sourceRecordIds: cand.sourceRecordIds,
          areaIds: cand.areaIds,
          projectId: cand.projectId,
          suggestedRecordType: cand.suggestedRecordType,
          convertedRecordId: null,
        }))
      );

      if (created.length > 0) {
        setActiveTab('pendente');
        notify(
          `${created.length} ${created.length === 1 ? 'sugestão adicionada' : 'sugestões adicionadas'} ao Radar.`,
          'ok'
        );
      } else {
        notify('A IA não encontrou sugestões inéditas em relação ao seu Radar atual.', 'neutral');
      }
    } catch (err) {
      setAiMissingKey(isGeminiKeyConfigError(err));
      setAiError(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar sugestões com IA agora.'
      );
    } finally {
      setLoadingAi(false);
    }
  };

  const getTargetType = (item: RadarItem): ConvertibleType => {
    const raw = targetTypeById[item.id] ?? item.suggestedRecordType;
    const normalized = normalizeRecordType(raw);
    return (normalized === 'entrada' ? 'nota' : normalized) as ConvertibleType;
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Radar</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Sinais locais e sugestões de conexões, lacunas, pautas e oportunidades com justificativa
            rastreável. Nenhuma sugestão altera sua base sem sua aprovação.
          </p>
        </div>

        {/* Desktop: all actions inline */}
        <div className="hidden flex-wrap items-center gap-2 sm:flex lg:self-auto">
          <button
            type="button"
            disabled={scanningLocal || loadingAi}
            onClick={() => void handleLocalScan()}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-55"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${scanningLocal ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            <span>Verificar sinais locais</span>
          </button>
          <button
            type="button"
            disabled={loadingAi || !isOnline}
            onClick={() => void handleGenerateAiRadar()}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-55"
          >
            {loadingAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : (
              <Compass className="h-3.5 w-3.5" strokeWidth={1.9} />
            )}
            <span>{loadingAi ? 'Analisando base...' : 'Gerar sugestões com IA'}</span>
          </button>
        </div>

        {/* Mobile: primary button + compact "+" overflow menu */}
        <div className="flex items-center gap-2 sm:hidden">
          <button
            type="button"
            disabled={loadingAi || !isOnline}
            onClick={() => void handleGenerateAiRadar()}
            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-55"
          >
            {loadingAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : (
              <Compass className="h-3.5 w-3.5" strokeWidth={1.9} />
            )}
            <span>{loadingAi ? 'Analisando...' : 'Gerar sugestões com IA'}</span>
          </button>
          <div ref={mobileActionsRef} className="relative">
            <button
              type="button"
              onClick={() => setMobileActionsOpen((v) => !v)}
              aria-expanded={mobileActionsOpen}
              aria-haspopup="menu"
              aria-label="Mais ações do Radar"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              <Plus className="h-4 w-4" strokeWidth={1.9} />
            </button>
            {mobileActionsOpen && (
              <div
                role="menu"
                aria-label="Outras ações do Radar"
                className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 text-xs text-[var(--foreground)] shadow-sm"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={scanningLocal || loadingAi}
                  onClick={() => {
                    setMobileActionsOpen(false);
                    void handleLocalScan();
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--surface-subtle)] disabled:opacity-55"
                >
                  <RefreshCw className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                  <span>Verificar sinais locais</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileActionsOpen(false);
                    openAiAssistant();
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--surface-subtle)]"
                >
                  <MessageSquareText className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                  <span>Discutir no assistente</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Privacy guardrail line (quiet, zero badges/pills) */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-y border-[var(--border)] py-3 text-xs text-[var(--muted)]">
        <span className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
          <span>
            <span className="font-mono-tabular font-medium text-[var(--foreground)]">
              {privacyPartition.eligible.length}
            </span>{' '}
            {privacyPartition.eligible.length === 1 ? 'registro elegível' : 'registros elegíveis'}
            {' · '}
            <span className="font-mono-tabular font-medium text-[var(--foreground)]">
              {privacyPartition.blockedSensitiveCount}
            </span>{' '}
            {privacyPartition.blockedSensitiveCount === 1
              ? 'Sensível bloqueado automaticamente'
              : 'Sensíveis bloqueados automaticamente'}
            {allowedRestrictedIds.length > 0 && (
              <>
                {' · '}
                <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                  {allowedRestrictedIds.length}
                </span>{' '}
                Restrito autorizado nesta sessão
              </>
            )}
          </span>
        </span>

        <div className="flex flex-wrap items-center gap-3">
          {privacyPartition.pendingRestricted.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmRestrictedOpen(true)}
              className="inline-flex items-center gap-1 font-medium text-[var(--accent)] underline-offset-4 hover:underline"
            >
              <Lock className="h-3 w-3" strokeWidth={1.8} />
              <span>
                Incluir {privacyPartition.pendingRestricted.length}{' '}
                {privacyPartition.pendingRestricted.length === 1 ? 'Restrito' : 'Restritos'}...
              </span>
            </button>
          )}
          {allowedRestrictedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setAllowedRestrictedIds([])}
              className="text-[var(--muted)] underline-offset-4 hover:text-[var(--foreground)] hover:underline"
            >
              Revogar Restritos
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              openAiAssistant({
                prompt: 'Quais conexões e prioridades merecem atenção no meu Radar esta semana?',
              })
            }
            className="inline-flex items-center gap-1 text-[var(--foreground)] underline-offset-4 hover:text-[var(--accent)] hover:underline"
          >
            <MessageSquareText className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Discutir no assistente</span>
          </button>
        </div>
      </div>

      {/* Honest error message or missing key UX (never mocks AI) */}
      {aiError &&
        (aiMissingKey ? (
          <MissingGeminiKeyNotice message={aiError} onConfigure={openAiSettings} />
        ) : (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--status-alert-soft)] px-4 py-3 text-xs leading-relaxed text-[var(--foreground)]"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-alert)]"
              strokeWidth={1.75}
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-[var(--status-alert)]">
                Não foi possível consultar a API do Gemini
              </p>
              <p className="mt-0.5 text-[var(--foreground)]">{aiError}</p>
            </div>
          </div>
        ))}

      {/* Underline status tabs (scroll-safe on narrow mobile viewports) */}
      <div className="-mx-4 overflow-x-auto border-b border-[var(--border)] px-4 sm:mx-0 sm:px-0">
        <div role="tablist" aria-label="Status dos itens do Radar" className="flex min-w-max gap-5">
          {STATUS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const count = countsByStatus[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap pb-3 text-sm transition-colors ${
                  active
                    ? 'font-semibold text-[var(--foreground)]'
                    : 'font-medium text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                  {count}
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading skeleton when calling Gemini */}
      {loadingAi && (
        <div
          aria-busy="true"
          aria-label="Gerando sugestões com IA"
          className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
        >
          <div className="h-4 w-48 animate-pulse rounded bg-[var(--surface-subtle)]" />
          <div className="h-5 w-3/4 animate-pulse rounded bg-[var(--surface-subtle)]" />
          <div className="h-12 w-full animate-pulse rounded bg-[var(--surface-subtle)]" />
        </div>
      )}

      {/* Items List */}
      {visibleItems.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-sm font-medium text-[var(--foreground)]">
            {activeTab === 'pendente'
              ? 'Nenhuma sugestão pendente no Radar'
              : `Nenhum item em "${RADAR_STATUS_LABELS[activeTab]}"`}
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--muted)]">
            {activeTab === 'pendente'
              ? 'Use "Verificar sinais locais" para checar lacunas offline ou "Gerar sugestões com IA" para cruzar temas da sua base.'
              : 'As decisões tomadas sobre itens do Radar ficam organizadas aqui para consulta posterior.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {visibleItems.map((item) => {
            const linkedProject = item.projectId ? projectById.get(item.projectId) : null;
            const areaLabels = item.areaIds
              .map((aid) => areaById.get(aid))
              .filter(Boolean)
              .join(', ');
            const citedRecords = item.sourceRecordIds
              .map((sid) => recordById.get(sid))
              .filter((r): r is NonNullable<typeof r> => Boolean(r));
            const convertedRec = item.convertedRecordId
              ? recordById.get(item.convertedRecordId)
              : null;
            const chosenType = getTargetType(item);

            return (
              <li key={item.id} className="py-6 first:pt-2">
                <article className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--muted)]">
                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-medium text-[var(--foreground)]">
                        {RADAR_CATEGORY_LABELS[item.category]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{EPISTEMIC_LABELS[item.epistemicType]}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          item.priority === 'alta'
                            ? 'font-medium text-[var(--accent)]'
                            : 'text-[var(--muted)]'
                        }
                      >
                        Prioridade {RADAR_PRIORITY_LABELS[item.priority].toLowerCase()}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.origin === 'ia' ? 'IA · Gemini' : 'Sinal local'}</span>
                    </p>
                    <span className="font-mono-tabular shrink-0 text-[var(--muted-soft)]">
                      {formatShortDate(item.updatedAt)}
                    </span>
                  </div>

                  <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--foreground)]">
                    {item.title}
                  </h2>

                  <p className="max-w-3xl text-sm leading-relaxed text-[var(--foreground)]">
                    {item.summary}
                  </p>

                  {item.justification && (
                    <p className="max-w-3xl border-l-2 border-[var(--border-strong)] pl-3 text-xs leading-relaxed text-[var(--muted)]">
                      <span className="font-medium text-[var(--foreground)]">Justificativa: </span>
                      {item.justification}
                    </p>
                  )}

                  {(linkedProject || areaLabels || citedRecords.length > 0) && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs text-[var(--muted)]">
                      {linkedProject && (
                        <button
                          type="button"
                          onClick={() => openProjectWorkspace(linkedProject.id)}
                          className="font-medium text-[var(--foreground)] underline-offset-4 hover:text-[var(--accent)] hover:underline"
                        >
                          Projeto: {linkedProject.name}
                        </button>
                      )}
                      {areaLabels && <span>Áreas: {areaLabels}</span>}
                      {citedRecords.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="text-[var(--muted-soft)]">Fontes:</span>
                          {citedRecords.map((rec) => (
                            <button
                              key={rec.id}
                              type="button"
                              onClick={() => setOpenRecordId(rec.id)}
                              className="inline-flex items-center gap-1 text-[var(--accent)] underline-offset-4 hover:underline"
                            >
                              <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                              <span className="max-w-[220px] truncate">{rec.title}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Actions row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.status === 'pendente' && (
                        <button
                          type="button"
                          onClick={() => {
                            void updateRadarItemStatus(item.id, 'aceita');
                            notify('Sugestão aceita para acompanhamento.', 'ok');
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                          <span>Aceitar</span>
                        </button>
                      )}

                      {(item.status === 'pendente' || item.status === 'aceita') && (
                        <div className="inline-flex items-center gap-1.5">
                          <label htmlFor={`radar-type-${item.id}`} className="sr-only">
                            Converter em tipo de registro
                          </label>
                          <select
                            id={`radar-type-${item.id}`}
                            value={chosenType}
                            onChange={(e) =>
                              setTargetTypeById((prev) => ({
                                ...prev,
                                [item.id]: e.target.value as ConvertibleType,
                              }))
                            }
                            className="min-h-[34px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs text-[var(--foreground)]"
                          >
                            {CONVERT_TYPES.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setConvertTarget({ item, recordType: chosenType })
                            }
                            className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
                          >
                            <span>Converter</span>
                            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.9} />
                          </button>
                        </div>
                      )}

                      {item.status === 'convertida' && convertedRec && (
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(convertedRec.id)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 font-medium text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
                        >
                          <span>Abrir registro ({RECORD_TYPE_LABELS[convertedRec.recordType]})</span>
                          <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      )}

                      {(item.status === 'pendente' || item.status === 'aceita') && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void updateRadarItemStatus(item.id, 'arquivada');
                              notify('Item arquivado no Radar.', 'neutral');
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Arquivar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void updateRadarItemStatus(item.id, 'ignorada');
                              notify('Sugestão marcada como ignorada.', 'neutral');
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Ignorar</span>
                          </button>
                        </>
                      )}

                      {(item.status === 'arquivada' ||
                        item.status === 'ignorada' ||
                        item.status === 'aceita') && (
                        <button
                          type="button"
                          onClick={() => {
                            void updateRadarItemStatus(item.id, 'pendente');
                            notify('Item devolvido para Pendentes.', 'neutral');
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Reabrir</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      aria-label={`Excluir "${item.title}" do Radar`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}

      {/* Confirm including Restrito records in current session */}
      <ConfirmDialog
        open={confirmRestrictedOpen}
        title="Incluir registros marcados como Restrito?"
        description={`Você autoriza enviar os seguintes registros Restritos à API do Gemini apenas nesta sessão do Radar? Itens Sensíveis continuam bloqueados.\n\n${privacyPartition.pendingRestricted
          .slice(0, 8)
          .map((r) => `• ${r.title}`)
          .join('\n')}${
          privacyPartition.pendingRestricted.length > 8
            ? `\n• e mais ${privacyPartition.pendingRestricted.length - 8} item(ns)`
            : ''
        }`}
        confirmLabel="Autorizar nesta sessão"
        onCancel={() => setConfirmRestrictedOpen(false)}
        onConfirm={() => {
          setAllowedRestrictedIds((prev) =>
            Array.from(
              new Set([...prev, ...privacyPartition.pendingRestricted.map((r) => r.id)])
            )
          );
          setConfirmRestrictedOpen(false);
          notify('Registros Restritos autorizados para esta sessão do Radar.', 'ok');
        }}
      />

      {/* Confirm converting Radar item into a KnowledgeRecord */}
      <ConfirmDialog
        open={Boolean(convertTarget)}
        title={
          convertTarget
            ? `Converter em ${RECORD_TYPE_LABELS[convertTarget.recordType]}?`
            : ''
        }
        description={
          convertTarget
            ? `Será criado um novo registro "${convertTarget.item.title}" vinculado às fontes originais, e este item passará para Convertidas.`
            : ''
        }
        confirmLabel="Confirmar conversão"
        onCancel={() => setConvertTarget(null)}
        onConfirm={() => {
          const target = convertTarget;
          setConvertTarget(null);
          if (!target) return;
          void convertRadarItemToRecord(target.item.id, target.recordType).then((created) => {
            if (created) {
              setOpenRecordId(created.id);
            }
          });
        }}
      />

      {/* Confirm deleting Radar item */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remover item do Radar?"
        description={
          deleteTarget
            ? `"${deleteTarget.title}" será removido do Radar local. Registros já convertidos na Biblioteca permanecem intactos.`
            : ''
        }
        confirmLabel="Remover"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) void deleteRadarItem(target.id);
        }}
      />
    </div>
  );
}
