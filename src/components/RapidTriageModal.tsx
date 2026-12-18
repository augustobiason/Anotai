import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  FileAudio,
  FileText,
  ImagePlus,
  Inbox,
  Lock,
  Paperclip,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import { useAnotai } from '../context/AnotaiContext';
import { isSafeUrl } from '../utils/domain';
import { getPendingInboxQueue, getQuickScheduleDates } from '../utils/focusTriage';
import { formatBytes, formatDateTime, formatShortDate, toYmd } from '../utils/format';

interface RapidTriageModalProps {
  open: boolean;
  onClose: () => void;
}

interface TriageStats {
  today: number;
  scheduled: number;
  note: number;
  discarded: number;
}

export function RapidTriageModal({ open, onClose }: RapidTriageModalProps) {
  const { records, projects, areas, updateRecord, deleteRecord, notify } = useAnotai();
  const todayYmd = useMemo(() => toYmd(), []);
  const { tomorrowYmd, nextWeekYmd } = useMemo(
    () => getQuickScheduleDates(todayYmd),
    [todayYmd]
  );

  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [scheduleMode, setScheduleMode] = useState(false);
  const [customDate, setCustomDate] = useState(tomorrowYmd);
  const [busy, setBusy] = useState(false);
  const [stats, setStats] = useState<TriageStats>({
    today: 0,
    scheduled: 0,
    note: 0,
    discarded: 0,
  });

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  useEffect(() => {
    if (!open) return;
    const snapshot = getPendingInboxQueue(records).map((r) => r.id);
    setQueueIds(snapshot);
    setCurrentIndex(0);
    setScheduleMode(false);
    setCustomDate(tomorrowYmd);
    setBusy(false);
    setStats({ today: 0, scheduled: 0, note: 0, discarded: 0 });
    // Snapshot deliberately only when modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const currentItem = useMemo(() => {
    if (!open || currentIndex >= queueIds.length) return null;
    const id = queueIds[currentIndex];
    const rec = records.find((r) => r.id === id);
    if (
      !rec ||
      rec.deletedAt ||
      rec.recordType !== 'entrada' ||
      rec.status === 'arquivado' ||
      rec.archivedAt !== null
    ) {
      return null;
    }
    return rec;
  }, [open, queueIds, currentIndex, records]);

  // If the current snapshot item was externally altered/removed while open, advance cleanly
  useEffect(() => {
    if (!open || currentIndex >= queueIds.length) return;
    if (!currentItem) {
      setCurrentIndex((prev) => prev + 1);
      setScheduleMode(false);
    }
  }, [open, currentIndex, queueIds.length, currentItem]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (scheduleMode) {
          setScheduleMode(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, scheduleMode, onClose]);

  if (!open) return null;

  const total = queueIds.length;
  const isDone = total === 0 || currentIndex >= total;
  const processedCount = Math.min(currentIndex, total);
  const progressPct = total > 0 ? Math.round((processedCount / total) * 100) : 100;

  const advance = () => {
    setScheduleMode(false);
    setCurrentIndex((prev) => prev + 1);
  };

  const handleDoToday = async () => {
    if (!currentItem || busy) return;
    setBusy(true);
    try {
      await updateRecord(
        currentItem.id,
        {
          recordType: 'tarefa',
          status: 'ativo',
          scheduledDate: todayYmd,
          startDate: null,
          endDate: null,
          dueDate: todayYmd,
          isFlexible: true,
        },
        'Triagem rápida: Fazer Hoje'
      );
      setStats((s) => ({ ...s, today: s.today + 1 }));
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleSchedule = async (targetYmd: string) => {
    if (!currentItem || busy || !targetYmd) return;
    setBusy(true);
    try {
      await updateRecord(
        currentItem.id,
        {
          recordType: 'tarefa',
          status: 'ativo',
          scheduledDate: targetYmd,
          startDate: null,
          endDate: null,
          dueDate: targetYmd,
          isFlexible: true,
        },
        'Triagem rápida: Agendar'
      );
      setStats((s) => ({ ...s, scheduled: s.scheduled + 1 }));
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAsNote = async () => {
    if (!currentItem || busy) return;
    setBusy(true);
    try {
      await updateRecord(
        currentItem.id,
        {
          recordType: 'nota',
          status: 'ativo',
          scheduledDate: null,
          scheduledTime: null,
          startDate: null,
          endDate: null,
          dueDate: null,
        },
        'Triagem rápida: Guardar Nota'
      );
      setStats((s) => ({ ...s, note: s.note + 1 }));
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (!currentItem || busy) return;
    setBusy(true);
    try {
      await deleteRecord(currentItem.id);
      setStats((s) => ({ ...s, discarded: s.discarded + 1 }));
      notify('Item descartado da Entrada.', 'neutral');
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleSkip = () => {
    if (busy || !currentItem) return;
    advance();
  };

  const itemProjectName = currentItem?.projectId
    ? projectById.get(currentItem.projectId) ?? null
    : null;
  const itemAreaName = currentItem?.areaIds[0]
    ? areaById.get(currentItem.areaIds[0]) ?? null
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rapid-triage-title"
      className="fixed inset-0 z-[45] flex flex-col bg-[var(--background)] text-[var(--foreground)]"
    >
      {/* Top Focus Header */}
      <header className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur-sm">
        <div className="mx-auto flex min-h-[56px] w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Inbox
              className="h-4 w-4 shrink-0 text-[var(--accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <h2
              id="rapid-triage-title"
              className="truncate font-display text-base font-semibold text-[var(--foreground)]"
            >
              Triagem rápida
            </h2>
            {!isDone && total > 0 && (
              <>
                <span aria-hidden="true" className="text-xs text-[var(--border-strong)]">
                  ·
                </span>
                <span className="font-mono-tabular whitespace-nowrap text-xs font-medium text-[var(--muted)] tabular-nums">
                  {currentIndex + 1} de {total}
                </span>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isDone && currentItem && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSkip}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                <SkipForward className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Pular</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar triagem rápida"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <X className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <div className="h-0.5 w-full bg-[var(--surface-subtle)]">
          <div
            className="h-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>

      {/* Center Single-Item Focus Stage */}
      <main className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-6 sm:px-6 sm:py-10">
        {isDone ? (
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center sm:p-8">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-ok-soft)] text-[var(--status-ok)]">
              <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <h3 className="mt-4 font-display text-2xl font-semibold text-[var(--foreground)]">
              {total === 0 ? 'Caixa de Entrada vazia' : 'Triagem concluída'}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
              {total === 0
                ? 'Não há itens pendentes aguardando decisão na Entrada.'
                : 'Todos os itens desta sessão passaram por uma decisão clara.'}
            </p>

            {total > 0 && (
              <p className="font-mono-tabular mt-4 text-xs text-[var(--muted)] tabular-nums">
                {stats.today} para hoje · {stats.scheduled} agendada
                {stats.scheduled === 1 ? '' : 's'} · {stats.note} nota
                {stats.note === 1 ? '' : 's'} · {stats.discarded} descartada
                {stats.discarded === 1 ? '' : 's'}
              </p>
            )}

            <button
              type="button"
              onClick={onClose}
              className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              Concluir
            </button>
          </div>
        ) : currentItem ? (
          <article className="w-full max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7">
            <p className="text-xs text-[var(--muted)]">
              <span className="font-mono-tabular tabular-nums">
                {formatDateTime(currentItem.createdAt)}
              </span>
              {itemAreaName ? ` · ${itemAreaName}` : ''}
              {itemProjectName ? ` · ${itemProjectName}` : ''}
              {currentItem.sourceLabel ? ` · ${currentItem.sourceLabel}` : ''}
            </p>

            <h3 className="mt-2 font-display text-xl font-semibold leading-snug text-[var(--foreground)] sm:text-2xl">
              {currentItem.title || 'Item sem título'}
            </h3>

            {currentItem.isLocked ? (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3 text-xs text-[var(--muted)]">
                <Lock className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>Conteúdo protegido pelo cofre. Você ainda pode agendar, guardar ou descartar.</span>
              </div>
            ) : (
              <>
                {currentItem.content &&
                  currentItem.content.trim() !== currentItem.title.trim() && (
                    <p className="mt-3 whitespace-pre-wrap text-base leading-relaxed text-[var(--muted)]">
                      {currentItem.content}
                    </p>
                  )}

                {currentItem.sourceUrl && isSafeUrl(currentItem.sourceUrl) && (
                  <a
                    href={currentItem.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-4 inline-flex min-h-[44px] max-w-full items-center gap-1.5 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{currentItem.sourceUrl}</span>
                  </a>
                )}

                {currentItem.attachments.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-[var(--border)] pt-3">
                    {currentItem.attachments.map((att) => {
                      const isImage =
                        att.mimeType.startsWith('image/') &&
                        att.dataUrl?.startsWith('data:image/');
                      const isAudio =
                        att.mimeType.startsWith('audio/') &&
                        att.dataUrl?.startsWith('data:audio/');
                      return (
                        <div
                          key={att.id}
                          className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2 text-[var(--muted)]">
                            {isImage ? (
                              <ImagePlus className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                            ) : isAudio ? (
                              <FileAudio className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                            ) : (
                              <Paperclip className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span className="truncate font-medium text-[var(--foreground)]">
                              {att.name}
                            </span>
                            <span className="font-mono-tabular shrink-0 text-[var(--muted-soft)] tabular-nums">
                              {formatBytes(att.sizeBytes)}
                            </span>
                          </div>
                          {isImage && att.dataUrl && (
                            <img
                              src={att.dataUrl}
                              alt={att.name}
                              className="mt-2 max-h-48 w-full rounded-lg object-contain bg-[var(--surface-subtle)]"
                            />
                          )}
                          {isAudio && att.dataUrl && (
                            <audio
                              controls
                              preload="metadata"
                              src={att.dataUrl}
                              className="mt-2 h-9 w-full"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {currentItem.tags.length > 0 && (
                  <p className="mt-4 text-xs text-[var(--muted-soft)]">
                    {currentItem.tags.map((t) => `#${t.label}`).join(' · ')}
                  </p>
                )}
              </>
            )}
          </article>
        ) : null}
      </main>

      {/* Thumb-Zone Bottom Action Dock */}
      {!isDone && currentItem && (
        <footer className="pb-safe shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="mx-auto w-full max-w-xl">
            {scheduleMode ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[var(--foreground)]">
                    Agendar tarefa para quando?
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setScheduleMode(false)}
                    className="min-h-[44px] px-2 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    Voltar
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSchedule(tomorrowYmd)}
                    className="flex min-h-[48px] items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-2.5 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                  >
                    <span>Amanhã</span>
                    <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                      {formatShortDate(tomorrowYmd)}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSchedule(nextWeekYmd)}
                    className="flex min-h-[48px] items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-2.5 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                  >
                    <span>Próxima semana</span>
                    <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                      {formatShortDate(nextWeekYmd)}
                    </span>
                  </button>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <label htmlFor="rapid-triage-date" className="sr-only">
                    Escolher data específica
                  </label>
                  <input
                    id="rapid-triage-date"
                    type="date"
                    value={customDate}
                    min={todayYmd}
                    onChange={(e) => setCustomDate(e.target.value)}
                    className="font-mono-tabular min-h-[48px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] tabular-nums sm:text-sm"
                  />
                  <button
                    type="button"
                    disabled={busy || !customDate}
                    onClick={() => void handleSchedule(customDate)}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <CalendarDays className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>Confirmar data</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDoToday()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <CheckSquare className="h-4 w-4 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                  <span className="whitespace-nowrap">Fazer Hoje</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setScheduleMode(true)}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <CalendarDays
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Agendar</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveAsNote()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <FileText
                    className="h-4 w-4 shrink-0 text-[var(--muted)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Guardar Nota</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDiscard()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--status-alert)]/35 bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--status-alert)] transition-colors hover:bg-[var(--status-alert-soft)] disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="whitespace-nowrap">Descartar</span>
                </button>
              </div>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
