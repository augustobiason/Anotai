import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowUpRight,
  Check,
  Compass,
  Link2,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  Tag,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAnotai } from '../../context/AnotaiContext';
import { useGeminiKeyStatus } from '../../hooks/useGeminiKeyStatus';
import { isGeminiKeyConfigError, requestAiTriage } from '../../services/aiClient';
import type {
  AiTriageSuggestion,
  KnowledgeRecord,
  PrivacyLevel,
  RecordAttachment,
  RecordType,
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
  validateCaptureInput,
} from '../../utils/domain';
import { createId, formatBytes, formatDateTime } from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { MissingGeminiKeyNotice } from '../MissingGeminiKeyNotice';

const PROMOTE_TARGETS: Array<{ type: RecordType; label: string }> = [
  { type: 'nota', label: 'Nota' },
  { type: 'ideia', label: 'Ideia' },
  { type: 'acao', label: 'Ação' },
  { type: 'referencia', label: 'Referência' },
  { type: 'decisao', label: 'Decisão' },
  { type: 'oportunidade', label: 'Oportunidade' },
];

export function InboxView() {
  const {
    records,
    areas,
    projects,
    rules,
    isOnline,
    createRecord,
    updateRecord,
    archiveRecord,
    setOpenRecordId,
    openAiSettings,
    notify,
  } = useAnotai();
  const { user } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [dismissedAutoUrl, setDismissedAutoUrl] = useState('');
  const [privacyLevel, setPrivacyLevel] = useState<PrivacyLevel>('pessoal');
  const [showLinkRow, setShowLinkRow] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const mobileToolsRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<RecordAttachment[]>([]);
  const [errors, setErrors] = useState<{ title?: string; sourceUrl?: string }>({});
  const [attachError, setAttachError] = useState('');
  const [filterMode, setFilterMode] = useState<'pendentes' | 'arquivadas'>('pendentes');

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

  const inboxItems = useMemo(() => {
    return records
      .filter((r) => {
        if (r.recordType !== 'entrada') return false;
        const isArch = r.status === 'arquivado' || r.archivedAt !== null;
        return filterMode === 'pendentes' ? !isArch : isArch;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [records, filterMode]);

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setAttachError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4_000_000) {
      setAttachError('Arquivo excede o limite local de 4 MB.');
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

  const handleCapture = async (e: React.FormEvent, applyRule = false) => {
    e.preventDefault();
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

    await createRecord({
      recordType: applyRule && liveSuggestion?.recordType ? liveSuggestion.recordType : 'entrada',
      title:
        title.trim() || content.trim() || resolvedUrl || attachments.length === 0
          ? title
          : attachments[0].name,
      content,
      sourceUrl: resolvedUrl,
      sourceLabel,
      privacyLevel,
      attachments,
      areaIds: applyRule && liveSuggestion?.areaId ? [liveSuggestion.areaId] : [],
      projectId: applyRule && liveSuggestion?.projectId ? liveSuggestion.projectId : null,
      frontName: applyRule && liveSuggestion?.frontName ? liveSuggestion.frontName : null,
      epistemicType:
        applyRule && liveSuggestion?.epistemicType
          ? liveSuggestion.epistemicType
          : 'nao_definido',
      tags:
        applyRule && liveSuggestion
          ? liveSuggestion.tags.map((label) => ({ label, dimension: 'assunto' }))
          : [],
    });

    setTitle('');
    setContent('');
    setSourceUrl('');
    setSourceLabel('');
    setDismissedAutoUrl('');
    setPrivacyLevel('pessoal');
    setAttachments([]);
    setShowLinkRow(false);
    notify(
      applyRule && liveSuggestion
        ? `Salvo e organizado pela regra "${liveSuggestion.ruleName}".`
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
        <div className="inline-flex self-start rounded-lg bg-[var(--surface-subtle)] p-1">
          <button
            type="button"
            onClick={() => setFilterMode('pendentes')}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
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
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              filterMode === 'arquivadas'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Arquivadas
          </button>
        </div>
      </header>

      {/* Capture Composer */}
      <form
        onSubmit={(e) => void handleCapture(e, false)}
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
      >
        <div className="space-y-3">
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
          <label htmlFor="inbox-content" className="sr-only">
            Conteúdo da captura
          </label>
          <textarea
            id="inbox-content"
            rows={3}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              if (errors.title) setErrors((p) => ({ ...p, title: undefined }));
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleCapture(e, false);
              }
            }}
            placeholder="Escreva livremente: ideia de artigo, tarefa, link de notícia, referência, oportunidade..."
            className="w-full resize-y bg-transparent text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:outline-none"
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

          {showLinkRow && (
            <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
              <div>
                <label htmlFor="inbox-url" className="mb-1 block text-xs text-[var(--muted)]">
                  Link / notícia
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
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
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
                  placeholder="Ex.: Câmara Municipal, entrevista, livro"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </div>
            </div>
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
                    className="hover:text-[var(--status-alert)]"
                  >
                    Remover
                  </button>
                </li>
              ))}
            </ul>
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
              ref={fileInputRef}
              type="file"
              className="sr-only"
              onChange={handleFile}
              aria-label="Anexar arquivo ou imagem na Entrada"
            />

            {/* Desktop: all composer controls inline */}
            <div className="hidden flex-wrap items-center gap-4 text-xs text-[var(--muted)] sm:flex">
              <button
                type="button"
                onClick={() => setShowLinkRow((p) => !p)}
                className="inline-flex min-h-[36px] items-center gap-1.5 hover:text-[var(--foreground)]"
              >
                <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                {showLinkRow ? 'Ocultar link' : 'Adicionar link'}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 hover:text-[var(--foreground)]"
              >
                <Paperclip className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Anexar arquivo</span>
              </button>
              <select
                value={privacyLevel}
                onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel)}
                aria-label="Nível de privacidade"
                className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
              >
                {(['pessoal', 'restrito', 'sensivel'] as PrivacyLevel[]).map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {PRIVACY_LABELS[lvl]}
                  </option>
                ))}
              </select>
            </div>

            {/* Mobile: compact single-row icons + "+" overflow menu */}
            <div className="flex items-center gap-1 text-[var(--muted)] sm:hidden">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Anexar arquivo"
                title="Anexar arquivo"
                className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <Paperclip className="h-[18px] w-[18px]" strokeWidth={1.75} />
              </button>
              <div ref={mobileToolsRef} className="relative">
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
                    className="absolute left-0 top-full z-30 mt-1.5 w-56 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1.5 text-xs text-[var(--foreground)] shadow-sm"
                  >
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
                    <div className="mt-1 border-t border-[var(--border)] px-3 pt-2 pb-1">
                      <label className="mb-1 block text-[11px] text-[var(--muted)]">
                        Privacidade
                      </label>
                      <select
                        value={privacyLevel}
                        onChange={(e) => setPrivacyLevel(e.target.value as PrivacyLevel)}
                        aria-label="Nível de privacidade (mobile)"
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-xs text-[var(--foreground)]"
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
              {privacyLevel !== 'pessoal' && (
                <span className="ml-1 inline-flex items-center gap-1 text-[11px] text-[var(--accent)]">
                  <Lock className="h-3 w-3" strokeWidth={1.75} />
                  {PRIVACY_LABELS[privacyLevel]}
                </span>
              )}
            </div>

            <button
              type="submit"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] sm:text-sm"
            >
              <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span className="sm:hidden">Capturar</span>
              <span className="hidden sm:inline">Capturar na Entrada</span>
            </button>
          </div>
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
                        </div>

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
    </div>
  );
}
