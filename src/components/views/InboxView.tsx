import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckSquare,
  ChefHat,
  Clock,
  Compass,
  FileAudio,
  ImagePlus,
  Inbox,
  Layers,
  Link2,
  Loader2,
  Lock,
  Mic,
  Paperclip,
  Plus,
  Receipt,
  ShoppingCart,
  Square,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAnotai } from '../../context/AnotaiContext';
import { localRepo } from '../../db/indexedDb';
import { useGeminiKeyStatus } from '../../hooks/useGeminiKeyStatus';
import { saveInboxItemAsRecipe } from '../../modules/alimentacao/services/mealSync';
import { useShoppingList } from '../../modules/financeiro/hooks/useShoppingList';
import { upsertFinanceInboxItemFirestore } from '../../modules/financeiro/services/firestoreSync';
import type { ShoppingCategory } from '../../modules/financeiro/types/shopping';
import { cleanDisplayShoppingName } from '../../modules/financeiro/utils/shoppingHelpers';
import { isGeminiKeyConfigError, requestAiTriage } from '../../services/aiClient';
import type {
  AiTriageSuggestion,
  FinanceInboxItem,
  KnowledgeRecord,
  PrivacyLevel,
  RecordAttachment,
  RecordType,
  TagItem,
} from '../../types/anotai';
import {
  EPISTEMIC_LABELS,
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import {
  isAiBlockedRecord,
  isAiRestrictedRecord,
  sanitizeRecordForAiPayload,
} from '../../utils/aiPrivacy';
import {
  extractFirstSafeUrl,
  extractUrlHostname,
  matchAutoRules,
  normalizeText,
  validateCaptureInput,
} from '../../utils/domain';
import { createId, formatBytes, formatDateTime, shiftYmd, toYmd } from '../../utils/format';
import { getPendingInboxQueue } from '../../utils/focusTriage';
import { SANDBOX_TEST_UID } from '../../utils/rbac';
import { extractMentionedRecordIds } from '../../utils/mentions';
import { ConfirmDialog } from '../ConfirmDialog';
import { MentionAutocompleteField } from '../MentionAutocompleteField';
import { MissingGeminiKeyNotice } from '../MissingGeminiKeyNotice';
import { RapidTriageModal } from '../RapidTriageModal';
import { TagInputWithSuggestions } from '../TagInputWithSuggestions';

const MAX_ATTACHMENT_BYTES = 4_000_000;

type InboxCaptureMode = 'entrada' | 'tarefa' | 'gasto';
type TaskDatePreset = 'hoje' | 'amanha' | 'periodo';

function formatRecordingClock(totalSeconds: number): string {
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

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

const PROMOTE_TARGETS: Array<{ type: RecordType; label: string }> = [
  { type: 'tarefa', label: 'Tarefa' },
  { type: 'nota', label: 'Nota' },
  { type: 'referencia', label: 'Referência' },
];

export function InboxView() {
  const {
    records,
    areas,
    projects,
    rules,
    isOnline,
    vaultConfigured,
    isVaultUnlocked,
    openVaultModal,
    createRecord,
    updateRecord,
    archiveRecord,
    deleteRecord,
    setOpenRecordId,
    openAiSettings,
    notify,
  } = useAnotai();
  const { user, userProfile, isFinanceOnly: authIsFinanceOnly, isTestMode, coupleModeEnabled } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);
  const isFinanceOnly = !isTestMode && authIsFinanceOnly;
  const todayYmd = useMemo(() => toYmd(), []);
  const tomorrowYmd = useMemo(() => shiftYmd(todayYmd, 1), [todayYmd]);

  const { categories: shoppingCategories, addItem: addShoppingItem } = useShoppingList();
  const [shoppingPickerItemId, setShoppingPickerItemId] = useState<string | null>(null);
  const [shoppingItemName, setShoppingItemName] = useState('');
  const [busyShoppingId, setBusyShoppingId] = useState<string | null>(null);
  const [busyRecipeId, setBusyRecipeId] = useState<string | null>(null);

  const [mode, setMode] = useState<InboxCaptureMode>('entrada');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [dismissedAutoUrl, setDismissedAutoUrl] = useState('');
  const [privacyLevel, setPrivacyLevel] = useState<PrivacyLevel>('pessoal');
  const [tags, setTags] = useState<TagItem[]>([]);
  const [areaId, setAreaId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [showLinkRow, setShowLinkRow] = useState(false);
  const [showClassifyRow, setShowClassifyRow] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const mobileToolsRef = useRef<HTMLDivElement | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const docFileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // Tarefa fields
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

  const [attachments, setAttachments] = useState<RecordAttachment[]>([]);
  const [errors, setErrors] = useState<{
    title?: string;
    sourceUrl?: string;
    gastoAmount?: string;
    gastoDesc?: string;
  }>({});
  const [attachError, setAttachError] = useState('');
  const [filterMode, setFilterMode] = useState<'pendentes' | 'arquivadas'>('pendentes');

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!mobileToolsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileToolsOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (mobileToolsRef.current && !mobileToolsRef.current.contains(e.target as Node)) {
        setMobileToolsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [mobileToolsOpen]);

  const [aiLoadingId, setAiLoadingId] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, AiTriageSuggestion>>({});
  const [aiErrors, setAiErrors] = useState<Record<string, string>>({});
  const [aiMissingKeyIds, setAiMissingKeyIds] = useState<Record<string, boolean>>({});
  const [restrictedConfirmItem, setRestrictedConfirmItem] = useState<KnowledgeRecord | null>(null);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<KnowledgeRecord | null>(null);
  const [rapidTriageOpen, setRapidTriageOpen] = useState(false);

  useEffect(() => {
    if (geminiKey.configured) {
      setAiMissingKeyIds({});
      setAiErrors({});
    }
  }, [geminiKey.configured]);

  const detectedUrl = useMemo(() => {
    if (sourceUrl.trim()) return '';
    const found = extractFirstSafeUrl(`${title}\n${content}`);
    if (!found || found === dismissedAutoUrl) return '';
    return found;
  }, [title, content, sourceUrl, dismissedAutoUrl]);

  const liveSuggestion = useMemo(
    () => matchAutoRules(`${title} ${content} ${sourceLabel}`, rules)[0] ?? null,
    [title, content, sourceLabel, rules]
  );

  const pendingInboxCount = useMemo(
    () => getPendingInboxQueue(records).length,
    [records]
  );

  const inboxItems = useMemo(() => {
    return records
      .filter((r) => {
        if (r.recordType !== 'entrada') return false;
        const isArch = r.status === 'arquivado' || r.archivedAt !== null;
        return filterMode === 'pendentes' ? !isArch : isArch;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [records, filterMode]);

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const appendLocalFile = (file: File) => {
    setAttachError('');
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachError(`"${file.name}" excede o limite local de 4 MB.`);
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
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    Array.from(files).forEach(appendLocalFile);
    e.target.value = '';
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && (item.type.startsWith('image/') || item.type.startsWith('audio/'))) {
        const file = item.getAsFile();
        if (file) {
          appendLocalFile(file);
        }
      }
    }
  };

  const handleToggleAudioRecording = async () => {
    setAttachError('');
    if (isRecordingAudio) {
      mediaRecorderRef.current?.stop();
      setIsRecordingAudio(false);
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setAttachError('Gravação direta de áudio não disponível neste navegador. Use Enviar áudio para anexar um arquivo.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        if (blob.size === 0) return;
        if (blob.size > MAX_ATTACHMENT_BYTES) {
          setAttachError('A gravação excedeu o limite local de 4 MB.');
          return;
        }
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const filename = `audio-${hh}h${mm}.${ext}`;
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== 'string') return;
          setAttachments((prev) => [
            ...prev,
            {
              id: createId('att'),
              name: filename,
              mimeType,
              sizeBytes: blob.size,
              dataUrl: reader.result as string,
              createdAt: now.toISOString(),
            },
          ]);
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSeconds(0);
      setIsRecordingAudio(true);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setAttachError('Não foi possível acessar o microfone. Verifique a permissão ou anexe um arquivo de áudio.');
    }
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
          // Non-blocking: item remains safely stored in IndexedDB fin_inbox
        });
      }

      setGastoAmountStr('');
      setGastoDesc('');
      setGastoDate(todayYmd);
      setTags([]);
      setErrors({});
      notify('Gasto enviado para a Caixa de Entrada Financeira.', 'ok');
    } finally {
      setSubmittingGasto(false);
    }
  };

  const handleCapture = async (e?: React.FormEvent, applyRule = false) => {
    if (e) e.preventDefault();
    if (mode === 'gasto') {
      await handleSubmitGasto();
      return;
    }

    const resolvedUrl = sourceUrl.trim() || detectedUrl;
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
    setErrors({});

    const effectiveType: RecordType =
      mode === 'tarefa'
        ? 'tarefa'
        : applyRule && liveSuggestion?.recordType
          ? liveSuggestion.recordType
          : 'entrada';

    let finalScheduledDate: string | null = null;
    let finalStartDate: string | null = null;
    let finalEndDate: string | null = null;
    let finalTime: string | null = null;
    let finalFlexible = true;

    if (effectiveType === 'tarefa') {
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

    const mergedTags: TagItem[] = [...tags];
    if (applyRule && liveSuggestion) {
      for (const label of liveSuggestion.tags) {
        if (!mergedTags.some((t) => normalizeText(t.label) === normalizeText(label))) {
          mergedTags.push({ label, dimension: 'assunto' });
        }
      }
    }

    await createRecord({
      recordType: effectiveType,
      title:
        title.trim() || content.trim() || resolvedUrl || attachments.length === 0
          ? title
          : attachments[0].name,
      content,
      sourceUrl: resolvedUrl,
      sourceLabel,
      privacyLevel,
      attachments,
      areaIds: areaId
        ? [areaId]
        : applyRule && liveSuggestion?.areaId
          ? [liveSuggestion.areaId]
          : [],
      projectId: projectId || (applyRule && liveSuggestion?.projectId ? liveSuggestion.projectId : null),
      frontName: applyRule && liveSuggestion?.frontName ? liveSuggestion.frontName : null,
      epistemicType:
        applyRule && liveSuggestion?.epistemicType
          ? liveSuggestion.epistemicType
          : 'nao_definido',
      isFlexible: finalFlexible,
      scheduledDate: finalScheduledDate,
      scheduledTime: finalTime,
      startDate: finalStartDate,
      endDate: finalEndDate,
      linkedRecordIds: extractMentionedRecordIds(`${title}\n${content}`, records),
      tags: mergedTags,
    });

    setTitle('');
    setContent('');
    setSourceUrl('');
    setSourceLabel('');
    setDismissedAutoUrl('');
    setPrivacyLevel('pessoal');
    setTags([]);
    setAreaId('');
    setProjectId('');
    setAttachments([]);
    setShowLinkRow(false);
    setShowClassifyRow(false);
    setScheduledTime('');
    setIsFixedSchedule(false);
    notify(
      applyRule && liveSuggestion
        ? `Salvo e organizado pela regra "${liveSuggestion.ruleName}".`
        : effectiveType === 'tarefa'
          ? 'Tarefa salva em Tarefas e hábitos.'
          : 'Registro adicionado à Entrada.',
      'ok'
    );
  };

  const handleApplyRuleToExisting = async (recordId: string, text: string) => {
    const match = matchAutoRules(text, rules)[0];
    if (!match) return;
    const current = records.find((r) => r.id === recordId);
    if (!current) return;
    await updateRecord(
      recordId,
      {
        recordType: match.recordType ?? 'nota',
        areaIds: match.areaId
          ? Array.from(new Set([...current.areaIds, match.areaId]))
          : current.areaIds,
        projectId: match.projectId ?? current.projectId,
        frontName: match.frontName ?? current.frontName,
        epistemicType: match.epistemicType ?? current.epistemicType,
        tags: [
          ...current.tags,
          ...match.tags
            .filter((t) => !current.tags.some((x) => x.label.toLowerCase() === t.toLowerCase()))
            .map((label) => ({ label, dimension: 'assunto' as const })),
        ],
      },
      `Triagem por regra local (${match.ruleName})`
    );
    notify(`Organizado pela regra "${match.ruleName}".`, 'ok');
  };

  const handleQuickPromote = async (recordId: string, nextType: RecordType) => {
    await updateRecord(
      recordId,
      { recordType: nextType },
      `Promovido da Entrada para ${RECORD_TYPE_LABELS[nextType]}`
    );
    notify(`Movido para a Biblioteca como ${RECORD_TYPE_LABELS[nextType]}.`, 'ok');
  };

  const handleToggleShoppingPicker = (item: KnowledgeRecord) => {
    if (item.isLocked) {
      notify(
        'Itens protegidos pelo cofre não podem ser enviados para a Lista de Compras.',
        'neutral'
      );
      return;
    }
    if (shoppingPickerItemId === item.id) {
      setShoppingPickerItemId(null);
      setShoppingItemName('');
    } else {
      setShoppingPickerItemId(item.id);
      const candidate = (item.title && item.title.trim()) || item.content.split(/\r?\n/)[0] || '';
      setShoppingItemName(cleanDisplayShoppingName(candidate));
    }
  };

  const handleConfirmSendToShopping = async (
    item: KnowledgeRecord,
    category: ShoppingCategory
  ) => {
    const cleanName = cleanDisplayShoppingName(shoppingItemName);
    if (!cleanName) {
      notify('Informe o nome do item para adicionar à lista.', 'neutral');
      return;
    }
    setBusyShoppingId(item.id);
    try {
      await addShoppingItem(cleanName, category.id);
      await updateRecord(
        item.id,
        { status: 'arquivado' },
        `Triagem: Enviado para Lista de Compras (${category.name})`
      );
      setShoppingPickerItemId(null);
      setShoppingItemName('');
      notify(`"${cleanName}" enviado para ${category.name} na Lista de Compras.`, 'ok');
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar o item para a Lista de Compras.',
        'neutral'
      );
    } finally {
      setBusyShoppingId(null);
    }
  };

  const handleSendItemToRecipe = async (item: KnowledgeRecord) => {
    if (item.isLocked) {
      notify('Itens protegidos pelo cofre não podem ser convertidos em receita.', 'neutral');
      return;
    }
    setBusyRecipeId(item.id);
    try {
      const displayName =
        userProfile?.displayName || user?.displayName || user?.email || 'Usuário';
      const recipe = await saveInboxItemAsRecipe({
        uid: user?.uid || (isTestMode ? SANDBOX_TEST_UID : ''),
        displayName,
        isTestMode,
        item: {
          id: item.id,
          title: item.title,
          content: item.content,
          sourceUrl: item.sourceUrl,
        },
      });
      await updateRecord(
        item.id,
        { status: 'arquivado' },
        `Triagem: Salvo como Receita (${recipe.title})`
      );
      notify(`Receita "${recipe.title}" salva no módulo de Alimentação.`, 'ok');
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar a receita no módulo de Alimentação.',
        'neutral'
      );
    } finally {
      setBusyRecipeId(null);
    }
  };

  const executeAiTriage = async (item: KnowledgeRecord) => {
    if (isAiBlockedRecord(item)) return;
    setAiErrors((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setAiMissingKeyIds((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    if (!geminiKey.configured) {
      setAiMissingKeyIds((prev) => ({ ...prev, [item.id]: true }));
      setAiErrors((prev) => ({
        ...prev,
        [item.id]:
          'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para receber sugestões de triagem.',
      }));
      return;
    }
    if (!isOnline) {
      setAiErrors((prev) => ({
        ...prev,
        [item.id]: 'Sem conexão. Use as regras locais ou a triagem manual offline.',
      }));
      return;
    }
    setAiLoadingId(item.id);
    try {
      const suggestion = await requestAiTriage({
        record: sanitizeRecordForAiPayload(item, 1000),
        areas: areas
          .filter((a) => !a.archived)
          .map((a) => ({ id: a.id, name: a.name, description: a.description })),
        projects: projects
          .filter((p) => p.status !== 'arquivado')
          .map((p) => ({
            id: p.id,
            name: p.name,
            fronts: p.fronts,
            requiresEpistemicTag: p.requiresEpistemicTag,
          })),
      });
      setAiSuggestions((prev) => ({ ...prev, [item.id]: suggestion }));
    } catch (err) {
      if (isGeminiKeyConfigError(err)) {
        setAiMissingKeyIds((prev) => ({ ...prev, [item.id]: true }));
      }
      setAiErrors((prev) => ({
        ...prev,
        [item.id]:
          err instanceof Error
            ? err.message
            : 'Não foi possível obter sugestão da IA agora.',
      }));
    } finally {
      setAiLoadingId(null);
    }
  };

  const handleRequestAiTriage = (item: KnowledgeRecord) => {
    if (isAiBlockedRecord(item)) return;
    if (isAiRestrictedRecord(item)) {
      setRestrictedConfirmItem(item);
      return;
    }
    void executeAiTriage(item);
  };

  const handleApplyAiSuggestion = async (item: KnowledgeRecord, sug: AiTriageSuggestion) => {
    const validAreaId =
      sug.areaId && areas.some((a) => a.id === sug.areaId) ? sug.areaId : null;
    const validProject =
      sug.projectId ? projects.find((p) => p.id === sug.projectId) ?? null : null;
    const validFront =
      validProject && sug.frontName && validProject.fronts.includes(sug.frontName)
        ? sug.frontName
        : item.frontName;

    await updateRecord(
      item.id,
      {
        recordType: sug.recordType,
        areaIds: validAreaId
          ? Array.from(new Set([...item.areaIds, validAreaId]))
          : item.areaIds,
        projectId: validProject ? validProject.id : item.projectId,
        frontName: validFront,
        epistemicType:
          sug.epistemicType && sug.epistemicType !== 'nao_definido'
            ? sug.epistemicType
            : item.epistemicType,
        tags: [
          ...item.tags,
          ...sug.tags
            .filter((t) => !item.tags.some((x) => x.label.toLowerCase() === t.toLowerCase()))
            .map((label) => ({ label, dimension: 'assunto' as const })),
        ],
      },
      'Triagem assistida por IA'
    );
    setAiSuggestions((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    notify(`Classificado como ${RECORD_TYPE_LABELS[sug.recordType]} com ajuda da IA.`, 'ok');
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Entrada</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Caixa de captura única. Registre pensamentos, links, fontes, ideias e lembretes sem
            classificação obrigatória e faça a triagem quando tiver calma.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={pendingInboxCount === 0}
            onClick={() => setRapidTriageOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
            <span>Triagem rápida</span>
            <span className="font-mono-tabular tabular-nums">({pendingInboxCount})</span>
          </button>
          <div className="inline-flex rounded-lg bg-[var(--surface-subtle)] p-1">
            <button
              type="button"
              onClick={() => setFilterMode('pendentes')}
              className={`min-h-[38px] whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                filterMode === 'pendentes'
                  ? 'bg-[var(--surface)] text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              Pendentes
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('arquivadas')}
              className={`min-h-[38px] whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                filterMode === 'arquivadas'
                  ? 'bg-[var(--surface)] text-[var(--foreground)]'
                  : 'text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              Arquivadas
            </button>
          </div>
        </div>
      </header>

      {/* Capture Composer */}
      <form
        onSubmit={(e) => void handleCapture(e, false)}
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
      >
        <div className="space-y-3">
          {/* Mode Selector */}
          <div
            role="tablist"
            aria-label="Modo de captura na Entrada"
            className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'entrada'}
              onClick={() => {
                setMode('entrada');
                setErrors({});
              }}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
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
              onClick={() => {
                setMode('tarefa');
                setErrors({});
              }}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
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
                onClick={() => {
                  setMode('gasto');
                  setErrors({});
                }}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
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

          {mode === 'gasto' ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="inbox-gasto-amount" className="mb-1 block text-xs text-[var(--muted)]">
                    Valor (R$)
                  </label>
                  <input
                    id="inbox-gasto-amount"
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
                  <label htmlFor="inbox-gasto-date" className="mb-1 block text-xs text-[var(--muted)]">
                    Data
                  </label>
                  <input
                    id="inbox-gasto-date"
                    type="date"
                    value={gastoDate}
                    onChange={(e) => setGastoDate(e.target.value)}
                    className="font-mono-tabular min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="inbox-gasto-desc" className="mb-1 block text-xs text-[var(--muted)]">
                  Descrição
                </label>
                <input
                  id="inbox-gasto-desc"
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
              <TagInputWithSuggestions
                tags={tags}
                onChange={setTags}
                records={records}
                inputId="inbox-gasto-tags"
                compact
              />
              <div className="flex flex-col gap-3 border-t border-[var(--border)] pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[var(--muted)]">
                  Fica privado na sua Caixa de Entrada Financeira até você confirmar no Painel Financeiro.
                </p>
                <button
                  type="submit"
                  disabled={submittingGasto}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:text-sm"
                >
                  <Receipt className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                  <span>{submittingGasto ? 'Enviando...' : 'Registrar gasto'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {mode === 'tarefa' && (
                <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/55 p-3.5">
                  <div>
                    <label htmlFor="inbox-task-title" className="mb-1 block text-xs text-[var(--muted)]">
                      O que precisa ser feito
                    </label>
                    <input
                      id="inbox-task-title"
                      type="text"
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        if (errors.title) setErrors((p) => ({ ...p, title: undefined }));
                      }}
                      placeholder="Ex.: Enviar documentos, Revisar contrato, Ir ao cartório..."
                      className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
                    />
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
                        <label htmlFor="inbox-task-start" className="mb-1 block text-xs text-[var(--muted)]">
                          Início
                        </label>
                        <input
                          id="inbox-task-start"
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
                        <label htmlFor="inbox-task-end" className="mb-1 block text-xs text-[var(--muted)]">
                          Fim
                        </label>
                        <input
                          id="inbox-task-end"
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
                        <label htmlFor="inbox-task-date" className="mb-1 block text-xs text-[var(--muted)]">
                          Data
                        </label>
                        <input
                          id="inbox-task-date"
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
                        <label htmlFor="inbox-task-time" className="mb-1 flex items-center gap-1 text-xs text-[var(--muted)]">
                          <Clock className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                          Horário (opcional)
                        </label>
                        <input
                          id="inbox-task-time"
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

              {mode === 'entrada' && (
                <>
                  <label htmlFor="inbox-title" className="sr-only">
                    Título opcional
                  </label>
                  <input
                    id="inbox-title"
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (errors.title) setErrors((p) => ({ ...p, title: undefined }));
                    }}
                    placeholder="Título opcional"
                    className="w-full border-b border-[var(--border)] bg-transparent pb-2 font-display text-lg font-medium text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </>
              )}

              <label htmlFor="inbox-content" className="sr-only">
                Conteúdo da captura
              </label>
              <MentionAutocompleteField
                id="inbox-content"
                multiline
                rows={mode === 'tarefa' ? 2 : 3}
                value={content}
                onChangeValue={(nextVal) => {
                  setContent(nextVal);
                  if (errors.title) setErrors((p) => ({ ...p, title: undefined }));
                }}
                records={records}
                projects={projects}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleCapture(undefined, false);
                  }
                }}
                placeholder={
                  mode === 'tarefa'
                    ? 'Observações ou detalhes da tarefa (opcional — use @ ou [[ para vincular)...'
                    : 'Escreva livremente, use @ ou [[ para vincular ideias, ou cole um link...'
                }
                className="w-full resize-y bg-transparent text-base leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:outline-none sm:text-[15px]"
              />

              {detectedUrl && (
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="truncate">
                      Link detectado automaticamente:{' '}
                      <strong className="font-medium text-[var(--foreground)]">
                        {extractUrlHostname(detectedUrl)}
                      </strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDismissedAutoUrl(detectedUrl)}
                    aria-label="Ignorar link detectado"
                    className="shrink-0 text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {errors.title && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {errors.title}
                </p>
              )}

              <TagInputWithSuggestions
                tags={tags}
                onChange={setTags}
                records={records}
                inputId="inbox-tags"
                compact
              />

              {showLinkRow && (
                <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="inbox-url" className="mb-1 block text-xs text-[var(--muted)]">
                      Link / referência
                    </label>
                    <input
                      id="inbox-url"
                      type="url"
                      value={sourceUrl}
                      onChange={(e) => {
                        setSourceUrl(e.target.value);
                        if (errors.sourceUrl) setErrors((p) => ({ ...p, sourceUrl: undefined }));
                      }}
                      placeholder="https://..."
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                    />
                    {errors.sourceUrl && (
                      <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                        {errors.sourceUrl}
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="inbox-source" className="mb-1 block text-xs text-[var(--muted)]">
                      Descrição da fonte
                    </label>
                    <input
                      id="inbox-source"
                      type="text"
                      value={sourceLabel}
                      onChange={(e) => setSourceLabel(e.target.value)}
                      placeholder="Ex.: Artigo, vídeo, livro"
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                    />
                  </div>
                </div>
              )}

              {showClassifyRow && (
                <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="inbox-area" className="mb-1 block text-xs text-[var(--muted)]">
                      Área da vida
                    </label>
                    <select
                      id="inbox-area"
                      value={areaId}
                      onChange={(e) => setAreaId(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-xs"
                    >
                      <option value="">Sem área</option>
                      {activeAreas.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="inbox-project" className="mb-1 block text-xs text-[var(--muted)]">
                      Projeto
                    </label>
                    <select
                      id="inbox-project"
                      value={projectId}
                      onChange={(e) => setProjectId(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-xs"
                    >
                      <option value="">Nenhum</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {attachError && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {attachError}
                </p>
              )}

              {attachments.length > 0 && (
                <ul className="flex flex-wrap gap-2.5 border-t border-[var(--border)] pt-3">
                  {attachments.map((att) => {
                    const isImage =
                      att.mimeType.startsWith('image/') && att.dataUrl?.startsWith('data:image/');
                    const isAudio =
                      att.mimeType.startsWith('audio/') && att.dataUrl?.startsWith('data:audio/');
                    return (
                      <li
                        key={att.id}
                        className="group relative flex flex-col gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-xs"
                      >
                        <div className="flex items-center gap-2 pr-5">
                          {isImage ? (
                            <ImagePlus className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          ) : isAudio ? (
                            <FileAudio className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          ) : (
                            <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                          )}
                          <span className="max-w-[180px] truncate font-medium text-[var(--foreground)]">
                            {att.name}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                            {formatBytes(att.sizeBytes)}
                          </span>
                        </div>
                        {isImage && att.dataUrl && (
                          <img
                            src={att.dataUrl}
                            alt={att.name}
                            className="h-20 w-28 rounded object-cover"
                          />
                        )}
                        {isAudio && att.dataUrl && (
                          <audio controls preload="metadata" src={att.dataUrl} className="h-8 w-56" />
                        )}
                        <button
                          type="button"
                          onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                          aria-label={`Remover anexo "${att.name}"`}
                          className="absolute right-1.5 top-1.5 rounded p-0.5 text-[var(--muted-soft)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {privacyLevel === 'sensivel' && (
                <p className="text-[11px] leading-relaxed text-[var(--muted)]">
                  {vaultConfigured ? (
                    isVaultUnlocked
                      ? 'Cofre desbloqueado: este registro será criptografado em AES-256-GCM ao salvar.'
                      : (
                        <>
                          Cofre trancado: será criptografado ao destrancar.{' '}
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
                        Ativar cofre
                      </button>
                    </>
                  )}
                </p>
              )}

              {liveSuggestion && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs">
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Tag className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>
                      Regra local <strong>{liveSuggestion.ruleName}</strong> sugere classificar como{' '}
                      {liveSuggestion.recordType
                        ? RECORD_TYPE_LABELS[liveSuggestion.recordType]
                        : 'Nota'}
                      {liveSuggestion.frontName ? ` · ${liveSuggestion.frontName}` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => void handleCapture(e, true)}
                    className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
                  >
                    Confirmar e classificar agora
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                <input
                  ref={audioFileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleFile}
                  className="sr-only"
                  aria-label="Enviar arquivo de áudio na Entrada"
                />
                <input
                  ref={docFileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx"
                  onChange={handleFile}
                  className="sr-only"
                  aria-label="Anexar arquivo na Entrada"
                />

                {/* Media & details toolbar */}
                <div className="flex flex-wrap items-center gap-1 text-[var(--muted)]">
                  <label
                    title="Anexar imagem"
                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:h-9 sm:w-9"
                  >
                    <ImagePlus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleFile}
                      className="sr-only"
                      aria-label="Anexar imagem na Entrada"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => void handleToggleAudioRecording()}
                    aria-pressed={isRecordingAudio}
                    aria-label={isRecordingAudio ? 'Parar gravação de áudio' : 'Gravar áudio'}
                    title={isRecordingAudio ? 'Parar gravação' : 'Gravar áudio'}
                    className={`flex h-10 items-center justify-center rounded-lg transition-colors sm:h-9 ${
                      isRecordingAudio
                        ? 'gap-1.5 bg-[var(--status-alert-soft)] px-2.5 text-xs font-medium text-[var(--status-alert)]'
                        : 'w-10 hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:w-9'
                    }`}
                  >
                    {isRecordingAudio ? (
                      <>
                        <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span className="font-mono-tabular">
                          {formatRecordingClock(recordingSeconds)}
                        </span>
                      </>
                    ) : (
                      <Mic className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>

                  {/* Desktop inline buttons */}
                  <button
                    type="button"
                    onClick={() => audioFileInputRef.current?.click()}
                    aria-label="Enviar arquivo de áudio"
                    title="Enviar áudio"
                    className="hidden h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:inline-flex"
                  >
                    <FileAudio className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => docFileInputRef.current?.click()}
                    aria-label="Anexar arquivo"
                    title="Anexar arquivo"
                    className="hidden h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:inline-flex"
                  >
                    <Paperclip className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLinkRow((p) => !p)}
                    aria-pressed={showLinkRow}
                    aria-label={showLinkRow ? 'Ocultar link manual' : 'Link de fonte manual'}
                    title="Link de fonte manual"
                    className={`hidden h-9 w-9 items-center justify-center rounded-lg transition-colors sm:inline-flex ${
                      showLinkRow
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Link2 className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowClassifyRow((p) => !p)}
                    className="hidden min-h-[36px] items-center rounded-lg px-2.5 text-xs font-medium hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:inline-flex"
                  >
                    {showClassifyRow ? 'Ocultar vínculos' : 'Área / Projeto / Objetivo'}
                  </button>
                  <select
                    value={privacyLevel}
                    onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel)}
                    aria-label="Nível de privacidade"
                    className="hidden rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] sm:inline-block"
                  >
                    {(['pessoal', 'restrito', 'sensivel'] as PrivacyLevel[]).map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {PRIVACY_LABELS[lvl]}
                      </option>
                    ))}
                  </select>

                  {/* Mobile overflow menu */}
                  <div ref={mobileToolsRef} className="relative sm:hidden">
                    <button
                      type="button"
                      onClick={() => setMobileToolsOpen((v) => !v)}
                      aria-expanded={mobileToolsOpen}
                      aria-haspopup="menu"
                      aria-label="Mais opções da captura"
                      className={`flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                        mobileToolsOpen
                          ? 'bg-[var(--surface-subtle)] text-[var(--foreground)]'
                          : 'hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      <Plus className="h-[18px] w-[18px]" strokeWidth={1.9} />
                    </button>
                    {mobileToolsOpen && (
                      <div
                        role="menu"
                        aria-label="Opções extras de captura"
                        className="absolute left-0 top-full z-30 mt-1.5 w-60 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1.5 text-xs text-[var(--foreground)] shadow-sm"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileToolsOpen(false);
                            audioFileInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-subtle)]"
                        >
                          <FileAudio className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                          <span>Enviar áudio</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileToolsOpen(false);
                            docFileInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-subtle)]"
                        >
                          <Paperclip className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                          <span>Anexar arquivo</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowLinkRow((p) => !p);
                            setMobileToolsOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-subtle)]"
                        >
                          <Link2 className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                          <span>{showLinkRow ? 'Ocultar link manual' : 'Link / fonte manual'}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowClassifyRow((p) => !p);
                            setMobileToolsOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-subtle)]"
                        >
                          <Tag className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                          <span>{showClassifyRow ? 'Ocultar vínculos' : 'Área / Projeto / Objetivo'}</span>
                        </button>
                        <div className="mt-1 border-t border-[var(--border)] px-3 pt-2 pb-1">
                          <label className="mb-1 block text-[11px] text-[var(--muted)]">
                            Privacidade
                          </label>
                          <select
                            value={privacyLevel}
                            onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel)}
                            aria-label="Nível de privacidade (mobile)"
                            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-base text-[var(--foreground)]"
                          >
                            {(['pessoal', 'restrito', 'sensivel'] as PrivacyLevel[]).map((lvl) => (
                              <option key={lvl} value={lvl}>
                                {PRIVACY_LABELS[lvl]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] sm:text-sm"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  <span>
                    {mode === 'tarefa' ? 'Salvar tarefa' : 'Capturar'}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </form>

      {/* Queue List */}
      <section>
        <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
          <h2 className="text-sm font-semibold text-[var(--foreground)]">
            {filterMode === 'pendentes' ? 'Itens para organizar' : 'Capturas arquivadas'}
          </h2>
          <span className="font-mono-tabular text-xs text-[var(--muted)]">
            {inboxItems.length} {inboxItems.length === 1 ? 'item' : 'itens'}
          </span>
        </div>

        {inboxItems.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-[var(--foreground)]">
              {filterMode === 'pendentes'
                ? 'Nenhum item pendente na Entrada'
                : 'Nenhuma captura arquivada'}
            </p>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {filterMode === 'pendentes'
                ? 'Tudo foi triado ou arquivado. Novas anotações aparecerão aqui.'
                : 'Itens arquivados diretamente da Entrada ficam preservados aqui.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {inboxItems.map((item) => {
              const suggestion = matchAutoRules(`${item.title} ${item.content}`, rules)[0] ?? null;
              const areaNames = item.areaIds
                .map((id) => areaById.get(id))
                .filter(Boolean)
                .join(', ');

              return (
                <li key={item.id} className="py-5">
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setOpenRecordId(item.id)}
                        className="group min-w-0 flex-1 text-left"
                      >
                        <h3 className="font-display text-lg font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                          {item.title}
                        </h3>
                        <p className="mt-1 text-xs text-[var(--muted)]">
                          <span className="font-mono-tabular">
                            {formatDateTime(item.createdAt)}
                          </span>
                          {' · '}
                          {PRIVACY_LABELS[item.privacyLevel]}
                          {areaNames ? ` · ${areaNames}` : ''}
                          {item.attachments.length > 0
                            ? ` · ${item.attachments.length} anexo(s)`
                            : ''}
                        </p>
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(item.id)}
                          className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          Triar completo
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void archiveRecord(item.id, filterMode === 'pendentes')
                          }
                          aria-label={
                            filterMode === 'pendentes'
                              ? `Arquivar "${item.title}"`
                              : `Reativar "${item.title}"`
                          }
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmItem(item)}
                          aria-label={`Excluir "${item.title}"`}
                          title="Excluir definitivamente"
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:border-[var(--status-alert)]/40 hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    {item.content && item.content !== item.title && (
                      <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-[var(--muted)]">
                        {item.content}
                      </p>
                    )}

                    {filterMode === 'pendentes' && (
                      <div className="space-y-3 pt-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                          {isAiBlockedRecord(item) ? (
                            <span className="inline-flex items-center gap-1 text-[var(--muted-soft)]">
                              <Lock className="h-3 w-3" strokeWidth={1.75} />
                              IA bloqueada (Sensível)
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={aiLoadingId === item.id || !isOnline}
                              onClick={() => handleRequestAiTriage(item)}
                              className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] underline-offset-4 transition-colors hover:text-[var(--accent)] hover:underline disabled:opacity-45"
                            >
                              {aiLoadingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                              ) : (
                                <Compass
                                  className="h-3.5 w-3.5 text-[var(--accent)]"
                                  strokeWidth={1.75}
                                />
                              )}
                              <span>
                                {aiLoadingId === item.id ? 'Analisando...' : 'Sugerir com IA'}
                              </span>
                            </button>
                          )}
                          {suggestion && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleApplyRuleToExisting(
                                  item.id,
                                  `${item.title} ${item.content}`
                                )
                              }
                              className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)] underline-offset-4 hover:underline"
                            >
                              <Tag className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Aplicar regra: {suggestion.ruleName}
                            </button>
                          )}
                          <span className="text-[var(--muted-soft)]">Mover como:</span>
                          {PROMOTE_TARGETS.map((target) => (
                            <button
                              key={target.type}
                              type="button"
                              onClick={() => void handleQuickPromote(item.id, target.type)}
                              className="text-[var(--muted)] underline-offset-4 transition-colors hover:text-[var(--foreground)] hover:underline"
                            >
                              {target.label}
                            </button>
                          ))}
                          <span className="text-[var(--muted-soft)]" aria-hidden="true">
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleShoppingPicker(item)}
                            disabled={busyShoppingId === item.id || busyRecipeId === item.id}
                            className={`inline-flex items-center gap-1 font-medium underline-offset-4 transition-colors hover:underline disabled:opacity-50 ${
                              shoppingPickerItemId === item.id
                                ? 'text-[var(--accent)] font-semibold'
                                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                            }`}
                            title="Adicionar à Lista de Compras"
                          >
                            <ShoppingCart className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Lista de Compras</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSendItemToRecipe(item)}
                            disabled={busyShoppingId === item.id || busyRecipeId === item.id}
                            className="inline-flex items-center gap-1 font-medium text-[var(--muted)] underline-offset-4 transition-colors hover:text-[var(--foreground)] hover:underline disabled:opacity-50"
                            title="Salvar como Receita no módulo de Alimentação"
                          >
                            {busyRecipeId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <ChefHat className="h-3.5 w-3.5" strokeWidth={1.75} />
                            )}
                            <span>Receita</span>
                          </button>
                        </div>

                        {shoppingPickerItemId === item.id && (
                          <div
                            role="region"
                            aria-label="Adicionar à Lista de Compras"
                            className="space-y-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--surface-subtle)] p-3.5 text-xs shadow-sm transition-all"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 font-medium text-[var(--foreground)]">
                                <ShoppingCart
                                  className="h-4 w-4 text-[var(--accent)]"
                                  strokeWidth={1.75}
                                />
                                <span>Adicionar à Lista de Compras</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setShoppingPickerItemId(null);
                                  setShoppingItemName('');
                                }}
                                aria-label="Fechar seletor"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={2} />
                              </button>
                            </div>

                            <div>
                              <label
                                htmlFor={`shopping-input-${item.id}`}
                                className="mb-1 block text-[11px] font-medium text-[var(--muted)]"
                              >
                                Nome do item na lista:
                              </label>
                              <input
                                id={`shopping-input-${item.id}`}
                                type="text"
                                value={shoppingItemName}
                                onChange={(e) => setShoppingItemName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setShoppingPickerItemId(null);
                                    setShoppingItemName('');
                                  }
                                }}
                                placeholder="Ex.: Leite desnatado 1L"
                                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] sm:text-xs"
                              />
                            </div>

                            <div>
                              <p className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">
                                Toque na lista / categoria de destino:
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {shoppingCategories.map((cat) => {
                                  const isBusy = busyShoppingId === item.id;
                                  return (
                                    <button
                                      key={cat.id}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleConfirmSendToShopping(item, cat)}
                                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-all hover:border-[var(--accent)] hover:bg-[var(--surface-subtle)] active:scale-[0.98] disabled:opacity-50 sm:min-h-[36px]"
                                    >
                                      {coupleModeEnabled && (cat.isShared ? (
                                        <Users
                                          className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                                          strokeWidth={1.75}
                                        />
                                      ) : (
                                        <Lock
                                          className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                                          strokeWidth={1.75}
                                        />
                                      ))}
                                      <span>{cat.name}</span>
                                      {coupleModeEnabled && (
                                        <span className="font-normal text-[10px] text-[var(--muted-soft)]">
                                          ({cat.isShared ? 'Casal' : 'Pessoal'})
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}

                        {aiErrors[item.id] &&
                          (aiMissingKeyIds[item.id] ? (
                            <MissingGeminiKeyNotice
                              message={aiErrors[item.id]}
                              onConfigure={openAiSettings}
                              compact
                            />
                          ) : (
                            <div
                              role="alert"
                              className="flex items-start gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--foreground)]"
                            >
                              <AlertCircle
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-alert)]"
                                strokeWidth={1.75}
                              />
                              <span>{aiErrors[item.id]}</span>
                            </div>
                          ))}

                        {aiSuggestions[item.id] && (() => {
                          const sug = aiSuggestions[item.id];
                          const sugArea = sug.areaId ? areaById.get(sug.areaId) : null;
                          const sugProj = sug.projectId ? projectById.get(sug.projectId) : null;
                          return (
                            <div className="space-y-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] p-3.5 text-xs">
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <p className="font-medium text-[var(--foreground)]">
                                  Sugestão da IA:{' '}
                                  <span className="text-[var(--accent)]">
                                    {RECORD_TYPE_LABELS[sug.recordType]}
                                  </span>
                                  {sugArea ? ` · ${sugArea}` : ''}
                                  {sugProj ? ` · ${sugProj}` : ''}
                                  {sug.frontName ? ` (${sug.frontName})` : ''}
                                  {sug.epistemicType !== 'nao_definido'
                                    ? ` · ${EPISTEMIC_LABELS[sug.epistemicType]}`
                                    : ''}
                                </p>
                              </div>
                              {sug.summary && (
                                <p className="leading-relaxed text-[var(--foreground)]">
                                  {sug.summary}
                                </p>
                              )}
                              {sug.justification && (
                                <p className="leading-relaxed text-[var(--muted)]">
                                  Justificativa: {sug.justification}
                                </p>
                              )}
                              {sug.tags.length > 0 && (
                                <p className="text-[var(--muted)]">
                                  Etiquetas: {sug.tags.join(' · ')}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => void handleApplyAiSuggestion(item, sug)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                                >
                                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                                  <span>Aplicar sugestão</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAiSuggestions((prev) => {
                                      const next = { ...prev };
                                      delete next[item.id];
                                      return next;
                                    })
                                  }
                                  className="rounded-lg px-2.5 py-1.5 text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                                >
                                  Descartar
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(restrictedConfirmItem)}
        title="Enviar item Restrito para sugestão de triagem?"
        description={
          restrictedConfirmItem
            ? `"${restrictedConfirmItem.title}" está marcado como Restrito. Confirma enviar o título e texto deste registro à API do Gemini apenas para gerar uma sugestão de classificação?`
            : ''
        }
        confirmLabel="Confirmar e sugerir"
        onCancel={() => setRestrictedConfirmItem(null)}
        onConfirm={() => {
          const target = restrictedConfirmItem;
          setRestrictedConfirmItem(null);
          if (target) void executeAiTriage(target);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteConfirmItem)}
        title="Excluir registro definitivamente?"
        description={
          deleteConfirmItem
            ? `Tem certeza que deseja excluir "${deleteConfirmItem.title}" da Entrada? Esta ação removerá o item deste aparelho e da nuvem.`
            : ''
        }
        confirmLabel="Excluir definitivamente"
        destructive
        onCancel={() => setDeleteConfirmItem(null)}
        onConfirm={() => {
          const target = deleteConfirmItem;
          setDeleteConfirmItem(null);
          if (target) void deleteRecord(target.id);
        }}
      />

      <RapidTriageModal
        open={rapidTriageOpen}
        onClose={() => setRapidTriageOpen(false)}
      />
    </div>
  );
}
