import React from 'react';
import { ClipboardList, Radar } from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import { RadarView } from './RadarView';
import { ReviewsView } from './ReviewsView';

export function ReviewsRadarView() {
  const { reviewsRadarTab, setReviewsRadarTab, pendingRadarCount } = useAnotai();

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
            Revisões e Radar
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Fechamentos semanais e mensais, indicadores macro e curadoria de sinais e conexões da base.
          </p>
        </div>
      </header>

      <div
        role="tablist"
        aria-label="Seções de Revisões e Radar"
        className="grid grid-cols-2 gap-1.5 rounded-lg bg-[var(--surface-subtle)] p-1 sm:inline-flex sm:items-center sm:gap-6 sm:rounded-none sm:bg-transparent sm:p-0 sm:border-b sm:border-[var(--border)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={reviewsRadarTab === 'revisoes'}
          onClick={() => setReviewsRadarTab('revisoes')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:rounded-none sm:border-b-2 sm:px-1 sm:py-2 sm:text-sm ${
            reviewsRadarTab === 'revisoes'
              ? 'bg-[var(--surface)] text-[var(--accent)] font-semibold shadow-xs sm:bg-transparent sm:border-[var(--accent)] sm:shadow-none'
              : 'text-[var(--muted)] hover:text-[var(--foreground)] sm:border-transparent'
          }`}
        >
          <ClipboardList className="h-4 w-4" strokeWidth={1.75} />
          <span>Revisões</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={reviewsRadarTab === 'radar'}
          onClick={() => setReviewsRadarTab('radar')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:rounded-none sm:border-b-2 sm:px-1 sm:py-2 sm:text-sm ${
            reviewsRadarTab === 'radar'
              ? 'bg-[var(--surface)] text-[var(--accent)] font-semibold shadow-xs sm:bg-transparent sm:border-[var(--accent)] sm:shadow-none'
              : 'text-[var(--muted)] hover:text-[var(--foreground)] sm:border-transparent'
          }`}
        >
          <Radar className="h-4 w-4" strokeWidth={1.75} />
          <span>Radar</span>
          {pendingRadarCount > 0 && (
            <span className="font-mono-tabular rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)]">
              {pendingRadarCount}
            </span>
          )}
        </button>
      </div>

      {reviewsRadarTab === 'revisoes' ? <ReviewsView embedded /> : <RadarView embedded />}
    </div>
  );
}
