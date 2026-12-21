import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckSquare,
  Clock,
  Inbox,
  Link2,
  Lock,
  Mic,
  Paperclip,
  Receipt,
  Tag,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { localRepo } from '../db/indexedDb';
import { upsertFinanceInboxItemFirestore } from '../modules/financeiro/services/firestoreSync';
import type {
  FinanceInboxItem,
  PrivacyLevel,
  RecordAttachment,
  RecordType,
  TagItem,
} from '../types/anotai';
import {
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
  SELECTABLE_RECORD_TYPES,
} from '../types/anotai';
import {
  extractFirstSafeUrl,
  extractUrlHostname,
  isTaskRecordType,
  matchAutoRules,
  normalizeRecordType,
  normalizeText,
  validateCaptureInput,
} from '../utils/domain';
import { createId, formatBytes, shiftYmd, toYmd } from '../utils/format';
import { extractMentionedRecordIds } from '../utils/mentions';
import { canAccessModule, SANDBOX_TEST_UID } from '../utils/rbac';
import { useSwipeToDismiss } from '../hooks/useSwipeToDismiss';
import { MentionAutocompleteField } from './MentionAutocompleteField';
import { SheetDragHandle } from './SheetDragHandle';
import { TagInputWithSuggestions } from './TagInputWithSuggestions';
import { VoiceCapturePanel } from './VoiceCapturePanel';

const MAX_ATTACHMENT_BYTES = 4_000_000;

type CaptureMode = 'entrada' | 'tarefa' | 'gasto';
type TaskDatePreset = 'hoje' | 'amanha' | 'periodo';

function parseBrlAmount(raw: string): number {
  const cleaned = raw.replace(/\s+/g, '').replace(/^R\$/i, '');
  if (!cleaned) return NaN;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : NaN;
}

function formatBrlPreview(amount: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(amount);
}

