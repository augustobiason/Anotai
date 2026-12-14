import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  getAllFinanceTipsForSubroute,
  getFinanceTipsForSubroute,
  stepTipIndex,
} from '../../../utils/tips';
import { useFinance } from '../context/FinanceContext';

interface FinanceTipsPopupProps {
  currentPath: string;
  pageTitle: string;
  sidebarCollapsed?: boolean;
}

export const FinanceTipsPopup: React.FC<FinanceTipsPopupProps> = ({
  currentPath,
  pageTitle,
  sidebarCollapsed = false,
}) => {
  const {
    showTips,
    role,
    dismissedTipIds,
    dismissTip,
    restoreFinanceTips,
    toggleShowTips,
  } = useFinance();

  const [index, setIndex] = useState(0);
  const [collapsed, setCollapsed] = useState(false);

  const visibleTips = getFinanceTipsForSubroute(currentPath, dismissedTipIds, role);
  const allSubrouteTips = getAllFinanceTipsForSubroute(currentPath, role);

  useEffect(() => {
    setIndex(0);
    setCollapsed(false);
  }, [currentPath]);

  useEffect(() => {
    if (visibleTips.length > 0 && index >= visibleTips.length) {
      setIndex(visibleTips.length - 1);
    }
  }, [visibleTips.length, index]);

  if (!showTips || allSubrouteTips.length === 0) return null;

  const desktopLeftClass = sidebarCollapsed ? 'lg:left-6' : 'lg:left-[17.5rem]';

  if (visibleTips.length === 0) {
    return (
      <div className={`fixed bottom-20 left-4 z-30 lg:bottom-6 ${desktopLeftClass}`}>
        <button
          type="button"
          onClick={restoreFinanceTips}
          className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] shadow-sm transition-colors hover:border-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <RotateCcw size={14} className="text-[var(--accent)]" strokeWidth={1.75} />
          <span>
            Rever dicas · {pageTitle} ({allSubrouteTips.length})
          </span>
        </button>
      </div>
    );
  }

  if (collapsed) {
    return (
      <div className={`fixed bottom-20 left-4 z-30 lg:bottom-6 ${desktopLeftClass}`}>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-[var(--accent)]/60 bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] shadow-sm transition-colors hover:bg-[var(--surface-subtle)]"
        >
          <Lightbulb size={14} className="text-[var(--accent)]" strokeWidth={1.9} />
          <span>
            Dicas · {pageTitle} ({visibleTips.length})
          </span>
        </button>
      </div>
    );
  }

  const tip = visibleTips[Math.min(index, visibleTips.length - 1)];
  const isAttention = tip.kind === 'atencao';

  return (
    <aside
      role="region"
      aria-label={`Dica contextual de ${pageTitle}`}
      className={`fixed bottom-20 left-4 right-4 z-30 max-w-sm rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-md sm:right-auto lg:bottom-6 ${desktopLeftClass}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {isAttention ? (
            <AlertCircle
              size={14}
              className="shrink-0 text-[var(--status-warn)]"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          ) : (
            <Lightbulb
              size={14}
              className="shrink-0 text-[var(--accent)]"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          )}
          <span
            className={`text-[11px] font-semibold uppercase tracking-[0.09em] ${
              isAttention ? 'text-[var(--status-warn)]' : 'text-[var(--accent)]'
            }`}
          >
            {isAttention ? 'Atenção' : 'Dica'} · {pageTitle}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="Minimizar dica desta página"
          title="Minimizar"
          className="-mr-1 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>

      <h3 className="!mt-2 !bg-none !p-0 font-display text-base font-semibold leading-snug text-[var(--foreground)]">
        {tip.title}
      </h3>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">{tip.body}</p>

      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
        <div className="flex items-center gap-1">
          {visibleTips.length > 1 ? (
            <>
              <button
                type="button"
                onClick={() => setIndex((i) => stepTipIndex(i, visibleTips.length, -1))}
                aria-label="Dica anterior"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <ChevronLeft size={14} strokeWidth={1.75} />
              </button>
              <span className="font-mono-tabular px-1.5 text-[11px] text-[var(--muted)]">
                {index + 1}/{visibleTips.length}
              </span>
              <button
                type="button"
                onClick={() => setIndex((i) => stepTipIndex(i, visibleTips.length, 1))}
                aria-label="Próxima dica"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <ChevronRight size={14} strokeWidth={1.75} />
              </button>
            </>
          ) : (
            <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">1/1</span>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => dismissTip(tip.id)}
            className="font-medium text-[var(--foreground)] transition-colors hover:text-[var(--accent)]"
          >
            Entendi
          </button>
          <button
            type="button"
            onClick={toggleShowTips}
            className="text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
          >
            Desativar
          </button>
        </div>
      </div>
    </aside>
  );
};
