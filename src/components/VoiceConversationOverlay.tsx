import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Loader2,
  Mic,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { localRepo } from '../db/indexedDb';
import { useGeminiKeyStatus } from '../hooks/useGeminiKeyStatus';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { FinanceIdbStore } from '../modules/financeiro/storage/idbStore';
import {
  isGeminiKeyConfigError,
  requestAiVoiceConversationTurn,
  type AiChatTurn,
} from '../services/aiClient';
import type { KnowledgeRecord } from '../types/anotai';
import { sanitizeRecordForAiPayload } from '../utils/aiPrivacy';
import { isHabitScheduledOnYmd, isTaskRecordType } from '../utils/domain';
import { toYmd } from '../utils/format';
import { SANDBOX_TEST_UID } from '../utils/rbac';
import {
  formatVoiceTimer,
  isSpeechSynthesisSupported,
  speakPtBr,
  stopSpeaking,
} from '../utils/speech';
import { MissingGeminiKeyNotice } from './MissingGeminiKeyNotice';

type VoicePhase = 'idle' | 'listening' | 'thinking' | 'speaking';

interface VoiceConversationOverlayProps {
  open: boolean;
  onClose: () => void;
  scopeLabel: string;
  eligibleRecords: KnowledgeRecord[];
  initialHistory: AiChatTurn[];
  onTurnComplete: (userText: string, assistantText: string) => void;
}

