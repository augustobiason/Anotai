import React from 'react';
import { KeyRound, Sparkles, X, ArrowRight } from 'lucide-react';

interface GeminiActivationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigure: () => void;
}

export const GeminiActivationModal: React.FC<GeminiActivationModalProps> = ({
  isOpen,
  onClose,
  onConfigure,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gemini-activation-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div
        className="relative w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] transition-colors"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--accent)]">
            <Sparkles className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h2 id="gemini-activation-title" className="font-display text-base font-semibold">
              Ativar Inteligência Artificial
            </h2>
            <p className="text-xs text-[var(--muted)]">Recurso executado diretamente no seu navegador</p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--muted)]">
          Para usar recursos inteligentes como categorização automática de gastos, resumo de ideias e assistência por IA, cadastre sua própria chave gratuita da API Gemini. Seus dados sensíveis continuam protegidos e nunca saem do seu aparelho.
        </p>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            Agora não
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onConfigure();
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Ativar IA agora</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );
};
