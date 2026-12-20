import React, { useMemo } from 'react';
import { AlertTriangle, Check, GitMerge, HardDrive, RefreshCw, X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import type { Transaction } from '../../types/finance';
import type { ParsedBackupPayload } from '../../utils/exporters';
import { dmy, dupId } from '../../utils/format';

interface DriveBackupPreviewModalProps {
  fileName: string;
  sourceLabel?: string;
  parsed: ParsedBackupPayload;
  existingTransactions: Transaction[];
  onApply: (mode: 'merge' | 'replace') => void;
  onClose: () => void;
}

export const DriveBackupPreviewModal: React.FC<DriveBackupPreviewModalProps> = ({
  fileName,
  sourceLabel = 'Google Drive',
  parsed,
  existingTransactions,
  onApply,
  onClose,
}) => {
  const stats = useMemo(() => {
    const existingKeys = new Set(existingTransactions.map(dupId));
    let newCount = 0;
    let dupCount = 0;
    let minDate = '';
    let maxDate = '';

    for (const r of parsed.rows) {
      if (existingKeys.has(dupId(r))) dupCount += 1;
      else newCount += 1;
      if (!minDate || r.date < minDate) minDate = r.date;
      if (!maxDate || r.date > maxDate) maxDate = r.date;
    }

    const configSections: string[] = [];
    if (parsed.configs.categorias) configSections.push('Categorias');
    if (parsed.configs.regras) configSections.push('Regras');
    if (parsed.configs.formatos) configSections.push('Bancos');
    if (parsed.configs.metas) configSections.push('Metas');
    if (parsed.configs.assinaturas) configSections.push('Assinaturas');

    return { newCount, dupCount, minDate, maxDate, configSections };
  }, [parsed, existingTransactions]);

  const swipe = useSwipeToDismiss({ onClose });

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Pré-visualização do backup financeiro"
    >
      <div
        className="w-full max-w-lg rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <HardDrive size={18} className="shrink-0 text-[var(--accent)]" />
            <div className="min-w-0">
              <h3 className="!m-0 !bg-none !p-0 text-base font-semibold truncate">
                Confirmar restauração de backup
              </h3>
              <p className="text-xs text-[var(--muted)] truncate">
                {sourceLabel} · {fileName}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="icon-square-btn" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
            <div className="text-[var(--muted)]">Lançamentos no arquivo</div>
            <div className="mt-1 font-mono-tabular text-base font-semibold tabular-nums">
              {parsed.rows.length}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
              {stats.minDate && stats.maxDate
                ? `${dmy(stats.minDate)} – ${dmy(stats.maxDate)}`
                : 'Sem datas'}
            </div>
          </div>
          <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
            <div className="text-[var(--muted)]">Comparação com sua base</div>
            <div className="mt-1 font-mono-tabular text-base font-semibold text-[var(--status-ok)] tabular-nums">
              {stats.newCount} novo(s)
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
              {stats.dupCount} já existente(s) · {existingTransactions.length} atuais
            </div>
          </div>
        </div>

        {stats.configSections.length > 0 && (
          <p className="mt-3 text-xs text-[var(--muted)]">
            Configurações incluídas no backup:{' '}
            <strong className="text-[var(--foreground)]">
              {stats.configSections.join(', ')}
            </strong>
            .
          </p>
        )}

        <div className="mt-3 flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--status-warn)]/40 bg-[var(--status-warn-soft)] px-3 py-2.5 text-xs text-[var(--foreground)]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[var(--status-warn)]" />
          <span>
            Nenhuma alteração é aplicada automaticamente. Escolha <strong>Mesclar</strong> para
            adicionar apenas lançamentos inéditos sem apagar sua base atual, ou{' '}
            <strong>Substituir</strong> para restaurar integralmente este backup.
          </span>
        </div>

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="btn btn-secondary btn--sm">
            Cancelar
          </button>
          <button
            type="button"
            disabled={stats.newCount === 0}
            onClick={() => onApply('merge')}
            className="btn btn-secondary btn--sm"
          >
            <GitMerge size={14} />
            <span>Mesclar {stats.newCount} novo(s)</span>
          </button>
          <button
            type="button"
            onClick={() => onApply('replace')}
            className="btn btn-primary btn--sm"
          >
            {existingTransactions.length > 0 ? <RefreshCw size={14} /> : <Check size={14} />}
            <span>Substituir base atual</span>
          </button>
        </div>
      </div>
    </div>
  );
};
