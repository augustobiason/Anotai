import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  FileText,
  Loader2,
  Mic,
  Receipt,
  ShoppingCart,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { localRepo } from '../db/indexedDb';
import { useGeminiKeyStatus } from '../hooks/useGeminiKeyStatus';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import {
  loadShoppingContextForMealExport,
  sendIngredientsToShoppingList,
} from '../modules/alimentacao/services/mealSync';
import { upsertFinanceInboxItemFirestore } from '../modules/financeiro/services/firestoreSync';
import { resolveCoupleSpaceForShopping } from '../modules/financeiro/services/shoppingSync';
import {
  isGeminiKeyConfigError,
  requestAiParseVoiceCapture,
  type VoiceCapturedItem,
  type VoiceCapturedKind,
} from '../services/aiClient';
import type { FinanceInboxItem, TagItem } from '../types/anotai';
import { createId, formatShortDate, toYmd } from '../utils/format';
import { SANDBOX_TEST_UID } from '../utils/rbac';
import { formatVoiceTimer } from '../utils/speech';
import { MissingGeminiKeyNotice } from './MissingGeminiKeyNotice';

interface EditableVoiceItem extends VoiceCapturedItem {
  localId: string;
  selected: boolean;
}

const KIND_META: Record<
  VoiceCapturedKind,
  { label: string; destination: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }
> = {
  tarefa: { label: 'Tarefa', destination: 'Tarefas', icon: CheckSquare },
  compra: { label: 'Compra', destination: 'Lista de Compras', icon: ShoppingCart },
  gasto: { label: 'Gasto', destination: 'Painel Financeiro', icon: Receipt },
  nota: { label: 'Nota', destination: 'Notas', icon: FileText },
};

