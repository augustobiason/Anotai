import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Target,
} from 'lucide-react';
import { useAnotai } from '../context/AnotaiContext';
import { buildFocusTaskQueue, formatTimerClock } from '../utils/focusTriage';
import { formatShortDate, toYmd } from '../utils/format';

interface FocusNowOverlayProps {
  open: boolean;
  onExit: () => void;
}

const DEFAULT_FOCUS_SECONDS = 25 * 60;
const RING_RADIUS = 84;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function FocusNowOverlay({ open, onExit }: FocusNowOverlayProps) {
  const { records, projects, updateRecord, notify } = useAnotai();
  const todayYmd = useMemo(() => toYmd(), []);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Timer state
  const [durationSec, setDurationSec] = useState(DEFAULT_FOCUS_SECONDS);
  const [remainingSec, setRemainingSec] = useState(DEFAULT_FOCUS_SECONDS);
  const [isRunning, setIsRunning] = useState(false);
  const [cycleFinished, setCycleFinished] = useState(false);
  const endsAtMsRef = useRef<number | null>(null);

  const focusQueue = useMemo(
    () => buildFocusTaskQueue(records, todayYmd),
    [records, todayYmd]
  );

  const visibleQueue = useMemo(
    () => focusQueue.filter((t) => !skippedIds.includes(t.id)),
    [focusQueue, skippedIds]
  );

  const currentTask = visibleQueue[0] ?? null;

  useEffect(() => {
    if (!open) {
      setIsRunning(false);
      endsAtMsRef.current = null;
      return;
    }
    setSkippedIds([]);
    setCycleFinished(false);
  }, [open]);

  useEffect(() => {
    if (!open || !isRunning) return;
    if (endsAtMsRef.current === null) {
      endsAtMsRef.current = Date.now() + remainingSec * 1000;
    }
    const tick = () => {
      if (endsAtMsRef.current === null) return;
      const diffSec = Math.max(0, Math.ceil((endsAtMsRef.current - Date.now()) / 1000));
      setRemainingSec(diffSec);
      if (diffSec <= 0) {
        endsAtMsRef.current = null;
        setIsRunning(false);
        setCycleFinished(true);
        notify('Ciclo de foco concluído.', 'ok');
      }
    };
    tick();
    const timerId = window.setInterval(tick, 250);
    return () => window.clearInterval(timerId);
  }, [open, isRunning, remainingSec, notify]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onExit]);

  if (!open) return null;

  const startPreset = (minutes: 15 | 25) => {
    const secs = minutes * 60;
    setDurationSec(secs);
    setRemainingSec(secs);
    setCycleFinished(false);
    endsAtMsRef.current = Date.now() + secs * 1000;
    setIsRunning(true);
  };

  const handleTogglePause = () => {
    if (isRunning) {
      if (endsAtMsRef.current !== null) {
        const left = Math.max(0, Math.ceil((endsAtMsRef.current - Date.now()) / 1000));
        setRemainingSec(left);
      }
      endsAtMsRef.current = null;
      setIsRunning(false);
    } else {
      const base = remainingSec > 0 ? remainingSec : durationSec;
      setRemainingSec(base);
      setCycleFinished(false);
      endsAtMsRef.current = Date.now() + base * 1000;
      setIsRunning(true);
    }
  };

  const handleResetTimer = () => {
    endsAtMsRef.current = null;
    setIsRunning(false);
    setCycleFinished(false);
    setRemainingSec(durationSec);
  };

  const handleCompleteTask = async () => {
    if (!currentTask || busy) return;
    setBusy(true);
    try {
      await updateRecord(
        currentTask.id,
        { status: 'concluido' },
        'Concluída no modo Foco Agora'
      );
      notify('Tarefa concluída.', 'ok');
    } finally {
      setBusy(false);
    }
  };

  const handleSkipTask = () => {
    if (!currentTask || busy) return;
    setSkippedIds((prev) => (prev.includes(currentTask.id) ? prev : [...prev, currentTask.id]));
  };

  const progressRatio =
    durationSec > 0 ? Math.max(0, Math.min(1, remainingSec / durationSec)) : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressRatio);

  const taskProjectName = currentTask?.projectId
    ? projectById.get(currentTask.projectId) ?? null
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="focus-now-heading"
      className="fixed inset-0 z-[45] flex flex-col overflow-y-auto bg-[var(--background)] text-[var(--foreground)]"
    >
      {/* Minimal Top Bar */}
      <header className="shrink-0 px-4 pt-4 sm:px-6 sm:pt-5">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <Target className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
            <span id="focus-now-heading">Foco Agora</span>
          </div>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Sair do modo foco</span>
          </button>
        </div>
      </header>

      {/* Single-Task + Minimalist Timer Stage */}
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-5 py-8 text-center">
        {focusQueue.length === 0 ? (
          <div className="space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-ok-soft)] text-[var(--status-ok)]">
              <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl font-semibold text-[var(--foreground)]">
              Nenhuma tarefa pendente
            </h2>
            <p className="text-sm leading-relaxed text-[var(--muted)]">
              Sua fila de tarefas está limpa no momento.
            </p>
            <button
              type="button"
              onClick={onExit}
              className="mt-2 inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              Sair do modo foco
            </button>
          </div>
        ) : !currentTask ? (
          <div className="space-y-4">
            <h2 className="font-display text-2xl font-semibold text-[var(--foreground)]">
              Você pulou todas as tarefas desta fila
            </h2>
            <p className="text-sm text-[var(--muted)]">
              Quer rever desde a primeira prioridade ou sair do modo foco?
            </p>
            <div className="flex flex-col items-center gap-2 pt-2 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={() => setSkippedIds([])}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                <span>Recomeçar fila</span>
              </button>
              <button
                type="button"
                onClick={onExit}
                className="inline-flex min-h-[44px] items-center justify-center px-4 text-sm font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                Sair do modo foco
              </button>
            </div>
          </div>
        ) : (
          <div className="flex w-full flex-col items-center">
            {/* Quiet Priority Context */}
            <p className="text-xs text-[var(--muted)]">
              <span>Próxima prioridade</span>
              {currentTask.scheduledTime ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono-tabular tabular-nums">
                    {currentTask.scheduledTime}
                  </span>
                </>
              ) : currentTask.scheduledDate ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono-tabular tabular-nums">
                    {currentTask.scheduledDate === todayYmd
                      ? 'Hoje'
                      : formatShortDate(currentTask.scheduledDate)}
                  </span>
                </>
              ) : null}
              {taskProjectName ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{taskProjectName}</span>
                </>
              ) : null}
            </p>

            {/* Primary Focus Task */}
            <h2 className="mt-2.5 max-w-lg text-balance font-display text-2xl font-semibold leading-snug tracking-tight text-[var(--foreground)] sm:text-3xl">
              {currentTask.title}
            </h2>

            {currentTask.content &&
              currentTask.content.trim() !== currentTask.title.trim() && (
                <p className="mt-3 max-w-md line-clamp-3 text-sm leading-relaxed text-[var(--muted)]">
                  {currentTask.content}
                </p>
              )}

            {/* Minimalist Visual Timer */}
            <div className="mt-8 flex flex-col items-center">
              <div className="relative flex h-48 w-48 items-center justify-center sm:h-52 sm:w-52">
                <svg
                  viewBox="0 0 192 192"
                  className="h-full w-full -rotate-90"
                  aria-hidden="true"
                >
                  <circle
                    cx="96"
                    cy="96"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="var(--border)"
                    strokeWidth="4"
                  />
                  <circle
                    cx="96"
                    cy="96"
                    r={RING_RADIUS}
                    fill="none"
                    stroke={cycleFinished ? 'var(--status-ok)' : 'var(--accent)'}
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={strokeDashoffset}
                    className="transition-[stroke-dashoffset] duration-300 ease-linear"
                  />
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span
                    aria-live="off"
                    className="font-mono-tabular text-4xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums sm:text-5xl"
                  >
                    {formatTimerClock(remainingSec)}
                  </span>
                  <span className="mt-1.5 text-[11px] text-[var(--muted)]">
                    {cycleFinished
                      ? 'Tempo concluído'
                      : isRunning
                        ? 'Em andamento'
                        : remainingSec < durationSec
                          ? 'Pausado'
                          : 'Pronto para iniciar'}
                  </span>
                </div>
              </div>

              {/* Quick Start Presets + Pause/Reset */}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => startPreset(15)}
                  className={`font-mono-tabular min-h-[44px] min-w-[80px] rounded-xl border px-3.5 py-2 text-xs font-medium tabular-nums transition-colors ${
                    durationSec === 15 * 60 && (isRunning || remainingSec < durationSec)
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  15 min
                </button>
                <button
                  type="button"
                  onClick={() => startPreset(25)}
                  className={`font-mono-tabular min-h-[44px] min-w-[80px] rounded-xl border px-3.5 py-2 text-xs font-medium tabular-nums transition-colors ${
                    durationSec === 25 * 60 && (isRunning || remainingSec < durationSec)
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  25 min
                </button>
                <button
                  type="button"
                  onClick={handleTogglePause}
                  aria-label={isRunning ? 'Pausar cronômetro' : 'Iniciar cronômetro'}
                  className="inline-flex min-h-[44px] min-w-[96px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  {isRunning ? (
                    <>
                      <Pause className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
                      <span>Pausar</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
                      <span>{remainingSec < durationSec && remainingSec > 0 ? 'Continuar' : 'Iniciar'}</span>
                    </>
                  )}
                </button>
                {(remainingSec !== durationSec || cycleFinished) && (
                  <button
                    type="button"
                    onClick={handleResetTimer}
                    aria-label="Reiniciar cronômetro"
                    title="Reiniciar cronômetro"
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                  >
                    <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>

            {/* Primary & Secondary Task Controls */}
            <div className="mt-8 flex w-full max-w-xs flex-col items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCompleteTask()}
                className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>Concluir tarefa</span>
              </button>

              {focusQueue.length > 1 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSkipTask}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-50"
                >
                  <SkipForward className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Pular para a próxima</span>
                </button>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
