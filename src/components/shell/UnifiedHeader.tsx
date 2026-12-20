import React from 'react';
import {
  Cloud,
  CloudOff,
  FlaskConical,
  HelpCircle,
  Lightbulb,
  Lock,
  MessageSquareText,
  Moon,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Sun,
  Unlock,
  WifiOff,
} from 'lucide-react';

export type SyncChipVisualState = 'ok' | 'syncing' | 'error' | 'offline' | 'pending' | 'idle' | 'sandbox';

export interface SyncChipInfo {
  visible: boolean;
  state: SyncChipVisualState;
  label: string;
  shortLabel: string;
  title: string;
  disabled?: boolean;
  onClick?: () => void;
}

export function getSyncChipClass(state: SyncChipVisualState): string {
  if (state === 'ok') return 'syncchip ok';
  if (state === 'syncing') return 'syncchip syncing';
  if (state === 'error' || state === 'offline') return 'syncchip error';
  return 'syncchip';
}

export function renderSyncChipIcon(
  state: SyncChipVisualState,
  sizeClass = 'h-3 w-3'
): React.ReactNode {
  if (state === 'sandbox') {
    return <FlaskConical className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
  }
  if (state === 'offline') {
    return <WifiOff className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
  }
  if (state === 'syncing') {
    return (
      <Cloud className={`${sizeClass} text-[var(--accent)] anotai-sync-orbital`} strokeWidth={2} aria-hidden="true" />
    );
  }
  if (state === 'error') {
    return <CloudOff className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
  }
  return <Cloud className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
}

export interface UnifiedHeaderProps {
  /** Offset sticky headers below a 36px (h-9) top banner when present. */
  hasTopBanner?: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;

  /** Desktop left breadcrumb / title area (after sidebar toggle button). */
  desktopLeft: React.ReactNode;
  /** Optional extra controls on desktop right (before the unified Sync / IA / Dicas / CTA cluster). */
  desktopExtraRight?: React.ReactNode;

  /** Mobile left brand/back button and current view title. */
  mobileBrandSlot: React.ReactNode;
  mobileTitle: string;

  /** Sync status badge configuration. */
  syncChip: SyncChipInfo;
  isOnline: boolean;

  /** AI Assistant trigger (omitted for roles without access). */
  showAiButton?: boolean;
  onOpenAi?: () => void;

  /** Contextual Tips mode toggle. */
  tipsEnabled: boolean;
  onToggleTips: () => void;

  /** Optional quick tour trigger (?) to reopen the first-use walkthrough for the active module. */
  onOpenTour?: () => void;
  tourLabel?: string;

  /** Primary desktop CTA button (e.g., Capturar / Novo lançamento). */
  primaryAction?: {
    label: string;
    onClick: () => void;
  };

  /** Mobile search button trigger. */
  onOpenSearch: () => void;
  searchLabel?: string;

  /** Theme toggle for mobile header. */
  isDark: boolean;
  onToggleTheme: () => void;

  /** Optional Vault quick toggle in mobile header (Anotaí). */
  vaultControl?: {
    visible: boolean;
    unlocked: boolean;
    onToggle: () => void;
  };
}

