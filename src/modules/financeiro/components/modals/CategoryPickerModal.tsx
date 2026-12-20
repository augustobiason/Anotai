import React, { useState } from 'react';
import { X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import { CAT_ICONS, PAL } from '../../utils/financeRules';
import { safeHex } from '../../utils/format';
import { CategoryIcon } from '../CategoryIcon';

interface CategoryPickerModalProps {
  category: string;
  initialColor: string;
  initialIcon: string;
  existingNames?: string[];
  onSave: (color: string, icon: string, newName?: string) => void;
  onClose: () => void;
}

export const CategoryPickerModal: React.FC<CategoryPickerModalProps> = ({
  category,
  initialColor,
  initialIcon,
  existingNames = [],
  onSave,
  onClose,
}) => {
  const [name, setName] = useState(category);
  const [color, setColor] = useState(safeHex(initialColor, '#A94A2A'));
  const [icon, setIcon] = useState(initialIcon || 'tag');
  const [err, setErr] = useState('');

  const handleConfirm = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setErr('Informe o nome da categoria.');
      return;
    }
    if (trimmed !== category && existingNames.includes(trimmed)) {
      setErr('Já existe outra categoria com este nome.');
      return;
    }
    onSave(color, icon, trimmed !== category ? trimmed : undefined);
    onClose();
  };

  const swipe = useSwipeToDismiss({ onClose });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Personalizar categoria ${category}`}
    >
      <div
        className="w-full max-w-md rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-white"
              style={{ backgroundColor: color }}
            >
              <CategoryIcon name={icon} size={16} />
            </span>
            <h3 className="!m-0 !bg-none !p-0 truncate text-base font-semibold">
              {name.trim() || category}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="icon-square-btn" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <label className="mb-4 block text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
          Nome da categoria
          <input
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (err) setErr('');
            }}
            className="pf-input mt-1.5 w-full font-normal normal-case tracking-normal"
          />
          {err && (
            <span className="mt-1 block text-[11px] font-medium normal-case tracking-normal text-[var(--status-alert)]">
              {err}
            </span>
          )}
        </label>

        <div className="mb-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            Cor da categoria
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {PAL.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setColor(p)}
                className={`h-7 w-7 rounded-[var(--radius-sm)] border-2 transition-transform ${
                  color.toLowerCase() === p.toLowerCase()
                    ? 'scale-110 border-[var(--foreground)]'
                    : 'border-transparent'
                }`}
                style={{ backgroundColor: p }}
                aria-label={`Selecionar cor ${p}`}
              />
            ))}
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(safeHex(e.target.value, color))}
              className="h-7 w-10 cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-transparent p-0.5"
              aria-label="Cor personalizada"
            />
          </div>
        </div>

        <div className="mb-5">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            Ícone
          </div>
          <div className="grid grid-cols-6 gap-1.5 max-h-52 overflow-y-auto p-0.5">
            {CAT_ICONS.map((ic) => {
              const selected = icon === ic;
              return (
                <button
                  key={ic}
                  type="button"
                  onClick={() => setIcon(ic)}
                  className={`flex h-10 items-center justify-center rounded-[var(--radius-md)] border transition-colors ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                  }`}
                  aria-label={`Ícone ${ic}`}
                  aria-pressed={selected}
                >
                  <CategoryIcon name={ic} size={17} />
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            Cancelar
          </button>
          <button type="button" onClick={handleConfirm} className="btn btn-primary">
            Salvar alterações
          </button>
        </div>
      </div>
    </div>
  );
};
