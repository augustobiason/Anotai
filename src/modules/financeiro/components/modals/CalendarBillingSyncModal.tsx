import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, CheckCircle2, Loader2, ShieldCheck, X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useGoogleWorkspace } from '../../../../context/GoogleWorkspaceContext';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import { getWorkspaceAccessToken } from '../../../../services/googleAuth';
import {
  createGoogleCalendarEvent,
  GoogleWorkspaceApiError,
  GoogleWorkspaceAuthExpiredError,
  updateGoogleCalendarEvent,
} from '../../../../services/googleWorkspaceApi';
import { useFinance } from '../../context/FinanceContext';
import { isExcludedRow, subsData } from '../../utils/analytics';
import { apFromYm, brl } from '../../utils/format';
import {
  buildBillingCalendarPayload,
  buildBillingSyncCandidates,
  type BillingCalendarCandidate,
} from '../../services/googleFinanceWorkspace';

interface CalendarBillingSyncModalProps {
  initialYm?: string;
  onClose: () => void;
}

export const CalendarBillingSyncModal: React.FC<CalendarBillingSyncModalProps> = ({
  initialYm,
  onClose,
}) => {
  const {
    allTransactions,
    configs,
    updateConfig,
    isTestMode,
    isGoogleConnected,
    googleAuthLoading,
    connectGoogleWorkspace,
    handleGoogleAuthExpired,
    showToast,
  } = useFinance();

  const { googleCalendars } = useGoogleWorkspace();

  const writableCalendars = useMemo(
    () =>
      googleCalendars.filter(
        (c) => c.accessRole === 'owner' || c.accessRole === 'writer'
      ),
    [googleCalendars]
  );

  const defaultYm = useMemo(() => {
    if (initialYm && /^\d{4}-\d{2}$/.test(initialYm)) return initialYm;
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, [initialYm]);

  const [ym, setYm] = useState(defaultYm);
  const [targetCalendarId, setTargetCalendarId] = useState<string>(
    configs.interface.workspaceMeta?.targetCalendarId || 'primary'
  );
  const [items, setItems] = useState<BillingCalendarCandidate[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const effectiveTargetCalendarId = useMemo(() => {
    if (writableCalendars.some((c) => c.id === targetCalendarId)) {
      return targetCalendarId;
    }
    const primary = writableCalendars.find((c) => c.primary);
    return primary?.id ?? writableCalendars[0]?.id ?? 'primary';
  }, [writableCalendars, targetCalendarId]);

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;
  const excFn = (r: (typeof allTransactions)[number]) =>
    isExcludedRow(r, configs.categorias, ignoreNeutral);

  const subs = useMemo(
    () =>
      subsData(
        allTransactions,
        apFromYm(ym),
        configs.categorias,
        configs.assinaturas,
        excFn
      ),
    [allTransactions, ym, configs.categorias, configs.assinaturas, ignoreNeutral]
  );

  useEffect(() => {
    setItems(
      buildBillingSyncCandidates({
        ym,
        formats: configs.formatos.formats,
        subs,
        subDueDays: configs.assinaturas.dueDays,
        existingCalendarRefs: configs.interface.workspaceMeta?.calendarEvents,
      })
    );
  }, [ym, configs.formatos.formats, subs, configs.assinaturas.dueDays, configs.interface.workspaceMeta?.calendarEvents]);

  const selectedCount = items.filter((i) => i.selected).length;

  const handleConfirmSync = async () => {
    const selected = items.filter((i) => i.selected);
    if (!selected.length) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('Sem conexão com a internet para enviar eventos ao Google Calendar.');
      return;
    }

    const token = getWorkspaceAccessToken();
    if (!token || !isGoogleConnected) {
      setErrorMsg('Conecte sua conta Google acima antes de confirmar o envio.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    const nextCalendarEvents = {
      ...(configs.interface.workspaceMeta?.calendarEvents ?? {}),
    };
    let createdOrUpdated = 0;

    try {
      const existingRefs = configs.interface.workspaceMeta?.calendarEvents ?? {};
      for (const item of selected) {
        const payload = buildBillingCalendarPayload(item);
        const existingCalId = existingRefs[item.syncKey]?.calendarId || effectiveTargetCalendarId;
        const result = item.existingEventId
          ? await updateGoogleCalendarEvent(
              token,
              item.existingEventId,
              payload,
              existingCalId
            ).catch(async () =>
              createGoogleCalendarEvent(token, payload, effectiveTargetCalendarId)
            )
          : await createGoogleCalendarEvent(token, payload, effectiveTargetCalendarId);

        nextCalendarEvents[item.syncKey] = {
          eventId: result.id,
          calendarId: result.calendarId || effectiveTargetCalendarId,
          syncedAt: new Date().toISOString(),
          ym,
          title: item.title,
        };
        createdOrUpdated += 1;
      }

      updateConfig('interface', {
        ...configs.interface,
        workspaceMeta: {
          ...(configs.interface.workspaceMeta ?? {}),
          targetCalendarId: effectiveTargetCalendarId,
          calendarEvents: nextCalendarEvents,
        },
      });

      showToast(
        `${createdOrUpdated} vencimento(s)/fechamento(s) enviado(s) para o Google Calendar.`
      );
      onClose();
    } catch (err) {
      if (err instanceof GoogleWorkspaceAuthExpiredError) {
        handleGoogleAuthExpired();
        setErrorMsg(err.message);
      } else {
        const msg =
          err instanceof GoogleWorkspaceApiError || err instanceof Error
            ? err.message
            : 'Falha ao criar eventos no Google Calendar.';
        setErrorMsg(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const swipe = useSwipeToDismiss({
    enabled: !submitting,
    onClose,
  });

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Sincronizar vencimentos com Google Calendar"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar size={18} className="text-[var(--accent)]" />
            <div>
              <h3 className="!m-0 !bg-none !p-0 text-base font-semibold">
                Sincronizar vencimentos no Google Calendar
              </h3>
              <p className="text-xs text-[var(--muted)]">
                Envie fechamentos/vencimentos de cartões e contas fixas mediante sua confirmação.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="icon-square-btn" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 font-medium text-[var(--muted)]">
              <span>Mês de referência:</span>
              <input
                type="month"
                value={ym}
                onChange={(e) => setYm(e.target.value)}
                className="pf-input !py-1 !px-2 font-mono-tabular"
              />
            </label>
            {isGoogleConnected && writableCalendars.length > 0 && (
              <label className="flex items-center gap-2 font-medium text-[var(--muted)]">
                <span>Agenda:</span>
                <select
                  value={effectiveTargetCalendarId}
                  onChange={(e) => setTargetCalendarId(e.target.value)}
                  className="pf-select !py-1 !px-2 text-xs"
                >
                  {writableCalendars.map((cal) => (
                    <option key={cal.id} value={cal.id}>
                      {cal.summary}
                      {cal.primary ? ' (Principal)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {!isGoogleConnected ? (
            <button
              type="button"
              disabled={googleAuthLoading}
              onClick={() => void connectGoogleWorkspace()}
              className="btn btn-primary btn--sm"
            >
              {googleAuthLoading ? <Loader2 size={13} className="animate-spin" /> : <Calendar size={13} />}
              <span>Conectar Google Calendar</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--status-ok)]">
              <ShieldCheck size={14} />
              <span>Conta Google conectada</span>
            </span>
          )}
        </div>

        {isTestMode && (
          <div className="mb-3 rounded-[var(--radius-md)] border border-[var(--status-warn)]/40 bg-[var(--status-warn-soft)] px-3 py-2 text-xs">
            Modo Sandbox ativo: confirmar criará eventos reais na agenda Google conectada a partir dos dados de demonstração.
          </div>
        )}

        {errorMsg && (
          <div className="mb-3 rounded-[var(--radius-md)] border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
            {errorMsg}
          </div>
        )}

        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {items.length === 0 ? (
            <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-6 text-center text-xs text-[var(--muted)]">
              Nenhum cartão com dia de fechamento/vencimento ou assinatura fixa identificada ainda.
              Configure os dias em <strong>Ajustes do Financeiro → Bancos / Contas</strong> ou marque contas no{' '}
              <strong>Radar de Assinaturas</strong>.
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.syncKey}
                className="grid grid-cols-1 gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 sm:grid-cols-12 sm:items-center"
              >
                <label className="flex items-center gap-2 sm:col-span-6 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((x) =>
                          x.syncKey === item.syncKey ? { ...x, selected: e.target.checked } : x
                        )
                      )
                    }
                    className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((x) =>
                          x.syncKey === item.syncKey ? { ...x, title: e.target.value } : x
                        )
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    className="pf-input w-full min-w-0"
                  />
                </label>

                <div className="sm:col-span-3">
                  <input
                    type="date"
                    value={item.ymd}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((x) =>
                          x.syncKey === item.syncKey ? { ...x, ymd: e.target.value } : x
                        )
                      )
                    }
                    className="pf-input w-full font-mono-tabular tabular-nums"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-xs sm:col-span-3 sm:justify-end">
                  {item.amount !== null && (
                    <span className="font-mono-tabular text-[var(--muted)] tabular-nums">
                      {brl(item.amount)}
                    </span>
                  )}
                  {item.existingEventId ? (
                    <span className="bdg on inline-flex items-center gap-1">
                      <CheckCircle2 size={11} />
                      <span>Na agenda</span>
                    </span>
                  ) : (
                    <span className="bdg">Novo</span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          <span className="text-xs text-[var(--muted)] tabular-nums">
            {selectedCount} evento(s) selecionado(s) para envio
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary btn--sm">
              Cancelar
            </button>
            <button
              type="button"
              disabled={!isGoogleConnected || selectedCount === 0 || submitting}
              onClick={() => void handleConfirmSync()}
              className="btn btn-primary btn--sm"
            >
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              <span>
                {submitting
                  ? 'Enviando...'
                  : `Confirmar e enviar (${selectedCount})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
