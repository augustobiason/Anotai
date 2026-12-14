import React, { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { KnowledgeRecord, TagDimension, TagItem } from '../types/anotai';
import { TAG_DIMENSION_LABELS } from '../types/anotai';
import { extractTagSuggestions, normalizeText } from '../utils/domain';

interface TagInputWithSuggestionsProps {
  tags: TagItem[];
  onChange: (next: TagItem[]) => void;
  records: KnowledgeRecord[];
  defaultDimension?: TagDimension;
  showDimensionSelect?: boolean;
  placeholder?: string;
  inputId?: string;
  compact?: boolean;
}

export function TagInputWithSuggestions({
  tags,
  onChange,
  records,
  defaultDimension = 'assunto',
  showDimensionSelect = false,
  placeholder = 'Adicionar #etiqueta...',
  inputId = 'tag-input-with-suggestions',
  compact = false,
}: TagInputWithSuggestionsProps) {
  const [inputVal, setInputVal] = useState('');
  const [dimension, setDimension] = useState<TagDimension>(defaultDimension);

  const suggestions = useMemo(
    () =>
      extractTagSuggestions(
        records,
        inputVal,
        tags.map((t) => t.label),
        compact ? 8 : 10
      ),
    [records, inputVal, tags, compact]
  );

  const appendTag = (rawLabel: string) => {
    const clean = rawLabel.replace(/^#+/, '').trim();
    if (!clean) return;
    if (tags.some((t) => normalizeText(t.label) === normalizeText(clean))) {
      setInputVal('');
      return;
    }
    onChange([...tags, { label: clean, dimension }]);
    setInputVal('');
  };

  const handleRemove = (label: string) => {
    const target = normalizeText(label);
    onChange(tags.filter((t) => normalizeText(t.label) !== target));
  };

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span
              key={`${tag.dimension}-${tag.label}`}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs"
            >
              {showDimensionSelect && (
                <>
                  <span className="text-[10px] uppercase tracking-wider text-[var(--muted-soft)]">
                    {TAG_DIMENSION_LABELS[tag.dimension]}
                  </span>
                  <span className="text-[var(--muted-soft)]">·</span>
                </>
              )}
              <span className="font-medium text-[var(--foreground)]">#{tag.label}</span>
              <button
                type="button"
                onClick={() => handleRemove(tag.label)}
                aria-label={`Remover etiqueta ${tag.label}`}
                className="ml-0.5 flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--status-alert)]"
              >
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <label htmlFor={inputId} className="sr-only">
          Etiqueta
        </label>
        <input
          id={inputId}
          type="text"
          value={inputVal}
          onChange={(e) => setInputVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              appendTag(inputVal);
            }
          }}
          placeholder={placeholder}
          className="min-w-[160px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:border-[var(--accent)] focus:outline-none sm:text-xs"
        />
        {showDimensionSelect && (
          <select
            value={dimension}
            onChange={(e) => setDimension(e.target.value as TagDimension)}
            aria-label="Dimensão da etiqueta"
            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-base text-[var(--foreground)] sm:text-xs"
          >
            {(Object.keys(TAG_DIMENSION_LABELS) as TagDimension[]).map((dim) => (
              <option key={dim} value={dim}>
                {TAG_DIMENSION_LABELS[dim]}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={() => appendTag(inputVal)}
          disabled={!inputVal.replace(/^#+/, '').trim()}
          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-45 sm:min-h-[36px]"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          <span>Adicionar</span>
        </button>
      </div>

      {suggestions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-[var(--muted)]">
            {inputVal.trim() ? 'Sugestões correspondentes:' : 'Etiquetas frequentes:'}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((sug) => (
              <button
                key={sug.label}
                type="button"
                onClick={() => appendTag(sug.label)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
              >
                <span>#{sug.label}</span>
                <span className="font-mono-tabular text-[10px] text-[var(--muted-soft)]">
                  {sug.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
