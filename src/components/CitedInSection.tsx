import React from 'react';
import { ArrowUpRight, CheckSquare, FileText, FolderKanban, Link2 } from 'lucide-react';
import type { BacklinkCitation } from '../utils/mentions';

interface CitedInSectionProps {
  citations: BacklinkCitation[];
  onOpenRecord: (id: string) => void;
  onOpenProject: (id: string) => void;
  className?: string;
}

export function CitedInSection({
  citations,
  onOpenRecord,
  onOpenProject,
  className = '',
}: CitedInSectionProps) {
  if (citations.length === 0) return null;

  return (
    <section
      aria-label="Citado em"
      className={`border-t border-[var(--border)] pt-4 ${className}`.trim()}
    >
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
          <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
          <span>Citado em</span>
        </div>
        <span className="font-mono-tabular text-xs text-[var(--muted-soft)] tabular-nums">
          {citations.length}
        </span>
      </div>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {citations.map((item) => {
          const handleClick = () => {
            if (item.kind === 'project') {
              onOpenProject(item.id);
            } else {
              onOpenRecord(item.id);
            }
          };

          return (
            <li key={`${item.kind}:${item.id}`}>
              <button
                type="button"
                onClick={handleClick}
                className="group flex min-h-[40px] w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:text-[var(--accent)]"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  {item.kind === 'project' ? (
                    <FolderKanban
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : item.kind === 'task' ? (
                    <CheckSquare
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : (
                    <FileText
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                      {item.title}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                      {item.subtitle}
                      {item.excerpt ? ` · ${item.excerpt}` : ''}
                    </p>
                  </div>
                </div>
                <ArrowUpRight
                  className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--muted-soft)] group-hover:text-[var(--accent)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
