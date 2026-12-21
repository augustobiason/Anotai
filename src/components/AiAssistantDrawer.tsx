import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  AudioLines,
  Check,
  ChevronDown,
  FileText,
  Loader2,
  Lock,
  MessageSquareText,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { useGeminiKeyStatus } from '../hooks/useGeminiKeyStatus';
import {
  isGeminiKeyConfigError,
  requestAiAssist,
  type AiChatTurn,
} from '../services/aiClient';
import type {
  AiAssistStructuredResponse,
  AiAutonomyLevel,
  AiDraftAction,
} from '../types/anotai';
import {
  AI_AUTONOMY_LABELS,
  EPISTEMIC_LABELS,
  RECORD_TYPE_LABELS,
} from '../types/anotai';
import {
  filterRecordsByAiScopes,
  formatAiScopeLabel,
  partitionRecordsForAi,
  resolveAiScopeEntries,
  sanitizeRecordForAiPayload,
  toggleAiScope,
} from '../utils/aiPrivacy';
import { createId } from '../utils/format';
import { normalizeRecordType } from '../utils/domain';
import { ConfirmDialog } from './ConfirmDialog';
import { MissingGeminiKeyNotice } from './MissingGeminiKeyNotice';
import { VoiceConversationOverlay } from './VoiceConversationOverlay';

interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  structured?: AiAssistStructuredResponse;
  error?: string;
  missingKey?: boolean;
}

const STARTER_PROMPTS = [
  'Resumir prioridades e pendências atuais',
  'Revisar registros e decisões dos projetos ativos',
  'Mapear próximos passos e conexões entre notas',
];

