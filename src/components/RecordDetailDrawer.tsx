import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  CheckSquare,
  Compass,
  ExternalLink,
  GitCompareArrows,
  History,
  Link2,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { useGeminiKeyStatus } from '../hooks/useGeminiKeyStatus';
import {
  isGeminiKeyConfigError,
  requestAiDistillNote,
  requestAiTriage,
  type AiDistillationResult,
} from '../services/aiClient';
import type {
  AiTriageSuggestion,
  EpistemicType,
  ExternalRef,
  PrivacyLevel,
  RecordType,
  TagItem,
} from '../types/anotai';
import {
  EPISTEMIC_LABELS,
  EXTERNAL_PROVIDER_LABELS,
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
  SELECTABLE_RECORD_TYPES,
} from '../types/anotai';
import { sanitizeRecordForAiPayload } from '../utils/aiPrivacy';
import {
  isSafeUrl,
  isTaskRecordType,
  matchAutoRules,
  normalizeRecordType,
  normalizeText,
} from '../utils/domain';
import { sanitizeExternalUrl } from '../utils/googleWorkspace';
import { formatBytes, formatDateTime, formatShortDate } from '../utils/format';
import {
  computeBacklinksForRecord,
  extractMentionedRecordIds,
} from '../utils/mentions';
import { CitedInSection } from './CitedInSection';
import { ConfirmDialog } from './ConfirmDialog';
import { MentionAutocompleteField } from './MentionAutocompleteField';
import { MissingGeminiKeyNotice } from './MissingGeminiKeyNotice';
import { TagInputWithSuggestions } from './TagInputWithSuggestions';

type DrawerTab = 'detalhes' | 'vinculos' | 'historico';

