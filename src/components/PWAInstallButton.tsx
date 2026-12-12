import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Monitor,
  PlusSquare,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'card';
}

export function PWAInstallButton({ variant = 'card' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, offlineReady, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuideOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [guideOpen]);

  const guideModal = guideOpen ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-guide-title"
      onClick={() => setGuideOpen(false)}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <h3
            id="pwa-install-guide-title"
            className="font-display text-base font-semibold"
          >
            Como instalar o Anotaí
          </h3>
          <button
            type="button"
            onClick={() => setGuideOpen(false)}
            aria-label="Fechar instruções de instalação"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs leading-relaxed">
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium text-[var(--foreground)]">
              <Smartphone className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              iPhone e iPad (Safari)
            </p>
            <ol className="space-y-2 pl-1 text-[var(--muted)]">
              <li className="flex items-start gap-2">
                <span className="font-mono-tabular font-medium text-[var(--foreground)]">1.</span>
                <span>
                  Abra o Anotaí no <strong>Safari</strong> e toque no botão{' '}
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground)]">
                    <Share className="inline h-3.5 w-3.5" strokeWidth={1.75} />
                    Compartilhar
                  </span>{' '}
                  na barra inferior.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-mono-tabular font-medium text-[var(--foreground)]">2.</span>
                <span>
                  Role as opções e escolha{' '}
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground)]">
                    <PlusSquare className="inline h-3.5 w-3.5" strokeWidth={1.75} />
                    Adicionar à Tela de Início
                  </span>
                  .
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-mono-tabular font-medium text-[var(--foreground)]">3.</span>
                <span>
                  Confirme tocando em <strong>Adicionar</strong>. O Anotaí abrirá em tela cheia e
                  funcionará mesmo sem conexão.
                </span>
              </li>
            </ol>
          </div>

          <div className="space-y-2 border-t border-[var(--border)] pt-4">
            <p className="flex items-center gap-2 text-sm font-medium text-[var(--foreground)]">
              <Monitor className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              Computador e Android (Chrome / Edge)
            </p>
            <p className="text-[var(--muted)]">
              Clique no ícone de instalação na barra de endereços do navegador (ou no menu{' '}
              <strong>Instalar aplicativo</strong>) para criar um atalho dedicado com funcionamento
              offline.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 justify-end border-t border-[var(--border)] px-5 py-3">
          <button
            type="button"
            onClick={() => setGuideOpen(false)}
            className="min-h-[38px] rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (variant === 'sidebar') {
    if (isInstalled) return null;
    if (!isInstallable && !isIOS) return null;
    return (
      <>
        <button
          type="button"
          onClick={() => {
            if (isInstallable) {
              void install();
            } else {
              setGuideOpen(true);
            }
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
        >
          {isInstallable ? (
            <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          ) : (
            <Smartphone className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          )}
          <span className="truncate">
            {isInstallable ? 'Instalar app' : 'Instalar no iPhone'}
          </span>
        </button>
        {guideModal}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 text-sm font-medium text-[var(--foreground)]">
            {isInstalled ? (
              <>
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[var(--status-ok)]"
                  strokeWidth={1.75}
                />
                <span>Instalado em modo aplicativo</span>
              </>
            ) : (
              <>
                <Smartphone
                  className="h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                />
                <span>Pronto para instalar no iPhone e no computador</span>
              </>
            )}
          </p>
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            {offlineReady
              ? 'Cache offline ativo · abre e salva alterações mesmo sem internet.'
              : 'Manifesto PWA e Service Worker configurados para uso offline local-first.'}
          </p>
          {!offlineReady && (
            <p className="flex items-center gap-1.5 text-[11px] text-[var(--muted-soft)]">
              <WifiOff className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>Os dados permanecem salvos no IndexedDB deste navegador.</span>
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              Instalar agora
            </button>
          )}
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
          >
            <Share className="h-3.5 w-3.5" strokeWidth={1.75} />
            Instruções (iOS / desktop)
          </button>
        </div>
      </div>
      {guideModal}
    </>
  );
}
