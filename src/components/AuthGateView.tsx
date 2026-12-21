import React from 'react';
import {
  AlertCircle,
  Cloud,
  FlaskConical,
  Loader2,
  Lock,
  LogIn,
  Moon,
  ShieldCheck,
  Sun,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';

export function AuthGateView() {
  const { authLoading, authError, canUseLocalPreview, signInWithGoogle, enterTestMode } = useAuth();
  const { resolvedTheme, toggleTheme, isOnline } = useAnotai();

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)]">
      {/* Minimal top bar with theme toggle */}
      <header className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-6">
        <span className="font-display text-xl font-semibold tracking-tight text-[var(--foreground)]">
          Anotaí
        </span>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={resolvedTheme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
        >
          {resolvedTheme === 'dark' ? (
            <Sun className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Moon className="h-4 w-4" strokeWidth={1.75} />
          )}
        </button>
      </header>

      {/* Editorial centered gate */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 pb-12 pt-2 lg:pb-16 lg:pt-4">
        <div className="grid w-full max-w-3xl gap-6 lg:grid-cols-12 lg:gap-x-10 lg:gap-y-6">
          {/* Editorial headline */}
          <div className="space-y-2.5 lg:col-span-6 lg:col-start-1 lg:row-start-1 lg:self-end lg:space-y-3">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
              Acesso autenticado e isolado
            </p>
            <h1 className="font-display text-3xl font-semibold leading-[1.12] tracking-tight text-[var(--foreground)] sm:text-4xl">
              Seu espaço pessoal, com privacidade e controle por conta.
            </h1>
            <p className="text-sm leading-relaxed text-[var(--muted)]">
              O primeiro acesso vincula sua identidade Google ao banco local deste dispositivo e aos
              seus registros em nuvem. Depois de conectado, o uso offline permanece disponível com a
              sua sessão salva.
            </p>
          </div>

          {/* Calm sign-in card */}
          <div className="lg:col-span-6 lg:col-start-7 lg:row-span-2 lg:row-start-1 lg:self-center">
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:space-y-5 sm:p-8">
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-semibold text-[var(--foreground)]">
                  Entrar com sua conta
                </h2>
                <p className="text-xs leading-relaxed text-[var(--muted)]">
                  Cada conta carrega exclusivamente seu próprio banco local e suas permissões de
                  acesso.
                </p>
              </div>

              {!isOnline && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--status-warn-soft)] px-3.5 py-2.5 text-xs text-[var(--status-warn)]"
                >
                  <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Sem conexão no momento. Conecte-se à internet para realizar o primeiro login
                    neste aparelho.
                  </span>
                </div>
              )}

              {authError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-[var(--status-alert)]/40 bg-[var(--status-alert)]/5 px-3.5 py-2.5 text-xs text-[var(--status-alert)]"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={authLoading || !isOnline}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {authLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Conectando com Google...
                  </>
                ) : (
                  <>
                    <LogIn className="h-4 w-4" strokeWidth={1.9} />
                    Entrar com Google
                  </>
                )}
              </button>

              {canUseLocalPreview && (
                <button
                  type="button"
                  onClick={enterTestMode}
                  disabled={authLoading}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/60 px-4 py-2 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-60"
                >
                  <FlaskConical className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  Continuar em Preview Local
                </button>
              )}

              <p className="border-t border-[var(--border)] pt-4 text-[11px] leading-relaxed text-[var(--muted-soft)]">
                {canUseLocalPreview
                  ? 'O Preview Local está disponível apenas neste ambiente de desenvolvimento e usa dados fictícios temporários no navegador, sem gravar no Firestore.'
                  : 'Por segurança em aparelhos compartilhados, cada conta precisa de autenticação Google para acessar seus próprios registros.'}
              </p>
            </div>
          </div>

          {/* Privacy highlights */}
          <ul className="space-y-3 border-t border-[var(--border)] pt-5 text-xs leading-relaxed text-[var(--muted)] lg:col-span-6 lg:col-start-1 lg:row-start-2 lg:self-start">
            <li className="flex items-start gap-2.5">
              <Lock
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                strokeWidth={1.75}
              />
              <span>
                <strong className="font-medium text-[var(--foreground)]">
                  Bancos locais isolados por conta
                </strong>{' '}
                — cada usuário possui armazenamento próprio neste aparelho e na nuvem, sem mistura
                de dados ao sair da conta.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                strokeWidth={1.75}
              />
              <span>
                <strong className="font-medium text-[var(--foreground)]">
                  Permissões por perfil
                </strong>{' '}
                — cada conta acessa apenas os módulos autorizados para o seu papel.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Cloud
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                strokeWidth={1.75}
              />
              <span>
                <strong className="font-medium text-[var(--foreground)]">
                  Continuidade offline segura
                </strong>{' '}
                — com sessão ativa em cache, seus registros locais continuam disponíveis sem
                internet e sincronizam ao reconectar.
              </span>
            </li>
          </ul>
        </div>
      </main>
    </div>
  );
}
