import React, { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Check, Pencil, Plus, Target, Trash2, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import type { FinanceOutletContext } from '../Shell';
import { CategoryIcon } from '../CategoryIcon';
import { apRefMonth, isExcludedRow, spendBy } from '../../utils/analytics';
import { catMetaOf } from '../../utils/financeRules';
import { brl, curYM, dim, mname, pct, sum } from '../../utils/format';

export const BudgetsView: React.FC = () => {
  const { allTransactions, configs, updateConfig, showToast } = useFinance();
  const { ap } = useOutletContext<FinanceOutletContext>();

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;
  const excFn = (r: (typeof allTransactions)[number]) =>
    isExcludedRow(r, configs.categorias, ignoreNeutral);

  const defaultMonth = useMemo(
    () => apRefMonth(ap, allTransactions, excFn),
    [ap, allTransactions, configs.categorias, ignoreNeutral]
  );

  const [month, setMonth] = useState(defaultMonth);
  useEffect(() => {
    setMonth(defaultMonth);
  }, [defaultMonth]);

  const [newCat, setNewCat] = useState(configs.categorias.out[0] || '');
  const [newVal, setNewVal] = useState('');
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [editingVal, setEditingVal] = useState('');

  const spentMap = useMemo(
    () => spendBy(allTransactions, month, excFn),
    [allTransactions, month, configs.categorias, ignoreNeutral]
  );

  const entries = useMemo(
    () =>
      Object.entries(configs.metas.tetos)
        .filter(([, v]) => v > 0)
        .sort((a, b) => (spentMap[b[0]] || 0) / b[1] - (spentMap[a[0]] || 0) / a[1]),
    [configs.metas.tetos, spentMap]
  );

  const totalTeto = sum(entries.map(([, t]) => t));
  const totalSpent = sum(entries.map(([c]) => spentMap[c] || 0));

  const isCur = month === curYM();
  const daysInM = dim(month);
  const todayDay = new Date().getDate();
  const daysLeft = isCur ? Math.max(1, daysInM - todayDay + 1) : 0;

  const handleAddOrUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    const numVal = Number(newVal.replace(',', '.'));
    if (!newCat || !Number.isFinite(numVal) || numVal <= 0) {
      showToast('Informe categoria e valor positivo para a meta.');
      return;
    }
    updateConfig('metas', {
      ...configs.metas,
      tetos: { ...configs.metas.tetos, [newCat]: Math.round(numVal * 100) / 100 },
    });
    setNewVal('');
    showToast(`Meta de "${newCat}" salva em ${brl(numVal)}.`);
  };

  const handleSaveInlineEdit = (cat: string) => {
    const numVal = Number(editingVal.replace(',', '.'));
    if (!Number.isFinite(numVal) || numVal <= 0) {
      showToast('Informe um valor positivo válido.');
      return;
    }
    updateConfig('metas', {
      ...configs.metas,
      tetos: { ...configs.metas.tetos, [cat]: Math.round(numVal * 100) / 100 },
    });
    setEditingCat(null);
    setEditingVal('');
    showToast(`Meta de "${cat}" atualizada para ${brl(numVal)}.`);
  };

  const handleRemove = (cat: string) => {
    const nextTetos = { ...configs.metas.tetos };
    delete nextTetos[cat];
    updateConfig('metas', { ...configs.metas, tetos: nextTetos });
    if (editingCat === cat) setEditingCat(null);
    showToast(`Meta de "${cat}" removida.`);
  };

  return (
    <div className="space-y-2.5 sm:space-y-4">
      <div className="card !p-3.5 sm:!p-5 flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
        <div className="min-w-0">
          <h2 className="!m-0 !pb-0.5 text-sm font-semibold leading-tight sm:text-lg">
            Metas de Orçamento
          </h2>
          <p className="m-0 text-[10px] leading-tight text-[var(--muted)] sm:text-xs">
            Defina tetos mensais por categoria e acompanhe a folga diária em {mname(month)}.
          </p>
        </div>
        <label className="flex min-w-0 items-center justify-between gap-2 text-[10px] font-medium text-[var(--muted)] sm:w-44 sm:shrink-0 sm:flex-col sm:items-stretch sm:gap-0 sm:text-xs">
          <span className="shrink-0">Mês de referência</span>
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="pf-input min-w-0 flex-1 !py-1 !px-2 sm:mt-1 sm:w-full tabular-nums"
          />
        </label>
      </div>

      {/* Add / Update Budget Form */}
      <form
        onSubmit={handleAddOrUpdate}
        className="card !p-3.5 sm:!p-5 grid grid-cols-2 gap-1.5 sm:grid-cols-12 sm:items-end sm:gap-3"
      >
        <label className="col-span-2 min-w-0 text-[10px] font-medium text-[var(--muted)] sm:col-span-5 sm:text-xs">
          Categoria de saída
          <select
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            className="pf-select mt-0.5 w-full !py-1 !px-2 sm:mt-1"
          >
            {configs.categorias.out.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="col-span-1 min-w-0 text-[10px] font-medium text-[var(--muted)] sm:col-span-4 sm:text-xs">
          Teto mensal (R$)
          <input
            type="number"
            step="0.01"
            min="1"
            value={newVal}
            onChange={(e) => setNewVal(e.target.value)}
            placeholder="Ex: 850.00"
            className="pf-input mt-0.5 w-full !py-1 !px-2 font-mono-tabular tabular-nums sm:mt-1"
          />
        </label>
        <div className="col-span-1 self-end sm:col-span-3">
          <button type="submit" className="btn btn-primary btn--sm w-full !px-2 sm:!min-h-[2.25rem]">
            <Plus size={14} />
            <span className="text-xs">Definir meta</span>
          </button>
        </div>
      </form>

      {/* Overall Summary */}
      {entries.length > 0 && (
        <div className="card space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold sm:text-sm">
              <Target size={16} className="text-[var(--accent)]" />
              <span>Resumo Global ({mname(month)})</span>
            </div>
            <div className="font-mono-tabular text-xs tabular-nums sm:text-sm">
              <strong>{brl(totalSpent)}</strong> de{' '}
              <span className="text-[var(--muted)]">{brl(totalTeto)}</span> (
              {pct(totalTeto > 0 ? (totalSpent / totalTeto) * 100 : 0)})
            </div>
          </div>
          <div className="bar">
            <i
              className={
                totalSpent > totalTeto ? 'over' : totalSpent > totalTeto * 0.8 ? 'warn' : ''
              }
              style={{
                width: `${Math.min(100, totalTeto > 0 ? (totalSpent / totalTeto) * 100 : 0)}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Goal Cards */}
      {entries.length === 0 ? (
        <div className="card py-10 text-center text-sm text-[var(--muted)]">
          Nenhuma meta cadastrada ainda. Use o formulário acima ou aplique um perfil na aba Insights.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {entries.map(([cat, teto]) => {
            const spent = spentMap[cat] || 0;
            const ratio = teto > 0 ? (spent / teto) * 100 : 0;
            const left = teto - spent;
            const meta = catMetaOf(cat, configs.categorias);
            const isEditing = editingCat === cat;

            return (
              <div key={cat} className="card space-y-2 !p-3.5 sm:!p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-white sm:h-7 sm:w-7"
                      style={{ backgroundColor: meta.color }}
                    >
                      <CategoryIcon name={meta.icon} size={13} />
                    </span>
                    <span className="truncate text-xs font-semibold sm:text-sm">{cat}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingCat(null);
                        } else {
                          setEditingCat(cat);
                          setEditingVal(String(teto));
                        }
                      }}
                      className="icon-square-btn icon-square-btn--xs"
                      aria-label={`Editar meta de ${cat}`}
                      title="Editar teto"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(cat)}
                      className="icon-square-btn icon-square-btn--xs hover:text-[var(--status-alert)]"
                      aria-label={`Remover meta de ${cat}`}
                      title="Excluir meta"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] p-2">
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={editingVal}
                      onChange={(e) => setEditingVal(e.target.value)}
                      className="pf-input min-w-0 flex-1 font-mono-tabular tabular-nums"
                      autoFocus
                      aria-label={`Novo teto para ${cat}`}
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveInlineEdit(cat)}
                      className="btn btn-primary btn--xs"
                    >
                      <Check size={12} />
                      <span>Salvar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCat(null)}
                      className="btn btn-secondary btn--xs"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-baseline justify-between gap-2 font-mono-tabular text-xs tabular-nums sm:text-sm">
                    <span className="min-w-0 truncate">
                      <strong className={spent > teto ? 'text-[var(--status-alert)]' : ''}>
                        {brl(spent)}
                      </strong>{' '}
                      <span className="text-[11px] text-[var(--muted)] sm:text-xs">
                        / {brl(teto)}
                      </span>
                    </span>
                    <span
                      className={`bdg shrink-0 !text-[10px] sm:!text-[11px] ${
                        spent > teto ? 'off' : ratio >= 80 ? 'warn' : 'on'
                      }`}
                    >
                      {pct(ratio)}
                    </span>
                  </div>
                )}

                <div className="bar">
                  <i
                    className={spent > teto ? 'over' : ratio >= 80 ? 'warn' : ''}
                    style={{ width: `${Math.min(100, ratio)}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--muted)] tabular-nums sm:text-xs">
                  <span>
                    {left >= 0
                      ? `Disponível: ${brl(left)}`
                      : `Excedido em ${brl(Math.abs(left))}`}
                  </span>
                  {daysLeft > 0 && left > 0 && <span>{brl(left / daysLeft)} / dia restante</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
