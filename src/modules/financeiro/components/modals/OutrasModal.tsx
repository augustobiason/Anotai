import React from 'react';
import { X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import { brl, pct } from '../../utils/format';

interface OutrasItem {
  label: string;
  value: number;
  color: string;
}

interface OutrasModalProps {
  title: string;
  total: number;
  items: OutrasItem[];
  onClose: () => void;
}

export const OutrasModal: React.FC<OutrasModalProps> = ({ title, total, items, onClose }) => {
  const swipe = useSwipeToDismiss({ onClose });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-md rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="mb-3 flex items-center justify-between">
          <h3 className="!m-0 !bg-none !p-0 text-base font-semibold">{title}</h3>
          <button type="button" onClick={onClose} className="icon-square-btn" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
        <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
          {items.map((item) => {
            const share = total > 0 ? (item.value / total) * 100 : 0;
            return (
              <div
                key={item.label}
                className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate font-medium">{item.label}</span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0 font-mono-tabular tabular-nums">
                  <span className="text-xs text-[var(--muted)]">{pct(share)}</span>
                  <span className="font-semibold">{brl(item.value)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
