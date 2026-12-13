import React from 'react';
import { Calendar, Loader2, RefreshCw } from 'lucide-react';
import { useGoogleWorkspace } from '../context/GoogleWorkspaceContext';
import { formatCalendarAccessRole } from '../utils/googleWorkspace';

interface GoogleCalendarSelectorProps {
  compact?: boolean;
  title?: string;
  description?: string;
}

export const GoogleCalendarSelector: React.FC<GoogleCalendarSelectorProps> = ({
  compact = false,
  title = 'Agendas do Google Calendar',
  description = 'Selecione quais agendas deseja sincronizar ao buscar eventos.',
}) => {
  const {
    isGoogleConnected,
    googleCalendars,
    googleCalendarsLoaded,
    googleCalendarsLoading,
    googleCalendarsError,
    selectedCalendarIds,
    loadGoogleCalendars,
    toggleSelectedCalendar,
    selectAllCalendars,
    selectOnlyPrimaryCalendar,
  } = useGoogleWorkspace();

  const selectedCount = googleCalendars.filter((c) => selectedCalendarIds.includes(c.id)).length;

  return (
    <div
      className={
        compact
          ? 'space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3'
          : 'space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <span className="text-sm font-semibold text-[var(--foreground)]">{title}</span>
            {googleCalendarsLoaded && (
              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                ({selectedCount}/{googleCalendars.length})
              </span>
            )}
          </div>
          {!compact && <p className="text-xs text-[var(--muted)]">{description}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {googleCalendars.length > 1 && (
            <>
              <button
                type="button"
                onClick={selectAllCalendars}
                className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                Todas
              </button>
              <button
                type="button"
                onClick={selectOnlyPrimaryCalendar}
                className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                Só principal
              </button>
            </>
          )}
          <button
            type="button"
            disabled={!isGoogleConnected || googleCalendarsLoading}
            onClick={() => void loadGoogleCalendars().catch(() => {})}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {googleCalendarsLoading ? (
              <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.75} />
            ) : (
              <RefreshCw className="h-3 w-3" strokeWidth={1.75} />
            )}
            <span>{googleCalendarsLoaded ? 'Atualizar agendas' : 'Listar agendas'}</span>
          </button>
        </div>
      </div>

      {!isGoogleConnected ? (
        <p className="text-xs text-[var(--muted)]">
          Conecte sua conta Google acima para listar todas as agendas da sua conta e escolher quais sincronizar.
        </p>
      ) : googleCalendarsError ? (
        <div className="rounded-lg border border-[var(--status-alert)]/35 bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
          {googleCalendarsError}
        </div>
      ) : googleCalendarsLoading && !googleCalendarsLoaded ? (
        <div className="flex items-center gap-2 py-2 text-xs text-[var(--muted)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
          <span>Consultando suas agendas no Google Calendar...</span>
        </div>
      ) : googleCalendars.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">
          Nenhuma agenda encontrada na conta conectada. Clique em &ldquo;Listar agendas&rdquo; para tentar novamente.
        </p>
      ) : (
        <div
          className={
            compact
              ? 'grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2'
              : 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3'
          }
        >
          {googleCalendars.map((cal) => {
            const checked = selectedCalendarIds.includes(cal.id);
            return (
              <label
                key={cal.id}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                  checked
                    ? 'border-[var(--accent)]/60 bg-[var(--surface-subtle)]'
                    : 'border-[var(--border)] bg-[var(--background)] hover:bg-[var(--surface-subtle)]/60'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSelectedCalendar(cal.id)}
                    className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                    style={{ backgroundColor: cal.backgroundColor || 'var(--accent)' }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium text-[var(--foreground)]">
                    {cal.summary}
                  </span>
                </span>
                <span className="shrink-0 text-[11px] text-[var(--muted)]">
                  {cal.primary ? 'Principal' : formatCalendarAccessRole(cal.accessRole)}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
};