export const VoiceConversationOverlay: React.FC<VoiceConversationOverlayProps> = ({
  open,
  onClose,
  scopeLabel,
  eligibleRecords,
  initialHistory,
  onTurnComplete,
}) => {
  const { user, isTestMode } = useAuth();
  const { projects, habits, habitLogs, openAiSettings, isOnline } = useAnotai();
  const geminiKey = useGeminiKeyStatus(user?.uid);
  const currentUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || '';
  const todayYmd = useMemo(() => toYmd(), []);

  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [muted, setMuted] = useState(false);
  const [lastUserText, setLastUserText] = useState('');
  const [lastAssistantText, setLastAssistantText] = useState('');
  const [error, setError] = useState('');
  const [missingKey, setMissingKey] = useState(false);

  const historyRef = useRef<AiChatTurn[]>(initialHistory);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    historyRef.current = initialHistory;
  }, [initialHistory]);

  const loadFinanceSummarySafe = async () => {
    if (!currentUid) return null;
    try {
      const monthPrefix = todayYmd.slice(0, 7);
      const inboxItems = await localRepo.loadFinanceInbox(currentUid);
      const pendingInbox = inboxItems.filter((i) => i.status === 'pending');
      const pendingInboxTotal = pendingInbox.reduce((acc, i) => acc + (Number(i.amount) || 0), 0);

      let income = 0;
      let expenses = 0;
      let recentExpenses: Array<{ desc: string; amount: number; date: string }> = [];

      const store = new FinanceIdbStore(currentUid, isTestMode);
      try {
        await store.open();
        const loaded = await store.loadAll();
        const monthTxs = loaded.transactions.filter(
          (tx) => !tx.ign && String(tx.date || '').startsWith(monthPrefix)
        );
        for (const tx of monthTxs) {
          const rawVal = Number(tx.val || 0);
          if (rawVal > 0) income += rawVal;
          else if (rawVal < 0) expenses += Math.abs(rawVal);
        }
        recentExpenses = monthTxs
          .filter((tx) => Number(tx.val || 0) < 0)
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
          .slice(0, 6)
          .map((tx) => ({
            desc: String(tx.desc || 'Despesa'),
            amount: Math.round(Math.abs(Number(tx.val || 0)) * 100) / 100,
            date: String(tx.date || ''),
          }));
      } finally {
        store.close();
      }

      const monthLabel = new Intl.DateTimeFormat('pt-BR', {
        month: 'long',
        year: 'numeric',
      }).format(new Date());

      return {
        monthLabel,
        income: Math.round(income * 100) / 100,
        expenses: Math.round(expenses * 100) / 100,
        pendingInboxCount: pendingInbox.length,
        pendingInboxTotal: Math.round(pendingInboxTotal * 100) / 100,
        recentExpenses,
      };
    } catch {
      return null;
    }
  };

  const handleAudioTurn = async (audio: { base64: string; mimeType: string }) => {
    setError('');
    setMissingKey(false);

    if (!geminiKey.configured) {
      setMissingKey(true);
      setError('Configure sua chave da API Gemini em Configurações → Inteligência Artificial.');
      setPhase('idle');
      return;
    }
    if (!isOnline) {
      setError('Você está offline. Reconecte-se para conversar por voz com o Gemini.');
      setPhase('idle');
      return;
    }

    setPhase('thinking');
    try {
      const tasksToday = eligibleRecords
        .filter(
          (r) =>
            !r.deletedAt &&
            isTaskRecordType(r.recordType) &&
            r.status !== 'arquivado' &&
            (r.scheduledDate === todayYmd || r.status === 'ativo')
        )
        .slice(0, 20)
        .map((r) => ({
          title: r.title,
          time: r.scheduledTime || null,
          status: r.status,
        }));

      const doneHabitIdsToday = new Set(
        habitLogs
          .filter((l) => !l.deletedAt && l.date === todayYmd)
          .map((l) => l.habitId)
      );

      const habitsToday = habits
        .filter((h) => !h.deletedAt && !h.archived && !h.paused && isHabitScheduledOnYmd(h, todayYmd))
        .slice(0, 15)
        .map((h) => ({
          name: h.name,
          done: doneHabitIdsToday.has(h.id),
        }));

      const activeProjects = projects
        .filter((p) => !p.deletedAt && p.status !== 'arquivado')
        .slice(0, 15)
        .map((p) => ({
          name: p.name,
          status: p.status,
          nextAction: p.nextAction || undefined,
        }));

      const financeSummary = await loadFinanceSummarySafe();
      const sanitizedNotes = eligibleRecords
        .slice(0, 35)
        .map((r) => sanitizeRecordForAiPayload(r, 400));

      const result = await requestAiVoiceConversationTurn({
        audioBase64: audio.base64,
        mimeType: audio.mimeType,
        todayYmd,
        history: historyRef.current.slice(-10),
        contextSummary: {
          scopeLabel,
          tasksToday,
          habitsToday,
          projects: activeProjects,
          financeSummary,
          notes: sanitizedNotes,
        },
      });

      setLastUserText(result.transcript);
      setLastAssistantText(result.reply);
      historyRef.current = [
        ...historyRef.current,
        { role: 'user', text: result.transcript },
        { role: 'assistant', text: result.reply },
      ];
      onTurnComplete(result.transcript, result.reply);

      if (!mutedRef.current && isSpeechSynthesisSupported()) {
        setPhase('speaking');
        const started = speakPtBr(result.reply, {
          onEnd: () => setPhase('idle'),
          onError: () => setPhase('idle'),
        });
        if (!started) setPhase('idle');
      } else {
        setPhase('idle');
      }
    } catch (err) {
      setMissingKey(isGeminiKeyConfigError(err));
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a resposta por voz agora.'
      );
      setPhase('idle');
    }
  };

  const {
    isRecording,
    elapsedSec,
    error: recorderError,
    supported: recorderSupported,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useVoiceRecorder({
    maxDurationSec: 60,
    onMaxDurationReached: (audio) => {
      void handleAudioTurn(audio);
    },
  });

  useEffect(() => {
    if (!open) {
      cancelRecording();
      stopSpeaking();
      setPhase('idle');
    }
  }, [open, cancelRecording]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelRecording();
        stopSpeaking();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, cancelRecording]);

  useEffect(() => {
    if (muted) {
      stopSpeaking();
      if (phase === 'speaking') setPhase('idle');
    }
  }, [muted, phase]);

  if (!open) return null;

  const handlePrimaryTap = async () => {
    setError('');
    if (phase === 'speaking') {
      stopSpeaking();
      setPhase('idle');
      return;
    }
    if (phase === 'thinking') return;
    if (phase === 'listening' || isRecording) {
      const audio = await stopRecording();
      if (audio) {
        await handleAudioTurn(audio);
      } else {
        setPhase('idle');
      }
      return;
    }
    const ok = await startRecording();
    if (ok) setPhase('listening');
  };

  const handleClose = () => {
    cancelRecording();
    stopSpeaking();
    setPhase('idle');
    onClose();
  };

  const statusLabel =
    phase === 'listening'
      ? `Ouvindo · ${formatVoiceTimer(elapsedSec)}`
      : phase === 'thinking'
        ? 'Pensando...'
        : phase === 'speaking'
          ? 'Falando...'
          : 'Toque para falar';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modo Conversa por Voz"
      className="fixed inset-0 z-[60] flex flex-col justify-between bg-[var(--background)] px-6 py-6 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] pt-[calc(1.5rem+env(safe-area-inset-top,0px))] text-[var(--foreground)]"
    >
      {/* Top Bar */}
      <header className="mx-auto flex w-full max-w-xl items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
            Modo Conversa
          </p>
          <p className="truncate text-xs text-[var(--muted)]">{scopeLabel}</p>
        </div>

        <button
          type="button"
          onClick={handleClose}
          aria-label="Fechar modo conversa"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
        >
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>
      </header>

      {/* Central Pulsing Orb & Live Captions */}
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-8 text-center">
        <div className="relative flex h-44 w-44 items-center justify-center">
          {(phase === 'listening' || phase === 'speaking') && (
            <>
              <span
                aria-hidden="true"
                className={`absolute inset-0 rounded-full motion-safe:animate-ping ${
                  phase === 'listening'
                    ? 'bg-[var(--accent)]/20'
                    : 'bg-[var(--status-ok)]/20'
                }`}
              />
              <span
                aria-hidden="true"
                className={`absolute inset-5 rounded-full motion-safe:animate-pulse ${
                  phase === 'listening'
                    ? 'bg-[var(--accent)]/25'
                    : 'bg-[var(--status-ok)]/25'
                }`}
              />
            </>
          )}
          {phase === 'thinking' && (
            <span
              aria-hidden="true"
              className="absolute inset-4 rounded-full border-2 border-[var(--accent)]/30 border-t-[var(--accent)] motion-safe:animate-spin"
            />
          )}

          <button
            type="button"
            disabled={phase === 'thinking' || !geminiKey.configured || (!recorderSupported && phase !== 'speaking')}
            onClick={() => void handlePrimaryTap()}
            aria-label={statusLabel}
            className={`relative z-10 flex h-28 w-28 items-center justify-center rounded-full border shadow-lg transition-colors disabled:opacity-60 ${
              phase === 'listening'
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                : phase === 'speaking'
                  ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                  : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground)] hover:border-[var(--accent)]'
            }`}
          >
            {phase === 'thinking' ? (
              <Loader2 className="h-9 w-9 text-[var(--accent)] motion-safe:animate-spin" strokeWidth={1.75} />
            ) : phase === 'listening' ? (
              <Square className="h-8 w-8 fill-current" strokeWidth={1.75} />
            ) : phase === 'speaking' ? (
              <Volume2 className="h-9 w-9" strokeWidth={1.75} />
            ) : (
              <Mic className="h-9 w-9 text-[var(--accent)]" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <div className="space-y-3">
          <p className="font-mono-tabular text-sm font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
            {statusLabel}
          </p>

          {!geminiKey.configured && (
            <MissingGeminiKeyNotice
              title="Chave Gemini necessária"
              message="Configure sua chave BYOK em Configurações → Inteligência Artificial para conversar por voz."
              onConfigure={() => {
                handleClose();
                openAiSettings();
              }}
              compact
            />
          )}

          {(error || recorderError) &&
            (missingKey ? (
              <MissingGeminiKeyNotice
                message={error}
                onConfigure={() => {
                  handleClose();
                  openAiSettings();
                }}
                compact
              />
            ) : (
              <p
                role="alert"
                className="rounded-xl border border-[var(--status-alert)]/40 bg-[var(--status-alert-soft)] px-4 py-2.5 text-xs text-[var(--status-alert)]"
              >
                {error || recorderError}
              </p>
            ))}

          {lastUserText && (
            <p className="text-xs italic leading-relaxed text-[var(--muted)]">
              &ldquo;{lastUserText}&rdquo;
            </p>
          )}
          {lastAssistantText && (
            <p className="max-h-40 overflow-y-auto px-2 text-base leading-relaxed text-[var(--foreground)]">
              {lastAssistantText}
            </p>
          )}
          {!recorderSupported && geminiKey.configured && (
            <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs text-[var(--muted)]">
              Gravação de áudio não suportada neste navegador.
            </p>
          )}
          {!lastUserText && !lastAssistantText && !error && !recorderError && geminiKey.configured && recorderSupported && (
            <p className="mx-auto max-w-sm text-sm leading-relaxed text-[var(--muted)]">
              Pergunte sobre suas tarefas de hoje, projetos ativos, hábitos ou resumo financeiro.
            </p>
          )}
        </div>
      </main>

      {/* Bottom Action Bar */}
      <footer className="mx-auto flex w-full max-w-sm items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-pressed={muted}
          aria-label={muted ? 'Ativar voz da resposta' : 'Mutar voz da resposta'}
          className={`flex h-12 w-12 items-center justify-center rounded-full border transition-colors ${
            muted
              ? 'border-[var(--status-alert)] bg-[var(--status-alert-soft)] text-[var(--status-alert)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
          }`}
        >
          {muted ? (
            <VolumeX className="h-5 w-5" strokeWidth={1.75} />
          ) : (
            <Volume2 className="h-5 w-5" strokeWidth={1.75} />
          )}
        </button>

        <button
          type="button"
          disabled={phase === 'thinking' || !geminiKey.configured || (!recorderSupported && phase !== 'speaking')}
          onClick={() => void handlePrimaryTap()}
          className={`inline-flex min-h-[52px] min-w-[168px] items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold transition-colors disabled:opacity-50 ${
            phase === 'listening'
              ? 'bg-[var(--status-alert)] text-white hover:opacity-90'
              : phase === 'speaking'
                ? 'border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                : 'bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]'
          }`}
        >
          {phase === 'listening' ? (
            <>
              <Square className="h-4 w-4 fill-current" strokeWidth={1.75} />
              <span>Enviar áudio</span>
            </>
          ) : phase === 'speaking' ? (
            <>
              <Square className="h-4 w-4 fill-current" strokeWidth={1.75} />
              <span>Interromper fala</span>
            </>
          ) : phase === 'thinking' ? (
            <>
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" strokeWidth={2} />
              <span>Pensando...</span>
            </>
          ) : (
            <>
              <Mic className="h-4 w-4" strokeWidth={1.9} />
              <span>Falar agora</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleClose}
          aria-label="Encerrar conversa"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
        >
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>
      </footer>
    </div>
  );
};
