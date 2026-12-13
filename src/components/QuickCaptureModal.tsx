import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link2, Lock, Paperclip, Tag, X } from 'lucide-react';
import { useAnotai } from '../context/AnotaiContext';
import type {
  EpistemicType,
  PrivacyLevel,
  RecordAttachment,
  RecordType,
} from '../types/anotai';
import {
  EPISTEMIC_LABELS,
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
} from '../types/anotai';
import {
  extractFirstSafeUrl,
  extractUrlHostname,
  matchAutoRules,
  validateCaptureInput,
} from '../utils/domain';
import { createId, formatBytes } from '../utils/format';

const MAX_ATTACHMENT_BYTES = 4_000_000;

export function QuickCaptureModal() {
  const {
    captureOpen,
    captureDefaults,
    closeQuickCapture,
    areas,
    projects,
    rules,
    vaultConfigured,
    isVaultUnlocked,
    openVaultModal,
    createRecord,
    notify,
  } = useAnotai();

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [recordType, setRecordType] = useState<RecordType>('entrada');
  const [areaId, setAreaId] = useState<string>('');
  const [projectId, setProjectId] = useState<string>('');
  const [frontName, setFrontName] = useState<string>('');
  const [epistemicType, setEpistemicType] = useState<EpistemicType>('nao_definido');
  const [privacyLevel, setPrivacyLevel] = useState<PrivacyLevel>('pessoal');
  const [scheduledDate, setScheduledDate] = useState('');
  const [scheduledTime, setScheduledTime] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [attachments, setAttachments] = useState<RecordAttachment[]>([]);
  const [appliedRuleId, setAppliedRuleId] = useState<string | null>(null);
  const [dismissedRuleIds, setDismissedRuleIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<{ title?: string; sourceUrl?: string }>({});
  const [attachError, setAttachError] = useState<string>('');

  const contentRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!captureOpen) return;
    setTitle('');
    setContent('');
    setSourceUrl('');
    setSourceLabel('');
    setRecordType(captureDefaults?.recordType ?? 'entrada');
    setAreaId(captureDefaults?.areaIds?.[0] ?? '');
    setProjectId(captureDefaults?.projectId ?? '');
    setFrontName(captureDefaults?.frontName ?? '');
    setEpistemicType(captureDefaults?.epistemicType ?? 'nao_definido');
    setPrivacyLevel('pessoal');
    setScheduledDate(captureDefaults?.scheduledDate ?? '');
    setScheduledTime('');
    setAttachments([]);
    setAppliedRuleId(null);
    setDismissedRuleIds([]);
    setErrors({});
    setAttachError('');
    setShowDetails(
      Boolean(
        captureDefaults?.projectId ||
          captureDefaults?.areaIds?.length ||
          (captureDefaults?.recordType && captureDefaults.recordType !== 'entrada')
      )
    );
    window.setTimeout(() => contentRef.current?.focus(), 40);
  }, [captureOpen, captureDefaults]);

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

  if (!captureOpen) return null;

  const handleApplySuggestion = () => {
    if (!topSuggestion) return;
    if (topSuggestion.areaId) setAreaId(topSuggestion.areaId);
    if (topSuggestion.projectId) setProjectId(topSuggestion.projectId);
    if (topSuggestion.frontName) setFrontName(topSuggestion.frontName);
    if (topSuggestion.recordType) setRecordType(topSuggestion.recordType);
    if (topSuggestion.epistemicType) setEpistemicType(topSuggestion.epistemicType);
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

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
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
    const appliedRule = appliedRuleId ? rules.find((r) => r.id === appliedRuleId) : null;
    await createRecord({
      recordType,
      title:
        title.trim() || content.trim() || resolvedUrl || attachments.length === 0
          ? title
          : attachments[0].name,
      content,
      areaIds: areaId ? [areaId] : [],
      projectId: projectId || null,
      frontName: frontName || null,
      epistemicType,
      privacyLevel,
      sourceUrl: resolvedUrl,
      sourceLabel,
      attachments,
      isFlexible: captureDefaults?.isFlexible ?? recordType !== 'compromisso',
      scheduledDate: scheduledDate || null,
      scheduledTime: recordType === 'compromisso' && scheduledTime ? scheduledTime : null,
      tags: appliedRule
        ? appliedRule.suggestTags.map((label) => ({ label, dimension: 'assunto' }))
        : [],
    });
    notify(
      recordType === 'entrada'
        ? 'Capturado na Entrada.'
        : `Registro salvo como ${RECORD_TYPE_LABELS[recordType]}.`,
      'ok'
    );
    closeQuickCapture();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-capture-title"
      onClick={closeQuickCapture}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe text-[var(--foreground)] sm:rounded-xl sm:p-6"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden" />
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-3">
          <div>
            <h2 id="quick-capture-title" className="font-display text-lg font-semibold">
              Captura rápida
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Não é obrigatório classificar agora — organize depois na Entrada.
            </p>
          </div>
          <button
            type="button"
            onClick={closeQuickCapture}
            aria-label="Fechar captura rápida"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor="qc-content" className="sr-only">
              Anotação ou ideia
            </label>
            <textarea
              id="qc-content"
              ref={contentRef}
              rows={4}
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
                if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Escreva uma ideia, pauta, tarefa, referência ou pensamento..."
              className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-3 text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none"
            />
            {errors.title && (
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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
              <button
                type="button"
                onClick={() => setShowDetails((prev) => !prev)}
                className="min-h-[36px] font-medium text-[var(--foreground)] underline-offset-4 hover:underline"
              >
                {showDetails ? 'Ocultar classificação' : 'Classificar ou adicionar link'}
              </button>
              <label className="flex min-h-[36px] cursor-pointer items-center gap-1.5 hover:text-[var(--foreground)]">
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
                className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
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
                    {att.name} · <span className="font-mono-tabular">{formatBytes(att.sizeBytes)}</span>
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
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                />
              </div>
              <div>
                <label htmlFor="qc-type" className="mb-1 block text-xs text-[var(--muted)]">
                  Tipo de registro
                </label>
                <select
                  id="qc-type"
                  value={recordType}
                  onChange={(e) => setRecordType(e.target.value as RecordType)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                >
                  {(Object.keys(RECORD_TYPE_LABELS) as RecordType[]).map((t) => (
                    <option key={t} value={t}>
                      {RECORD_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="qc-area" className="mb-1 block text-xs text-[var(--muted)]">
                  Área da vida
                </label>
                <select
                  id="qc-area"
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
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
              {selectedProject && selectedProject.fronts.length > 0 ? (
                <div>
                  <label htmlFor="qc-front" className="mb-1 block text-xs text-[var(--muted)]">
                    Frente do projeto
                  </label>
                  <select
                    id="qc-front"
                    value={frontName}
                    onChange={(e) => setFrontName(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                  >
                    <option value="">Geral</option>
                    {selectedProject.fronts.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label htmlFor="qc-epistemic" className="mb-1 block text-xs text-[var(--muted)]">
                    Natureza da informação
                  </label>
                  <select
                    id="qc-epistemic"
                    value={epistemicType}
                    onChange={(e) => setEpistemicType(e.target.value as EpistemicType)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                  >
                    {(Object.keys(EPISTEMIC_LABELS) as EpistemicType[]).map((k) => (
                      <option key={k} value={k}>
                        {EPISTEMIC_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedProject && selectedProject.fronts.length > 0 && (
                <div className="sm:col-span-2">
                  <label htmlFor="qc-epistemic-2" className="mb-1 block text-xs text-[var(--muted)]">
                    Natureza da informação (distinção editorial)
                  </label>
                  <select
                    id="qc-epistemic-2"
                    value={epistemicType}
                    onChange={(e) => setEpistemicType(e.target.value as EpistemicType)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                  >
                    {(Object.keys(EPISTEMIC_LABELS) as EpistemicType[]).map((k) => (
                      <option key={k} value={k}>
                        {EPISTEMIC_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(recordType === 'acao' || recordType === 'compromisso') && (
                <>
                  <div>
                    <label htmlFor="qc-date" className="mb-1 block text-xs text-[var(--muted)]">
                      Data prevista (opcional)
                    </label>
                    <input
                      id="qc-date"
                      type="date"
                      value={scheduledDate}
                      onChange={(e) => setScheduledDate(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                    />
                  </div>
                  {recordType === 'compromisso' && (
                    <div>
                      <label htmlFor="qc-time" className="mb-1 block text-xs text-[var(--muted)]">
                        Horário (opcional)
                      </label>
                      <input
                        id="qc-time"
                        type="time"
                        value={scheduledTime}
                        onChange={(e) => setScheduledTime(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <label htmlFor="qc-url" className="mb-1 flex items-center gap-1 text-xs text-[var(--muted)]">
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
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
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
                  placeholder="Ex.: Diário Oficial, livro, entrevista"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                />
              </div>
            </div>
          )}
        </div>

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
              className="min-h-[44px] flex-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] sm:min-h-[40px] sm:flex-none"
            >
              Salvar registro
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
