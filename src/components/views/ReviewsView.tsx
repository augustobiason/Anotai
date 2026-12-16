import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FilePenLine,
  FileSpreadsheet,
  FileText,
  History,
  Loader2,
  Lock,
  MessageSquareText,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAnotai } from '../../context/AnotaiContext';
import { useGeminiKeyStatus } from '../../hooks/useGeminiKeyStatus';
import { isGeminiKeyConfigError, requestAiReviewDraft } from '../../services/aiClient';
import type {
  FinanceQualitativeStatus,
  MonthlyFinanceSnapshot,
  PeriodicReview,
  ReviewChecklistItem,
  ReviewPeriodType,
} from '../../types/anotai';
import {
  FINANCE_STATUS_LABELS,
  OBJECTIVE_HORIZON_LABELS,
  REVIEW_RHYTHM_LABELS,
} from '../../types/anotai';
import {
  partitionRecordsForAi,
  sanitizeRecordForAiPayload,
} from '../../utils/aiPrivacy';
import {
  computeProjectOverallProgress,
  isSafeUrl,
  resolveProjectHorizon,
  sortWithFavoritesAndOrder,
} from '../../utils/domain';
import { downloadTextFile, formatShortDate, toYmd } from '../../utils/format';
import {
  SAMPLE_FINANCE_CSV_TEMPLATE,
  SAMPLE_FINANCE_JSON_TEMPLATE,
  buildDefaultReviewChecklist,
  computeAreaActivityBreakdown,
  computeHabitPeriodConsistency,
  computeReviewMetrics,
  exportReviewToMarkdown,
  formatDeltaLabel,
  formatMonthLabelPt,
  getIsoWeekWindow,
  getMonthWindow,
  parseFinanceSummaryImport,
  shiftMonthKey,
  shiftWeekReference,
} from '../../utils/reviews';
import { ConfirmDialog } from '../ConfirmDialog';
import { MissingGeminiKeyNotice } from '../MissingGeminiKeyNotice';

type ReviewsTab = 'semanal' | 'mensal' | 'historico' | 'financas';
type RhythmOption = Exclude<PeriodicReview['rhythmNote'], ''>;

const RHYTHM_OPTIONS: RhythmOption[] = ['leve', 'equilibrado', 'intenso', 'disperso'];
const FINANCE_STATUS_OPTIONS: FinanceQualitativeStatus[] = ['folga', 'equilibrado', 'atencao'];

function formatCurrencyBrl(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(value);
}

function financeStatusToneClass(status: FinanceQualitativeStatus): string {
  if (status === 'folga') return 'text-[var(--status-ok)]';
  if (status === 'atencao') return 'text-[var(--status-alert)]';
  return 'text-[var(--foreground)]';
}

function parseNumericInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/[R$%\s]/g, '');
  if (!cleaned) return null;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export function ReviewsView({ embedded = false }: { embedded?: boolean } = {}) {
  const {
    reviews,
    reviewsInitialTab,
    saveReview,
    deleteReview,
    financeSnapshots,
    financeHookConfig,
    upsertFinanceSnapshot,
    importFinanceSnapshots,
    deleteFinanceSnapshot,
    updateFinanceHookConfig,
    currentFinanceMonthKey,
    getMonthlyFinanceBridgeSummary,
    records,
    areas,
    projects,
    milestones,
    habits,
    habitLogs,
    radarItems,
    isOnline,
    createRecord,
    setActiveModule,
    openProjectWorkspace,
    openAiAssistant,
    openAiSettings,
    notify,
  } = useAnotai();
  const { user, isAdmin } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);

  const todayStr = useMemo(() => toYmd(new Date()), []);
  const currentMonthKey = todayStr.slice(0, 7);

  const [activeTab, setActiveTab] = useState<ReviewsTab>(reviewsInitialTab);
  const [weekRefYmd, setWeekRefYmd] = useState<string>(todayStr);
  const [monthKey, setMonthKey] = useState<string>(currentMonthKey);

  // Sync external navigation shortcuts (e.g., from Finanças area detail)
  useEffect(() => {
    setActiveTab(reviewsInitialTab);
  }, [reviewsInitialTab]);

  // Mobile overflow menu for header actions
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    const handleClick = (e: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleClick);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleClick);
    };
  }, [mobileMenuOpen]);

  const editorPeriodType: ReviewPeriodType = activeTab === 'mensal' ? 'mensal' : 'semanal';
  const activeWindow = useMemo(
    () =>
      editorPeriodType === 'semanal'
        ? getIsoWeekWindow(weekRefYmd)
        : getMonthWindow(monthKey),
    [editorPeriodType, weekRefYmd, monthKey]
  );

  const existingReview = useMemo(
    () =>
      reviews.find(
        (r) => r.periodType === activeWindow.periodType && r.periodKey === activeWindow.periodKey
      ) ?? null,
    [reviews, activeWindow.periodType, activeWindow.periodKey]
  );

  const previousReview = useMemo(() => {
    const sameType = reviews
      .filter(
        (r) =>
          r.periodType === activeWindow.periodType &&
          r.periodKey < activeWindow.periodKey
      )
      .sort((a, b) => b.periodKey.localeCompare(a.periodKey));
    return sameType[0] ?? null;
  }, [reviews, activeWindow.periodType, activeWindow.periodKey]);

  const liveMetrics = useMemo(
    () =>
      computeReviewMetrics({
        window: activeWindow,
        records,
        projects,
        milestones,
        habits,
        habitLogs,
        radarItems,
      }),
    [activeWindow, records, projects, milestones, habits, habitLogs, radarItems]
  );

  const areaBreakdown = useMemo(
    () => computeAreaActivityBreakdown(areas, records, activeWindow),
    [areas, records, activeWindow]
  );

  const habitConsistency = useMemo(
    () => computeHabitPeriodConsistency(habits, habitLogs, activeWindow),
    [habits, habitLogs, activeWindow]
  );

  const activeProjectsProgress = useMemo(
    () =>
      sortWithFavoritesAndOrder(
        projects.filter((p) => p.status !== 'arquivado'),
        (a, b) => a.createdAt.localeCompare(b.createdAt)
      ).map((project) => ({
        project,
        horizon: resolveProjectHorizon(project),
        progress: computeProjectOverallProgress(project, records, milestones),
      })),
    [projects, records, milestones]
  );

  const linkedFinanceMonthKey =
    editorPeriodType === 'mensal' ? activeWindow.periodKey : activeWindow.endDate.slice(0, 7);

  const linkedFinanceSnapshot = useMemo(
    () => financeSnapshots.find((s) => s.monthKey === linkedFinanceMonthKey) ?? null,
    [financeSnapshots, linkedFinanceMonthKey]
  );

  const liveBridgeSummary = useMemo(
    () => (isAdmin ? getMonthlyFinanceBridgeSummary(linkedFinanceMonthKey) : null),
    [isAdmin, getMonthlyFinanceBridgeSummary, linkedFinanceMonthKey]
  );

  // Editable review form state
  const [checklist, setChecklist] = useState<ReviewChecklistItem[]>([]);
  const [rhythmNote, setRhythmNote] = useState<PeriodicReview['rhythmNote']>('');
  const [highlights, setHighlights] = useState('');
  const [blockers, setBlockers] = useState('');
  const [learnings, setLearnings] = useState('');
  const [decisions, setDecisions] = useState('');
  const [nextPriorities, setNextPriorities] = useState<string[]>([]);
  const [newPriorityText, setNewPriorityText] = useState('');
  const [convertedPriorityIdx, setConvertedPriorityIdx] = useState<Record<number, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Sync editor fields when period or saved review identity changes
  const reviewHydrationKey = `${activeWindow.periodType}:${activeWindow.periodKey}:${existingReview?.id ?? 'new'}:${existingReview?.updatedAt ?? ''}`;
  useEffect(() => {
    if (existingReview) {
      setChecklist(
        existingReview.checklist.length > 0
          ? existingReview.checklist
          : buildDefaultReviewChecklist(activeWindow.periodType)
      );
      setRhythmNote(existingReview.rhythmNote);
      setHighlights(existingReview.highlights);
      setBlockers(existingReview.blockers);
      setLearnings(existingReview.learnings);
      setDecisions(existingReview.decisions);
      setNextPriorities(existingReview.nextPriorities);
    } else {
      setChecklist(buildDefaultReviewChecklist(activeWindow.periodType));
      setRhythmNote('');
      setHighlights('');
      setBlockers('');
      setLearnings('');
      setDecisions('');
      setNextPriorities([]);
    }
    setNewPriorityText('');
    setConvertedPriorityIdx({});
    setDirty(false);
    setAiError('');
    setAiMissingKey(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewHydrationKey]);

  // AI Draft privacy partition & confirmation
  const [allowedRestrictedIds, setAllowedRestrictedIds] = useState<string[]>([]);
  const [confirmRestrictedOpen, setConfirmRestrictedOpen] = useState(false);
  const [loadingAiDraft, setLoadingAiDraft] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiMissingKey, setAiMissingKey] = useState(false);

  useEffect(() => {
    if (geminiKey.configured) {
      setAiMissingKey(false);
      setAiError('');
    }
  }, [geminiKey.configured]);

  const periodCandidateRecords = useMemo(() => {
    const active = records.filter((r) => r.status !== 'arquivado' && r.archivedAt === null);
    const inPeriod = active.filter((r) => {
      const c = r.createdAt.slice(0, 10);
      const u = r.updatedAt.slice(0, 10);
      return (
        (c >= activeWindow.startDate && c <= activeWindow.endDate) ||
        (u >= activeWindow.startDate && u <= activeWindow.endDate)
      );
    });
    return (inPeriod.length > 0 ? inPeriod : active)
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 40);
  }, [records, activeWindow.startDate, activeWindow.endDate]);

  const aiPartition = useMemo(
    () => partitionRecordsForAi(periodCandidateRecords, new Set(allowedRestrictedIds)),
    [periodCandidateRecords, allowedRestrictedIds]
  );

  // History tab state
  const [historyFilter, setHistoryFilter] = useState<'todas' | 'semanal' | 'mensal'>('todas');
  const [deleteReviewTarget, setDeleteReviewTarget] = useState<PeriodicReview | null>(null);

  const filteredHistory = useMemo(() => {
    return reviews
      .filter((r) => (historyFilter === 'todas' ? true : r.periodType === historyFilter))
      .slice()
      .sort((a, b) => b.endDate.localeCompare(a.endDate) || b.updatedAt.localeCompare(a.updatedAt));
  }, [reviews, historyFilter]);

  // Finance hook config form
  const [extAppName, setExtAppName] = useState(financeHookConfig.externalAppName);
  const [extAppUrl, setExtAppUrl] = useState(financeHookConfig.externalAppUrl);
  const [extUrlError, setExtUrlError] = useState('');
  const [cadenceNote, setCadenceNote] = useState(financeHookConfig.syncCadenceNote);

  useEffect(() => {
    setExtAppName(financeHookConfig.externalAppName);
    setExtAppUrl(financeHookConfig.externalAppUrl);
    setCadenceNote(financeHookConfig.syncCadenceNote);
  }, [financeHookConfig]);

  // Finance monthly entry form
  const [finMonthKey, setFinMonthKey] = useState(currentMonthKey);
  const [finStatus, setFinStatus] = useState<FinanceQualitativeStatus>('equilibrado');
  const [finSourceApp, setFinSourceApp] = useState(financeHookConfig.externalAppName);
  const [finSavings, setFinSavings] = useState('');
  const [finReserve, setFinReserve] = useState('');
  const [finIncome, setFinIncome] = useState('');
  const [finExpense, setFinExpense] = useState('');
  const [finObjectiveId, setFinObjectiveId] = useState<string>('');
  const [finNote, setFinNote] = useState('');
  const [finError, setFinError] = useState('');
  const [finImportError, setFinImportError] = useState('');
  const [editingFinanceId, setEditingFinanceId] = useState<string | null>(null);
  const [deleteFinanceTarget, setDeleteFinanceTarget] = useState<MonthlyFinanceSnapshot | null>(
    null
  );
  const financeFileInputRef = useRef<HTMLInputElement | null>(null);

  const sortedFinanceSnapshots = useMemo(
    () => [...financeSnapshots].sort((a, b) => b.monthKey.localeCompare(a.monthKey)),
    [financeSnapshots]
  );

  const tabBridgeSummary = useMemo(
    () =>
      isAdmin
        ? getMonthlyFinanceBridgeSummary(finMonthKey || currentFinanceMonthKey)
        : null,
    [isAdmin, getMonthlyFinanceBridgeSummary, finMonthKey, currentFinanceMonthKey]
  );

  const handleSyncBridgeToSnapshot = async (targetMonthKey: string) => {
    const summary = getMonthlyFinanceBridgeSummary(targetMonthKey);
    if (!summary || summary.txCount === 0) {
      notify('Nenhum lançamento encontrado no Painel Financeiro para este mês.', 'alert');
      return;
    }
    const existing = financeSnapshots.find((s) => s.monthKey === targetMonthKey);
    await upsertFinanceSnapshot({
      id: existing?.id,
      monthKey: targetMonthKey,
      status: summary.qualitativeStatus,
      sourceApp: 'Anotaí — Painel Financeiro',
      savingsRatePct: summary.savingsRatePct,
      reserveProgressPct: summary.reserveProgressPct,
      incomeTotal: Math.round(summary.incomeTotal),
      expenseTotal: Math.round(summary.expenseTotal),
      linkedObjectiveId: existing?.linkedObjectiveId ?? null,
      note:
        existing?.note ||
        (summary.budgetsExceeded.length > 0
          ? `Atenção em: ${summary.budgetsExceeded.map((b) => b.cat).slice(0, 2).join(', ')}.`
          : 'Consolidado automaticamente do Painel Financeiro.'),
      privacyLevel: 'restrito',
      importedVia: 'json',
    });
    notify(`Indicador de ${formatMonthLabelPt(targetMonthKey)} sincronizado do Painel Financeiro.`, 'ok');
  };

  // Handlers — Review Editor
  const handlePersistReview = async (status: PeriodicReview['status']) => {
    setSaving(true);
    try {
      const cleanPriorities = nextPriorities.map((p) => p.trim()).filter(Boolean);
      const saved = await saveReview({
        id: existingReview?.id,
        periodType: activeWindow.periodType,
        periodKey: activeWindow.periodKey,
        periodLabel: activeWindow.periodLabel,
        startDate: activeWindow.startDate,
        endDate: activeWindow.endDate,
        status,
        metrics: liveMetrics,
        checklist,
        highlights: highlights.trim(),
        blockers: blockers.trim(),
        learnings: learnings.trim(),
        decisions: decisions.trim(),
        nextPriorities: cleanPriorities,
        rhythmNote,
        linkedFinanceMonth: linkedFinanceSnapshot ? linkedFinanceSnapshot.monthKey : null,
        completedAt:
          status === 'concluida'
            ? existingReview?.completedAt ?? new Date().toISOString()
            : null,
      });
      setDirty(false);
      notify(
        saved.status === 'concluida'
          ? `Revisão ${saved.periodType} concluída e arquivada no histórico.`
          : 'Rascunho da revisão salvo localmente.',
        'ok'
      );
    } catch {
      notify('Não foi possível salvar a revisão localmente.', 'alert');
    } finally {
      setSaving(false);
      setMobileMenuOpen(false);
    }
  };

  const handleExportCurrentMarkdown = () => {
    const draft: PeriodicReview = {
      id: existingReview?.id ?? 'draft',
      periodType: activeWindow.periodType,
      periodKey: activeWindow.periodKey,
      periodLabel: activeWindow.periodLabel,
      startDate: activeWindow.startDate,
      endDate: activeWindow.endDate,
      status: existingReview?.status ?? 'rascunho',
      metrics: liveMetrics,
      checklist,
      highlights,
      blockers,
      learnings,
      decisions,
      nextPriorities,
      rhythmNote,
      linkedFinanceMonth: linkedFinanceSnapshot ? linkedFinanceSnapshot.monthKey : null,
      completedAt: existingReview?.completedAt ?? null,
      createdAt: existingReview?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const md = exportReviewToMarkdown(
      draft,
      editorPeriodType === 'mensal' ? linkedFinanceSnapshot : null,
      financeHookConfig.showMonetaryValues
    );
    downloadTextFile(
      `anotai-revisao-${draft.periodType}-${draft.periodKey}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
    notify('Revisão exportada em Markdown.', 'ok');
    setMobileMenuOpen(false);
  };

  const handleGenerateAiDraft = async () => {
    setMobileMenuOpen(false);
    setAiError('');
    setAiMissingKey(false);
    if (!geminiKey.configured) {
      setAiMissingKey(true);
      setAiError(
        'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para gerar rascunhos com IA.'
      );
      return;
    }
    if (!isOnline) {
      setAiError(
        'Você está offline. A revisão manual e o cálculo de métricas funcionam normalmente sem internet.'
      );
      return;
    }
    setLoadingAiDraft(true);
    try {
      const sanitized = aiPartition.eligible.map((r) => sanitizeRecordForAiPayload(r, 650));
      const draft = await requestAiReviewDraft({
        periodType: activeWindow.periodType,
        periodLabel: activeWindow.periodLabel,
        metrics: {
          concluidos: liveMetrics.completedRecords,
          criados: liveMetrics.createdRecords,
          entradaPendente: liveMetrics.inboxPendingNow,
          projetosMovimentados: `${liveMetrics.activeProjectsTouched}/${liveMetrics.activeProjectsTotal}`,
          marcosConcluidos: liveMetrics.milestonesCompleted,
          habitos: `${liveMetrics.habitLogsCount}/${liveMetrics.habitTargetCount}`,
          decisoes: liveMetrics.decisionsLogged,
          radarTratado: liveMetrics.radarResolvedCount,
        },
        objectives: activeProjectsProgress.slice(0, 10).map((item) => ({
          title: item.project.name,
          progress: item.progress.percent,
          status: item.project.status,
        })),
        records: sanitized,
      });

      if (draft.highlights) setHighlights(draft.highlights);
      if (draft.blockers) setBlockers(draft.blockers);
      if (draft.learnings) setLearnings(draft.learnings);
      if (draft.decisions) setDecisions(draft.decisions);
      if (Array.isArray(draft.nextPriorities) && draft.nextPriorities.length > 0) {
        setNextPriorities(draft.nextPriorities.slice(0, 6));
        setConvertedPriorityIdx({});
      }
      setDirty(true);
      notify(
        'Rascunho preenchido nos campos editáveis. Revise o texto antes de salvar.',
        'ok'
      );
    } catch (err) {
      setAiMissingKey(isGeminiKeyConfigError(err));
      setAiError(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar o rascunho de revisão agora.'
      );
    } finally {
      setLoadingAiDraft(false);
    }
  };

  const handleToggleChecklist = (id: string) => {
    setChecklist((prev) =>
      prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item))
    );
    setDirty(true);
  };

  const handleAddPriority = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPriorityText.trim();
    if (!clean) return;
    setNextPriorities((prev) => [...prev, clean]);
    setNewPriorityText('');
    setDirty(true);
  };

  const handleUpdatePriority = (idx: number, value: string) => {
    setNextPriorities((prev) => prev.map((item, i) => (i === idx ? value : item)));
    setDirty(true);
  };

  const handleRemovePriority = (idx: number) => {
    setNextPriorities((prev) => prev.filter((_, i) => i !== idx));
    setDirty(true);
  };

  const handleConvertPriorityToAction = async (idx: number, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    try {
      await createRecord({
        recordType: 'tarefa',
        title: clean,
        content: `Prioridade definida na revisão ${activeWindow.periodType} (${activeWindow.periodLabel}).`,
        isFlexible: true,
        status: 'ativo',
        epistemicType: 'nao_definido',
        privacyLevel: 'pessoal',
      });
      setConvertedPriorityIdx((prev) => ({ ...prev, [idx]: true }));
      notify(`Tarefa flexível criada: "${clean}".`, 'ok');
    } catch {
      notify('Não foi possível converter a prioridade em ação.', 'alert');
    }
  };

  const handleOpenHistoryReview = (rev: PeriodicReview) => {
    if (rev.periodType === 'semanal') {
      setWeekRefYmd(rev.startDate);
      setActiveTab('semanal');
    } else {
      setMonthKey(rev.periodKey);
      setActiveTab('mensal');
    }
  };

  // Handlers — Finance Hook
  const handleSaveFinanceConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = extAppUrl.trim();
    if (trimmedUrl && !isSafeUrl(trimmedUrl)) {
      setExtUrlError('Informe um endereço válido iniciado por http:// ou https://.');
      return;
    }
    setExtUrlError('');
    await updateFinanceHookConfig({
      externalAppName: extAppName.trim().slice(0, 80),
      externalAppUrl: trimmedUrl,
      syncCadenceNote: cadenceNote.trim().slice(0, 240),
    });
    notify('Preferências da integração financeira salvas.', 'ok');
  };

  const handleToggleMonetaryValues = async () => {
    await updateFinanceHookConfig({
      showMonetaryValues: !financeHookConfig.showMonetaryValues,
    });
  };

  const loadSnapshotIntoForm = (snap: MonthlyFinanceSnapshot) => {
    setEditingFinanceId(snap.id);
    setFinMonthKey(snap.monthKey);
    setFinStatus(snap.status);
    setFinSourceApp(snap.sourceApp);
    setFinSavings(snap.savingsRatePct !== null ? String(snap.savingsRatePct) : '');
    setFinReserve(snap.reserveProgressPct !== null ? String(snap.reserveProgressPct) : '');
    setFinIncome(snap.incomeTotal !== null ? String(snap.incomeTotal) : '');
    setFinExpense(snap.expenseTotal !== null ? String(snap.expenseTotal) : '');
    setFinObjectiveId(snap.linkedObjectiveId ?? '');
    setFinNote(snap.note);
    setFinError('');
  };

  const resetFinanceForm = () => {
    setEditingFinanceId(null);
    setFinMonthKey(currentMonthKey);
    setFinStatus('equilibrado');
    setFinSourceApp(financeHookConfig.externalAppName);
    setFinSavings('');
    setFinReserve('');
    setFinIncome('');
    setFinExpense('');
    setFinObjectiveId('');
    setFinNote('');
    setFinError('');
  };

  const handleSaveFinanceSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(finMonthKey.trim())) {
      setFinError('Selecione um mês válido no formato AAAA-MM.');
      return;
    }
    const savingsRaw = parseNumericInput(finSavings);
    const reserveRaw = parseNumericInput(finReserve);
    if (savingsRaw !== null && (savingsRaw < 0 || savingsRaw > 100)) {
      setFinError('A taxa de poupança deve ficar entre 0% e 100%.');
      return;
    }
    if (reserveRaw !== null && (reserveRaw < 0 || reserveRaw > 100)) {
      setFinError('O progresso da reserva deve ficar entre 0% e 100%.');
      return;
    }
    setFinError('');
    await upsertFinanceSnapshot({
      id: editingFinanceId ?? undefined,
      monthKey: finMonthKey.trim(),
      status: finStatus,
      sourceApp: finSourceApp.trim().slice(0, 80) || financeHookConfig.externalAppName,
      savingsRatePct: savingsRaw !== null ? Math.round(savingsRaw * 10) / 10 : null,
      reserveProgressPct: reserveRaw !== null ? Math.round(reserveRaw * 10) / 10 : null,
      incomeTotal: parseNumericInput(finIncome),
      expenseTotal: parseNumericInput(finExpense),
      linkedObjectiveId: finObjectiveId || null,
      note: finNote.trim().slice(0, 500),
      privacyLevel: 'restrito',
      importedVia: 'manual',
    });
    notify(`Resumo financeiro de ${formatMonthLabelPt(finMonthKey.trim())} salvo como Restrito.`, 'ok');
    resetFinanceForm();
  };

  const handleFinanceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFinImportError('');
    try {
      const text = await file.text();
      const parsed = parseFinanceSummaryImport(text, financeHookConfig.externalAppName);
      if (parsed.error || parsed.rows.length === 0) {
        setFinImportError(parsed.error ?? 'Nenhum indicador mensal encontrado no arquivo.');
        return;
      }
      const count = await importFinanceSnapshots(parsed.rows);
      notify(
        `${count} ${count === 1 ? 'mês consolidado importado' : 'meses consolidados importados'} como Restrito.`,
        'ok'
      );
    } catch {
      setFinImportError('Falha ao ler o arquivo selecionado.');
    }
  };

  const isEditorTab = activeTab === 'semanal' || activeTab === 'mensal';
  const checklistDoneCount = checklist.filter((c) => c.done).length;
  const safeExternalAppUrl =
    financeHookConfig.externalAppUrl.trim() && isSafeUrl(financeHookConfig.externalAppUrl)
      ? financeHookConfig.externalAppUrl.trim()
      : '';

  const isCurrentPeriod =
    editorPeriodType === 'semanal'
      ? activeWindow.periodKey === getIsoWeekWindow(todayStr).periodKey
      : activeWindow.periodKey === currentMonthKey;

  return (
    <div className="space-y-7">
      {/* Header + responsive action bar */}
      {(!embedded || isEditorTab) && (
        <header
          className={`flex flex-col justify-between gap-4 sm:flex-row sm:items-end ${
            embedded ? 'sm:justify-end' : ''
          }`}
        >
          {!embedded && (
            <div>
              <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
                Revisões
              </h1>
              <p className="mt-1.5 text-sm text-[var(--muted)]">
                Fechamentos semanais e mensais sem pressa, histórico de evolução e indicadores financeiros leves.
              </p>
            </div>
          )}

          {isEditorTab && (
          <div className="shrink-0">
            {/* Desktop: all actions inline */}
            <div className="hidden flex-wrap items-center gap-2 sm:flex">
              <button
                type="button"
                onClick={handleGenerateAiDraft}
                disabled={loadingAiDraft}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-60"
              >
                {loadingAiDraft ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                ) : (
                  <FilePenLine className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                Rascunho com IA
              </button>
              <button
                type="button"
                onClick={handleExportCurrentMarkdown}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                <Download className="h-3.5 w-3.5" />
                Markdown
              </button>
              <button
                type="button"
                onClick={() => handlePersistReview('rascunho')}
                disabled={saving}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                Salvar rascunho
              </button>
              <button
                type="button"
                onClick={() => handlePersistReview('concluida')}
                disabled={saving}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Concluir revisão
              </button>
            </div>

            {/* Mobile: primary action + compact "+" overflow menu */}
            <div ref={mobileMenuRef} className="relative flex items-center gap-2 sm:hidden">
              <button
                type="button"
                onClick={() => handlePersistReview('concluida')}
                disabled={saving}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Concluir revisão
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Mais ações da revisão"
                aria-expanded={mobileMenuOpen}
                className="inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              </button>

              {mobileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-lg"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handlePersistReview('rascunho')}
                    disabled={saving}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Save className="h-3.5 w-3.5 text-[var(--muted)]" />
                    Salvar rascunho
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleGenerateAiDraft}
                    disabled={loadingAiDraft}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <FilePenLine className="h-3.5 w-3.5 text-[var(--accent)]" />
                    {loadingAiDraft ? 'Gerando rascunho...' : 'Gerar rascunho com IA'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportCurrentMarkdown}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Download className="h-3.5 w-3.5 text-[var(--muted)]" />
                    Exportar Markdown
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      openAiAssistant({
                        prompt: `Ajude-me a refletir sobre minha revisão ${activeWindow.periodType} (${activeWindow.periodLabel}), destacando avanços reais e decisões pendentes.`,
                      });
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <MessageSquareText className="h-3.5 w-3.5 text-[var(--muted)]" />
                    Discutir no assistente
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
        </header>
      )}

      {/* Scroll-safe underline tab bar */}
      <div
        role="tablist"
        aria-label="Seções de revisões"
        className="flex items-center gap-6 overflow-x-auto border-b border-[var(--border)]"
      >
        {(
          [
            { id: 'semanal', label: 'Semanal' },
            { id: 'mensal', label: 'Mensal' },
            { id: 'historico', label: `Histórico (${reviews.length})` },
            { id: 'financas', label: 'Integração financeira' },
          ] as Array<{ id: ReviewsTab; label: string }>
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`relative shrink-0 whitespace-nowrap pb-3 text-sm font-medium transition-colors ${
                isActive
                  ? 'text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              {tab.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent)]" />
              )}
            </button>
          );
        })}
      </div>

      {/* WEEKLY & MONTHLY REVIEW EDITOR */}
      {isEditorTab && (
        <div className="space-y-8">
          {/* Period navigator */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={editorPeriodType === 'semanal' ? 'Semana anterior' : 'Mês anterior'}
                onClick={() =>
                  editorPeriodType === 'semanal'
                    ? setWeekRefYmd((prev) => shiftWeekReference(prev, -1))
                    : setMonthKey((prev) => shiftMonthKey(prev, -1))
                }
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={editorPeriodType === 'semanal' ? 'Próxima semana' : 'Próximo mês'}
                onClick={() =>
                  editorPeriodType === 'semanal'
                    ? setWeekRefYmd((prev) => shiftWeekReference(prev, 1))
                    : setMonthKey((prev) => shiftMonthKey(prev, 1))
                }
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <div className="ml-1.5">
                <p className="font-display text-lg font-semibold leading-tight text-[var(--foreground)]">
                  {activeWindow.periodLabel}
                </p>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  {editorPeriodType === 'semanal'
                    ? 'Segunda a domingo'
                    : `${formatShortDate(activeWindow.startDate)} a ${formatShortDate(activeWindow.endDate)}`}
                  {' · '}
                  <span
                    className={
                      existingReview?.status === 'concluida'
                        ? 'font-medium text-[var(--status-ok)]'
                        : 'font-medium text-[var(--foreground)]'
                    }
                  >
                    {existingReview
                      ? existingReview.status === 'concluida'
                        ? 'Concluída'
                        : 'Rascunho salvo'
                      : 'Nova revisão'}
                  </span>
                  {dirty && ' · alterações não salvas'}
                </p>
              </div>
            </div>

            {!isCurrentPeriod && (
              <button
                type="button"
                onClick={() =>
                  editorPeriodType === 'semanal'
                    ? setWeekRefYmd(todayStr)
                    : setMonthKey(currentMonthKey)
                }
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                Voltar ao atual
              </button>
            )}
          </div>

          {/* Live consolidated metrics strip */}
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
                  Concluídos
                </p>
                <p className="font-mono-tabular mt-1 text-2xl font-semibold text-[var(--foreground)]">
                  {liveMetrics.completedRecords}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                  {formatDeltaLabel(
                    liveMetrics.completedRecords,
                    previousReview?.metrics.completedRecords
                  ) || 'no período'}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
                  Criados · Entrada
                </p>
                <p className="font-mono-tabular mt-1 text-2xl font-semibold text-[var(--foreground)]">
                  {liveMetrics.createdRecords}
                  <span className="ml-1.5 text-sm font-normal text-[var(--muted)]">
                    / {liveMetrics.inboxPendingNow} pend.
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                  {formatDeltaLabel(
                    liveMetrics.createdRecords,
                    previousReview?.metrics.createdRecords
                  ) || 'novos registros'}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
                  Projetos ativos
                </p>
                <p className="font-mono-tabular mt-1 text-2xl font-semibold text-[var(--foreground)]">
                  {liveMetrics.activeProjectsTouched}
                  <span className="text-sm font-normal text-[var(--muted)]">
                    /{liveMetrics.activeProjectsTotal}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                  {liveMetrics.milestonesCompleted}{' '}
                  {liveMetrics.milestonesCompleted === 1
                    ? 'tarefa de projeto concluída'
                    : 'tarefas de projeto concluídas'}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
                  Hábitos
                </p>
                <p className="font-mono-tabular mt-1 text-2xl font-semibold text-[var(--foreground)]">
                  {liveMetrics.habitLogsCount}
                  <span className="text-sm font-normal text-[var(--muted)]">
                    /{liveMetrics.habitTargetCount}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                  constância sem penalidade
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)]">
              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                {liveMetrics.decisionsLogged}
              </span>{' '}
              {liveMetrics.decisionsLogged === 1 ? 'decisão' : 'decisões'}
              {' · '}
              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                {liveMetrics.opportunitiesOpen}
              </span>{' '}
              {liveMetrics.opportunitiesOpen === 1
                ? 'oportunidade em aberto'
                : 'oportunidades em aberto'}
              {' · '}
              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                {liveMetrics.radarResolvedCount}
              </span>{' '}
              do Radar tratadas ({liveMetrics.radarPendingNow} pendentes)
              {' · '}
              Base epistêmica: {liveMetrics.epistemicFacts} fato(s),{' '}
              {liveMetrics.epistemicHypotheses} hipótese(s), {liveMetrics.epistemicProposals}{' '}
              proposta(s)
            </p>
          </section>

          {/* Monthly deep-dive blocks */}
          {editorPeriodType === 'mensal' && (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Projects & horizons evolution */}
              <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-base font-semibold">
                    Evolução dos projetos
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveModule('projetos')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Abrir
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
                {activeProjectsProgress.length === 0 ? (
                  <p className="text-sm text-[var(--muted)]">Nenhum projeto ativo cadastrado.</p>
                ) : (
                  <ul className="space-y-3">
                    {activeProjectsProgress.map(({ project, horizon, progress }) => (
                      <li key={project.id} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => openProjectWorkspace(project.id)}
                            className="truncate text-left font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                          >
                            {project.name}
                          </button>
                          <span className="font-mono-tabular shrink-0 text-[var(--muted)]">
                            {progress.percent}% · {OBJECTIVE_HORIZON_LABELS[horizon]}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--surface-subtle)]">
                          <div
                            className="h-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                            style={{ width: `${progress.percent}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Life area distribution */}
              <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-base font-semibold">
                    Distribuição por área da vida
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveModule('areas')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Áreas
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
                <ul className="space-y-2.5">
                  {areaBreakdown.map((row) => (
                    <li key={row.areaId} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="truncate font-medium text-[var(--foreground)]">
                          {row.areaName}
                        </span>
                        <span className="font-mono-tabular shrink-0 text-[var(--muted)]">
                          {row.periodCount} no mês · {row.totalActiveCount} ativos ({row.sharePct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--surface-subtle)]">
                        <div
                          className="h-full bg-[var(--foreground)]/55 transition-[width] duration-200 ease-out"
                          style={{ width: `${row.sharePct}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Habit period consistency (gentle, zero punishment) */}
              <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-base font-semibold">
                    Constância gentil de hábitos
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveModule('rotina')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Tarefas e hábitos
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
                {habitConsistency.length === 0 ? (
                  <p className="text-sm text-[var(--muted)]">Nenhum hábito cadastrado ainda.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {habitConsistency.map(({ habit, done, target, pct }) => (
                      <li key={habit.id} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <span className="truncate font-medium text-[var(--foreground)]">
                            {habit.name}
                            {habit.paused && (
                              <span className="ml-1.5 font-normal text-[var(--muted)]">
                                (pausado)
                              </span>
                            )}
                          </span>
                          <span className="font-mono-tabular shrink-0 text-[var(--muted)]">
                            {done}/{target} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--surface-subtle)]">
                          <div
                            className="h-full bg-[var(--status-ok)] transition-[width] duration-200 ease-out"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Linked monthly finance indicator */}
              <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-base font-semibold">
                      Resumo financeiro do mês
                    </h2>
                    {liveBridgeSummary && liveBridgeSummary.txCount > 0 && (
                      <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                        Painel Financeiro
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setActiveModule('financeiro')}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        Painel Financeiro
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFinMonthKey(activeWindow.periodKey);
                        setActiveTab('financas');
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      {linkedFinanceSnapshot ? 'Editar resumo' : 'Registrar mês'}
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {liveBridgeSummary && liveBridgeSummary.txCount > 0 ? (
                  <div className="space-y-2.5 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--muted)]">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                        <span
                          className={`font-semibold ${financeStatusToneClass(
                            liveBridgeSummary.qualitativeStatus
                          )}`}
                        >
                          {FINANCE_STATUS_LABELS[liveBridgeSummary.qualitativeStatus]}
                        </span>
                        <span className="font-mono-tabular">
                          · {liveBridgeSummary.txCount} lançamentos
                        </span>
                        <span>· Restrito</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleToggleMonetaryValues}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        {financeHookConfig.showMonetaryValues ? (
                          <Eye className="h-3 w-3" />
                        ) : (
                          <EyeOff className="h-3 w-3" />
                        )}
                        {financeHookConfig.showMonetaryValues ? 'Ocultar R$' : 'Mostrar R$'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-[var(--muted)]">
                          Taxa de poupança
                        </p>
                        <p className="font-mono-tabular text-lg font-semibold">
                          {liveBridgeSummary.savingsRatePct !== null
                            ? `${liveBridgeSummary.savingsRatePct}%`
                            : '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-[var(--muted)]">
                          Reserva / meta
                        </p>
                        <p className="font-mono-tabular text-lg font-semibold">
                          {liveBridgeSummary.reserveProgressPct !== null
                            ? `${liveBridgeSummary.reserveProgressPct}%`
                            : '—'}
                        </p>
                      </div>
                    </div>
                    {financeHookConfig.showMonetaryValues && (
                      <p className="font-mono-tabular text-xs text-[var(--muted)]">
                        Entradas: {formatCurrencyBrl(liveBridgeSummary.incomeTotal)} · Saídas:{' '}
                        {formatCurrencyBrl(liveBridgeSummary.expenseTotal)}
                      </p>
                    )}
                    {liveBridgeSummary.budgetsExceeded.length > 0 && (
                      <p className="text-xs text-[var(--status-alert)]">
                        Orçamento excedido em{' '}
                        {liveBridgeSummary.budgetsExceeded
                          .slice(0, 2)
                          .map((b) => b.cat)
                          .join(', ')}
                        .
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {linkedFinanceSnapshot?.note ? (
                        <p className="text-xs leading-relaxed text-[var(--muted)]">
                          {linkedFinanceSnapshot.note}
                        </p>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSyncBridgeToSnapshot(linkedFinanceMonthKey)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                      >
                        <Save className="h-3 w-3" />
                        {linkedFinanceSnapshot ? 'Atualizar snapshot' : 'Fixar snapshot mensal'}
                      </button>
                    </div>
                  </div>
                ) : linkedFinanceSnapshot ? (
                  <div className="space-y-2.5 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                      <span
                        className={`font-semibold ${financeStatusToneClass(
                          linkedFinanceSnapshot.status
                        )}`}
                      >
                        {FINANCE_STATUS_LABELS[linkedFinanceSnapshot.status]}
                      </span>
                      {linkedFinanceSnapshot.sourceApp && (
                        <span>· {linkedFinanceSnapshot.sourceApp}</span>
                      )}
                      <span>· Restrito</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-[var(--muted)]">
                          Taxa de poupança
                        </p>
                        <p className="font-mono-tabular text-lg font-semibold">
                          {linkedFinanceSnapshot.savingsRatePct !== null
                            ? `${linkedFinanceSnapshot.savingsRatePct}%`
                            : '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-[var(--muted)]">
                          Reserva / meta
                        </p>
                        <p className="font-mono-tabular text-lg font-semibold">
                          {linkedFinanceSnapshot.reserveProgressPct !== null
                            ? `${linkedFinanceSnapshot.reserveProgressPct}%`
                            : '—'}
                        </p>
                      </div>
                    </div>
                    {financeHookConfig.showMonetaryValues &&
                      (linkedFinanceSnapshot.incomeTotal !== null ||
                        linkedFinanceSnapshot.expenseTotal !== null) && (
                        <p className="font-mono-tabular text-xs text-[var(--muted)]">
                          Entradas: {formatCurrencyBrl(linkedFinanceSnapshot.incomeTotal)} · Saídas:{' '}
                          {formatCurrencyBrl(linkedFinanceSnapshot.expenseTotal)}
                        </p>
                      )}
                    {linkedFinanceSnapshot.note && (
                      <p className="text-xs leading-relaxed text-[var(--muted)]">
                        {linkedFinanceSnapshot.note}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 text-xs leading-relaxed text-[var(--muted)]">
                    <p>
                      Nenhum indicador consolidado para{' '}
                      <strong className="font-medium text-[var(--foreground)]">
                        {formatMonthLabelPt(activeWindow.periodKey)}
                      </strong>
                      .
                    </p>
                    <p>
                      Para evitar duplicar lançamentos diários, o Anotaí armazena apenas o resumo
                      mensal consolidado do Painel Financeiro ou importado manualmente.
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Guided checklist */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-semibold">
                Checklist guiado
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                {checklistDoneCount}/{checklist.length} marcados
              </span>
            </div>
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              {checklist.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <label className="flex flex-1 cursor-pointer items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => handleToggleChecklist(item.id)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <span
                      className={
                        item.done
                          ? 'text-[var(--muted)] line-through'
                          : 'text-[var(--foreground)]'
                      }
                    >
                      {item.label}
                    </span>
                  </label>
                  {item.targetModule && (
                    <button
                      type="button"
                      onClick={() => setActiveModule(item.targetModule!)}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--accent)]"
                    >
                      Abrir
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  )}
                  {item.id === 'chk-m-fin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setFinMonthKey(activeWindow.periodKey);
                        setActiveTab('financas');
                      }}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--accent)]"
                    >
                      Abrir
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* AI privacy guardrail bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/70 px-4 py-2.5 text-xs text-[var(--muted)]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
              <span>
                Rascunho opcional por IA: considera{' '}
                <strong className="font-medium text-[var(--foreground)]">
                  {aiPartition.eligible.length}
                </strong>{' '}
                registro(s) elegível(is) e apenas preenche os campos abaixo.
              </span>
              {aiPartition.blockedSensitiveCount > 0 && (
                <span className="inline-flex items-center gap-1 text-[var(--foreground)]">
                  <Lock className="h-3 w-3" />
                  {aiPartition.blockedSensitiveCount} sensível(is) bloqueado(s)
                </span>
              )}
            </div>
            {aiPartition.pendingRestricted.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmRestrictedOpen(true)}
                className="font-medium text-[var(--accent)] hover:underline"
              >
                Incluir {aiPartition.pendingRestricted.length} restrito(s)...
              </button>
            )}
          </div>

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
                className="flex items-start gap-2.5 rounded-xl border border-[var(--status-alert)]/40 bg-[var(--status-alert)]/5 px-4 py-3 text-xs text-[var(--status-alert)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{aiError}</span>
              </div>
            ))}

          {/* Rhythm perceived (non-numeric, toggleable) */}
          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Ritmo percebido</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {RHYTHM_OPTIONS.map((opt) => {
                const selected = rhythmNote === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setRhythmNote(selected ? '' : opt);
                      setDirty(true);
                    }}
                    className={`min-h-[40px] rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    {REVIEW_RHYTHM_LABELS[opt]}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Reflections textareas */}
          <section className="space-y-4">
            <h2 className="font-display text-lg font-semibold">Reflexões do período</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="rev-highlights"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Principais avanços
                </label>
                <textarea
                  id="rev-highlights"
                  rows={4}
                  value={highlights}
                  onChange={(e) => {
                    setHighlights(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="O que avançou de verdade, mesmo em passos pequenos?"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="rev-blockers"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Pendências e pontos de atenção
                </label>
                <textarea
                  id="rev-blockers"
                  rows={4}
                  value={blockers}
                  onChange={(e) => {
                    setBlockers(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="O que ficou aguardando retorno, travou ou precisa ser renegociado?"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="rev-learnings"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Aprendizados
                </label>
                <textarea
                  id="rev-learnings"
                  rows={4}
                  value={learnings}
                  onChange={(e) => {
                    setLearnings(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="Padrões observados, ajustes de método ou leituras marcantes."
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="rev-decisions"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Decisões e cortes conscientes
                </label>
                <textarea
                  id="rev-decisions"
                  rows={4}
                  value={decisions}
                  onChange={(e) => {
                    setDecisions(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="O que foi decidido encerrar, pausar ou manter como prioridade?"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Next priorities with one-click "Virar ação" */}
          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold">
              {editorPeriodType === 'semanal'
                ? 'Prioridades da próxima semana'
                : 'Foco do próximo mês'}
            </h2>

            {nextPriorities.length > 0 && (
              <ul className="space-y-2">
                {nextPriorities.map((prio, idx) => (
                  <li
                    key={idx}
                    className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 sm:flex-row sm:items-center"
                  >
                    <input
                      type="text"
                      aria-label={`Prioridade ${idx + 1}`}
                      value={prio}
                      onChange={(e) => handleUpdatePriority(idx, e.target.value)}
                      className="flex-1 bg-transparent px-2 py-1 text-sm text-[var(--foreground)] focus:outline-none"
                    />
                    <div className="flex shrink-0 items-center justify-end gap-1.5">
                      {convertedPriorityIdx[idx] ? (
                        <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--status-ok)]">
                          <Check className="h-3.5 w-3.5" />
                          Ação criada
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleConvertPriorityToAction(idx, prio)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        >
                          <ArrowUpRight className="h-3 w-3 text-[var(--accent)]" />
                          Virar ação
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Remover prioridade ${idx + 1}`}
                        onClick={() => handleRemovePriority(idx)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={handleAddPriority} className="flex items-center gap-2">
              <label htmlFor="rev-new-priority" className="sr-only">
                Nova prioridade
              </label>
              <input
                id="rev-new-priority"
                type="text"
                value={newPriorityText}
                onChange={(e) => setNewPriorityText(e.target.value)}
                placeholder="Adicionar uma prioridade realista (ex.: concluir pauta sobre orçamento)..."
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Adicionar</span>
              </button>
            </form>
          </section>

          {/* Bottom quick save strip */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-5">
            <button
              type="button"
              onClick={() => handlePersistReview('rascunho')}
              disabled={saving}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              Salvar rascunho
            </button>
            <button
              type="button"
              onClick={() => handlePersistReview('concluida')}
              disabled={saving}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Concluir revisão
            </button>
          </div>
        </div>
      )}

      {/* HISTORY ARCHIVE TAB */}
      {activeTab === 'historico' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold">Arquivo de revisões</h2>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'todas', label: 'Todas' },
                  { id: 'semanal', label: 'Semanais' },
                  { id: 'mensal', label: 'Mensais' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setHistoryFilter(opt.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    historyFilter === opt.id
                      ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] px-6 py-10 text-center">
              <History className="mx-auto h-6 w-6 text-[var(--muted)]" />
              <p className="mt-2 text-sm font-medium text-[var(--foreground)]">
                Nenhuma revisão registrada neste filtro.
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Salve um rascunho ou conclua uma revisão semanal ou mensal para construir seu histórico.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              {filteredHistory.map((rev) => {
                const revFinance = rev.linkedFinanceMonth
                  ? financeSnapshots.find((s) => s.monthKey === rev.linkedFinanceMonth) ?? null
                  : null;
                return (
                  <li
                    key={rev.id}
                    className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-start"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                        <span className="font-medium uppercase tracking-wider text-[var(--accent)]">
                          {rev.periodType === 'semanal' ? 'Semanal' : 'Mensal'}
                        </span>
                        <span>·</span>
                        <span
                          className={
                            rev.status === 'concluida'
                              ? 'font-medium text-[var(--status-ok)]'
                              : 'text-[var(--muted)]'
                          }
                        >
                          {rev.status === 'concluida' ? 'Concluída' : 'Rascunho'}
                        </span>
                        {rev.rhythmNote && (
                          <>
                            <span>·</span>
                            <span>{REVIEW_RHYTHM_LABELS[rev.rhythmNote]}</span>
                          </>
                        )}
                        <span>·</span>
                        <span>Atualizada em {formatShortDate(rev.updatedAt)}</span>
                      </div>

                      <p className="font-display text-base font-semibold text-[var(--foreground)]">
                        {rev.periodLabel}
                      </p>

                      {rev.highlights && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-[var(--muted)]">
                          {rev.highlights}
                        </p>
                      )}

                      <p className="font-mono-tabular text-[11px] text-[var(--muted)]">
                        {rev.metrics.completedRecords} concluído(s) · {rev.metrics.createdRecords}{' '}
                        criado(s) · {rev.metrics.activeProjectsTouched}/
                        {rev.metrics.activeProjectsTotal} projetos · {rev.metrics.habitLogsCount}/
                        {rev.metrics.habitTargetCount} hábitos · {rev.nextPriorities.length}{' '}
                        prioridade(s)
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenHistoryReview(rev)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Abrir
                      </button>
                      <button
                        type="button"
                        aria-label={`Exportar ${rev.periodLabel} em Markdown`}
                        onClick={() => {
                          const md = exportReviewToMarkdown(
                            rev,
                            revFinance,
                            financeHookConfig.showMonetaryValues
                          );
                          downloadTextFile(
                            `anotai-revisao-${rev.periodType}-${rev.periodKey}.md`,
                            md,
                            'text/markdown;charset=utf-8'
                          );
                          notify('Revisão exportada em Markdown.', 'ok');
                        }}
                        className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir revisão ${rev.periodLabel}`}
                        onClick={() => setDeleteReviewTarget(rev)}
                        className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* LIGHTWEIGHT FINANCIAL INTEGRATION HOOK TAB */}
      {activeTab === 'financas' && (
        <div className="space-y-8">
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/70 p-4 text-xs leading-relaxed text-[var(--muted)] sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div className="space-y-1">
                <p className="font-medium text-[var(--foreground)]">
                  Consolidação financeira integrada ao Painel Financeiro
                </p>
                <p>
                  Os indicadores mensais abaixo são salvos localmente como{' '}
                  <strong className="font-medium text-[var(--foreground)]">Restrito</strong> por
                  padrão e respeitam sua preferência de ocultar ou exibir valores em R$.
                </p>
              </div>
            </div>
            {isAdmin && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {tabBridgeSummary && tabBridgeSummary.txCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleSyncBridgeToSnapshot(finMonthKey || currentFinanceMonthKey)
                    }
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Importar {formatMonthLabelPt(finMonthKey || currentFinanceMonthKey)}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveModule('financeiro')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  Abrir Painel Financeiro
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* External app connection config */}
            <form
              onSubmit={handleSaveFinanceConfig}
              className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-display text-base font-semibold">Aplicativo de origem</h2>
                {safeExternalAppUrl && (
                  <a
                    href={safeExternalAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Abrir externo
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-ext-name"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Nome do app ou planilha externa
                </label>
                <input
                  id="fin-ext-name"
                  type="text"
                  value={extAppName}
                  onChange={(e) => setExtAppName(e.target.value)}
                  placeholder="Ex.: Planilha pessoal, Organizze, Mobills..."
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-ext-url"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Atalho (URL opcional)
                </label>
                <input
                  id="fin-ext-url"
                  type="url"
                  value={extAppUrl}
                  onChange={(e) => {
                    setExtAppUrl(e.target.value);
                    setExtUrlError('');
                  }}
                  placeholder="https://..."
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                {extUrlError && (
                  <p className="text-xs text-[var(--status-alert)]">{extUrlError}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-cadence"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Nota de rotina de atualização
                </label>
                <input
                  id="fin-cadence"
                  type="text"
                  value={cadenceNote}
                  onChange={(e) => setCadenceNote(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
                <button
                  type="button"
                  onClick={handleToggleMonetaryValues}
                  className="inline-flex items-center gap-2 text-xs font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                >
                  {financeHookConfig.showMonetaryValues ? (
                    <Eye className="h-3.5 w-3.5 text-[var(--accent)]" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5 text-[var(--muted)]" />
                  )}
                  {financeHookConfig.showMonetaryValues
                    ? 'Ocultar valores em R$'
                    : 'Exibir valores em R$ (ocultos)'}
                </button>
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  <Save className="h-3.5 w-3.5" />
                  Salvar preferências
                </button>
              </div>
            </form>

            {/* Import JSON / CSV */}
            <div className="flex flex-col justify-between space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="space-y-2.5">
                <h2 className="font-display text-base font-semibold">
                  Importar resumo mensal (JSON ou CSV)
                </h2>
                <p className="text-xs leading-relaxed text-[var(--muted)]">
                  Exporte apenas as linhas consolidadas por mês (
                  <span className="font-mono-tabular">AAAA-MM</span>, situação, taxa de poupança e
                  reserva). Aceita separador vírgula ou ponto e vírgula e decimais brasileiros (ex.:{' '}
                  <span className="font-mono-tabular">18,5</span>).
                </p>
              </div>

              {finImportError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-[var(--status-alert)]/40 bg-[var(--status-alert)]/5 px-3 py-2 text-xs text-[var(--status-alert)]"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{finImportError}</span>
                </div>
              )}

              <div className="space-y-2.5">
                <input
                  ref={financeFileInputRef}
                  type="file"
                  accept=".json,.csv,application/json,text/csv"
                  onChange={handleFinanceFileChange}
                  className="sr-only"
                />
                <button
                  type="button"
                  onClick={() => financeFileInputRef.current?.click()}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Selecionar arquivo JSON ou CSV
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        'modelo-resumo-financeiro.json',
                        SAMPLE_FINANCE_JSON_TEMPLATE,
                        'application/json;charset=utf-8'
                      )
                    }
                    className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Modelo JSON
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        'modelo-resumo-financeiro.csv',
                        SAMPLE_FINANCE_CSV_TEMPLATE,
                        'text/csv;charset=utf-8'
                      )
                    }
                    className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Modelo CSV
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Manual monthly snapshot form */}
          <form
            onSubmit={handleSaveFinanceSnapshot}
            className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-base font-semibold">
                {editingFinanceId
                  ? `Editar indicador de ${formatMonthLabelPt(finMonthKey)}`
                  : 'Registrar indicador mensal'}
              </h2>
              {editingFinanceId && (
                <button
                  type="button"
                  onClick={resetFinanceForm}
                  className="text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                >
                  Cancelar edição
                </button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="fin-month"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Mês (AAAA-MM)
                </label>
                <input
                  id="fin-month"
                  type="month"
                  value={finMonthKey}
                  onChange={(e) => setFinMonthKey(e.target.value)}
                  required
                  className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-status"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Situação qualitativa
                </label>
                <select
                  id="fin-status"
                  value={finStatus}
                  onChange={(e) => setFinStatus(e.target.value as FinanceQualitativeStatus)}
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none"
                >
                  {FINANCE_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {FINANCE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-savings"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Taxa de poupança (%)
                </label>
                <input
                  id="fin-savings"
                  type="text"
                  inputMode="decimal"
                  value={finSavings}
                  onChange={(e) => setFinSavings(e.target.value)}
                  placeholder="Ex.: 20"
                  className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-reserve"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Reserva / meta (%)
                </label>
                <input
                  id="fin-reserve"
                  type="text"
                  inputMode="decimal"
                  value={finReserve}
                  onChange={(e) => setFinReserve(e.target.value)}
                  placeholder="Ex.: 68"
                  className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="fin-source"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Origem (opcional)
                </label>
                <input
                  id="fin-source"
                  type="text"
                  value={finSourceApp}
                  onChange={(e) => setFinSourceApp(e.target.value)}
                  placeholder="Ex.: Planilha mensal"
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-objective"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Projeto vinculado (opcional)
                </label>
                <select
                  id="fin-objective"
                  value={finObjectiveId}
                  onChange={(e) => setFinObjectiveId(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="">Nenhum</option>
                  {projects
                    .filter((p) => p.status !== 'arquivado')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-income"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Entradas totais R$ (opcional)
                </label>
                <input
                  id="fin-income"
                  type="text"
                  inputMode="decimal"
                  value={finIncome}
                  onChange={(e) => setFinIncome(e.target.value)}
                  placeholder="Oculto por padrão"
                  className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fin-expense"
                  className="block text-xs font-medium text-[var(--foreground)]"
                >
                  Saídas totais R$ (opcional)
                </label>
                <input
                  id="fin-expense"
                  type="text"
                  inputMode="decimal"
                  value={finExpense}
                  onChange={(e) => setFinExpense(e.target.value)}
                  placeholder="Oculto por padrão"
                  className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="fin-note"
                className="block text-xs font-medium text-[var(--foreground)]"
              >
                Síntese do mês
              </label>
              <textarea
                id="fin-note"
                rows={2}
                value={finNote}
                onChange={(e) => setFinNote(e.target.value)}
                placeholder="Ex.: Mês dentro do previsto, aporte na reserva mantido."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {finError && (
              <p role="alert" className="text-xs text-[var(--status-alert)]">
                {finError}
              </p>
            )}

            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                <Lock className="h-3 w-3" />
                Salvo localmente como Restrito
              </span>
              <button
                type="submit"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                <Save className="h-3.5 w-3.5" />
                {editingFinanceId ? 'Atualizar mês' : 'Salvar resumo mensal'}
              </button>
            </div>
          </form>

          {/* Consolidated months list */}
          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold">
              Meses consolidados ({sortedFinanceSnapshots.length})
            </h2>
            {sortedFinanceSnapshots.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border)] px-6 py-8 text-center text-sm text-[var(--muted)]">
                Nenhum indicador mensal salvo ainda.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {sortedFinanceSnapshots.map((snap) => {
                  const linkedProj = snap.linkedObjectiveId
                    ? projects.find(
                        (p) =>
                          p.id === snap.linkedObjectiveId ||
                          p.id === `proj_obj_${snap.linkedObjectiveId}`
                      )
                    : null;
                  return (
                    <li
                      key={snap.id}
                      className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-display text-base font-semibold text-[var(--foreground)]">
                            {formatMonthLabelPt(snap.monthKey)}
                          </span>
                          <span className="text-xs text-[var(--muted)]">·</span>
                          <span
                            className={`text-xs font-medium ${financeStatusToneClass(snap.status)}`}
                          >
                            {FINANCE_STATUS_LABELS[snap.status]}
                          </span>
                          <span className="text-xs text-[var(--muted)]">
                            · {snap.importedVia.toUpperCase()}
                            {snap.sourceApp ? ` · ${snap.sourceApp}` : ''}
                          </span>
                        </div>

                        <p className="font-mono-tabular text-xs text-[var(--muted)]">
                          Poupança:{' '}
                          <strong className="font-medium text-[var(--foreground)]">
                            {snap.savingsRatePct !== null ? `${snap.savingsRatePct}%` : '—'}
                          </strong>
                          {' · '}
                          Reserva:{' '}
                          <strong className="font-medium text-[var(--foreground)]">
                            {snap.reserveProgressPct !== null
                              ? `${snap.reserveProgressPct}%`
                              : '—'}
                          </strong>
                          {financeHookConfig.showMonetaryValues &&
                            (snap.incomeTotal !== null || snap.expenseTotal !== null) && (
                              <>
                                {' · '}Entradas: {formatCurrencyBrl(snap.incomeTotal)}
                                {' · '}Saídas: {formatCurrencyBrl(snap.expenseTotal)}
                              </>
                            )}
                          {!financeHookConfig.showMonetaryValues &&
                            (snap.incomeTotal !== null || snap.expenseTotal !== null) && (
                              <> · Valores em R$ ocultos</>
                            )}
                        </p>

                        {linkedProj && (
                          <p className="text-xs text-[var(--muted)]">
                            Projeto: {linkedProj.name}
                          </p>
                        )}
                        {snap.note && (
                          <p className="text-xs leading-relaxed text-[var(--muted)]">{snap.note}</p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setMonthKey(snap.monthKey);
                            setActiveTab('mensal');
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        >
                          Ver revisão
                        </button>
                        <button
                          type="button"
                          aria-label={`Editar resumo de ${formatMonthLabelPt(snap.monthKey)}`}
                          onClick={() => loadSnapshotIntoForm(snap)}
                          className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Excluir resumo de ${formatMonthLabelPt(snap.monthKey)}`}
                          onClick={() => setDeleteFinanceTarget(snap)}
                          className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Confirm dialogs */}
      <ConfirmDialog
        open={confirmRestrictedOpen}
        title="Incluir registros restritos no rascunho?"
        description={`Existem ${aiPartition.pendingRestricted.length} registro(s) marcado(s) como Restrito neste período. Ao autorizar, apenas título e resumo textual serão enviados nesta sessão. Registros marcados como Sensível continuam bloqueados no dispositivo.`}
        confirmLabel="Incluir nesta sessão"
        onConfirm={() => {
          setAllowedRestrictedIds((prev) =>
            Array.from(
              new Set([...prev, ...aiPartition.pendingRestricted.map((r) => r.id)])
            )
          );
          setConfirmRestrictedOpen(false);
          notify('Registros restritos autorizados para esta sessão de revisão.', 'neutral');
        }}
        onCancel={() => setConfirmRestrictedOpen(false)}
      />

      <ConfirmDialog
        open={deleteReviewTarget !== null}
        title="Excluir revisão do histórico?"
        description={
          deleteReviewTarget
            ? `A revisão "${deleteReviewTarget.periodLabel}" será removida do seu dispositivo. Seus registros, projetos e hábitos não serão alterados.`
            : ''
        }
        confirmLabel="Excluir revisão"
        destructive
        onConfirm={async () => {
          if (!deleteReviewTarget) return;
          await deleteReview(deleteReviewTarget.id);
          notify('Revisão removida do histórico.', 'neutral');
          setDeleteReviewTarget(null);
        }}
        onCancel={() => setDeleteReviewTarget(null)}
      />

      <ConfirmDialog
        open={deleteFinanceTarget !== null}
        title="Excluir indicador financeiro mensal?"
        description={
          deleteFinanceTarget
            ? `O resumo mensal de ${formatMonthLabelPt(deleteFinanceTarget.monthKey)} será removido localmente.`
            : ''
        }
        confirmLabel="Excluir indicador"
        destructive
        onConfirm={async () => {
          if (!deleteFinanceTarget) return;
          await deleteFinanceSnapshot(deleteFinanceTarget.id);
          if (editingFinanceId === deleteFinanceTarget.id) resetFinanceForm();
          notify('Indicador financeiro removido.', 'neutral');
          setDeleteFinanceTarget(null);
        }}
        onCancel={() => setDeleteFinanceTarget(null)}
      />
    </div>
  );
}
