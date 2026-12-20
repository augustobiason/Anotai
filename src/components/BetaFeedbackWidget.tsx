import React, { useCallback, useEffect, useState } from 'react';
import {
  Bug,
  Compass,
  Layers,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  Monitor,
  Send,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { submitAppFeedback } from '../services/feedbackService';
import type { AppFeedbackType, ModuleId } from '../types/anotai';
import { moduleToPath, normalizePathname, stripAppBase } from '../utils/rbac';

interface CapturedFeedbackContext {
  route: string;
  contextLabel: string;
  deviceInfo: 'Mobile' | 'Desktop';
}

const MODULE_LABELS: Record<ModuleId, string> = {
  inicio: 'Início',
  entrada: 'Entrada',
  areas: 'Acervo & Áreas',
  objetivos: 'Projetos',
  projetos: 'Projetos',
  rotina: 'Tarefas e hábitos',
  biblioteca: 'Acervo',
  acervo: 'Acervo',
  integracoes: 'Integrações',
  radar: 'Revisões e Radar',
  revisoes: 'Revisões e Radar',
  revisoes_radar: 'Revisões e Radar',
  financeiro: 'Painel Financeiro',
  compras: 'Compras',
  alimentacao: 'Alimentação',
  perfil: 'Perfil',
  configuracoes: 'Configurações',
};

const FINANCE_ROUTE_LABELS: Record<string, string> = {
  '/financeiro': 'Visão Geral',
  '/financeiro/lancamentos': 'Lançamentos',
  '/financeiro/metas': 'Metas de orçamento',
  '/financeiro/comparativo': 'Comparativo mensal',
  '/financeiro/insights': 'Insights e assinaturas',
  '/financeiro/divisoes': 'Divisões & Grupos',
  '/financeiro/ia': 'Assistente de IA',
  '/financeiro/configuracoes': 'Ajustes do Financeiro',
};

const SETTINGS_TAB_LABELS: Record<string, string> = {
  geral: 'Geral & Preferências',
  ia: 'Inteligência Artificial',
  dados: 'Sincronização & Dados',
  admin: 'Admin & Permissões',
};

const PROFILE_SECTION_LABELS: Record<string, string> = {
  basico: 'Informações Básicas',
  grupos: 'Casal, Amigos & Grupos',
  areas: 'Áreas da Vida',
};

const FEEDBACK_TYPE_OPTIONS: ReadonlyArray<{
  id: AppFeedbackType;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  {
    id: 'improvement',
    label: 'Melhoria',
    description: 'Ajuste visual, fluxo ou usabilidade',
    icon: Sparkles,
  },
  {
    id: 'bug',
    label: 'Bug / Erro',
    description: 'Algo que falhou ou não respondeu bem',
    icon: Bug,
  },
  {
    id: 'idea',
    label: 'Nova Ideia',
    description: 'Sugestão de recurso novo',
    icon: Lightbulb,
  },
];

function detectDeviceType(): 'Mobile' | 'Desktop' {
  if (typeof window === 'undefined') return 'Desktop';
  const narrow = window.innerWidth < 1024;
  const mobileUa =
    typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return narrow || mobileUa ? 'Mobile' : 'Desktop';
}

function readActiveTabFromDom(): string {
  if (typeof document === 'undefined') return '';
  const root = document.querySelector('main') ?? document.body;
  const activeTabBtn =
    root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ||
    root.querySelector<HTMLElement>('button[aria-pressed="true"]');
  const tabText = activeTabBtn?.innerText?.replace(/\s+/g, ' ').trim() ?? '';
  if (tabText && tabText.length >= 2 && tabText.length <= 48) {
    return tabText;
  }
  const heading = root.querySelector<HTMLElement>('h1, h2');
  const headingText = heading?.innerText?.replace(/\s+/g, ' ').trim() ?? '';
  if (headingText && headingText.length >= 2 && headingText.length <= 60) {
    return headingText;
  }
  return '';
}

function captureFeedbackContext(params: {
  activeModule: ModuleId;
  selectedProjectName?: string;
  selectedAreaName?: string;
}): CapturedFeedbackContext {
  const deviceInfo = detectDeviceType();
  const baseLabel = MODULE_LABELS[params.activeModule] ?? 'Anotaí';

  if (typeof window === 'undefined') {
    return {
      route: moduleToPath(params.activeModule),
      contextLabel: baseLabel,
      deviceInfo,
    };
  }

  const rawPath = stripAppBase(window.location.pathname) || '/';
  const normalizedPath = normalizePathname(rawPath);
  const search = window.location.search || '';
  const fullRoute =
    normalizedPath === '/' && params.activeModule !== 'inicio'
      ? `${moduleToPath(params.activeModule)}${search}`
      : `${normalizedPath}${search}`;

  const segments: string[] = [baseLabel];
  const queryParams = new URLSearchParams(search);

  if (params.activeModule === 'financeiro') {
    const finSub = FINANCE_ROUTE_LABELS[normalizedPath];
    if (finSub) segments.push(finSub);
  } else if (params.activeModule === 'configuracoes') {
    const tabParam = queryParams.get('tab') || '';
    const tabLabel = SETTINGS_TAB_LABELS[tabParam];
    if (tabLabel) segments.push(tabLabel);
  } else if (params.activeModule === 'perfil') {
    const secParam = queryParams.get('section') || '';
    const secLabel = PROFILE_SECTION_LABELS[secParam];
    if (secLabel) segments.push(secLabel);
  }

  if (params.selectedProjectName) {
    segments.push(params.selectedProjectName);
  } else if (params.selectedAreaName) {
    segments.push(params.selectedAreaName);
  }

  const domHint = readActiveTabFromDom();
  if (
    domHint &&
    !segments.some((s) => s.toLowerCase() === domHint.toLowerCase()) &&
    domHint.toLowerCase() !== 'anotaí'
  ) {
    segments.push(domHint);
  }

  return {
    route: fullRoute.slice(0, 200),
    contextLabel: segments.join(' · ').slice(0, 200),
    deviceInfo,
  };
}

export function BetaFeedbackWidget() {
  const { user, userProfile, isBetaTester, isFinanceOnly, isTestMode } = useAuth();
  const { activeModule, projects, areas, selectedProjectId, selectedAreaId, notify } = useAnotai();

  const [open, setOpen] = useState(false);
  const [feedbackType, setFeedbackType] = useState<AppFeedbackType>('improvement');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [contextInfo, setContextInfo] = useState<CapturedFeedbackContext>({
    route: '/',
    contextLabel: 'Início',
    deviceInfo: 'Desktop',
  });

  const selectedProjectName = selectedProjectId
    ? projects.find((p) => p.id === selectedProjectId)?.name
    : undefined;
  const selectedAreaName = selectedAreaId
    ? areas.find((a) => a.id === selectedAreaId)?.name
    : undefined;

  const handleOpen = useCallback(() => {
    const captured = captureFeedbackContext({
      activeModule,
      selectedProjectName,
      selectedAreaName,
    });
    setContextInfo(captured);
    setError('');
    setOpen(true);
  }, [activeModule, selectedAreaName, selectedProjectName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting]);

  if (!isBetaTester || !user) {
    return null;
  }

  const hasBottomNavOnMobile = !isFinanceOnly || activeModule === 'financeiro';
  const mobileBottomClass = hasBottomNavOnMobile
    ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
    : 'bottom-[calc(1rem+env(safe-area-inset-bottom))]';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError('Descreva a sugestão ou ocorrência com pelo menos 3 caracteres.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await submitAppFeedback({
        uid: user.uid,
        userName: userProfile?.displayName || user.displayName || 'Usuário',
        username: userProfile?.username || '',
        type: feedbackType,
        message: trimmed,
        route: contextInfo.route,
        contextLabel: contextInfo.contextLabel,
        deviceInfo: contextInfo.deviceInfo,
        isTestMode,
      });
      setMessage('');
      setFeedbackType('improvement');
      setOpen(false);
      notify('Relatório enviado! Obrigado por ajudar a evoluir o Anotaí.', 'ok');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível enviar o relatório agora.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        aria-label="Sugerir melhoria"
        className={`fixed right-3.5 z-30 inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-xl border border-[var(--border-strong)] bg-[var(--surface)]/95 px-3 py-2 text-xs font-medium text-[var(--foreground)] shadow-[var(--shadow-popover)] backdrop-blur-md transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] lg:bottom-5 lg:right-5 ${mobileBottomClass}`}
      >
        <MessageSquarePlus className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.85} />
        <span>Sugerir melhoria</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="beta-feedback-title"
          onClick={() => !submitting && setOpen(false)}
        >
          <div
            className="pb-safe w-full max-w-lg rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <MessageSquarePlus
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.85}
                />
                <div>
                  <h2 id="beta-feedback-title" className="font-display text-lg font-semibold">
                    Sugerir melhoria
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    Envie ideias ou relate problemas diretamente com o contexto da tela atual.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setOpen(false)}
                aria-label="Fechar relatório de melhoria"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Automatic Context Badge */}
            <div
              aria-label="Contexto capturado automaticamente"
              className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs"
            >
              <p className="text-[11px] font-medium text-[var(--muted)]">
                Contexto capturado automaticamente
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--foreground)]">
                <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px]">
                  <Compass className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>{contextInfo.route}</span>
                </span>
                <span className="text-[var(--muted-soft)]" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>{contextInfo.contextLabel}</span>
                </span>
                <span className="text-[var(--muted-soft)]" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {contextInfo.deviceInfo === 'Mobile' ? (
                    <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
                  ) : (
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
                  )}
                  <span>{contextInfo.deviceInfo}</span>
                </span>
              </div>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--foreground)]">
                  Tipo de relatório
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {FEEDBACK_TYPE_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = feedbackType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFeedbackType(opt.id)}
                        className={`flex min-h-[44px] flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                          <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                          <span>{opt.label}</span>
                        </span>
                        <span className="hidden text-[10px] leading-tight text-[var(--muted)] sm:block">
                          {opt.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="beta-feedback-message"
                    className="text-xs font-medium text-[var(--foreground)]"
                  >
                    Descrição
                  </label>
                  <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                    {message.length}/2000
                  </span>
                </div>
                <textarea
                  id="beta-feedback-message"
                  rows={4}
                  maxLength={2000}
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Conte o que aconteceu, o que sentiu falta ou como podemos melhorar esta tela..."
                  className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] sm:text-sm"
                />
              </div>

              {error && (
                <p role="alert" className="text-xs text-[var(--status-alert)]">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setOpen(false)}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || message.trim().length < 3}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" strokeWidth={1.85} />
                  )}
                  <span>{submitting ? 'Enviando...' : 'Enviar relatório'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
