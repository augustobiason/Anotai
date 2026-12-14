import React, { useEffect, useMemo, useState } from 'react';
import { GitCompareArrows, Lock, Unlock, X } from 'lucide-react';
import { useAnotai } from '../context/AnotaiContext';
import {
  EPISTEMIC_LABELS,
  LOCKED_RECORD_PLACEHOLDER_TITLE,
  PRIVACY_LABELS,
  RECORD_TYPE_LABELS,
} from '../types/anotai';
import {
  buildConflictLineDiff,
  CONFLICT_FIELD_LABELS,
} from '../utils/conflicts';
import { formatDateTime, formatShortDate } from '../utils/format';

export function ConflictResolverModal() {
  const {
    conflicts,
    activeConflictId,
    setActiveConflictId,
    records,
    isVaultUnlocked,
    openVaultModal,
    resolveConflict,
  } = useAnotai();

  const pendingConflicts = useMemo(
    () => conflicts.filter((c) => c.status === 'pendente'),
    [conflicts]
  );

  const conflict = useMemo(
    () => pendingConflicts.find((c) => c.id === activeConflictId) ?? null,
    [pendingConflicts, activeConflictId]
  );

  const conflictIndex = useMemo(
    () => (conflict ? pendingConflicts.findIndex((c) => c.id === conflict.id) : -1),
    [pendingConflicts, conflict]
  );

  const localRecord = useMemo(
    () => (conflict ? records.find((r) => r.id === conflict.recordId) ?? null : null),
    [records, conflict]
  );

  const [manualMode, setManualMode] = useState(false);
  const [mergedTitle, setMergedTitle] = useState('');
  const [mergedContent, setMergedContent] = useState('');
  const [metadataFrom, setMetadataFrom] = useState<'local' | 'remoto'>('local');
  const [combineTags, setCombineTags] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!conflict) return;
    setManualMode(false);
    setMergedTitle(conflict.localSnapshot.title);
    const lText = conflict.localSnapshot.content.trim();
    const rText = conflict.incomingSnapshot.content.trim();
    if (lText === rText) {
      setMergedContent(lText);
    } else if (!lText) {
      setMergedContent(rText);
    } else if (!rText) {
      setMergedContent(lText);
    } else {
      setMergedContent(
        `${lText}\n\n--- Versão recebida (${conflict.sourceLabel}) ---\n${rText}`
      );
    }
    setMetadataFrom('local');
    setCombineTags(true);
    setBusy(false);
  }, [conflict?.id, isVaultUnlocked]);

  useEffect(() => {
    if (!conflict) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setActiveConflictId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [conflict, busy, setActiveConflictId]);

  const diffLines = useMemo(() => {
    if (!conflict) return [];
    return buildConflictLineDiff(
      conflict.localSnapshot.content,
      conflict.incomingSnapshot.content
    );
  }, [conflict]);

  if (!conflict || !localRecord) return null;

  const isLockedConflict = Boolean(
    localRecord.isLocked ||
      ((conflict.localSnapshot.isEncrypted || conflict.incomingSnapshot.isEncrypted) &&
        !isVaultUnlocked) ||
      (conflict.incomingSnapshot.isEncrypted &&
        conflict.incomingSnapshot.title === LOCKED_RECORD_PLACEHOLDER_TITLE &&
        !conflict.incomingSnapshot.content)
  );

  const changedSummary = conflict.changedFields
    .map((k) => CONFLICT_FIELD_LABELS[k])
    .join(' · ');

  const handleResolve = async (choice: 'local' | 'remoto' | 'mesclado') => {
    setBusy(true);
    try {
      await resolveConflict(
        conflict.id,
        choice,
        choice === 'mesclado'
          ? {
              title: mergedTitle,
              content: mergedContent,
              metadataFrom,
              combineTags,
            }
          : undefined
      );
    } finally {
      setBusy(false);
    }
  };

  const renderMetaRows = (snap: typeof conflict.localSnapshot) => (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--border)] pt-3 text-[11px]">
      <div>
        <dt className="text-[var(--muted-soft)]">Tipo</dt>
        <dd className="text-[var(--foreground)]">{RECORD_TYPE_LABELS[snap.recordType]}</dd>
      </div>
      <div>
        <dt className="text-[var(--muted-soft)]">Situação</dt>
        <dd className="capitalize text-[var(--foreground)]">{snap.status}</dd>
      </div>
      <div>
        <dt className="text-[var(--muted-soft)]">Natureza</dt>
        <dd className="text-[var(--foreground)]">{EPISTEMIC_LABELS[snap.epistemicType]}</dd>
      </div>
      <div>
        <dt className="text-[var(--muted-soft)]">Privacidade</dt>
        <dd className="text-[var(--foreground)]">{PRIVACY_LABELS[snap.privacyLevel]}</dd>
      </div>
      <div>
        <dt className="text-[var(--muted-soft)]">Tarefas</dt>
        <dd className="font-mono-tabular text-[var(--foreground)]">
          {snap.scheduledDate ? formatShortDate(snap.scheduledDate) : 'Sem data'}
        </dd>
      </div>
      <div>
        <dt className="text-[var(--muted-soft)]">Etiquetas</dt>
        <dd className="truncate text-[var(--foreground)]">
          {snap.tags.length > 0 ? snap.tags.map((t) => t.label).join(', ') : 'Nenhuma'}
        </dd>
      </div>
      {(snap.sourceLabel || snap.sourceUrl) && (
        <div className="col-span-2">
          <dt className="text-[var(--muted-soft)]">Fonte</dt>
          <dd className="truncate text-[var(--foreground)]">
            {snap.sourceLabel || snap.sourceUrl}
          </dd>
        </div>
      )}
    </dl>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-heading"
      onClick={() => {
        if (!busy) setActiveConflictId(null);
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] pb-safe text-[var(--foreground)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
              <GitCompareArrows
                className="h-3.5 w-3.5 shrink-0 text-[var(--status-warn)]"
                strokeWidth={1.75}
              />
              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                {conflictIndex + 1} de {pendingConflicts.length}{' '}
                {pendingConflicts.length === 1 ? 'pendente' : 'pendentes'}
              </span>
              <span aria-hidden="true">·</span>
              <span>Origem: {conflict.sourceLabel}</span>
              {changedSummary && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">Divergências: {changedSummary}</span>
                </>
              )}
            </p>
            <h2
              id="conflict-modal-heading"
              className="mt-1 truncate font-display text-lg font-semibold"
            >
              Comparar versões — {conflict.localSnapshot.title}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => setActiveConflictId(null)}
            aria-label="Fechar comparador de conflitos"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            Nenhuma edição foi sobrescrita automaticamente. Independentemente da opção escolhida, a
            cópia descartada (ou ambas, na mesclagem manual) ficará preservada no histórico de
            versões deste registro.
          </p>

          {isLockedConflict ? (
            <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-5 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <Lock
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                />
                <div className="text-xs leading-relaxed">
                  <p className="text-sm font-medium text-[var(--foreground)]">
                    Conteúdo criptografado no cofre
                  </p>
                  <p className="mt-0.5 text-[var(--muted)]">
                    Desbloqueie o cofre com sua senha-mestra para comparar o texto das duas versões
                    ou mesclar manualmente. Você ainda pode optar por manter o arquivo local ou
                    aplicar o pacote recebido como está.
                  </p>
                </div>
              </div>
              {!isVaultUnlocked && (
                <button
                  type="button"
                  onClick={() => openVaultModal('unlock')}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Desbloquear cofre
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Side-by-side comparison */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2 text-xs">
                    <span className="font-semibold text-[var(--foreground)]">Este dispositivo</span>
                    <span className="font-mono-tabular text-[var(--muted)]">
                      v{conflict.localVersion} · {formatDateTime(conflict.localUpdatedAt)}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-medium leading-snug text-[var(--foreground)]">
                    {conflict.localSnapshot.title}
                  </h3>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-[var(--muted)]">
                    {conflict.localSnapshot.content || '(Sem conteúdo)'}
                  </p>
                  {renderMetaRows(conflict.localSnapshot)}
                </section>

                <section className="space-y-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--background)] p-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2 text-xs">
                    <span className="font-semibold text-[var(--accent)]">
                      Versão recebida ({conflict.sourceLabel})
                    </span>
                    <span className="font-mono-tabular text-[var(--muted)]">
                      v{conflict.incomingVersion} · {formatDateTime(conflict.incomingUpdatedAt)}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-medium leading-snug text-[var(--foreground)]">
                    {conflict.incomingSnapshot.title}
                  </h3>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-[var(--muted)]">
                    {conflict.incomingSnapshot.content || '(Sem conteúdo)'}
                  </p>
                  {renderMetaRows(conflict.incomingSnapshot)}
                </section>
              </div>

              {/* Line-by-line editorial diff when content changed */}
              {conflict.changedFields.includes('content') && diffLines.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                  <p className="mb-2 text-xs font-medium text-[var(--foreground)]">
                    Diferenças linha a linha
                  </p>
                  <div className="font-mono-tabular max-h-44 space-y-1 overflow-y-auto text-[11px] leading-relaxed">
                    {diffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`rounded px-2 py-0.5 whitespace-pre-wrap break-words ${
                          line.kind === 'local'
                            ? 'bg-[var(--status-warn-soft)] text-[var(--foreground)]'
                            : line.kind === 'incoming'
                              ? 'bg-[var(--accent-soft)] text-[var(--foreground)]'
                              : 'text-[var(--muted)]'
                        }`}
                      >
                        <span className="mr-2 inline-block w-3 select-none font-semibold text-[var(--muted)]">
                          {line.kind === 'local' ? 'L' : line.kind === 'incoming' ? 'R' : '·'}
                        </span>
                        {line.text || ' '}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Optional manual merge editor */}
              {manualMode && (
                <div className="space-y-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--foreground)]">
                      Mesclagem manual (gera v
                      {Math.max(conflict.localVersion, conflict.incomingVersion) + 1})
                    </p>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                      <label className="flex items-center gap-1.5">
                        <span>Metadados de:</span>
                        <select
                          value={metadataFrom}
                          onChange={(e) =>
                            setMetadataFrom(e.target.value as 'local' | 'remoto')
                          }
                          className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                        >
                          <option value="local">Este dispositivo</option>
                          <option value="remoto">Versão recebida</option>
                        </select>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[var(--foreground)]">
                        <input
                          type="checkbox"
                          checked={combineTags}
                          onChange={(e) => setCombineTags(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        Combinar etiquetas
                      </label>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="merge-title-input"
                      className="mb-1 block text-xs text-[var(--muted)]"
                    >
                      Título final
                    </label>
                    <input
                      id="merge-title-input"
                      type="text"
                      value={mergedTitle}
                      onChange={(e) => setMergedTitle(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="merge-content-input"
                      className="mb-1 block text-xs text-[var(--muted)]"
                    >
                      Conteúdo final
                    </label>
                    <textarea
                      id="merge-content-input"
                      rows={6}
                      value={mergedContent}
                      onChange={(e) => setMergedContent(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm leading-relaxed text-[var(--foreground)]"
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Pinned Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
          {!isLockedConflict ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setManualMode((m) => !m)}
              className="min-h-[38px] whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              {manualMode ? 'Ocultar editor manual' : 'Mesclar manualmente'}
            </button>
          ) : (
            <span className="text-xs text-[var(--muted)]">
              Versões preservadas no histórico após escolha.
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResolve('local')}
              className="min-h-[38px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
            >
              Manter local
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResolve('remoto')}
              className="min-h-[38px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
            >
              Usar recebida
            </button>
            {manualMode && !isLockedConflict && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolve('mesclado')}
                className="min-h-[38px] whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Salvar mesclagem
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