export const UnifiedHeader: React.FC<UnifiedHeaderProps> = ({
  hasTopBanner = false,
  sidebarCollapsed,
  onToggleSidebar,
  desktopLeft,
  desktopExtraRight,
  mobileBrandSlot,
  mobileTitle,
  syncChip,
  isOnline,
  showAiButton = true,
  onOpenAi,
  tipsEnabled,
  onToggleTips,
  onOpenTour,
  tourLabel = 'Ver guia rápido desta aba',
  primaryAction,
  onOpenSearch,
  searchLabel = 'Abrir busca',
  isDark,
  onToggleTheme,
  vaultControl,
}) => {
  const stickyTopClass = hasTopBanner ? 'top-9' : 'top-0';
  const syncClass = getSyncChipClass(syncChip.state);

  return (
    <>
      {/* Desktop Top Header (56px / h-14, identical across Anotaí & Painel Financeiro) */}
      <header
        className={`sticky z-20 hidden h-14 items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--background)]/95 px-6 backdrop-blur-sm lg:flex lg:px-8 ${stickyTopClass}`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            title={sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
            aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
            aria-expanded={!sidebarCollapsed}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <PanelLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
          {desktopLeft}
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {desktopExtraRight}

          {syncChip.visible ? (
            <button
              type="button"
              onClick={syncChip.onClick}
              disabled={syncChip.disabled}
              title={syncChip.title}
              aria-label={`Status da sincronização: ${syncChip.label}`}
              className={`${syncClass} cursor-pointer whitespace-nowrap transition-opacity hover:opacity-85 disabled:cursor-default`}
            >
              {renderSyncChipIcon(syncChip.state, 'h-3 w-3 shrink-0')}
              <span className="font-mono-tabular">{syncChip.label}</span>
            </button>
          ) : (
            !isOnline && (
              <span className="flex items-center gap-1.5 whitespace-nowrap text-xs text-[var(--status-warn)]">
                <WifiOff className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                Modo offline
              </span>
            )
          )}

          {showAiButton && onOpenAi && (
            <button
              type="button"
              onClick={onOpenAi}
              title="Abrir Assistente IA"
              aria-label="Abrir Assistente IA"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <MessageSquareText
                className="h-3.5 w-3.5 text-[var(--accent)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>Assistente IA</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTips}
            aria-pressed={tipsEnabled}
            title={tipsEnabled ? 'Desativar modo de dicas' : 'Ativar modo de dicas contextuais'}
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
              tipsEnabled
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
            }`}
          >
            <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Dicas</span>
          </button>

          {onOpenTour && (
            <button
              type="button"
              onClick={onOpenTour}
              title={tourLabel}
              aria-label={tourLabel}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <HelpCircle className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}

          {primaryAction && (
            <button
              type="button"
              onClick={primaryAction.onClick}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>{primaryAction.label}</span>
            </button>
          )}
        </div>
      </header>

      {/* Mobile Compact Top Header (52px, identical across Anotaí & Painel Financeiro) */}
      <header
        className={`sticky z-20 flex h-[52px] items-center justify-between gap-1.5 border-b border-[var(--border)] bg-[var(--background)]/95 px-3 backdrop-blur-sm sm:px-4 lg:hidden ${stickyTopClass}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {mobileBrandSlot}
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--muted)]">
            {mobileTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {syncChip.visible && (
            <button
              type="button"
              onClick={syncChip.onClick}
              disabled={syncChip.disabled}
              title={syncChip.title}
              aria-label={`Status da sincronização: ${syncChip.label}`}
              className="flex min-h-[44px] items-center px-0.5"
            >
              <span className={`${syncClass} font-mono-tabular whitespace-nowrap`}>
                {renderSyncChipIcon(syncChip.state, 'h-3 w-3 shrink-0')}
                <span>{syncChip.shortLabel}</span>
              </span>
            </button>
          )}

          {vaultControl?.visible && (
            <button
              type="button"
              onClick={vaultControl.onToggle}
              aria-label={vaultControl.unlocked ? 'Trancar cofre' : 'Desbloquear cofre'}
              className="flex h-11 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              {vaultControl.unlocked ? (
                <Unlock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              ) : (
                <Lock className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          )}

          {showAiButton && onOpenAi && (
            <button
              type="button"
              onClick={onOpenAi}
              aria-label="Abrir Assistente IA"
              title="Abrir Assistente IA"
              className="flex h-11 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[var(--accent)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <MessageSquareText className="h-4 w-4 shrink-0" strokeWidth={1.85} aria-hidden="true" />
              <span className="text-xs font-semibold leading-none text-current">IA</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTips}
            aria-pressed={tipsEnabled}
            aria-label={tipsEnabled ? 'Desativar modo de dicas' : 'Ativar modo de dicas'}
            title={tipsEnabled ? 'Desativar modo de dicas' : 'Ativar modo de dicas'}
            className={`flex h-11 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
              tipsEnabled
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <Lightbulb className="h-4 w-4" strokeWidth={1.75} />
          </button>

          {onOpenTour && (
            <button
              type="button"
              onClick={onOpenTour}
              aria-label={tourLabel}
              title={tourLabel}
              className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <HelpCircle className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSearch}
            aria-label={searchLabel}
            title={searchLabel}
            className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <Search className="h-4 w-4" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Ativar modo claro' : 'Ativar modo escuro'}
            title={isDark ? 'Modo claro' : 'Modo escuro'}
            className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            {isDark ? (
              <Sun className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Moon className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </header>
    </>
  );
};
