import React, { useMemo, useState } from 'react';
import { Lock, Trash2, Users, X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import type { Modality, Transaction, TxKind } from '../../types/finance';
import { useFinance } from '../../context/FinanceContext';
import { allCatsOf, MODS } from '../../utils/financeRules';
import {
  calculateSplitAmounts,
  clampSplitPercentage,
  restorePrivateAmount,
  round2,
} from '../../utils/coupleSplit';
import { brl } from '../../utils/format';
import { CoupleSplitModal } from './CoupleSplitModal';

interface TxEditModalProps {
  tx: Transaction;
  onCategoryChanged?: (updatedTx: Transaction, prevCat: string, nextCat: string) => void;
  onClose: () => void;
}

const PRESETS = [
  { label: '50/50', pct: 50 },
  { label: '60/40', pct: 60 },
  { label: '70/30', pct: 70 },
] as const;

export const TxEditModal: React.FC<TxEditModalProps> = ({ tx, onCategoryChanged, onClose }) => {
  const {
    configs,
    partnerLink,
    coupleId,
    coupleModeEnabled,
    isTestMode,
    updateTransaction,
    deleteTransaction,
    shareTransactionsWithCouple,
    makeTransactionsPrivate,
    showToast,
  } = useFinance();

  const cats = allCatsOf(configs.categorias);
  const banks = [
    ...new Set(configs.formatos.formats.map((f) => f.name).concat(tx.bank ? [tx.bank] : [])),
  ].filter(Boolean);

  const wasShared = Boolean(
    tx.coupleId || tx.sharedTxId || tx.sharedWith || tx.isRemoteCoupleShare
  );
  const hasCoupleSpace = coupleModeEnabled && Boolean(partnerLink || coupleId || isTestMode || wasShared);
  const partnerLabel = partnerLink?.partnerName || tx.paidByName || 'Parceiro';

  const initialFullTotal = restorePrivateAmount(tx);
  const initialSplitPct =
    typeof tx.splitPercentage === 'number' && Number.isFinite(tx.splitPercentage)
      ? clampSplitPercentage(tx.splitPercentage)
      : 50;

  const [date, setDate] = useState(tx.date);
  const [valStr, setValStr] = useState(String(tx.val));
  const [desc, setDesc] = useState(tx.desc);
  const [bank, setBank] = useState(tx.bank);
  const [cat, setCat] = useState(tx.cat);
  const [mod, setMod] = useState<Modality>(tx.mod);
  const [kind, setKind] = useState<TxKind>(tx.kind);
  const [ign, setIgn] = useState(tx.ign);

  const [shareEnabled, setShareEnabled] = useState(wasShared);
  const [totalStr, setTotalStr] = useState(String(initialFullTotal));
  const [pctStr, setPctStr] = useState(String(initialSplitPct));
  const [splitConfirmOpen, setSplitConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const parsedTotal = useMemo(() => {
    const n = Number(totalStr.replace(',', '.'));
    return Number.isFinite(n) ? round2(n) : initialFullTotal;
  }, [totalStr, initialFullTotal]);

  const parsedPct = useMemo(() => {
    const n = Number(pctStr.replace(',', '.'));
    return Number.isFinite(n) ? clampSplitPercentage(n) : 50;
  }, [pctStr]);

  const splitPreview = useMemo(
    () => calculateSplitAmounts(parsedTotal, parsedPct),
    [parsedTotal, parsedPct]
  );

  const applySplitValues = (totalSigned: number, pct: number) => {
    const calc = calculateSplitAmounts(totalSigned, pct);
    setTotalStr(String(calc.totalVal));
    setPctStr(String(calc.splitPercentage));
    setValStr(String(calc.myVal));
  };

  const handleToggleShare = (checked: boolean) => {
    if (checked) {
      const currentVal = Number(valStr.replace(',', '.'));
      const baseTotal = wasShared
        ? parsedTotal
        : Number.isFinite(currentVal)
          ? round2(currentVal)
          : initialFullTotal;
      setTotalStr(String(baseTotal));
      setSplitConfirmOpen(true);
      return;
    }

    // Reverting to private: restore 100% of original total
    setShareEnabled(false);
    const restoredTotal = Number.isFinite(parsedTotal) && parsedTotal !== 0 ? parsedTotal : initialFullTotal;
    setValStr(String(restoredTotal));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const cleanDesc = desc.trim();
    const cleanBank = bank.trim();
    const parsedVal = Number(valStr.replace(',', '.'));
    if (!date || !Number.isFinite(parsedVal) || !cleanDesc) {
      showToast('Preencha data, descrição e valor válido.');
      return;
    }

    setSaving(true);
    try {
      if (shareEnabled && hasCoupleSpace) {
        const effectiveTotal = Number.isFinite(parsedTotal) ? parsedTotal : round2(parsedVal);
        const calc = calculateSplitAmounts(effectiveTotal, parsedPct);

        updateTransaction(tx.id, {
          date,
          val: calc.myVal,
          totalVal: calc.totalVal,
          splitPercentage: calc.splitPercentage,
          desc: cleanDesc,
          bank: cleanBank,
          cat,
          mod,
          kind,
          ign,
        });

        await shareTransactionsWithCouple([tx.id], calc.splitPercentage);

        if (cat !== tx.cat && cat.trim()) {
          onCategoryChanged?.(
            {
              ...tx,
              date,
              val: calc.myVal,
              totalVal: calc.totalVal,
              splitPercentage: calc.splitPercentage,
              desc: cleanDesc,
              bank: cleanBank,
              cat,
              mod,
              kind,
              ign,
            },
            tx.cat,
            cat
          );
        }
        onClose();
        return;
      }

      const roundedVal = round2(parsedVal);
      if (!shareEnabled && wasShared) {
        updateTransaction(tx.id, {
          date,
          val: roundedVal,
          totalVal: null,
          splitPercentage: null,
          desc: cleanDesc,
          bank: cleanBank,
          cat,
          mod,
          kind,
          ign,
        });
        await makeTransactionsPrivate([tx.id]);
      } else {
        updateTransaction(tx.id, {
          date,
          val: roundedVal,
          desc: cleanDesc,
          bank: cleanBank,
          cat,
          mod,
          kind,
          ign,
        });
        showToast('Lançamento atualizado.');
      }

      if (cat !== tx.cat && cat.trim()) {
        onCategoryChanged?.(
          {
            ...tx,
            date,
            val: roundedVal,
            desc: cleanDesc,
            bank: cleanBank,
            cat,
            mod,
            kind,
            ign,
            coupleId: shareEnabled ? tx.coupleId : null,
            sharedWith: shareEnabled ? tx.sharedWith : null,
          },
          tx.cat,
          cat
        );
      }
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar lançamento.');
    } finally {
      setSaving(false);
    }
  };

  const swipe = useSwipeToDismiss({
    enabled: !saving,
    onClose,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Editar lançamento"
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        onClick={(e) => e.stopPropagation()}
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="!m-0 !bg-none !p-0 text-base font-semibold">Editar lançamento</h3>
            {tx.isRemoteCoupleShare && (
              <p className="text-xs text-[var(--muted)]">
                Lançamento compartilhado por {tx.paidByName || partnerLabel}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="icon-square-btn min-h-[44px] min-w-[44px]"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-[var(--muted)]">
            Data
            <input
              type="date"
              value={date}
              disabled={saving}
              onChange={(e) => setDate(e.target.value)}
              className="pf-input mt-1 min-h-[44px] w-full tabular-nums"
              required
            />
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            {shareEnabled ? 'Sua parte no extrato (negativo = saída)' : 'Valor (negativo = saída)'}
            <input
              type="number"
              step="0.01"
              value={valStr}
              disabled={saving || shareEnabled}
              onChange={(e) => setValStr(e.target.value)}
              className="pf-input mt-1 min-h-[44px] w-full font-mono-tabular tabular-nums disabled:opacity-75"
              required
            />
          </label>
          <label className="block text-xs font-medium text-[var(--muted)] sm:col-span-2">
            Descrição
            <input
              type="text"
              value={desc}
              disabled={saving}
              onChange={(e) => setDesc(e.target.value)}
              className="pf-input mt-1 min-h-[44px] w-full"
              required
            />
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            Banco / Origem
            <input
              type="text"
              list="pf-edit-banks"
              value={bank}
              disabled={saving}
              onChange={(e) => setBank(e.target.value)}
              className="pf-input mt-1 min-h-[44px] w-full"
            />
            <datalist id="pf-edit-banks">
              {banks.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            Categoria
            <select
              value={cat}
              disabled={saving}
              onChange={(e) => setCat(e.target.value)}
              className="pf-select mt-1 min-h-[44px] w-full"
            >
              <option value="">Sem categoria</option>
              {cats.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            Modalidade
            <select
              value={mod}
              disabled={saving}
              onChange={(e) => setMod(e.target.value as Modality)}
              className="pf-select mt-1 min-h-[44px] w-full"
            >
              {MODS.map((m) => (
                <option key={m || 'none'} value={m}>
                  {m || '—'}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            Tipo
            <select
              value={kind}
              disabled={saving}
              onChange={(e) => setKind(e.target.value as TxKind)}
              className="pf-select mt-1 min-h-[44px] w-full"
            >
              <option value="">—</option>
              <option value="fixa">Fixa</option>
              <option value="variavel">Variável</option>
            </select>
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-[var(--foreground)] sm:col-span-2">
            <input
              type="checkbox"
              checked={ign}
              disabled={saving}
              onChange={(e) => setIgn(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Ignorar nas análises</span>
          </label>
        </div>

        {/* Couple Real-Time Split Section */}
        {coupleModeEnabled && (
          <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
          {hasCoupleSpace ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={shareEnabled}
                    disabled={saving}
                    onChange={(e) => handleToggleShare(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <Users size={14} className="text-[var(--accent)]" />
                  <span>Compartilhar com casal ({partnerLabel})</span>
                </label>
                {shareEnabled && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleShare(false)}
                    className="btn btn-secondary btn--xs min-h-[36px]"
                  >
                    <Lock size={12} />
                    <span>Tornar privado (100%)</span>
                  </button>
                )}
              </div>

              {shareEnabled && (
                <div className="space-y-2.5 border-t border-[var(--border)] pt-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {PRESETS.map((preset) => {
                      const active = Math.abs(parsedPct - preset.pct) < 0.01;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={saving}
                          onClick={() => applySplitValues(parsedTotal, preset.pct)}
                          aria-pressed={active}
                          className={`min-h-[40px] rounded-[var(--radius-sm)] border px-2 text-xs font-semibold tabular-nums transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="text-[11px] font-medium text-[var(--muted)]">
                      Valor Total (R$ sinalizado)
                      <input
                        type="number"
                        step="0.01"
                        disabled={saving}
                        value={totalStr}
                        onChange={(e) => {
                          setTotalStr(e.target.value);
                          const nextT = Number(e.target.value.replace(',', '.'));
                          if (Number.isFinite(nextT)) {
                            const calc = calculateSplitAmounts(nextT, parsedPct);
                            setValStr(String(calc.myVal));
                          }
                        }}
                        className="pf-input mt-1 min-h-[40px] w-full font-mono-tabular tabular-nums"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-[var(--muted)]">
                      Sua parte (%)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="1"
                        disabled={saving}
                        value={pctStr}
                        onChange={(e) => {
                          setPctStr(e.target.value);
                          const nextP = Number(e.target.value.replace(',', '.'));
                          if (Number.isFinite(nextP)) {
                            const calc = calculateSplitAmounts(parsedTotal, nextP);
                            setValStr(String(calc.myVal));
                          }
                        }}
                        className="pf-input mt-1 min-h-[40px] w-full font-mono-tabular tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs tabular-nums">
                    <span>
                      Sua parte ({splitPreview.splitPercentage}%):{' '}
                      <strong className="font-mono-tabular">{brl(splitPreview.myAbs)}</strong>
                    </span>
                    <span>
                      {partnerLabel} ({splitPreview.partnerPercentage}%):{' '}
                      <strong className="font-mono-tabular text-[var(--accent)]">
                        {brl(splitPreview.partnerAbs)}
                      </strong>
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <Users size={14} className="shrink-0" />
              <span>
                Para dividir este lançamento em tempo real como Casal, vincule o e-mail ou UID em{' '}
                <strong>Configurações → Acesso &amp; Casal</strong>.
              </span>
            </div>
          )}
        </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              deleteTransaction(tx.id);
              onClose();
            }}
            className="btn btn-danger btn--sm min-h-[44px]"
          >
            <Trash2 size={14} />
            <span>Excluir</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="btn btn-secondary min-h-[44px]"
            >
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="btn btn-primary min-h-[44px]">
              {saving ? 'Salvando...' : 'Salvar alterações'}
            </button>
          </div>
        </div>
      </form>

      {splitConfirmOpen && (
        <CoupleSplitModal
          partnerName={partnerLabel}
          initialPercentage={50}
          totalSignedAmount={parsedTotal}
          onConfirm={(pct) => {
            setShareEnabled(true);
            applySplitValues(parsedTotal, pct);
            setSplitConfirmOpen(false);
          }}
          onCancel={() => setSplitConfirmOpen(false)}
        />
      )}
    </div>
  );
};
