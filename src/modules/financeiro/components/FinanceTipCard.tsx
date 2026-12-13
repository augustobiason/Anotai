import React from 'react';
import { Lightbulb, RotateCcw, X } from 'lucide-react';
import type { ContextualTip } from '../../../utils/tips';
import { useFinance } from '../context/FinanceContext';

interface FinanceTipCardProps {
  tip: ContextualTip;
  onDismiss: (tipId: string) => void;
}

export const FinanceTipCard: React.FC<FinanceTipCardProps> = ({ tip, onDismiss }) => {
  return (
    <aside
      role="note"
      aria-label={`Dica: ${tip.title}`}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-subtle)]/75 p-3.5 transition-colors sm:p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent)]">
            <Lightbulb size={13} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
            <span>Dica</span>
          </div>
          <p className="mt-1 font-display text-sm font-semibold leading-snug text-[var(--foreground)]">
            {tip.title}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{tip.body}</p>
        </div>

        <button
          type="button"
          onClick={() => onDismiss(tip.id)}
          aria-label={`Ocultar dica: ${tip.title}`}
          title="Ocultar esta dica"
          className="-mr-2 -mt-2 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] sm:-mr-1 sm:-mt-1 sm:h-8 sm:w-8 sm:min-h-[32px] sm:min-w-[32px]"
        >
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
};

interface FinanceTipsStripProps {
  tipIds: string[];
  className?: string;
}

export const FinanceTipsStrip: React.FC<FinanceTipsStripProps> = ({ tipIds, className = '' }) => {
  const { showTips, visibleFinanceTips, dismissTip } = useFinance();

  if (!showTips) return null;

  const tipsById = new Map(visibleFinanceTips.map((tip) => [tip.id, tip]));
  const items = tipIds
    .map((id) => tipsById.get(id))
    .filter((tip): tip is ContextualTip => Boolean(tip));

  if (items.length === 0) return null;

  const gridClass =
    items.length === 1
      ? 'grid grid-cols-1 gap-3'
      : items.length === 2
        ? 'grid grid-cols-1 gap-3 md:grid-cols-2'
        : 'grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3';

  return (
    <section aria-label="Orientações contextuais" className={`${gridClass} ${className}`.trim()}>
      {items.map((tip) => (
        <FinanceTipCard key={tip.id} tip={tip} onDismiss={dismissTip} />
      ))}
    </section>
  );
};

export const FinanceTipsRestoreNotice: React.FC = () => {
  const { showTips, visibleFinanceTips, allFinanceTipsCount, restoreFinanceTips } = useFinance();

  if (!showTips || visibleFinanceTips.length > 0 || allFinanceTipsCount === 0) {
    return null;
  }

  return (
    <div className="flex items-center justify-end">
      <button
        type="button"
        onClick={restoreFinanceTips}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:min-h-[36px]"
      >
        <RotateCcw size={13} className="text-[var(--accent)]" aria-hidden="true" />
        <span>Reexibir dicas do Financeiro ({allFinanceTipsCount})</span>
      </button>
    </div>
  );
};