function formatBrl(val: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

interface VoiceCapturePanelProps {
  onDistributed: () => void;
  onCancel: () => void;
}

export const VoiceCapturePanel: React.FC<VoiceCapturePanelProps> = ({
  onDistributed,
  onCancel,
}) => {
  const { user, userProfile, isTestMode } = useAuth();
  const { createRecord, openAiSettings, notify } = useAnotai();
  const geminiKey = useGeminiKeyStatus(user?.uid);
  const currentUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || '';
  const displayName =
    userProfile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'Você';
  const todayYmd = useMemo(() => toYmd(), []);
  const weekdayLabel = useMemo(
    () =>
      new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(new Date()),
    []
  );

  const [analyzing, setAnalyzing] = useState(false);
  const [distributing, setDistributing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [items, setItems] = useState<EditableVoiceItem[]>([]);
  const [aiError, setAiError] = useState('');
  const [missingKey, setMissingKey] = useState(false);

  const processAudio = async (audio: { base64: string; mimeType: string }) => {
    setAnalyzing(true);
    setAiError('');
    setMissingKey(false);
    try {
      const result = await requestAiParseVoiceCapture({
        audioBase64: audio.base64,
        mimeType: audio.mimeType,
        todayYmd,
        weekdayLabel,
      });
      setTranscript(result.transcript);
      setItems(
        result.items.map((it) => ({
          ...it,
          localId: createId('vitem'),
          selected: true,
        }))
      );
    } catch (err) {
      setMissingKey(isGeminiKeyConfigError(err));
      setAiError(
        err instanceof Error
          ? err.message
          : 'Não foi possível processar o áudio com o Gemini.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const recorder = useVoiceRecorder({
    maxDurationSec: 90,
    onMaxDurationReached: (audio) => {
      void processAudio(audio);
    },
  });

  const handleStart = async () => {
    setAiError('');
    setMissingKey(false);
    setTranscript('');
    setItems([]);
    await recorder.startRecording();
  };

  const handleStopAndAnalyze = async () => {
    const audio = await recorder.stopRecording();
    if (!audio) return;
    await processAudio(audio);
  };

  const updateItem = (localId: string, patch: Partial<EditableVoiceItem>) => {
    setItems((prev) =>
      prev.map((it) => (it.localId === localId ? { ...it, ...patch } : it))
    );
  };

  const removeItem = (localId: string) => {
    setItems((prev) => prev.filter((it) => it.localId !== localId));
  };

  const selectedItems = items.filter((it) => it.selected && it.title.trim().length > 0);

  const handleDistribute = async () => {
    if (selectedItems.length === 0 || distributing) return;
    setDistributing(true);
    try {
      const counts = { tarefa: 0, compra: 0, gasto: 0, nota: 0 };
      const shoppingNames: string[] = [];

      for (const item of selectedItems) {
        const cleanTitle = item.title.trim();
        if (!cleanTitle) continue;

        if (item.kind === 'compra') {
          shoppingNames.push(cleanTitle);
          counts.compra += 1;
          continue;
        }

        if (item.kind === 'gasto') {
          const amount =
            typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount > 0
              ? Math.round(item.amount * 100) / 100
              : null;
          if (amount) {
            const txDate = item.scheduledDate || todayYmd;
            const nowIso = new Date().toISOString();
            const storageUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || SANDBOX_TEST_UID;
            const linkedTags: TagItem[] = [
              { label: 'gasto-rapido', dimension: 'origem' },
              { label: 'voz', dimension: 'origem' },
            ];
            const linkedRecord = await createRecord({
              recordType: 'entrada',
              title: `${cleanTitle} · ${formatBrl(amount)}`,
              content:
                item.content ||
                `Gasto capturado por voz enviado à Caixa de Entrada Financeira (${txDate}).`,
              privacyLevel: 'pessoal',
              scheduledDate: txDate,
              tags: linkedTags,
            });
            const inboxItem: FinanceInboxItem = {
              id: createId('finbox'),
              ownerUid: storageUid,
              amount,
              description: cleanTitle,
              txDate,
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
                // kept in local IndexedDB queue
              });
            }
            counts.gasto += 1;
            continue;
          }
          // Fallback to nota if gasto has no positive amount
          await createRecord({
            recordType: 'nota',
            title: cleanTitle,
            content: item.content || transcript,
            privacyLevel: 'pessoal',
          });
          counts.nota += 1;
          continue;
        }

        if (item.kind === 'tarefa') {
          await createRecord({
            recordType: 'tarefa',
            title: cleanTitle,
            content: item.content || '',
            privacyLevel: 'pessoal',
            isFlexible: !item.scheduledTime,
            scheduledDate: item.scheduledDate || todayYmd,
            scheduledTime: item.scheduledTime || null,
          });
          counts.tarefa += 1;
          continue;
        }

        await createRecord({
          recordType: 'nota',
          title: cleanTitle,
          content: item.content || transcript,
          privacyLevel: 'pessoal',
        });
        counts.nota += 1;
      }

      if (shoppingNames.length > 0 && currentUid) {
        const ctx = await loadShoppingContextForMealExport(currentUid, isTestMode);
        const category = ctx.categories[0];
        if (category) {
          const coupleId = isTestMode
            ? ''
            : await resolveCoupleSpaceForShopping(currentUid, null, false).catch(() => '');
          await sendIngredientsToShoppingList({
            uid: currentUid,
            displayName,
            isTestMode,
            coupleId: coupleId || '',
            category,
            ingredientNames: shoppingNames,
          });
        }
      }

      const parts: string[] = [];
      if (counts.tarefa > 0) parts.push(`${counts.tarefa} ${counts.tarefa === 1 ? 'tarefa' : 'tarefas'}`);
      if (counts.compra > 0) parts.push(`${counts.compra} ${counts.compra === 1 ? 'compra' : 'compras'}`);
      if (counts.gasto > 0) parts.push(`${counts.gasto} ${counts.gasto === 1 ? 'gasto' : 'gastos'}`);
      if (counts.nota > 0) parts.push(`${counts.nota} ${counts.nota === 1 ? 'nota' : 'notas'}`);

      notify(
        parts.length > 0
          ? `Distribuído por voz: ${parts.join(', ')}.`
          : 'Nenhum item selecionado.',
        'ok'
      );
      onDistributed();
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Não foi possível distribuir os itens capturados.'
      );
    } finally {
      setDistributing(false);
    }
  };

  if (!geminiKey.configured) {
    return (
      <div className="mt-4 space-y-3">
        <MissingGeminiKeyNotice
          title="Chave Gemini necessária para voz"
          message="Cadastre sua chave BYOK da API Gemini em Configurações → Inteligência Artificial para transcrever e distribuir seus áudios."
          onConfigure={() => {
            onCancel();
            openAiSettings();
          }}
          compact
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 text-xs font-medium text-[var(--foreground)]"
          >
            Voltar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {/* Idle / Recording / Analyzing Box */}
      {items.length === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/60 px-4 py-6 text-center">
          <div className="relative flex h-20 w-20 items-center justify-center">
            {recorder.isRecording && (
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-[var(--accent)]/25 motion-safe:animate-ping"
              />
            )}
            <button
              type="button"
              disabled={analyzing || !recorder.supported}
              onClick={() => {
                if (recorder.isRecording) {
                  void handleStopAndAnalyze();
                } else {
                  void handleStart();
                }
              }}
              aria-label={recorder.isRecording ? 'Parar gravação e analisar' : 'Iniciar gravação de voz'}
              className={`relative z-10 flex h-16 w-16 items-center justify-center rounded-full shadow-sm transition-colors disabled:opacity-50 ${
                recorder.isRecording
                  ? 'bg-[var(--status-alert)] text-white hover:opacity-90'
                  : 'bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              {analyzing ? (
                <Loader2 className="h-6 w-6 motion-safe:animate-spin" strokeWidth={1.9} />
              ) : recorder.isRecording ? (
                <Square className="h-5 w-5 fill-current" strokeWidth={1.9} />
              ) : (
                <Mic className="h-6 w-6" strokeWidth={1.9} />
              )}
            </button>
          </div>

          <div className="space-y-1">
            {analyzing ? (
              <>
                <p className="text-sm font-semibold text-[var(--foreground)]">
                  Analisando seu áudio...
                </p>
                <p className="text-xs text-[var(--muted)]">
                  Separando tarefas, compras, gastos e notas com o Gemini.
                </p>
              </>
            ) : recorder.isRecording ? (
              <>
                <p className="font-mono-tabular text-2xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                  {formatVoiceTimer(recorder.elapsedSec)}
                </p>
                <p className="text-xs text-[var(--muted)]">
                  Ouvindo... toque no botão vermelho para parar e distribuir.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-[var(--foreground)]">
                  Captura rápida por voz
                </p>
                <p className="mx-auto max-w-sm text-xs leading-relaxed text-[var(--muted)]">
                  Fale naturalmente, ex.: &ldquo;Pagar condomínio amanhã, comprar café e gastei 45 reais no almoço&rdquo;.
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {recorder.isRecording && (
              <>
                <button
                  type="button"
                  onClick={recorder.cancelRecording}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Cancelar</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleStopAndAnalyze()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>Parar e analisar</span>
                </button>
              </>
            )}
            {!recorder.isRecording && !analyzing && (
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                Voltar ao texto
              </button>
            )}
          </div>
        </div>
      )}

      {/* Errors */}
      {(recorder.error || aiError) && (
        missingKey ? (
          <MissingGeminiKeyNotice
            message={aiError}
            onConfigure={() => {
              onCancel();
              openAiSettings();
            }}
            compact
          />
        ) : (
          <div
            role="alert"
            className="rounded-lg border border-[var(--status-alert)]/40 bg-[var(--status-alert-soft)] px-3.5 py-2.5 text-xs text-[var(--status-alert)]"
          >
            {recorder.error || aiError}
          </div>
        )
      )}

      {/* Confirmation Card with Extracted Items */}
      {items.length > 0 && (
        <div className="space-y-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3.5">
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                Transcrição & Distribuição
              </p>
              {transcript && (
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                  &ldquo;{transcript}&rdquo;
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleStart()}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              <Mic className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Regravar</span>
            </button>
          </div>

          <ul className="space-y-2">
            {items.map((item) => {
              const meta = KIND_META[item.kind];
              const Icon = meta.icon;
              return (
                <li
                  key={item.localId}
                  className={`rounded-lg border p-2.5 transition-colors ${
                    item.selected
                      ? 'border-[var(--border-strong)] bg-[var(--background)]'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)]/50 opacity-60'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={item.selected}
                      aria-label={`Selecionar ${item.title}`}
                      onClick={() => updateItem(item.localId, { selected: !item.selected })}
                      className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                        item.selected
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                          : 'border-[var(--border-strong)] bg-[var(--surface)]'
                      }`}
                    >
                      {item.selected && <Check className="h-3 w-3" strokeWidth={2.5} />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                          <Icon className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.8} />
                          <select
                            value={item.kind}
                            onChange={(e) =>
                              updateItem(item.localId, {
                                kind: e.target.value as VoiceCapturedKind,
                              })
                            }
                            aria-label="Destino do item"
                            className="bg-transparent text-[16px] font-medium text-[var(--foreground)] focus:outline-none sm:text-[11px]"
                          >
                            <option value="tarefa">Tarefa</option>
                            <option value="compra">Lista de Compras</option>
                            <option value="gasto">Gasto Financeiro</option>
                            <option value="nota">Nota</option>
                          </select>
                        </span>

                        {item.kind === 'tarefa' && item.scheduledDate && (
                          <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                            {formatShortDate(item.scheduledDate)}
                            {item.scheduledTime ? ` · ${item.scheduledTime}` : ''}
                          </span>
                        )}

                        {item.kind === 'gasto' && item.amount && item.amount > 0 && (
                          <span className="font-mono-tabular rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                            {formatBrl(item.amount)}
                          </span>
                        )}
                      </div>

                      <input
                        type="text"
                        value={item.title}
                        onChange={(e) => updateItem(item.localId, { title: e.target.value })}
                        className="min-h-[40px] w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[16px] text-[var(--foreground)] sm:text-xs"
                        aria-label="Título do item"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => removeItem(item.localId)}
                      aria-label={`Remover ${item.title}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-col-reverse gap-2 border-t border-[var(--border)] pt-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancel}
              disabled={distributing}
              className="min-h-[44px] rounded-lg border border-[var(--border)] px-4 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] sm:min-h-[40px]"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={selectedItems.length === 0 || distributing}
              onClick={() => void handleDistribute()}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:min-h-[40px]"
            >
              {distributing ? (
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" strokeWidth={2} />
              ) : (
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              <span>
                {distributing
                  ? 'Distribuindo...'
                  : `Confirmar e distribuir (${selectedItems.length})`}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
