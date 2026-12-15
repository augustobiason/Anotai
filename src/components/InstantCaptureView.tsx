import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { ArrowRight, CheckCircle2, Inbox, ListTodo, Send } from 'lucide-react';
import { auth, authPersistenceReady, FIREBASE_CONFIGURED } from '../lib/firebase';
import { localRepo } from '../db/indexedDb';
import type { KnowledgeRecord, SyncQueueItem } from '../types/anotai';
import { deriveTitleFromCapture } from '../utils/domain';
import { createId } from '../utils/format';
import { isSandboxSessionActive, SANDBOX_TEST_UID } from '../utils/rbac';

const LAST_UID_STORAGE_KEY = 'anotai_last_uid';

interface InstantCaptureViewProps {
  onOpenFullApp: () => void;
}

function resolveQuickUid(): string | null {
  if (isSandboxSessionActive()) return SANDBOX_TEST_UID;
  if (auth.currentUser?.uid) return auth.currentUser.uid;
  try {
    const cached = localStorage.getItem(LAST_UID_STORAGE_KEY);
    if (cached && /^[a-zA-Z0-9_-]{1,128}$/.test(cached)) {
      return cached;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export const InstantCaptureView: React.FC<InstantCaptureViewProps> = ({
  onOpenFullApp,
}) => {
  const [uid, setUid] = useState<string | null>(() => resolveQuickUid());
  const [checkingAuth, setCheckingAuth] = useState<boolean>(() => !resolveQuickUid());
  const [mode, setMode] = useState<'entrada' | 'tarefa'>('entrada');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [uid]);

  useEffect(() => {
    if (!FIREBASE_CONFIGURED || isSandboxSessionActive()) {
      setCheckingAuth(false);
      return;
    }
    let active = true;
    let unsub: (() => void) | undefined;

    void authPersistenceReady.then(() => {
      if (!active) return;
      unsub = onAuthStateChanged(auth, (fbUser) => {
        if (!active) return;
        if (fbUser?.uid) {
          setUid(fbUser.uid);
          try {
            localStorage.setItem(LAST_UID_STORAGE_KEY, fbUser.uid);
          } catch {
            // ignore
          }
        }
        setCheckingAuth(false);
      });
    });

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, []);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || saving) return;

    const targetUid = uid || resolveQuickUid();
    if (!targetUid) {
      setError('Faça login no Anotaí uma vez neste navegador para habilitar a captura rápida offline.');
      return;
    }

    setSaving(true);
    setError('');
    setSavedNotice('');

    try {
      await localRepo.openForUid(targetUid);
      const now = new Date().toISOString();
      const todayKey = now.slice(0, 10);
      const deviceId = 'dev_quick_capture';
      const title = deriveTitleFromCapture('', trimmed, '');

      const record: KnowledgeRecord = {
        id: createId('rec'),
        recordType: mode,
        title,
        content: trimmed,
        areaIds: [],
        projectId: null,
        objectiveId: null,
        frontName: null,
        status: 'ativo',
        epistemicType: 'nao_definido',
        privacyLevel: 'pessoal',
        isEncrypted: false,
        encryptedPayload: null,
        isLocked: false,
        tags: [{ label: 'captura-relampago', dimension: 'origem' }],
        sourceUrl: '',
        sourceLabel: '',
        attachments: [],
        linkedRecordIds: [],
        isFlexible: true,
        scheduledDate: mode === 'tarefa' ? todayKey : null,
        scheduledTime: null,
        startDate: mode === 'tarefa' ? todayKey : null,
        endDate: null,
        dueDate: null,
        order: null,
        deviceId,
        version: 1,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };

      const queueItem: SyncQueueItem = {
        id: createId('sq'),
        entityType: 'record',
        entityId: record.id,
        operation: 'create',
        baseVersion: 0,
        queuedAt: now,
        deviceId,
        summary: `Criado: ${record.title.slice(0, 48)}`,
      };

      await localRepo.saveRecord(record, queueItem);
      setText('');
      setSavedNotice(
        mode === 'tarefa'
          ? 'Tarefa salva para hoje.'
          : 'Salvo na Caixa de Entrada.'
      );
      window.setTimeout(() => textareaRef.current?.focus(), 40);
    } catch {
      setError('Não foi possível salvar no armazenamento local.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--background)] px-4 py-6 text-[var(--foreground)]">
      <div className="w-full max-w-lg space-y-4">
        <header className="flex items-center justify-between gap-3">
          <div>
            <p className="font-display text-lg font-semibold tracking-tight text-[var(--foreground)]">
              Anotaí
            </p>
            <p className="text-xs text-[var(--muted)]">Captura relâmpago</p>
          </div>
          <button
            type="button"
            onClick={onOpenFullApp}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <span>Abrir app completo</span>
            <ArrowRight size={14} />
          </button>
        </header>

        {!uid && !checkingAuth ? (
          <div className="card space-y-3 p-5 text-center">
            <p className="text-sm font-medium text-[var(--foreground)]">
              Conecte sua conta para salvar capturas rápidas neste dispositivo.
            </p>
            <button
              type="button"
              onClick={onOpenFullApp}
              className="btn btn-primary min-h-[44px] w-full justify-center"
            >
              Entrar no Anotaí
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleSave}
            className="card space-y-3 border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode('entrada')}
                className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === 'entrada'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)]'
                }`}
              >
                <Inbox size={14} />
                <span>Entrada</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('tarefa')}
                className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === 'tarefa'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)]'
                }`}
              >
                <ListTodo size={14} />
                <span>Tarefa hoje</span>
              </button>
            </div>

            <textarea
              ref={textareaRef}
              autoFocus
              rows={5}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (savedNotice) setSavedNotice('');
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSave();
                }
              }}
              placeholder={
                mode === 'tarefa'
                  ? 'Qual tarefa precisa fazer hoje?'
                  : 'Anote uma ideia, link, lembrete ou referência...'
              }
              className="pf-input min-h-[140px] w-full resize-none !text-[16px] leading-relaxed"
            />

            {error && (
              <p className="rounded-[var(--radius-md)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                {error}
              </p>
            )}

            {savedNotice && (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--status-ok)]">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 size={14} />
                  <span>{savedNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenFullApp}
                  className="font-semibold text-[var(--accent)] hover:underline"
                >
                  Ver no app
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={!text.trim() || saving}
              className="btn btn-primary min-h-[48px] w-full justify-center gap-2 text-sm font-semibold disabled:opacity-50"
            >
              <Send size={15} />
              <span>{saving ? 'Salvando...' : 'Salvar agora'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
