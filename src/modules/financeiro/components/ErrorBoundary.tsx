import { Component, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado no painel financeiro.',
    };
  }

  override componentDidCatch(error: Error): void {
    console.error('Painel Financeiro ErrorBoundary:', error);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--background)] text-[var(--foreground)]">
          <div className="card max-w-md w-full text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-lg bg-[var(--status-alert-soft)] text-[var(--status-alert)] flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="font-display text-lg font-semibold">Algo saiu do esperado</h2>
            <p className="text-sm text-[var(--muted)]">{this.state.errorMessage}</p>
            <button
              type="button"
              className="btn btn-primary mx-auto"
              onClick={() => window.location.reload()}
            >
              <RefreshCw className="w-4 h-4" />
              Recarregar painel
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
