import React from 'react';
import { Compass } from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import { LibraryView } from './LibraryView';

export function AcervoView() {
  const { openProfile } = useAnotai();

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
            Acervo
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Biblioteca centralizada de registros, referências e decisões.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openProfile('areas')}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 self-start rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] sm:self-auto"
        >
          <Compass className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
          <span>Áreas da vida no Perfil</span>
        </button>
      </header>

      <LibraryView embedded />
    </div>
  );
}
