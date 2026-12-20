import React from 'react';
import { Cloud, FlaskConical, LogOut, RefreshCw } from 'lucide-react';
import {
  getSyncChipClass,
  renderSyncChipIcon,
  type SyncChipInfo,
} from './UnifiedHeader';

export interface SidebarUserFooterProps {
  displayName: string;
  email?: string | null;
  isTestMode: boolean;
  syncChip: SyncChipInfo;
  onSyncNow?: () => void;
  onSignOut: () => void;
  onOpenSettings?: () => void;
}

export const SidebarUserFooter: React.FC<SidebarUserFooterProps> = ({
  displayName,
  email,
  isTestMode,
  syncChip,
  onSyncNow,
  onSignOut,
  onOpenSettings,
}) => {
  const syncClass = getSyncChipClass(syncChip.state);

  const profileContent = (
    <>
      <p className="truncate text-xs font-semibold text-[var(--foreground)]">{displayName}</p>
      <p className="truncate text-[11px] text-[var(--muted)]">
        {isTestMode ? 'Sandbox local (sem nuvem)' : email || 'Conta conectada'}
      </p>
    </>
  );

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        {onOpenSettings ? (
          <button
            type="button"
            onClick={onOpenSettings}
            title={email || displayName}
            className="min-w-0 flex-1 text-left transition-opacity hover:opacity-85"
          >
            {profileContent}
          </button>
        ) : (
          <div className="min-w-0 flex-1">{profileContent}</div>
        )}

        <button
          type="button"
          onClick={onSignOut}
          aria-label={isTestMode ? 'Sair do teste' : 'Sair da conta'}
          title={isTestMode ? 'Sair do teste' : 'Sair da conta'}
          className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
        >
          <LogOut
            className="h-3.5 w-3.5 text-[var(--muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span>{isTestMode ? 'Sair do teste' : 'Sair'}</span>
        </button>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
        {isTestMode ? (
          <span className="syncchip" title={syncChip.title}>
            <FlaskConical className="h-3 w-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
            <span className="truncate">Sandbox Local</span>
          </span>
        ) : (
          <>
            <button
              type="button"
              onClick={syncChip.onClick}
              disabled={syncChip.disabled}
              title={syncChip.title}
              aria-label={`Status da sincronização: ${syncChip.label}`}
              className={`${syncClass} min-w-0 cursor-pointer transition-opacity hover:opacity-85 disabled:cursor-default`}
            >
              {renderSyncChipIcon(syncChip.state, 'h-3 w-3 shrink-0')}
              <span className="truncate font-mono-tabular">{syncChip.label}</span>
            </button>
            {onSyncNow && (
              <button
                type="button"
                onClick={onSyncNow}
                disabled={syncChip.disabled}
                aria-label="Sincronizar agora"
                title="Sincronizar agora"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                <Cloud
                  className={`h-3.5 w-3.5 ${syncChip.state === 'syncing' ? 'text-[var(--accent)] anotai-sync-orbital' : 'text-[var(--muted)]'}`}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