export function AiAssistantDrawer() {
  const {
    assistantOpen,
    assistantInitialPrompt,
    assistantInitialProjectId,
    closeAiAssistant,
    aiAutonomyLevel,
    setAiAutonomyLevel,
    records,
    areas,
    projects,
    isOnline,
    createRecord,
    setOpenRecordId,
    openAiSettings,
    notify,
  } = useAnotai();
  const { user } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);

  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [scopeDropdownOpen, setScopeDropdownOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [loading, setLoading] = useState(false);

  const [allowedRestrictedIds, setAllowedRestrictedIds] = useState<string[]>([]);
  const [confirmRestrictedOpen, setConfirmRestrictedOpen] = useState(false);

  const [pendingDraft, setPendingDraft] = useState<{
    key: string;
    draft: AiDraftAction;
  } | null>(null);
  const [createdDraftRecords, setCreatedDraftRecords] = useState<Record<string, string>>({});
  const [voiceOpen, setVoiceOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const scopePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!assistantOpen) return;
    setScopeDropdownOpen(false);
    if (assistantInitialProjectId) {
      setSelectedScopes([`project:${assistantInitialProjectId}`]);
    }
    if (assistantInitialPrompt) {
      setPrompt(assistantInitialPrompt);
    }
    window.setTimeout(() => textareaRef.current?.focus(), 60);
  }, [assistantOpen, assistantInitialPrompt, assistantInitialProjectId]);

  useEffect(() => {
    if (!assistantOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmRestrictedOpen && !pendingDraft) {
        if (scopeDropdownOpen) {
          setScopeDropdownOpen(false);
          return;
        }
        closeAiAssistant();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [assistantOpen, confirmRestrictedOpen, pendingDraft, scopeDropdownOpen, closeAiAssistant]);

  useEffect(() => {
    if (!scopeDropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (scopePopoverRef.current && !scopePopoverRef.current.contains(e.target as Node)) {
        setScopeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [scopeDropdownOpen]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const activeProjects = useMemo(
    () => projects.filter((p) => p.status !== 'arquivado'),
    [projects]
  );

  const resolvedScopes = useMemo(
    () => resolveAiScopeEntries(selectedScopes, areas, projects),
    [selectedScopes, areas, projects]
  );

  const scopedRecords = useMemo(
    () => filterRecordsByAiScopes(records, selectedScopes),
    [records, selectedScopes]
  );

  const scopeLabel = useMemo(
    () => formatAiScopeLabel(selectedScopes, areas, projects),
    [selectedScopes, areas, projects]
  );

  const scopeButtonSummary = useMemo(() => {
    if (resolvedScopes.length === 0) return 'Toda a base permitida';
    if (resolvedScopes.length === 1) {
      const only = resolvedScopes[0];
      return only.kind === 'project' ? `Projeto: ${only.label}` : `Área: ${only.label}`;
    }
    return `${resolvedScopes.length} escopos selecionados`;
  }, [resolvedScopes]);

  const allowedSet = useMemo(() => new Set(allowedRestrictedIds), [allowedRestrictedIds]);

  const partition = useMemo(
    () => partitionRecordsForAi(scopedRecords, allowedSet),
    [scopedRecords, allowedSet]
  );

  const recordById = useMemo(
    () => new Map(records.map((r) => [r.id, r])),
    [records]
  );

  if (!assistantOpen) return null;

  const submitQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || loading) return;

    const userMsg: AssistantMessage = {
      id: createId('msg'),
      role: 'user',
      text: question,
    };
    const nextHistory: AiChatTurn[] = messages
      .filter((m) => !m.error)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text: m.structured ? m.structured.summary : m.text,
      }));

    setMessages((prev) => [...prev, userMsg]);
    setPrompt('');

    if (!geminiKey.configured) {
      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text: '',
          error:
            'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para conversar com o assistente.',
          missingKey: true,
        },
      ]);
      return;
    }

    if (!isOnline) {
      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text: '',
          error:
            'Você está offline. As consultas textuais locais e o restante do Anotaí continuam funcionando normalmente sem internet.',
        },
      ]);
      return;
    }

    setLoading(true);
    try {
      const sanitized = partition.eligible
        .slice(0, 60)
        .map((r) => sanitizeRecordForAiPayload(r, 750));

      const response = await requestAiAssist({
        question,
        autonomyLevel: aiAutonomyLevel,
        scopeLabel,
        history: nextHistory,
        records: sanitized,
        areas: activeAreas.map((a) => ({ id: a.id, name: a.name })),
        projects: activeProjects.map((p) => ({
          id: p.id,
          name: p.name,
          fronts: p.fronts,
          nextAction: p.nextAction,
          status: p.status,
        })),
        objectives: [],
      });

      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text: response.summary,
          structured: response,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text: '',
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível obter resposta da API do Gemini.',
          missingKey: isGeminiKeyConfigError(err),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDraft = async () => {
    if (!pendingDraft) return;
    const { key, draft } = pendingDraft;
    setPendingDraft(null);

    const validAreaId =
      draft.areaId && areas.some((a) => a.id === draft.areaId) ? draft.areaId : null;
    const validProject =
      draft.projectId ? projects.find((p) => p.id === draft.projectId) ?? null : null;
    const validFront =
      validProject && draft.frontName && validProject.fronts.includes(draft.frontName)
        ? draft.frontName
        : null;

    const created = await createRecord({
      recordType: normalizeRecordType(draft.kind),
      title: draft.title,
      content: draft.content,
      areaIds: validAreaId ? [validAreaId] : [],
      projectId: validProject ? validProject.id : null,
      frontName: validFront,
      epistemicType: draft.epistemicType,
      sourceLabel: 'Assistente IA · aprovado pelo usuário',
    });

    setCreatedDraftRecords((prev) => ({ ...prev, [key]: created.id }));
    notify(`${RECORD_TYPE_LABELS[draft.kind]} "${created.title}" criada.`, 'ok');
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex justify-end bg-black/45 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-assistant-heading"
        onClick={closeAiAssistant}
      >
        <aside
          className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--border)] bg-[var(--surface)] pb-safe text-[var(--foreground)]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <MessageSquareText
                  className="h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                />
                <h2
                  id="ai-assistant-heading"
                  className="truncate font-display text-base font-semibold"
                >
                  Assistente de IA
                </h2>
              </div>
              <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                Camada complementar · separação entre fatos, interpretações e hipóteses
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setVoiceOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]"
              >
                <AudioLines className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                <span>Modo Conversa</span>
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setCreatedDraftRecords({});
                  }}
                  title="Nova conversa"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="hidden sm:inline">Nova conversa</span>
                </button>
              )}
              <button
                type="button"
                onClick={closeAiAssistant}
                aria-label="Fechar assistente de IA"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Controls strip */}
          <div className="space-y-2.5 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-3 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[var(--muted)]">Autonomia</span>
                <select
                  value={aiAutonomyLevel}
                  onChange={(e) =>
                    void setAiAutonomyLevel(Number(e.target.value) as AiAutonomyLevel)
                  }
                  aria-label="Nível de autonomia da IA"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
                >
                  {([1, 2, 3, 4] as AiAutonomyLevel[]).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {AI_AUTONOMY_LABELS[lvl].title}
                    </option>
                  ))}
                </select>
              </label>

              <div ref={scopePopoverRef} className="relative flex flex-col gap-1">
                <span className="text-[11px] text-[var(--muted)]">Escopo da consulta</span>
                <button
                  type="button"
                  onClick={() => setScopeDropdownOpen((prev) => !prev)}
                  aria-expanded={scopeDropdownOpen}
                  aria-controls="ai-scope-popover"
                  aria-label="Escopo da consulta de IA"
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:border-[var(--border-strong)]"
                >
                  <span className="min-w-0 truncate">{scopeButtonSummary}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-[var(--muted)] transition-transform ${
                      scopeDropdownOpen ? 'rotate-180' : ''
                    }`}
                    strokeWidth={1.8}
                  />
                </button>

                {scopeDropdownOpen && (
                  <div
                    id="ai-scope-popover"
                    role="region"
                    aria-label="Selecionar escopos da consulta"
                    className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-2 shadow-lg"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedScopes([]);
                        setScopeDropdownOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        selectedScopes.length === 0
                          ? 'bg-[var(--surface-subtle)] font-semibold text-[var(--foreground)]'
                          : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <span>Toda a base permitida</span>
                      {selectedScopes.length === 0 && (
                        <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                      )}
                    </button>

                    {activeProjects.length > 0 && (
                      <div className="mt-2 border-t border-[var(--border)] pt-2">
                        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                          Projetos
                        </p>
                        <div className="space-y-0.5">
                          {activeProjects.map((p) => {
                            const token = `project:${p.id}`;
                            const checked = selectedScopes.includes(token);
                            return (
                              <label
                                key={p.id}
                                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedScopes((prev) => toggleAiScope(prev, token))
                                  }
                                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                                />
                                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {activeAreas.length > 0 && (
                      <div className="mt-2 border-t border-[var(--border)] pt-2">
                        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                          Áreas da vida
                        </p>
                        <div className="space-y-0.5">
                          {activeAreas.map((a) => {
                            const token = `area:${a.id}`;
                            const checked = selectedScopes.includes(token);
                            return (
                              <label
                                key={a.id}
                                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedScopes((prev) => toggleAiScope(prev, token))
                                  }
                                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                                />
                                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="mt-2 flex items-center justify-between border-t border-[var(--border)] pt-2 px-1">
                      {selectedScopes.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setSelectedScopes([])}
                          className="text-[11px] text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                        >
                          Limpar seleção
                        </button>
                      ) : (
                        <span className="text-[11px] text-[var(--muted)]">
                          Combine um ou mais escopos
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setScopeDropdownOpen(false)}
                        className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                      >
                        Concluir
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {resolvedScopes.length > 0 && (
              <div
                aria-label="Escopos ativos"
                className="flex flex-wrap items-center gap-1.5"
              >
                {resolvedScopes.map((entry) => (
                  <span
                    key={entry.token}
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--foreground)]"
                  >
                    <span className="text-[var(--muted)]">
                      {entry.kind === 'project' ? 'Projeto:' : 'Área:'}
                    </span>
                    <span className="max-w-[160px] truncate font-medium">{entry.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedScopes((prev) => toggleAiScope(prev, entry.token))
                      }
                      aria-label={`Remover escopo ${entry.label}`}
                      className="ml-0.5 rounded p-0.5 text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                    >
                      <X className="h-3 w-3" strokeWidth={2} />
                    </button>
                  </span>
                ))}
                {resolvedScopes.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSelectedScopes([])}
                    className="px-1 text-[11px] text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                  >
                    Limpar
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>
                  <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                    {partition.eligible.length}
                  </span>{' '}
                  no escopo ·{' '}
                  <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                    {partition.blockedSensitiveCount}
                  </span>{' '}
                  {partition.blockedSensitiveCount === 1
                    ? 'Sensível bloqueado'
                    : 'Sensíveis bloqueados'}
                </span>
              </span>
              <div className="flex items-center gap-3">
                {partition.pendingRestricted.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmRestrictedOpen(true)}
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                  >
                    <Lock className="h-3 w-3" strokeWidth={1.8} />
                    <span>Permitir Restrito ({partition.pendingRestricted.length})</span>
                  </button>
                )}
                {allowedRestrictedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAllowedRestrictedIds([])}
                    className="text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                  >
                    Revogar Restrito
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Conversation Area */}
          <div className="flex-1 overflow-y-auto px-5 py-5">
            {messages.length === 0 ? (
              <div className="space-y-6 py-4">
                <div className="space-y-2">
                  <p className="font-display text-lg font-semibold text-[var(--foreground)]">
                    Consulta estruturada sobre sua base
                  </p>
                  <p className="text-sm leading-relaxed text-[var(--muted)]">
                    As respostas separam <strong>Fatos da base</strong> (com link direto para seus
                    registros), <strong>Interpretações</strong>, <strong>Hipóteses</strong> e{' '}
                    <strong>Sugestões</strong>. {AI_AUTONOMY_LABELS[aiAutonomyLevel].description}
                  </p>
                </div>

                {!geminiKey.configured && (
                  <MissingGeminiKeyNotice onConfigure={openAiSettings} />
                )}

                <div className="space-y-2 border-t border-[var(--border)] pt-4">
                  <p className="text-xs font-medium text-[var(--muted)]">Sugestões de início</p>
                  <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                    {STARTER_PROMPTS.map((starter) => (
                      <li key={starter}>
                        <button
                          type="button"
                          onClick={() => void submitQuestion(starter)}
                          className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm text-[var(--foreground)] transition-colors hover:text-[var(--accent)]"
                        >
                          <span>{starter}</span>
                          <ArrowUpRight
                            className="h-3.5 w-3.5 shrink-0 text-[var(--muted-soft)]"
                            strokeWidth={1.75}
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[85%] rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 text-sm leading-relaxed text-[var(--foreground)]">
                          {msg.text}
                        </div>
                      </div>
                    );
                  }

                  if (msg.error) {
                    if (msg.missingKey) {
                      return (
                        <MissingGeminiKeyNotice
                          key={msg.id}
                          message={msg.error}
                          onConfigure={openAiSettings}
                          compact
                        />
                      );
                    }
                    return (
                      <div
                        key={msg.id}
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--status-alert-soft)] px-4 py-3 text-xs leading-relaxed"
                      >
                        <AlertCircle
                          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-alert)]"
                          strokeWidth={1.75}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-[var(--status-alert)]">
                            Assistente indisponível nesta tentativa
                          </p>
                          <p className="mt-0.5 text-[var(--foreground)]">{msg.error}</p>
                        </div>
                      </div>
                    );
                  }

                  const data = msg.structured;
                  if (!data) {
                    return (
                      <div
                        key={msg.id}
                        className="rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-3 text-sm leading-relaxed text-[var(--foreground)]"
                      >
                        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                          Resposta por voz
                        </p>
                        <p>{msg.text}</p>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.id}
                      className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 sm:p-5"
                    >
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                          Síntese
                        </p>
                        <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-[var(--foreground)]">
                          {data.summary}
                        </p>
                      </div>

                      {data.facts.length > 0 && (
                        <div className="border-t border-[var(--border)] pt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                            Fatos da base
                          </p>
                          <ul className="mt-2 space-y-2 text-sm">
                            {data.facts.map((fact, idx) => {
                              const sources = fact.sourceRecordIds
                                .map((id) => recordById.get(id))
                                .filter((r): r is NonNullable<typeof r> => Boolean(r));
                              return (
                                <li
                                  key={idx}
                                  className="border-l-2 border-[var(--accent)] pl-3 leading-relaxed"
                                >
                                  <p className="text-[var(--foreground)]">{fact.text}</p>
                                  {sources.length > 0 && (
                                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                      {sources.map((src) => (
                                        <button
                                          key={src.id}
                                          type="button"
                                          onClick={() => setOpenRecordId(src.id)}
                                          className="inline-flex items-center gap-1 text-[var(--accent)] underline-offset-4 hover:underline"
                                        >
                                          <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                                          <span className="max-w-[220px] truncate">{src.title}</span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      {data.interpretations.length > 0 && (
                        <div className="border-t border-[var(--border)] pt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                            Interpretações
                          </p>
                          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--foreground)]">
                            {data.interpretations.map((line, idx) => (
                              <li key={idx}>{line}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {data.hypotheses.length > 0 && (
                        <div className="border-t border-[var(--border)] pt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                            Hipóteses a verificar
                          </p>
                          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--muted)]">
                            {data.hypotheses.map((line, idx) => (
                              <li key={idx}>{line}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {aiAutonomyLevel >= 2 && data.suggestions.length > 0 && (
                        <div className="border-t border-[var(--border)] pt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                            Sugestões
                          </p>
                          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--foreground)]">
                            {data.suggestions.map((line, idx) => (
                              <li key={idx}>{line}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {aiAutonomyLevel >= 3 && data.draftActions.length > 0 && (
                        <div className="border-t border-[var(--border)] pt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                            Ações preparadas (aguardando confirmação)
                          </p>
                          <ul className="mt-2 space-y-2.5">
                            {data.draftActions.map((draft, idx) => {
                              const key = `${msg.id}-${idx}`;
                              const createdId = createdDraftRecords[key];
                              return (
                                <li
                                  key={key}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[11px] text-[var(--muted)]">
                                        {RECORD_TYPE_LABELS[draft.kind]}
                                        {draft.epistemicType !== 'nao_definido'
                                          ? ` · ${EPISTEMIC_LABELS[draft.epistemicType]}`
                                          : ''}
                                      </p>
                                      <p className="mt-0.5 text-sm font-semibold text-[var(--foreground)]">
                                        {draft.title}
                                      </p>
                                    </div>
                                    {createdId ? (
                                      <button
                                        type="button"
                                        onClick={() => setOpenRecordId(createdId)}
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 font-medium text-[var(--status-ok)] hover:bg-[var(--surface-subtle)]"
                                      >
                                        <Check className="h-3.5 w-3.5" strokeWidth={2} />
                                        <span>Criado · abrir</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setPendingDraft({ key, draft })}
                                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1.5 font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                                      >
                                        <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                                        <span>Criar {RECORD_TYPE_LABELS[draft.kind]}</span>
                                      </button>
                                    )}
                                  </div>
                                  {draft.content && (
                                    <p className="mt-1.5 whitespace-pre-line leading-relaxed text-[var(--foreground)]">
                                      {draft.content}
                                    </p>
                                  )}
                                  {draft.justification && (
                                    <p className="mt-1 text-[var(--muted)]">
                                      Motivo: {draft.justification}
                                    </p>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })}

                {loading && (
                  <div
                    aria-busy="true"
                    className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/70 px-4 py-3"
                  >
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      <span className="h-2 w-2 rounded-full bg-[var(--accent)] anotai-ai-node-1" />
                      <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent)] anotai-ai-node-2" />
                      <span className="h-2 w-2 rounded-full bg-[var(--accent)] anotai-ai-node-3" />
                    </div>
                    <span className="font-mono-tabular text-xs font-medium text-[var(--foreground)] tracking-tight">
                      Gemini pensando e cruzando dados...
                    </span>
                  </div>
                )}
                <div ref={scrollEndRef} />
              </div>
            )}
          </div>

          {/* Prompt Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuestion(prompt);
            }}
            className="border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5"
          >
            <div className="flex items-end gap-2">
              <label htmlFor="ai-assistant-prompt" className="sr-only">
                Pergunta para o assistente de IA
              </label>
              <textarea
                id="ai-assistant-prompt"
                ref={textareaRef}
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void submitQuestion(prompt);
                  }
                }}
                placeholder="Pergunte sobre seus projetos, tarefas ou notas... (Ctrl+Enter)"
                className="min-h-[54px] max-h-36 flex-1 resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !prompt.trim()}
                aria-label="Enviar pergunta ao assistente"
                className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                ) : (
                  <Send className="h-4 w-4" strokeWidth={1.9} />
                )}
                <span className="hidden sm:inline">Enviar</span>
              </button>
            </div>
          </form>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmRestrictedOpen}
        title="Permitir registros Restritos nesta conversa?"
        description={`Os registros abaixo serão incluídos no contexto desta sessão do assistente. Itens Sensíveis continuam bloqueados neste dispositivo e nunca são enviados à IA.\n\n${partition.pendingRestricted
          .slice(0, 8)
          .map((r) => `• ${r.title}`)
          .join('\n')}${
          partition.pendingRestricted.length > 8
            ? `\n• e mais ${partition.pendingRestricted.length - 8} item(ns)`
            : ''
        }`}
        confirmLabel="Permitir nesta sessão"
        onCancel={() => setConfirmRestrictedOpen(false)}
        onConfirm={() => {
          setAllowedRestrictedIds((prev) =>
            Array.from(new Set([...prev, ...partition.pendingRestricted.map((r) => r.id)]))
          );
          setConfirmRestrictedOpen(false);
          notify('Registros Restritos permitidos nesta sessão.', 'ok');
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDraft)}
        title={
          pendingDraft
            ? `Criar ${RECORD_TYPE_LABELS[pendingDraft.draft.kind]} sugerida pela IA?`
            : ''
        }
        description={
          pendingDraft
            ? `"${pendingDraft.draft.title}" será salvo no banco local como ${RECORD_TYPE_LABELS[pendingDraft.draft.kind]}. Você poderá editar ou excluir depois.`
            : ''
        }
        confirmLabel="Confirmar criação"
        onCancel={() => setPendingDraft(null)}
        onConfirm={() => void handleConfirmDraft()}
      />

      <VoiceConversationOverlay
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        scopeLabel={scopeLabel}
        eligibleRecords={partition.eligible}
        initialHistory={messages
          .filter((m) => !m.error)
          .slice(-8)
          .map((m) => ({
            role: m.role,
            text: m.structured ? m.structured.summary : m.text,
          }))}
        onTurnComplete={(userText, assistantText) => {
          setMessages((prev) => [
            ...prev,
            { id: createId('msg'), role: 'user', text: userText },
            { id: createId('msg'), role: 'assistant', text: assistantText },
          ]);
        }}
      />
    </>
  );
}
