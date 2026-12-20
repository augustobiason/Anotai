import React, { useEffect, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Check, X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import type { SharedSpace } from '../../../../types/sharedSpaces';
import { brl } from '../../utils/format';
import { parseCurrencyInput } from '../../utils/splitwise';

interface SpaceSettlementModalProps {
  open: boolean;
  space: SharedSpace | null;
  currentUid: string;
  currentDisplayName: string;
  initialFromUid?: string;
  initialToUid?: string;
  initialAmount?: number;
  onClose: () => void;
  onConfirm: (payload: {
    fromUid: string;
    fromName: string;
    toUid: string;
    toName: string;
    amount: number;
    date: string;
    note: string;
  }) => Promise<void>;
}

function resolveName(
  space: SharedSpace | null,
  uid: string,
  currentUid: string,
  currentDisplayName: string
): string {
  if (uid === currentUid) return space?.memberNames[uid] || currentDisplayName || 'Você';
  return space?.memberNames[uid] || `Contato (${uid.slice(0, 6)})`;
}

export const SpaceSettlementModal: React.FC<SpaceSettlementModalProps> = ({
  open,
  space,
  currentUid,
  currentDisplayName,
  initialFromUid,
  initialToUid,
  initialAmount,
  onClose,
  onConfirm,
}) => {
  const swipe = useSwipeToDismiss({ open, onClose });
  const members = space?.memberIds || [];

  const [fromUid, setFromUid] = useState('');
  const [toUid, setToUid] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !space) return;
    const defaultFrom =
      initialFromUid && space.memberIds.includes(initialFromUid)
        ? initialFromUid
        : space.memberIds[0] || currentUid;
    const defaultTo =
      initialToUid && space.memberIds.includes(initialToUid) && initialToUid !== defaultFrom
        ? initialToUid
        : space.memberIds.find((id) => id !== defaultFrom) || defaultFrom;

    setFromUid(defaultFrom);
    setToUid(defaultTo);
    setAmountInput(
      initialAmount && initialAmount > 0 ? initialAmount.toFixed(2).replace('.', ',') : ''
    );
    setDate(new Date().toISOString().slice(0, 10));
    setNote('');
    setSaving(false);
    setError('');
  }, [open, space, initialFromUid, initialToUid, initialAmount, currentUid]);

  if (!open || !space) return null;

  const amount = parseCurrencyInput(amountInput);
  const fromName = resolveName(space, fromUid, currentUid, currentDisplayName);
  const toName = resolveName(space, toUid, currentUid, currentDisplayName);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromUid || !toUid || fromUid === toUid) {
      setError('Selecione quem pagou e quem recebeu (pessoas diferentes).');
      return;
    }
    if (amount <= 0) {
      setError('Informe um valor de acerto maior que R$ 0,00.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onConfirm({
        fromUid,
        fromName,
        toUid,
        toName,
        amount,
        date,
        note: note.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registrar o acerto.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Registrar acerto de contas"
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--background)] shadow-2xl sm:rounded-2xl"
        style={swipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...swipe.handleDragHandlers} className="bg-[var(--surface)] pt-1">
          <SheetDragHandle />
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 pb-3 pt-1 sm:px-5">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              <h2 className="font-display text-base font-semibold text-[var(--foreground)]">
                Registrar acerto
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar modal"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-5">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3 text-center">
            <p className="text-[11px] uppercase tracking-wide text-[var(--muted)]">
              Resumo da quitação
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5 text-sm font-semibold text-[var(--foreground)]">
              <span>{fromName}</span>
              <ArrowRight className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
              <span>{toName}</span>
            </div>
            <p className="font-mono-tabular mt-1 text-lg font-bold text-[var(--accent)] tabular-nums">
              {brl(amount)}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Quem pagou (devedor)
              <select
                value={fromUid}
                onChange={(e) => {
                  setFromUid(e.target.value);
                  if (error) setError('');
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              >
                {members.map((m) => (
                  <option key={m} value={m}>
                    {resolveName(space, m, currentUid, currentDisplayName)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Quem recebeu (credor)
              <select
                value={toUid}
                onChange={(e) => {
                  setToUid(e.target.value);
                  if (error) setError('');
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              >
                {members.map((m) => (
                  <option key={m} value={m}>
                    {resolveName(space, m, currentUid, currentDisplayName)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Valor (total ou parcial)
              <input
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  if (error) setError('');
                }}
                placeholder="0,00"
                className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] tabular-nums sm:text-xs"
              />
            </label>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Data
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] tabular-nums sm:text-xs"
              />
            </label>
          </div>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Observação (opcional)
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex.: Pix referente à viagem..."
              maxLength={500}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
            />
          </label>

          {error && (
            <p role="alert" className="text-xs font-medium text-[var(--status-alert)]">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--border)] px-4 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <Check className="h-4 w-4" strokeWidth={1.75} />
              <span>{saving ? 'Registrando...' : 'Confirmar acerto'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