export function QuickCaptureModal() {
  const { user, userProfile, isTestMode, coupleModeEnabled } = useAuth();
  const {
    captureOpen,
    captureDefaults,
    closeQuickCapture,
    areas,
    projects,
    records,
    rules,
    vaultConfigured,
    isVaultUnlocked,
    openVaultModal,
    createRecord,
    notify,
  } = useAnotai();

  const isFinanceOnly = !isTestMode && userProfile ? !canAccessModule(userProfile, 'inicio') : false;
  const todayYmd = useMemo(() => toYmd(), []);
  const tomorrowYmd = useMemo(() => shiftYmd(todayYmd, 1), [todayYmd]);

  const [mode, setMode] = useState<CaptureMode>('entrada');
  const [voiceMode, setVoiceMode] = useState(false);

  // Shared record fields (Entrada & Tarefa)
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [recordType, setRecordType] = useState<RecordType>('entrada');
  const [areaId, setAreaId] = useState<string>('');
  const [projectId, setProjectId] = useState<string>('');
  const [frontName, setFrontName] = useState<string>('');
  const [privacyLevel, setPrivacyLevel] = useState<PrivacyLevel>('pessoal');
  const [tags, setTags] = useState<TagItem[]>([]);
  const [showDetails, setShowDetails] = useState(false);
  const [attachments, setAttachments] = useState<RecordAttachment[]>([]);
  const [appliedRuleId, setAppliedRuleId] = useState<string | null>(null);
  const [dismissedRuleIds, setDismissedRuleIds] = useState<string[]>([]);

  // Tarefa scheduling fields
  const [taskPreset, setTaskPreset] = useState<TaskDatePreset>('hoje');
  const [scheduledDate, setScheduledDate] = useState(todayYmd);
  const [startDate, setStartDate] = useState(todayYmd);
  const [endDate, setEndDate] = useState(() => shiftYmd(todayYmd, 2));
  const [scheduledTime, setScheduledTime] = useState('');
  const [isFixedSchedule, setIsFixedSchedule] = useState(false);

  // Gasto Rápido fields
  const [gastoAmountStr, setGastoAmountStr] = useState('');
  const [gastoDesc, setGastoDesc] = useState('');
  const [gastoDate, setGastoDate] = useState(todayYmd);
  const [submittingGasto, setSubmittingGasto] = useState(false);

  const [errors, setErrors] = useState<{
    title?: string;
    sourceUrl?: string;
    gastoAmount?: string;
    gastoDesc?: string;
  }>({});
  const [attachError, setAttachError] = useState<string>('');

  const contentRef = useRef<HTMLTextAreaElement>(null);
  const taskTitleRef = useRef<HTMLInputElement>(null);
  const gastoAmountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!captureOpen) return;
    const requestedMode: CaptureMode =
      captureDefaults?.captureMode === 'gasto' && !isFinanceOnly
        ? 'gasto'
        : captureDefaults?.captureMode === 'tarefa' || isTaskRecordType(captureDefaults?.recordType)
          ? 'tarefa'
          : 'entrada';

    setMode(requestedMode);
    setVoiceMode(false);
    setTitle('');
    setContent('');
    setSourceUrl('');
    setSourceLabel('');

    const normalizedDefaultType = captureDefaults?.recordType
      ? normalizeRecordType(captureDefaults.recordType)
      : requestedMode === 'tarefa'
        ? 'tarefa'
        : 'entrada';
    setRecordType(normalizedDefaultType);
    setAreaId(captureDefaults?.areaIds?.[0] ?? '');
    setProjectId(captureDefaults?.projectId ?? '');
    setFrontName(captureDefaults?.frontName ?? '');
    setPrivacyLevel('pessoal');
    setTags([]);
    setAttachments([]);
    setAppliedRuleId(null);
    setDismissedRuleIds([]);
    setErrors({});
    setAttachError('');

    const defStart = captureDefaults?.startDate ?? '';
    const defEnd = captureDefaults?.endDate ?? '';
    const defSched = captureDefaults?.scheduledDate ?? todayYmd;
    if (defStart || defEnd) {
      setTaskPreset('periodo');
      setStartDate(defStart || defSched || todayYmd);
      setEndDate(defEnd || defStart || shiftYmd(todayYmd, 2));
      setScheduledDate(defStart || defSched || todayYmd);
    } else if (defSched === tomorrowYmd) {
      setTaskPreset('amanha');
      setScheduledDate(tomorrowYmd);
      setStartDate(tomorrowYmd);
      setEndDate(shiftYmd(tomorrowYmd, 2));
    } else {
      setTaskPreset('hoje');
      setScheduledDate(defSched || todayYmd);
      setStartDate(defSched || todayYmd);
      setEndDate(shiftYmd(defSched || todayYmd, 2));
    }
    setScheduledTime('');
    setIsFixedSchedule(captureDefaults?.isFlexible === false);

    setGastoAmountStr('');
    setGastoDesc('');
    setGastoDate(todayYmd);
    setSubmittingGasto(false);

    setShowDetails(
      Boolean(
        captureDefaults?.projectId ||
          captureDefaults?.areaIds?.length ||
          (normalizedDefaultType !== 'entrada' && normalizedDefaultType !== 'tarefa')
      )
    );

    window.setTimeout(() => {
      if (requestedMode === 'gasto') {
        gastoAmountRef.current?.focus();
      } else if (requestedMode === 'tarefa') {
        taskTitleRef.current?.focus();
      } else {
        contentRef.current?.focus();
      }
    }, 40);
  }, [captureOpen, captureDefaults, isFinanceOnly, todayYmd, tomorrowYmd]);

  useEffect(() => {
    if (!captureOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeQuickCapture();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [captureOpen, closeQuickCapture]);

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId]
  );

  const suggestions = useMemo(() => {
    const matches = matchAutoRules(`${title} ${content} ${sourceLabel}`, rules);
    return matches.filter(
      (m) => m.ruleId !== appliedRuleId && !dismissedRuleIds.includes(m.ruleId)
    );
  }, [title, content, sourceLabel, rules, appliedRuleId, dismissedRuleIds]);

  const topSuggestion = suggestions[0] ?? null;
  const detectedUrl = useMemo(
    () => (sourceUrl.trim() ? '' : extractFirstSafeUrl(content)),
    [content, sourceUrl]
  );

  const swipe = useSwipeToDismiss({
    open: captureOpen,
    onClose: closeQuickCapture,
  });

  if (!captureOpen) return null;

  const handleModeSwitch = (nextMode: CaptureMode) => {
    setMode(nextMode);
    setErrors({});
    if (nextMode === 'tarefa') {
      setRecordType('tarefa');
      if (!scheduledDate) setScheduledDate(todayYmd);
      window.setTimeout(() => taskTitleRef.current?.focus(), 30);
    } else if (nextMode === 'entrada') {
      if (recordType === 'tarefa') setRecordType('entrada');
      window.setTimeout(() => contentRef.current?.focus(), 30);
    } else {
      window.setTimeout(() => gastoAmountRef.current?.focus(), 30);
    }
  };

  const handleApplySuggestion = () => {
    if (!topSuggestion) return;
    if (topSuggestion.areaId) setAreaId(topSuggestion.areaId);
    if (topSuggestion.projectId) setProjectId(topSuggestion.projectId);
    if (topSuggestion.frontName) setFrontName(topSuggestion.frontName);
    if (topSuggestion.recordType) {
      const normalized = normalizeRecordType(topSuggestion.recordType);
      setRecordType(normalized);
      if (normalized === 'tarefa') setMode('tarefa');
    }
    if (topSuggestion.tags.length > 0) {
      setTags((prev) => {
        const next = [...prev];
        for (const label of topSuggestion.tags) {
          if (!next.some((t) => normalizeText(t.label) === normalizeText(label))) {
            next.push({ label, dimension: 'assunto' });
          }
        }
        return next;
      });
    }
    setAppliedRuleId(topSuggestion.ruleId);
    setShowDetails(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setAttachError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachError('Arquivo acima do limite local de 4 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const keepInline =
        typeof reader.result === 'string' &&
        (file.type.startsWith('image/') || file.type.startsWith('audio/'));
      setAttachments((prev) => [
        ...prev,
        {
          id: createId('att'),
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          dataUrl: keepInline ? (reader.result as string) : undefined,
          createdAt: new Date().toISOString(),
        },
      ]);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmitGasto = async () => {
    const parsedAmount = parseBrlAmount(gastoAmountStr);
    const cleanDesc = gastoDesc.trim();
    const nextErrs: { gastoAmount?: string; gastoDesc?: string } = {};
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      nextErrs.gastoAmount = 'Informe um valor maior que zero.';
    }
    if (!cleanDesc) {
      nextErrs.gastoDesc = 'Descreva brevemente o gasto.';
    }
    if (nextErrs.gastoAmount || nextErrs.gastoDesc) {
      setErrors(nextErrs);
      return;
    }

    setSubmittingGasto(true);
    try {
      const cleanDate = gastoDate || todayYmd;
      const nowIso = new Date().toISOString();
      const storageUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || SANDBOX_TEST_UID;

      // Step 1a: Create linked private Entrada record in Anotaí
      const linkedTags: TagItem[] = [
        { label: 'gasto-rapido', dimension: 'origem' },
        ...tags.filter((t) => normalizeText(t.label) !== 'gasto-rapido'),
      ];
      const linkedRecord = await createRecord({
        recordType: 'entrada',
        title: `${cleanDesc} · ${formatBrlPreview(parsedAmount)}`,
        content: `Gasto rápido enviado à Caixa de Entrada Financeira (${cleanDate}).`,
        privacyLevel: 'pessoal',
        scheduledDate: cleanDate,
        tags: linkedTags,
      });

      // Step 1b: Save privately to fin_inbox (IndexedDB + users/{uid}/financeiro/inbox/items)
      // Strictly isolated — NEVER written to shared_finances or partner paths until confirmed.
      const inboxItem: FinanceInboxItem = {
        id: createId('finbox'),
        ownerUid: storageUid,
        amount: parsedAmount,
        description: cleanDesc,
        txDate: cleanDate,
        status: 'pending',
        linkedRecordId: linkedRecord.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await localRepo.saveFinanceInboxItem(inboxItem);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('anotai:finance-inbox-updated'));
      }
      if (!isTestMode && user?.uid) {
        void upsertFinanceInboxItemFirestore(user.uid, inboxItem, false).catch(() => {
          // Non-blocking: item remains safely queued/stored in IndexedDB fin_inbox
        });
      }

      notify('Gasto enviado para a Caixa de Entrada Financeira.', 'ok');
      closeQuickCapture();
    } finally {
      setSubmittingGasto(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    if (mode === 'gasto') {
      await handleSubmitGasto();
      return;
    }

    const resolvedUrl = sourceUrl.trim() || detectedUrl;
    const effectiveRecordType: RecordType = mode === 'tarefa' ? 'tarefa' : recordType;

    const check = validateCaptureInput({
      title,
      content,
      sourceUrl: resolvedUrl,
      attachmentCount: attachments.length,
    });
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }

    let finalScheduledDate: string | null = null;
    let finalStartDate: string | null = null;
    let finalEndDate: string | null = null;
    let finalTime: string | null = null;
    let finalFlexible = true;

    if (effectiveRecordType === 'tarefa') {
      if (taskPreset === 'periodo') {
        const s = startDate || todayYmd;
        const eDate = endDate && endDate >= s ? endDate : s;
        finalStartDate = s;
        finalEndDate = eDate;
        finalScheduledDate = s;
      } else if (taskPreset === 'amanha') {
        finalScheduledDate = tomorrowYmd;
      } else {
        finalScheduledDate = scheduledDate || todayYmd;
      }
      finalTime = scheduledTime.trim() ? scheduledTime.trim() : null;
      finalFlexible = !(isFixedSchedule || Boolean(finalTime));
    }

    await createRecord({
      recordType: effectiveRecordType,
      title:
        title.trim() || content.trim() || resolvedUrl || attachments.length === 0
          ? title
          : attachments[0].name,
      content,
      areaIds: areaId ? [areaId] : [],
      projectId: projectId || null,
      frontName: frontName || null,
      epistemicType: 'nao_definido',
      privacyLevel,
      sourceUrl: resolvedUrl,
      sourceLabel,
      attachments,
      isFlexible: finalFlexible,
      scheduledDate: finalScheduledDate,
      scheduledTime: finalTime,
      startDate: finalStartDate,
      endDate: finalEndDate,
      linkedRecordIds: extractMentionedRecordIds(`${title}\n${content}`, records),
      tags,
    });

    notify(
      effectiveRecordType === 'entrada'
        ? 'Capturado na Entrada.'
        : effectiveRecordType === 'tarefa'
          ? 'Tarefa salva em Tarefas e hábitos.'
          : `Registro salvo como ${RECORD_TYPE_LABELS[effectiveRecordType]}.`,
      'ok'
    );
    closeQuickCapture();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-capture-title"
      onClick={closeQuickCapture}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe text-[var(--foreground)] sm:rounded-xl sm:p-6"
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />

        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-3">
          <div>
            <h2 id="quick-capture-title" className="font-display text-lg font-semibold">
              Captura rápida
            </h2>
            <p className="text-xs text-[var(--muted)]">
              {mode === 'gasto'
                ? 'Envio privado à Caixa de Entrada Financeira — só entra no saldo após você confirmar.'
                : mode === 'tarefa'
                  ? 'Adicione direto em Tarefas de hoje ou programe para vários dias.'
                  : 'Não é obrigatório classificar agora — organize depois na Entrada.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVoiceMode((v) => !v)}
              aria-pressed={voiceMode}
              aria-label={voiceMode ? 'Voltar para texto' : 'Capturar por voz'}
              title="Capturar por voz"
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                voiceMode
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                  : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:border-[var(--accent)]'
              }`}
            >
              <Mic className="h-4 w-4 shrink-0" strokeWidth={1.85} />
              <span className="hidden sm:inline">Voz</span>
            </button>
            <button
              type="button"
              onClick={closeQuickCapture}
              aria-label="Fechar captura rápida"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {voiceMode ? (
          <VoiceCapturePanel
            onDistributed={closeQuickCapture}
            onCancel={() => setVoiceMode(false)}
          />
        ) : (
        <>
        {/* Mode Selector */}
        <div
          role="tablist"
          aria-label="Modo de captura"
          className="mt-4 grid grid-cols-3 gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'entrada'}
            onClick={() => handleModeSwitch('entrada')}
            className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              mode === 'entrada'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            <Inbox className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Entrada</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'tarefa'}
            onClick={() => handleModeSwitch('tarefa')}
            className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              mode === 'tarefa'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Tarefa</span>
          </button>
          {!isFinanceOnly && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'gasto'}
              onClick={() => handleModeSwitch('gasto')}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                mode === 'gasto'
                  ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              <Receipt className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Gasto Rápido</span>
            </button>
          )}
        </div>

        {/* MODE 3: GASTO RÁPIDO */}
        {mode === 'gasto' ? (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="qc-gasto-amount" className="mb-1 block text-xs text-[var(--muted)]">
                  Valor (R$)
                </label>
                <input
                  id="qc-gasto-amount"
                  ref={gastoAmountRef}
                  type="text"
                  inputMode="decimal"
                  value={gastoAmountStr}
                  onChange={(e) => {
                    setGastoAmountStr(e.target.value);
                    if (errors.gastoAmount) setErrors((p) => ({ ...p, gastoAmount: undefined }));
                  }}
                  placeholder="0,00"
                  className="font-mono-tabular min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
                />
                {errors.gastoAmount && (
                  <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                    {errors.gastoAmount}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="qc-gasto-date" className="mb-1 block text-xs text-[var(--muted)]">
                  Data
                </label>
                <input
                  id="qc-gasto-date"
                  type="date"
                  value={gastoDate}
                  onChange={(e) => setGastoDate(e.target.value)}
                  className="font-mono-tabular min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="qc-gasto-desc" className="mb-1 block text-xs text-[var(--muted)]">
                Descrição
              </label>
              <input
                id="qc-gasto-desc"
                type="text"
                value={gastoDesc}
                onChange={(e) => {
                  setGastoDesc(e.target.value);
                  if (errors.gastoDesc) setErrors((p) => ({ ...p, gastoDesc: undefined }));
                }}
                placeholder="Ex.: Padaria do bairro, Uber, Farmácia..."
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
              />
              {errors.gastoDesc && (
                <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                  {errors.gastoDesc}
                </p>
              )}
            </div>

            <div>
              <span className="mb-1.5 block text-xs text-[var(--muted)]">Etiquetas (opcional)</span>
              <TagInputWithSuggestions
                tags={tags}
                onChange={setTags}
                records={records}
                inputId="qc-gasto-tags"
                compact
              />
            </div>

            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--muted)]">
              <strong className="font-medium text-[var(--foreground)]">Privado até sua revisão:</strong>{' '}
              este valor fica apenas na sua Caixa de Entrada Financeira. Ao abrir o Painel
              Financeiro, você escolhe o cartão{coupleModeEnabled ? ', a categoria e se quer dividir com o casal.' : ' e a categoria.'}
            </div>
          </div>
        ) : (
          /* MODES 1 & 2: ENTRADA | TAREFA */
          <div className="mt-4 space-y-3">
            {mode === 'tarefa' && (
              <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/55 p-3.5">
                <div>
                  <label htmlFor="qc-task-title" className="mb-1 block text-xs text-[var(--muted)]">
                    O que precisa ser feito
                  </label>
                  <input
                    id="qc-task-title"
                    ref={taskTitleRef}
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (errors.title) setErrors((p) => ({ ...p, title: undefined }));
                    }}
                    placeholder="Ex.: Enviar documentos, Revisar contrato, Ir ao cartório..."
                    className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  {errors.title && (
                    <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                      {errors.title}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 inline-flex items-center gap-1 text-xs text-[var(--muted)]">
                    <CalendarDays className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    Quando:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTaskPreset('hoje');
                      setScheduledDate(todayYmd);
                    }}
                    className={`min-h-[36px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      taskPreset === 'hoje'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTaskPreset('amanha');
                      setScheduledDate(tomorrowYmd);
                    }}
                    className={`min-h-[36px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      taskPreset === 'amanha'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    Amanhã
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTaskPreset('periodo');
                      const s = startDate || scheduledDate || todayYmd;
                      setStartDate(s);
                      if (!endDate || endDate < s) setEndDate(shiftYmd(s, 2));
                    }}
                    className={`min-h-[36px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      taskPreset === 'periodo'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    Vários dias
                  </button>
                </div>

                {taskPreset === 'periodo' ? (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label htmlFor="qc-task-start" className="mb-1 block text-xs text-[var(--muted)]">
                        Início
                      </label>
                      <input
                        id="qc-task-start"
                        type="date"
                        value={startDate}
                        onChange={(e) => {
                          const v = e.target.value;
                          setStartDate(v);
                          if (v && endDate < v) setEndDate(v);
                        }}
                        className="font-mono-tabular min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="qc-task-end" className="mb-1 block text-xs text-[var(--muted)]">
                        Fim
                      </label>
                      <input
                        id="qc-task-end"
                        type="date"
                        value={endDate}
                        min={startDate || todayYmd}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="font-mono-tabular min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label htmlFor="qc-task-date" className="mb-1 block text-xs text-[var(--muted)]">
                        Data
                      </label>
                      <input
                        id="qc-task-date"
                        type="date"
                        value={scheduledDate}
                        onChange={(e) => {
                          const v = e.target.value;
                          setScheduledDate(v);
                          if (v === tomorrowYmd) setTaskPreset('amanha');
                          else setTaskPreset('hoje');
                        }}
                        className="font-mono-tabular min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="qc-task-time" className="mb-1 flex items-center gap-1 text-xs text-[var(--muted)]">
                        <Clock className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                        Horário (opcional)
                      </label>
                      <input
                        id="qc-task-time"
                        type="time"
                        value={scheduledTime}
                        onChange={(e) => {
                          setScheduledTime(e.target.value);
                          if (e.target.value) setIsFixedSchedule(true);
                        }}
                        className="font-mono-tabular min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-xs"
                      />
                    </div>
                  </div>
                )}

                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={isFixedSchedule || Boolean(scheduledTime)}
                    onChange={(e) => setIsFixedSchedule(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>Horário fixo (destacar como compromisso em Tarefas e hábitos)</span>
                </label>
              </div>
            )}

            <div>
              <label htmlFor="qc-content" className="sr-only">
                {mode === 'tarefa' ? 'Observações da tarefa (opcional)' : 'Anotação ou ideia'}
              </label>
              <MentionAutocompleteField
                id="qc-content"
                inputRef={contentRef}
                multiline
                rows={mode === 'tarefa' ? 2 : 4}
                value={content}
                onChangeValue={(nextVal) => {
                  setContent(nextVal);
                  if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
                }}
                records={records}
                projects={projects}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                placeholder={
                  mode === 'tarefa'
                    ? 'Detalhes adicionais, contexto ou observações (use @ ou [[ para vincular)...'
                    : 'Escreva uma anotação, tarefa ou use @ / [[ para vincular ideias...'
                }
                className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-3 text-base leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none sm:text-[15px]"
              />
              {mode !== 'tarefa' && errors.title && (
                <p className="mt-1.5 text-xs text-[var(--status-alert)]" role="alert">
                  {errors.title}
                </p>
              )}
              {detectedUrl && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--muted)]">
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>
                    Link reconhecido automaticamente:{' '}
                    <strong className="font-medium text-[var(--foreground)]">
                      {extractUrlHostname(detectedUrl)}
                    </strong>
                  </span>
                </p>
              )}
            </div>

            {topSuggestion && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-[var(--foreground)]">
                  <Tag className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>
                    Regra local <strong>{topSuggestion.ruleName}</strong> (termo:{' '}
                    {topSuggestion.matchedKeywords[0]})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApplySuggestion}
                    className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
                  >
                    Aplicar sugestão
                  </button>
                  <span className="text-[var(--muted-soft)]" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => setDismissedRuleIds((p) => [...p, topSuggestion.ruleId])}
                    className="text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    Ignorar
                  </button>
                </div>
              </div>
            )}

            <TagInputWithSuggestions
              tags={tags}
              onChange={setTags}
              records={records}
              inputId="qc-tags"
              compact
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                <button
                  type="button"
                  onClick={() => setShowDetails((prev) => !prev)}
                  className="min-h-[40px] font-medium text-[var(--foreground)] underline-offset-4 hover:underline"
                >
                  {showDetails ? 'Ocultar detalhes' : 'Área, projeto ou link'}
                </button>
                <label className="flex min-h-[40px] cursor-pointer items-center gap-1.5 hover:text-[var(--foreground)]">
                  <Paperclip className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Anexar</span>
                  <input
                    type="file"
                    className="sr-only"
                    onChange={handleFileChange}
                    aria-label="Anexar arquivo ou imagem"
                  />
                </label>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
                <Lock className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <label htmlFor="qc-privacy" className="sr-only">
                  Privacidade
                </label>
                <select
                  id="qc-privacy"
                  value={privacyLevel}
                  onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel)}
                  className="min-h-[36px] rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-base text-[var(--foreground)] sm:text-xs"
                >
                  {(['pessoal', 'restrito', 'sensivel'] as PrivacyLevel[]).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {PRIVACY_LABELS[lvl]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {privacyLevel === 'sensivel' && (
              <p className="text-[11px] leading-relaxed text-[var(--muted)]">
                {vaultConfigured ? (
                  isVaultUnlocked ? (
                    'Cofre desbloqueado: este registro será criptografado em AES-256-GCM ao salvar.'
                  ) : (
                    <>
                      Cofre trancado: será criptografado assim que você destrancar.{' '}
                      <button
                        type="button"
                        onClick={() => openVaultModal('unlock')}
                        className="font-medium text-[var(--accent)] hover:underline"
                      >
                        Desbloquear agora
                      </button>
                    </>
                  )
                ) : (
                  <>
                    Marcado como sensível (nunca enviado a IA externa).{' '}
                    <button
                      type="button"
                      onClick={() => openVaultModal('setup')}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Ativar cofre criptográfico
                    </button>
                  </>
                )}
              </p>
            )}

            {attachError && (
              <p className="text-xs text-[var(--status-alert)]" role="alert">
                {attachError}
              </p>
            )}

            {attachments.length > 0 && (
              <ul className="space-y-1 border-t border-[var(--border)] pt-2 text-xs text-[var(--muted)]">
                {attachments.map((att) => (
                  <li key={att.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {att.name} ·{' '}
                      <span className="font-mono-tabular">{formatBytes(att.sizeBytes)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                      className="text-[var(--muted)] hover:text-[var(--status-alert)]"
                    >
                      Remover
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {showDetails && (
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
                {mode !== 'tarefa' && (
                  <div className="sm:col-span-2">
                    <label htmlFor="qc-title" className="mb-1 block text-xs text-[var(--muted)]">
                      Título opcional
                    </label>
                    <input
                      id="qc-title"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Se vazio, usamos a primeira linha da anotação"
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                    />
                  </div>
                )}

                {mode !== 'tarefa' && (
                  <div>
                    <label htmlFor="qc-type" className="mb-1 block text-xs text-[var(--muted)]">
                      Tipo de registro
                    </label>
                    <select
                      id="qc-type"
                      value={normalizeRecordType(recordType)}
                      onChange={(e) => {
                        const next = normalizeRecordType(e.target.value);
                        setRecordType(next);
                        if (next === 'tarefa') setMode('tarefa');
                      }}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                    >
                      {SELECTABLE_RECORD_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {RECORD_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="qc-area" className="mb-1 block text-xs text-[var(--muted)]">
                    Área da vida
                  </label>
                  <select
                    id="qc-area"
                    value={areaId}
                    onChange={(e) => setAreaId(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                  >
                    <option value="">Sem área por enquanto</option>
                    {activeAreas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="qc-project" className="mb-1 block text-xs text-[var(--muted)]">
                    Projeto
                  </label>
                  <select
                    id="qc-project"
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value);
                      setFrontName('');
                    }}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                  >
                    <option value="">Nenhum projeto</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedProject && selectedProject.fronts.length > 0 && (
                  <div>
                    <label htmlFor="qc-front" className="mb-1 block text-xs text-[var(--muted)]">
                      Frente do projeto
                    </label>
                    <select
                      id="qc-front"
                      value={frontName}
                      onChange={(e) => setFrontName(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                    >
                      <option value="">Geral</option>
                      {selectedProject.fronts.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="qc-url"
                    className="mb-1 flex items-center gap-1 text-xs text-[var(--muted)]"
                  >
                    <Link2 className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                    Link de referência
                  </label>
                  <input
                    id="qc-url"
                    type="url"
                    value={sourceUrl}
                    onChange={(e) => {
                      setSourceUrl(e.target.value);
                      if (errors.sourceUrl) setErrors((p) => ({ ...p, sourceUrl: undefined }));
                    }}
                    placeholder="https://..."
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                  />
                  {errors.sourceUrl && (
                    <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                      {errors.sourceUrl}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="qc-source" className="mb-1 block text-xs text-[var(--muted)]">
                    Nome da fonte
                  </label>
                  <input
                    id="qc-source"
                    type="text"
                    value={sourceLabel}
                    onChange={(e) => setSourceLabel(e.target.value)}
                    placeholder="Ex.: Livro, artigo, site oficial"
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] sm:text-sm"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
          <span className="hidden text-xs text-[var(--muted)] sm:inline">
            Atalho: <span className="font-mono-tabular">Ctrl+Enter</span> para salvar
          </span>
          <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
            <button
              type="button"
              onClick={closeQuickCapture}
              className="min-h-[44px] whitespace-nowrap rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] sm:min-h-[40px]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submittingGasto}
              className="min-h-[44px] flex-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:min-h-[40px] sm:flex-none"
            >
              {mode === 'gasto'
                ? submittingGasto
                  ? 'Enviando...'
                  : 'Enviar para Caixa de Entrada'
                : mode === 'tarefa'
                  ? 'Salvar tarefa'
                  : 'Salvar registro'}
            </button>
          </div>
        </div>
        </>
        )}
      </form>
    </div>
  );
}
