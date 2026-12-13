import React from 'react';
import { ArrowRight, KeyRound } from 'lucide-react';

interface MissingGeminiKeyNoticeProps {
  title?: string;
  message?: string;
  onConfigure: () => void;
  compact?: boolean;
}

export const MissingGeminiKeyNotice: React.FC<MissingGeminiKeyNoticeProps> = ({
  title = 'Chave da API Gemini necessária',
  message = 'Para usar este recurso de IA diretamente do navegador, cadastre sua própria chave da API Gemini nas Configurações. Seus registros marcados como Sensível continuam protegidos e nunca são enviados.',
  onConfigure,
  compact = false,
}) => {
  return (
    <div
      role="status"
      className={`rounded-xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] ${
        compact ? 'p-3.5 text-xs' : 'p-4 text-xs sm:p-5'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)]">
          <KeyRound className="h-4 w-4" strokeWidth={1.75} />
        </div>
        <div className="min-w-0 flex-1 space-y-2.5">
          <div>
            <p className="font-medium text-[var(--foreground)]">{title}</p>
            <p className="mt-1 leading-relaxed text-[var(--muted)]">{message}</p>
          </div>
          <button
            type="button"
            onClick={onConfigure}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Configurar chave da API Gemini</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );
};
