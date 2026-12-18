import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, FileText, FolderKanban, Link2 } from 'lucide-react';
import type { KnowledgeRecord, Project } from '../types/anotai';
import {
  applyMentionInsertion,
  buildMentionCandidates,
  filterMentionCandidates,
  findActiveMentionTrigger,
  type MentionCandidate,
} from '../utils/mentions';

interface MentionAutocompleteFieldProps {
  id?: string;
  multiline?: boolean;
  rows?: number;
  value: string;
  onChangeValue: (next: string) => void;
  placeholder?: string;
  className?: string;
  records: KnowledgeRecord[];
  projects: Project[];
  excludeRecordId?: string | null;
  excludeProjectId?: string | null;
  onSelectMention?: (candidate: MentionCandidate) => void;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement | HTMLInputElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement | HTMLInputElement>;
  inputRef?: React.Ref<HTMLTextAreaElement | HTMLInputElement>;
  ariaLabel?: string;
  dropdownPlacement?: 'bottom' | 'top';
}

function setMergedRef<T>(
  forwardedRef: React.Ref<T> | undefined,
  localRef: React.MutableRefObject<T | null>
) {
  return (node: T | null) => {
    localRef.current = node;
    if (!forwardedRef) return;
    if (typeof forwardedRef === 'function') {
      forwardedRef(node);
    } else {
      (forwardedRef as React.MutableRefObject<T | null>).current = node;
    }
  };
}

export function MentionAutocompleteField({
  id,
  multiline = true,
  rows = 4,
  value,
  onChangeValue,
  placeholder,
  className = '',
  records,
  projects,
  excludeRecordId,
  excludeProjectId,
  onSelectMention,
  onPaste,
  onKeyDown,
  inputRef,
  ariaLabel,
  dropdownPlacement = 'bottom',
}: MentionAutocompleteFieldProps) {
  const localRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [caretPos, setCaretPos] = useState<number | null>(null);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const candidates = useMemo(
    () =>
      buildMentionCandidates({
        records,
        projects,
        excludeRecordId,
        excludeProjectId,
      }),
    [records, projects, excludeRecordId, excludeProjectId]
  );

  const activeTrigger = useMemo(
    () => findActiveMentionTrigger(value, caretPos),
    [value, caretPos]
  );

  const triggerKey = activeTrigger
    ? `${activeTrigger.trigger}:${activeTrigger.startIndex}`
    : null;

  const isDismissed = Boolean(triggerKey && dismissedTriggerKey === triggerKey);

  const filtered = useMemo(() => {
    if (!activeTrigger || isDismissed) return [];
    return filterMentionCandidates(candidates, activeTrigger.query, 8);
  }, [activeTrigger, isDismissed, candidates]);

  const isOpen = Boolean(activeTrigger && !isDismissed && candidates.length > 0);

  useEffect(() => {
    setSelectedIndex(0);
  }, [activeTrigger?.query, triggerKey]);

  useEffect(() => {
    if (!activeTrigger) {
      setDismissedTriggerKey(null);
    }
  }, [activeTrigger]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (triggerKey) setDismissedTriggerKey(triggerKey);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [isOpen, triggerKey]);

  const syncCaret = () => {
    const el = localRef.current;
    if (!el) return;
    setCaretPos(el.selectionStart ?? value.length);
  };

  const commitCandidate = (item: MentionCandidate) => {
    if (!activeTrigger) return;
    const { nextValue, nextCaretIndex } = applyMentionInsertion(
      value,
      activeTrigger,
      item.title
    );
    setDismissedTriggerKey(null);
    setCaretPos(nextCaretIndex);
    onChangeValue(nextValue);
    onSelectMention?.(item);

    window.requestAnimationFrame(() => {
      const el = localRef.current;
      if (!el) return;
      el.focus();
      try {
        el.setSelectionRange(nextCaretIndex, nextCaretIndex);
      } catch {
        // ignore selection errors on unsupported inputs
      }
    });
  };

  const handleFieldKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>
  ) => {
    if (isOpen && filtered.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % filtered.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
        return;
      }
      if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        const chosen = filtered[selectedIndex] ?? filtered[0];
        if (chosen) commitCandidate(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (triggerKey) setDismissedTriggerKey(triggerKey);
        return;
      }
    } else if (isOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (triggerKey) setDismissedTriggerKey(triggerKey);
      return;
    }

    onKeyDown?.(e);
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>
  ) => {
    const nextVal = e.target.value;
    const nextCaret = e.target.selectionStart ?? nextVal.length;
    setDismissedTriggerKey(null);
    setCaretPos(nextCaret);
    onChangeValue(nextVal);
  };

  const renderCandidateIcon = (kind: MentionCandidate['kind']) => {
    if (kind === 'project') {
      return <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />;
    }
    if (kind === 'task') {
      return <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />;
    }
    return <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />;
  };

  const placementClass =
    dropdownPlacement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';

  return (
    <div ref={containerRef} className="relative">
      {multiline ? (
        <textarea
          id={id}
          ref={setMergedRef(
            inputRef as React.Ref<HTMLTextAreaElement> | undefined,
            localRef as React.MutableRefObject<HTMLTextAreaElement | null>
          )}
          rows={rows}
          value={value}
          onChange={handleChange}
          onClick={syncCaret}
          onKeyUp={(e) => {
            if (
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight' ||
              e.key === 'Home' ||
              e.key === 'End'
            ) {
              syncCaret();
            }
          }}
          onPaste={onPaste as React.ClipboardEventHandler<HTMLTextAreaElement> | undefined}
          onKeyDown={handleFieldKeyDown as React.KeyboardEventHandler<HTMLTextAreaElement>}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className={className}
        />
      ) : (
        <input
          id={id}
          type="text"
          ref={setMergedRef(
            inputRef as React.Ref<HTMLInputElement> | undefined,
            localRef as React.MutableRefObject<HTMLInputElement | null>
          )}
          value={value}
          onChange={handleChange}
          onClick={syncCaret}
          onKeyUp={(e) => {
            if (
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight' ||
              e.key === 'Home' ||
              e.key === 'End'
            ) {
              syncCaret();
            }
          }}
          onPaste={onPaste as React.ClipboardEventHandler<HTMLInputElement> | undefined}
          onKeyDown={handleFieldKeyDown as React.KeyboardEventHandler<HTMLInputElement>}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className={className}
        />
      )}

      {isOpen && (
        <div
          role="listbox"
          aria-label="Vincular projeto, tarefa ou nota"
          className={`absolute left-0 right-0 z-50 max-h-64 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] shadow-lg ${placementClass}`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Link2 className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
              <span>Vincular projeto, tarefa ou nota</span>
            </span>
            <span className="hidden sm:inline">Enter para inserir · Esc para fechar</span>
          </div>
          {filtered.length === 0 ? (
            <p className="px-3 py-2.5 text-xs text-[var(--muted)]">
              Nenhum item encontrado para &ldquo;{activeTrigger?.query}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)] py-0.5">
              {filtered.map((item, idx) => {
                const active = idx === selectedIndex;
                return (
                  <li key={`${item.kind}:${item.id}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        commitCandidate(item);
                      }}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={`flex min-h-[40px] w-full items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--foreground)]'
                          : 'hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      {renderCandidateIcon(item.kind)}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--foreground)]">
                          {item.title}
                        </p>
                        <p className="truncate text-[11px] text-[var(--muted)]">
                          {item.subtitle}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
