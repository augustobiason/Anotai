import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronRight,
  FolderKanban,
  Home,
  Inbox,
  Link2,
  ShoppingCart,
  Sparkles,
  Target,
  UtensilsCrossed,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { useSwipeToDismiss } from '../hooks/useSwipeToDismiss';
import { MODULE_TOURS, type TourIconName, type TourModuleId } from '../utils/tours';
import { SheetDragHandle } from './SheetDragHandle';

interface FirstUseTourProps {
  tourId: TourModuleId | null;
  open: boolean;
  sidebarCollapsed?: boolean;
  onComplete: (tourId: TourModuleId) => void;
  onSkip: (tourId: TourModuleId) => void;
}

function renderTourIcon(icon: TourIconName) {
  const props = { className: 'h-4 w-4 shrink-0', strokeWidth: 1.85, 'aria-hidden': true as const };
  switch (icon) {
    case 'home':
      return <Home {...props} />;
    case 'inbox':
      return <Inbox {...props} />;
    case 'folder':
      return <FolderKanban {...props} />;
    case 'check':
      return <Check {...props} />;
    case 'shopping':
      return <ShoppingCart {...props} />;
    case 'utensils':
      return <UtensilsCrossed {...props} />;
    case 'wallet':
      return <Wallet {...props} />;
    case 'sparkles':
      return <Sparkles {...props} />;
    case 'target':
      return <Target {...props} />;
    case 'calendar':
      return <Calendar {...props} />;
    case 'link':
      return <Link2 {...props} />;
    case 'zap':
    default:
      return <Zap {...props} />;
  }
}

/**
 * Lightweight, non-blocking first-use walkthrough card.
 * Docks as a bottom sheet with swipe-to-dismiss on mobile and a compact
 * floating guide card on desktop so the user can still see the module.
 */
export function FirstUseTour({
  tourId,
  open,
  sidebarCollapsed = false,
  onComplete,
  onSkip,
}: FirstUseTourProps) {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    setStepIndex(0);
  }, [tourId, open]);

  const handleDismiss = () => {
    if (tourId) onSkip(tourId);
  };

  useEffect(() => {
    if (!open || !tourId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onSkip(tourId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, tourId, onSkip]);

  const swipe = useSwipeToDismiss({
    open: Boolean(open && tourId),
    onClose: handleDismiss,
    threshold: 72,
  });

  if (!open || !tourId) return null;

  const tour = MODULE_TOURS[tourId];
  if (!tour || tour.steps.length === 0) return null;

  const safeIndex = Math.min(stepIndex, tour.steps.length - 1);
  const currentStep = tour.steps[safeIndex];
  const isLastStep = safeIndex >= tour.steps.length - 1;
  const totalSteps = tour.steps.length;

  const handleNext = () => {
    if (isLastStep) {
      onComplete(tour.id);
    } else {
      setStepIndex((prev) => Math.min(prev + 1, totalSteps - 1));
    }
  };

  const desktopLeftClass = sidebarCollapsed ? 'lg:left-6' : 'lg:left-[17.5rem]';

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="first-use-tour-title"
      aria-live="polite"
      style={swipe.sheetStyle}
      {...swipe.containerDragHandlers}
      className={`pb-safe fixed inset-x-3 bottom-[4.75rem] z-30 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 pb-4 pt-2 shadow-[var(--shadow-popover)] sm:inset-x-auto sm:left-6 sm:w-[348px] sm:pb-4 lg:bottom-6 lg:left-auto ${desktopLeftClass} lg:right-auto`}
    >
      <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" className="-mt-1 pb-2 pt-1.5" />

      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            {renderTourIcon(currentStep.icon)}
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[var(--muted)]">
              Guia rápido · {tour.moduleLabel}
            </p>
            <span className="font-mono-tabular text-[11px] font-medium text-[var(--accent)] tabular-nums">
              Passo {safeIndex + 1} de {totalSteps}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onSkip(tour.id)}
          aria-label="Fechar guia rápido"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="mt-3 space-y-1">
        <h3
          id="first-use-tour-title"
          className="font-display text-[15px] font-semibold leading-snug text-[var(--foreground)]"
        >
          {currentStep.title}
        </h3>
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          {currentStep.body}
        </p>
      </div>

      {/* Step progress bars */}
      <div className="mt-3.5 flex items-center gap-1.5" aria-hidden="true">
        {tour.steps.map((st, idx) => (
          <span
            key={st.id}
            className={`h-1 flex-1 rounded-full transition-colors ${
              idx <= safeIndex ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'
            }`}
          />
        ))}
      </div>

      <div className="mt-3.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onSkip(tour.id)}
          className="inline-flex min-h-[40px] items-center justify-center rounded-lg px-2.5 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
        >
          Pular
        </button>

        <button
          type="button"
          onClick={handleNext}
          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <span>{isLastStep ? 'Concluir' : 'Próximo'}</span>
          {isLastStep ? (
            <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      </div>
    </aside>
  );
}
