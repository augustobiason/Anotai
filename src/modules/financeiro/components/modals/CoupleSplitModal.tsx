import React, { useMemo, useState } from 'react';
import { Check, Users, X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import { calculateSplitAmounts, clampSplitPercentage } from '../../utils/coupleSplit';
import { brl } from '../../utils/format';

interface CoupleSplitModalProps {
  title?: string;
  subtitle?: string;
  totalSignedAmount: number;
  itemCount?: number;
  partnerName: string;
  initialPercentage?: number;
  busy?: boolean;
  onConfirm: (splitPercentage: number) => void | Promise<void>;
  onCancel: () => void;
}

const PRESET_SPLITS = [
  { label: '50/50', pct: 50 },
  { label: '60/40', pct: 60 },
  { label: '70/30', pct: 70 },
] as const;

export const CoupleSplitModal: React.FC<CoupleSplitModalProps> = ({
  title = 'Dividir com o casal',
  subtitle,
  totalSignedAmount,
  itemCount = 1,
  partnerName,
  initialPercentage = 50,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const safeInitial = clampSplitPercentage(initialPercentage);
  const [pctStr, setPctStr] = useState<string>(String(safeInitial));

  const parsedPct = useMemo(() => {
    const normalized = pctStr.replace(',', '.').trim();
    if (!normalized) return 50;
    const n = Number(normalized);
    return Number.isFinite(n) ? clampSplitPercentage(n) : 50;
  }, [pctStr]);

  const split = useMemo(
    () => calculateSplitAmounts(totalSignedAmount, parsedPct),
    [totalSignedAmount, parsedPct]
  );

  const hasAmount = Math.abs(totalSignedAmount) > 0;
  const cleanPartnerName = partnerName.trim() || 'Parceiro';

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    await onConfirm(split.splitPercentage);
  };

  const swipe = useSwipeToDismiss({
    enabled: !busy,
    onClose: onCancel,
  });

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!busy) onCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <form
        onSubmit={(e) => void handleConfirm(e)}
        onClick={(e) => e.stopPropagation()}
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        className="w-full max-w-md rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent-soft)] text-[var(--accent)]">
              <Users size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="!m-0 !bg-none !p-0 text-base font-semibold text-[var(--foreground)]">
                {title}
              </h3>
              <p className="truncate text-xs text-[var(--muted)] tabular-nums">
                {subtitle ||
                  (itemCount > 1
                    ? `${itemCount} lançamentos selecionados`
                    : `Compartilhamento em tempo real com ${cleanPartnerName}`)}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="icon-square-btn min-h-[44px] min-w-[44px]"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        {/* Preset buttons */}
        <div className="space-y-3">
          <div>
            <span className="block text-xs font-medium text-[var(--muted)]">
              Proporção rápida (Você / {cleanPartnerName})
            </span>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {PRESET_SPLITS.map((preset) => {
                const active = Math.abs(parsedPct - preset.pct) < 0.01;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={busy}
                    onClick={() => setPctStr(String(preset.pct))}
                    aria-pressed={active}
                    className={`min-h-[44px] rounded-[var(--radius-md)] border px-3 text-sm font-semibold tabular-nums transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Sua parte (%)
              <input
                type="number"
                min={0}
                max={100}
                step="1"
                inputMode="decimal"
                disabled={busy}
                value={pctStr}
                onChange={(e) => setPctStr(e.target.value)}
                onBlur={() => setPctStr(String(parsedPct))}
                className="pf-input mt-1 min-h-[44px] w-full font-mono-tabular text-base tabular-nums sm:text-sm"
              />
            </label>
            <div className="block text-xs font-medium text-[var(--muted)]">
              <span>{cleanPartnerName} (%)</span>
              <div className="mt-1 flex min-h-[44px] items-center rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 font-mono-tabular text-base font-semibold text-[var(--foreground)] tabular-nums sm:text-sm">
                {split.partnerPercentage}%
              </div>
            </div>
          </div>

          {/* Live R$ Breakdown */}
          <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs text-[var(--muted)]">
              <span>Valor total considerado</span>
              <span className="font-mono-tabular font-semibold text-[var(--foreground)] tabular-nums">
                {hasAmount ? brl(split.absTotal) : 'Valor do formulário'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-[var(--border)] pt-2">
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--muted)] tabular-nums">
                  Sua parte ({split.splitPercentage}%)
                </div>
                <div className="font-mono-tabular text-base font-bold text-[var(--foreground)] tabular-nums">
                  {hasAmount ? brl(split.myAbs) : `${split.splitPercentage}%`}
                </div>
              </div>
              <div className="min-w-0 text-right">
                <div className="truncate text-[11px] text-[var(--muted)] tabular-nums">
                  {cleanPartnerName} ({split.partnerPercentage}%)
                </div>
                <div className="font-mono-tabular text-base font-bold text-[var(--accent)] tabular-nums">
                  {hasAmount ? brl(split.partnerAbs) : `${split.partnerPercentage}%`}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn btn-secondary min-h-[44px]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busy}
            className="btn btn-primary min-h-[44px]"
          >
            <Check size={15} />
            <span>{busy ? 'Salvando...' : 'Confirmar divisão'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
