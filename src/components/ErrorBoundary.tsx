import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Ocorreu um erro inesperado ao renderizar a interface.';
    if (error?.message) {
      try {
        const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
        if (parsed && typeof parsed.error === 'string' && parsed.operationType) {
          friendly =
            'Não foi possível concluir o acesso à nuvem. Verifique sua conexão e autenticação; seus dados locais permanecem preservados.';
        }
      } catch {
        friendly = 'Ocorreu um erro inesperado. Seus registros locais permanecem seguros no dispositivo.';
      }
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: Error): void {
    console.error('Anotaí ErrorBoundary:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)] px-6 text-[var(--foreground)]">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-7">
          <div className="flex items-center gap-2.5 text-[var(--status-alert)]">
            <AlertTriangle className="h-5 w-5 shrink-0" strokeWidth={1.75} />
            <h1 className="font-display text-xl font-semibold text-[var(--foreground)]">
              Algo interrompeu a tela
            </h1>
          </div>
          <p className="text-sm leading-relaxed text-[var(--muted)]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            Recarregar aplicativo
          </button>
        </div>
      </div>
    );
  }
}
