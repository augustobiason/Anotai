import React from 'react';
import { BookMarked, Compass } from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import { AreasView } from './AreasView';
import { LibraryView } from './LibraryView';

export function AcervoView() {
  const { acervoTab, setAcervoTab, setSelectedAreaId } = useAnotai();

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
            Acervo
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Biblioteca centralizada de registros, referências e decisões, junto com a estrutura contínua das Áreas da vida.
          </p>
        </div>
      </header>

      <div
        role="tablist"
        aria-label="Seções do Acervo"
        className="grid grid-cols-2 gap-1.5 rounded-lg bg-[var(--surface-subtle)] p-1 sm:inline-flex sm:items-center sm:gap-6 sm:rounded-none sm:bg-transparent sm:p-0 sm:border-b sm:border-[var(--border)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={acervoTab === 'biblioteca'}
          onClick={() => {
            setSelectedAreaId(null);
            setAcervoTab('biblioteca');
          }}
          className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:rounded-none sm:border-b-2 sm:px-1 sm:py-2 sm:text-sm ${
            acervoTab === 'biblioteca'
              ? 'bg-[var(--surface)] text-[var(--accent)] font-semibold shadow-xs sm:bg-transparent sm:border-[var(--accent)] sm:shadow-none'
              : 'text-[var(--muted)] hover:text-[var(--foreground)] sm:border-transparent'
          }`}
        >
          <BookMarked className="h-4 w-4" strokeWidth={1.75} />
          <span>Biblioteca</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={acervoTab === 'areas'}
          onClick={() => setAcervoTab('areas')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:min-h-0 sm:rounded-none sm:border-b-2 sm:px-1 sm:py-2 sm:text-sm ${
            acervoTab === 'areas'
              ? 'bg-[var(--surface)] text-[var(--accent)] font-semibold shadow-xs sm:bg-transparent sm:border-[var(--accent)] sm:shadow-none'
              : 'text-[var(--muted)] hover:text-[var(--foreground)] sm:border-transparent'
          }`}
        >
          <Compass className="h-4 w-4" strokeWidth={1.75} />
          <span>Áreas da vida</span>
        </button>
      </div>

      {acervoTab === 'biblioteca' ? <LibraryView embedded /> : <AreasView embedded />}
    </div>
  );
}
