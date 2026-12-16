import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, Info } from 'lucide-react';
import type { AnalysisPeriod, Transaction } from '../types/finance';
import { apNoticeText, latestDataYM, smartDefaultAP } from '../utils/analytics';
import { curYM, dim, mlab, pad } from '../utils/format';

interface AnalysisPeriodPopoverProps {
  ap: AnalysisPeriod;
  onChange: (next: AnalysisPeriod) => void;
  allRows: Transaction[];
  className?: string;
}

export const AnalysisPeriodPopover: React.FC<AnalysisPeriodPopoverProps> = ({
  ap,
  onChange,
  allRows,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const applyMonth = (ym: string) => {
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    const last = dim(ym);
    onChange({ mode: 'month', ym, d0: `${ym}-01`, d1: `${ym}-${pad(last)}` });
  };

  const applyRange = (d0: string, d1: string) => {
    onChange({ mode: 'range', ym: '', d0, d1 });
  };

  const labelText =
    ap.mode === 'month' && ap.ym
      ? mlab(ap.ym)
      : ap.d0 || ap.d1
        ? `${ap.d0 ? ap.d0.split('-').reverse().join('/') : '...'} — ${ap.d1 ? ap.d1.split('-').reverse().join('/') : '...'}`
        : 'Todo o histórico';

  const latestYM = latestDataYM(allRows);

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="btn btn-secondary btn--sm !min-h-[36px] !rounded-lg tabular-nums"
        aria-expanded={open}
        aria-label="Configurar Período de Análise"
      >
        <CalendarDays size={14} />
        <span>Período: {labelText}</span>
        <ChevronDown size={13} className="opacity-70" />
      </button>

      {open && (
        <div
          className="absolute right-0 z-50 mt-2 w-[300px] max-w-[92vw] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-popover)]"
          role="dialog"
          aria-label="Período de análise"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
              Período de Análise
            </span>
            <button
              type="button"
              onClick={() => {
                onChange(smartDefaultAP(allRows));
                setOpen(false);
              }}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              Padrão inteligente
            </button>
          </div>

          <div className="seg mb-3 w-full">
            <button
              type="button"
              className="flex-1 justify-center"
              aria-pressed={ap.mode === 'month'}
              onClick={() => applyMonth(ap.ym || latestYM || curYM())}
            >
              Mês específico
            </button>
            <button
              type="button"
              className="flex-1 justify-center"
              aria-pressed={ap.mode === 'range'}
              onClick={() => applyRange(ap.d0, ap.d1)}
            >
              Intervalo
            </button>
          </div>

          {ap.mode === 'month' ? (
            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-[var(--muted)]">
                Mês de referência
                <input
                  type="month"
                  value={ap.ym || curYM()}
                  onChange={(e) => applyMonth(e.target.value)}
                  className="pf-input mt-1 w-full tabular-nums"
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    applyMonth(curYM());
                    setOpen(false);
                  }}
                  className="btn btn-secondary btn--sm flex-1"
                >
                  Mês atual
                </button>
                {latestYM && (
                  <button
                    type="button"
                    onClick={() => {
                      applyMonth(latestYM);
                      setOpen(false);
                    }}
                    className="btn btn-secondary btn--sm flex-1"
                  >
                    Último c/ dados
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-medium text-[var(--muted)]">
                  De
                  <input
                    type="date"
                    value={ap.d0}
                    onChange={(e) => applyRange(e.target.value, ap.d1)}
                    className="pf-input mt-1 w-full tabular-nums"
                  />
                </label>
                <label className="block text-xs font-medium text-[var(--muted)]">
                  Até
                  <input
                    type="date"
                    value={ap.d1}
                    onChange={(e) => applyRange(ap.d0, e.target.value)}
                    className="pf-input mt-1 w-full tabular-nums"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => {
                  applyRange('', '');
                  setOpen(false);
                }}
                className="btn btn-secondary btn--sm w-full"
              >
                Todo o histórico
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const AnalysisPeriodNotice: React.FC<{ ap: AnalysisPeriod }> = ({ ap }) => {
  if (!ap.d0 && !ap.d1) return null;
  return (
    <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs text-[var(--muted)] tabular-nums">
      <Info size={14} className="shrink-0 text-[var(--accent)]" />
      <span>{apNoticeText(ap)}</span>
    </div>
  );
};
