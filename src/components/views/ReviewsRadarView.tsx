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
            Fechamentos semanais e mensais, indicadores macro e curadoria de sinais, conexões e oportunidades da base.
          </p>
        </div>
      </header>

      <div
        role="tablist"
        aria-label="Seções de Revisões e Radar"
        className="flex items-center gap-6 border-b border-[var(--border)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={reviewsRadarTab === 'revisoes'}
          onClick={() => setReviewsRadarTab('revisoes')}
          className={`inline-flex min-h-[40px] items-center gap-2 border-b-2 px-1 py-2 text-sm transition-colors ${
            reviewsRadarTab === 'revisoes'
              ? 'border-[var(--accent)] font-semibold text-[var(--accent)]'
              : 'border-transparent font-medium text-[var(--muted)] hover:text-[var(--foreground)]'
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
          className={`inline-flex min-h-[40px] items-center gap-2 border-b-2 px-1 py-2 text-sm transition-colors ${
            reviewsRadarTab === 'radar'
              ? 'border-[var(--accent)] font-semibold text-[var(--accent)]'
              : 'border-transparent font-medium text-[var(--muted)] hover:text-[var(--foreground)]'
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
