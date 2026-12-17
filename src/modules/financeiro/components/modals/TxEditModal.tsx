import React, { useState } from 'react';
import { Split, Trash2, Users, X } from 'lucide-react';
import type { Modality, Transaction, TxKind } from '../../types/finance';
import { useFinance } from '../../context/FinanceContext';
import { allCatsOf, MODS } from '../../utils/financeRules';

interface TxEditModalProps {
  tx: Transaction;
  onCategoryChanged?: (updatedTx: Transaction, prevCat: string, nextCat: string) => void;
  onClose: () => void;
}

export const TxEditModal: React.FC<TxEditModalProps> = ({ tx, onCategoryChanged, onClose }) => {
  const {
    configs,
    partnerLink,
    updateTransaction,
    deleteTransaction,
    shareTransactionWithPartner,
    showToast,
  } = useFinance();
  const cats = allCatsOf(configs.categorias);
  const banks = [
    ...new Set(configs.formatos.formats.map((f) => f.name).concat(tx.bank ? [tx.bank] : [])),
  ].filter(Boolean);

  const [date, setDate] = useState(tx.date);
  const [valStr, setValStr] = useState(String(tx.val));
  const [desc, setDesc] = useState(tx.desc);
  const [bank, setBank] = useState(tx.bank);
  const [cat, setCat] = useState(tx.cat);
  const [mod, setMod] = useState<Modality>(tx.mod);
  const [kind, setKind] = useState<TxKind>(tx.kind);
  const [ign, setIgn] = useState(tx.ign);

  // Punctual sharing with linked partner
  const [shareEnabled, setShareEnabled] = useState(Boolean(tx.sharedWith));
  const initialTotal = tx.sharedWith ? tx.sharedWith.totalVal : tx.val;
  const initialMyVal = tx.sharedWith ? tx.sharedWith.myVal : Math.round((tx.val / 2) * 100) / 100;
  const initialPartnerVal = tx.sharedWith
    ? tx.sharedWith.partnerVal
    : Math.round((initialTotal - initialMyVal) * 100) / 100;

  const [totalStr, setTotalStr] = useState(String(initialTotal));
  const [myShareStr, setMyShareStr] = useState(String(initialMyVal));
  const [partnerShareStr, setPartnerShareStr] = useState(String(initialPartnerVal));

  const handleSplitEqually = (totalNum?: number) => {
    const t = typeof totalNum === 'number' ? totalNum : Number(totalStr.replace(',', '.'));
    if (!Number.isFinite(t)) return;
    const half = Math.round((t / 2) * 100) / 100;
    const rest = Math.round((t - half) * 100) / 100;
    setMyShareStr(String(half));
    setPartnerShareStr(String(rest));
    setValStr(String(half));
  };

  const handleToggleShare = (checked: boolean) => {
    setShareEnabled(checked);
    if (checked) {
      const curVal = Number(valStr.replace(',', '.'));
      const total = tx.sharedWith
        ? tx.sharedWith.totalVal
        : Number.isFinite(curVal)
          ? curVal
          : tx.val;
      setTotalStr(String(total));
      if (!tx.sharedWith) {
        handleSplitEqually(total);
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedVal = Number(valStr.replace(',', '.'));
    if (!date || !Number.isFinite(parsedVal) || !desc.trim()) {
      showToast('Preencha data, descrição e valor válido.');
      return;
    }

    if (shareEnabled && partnerLink) {
      const totalNum = Number(totalStr.replace(',', '.'));
      const myNum = Number(myShareStr.replace(',', '.'));
      const partnerNum = Number(partnerShareStr.replace(',', '.'));
      if (!Number.isFinite(totalNum) || !Number.isFinite(myNum) || !Number.isFinite(partnerNum)) {
        showToast('Informe valores válidos para a divisão compartilhada.');
        return;
      }

      const roundedMyVal = Math.round(myNum * 100) / 100;
      updateTransaction(tx.id, {
        date,
        val: roundedMyVal,
        desc: desc.trim(),
        bank: bank.trim(),
        cat,
        mod,
        kind,
        ign,
      });
      if (cat !== tx.cat && cat.trim()) {
        onCategoryChanged?.(
          {
            ...tx,
            date,
            val: roundedMyVal,
            desc: desc.trim(),
            bank: bank.trim(),
            cat,
            mod,
            kind,
            ign,
          },
          tx.cat,
          cat
        );
      }

      try {
        await shareTransactionWithPartner(tx.id, totalNum, myNum, partnerNum);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao enviar referência compartilhada.');
      }
      onClose();
      return;
    }

    const roundedVal = Math.round(parsedVal * 100) / 100;
    updateTransaction(tx.id, {
      date,
      val: roundedVal,
      desc: desc.trim(),
      bank: bank.trim(),
      cat,
      mod,
      kind,
      ign,
      sharedWith: shareEnabled ? tx.sharedWith : null,
    });
    if (cat !== tx.cat && cat.trim()) {
      onCategoryChanged?.(
        {
          ...tx,
          date,
          val: roundedVal,
          desc: desc.trim(),
          bank: bank.trim(),
          cat,
          mod,
          kind,
          ign,
          sharedWith: shareEnabled ? tx.sharedWith : null,
        },
        tx.cat,
        cat
      );
    }
    showToast('Lançamento atualizado.');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Editar lançamento"
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)]"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="!m-0 !bg-none !p-0 text-base font-semibold">Editar lançamento</h3>
          <button type="button" onClick={onClose} className="icon-square-btn" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-[var(--muted)]">
            Data
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="pf-input mt-1 w-full tabular-nums"
              required
            />
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            Valor (negativo = saída)
            <input
              type="number"
              step="0.01"
              value={valStr}
              onChange={(e) => setValStr(e.target.value)}
              className="pf-input mt-1 w-full font-mono-tabular tabular-nums"
              required
            />
          </label>
          <label className="block text-xs font-medium text-[var(--muted)] sm:col-span-2">
            Descrição
            <input
              type="text"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className="pf-input mt-1 w-full"
              required
            />
          </label>
          <label className="block text-xs font-medium text-[var(--muted)]">
            Banco / Origem
            <input
              type="text"
              list="pf-edit-banks"
              value={bank}
              onChange={(e) => setBank(e.target.value)}
              className="pf-input mt-1 w-full"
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
              onChange={(e) => setCat(e.target.value)}
              className="pf-select mt-1 w-full"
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
              onChange={(e) => setMod(e.target.value as Modality)}
              className="pf-select mt-1 w-full"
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
              onChange={(e) => setKind(e.target.value as TxKind)}
              className="pf-select mt-1 w-full"
            >
              <option value="">—</option>
              <option value="fixa">Fixa</option>
              <option value="variavel">Variável</option>
            </select>
          </label>
          <label className="flex items-center gap-2 pt-1 text-xs font-medium text-[var(--foreground)] cursor-pointer sm:col-span-2">
            <input
              type="checkbox"
              checked={ign}
              onChange={(e) => setIgn(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Ignorar nas análises</span>
          </label>
        </div>

        {/* Punctual Sharing with Linked Partner */}
        <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
          {partnerLink ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={shareEnabled}
                    onChange={(e) => handleToggleShare(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <Users size={14} className="text-[var(--accent)]" />
                  <span>Compartilhar pontualmente (Casal · {partnerLink.partnerName})</span>
                </label>
                {shareEnabled && (
                  <button
                    type="button"
                    onClick={() => handleSplitEqually()}
                    className="btn btn-secondary btn--xs"
                  >
                    <Split size={12} />
                    <span>Dividir 50/50</span>
                  </button>
                )}
              </div>

              {shareEnabled && (
                <>
                  <p className="text-[11px] text-[var(--muted)]">
                    Envia uma referência deste lançamento para validação no perfil de{' '}
                    {partnerLink.partnerName}. O valor salvo no seu extrato será a sua parte.
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="text-[11px] font-medium text-[var(--muted)]">
                      Valor Total
                      <input
                        type="number"
                        step="0.01"
                        value={totalStr}
                        onChange={(e) => {
                          setTotalStr(e.target.value);
                          const t = Number(e.target.value.replace(',', '.'));
                          const m = Number(myShareStr.replace(',', '.'));
                          if (Number.isFinite(t) && Number.isFinite(m)) {
                            setPartnerShareStr(String(Math.round((t - m) * 100) / 100));
                          }
                        }}
                        className="pf-input mt-1 w-full font-mono-tabular tabular-nums"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-[var(--muted)]">
                      Minha parte
                      <input
                        type="number"
                        step="0.01"
                        value={myShareStr}
                        onChange={(e) => {
                          setMyShareStr(e.target.value);
                          setValStr(e.target.value);
                          const t = Number(totalStr.replace(',', '.'));
                          const m = Number(e.target.value.replace(',', '.'));
                          if (Number.isFinite(t) && Number.isFinite(m)) {
                            setPartnerShareStr(String(Math.round((t - m) * 100) / 100));
                          }
                        }}
                        className="pf-input mt-1 w-full font-mono-tabular tabular-nums"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-[var(--muted)]">
                      Parte do Casal ({partnerLink.partnerName})
                      <input
                        type="number"
                        step="0.01"
                        value={partnerShareStr}
                        onChange={(e) => {
                          setPartnerShareStr(e.target.value);
                          const t = Number(totalStr.replace(',', '.'));
                          const p = Number(e.target.value.replace(',', '.'));
                          if (Number.isFinite(t) && Number.isFinite(p)) {
                            const mine = Math.round((t - p) * 100) / 100;
                            setMyShareStr(String(mine));
                            setValStr(String(mine));
                          }
                        }}
                        className="pf-input mt-1 w-full font-mono-tabular tabular-nums"
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <Users size={14} className="shrink-0" />
              <span>
                Para espelhar este gasto como Casal dividindo o valor para validação, vincule o
                e-mail ou UID em <strong>Configurações → Acesso & Casal</strong>.
              </span>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
          <button
            type="button"
            onClick={() => {
              deleteTransaction(tx.id);
              onClose();
            }}
            className="btn btn-danger btn--sm"
          >
            <Trash2 size={14} />
            <span>Excluir</span>
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Salvar alterações
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