export function RecordDetailDrawer() {
  const {
    openRecordId,
    setOpenRecordId,
    records,
    areas,
    projects,
    versions,
    rules,
    isOnline,
    externalRefs,
    deleteExternalRef,
    openIntegrations,
    conflicts,
    setActiveConflictId,
    vaultConfigured,
    isVaultUnlocked,
    openVaultModal,
    openProjectWorkspace,
    createRecord,
    updateRecord,
    restoreRecordVersion,
    archiveRecord,
    deleteRecord,
    toggleRecordLink,
    openAiSettings,
    notify,
  } = useAnotai();
  const { user } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);

  const record = useMemo(
    () => records.find((r) => r.id === openRecordId) ?? null,
    [records, openRecordId]
  );

  const [tab, setTab] = useState<DrawerTab>('detalhes');
  const [unlinkRefTarget, setUnlinkRefTarget] = useState<ExternalRef | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [recordType, setRecordType] = useState<RecordType>('nota');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [projectId, setProjectId] = useState<string>('');
  const [frontName, setFrontName] = useState<string>('');
  const [epistemicType, setEpistemicType] = useState<EpistemicType>('nao_definido');
  const [privacyLevel, setPrivacyLevel] = useState<PrivacyLevel>('pessoal');
  const [status, setStatus] = useState<'ativo' | 'concluido' | 'aguardando' | 'arquivado'>('ativo');
  const [tags, setTags] = useState<TagItem[]>([]);
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [isFlexible, setIsFlexible] = useState(true);
  const [scheduledDate, setScheduledDate] = useState('');
  const [scheduledTime, setScheduledTime] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [saveError, setSaveError] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<AiTriageSuggestion | null>(null);
  const [aiError, setAiError] = useState('');
  const [aiMissingKey, setAiMissingKey] = useState(false);
  const [distillLoading, setDistillLoading] = useState(false);
  const [distillResult, setDistillResult] = useState<AiDistillationResult | null>(null);
  const [distillError, setDistillError] = useState('');
  const [distillMissingKey, setDistillMissingKey] = useState(false);
  const [createdTaskByIdx, setCreatedTaskByIdx] = useState<Record<number, string>>({});
  const [confirmRestrictedAi, setConfirmRestrictedAi] = useState<'classify' | 'distill' | null>(null);

  useEffect(() => {
    if (geminiKey.configured) {
      setAiMissingKey(false);
      setAiError('');
      setDistillMissingKey(false);
      setDistillError('');
    }
  }, [geminiKey.configured]);

  useEffect(() => {
    if (!record?.id) return;
    setTab('detalhes');
    setLinkQuery('');
    setAiSuggestion(null);
    setAiError('');
    setAiMissingKey(false);
    setDistillResult(null);
    setDistillError('');
    setDistillMissingKey(false);
    setCreatedTaskByIdx({});
    setConfirmRestrictedAi(null);
  }, [record?.id]);

  useEffect(() => {
    if (!record) return;
    setTitle(record.title);
    setContent(record.content);
    setRecordType(normalizeRecordType(record.recordType));
    setAreaIds(record.areaIds);
    setProjectId(record.projectId ?? '');
    setFrontName(record.frontName ?? '');
    setEpistemicType(record.epistemicType);
    setPrivacyLevel(record.privacyLevel);
    setStatus(record.status);
    setTags(record.tags);
    setSourceUrl(record.sourceUrl);
    setSourceLabel(record.sourceLabel);
    setIsFlexible(record.isFlexible);
    setScheduledDate(record.scheduledDate ?? '');
    setScheduledTime(record.scheduledTime ?? '');
    setStartDate(record.startDate ?? '');
    setEndDate(record.endDate ?? '');
    setSaveError('');
  }, [record?.id, record?.version, record?.isLocked]);

  useEffect(() => {
    if (!openRecordId) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !confirmDeleteOpen &&
        !unlinkRefTarget &&
        confirmRestrictedAi === null
      ) {
        setOpenRecordId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openRecordId, confirmDeleteOpen, unlinkRefTarget, confirmRestrictedAi, setOpenRecordId]);

  const recordVersions = useMemo(
    () =>
      record
        ? versions
            .filter((v) => v.recordId === record.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.version - a.version)
        : [],
    [versions, record]
  );

  const pendingConflict = useMemo(
    () =>
      record
        ? conflicts.find((c) => c.recordId === record.id && c.status === 'pendente') ?? null
        : null,
    [conflicts, record]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId]
  );

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);

  const ruleSuggestion = useMemo(() => {
    if (!record || record.recordType !== 'entrada') return null;
    return matchAutoRules(`${title} ${content}`, rules)[0] ?? null;
  }, [record, title, content, rules]);

  const linkedRecords = useMemo(() => {
    if (!record) return [];
    return record.linkedRecordIds
      .map((id) => records.find((r) => r.id === id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
  }, [record, records]);

  const recordExternalRefs = useMemo(() => {
    if (!record) return [];
    return externalRefs.filter((ref) => ref.recordId === record.id);
  }, [record, externalRefs]);

  const linkCandidates = useMemo(() => {
    if (!record) return [];
    const q = normalizeText(linkQuery);
    return records
      .filter(
        (r) =>
          r.id !== record.id &&
          !record.linkedRecordIds.includes(r.id) &&
          r.status !== 'arquivado' &&
          (!q || normalizeText(`${r.title} ${r.content}`).includes(q))
      )
      .slice(0, 6);
  }, [record, records, linkQuery]);

  const backlinks = useMemo(() => {
    if (!record) return [];
    return computeBacklinksForRecord(
      { id: record.id, title: title.trim() || record.title },
      records,
      projects
    );
  }, [record, title, records, projects]);

  if (!record) return null;

  const isArchived = record.status === 'arquivado' || record.archivedAt !== null;
  const isInbox = record.recordType === 'entrada';

  const handleToggleArea = (id: string) => {
    setAreaIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const isAiBlockedDraft =
    privacyLevel === 'sensivel' || record.privacyLevel === 'sensivel' || Boolean(record.isLocked);
  const isAiRestrictedDraft =
    !isAiBlockedDraft && (privacyLevel === 'restrito' || record.privacyLevel === 'restrito');

  const executeAiSuggest = async () => {
    if (isAiBlockedDraft) return;
    setAiError('');
    setAiMissingKey(false);
    if (!geminiKey.configured) {
      setAiMissingKey(true);
      setAiError(
        'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para sugerir classificação.'
      );
      return;
    }
    if (!isOnline) {
      setAiError('Sem conexão. As regras locais e a classificação manual continuam disponíveis.');
      return;
    }
    setAiLoading(true);
    try {
      const draftRecord = {
        ...record,
        title,
        content,
        recordType,
        areaIds,
        projectId: projectId || null,
        frontName: frontName || null,
        epistemicType,
        privacyLevel,
        tags,
        sourceUrl,
        sourceLabel,
      };
      const suggestion = await requestAiTriage({
        record: sanitizeRecordForAiPayload(draftRecord, 1000),
        areas: activeAreas.map((a) => ({ id: a.id, name: a.name, description: a.description })),
        projects: projects
          .filter((p) => p.status !== 'arquivado')
          .map((p) => ({
            id: p.id,
            name: p.name,
            fronts: p.fronts,
            requiresEpistemicTag: p.requiresEpistemicTag,
          })),
      });
      setAiSuggestion(suggestion);
    } catch (err) {
      setAiMissingKey(isGeminiKeyConfigError(err));
      setAiError(
        err instanceof Error ? err.message : 'Não foi possível obter sugestão da IA agora.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const executeAiDistill = async () => {
    if (isAiBlockedDraft) return;
    setDistillError('');
    setDistillMissingKey(false);
    if (!geminiKey.configured) {
      setDistillMissingKey(true);
      setDistillError(
        'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações -> Inteligência Artificial para destilar notas.'
      );
      return;
    }
    if (!isOnline) {
      setDistillError('Sem conexão. A edição e leitura da nota continuam disponíveis offline.');
      return;
    }
    setDistillLoading(true);
    try {
      const draftRecord = {
        ...record,
        title,
        content,
        recordType,
        areaIds,
        projectId: projectId || null,
        frontName: frontName || null,
        epistemicType,
        privacyLevel,
        tags,
        sourceUrl,
        sourceLabel,
      };
      const result = await requestAiDistillNote({
        record: sanitizeRecordForAiPayload(draftRecord, 4000),
        projectName: selectedProject?.name ?? null,
      });
      setDistillResult(result);
      setCreatedTaskByIdx({});
    } catch (err) {
      setDistillMissingKey(isGeminiKeyConfigError(err));
      setDistillError(
        err instanceof Error ? err.message : 'Não foi possível destilar esta nota agora.'
      );
    } finally {
      setDistillLoading(false);
    }
  };

  const handleCreateDistilledTask = async (idx: number, taskTitle: string, reason: string) => {
    if (createdTaskByIdx[idx]) return;
    const sourceTitle = title.trim() || record.title;
    const created = await createRecord({
      recordType: 'tarefa',
      title: taskTitle,
      content: reason
        ? `Originada de [[${sourceTitle}]]: ${reason}`
        : `Originada de [[${sourceTitle}]].`,
      areaIds,
      projectId: projectId || null,
      frontName: frontName || null,
      linkedRecordIds: [record.id],
      isFlexible: true,
    });
    setCreatedTaskByIdx((prev) => ({ ...prev, [idx]: created.id }));
    notify(`Tarefa "${created.title}" criada.`, 'ok');
  };

  const handleCreateAllDistilledTasks = async () => {
    if (!distillResult) return;
    const pending = distillResult.suggestedTasks
      .map((t, idx) => ({ t, idx }))
      .filter(({ idx }) => !createdTaskByIdx[idx]);
    for (const { t, idx } of pending) {
      await handleCreateDistilledTask(idx, t.title, t.reason);
    }
  };

  const handleAppendDistillationSummary = () => {
    if (!distillResult || distillResult.keyPoints.length === 0) return;
    const bullets = distillResult.keyPoints.map((pt) => `- ${pt}`).join('\n');
    const block = `Resumo (tópicos-chave):\n${bullets}`;
    setContent((prev) => (prev.trim() ? `${prev.trim()}\n\n${block}` : block));
    notify('Resumo adicionado ao conteúdo. Clique em Salvar para registrar.', 'ok');
  };

  const applyAiDraftToFields = (sug: AiTriageSuggestion) => {
    setRecordType(normalizeRecordType(sug.recordType));
    if (sug.areaId && areas.some((a) => a.id === sug.areaId) && !areaIds.includes(sug.areaId)) {
      setAreaIds((prev) => [...prev, sug.areaId!]);
    }
    if (sug.projectId) {
      const proj = projects.find((p) => p.id === sug.projectId);
      if (proj) {
        setProjectId(proj.id);
        if (sug.frontName && proj.fronts.includes(sug.frontName)) {
          setFrontName(sug.frontName);
        }
      }
    }
    if (sug.epistemicType && sug.epistemicType !== 'nao_definido') {
      setEpistemicType(sug.epistemicType);
    }
    if (sug.tags.length > 0) {
      setTags((prev) => {
        const next = [...prev];
        for (const label of sug.tags) {
          if (!next.some((x) => normalizeText(x.label) === normalizeText(label))) {
            next.push({ label, dimension: 'assunto' });
          }
        }
        return next;
      });
    }
    setAiSuggestion(null);
    notify('Campos preenchidos com a sugestão. Clique em Salvar para confirmar.', 'ok');
  };

  const handleSave = async (overrideType?: RecordType, reasonLabel?: string) => {
    if (!title.trim()) {
      setSaveError('O título não pode ficar vazio.');
      return;
    }
    if (sourceUrl.trim() && !isSafeUrl(sourceUrl)) {
      setSaveError('Link de fonte inválido. Use http:// ou https://.');
      return;
    }
    const finalType = normalizeRecordType(overrideType ?? recordType);
    const isTask = isTaskRecordType(finalType);
    if (isTask && startDate && endDate && startDate > endDate) {
      setSaveError('A data inicial não pode ser posterior à data final.');
      return;
    }
    setSaveError('');
    const reason =
      reasonLabel ??
      (record.recordType === 'entrada' && finalType !== 'entrada'
        ? `Triagem: promovido para ${RECORD_TYPE_LABELS[finalType]}`
        : 'Edição do registro');

    const mentionedIds = extractMentionedRecordIds(`${title}\n${content}`, records, record.id);
    const mergedLinkedRecordIds = Array.from(
      new Set([...record.linkedRecordIds, ...mentionedIds])
    );

    await updateRecord(
      record.id,
      {
        title,
        content,
        recordType: finalType,
        areaIds,
        projectId: projectId || null,
        frontName: frontName || null,
        epistemicType,
        privacyLevel,
        status,
        tags,
        sourceUrl,
        sourceLabel,
        linkedRecordIds: mergedLinkedRecordIds,
        isFlexible: isTask ? isFlexible : true,
        scheduledDate: scheduledDate || null,
        scheduledTime: isTask && scheduledTime ? scheduledTime : null,
        startDate: isTask && startDate ? startDate : null,
        endDate: isTask && endDate ? endDate : null,
        dueDate: record.dueDate ?? null,
      },
      reason
    );
    notify(
      record.recordType === 'entrada' && finalType !== 'entrada'
        ? `Movido para a Biblioteca como ${RECORD_TYPE_LABELS[finalType]}.`
        : 'Alterações salvas e versão registrada.',
      'ok'
    );
    if (overrideType && overrideType !== 'entrada') {
      setRecordType(normalizeRecordType(overrideType));
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex justify-end bg-black/45 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-record-heading"
        onClick={() => setOpenRecordId(null)}
      >
        <aside
          className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--border)] bg-[var(--surface)] pb-safe text-[var(--foreground)]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
            <div className="min-w-0">
              <p className="truncate text-xs text-[var(--muted)]">
                {RECORD_TYPE_LABELS[record.recordType]} ·{' '}
                <span className="font-mono-tabular">v{record.version}</span> · Atualizado em{' '}
                <span className="font-mono-tabular">{formatDateTime(record.updatedAt)}</span>
              </p>
              <h2
                id="drawer-record-heading"
                className="mt-0.5 truncate font-display text-base font-semibold"
              >
                {isInbox ? 'Triagem da Entrada' : 'Detalhes do registro'}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void archiveRecord(record.id, !isArchived)}
                aria-label={isArchived ? 'Restaurar do arquivo' : 'Arquivar registro'}
                title={isArchived ? 'Restaurar do arquivo' : 'Arquivar registro'}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                {isArchived ? (
                  <ArchiveRestore className="h-4 w-4" strokeWidth={1.75} />
                ) : (
                  <Archive className="h-4 w-4" strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                aria-label={`Excluir "${record.title}"`}
                title="Excluir definitivamente"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setOpenRecordId(null)}
                aria-label="Fechar painel do registro"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Segmented tabs */}
          <div className="border-b border-[var(--border)] px-5 py-2.5">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1" role="tablist">
              {(
                [
                  { id: 'detalhes', label: 'Conteúdo e classificação' },
                  {
                    id: 'vinculos',
                    label: `Vínculos (${linkedRecords.length + recordExternalRefs.length})`,
                  },
                  { id: 'historico', label: `Histórico (${recordVersions.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === t.id
                      ? 'bg-[var(--surface)] text-[var(--foreground)]'
                      : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto px-5 py-5">
            {pendingConflict && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--status-warn-soft)] px-4 py-3 text-xs">
                <span className="flex items-center gap-2 text-[var(--foreground)]">
                  <GitCompareArrows
                    className="h-3.5 w-3.5 shrink-0 text-[var(--status-warn)]"
                    strokeWidth={1.75}
                  />
                  Há um conflito pendente vindo de <strong>{pendingConflict.sourceLabel}</strong>.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveConflictId(pendingConflict.id)}
                  className="font-medium text-[var(--accent)] hover:underline"
                >
                  Comparar conflito
                </button>
              </div>
            )}

            {tab === 'detalhes' && record.isLocked && (
              <div className="space-y-5 py-6">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-6 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)]">
                    <Lock className="h-5 w-5" strokeWidth={1.75} />
                  </div>
                  <h3 className="mt-3 font-display text-lg font-semibold text-[var(--foreground)]">
                    Este registro está criptografado com AES-256-GCM
                  </h3>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--muted)]">
                    O título, o texto, os anexos e as fontes deste item sensível permanecem
                    protegidos enquanto o cofre estiver trancado. Desbloqueie com sua senha-mestra
                    para visualizar ou editar.
                  </p>
                  <button
                    type="button"
                    onClick={() => openVaultModal('unlock')}
                    className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                  >
                    <Unlock className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Desbloquear cofre
                  </button>
                </div>

                <dl className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-[var(--muted-soft)]">Tipo</dt>
                    <dd className="mt-0.5 text-[var(--foreground)]">
                      {RECORD_TYPE_LABELS[record.recordType]}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted-soft)]">Privacidade</dt>
                    <dd className="mt-0.5 text-[var(--foreground)]">
                      {PRIVACY_LABELS[record.privacyLevel]}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted-soft)]">Áreas</dt>
                    <dd className="mt-0.5 text-[var(--foreground)]">
                      {record.areaIds.length > 0
                        ? record.areaIds
                            .map((id) => areas.find((a) => a.id === id)?.name)
                            .filter(Boolean)
                            .join(', ')
                        : 'Nenhuma'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted-soft)]">Etiquetas</dt>
                    <dd className="mt-0.5 text-[var(--foreground)]">
                      {record.tags.length > 0
                        ? record.tags.map((t) => t.label).join(' · ')
                        : 'Nenhuma'}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {tab === 'detalhes' && !record.isLocked && (
              <div className="space-y-5">
                {ruleSuggestion && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-xs">
                    <span>
                      Sugestão por regra local (<strong>{ruleSuggestion.ruleName}</strong>):{' '}
                      {ruleSuggestion.recordType
                        ? RECORD_TYPE_LABELS[ruleSuggestion.recordType]
                        : 'manter tipo'}
                      {ruleSuggestion.frontName ? ` · ${ruleSuggestion.frontName}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (ruleSuggestion.areaId && !areaIds.includes(ruleSuggestion.areaId)) {
                          setAreaIds((p) => [...p, ruleSuggestion.areaId!]);
                        }
                        if (ruleSuggestion.projectId) setProjectId(ruleSuggestion.projectId);
                        if (ruleSuggestion.frontName) setFrontName(ruleSuggestion.frontName);
                        if (ruleSuggestion.recordType) {
                          setRecordType(normalizeRecordType(ruleSuggestion.recordType));
                        }
                        if (ruleSuggestion.epistemicType) {
                          setEpistemicType(ruleSuggestion.epistemicType);
                        }
                        if (ruleSuggestion.tags.length > 0) {
                          setTags((prev) => {
                            const next = [...prev];
                            for (const label of ruleSuggestion.tags) {
                              if (!next.some((x) => normalizeText(x.label) === normalizeText(label))) {
                                next.push({ label, dimension: 'assunto' });
                              }
                            }
                            return next;
                          });
                        }
                      }}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Preencher campos
                    </button>
                  </div>
                )}

                {/* AI classification & distillation triggers */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {isAiBlockedDraft ? (
                      <span className="inline-flex items-center gap-1.5 text-[var(--muted)]">
                        <Lock className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                        <span>
                          Ações de IA bloqueadas: registros marcados como Sensível nunca são
                          enviados à IA.
                        </span>
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={aiLoading || distillLoading || !isOnline}
                          onClick={() => {
                            if (isAiRestrictedDraft) {
                              setConfirmRestrictedAi('classify');
                            } else {
                              void executeAiSuggest();
                            }
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-45"
                        >
                          {aiLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                          ) : (
                            <Compass
                              className="h-3.5 w-3.5 text-[var(--accent)]"
                              strokeWidth={1.75}
                            />
                          )}
                          <span>
                            {aiLoading
                              ? 'Consultando IA...'
                              : 'Sugerir classificação com IA'}
                          </span>
                        </button>

                        {!isTaskRecordType(recordType) && (
                          <button
                            type="button"
                            disabled={distillLoading || aiLoading || !isOnline}
                            onClick={() => {
                              if (isAiRestrictedDraft) {
                                setConfirmRestrictedAi('distill');
                              } else {
                                void executeAiDistill();
                              }
                            }}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-45"
                          >
                            {distillLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                            ) : (
                              <Sparkles
                                className="h-3.5 w-3.5 text-[var(--accent)]"
                                strokeWidth={1.75}
                              />
                            )}
                            <span>
                              {distillLoading ? 'Destilando...' : 'Destilar com IA'}
                            </span>
                          </button>
                        )}
                      </>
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
                        className="flex items-start gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--status-alert-soft)] px-3.5 py-2.5 text-xs text-[var(--foreground)]"
                      >
                        <AlertCircle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-alert)]"
                          strokeWidth={1.75}
                        />
                        <span>{aiError}</span>
                      </div>
                    ))}

                  {distillError &&
                    (distillMissingKey ? (
                      <MissingGeminiKeyNotice
                        message={distillError}
                        onConfigure={openAiSettings}
                        compact
                      />
                    ) : (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--status-alert-soft)] px-3.5 py-2.5 text-xs text-[var(--foreground)]"
                      >
                        <AlertCircle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-alert)]"
                          strokeWidth={1.75}
                        />
                        <span>{distillError}</span>
                      </div>
                    ))}

                  {distillResult && (
                    <div className="space-y-3 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-4 py-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)]">
                          <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                          <span>Destilação da nota</span>
                        </span>
                        <div className="flex items-center gap-3">
                          {distillResult.keyPoints.length > 0 && (
                            <button
                              type="button"
                              onClick={handleAppendDistillationSummary}
                              className="font-medium text-[var(--accent)] hover:underline"
                            >
                              Inserir resumo na nota
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDistillResult(null)}
                            className="text-[var(--muted)] hover:text-[var(--foreground)]"
                          >
                            Fechar
                          </button>
                        </div>
                      </div>

                      {distillResult.keyPoints.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="font-medium text-[var(--muted)]">Tópicos-chave</p>
                          <ul className="space-y-1.5 pl-4 text-[var(--foreground)] list-disc">
                            {distillResult.keyPoints.map((pt, idx) => (
                              <li key={idx} className="leading-relaxed">
                                {pt}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {distillResult.suggestedTasks.length > 0 && (
                        <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-medium text-[var(--muted)]">
                              Tarefas sugeridas ({distillResult.suggestedTasks.length})
                            </p>
                            {distillResult.suggestedTasks.filter((_, i) => !createdTaskByIdx[i]).length >= 2 && (
                              <button
                                type="button"
                                onClick={() => void handleCreateAllDistilledTasks()}
                                className="font-medium text-[var(--accent)] hover:underline"
                              >
                                Criar todas
                              </button>
                            )}
                          </div>
                          <ul className="divide-y divide-[var(--border)]">
                            {distillResult.suggestedTasks.map((task, idx) => {
                              const createdId = createdTaskByIdx[idx];
                              return (
                                <li
                                  key={idx}
                                  className="flex flex-col justify-between gap-2 py-2 sm:flex-row sm:items-center"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="font-medium text-[var(--foreground)]">
                                      {task.title}
                                    </p>
                                    {task.reason && (
                                      <p className="mt-0.5 text-[var(--muted)]">{task.reason}</p>
                                    )}
                                  </div>
                                  <div className="shrink-0">
                                    {createdId ? (
                                      <button
                                        type="button"
                                        onClick={() => setOpenRecordId(createdId)}
                                        className="inline-flex min-h-[32px] items-center gap-1 font-medium text-[var(--status-ok)] hover:underline"
                                      >
                                        <Check className="h-3.5 w-3.5" strokeWidth={2} />
                                        <span>Criada · Abrir</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleCreateDistilledTask(
                                            idx,
                                            task.title,
                                            task.reason
                                          )
                                        }
                                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                      >
                                        <Plus className="h-3 w-3" strokeWidth={2} />
                                        <CheckSquare className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                                        <span>Criar tarefa</span>
                                      </button>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {aiSuggestion && (
                    <div className="space-y-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-4 py-3 text-xs">
                      <p className="font-medium text-[var(--foreground)]">
                        Sugestão da IA:{' '}
                        <span className="text-[var(--accent)]">
                          {RECORD_TYPE_LABELS[aiSuggestion.recordType]}
                        </span>
                        {aiSuggestion.areaId
                          ? ` · ${areas.find((a) => a.id === aiSuggestion.areaId)?.name ?? ''}`
                          : ''}
                        {aiSuggestion.projectId
                          ? ` · ${projects.find((p) => p.id === aiSuggestion.projectId)?.name ?? ''}`
                          : ''}
                        {aiSuggestion.frontName ? ` (${aiSuggestion.frontName})` : ''}
                        {aiSuggestion.epistemicType !== 'nao_definido'
                          ? ` · ${EPISTEMIC_LABELS[aiSuggestion.epistemicType]}`
                          : ''}
                      </p>
                      {aiSuggestion.summary && (
                        <p className="leading-relaxed text-[var(--foreground)]">
                          {aiSuggestion.summary}
                        </p>
                      )}
                      {aiSuggestion.justification && (
                        <p className="leading-relaxed text-[var(--muted)]">
                          Justificativa: {aiSuggestion.justification}
                        </p>
                      )}
                      {aiSuggestion.tags.length > 0 && (
                        <p className="text-[var(--muted)]">
                          Etiquetas: {aiSuggestion.tags.join(' · ')}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => applyAiDraftToFields(aiSuggestion)}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          Preencher campos
                        </button>
                        <button
                          type="button"
                          onClick={() => setAiSuggestion(null)}
                          className="text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                        >
                          Descartar
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="rec-title" className="mb-1.5 block text-xs text-[var(--muted)]">
                    Título
                  </label>
                  <input
                    id="rec-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 font-display text-lg font-medium text-[var(--foreground)]"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <label htmlFor="rec-content" className="text-xs text-[var(--muted)]">
                      Conteúdo
                    </label>
                    <span className="text-[11px] text-[var(--muted-soft)]">
                      Digite @ ou [[ para vincular notas, tarefas ou projetos
                    </span>
                  </div>
                  <MentionAutocompleteField
                    id="rec-content"
                    rows={6}
                    value={content}
                    onChangeValue={setContent}
                    records={records}
                    projects={projects}
                    excludeRecordId={record.id}
                    onSelectMention={(item) => {
                      if (item.kind !== 'project' && !record.linkedRecordIds.includes(item.id)) {
                        void toggleRecordLink(record.id, item.id);
                      } else if (item.kind === 'project' && !projectId) {
                        setProjectId(item.id);
                      }
                    }}
                    placeholder="Detalhes, contexto, citações, argumentos ou use @ / [[ para conectar ideias..."
                    className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-3 text-[15px] leading-relaxed text-[var(--foreground)]"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-[var(--border)] pt-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="rec-type" className="mb-1.5 block text-xs text-[var(--muted)]">
                      Tipo de registro
                    </label>
                    <select
                      id="rec-type"
                      value={recordType}
                      onChange={(e) => setRecordType(e.target.value as RecordType)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                    >
                      {(SELECTABLE_RECORD_TYPES as readonly RecordType[]).map((t) => (
                        <option key={t} value={t}>
                          {RECORD_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="rec-status" className="mb-1.5 block text-xs text-[var(--muted)]">
                      Situação
                    </label>
                    <select
                      id="rec-status"
                      value={status}
                      onChange={(e) =>
                        setStatus(e.target.value as 'ativo' | 'concluido' | 'aguardando' | 'arquivado')
                      }
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                    >
                      <option value="ativo">Ativo</option>
                      <option value="aguardando">Aguardando</option>
                      <option value="concluido">Concluído</option>
                      <option value="arquivado">Arquivado</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="rec-privacy" className="mb-1.5 block text-xs text-[var(--muted)]">
                      Nível de privacidade
                    </label>
                    <select
                      id="rec-privacy"
                      value={privacyLevel}
                      onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                    >
                      {(['pessoal', 'restrito', 'sensivel'] as PrivacyLevel[]).map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {PRIVACY_LABELS[lvl]}
                        </option>
                      ))}
                    </select>
                    {privacyLevel === 'sensivel' && (
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                        {vaultConfigured
                          ? isVaultUnlocked
                            ? 'Criptografado em AES-256-GCM ao salvar · nunca enviado a IA externa.'
                            : 'Desbloqueie o cofre para criptografar em AES-256-GCM ao salvar.'
                          : (
                            <>
                              Nunca enviado a IA externa.{' '}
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
                  </div>

                  <div>
                    <label htmlFor="rec-project" className="mb-1.5 block text-xs text-[var(--muted)]">
                      Projeto vinculado
                    </label>
                    <select
                      id="rec-project"
                      value={projectId}
                      onChange={(e) => {
                        setProjectId(e.target.value);
                        setFrontName('');
                      }}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                    >
                      <option value="">Nenhum projeto</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="rec-front" className="mb-1.5 block text-xs text-[var(--muted)]">
                      Frente do projeto
                    </label>
                    <select
                      id="rec-front"
                      value={frontName}
                      disabled={!selectedProject || selectedProject.fronts.length === 0}
                      onChange={(e) => setFrontName(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] disabled:opacity-50"
                    >
                      <option value="">Geral</option>
                      {selectedProject?.fronts.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Multi-area selector */}
                <fieldset className="border-t border-[var(--border)] pt-4">
                  <legend className="mb-2 text-xs text-[var(--muted)]">
                    Áreas da vida (múltipla seleção opcional)
                  </legend>
                  <div className="flex flex-wrap gap-1.5">
                    {activeAreas.map((area) => {
                      const active = areaIds.includes(area.id);
                      return (
                        <button
                          key={area.id}
                          type="button"
                          onClick={() => handleToggleArea(area.id)}
                          aria-pressed={active}
                          className={`rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                              : 'border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          {area.name}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Scheduling fields for Tarefa */}
                {isTaskRecordType(recordType) && (
                  <div className="space-y-3 border-t border-[var(--border)] pt-4">
                    <p className="text-xs font-medium text-[var(--foreground)]">
                      Planejamento na rotina
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="rec-sched-date" className="mb-1 block text-xs text-[var(--muted)]">
                          Data prevista (opcional)
                        </label>
                        <input
                          id="rec-sched-date"
                          type="date"
                          value={scheduledDate}
                          onChange={(e) => setScheduledDate(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="rec-sched-time" className="mb-1 block text-xs text-[var(--muted)]">
                          Horário (opcional)
                        </label>
                        <input
                          id="rec-sched-time"
                          type="time"
                          value={scheduledTime}
                          onChange={(e) => setScheduledTime(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="rec-start-date" className="mb-1 block text-xs text-[var(--muted)]">
                          Início do período (opcional)
                        </label>
                        <input
                          id="rec-start-date"
                          type="date"
                          value={startDate}
                          onChange={(e) => setStartDate(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="rec-end-date" className="mb-1 block text-xs text-[var(--muted)]">
                          Fim do período (opcional)
                        </label>
                        <input
                          id="rec-end-date"
                          type="date"
                          value={endDate}
                          onChange={(e) => setEndDate(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                        />
                      </div>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted)]">
                      <input
                        type="checkbox"
                        checked={isFlexible}
                        onChange={(e) => setIsFlexible(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Tratar como flexível (sem horário rígido)</span>
                    </label>
                    <p className="text-[11px] text-[var(--muted)]">
                      Para tarefas contínuas de vários dias, defina início e fim: ela aparece em Tarefas de hoje em todo o intervalo.
                    </p>
                  </div>
                )}

                {/* Sources */}
                <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="rec-source-label" className="mb-1 block text-xs text-[var(--muted)]">
                      Fonte / origem
                    </label>
                    <input
                      id="rec-source-label"
                      type="text"
                      value={sourceLabel}
                      onChange={(e) => setSourceLabel(e.target.value)}
                      placeholder="Ex.: Diário Oficial, ata, entrevista"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="rec-source-url" className="mb-1 block text-xs text-[var(--muted)]">
                      Link da fonte
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="rec-source-url"
                        type="url"
                        value={sourceUrl}
                        onChange={(e) => setSourceUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                      />
                      {sourceUrl.trim() && isSafeUrl(sourceUrl) && (
                        <a
                          href={sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Abrir link da fonte em nova aba"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <ExternalLink className="h-4 w-4" strokeWidth={1.75} />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Tags */}
                <div className="border-t border-[var(--border)] pt-4">
                  <p className="mb-2 text-xs text-[var(--muted)]">Etiquetas (opcionais)</p>
                  <TagInputWithSuggestions
                    tags={tags}
                    onChange={setTags}
                    records={records}
                    showDimensionSelect
                    inputId="rec-tag-input"
                  />
                </div>

                {/* Attachments */}
                {record.attachments.length > 0 && (
                  <div className="border-t border-[var(--border)] pt-4">
                    <p className="mb-2 text-xs text-[var(--muted)]">Anexos locais</p>
                    <ul className="space-y-2">
                      {record.attachments.map((att) => (
                        <li
                          key={att.id}
                          className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">{att.name}</span>
                            <span className="font-mono-tabular shrink-0 text-[var(--muted)]">
                              {formatBytes(att.sizeBytes)}
                            </span>
                          </div>
                          {att.dataUrl &&
                            att.mimeType.startsWith('image/') &&
                            att.dataUrl.startsWith('data:image/') && (
                              <img
                                src={att.dataUrl}
                                alt={att.name}
                                className="mt-2 max-h-52 rounded-md object-contain"
                              />
                            )}
                          {att.dataUrl &&
                            att.mimeType.startsWith('audio/') &&
                            att.dataUrl.startsWith('data:audio/') && (
                              <audio
                                controls
                                preload="metadata"
                                src={att.dataUrl}
                                className="mt-2 h-9 w-full"
                              />
                            )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {saveError && (
                  <p className="text-xs text-[var(--status-alert)]" role="alert">
                    {saveError}
                  </p>
                )}

                <CitedInSection
                  citations={backlinks}
                  onOpenRecord={(id) => setOpenRecordId(id)}
                  onOpenProject={(id) => {
                    setOpenRecordId(null);
                    openProjectWorkspace(id);
                  }}
                />
              </div>
            )}

            {tab === 'vinculos' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-semibold">Registros vinculados</h3>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    Conecte fontes, pautas, decisões e ideias relacionadas.
                  </p>
                  {linkedRecords.length === 0 ? (
                    <p className="mt-4 text-sm text-[var(--muted)]">
                      Nenhum vínculo criado para este registro ainda.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                      {linkedRecords.map((lr) => (
                        <li key={lr.id} className="flex items-center justify-between gap-3 py-3">
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(lr.id)}
                            className="min-w-0 text-left hover:underline"
                          >
                            <p className="truncate text-sm font-medium">{lr.title}</p>
                            <p className="text-xs text-[var(--muted)]">
                              {RECORD_TYPE_LABELS[lr.recordType]}
                              {lr.epistemicType !== 'nao_definido'
                                ? ` · ${EPISTEMIC_LABELS[lr.epistemicType]}`
                                : ''}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleRecordLink(record.id, lr.id)}
                            className="shrink-0 text-xs text-[var(--muted)] hover:text-[var(--status-alert)]"
                          >
                            Desvincular
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Referências externas (Google) */}
                <div className="border-t border-[var(--border)] pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Referências externas (Google)</h3>
                    <button
                      type="button"
                      onClick={() => {
                        const targetTab =
                          isTaskRecordType(record.recordType) ? 'calendar' : 'drive';
                        setOpenRecordId(null);
                        openIntegrations(targetTab);
                      }}
                      className="text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      Abrir integrações
                    </button>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    Eventos do Calendar, arquivos do Drive ou mensagens do Gmail ligados a este
                    registro.
                  </p>
                  {recordExternalRefs.length === 0 ? (
                    <p className="mt-3 text-xs text-[var(--muted)]">
                      Nenhuma referência externa vinculada.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                      {recordExternalRefs.map((ref) => {
                        const safeUrl = sanitizeExternalUrl(ref.url);
                        return (
                          <li
                            key={ref.id}
                            className="flex items-center justify-between gap-3 py-3"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">{ref.title}</p>
                              <p className="font-mono-tabular text-xs text-[var(--muted)]">
                                {EXTERNAL_PROVIDER_LABELS[ref.provider]}
                                {ref.subtitle ? ` · ${ref.subtitle}` : ''}
                                {` · ${formatShortDate(ref.lastSyncedAt)}`}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2.5">
                              {safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                                >
                                  <span>Abrir</span>
                                  <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => setUnlinkRefTarget(ref)}
                                className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--status-alert)]"
                              >
                                <Unlink className="h-3 w-3" strokeWidth={1.75} />
                                <span>Desvincular</span>
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div>
                  <label htmlFor="link-search" className="mb-1.5 block text-xs text-[var(--muted)]">
                    Adicionar vínculo com outro registro
                  </label>
                  <input
                    id="link-search"
                    type="text"
                    value={linkQuery}
                    onChange={(e) => setLinkQuery(e.target.value)}
                    placeholder="Filtrar por título ou conteúdo..."
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  />
                  <ul className="mt-2 divide-y divide-[var(--border)]">
                    {linkCandidates.map((cand) => (
                      <li key={cand.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm">{cand.title}</p>
                          <p className="text-xs text-[var(--muted)]">
                            {RECORD_TYPE_LABELS[cand.recordType]}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void toggleRecordLink(record.id, cand.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                        >
                          <Link2 className="h-3 w-3" />
                          Vincular
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {tab === 'historico' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <History className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    Cada alteração ou triagem preserva automaticamente a versão anterior para
                    consulta e recuperação segura.
                  </span>
                </div>

                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                  <p className="text-xs text-[var(--muted)]">
                    <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                      v{record.version}
                    </span>{' '}
                    · Versão atual ·{' '}
                    <span className="font-mono-tabular">{formatDateTime(record.updatedAt)}</span>
                  </p>
                  <p className="mt-1 text-sm font-medium">{record.title}</p>
                  {record.content && (
                    <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-[var(--muted)]">
                      {record.content}
                    </p>
                  )}
                </div>

                {recordVersions.length === 0 ? (
                  <p className="py-6 text-center text-sm text-[var(--muted)]">
                    Ainda não há versões anteriores registradas. Edite e salve para criar o
                    histórico.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                    {recordVersions.map((ver) => {
                      const verLocked = Boolean(ver.snapshot.isEncrypted && !isVaultUnlocked);
                      return (
                        <li key={ver.id} className="py-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-[var(--muted)]">
                              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                                v{ver.version}
                              </span>
                              {ver.isConflictSnapshot && (
                                <>
                                  {' · '}
                                  <span className="font-medium text-[var(--status-warn)]">
                                    Conflito preservado
                                  </span>
                                </>
                              )}{' '}
                              · {ver.reason} ·{' '}
                              <span className="font-mono-tabular">
                                {formatDateTime(ver.createdAt)}
                              </span>
                            </p>
                            {!verLocked && !record.isLocked && (
                              <button
                                type="button"
                                onClick={() => void restoreRecordVersion(record.id, ver.id)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                              >
                                <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                                Restaurar v{ver.version}
                              </button>
                            )}
                          </div>
                          {verLocked ? (
                            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--muted)]">
                              <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                              <span>Snapshot protegido no cofre. Desbloqueie para ler.</span>
                            </p>
                          ) : (
                            <>
                              <p className="mt-1.5 text-sm font-medium">{ver.snapshot.title}</p>
                              <p className="mt-0.5 text-xs text-[var(--muted)]">
                                {RECORD_TYPE_LABELS[ver.snapshot.recordType]}
                                {ver.snapshot.epistemicType !== 'nao_definido'
                                  ? ` · ${EPISTEMIC_LABELS[ver.snapshot.epistemicType]}`
                                  : ''}
                              </p>
                              {ver.snapshot.content && (
                                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-[var(--muted)]">
                                  {ver.snapshot.content}
                                </p>
                              )}
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Drawer Footer */}
          {tab === 'detalhes' && !record.isLocked && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
              {isInbox && recordType === 'entrada' ? (
                <button
                  type="button"
                  onClick={() => void handleSave('nota', 'Triagem: promovido para Nota')}
                  className="min-h-[40px] whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  Mover para Biblioteca (Nota)
                </button>
              ) : (
                <span className="text-xs text-[var(--muted)]">
                  Salva histórico automático em <span className="font-mono-tabular">v{record.version + 1}</span>
                </span>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOpenRecordId(null)}
                  className="min-h-[40px] whitespace-nowrap rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="min-h-[40px] whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  {isInbox && recordType !== 'entrada' ? 'Confirmar triagem' : 'Salvar alterações'}
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Excluir registro definitivamente?"
        description={`"${record.title}" será removido do banco local. Se preferir manter no histórico para consulta futura, utilize a opção Arquivar.`}
        confirmLabel="Excluir"
        destructive
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          void deleteRecord(record.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(unlinkRefTarget)}
        title="Desvincular referência externa"
        description={
          unlinkRefTarget
            ? `Remover apenas o vínculo local com "${unlinkRefTarget.title}" (${EXTERNAL_PROVIDER_LABELS[unlinkRefTarget.provider]})? O item original no Google e este registro no Anotaí não serão apagados.`
            : ''
        }
        confirmLabel="Desvincular"
        onCancel={() => setUnlinkRefTarget(null)}
        onConfirm={() => {
          const target = unlinkRefTarget;
          setUnlinkRefTarget(null);
          if (target) {
            void deleteExternalRef(target.id).then(() => {
              notify('Referência externa desvinculada.', 'neutral');
            });
          }
        }}
      />
      <ConfirmDialog
        open={confirmRestrictedAi !== null}
        title={
          confirmRestrictedAi === 'distill'
            ? 'Enviar registro Restrito para destilação com IA?'
            : 'Enviar registro Restrito para sugestão da IA?'
        }
        description={
          confirmRestrictedAi === 'distill'
            ? `"${title || record.title}" está marcado como Restrito. Confirma enviar título e conteúdo à API do Gemini para extrair os tópicos-chave e sugerir tarefas?`
            : `"${title || record.title}" está marcado como Restrito. Confirma enviar título e conteúdo à API do Gemini apenas para sugerir classificação? Os campos só serão salvos quando você clicar em Salvar.`
        }
        confirmLabel={confirmRestrictedAi === 'distill' ? 'Confirmar e destilar' : 'Confirmar e sugerir'}
        onCancel={() => setConfirmRestrictedAi(null)}
        onConfirm={() => {
          const action = confirmRestrictedAi;
          setConfirmRestrictedAi(null);
          if (action === 'distill') {
            void executeAiDistill();
          } else if (action === 'classify') {
            void executeAiSuggest();
          }
        }}
      />
    </>
  );
}
