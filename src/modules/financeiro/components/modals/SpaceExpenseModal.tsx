import React, { useEffect, useMemo, useState } from 'react';
import { Check, Layers, Plus, Users, X } from 'lucide-react';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import type { SharedSpace } from '../../../../types/sharedSpaces';
import { brl } from '../../utils/format';
import {
  DEFAULT_SPLIT_CATEGORIES,
  RECURRENCE_LABELS,
  SPLIT_MODE_LABELS,
  computeParticipantShares,
  parseCurrencyInput,
  roundCents,
  validatePayers,
  type SpaceExpense,
  type SpacePayerShare,
  type SpaceRecurrence,
  type SpaceSplitMode,
} from '../../utils/splitwise';

interface SpaceExpenseModalProps {
  open: boolean;
  spaces: SharedSpace[];
  initialSpaceId: string;
  currentUid: string;
  currentDisplayName: string;
  editingExpense?: SpaceExpense | null;
  onClose: () => void;
  onSave: (payload: {
    spaceId: string;
    expense: {
      id?: string;
      createdBy?: string;
      clientCreatedAt?: string;
      kind: 'expense';
      title: string;
      amount: number;
      date: string;
      category: string;
      note: string;
      recurrence: SpaceRecurrence;
      splitMode: SpaceSplitMode;
      payers: SpacePayerShare[];
      participants: Array<{ uid: string; shareValue: number; owedAmount: number }>;
    };
    consolidatePersonalShare: boolean;
    myShareAmount: number;
  }) => Promise<void>;
}

const SPLIT_MODES: SpaceSplitMode[] = ['equal', 'percentage', 'exact', 'shares'];
const RECURRENCE_OPTIONS: SpaceRecurrence[] = ['none', 'weekly', 'monthly', 'yearly'];

function memberDisplayName(
  space: SharedSpace | undefined,
  uid: string,
  currentUid: string,
  currentDisplayName: string
): string {
  if (uid === currentUid) return space?.memberNames[uid] || currentDisplayName || 'Você';
  return space?.memberNames[uid] || `Contato (${uid.slice(0, 6)})`;
}

export const SpaceExpenseModal: React.FC<SpaceExpenseModalProps> = ({
  open,
  spaces,
  initialSpaceId,
  currentUid,
  currentDisplayName,
  editingExpense,
  onClose,
  onSave,
}) => {
  const swipe = useSwipeToDismiss({ open, onClose });

  const [spaceId, setSpaceId] = useState(initialSpaceId);
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<string>('Geral');
  const [recurrence, setRecurrence] = useState<SpaceRecurrence>('none');
  const [note, setNote] = useState('');

  // Payers state
  const [multiPayer, setMultiPayer] = useState(false);
  const [singlePayerUid, setSinglePayerUid] = useState(currentUid);
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>({});

  // Split state
  const [splitMode, setSplitMode] = useState<SpaceSplitMode>('equal');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [splitInputs, setSplitInputs] = useState<Record<string, string>>({});
  const [consolidatePersonal, setConsolidatePersonal] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === spaceId) || spaces[0],
    [spaces, spaceId]
  );

  const members = useMemo(() => activeSpace?.memberIds || [], [activeSpace]);

  // Reset form on open/edit
  useEffect(() => {
    if (!open) return;
    const targetSpaceId = editingExpense?.spaceId || initialSpaceId || spaces[0]?.id || '';
    const targetSpace = spaces.find((s) => s.id === targetSpaceId) || spaces[0];
    const targetMembers = targetSpace?.memberIds || [];
    setSpaceId(targetSpace?.id || '');
    setError('');
    setSaving(false);

    if (editingExpense) {
      setTitle(editingExpense.title);
      setAmountInput(editingExpense.amount.toFixed(2).replace('.', ','));
      setDate(editingExpense.date);
      setCategory(editingExpense.category || 'Geral');
      setRecurrence(editingExpense.recurrence);
      setNote(editingExpense.note || '');
      setSplitMode(editingExpense.splitMode);

      const isMulti = editingExpense.payers.length > 1;
      setMultiPayer(isMulti);
      setSinglePayerUid(editingExpense.payers[0]?.uid || currentUid);
      const pMap: Record<string, string> = {};
      for (const p of editingExpense.payers) {
        pMap[p.uid] = p.amount.toFixed(2).replace('.', ',');
      }
      setPayerAmounts(pMap);

      setSelectedUids(editingExpense.participants.map((p) => p.uid));
      const sMap: Record<string, string> = {};
      for (const p of editingExpense.participants) {
        sMap[p.uid] = String(p.shareValue).replace('.', ',');
      }
      setSplitInputs(sMap);
      setConsolidatePersonal(false);
    } else {
      setTitle('');
      setAmountInput('');
      setDate(new Date().toISOString().slice(0, 10));
      setCategory('Geral');
      setRecurrence('none');
      setNote('');
      setMultiPayer(false);
      setSinglePayerUid(targetMembers.includes(currentUid) ? currentUid : targetMembers[0] || currentUid);
      setPayerAmounts({});
      setSplitMode('equal');
      setSelectedUids([...targetMembers]);
      const defaults: Record<string, string> = {};
      for (const m of targetMembers) {
        defaults[m] = '1';
      }
      setSplitInputs(defaults);
      setConsolidatePersonal(false);
    }
  }, [open, editingExpense, initialSpaceId, spaces, currentUid]);

  // Adjust selected members when switching space in create mode
  const handleSpaceChange = (nextSpaceId: string) => {
    setSpaceId(nextSpaceId);
    const nextSpace = spaces.find((s) => s.id === nextSpaceId);
    if (!nextSpace || editingExpense) return;
    setSelectedUids([...nextSpace.memberIds]);
    setSinglePayerUid(nextSpace.memberIds.includes(currentUid) ? currentUid : nextSpace.memberIds[0] || currentUid);
    setPayerAmounts({});
    const defaults: Record<string, string> = {};
    for (const m of nextSpace.memberIds) {
      defaults[m] = splitMode === 'shares' ? '1' : '';
    }
    setSplitInputs(defaults);
  };

  // Pre-fill helpful values when switching split mode
  const handleSplitModeChange = (nextMode: SpaceSplitMode) => {
    setSplitMode(nextMode);
    setError('');
    const total = parseCurrencyInput(amountInput);
    const count = selectedUids.length;
    if (count === 0) return;

    if (nextMode === 'percentage') {
      const equalPct = roundCents(100 / count);
      const next: Record<string, string> = {};
      selectedUids.forEach((id, idx) => {
        const val = idx === count - 1 ? roundCents(100 - equalPct * (count - 1)) : equalPct;
        next[id] = String(val).replace('.', ',');
      });
      setSplitInputs(next);
    } else if (nextMode === 'exact' && total > 0) {
      const res = computeParticipantShares(
        total,
        'equal',
        selectedUids.map((id) => ({ uid: id }))
      );
      const next: Record<string, string> = {};
      res.participants.forEach((p) => {
        next[p.uid] = p.owedAmount.toFixed(2).replace('.', ',');
      });
      setSplitInputs(next);
    } else if (nextMode === 'shares') {
      const next: Record<string, string> = {};
      selectedUids.forEach((id) => {
        const prev = Number(String(splitInputs[id] || '').replace(',', '.'));
        next[id] = Number.isFinite(prev) && prev > 0 ? String(prev) : '1';
      });
      setSplitInputs(next);
    }
  };

  const toggleParticipant = (memberUid: string) => {
    setSelectedUids((prev) =>
      prev.includes(memberUid) ? prev.filter((id) => id !== memberUid) : [...prev, memberUid]
    );
    if (error) setError('');
  };

  const amount = useMemo(() => parseCurrencyInput(amountInput), [amountInput]);

  const payers: SpacePayerShare[] = useMemo(() => {
    if (!multiPayer) {
      return singlePayerUid && amount > 0 ? [{ uid: singlePayerUid, amount }] : [];
    }
    return members
      .map((m) => ({ uid: m, amount: parseCurrencyInput(payerAmounts[m] || '') }))
      .filter((p) => p.amount > 0);
  }, [multiPayer, singlePayerUid, amount, members, payerAmounts]);

  const payerValidation = useMemo(() => validatePayers(amount, payers), [amount, payers]);

  const splitResult = useMemo(() => {
    return computeParticipantShares(
      amount,
      splitMode,
      selectedUids.map((id) => ({
        uid: id,
        rawValue:
          splitMode === 'exact'
            ? parseCurrencyInput(splitInputs[id] || '')
            : Number(String(splitInputs[id] || '').replace(',', '.')) || 0,
      }))
    );
  }, [amount, splitMode, selectedUids, splitInputs]);

  const myShareAmount = useMemo(() => {
    const mine = splitResult.participants.find((p) => p.uid === currentUid);
    return mine ? mine.owedAmount : 0;
  }, [splitResult.participants, currentUid]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSpace) {
      setError('Selecione um espaço compartilhado.');
      return;
    }
    if (!title.trim()) {
      setError('Informe uma descrição para a despesa.');
      return;
    }
    if (amount <= 0) {
      setError('Informe um valor maior que R$ 0,00.');
      return;
    }
    if (!payerValidation.isValid) {
      setError(payerValidation.errorMessage);
      return;
    }
    if (!splitResult.isValid) {
      setError(splitResult.errorMessage);
      return;
    }

    setSaving(true);
    setError('');
    try {
      await onSave({
        spaceId: activeSpace.id,
        expense: {
          ...(editingExpense
            ? {
                id: editingExpense.id,
                createdBy: editingExpense.createdBy,
                clientCreatedAt: editingExpense.clientCreatedAt,
              }
            : {}),
          kind: 'expense',
          title: title.trim(),
          amount,
          date,
          category: category || 'Geral',
          note: note.trim(),
          recurrence,
          splitMode,
          payers,
          participants: splitResult.participants,
        },
        consolidatePersonalShare: consolidatePersonal && !editingExpense && myShareAmount > 0,
        myShareAmount,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a despesa.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={editingExpense ? 'Editar despesa dividida' : 'Nova despesa dividida'}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--background)] shadow-2xl sm:rounded-2xl"
        style={swipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...swipe.handleDragHandlers} className="shrink-0 bg-[var(--surface)] pt-1">
          <SheetDragHandle />
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 pb-3 pt-1 sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <Layers className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <h2 className="truncate font-display text-base font-semibold text-[var(--foreground)]">
                {editingExpense ? 'Editar despesa dividida' : 'Nova despesa dividida'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar modal"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-4 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-5">
          {/* Espaço */}
          {spaces.length > 1 && !editingExpense && (
            <label className="block text-xs font-medium text-[var(--muted)]">
              Amigo ou Grupo
              <select
                value={spaceId}
                onChange={(e) => handleSpaceChange(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              >
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.memberIds.length})
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Descrição & Valor */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.5fr_1fr]">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Descrição
              <input
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Ex.: Jantar, Hospedagem, Mercado..."
                maxLength={160}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              />
            </label>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Valor total (R$)
              <input
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  if (error) setError('');
                }}
                placeholder="0,00"
                className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] tabular-nums sm:text-xs"
              />
            </label>
          </div>

          {/* Data, Categoria e Recorrência */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Data
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] tabular-nums sm:text-xs"
              />
            </label>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Categoria
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              >
                {DEFAULT_SPLIT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Recorrência
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as SpaceRecurrence)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              >
                {RECURRENCE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {RECURRENCE_LABELS[opt]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Quem pagou */}
          <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--foreground)]">Quem pagou</span>
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--background)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMultiPayer(false)}
                  className={`min-h-[34px] rounded-md px-2.5 font-medium transition-colors ${
                    !multiPayer
                      ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                      : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  1 pessoa
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMultiPayer(true);
                    if (Object.keys(payerAmounts).length === 0 && singlePayerUid && amount > 0) {
                      setPayerAmounts({ [singlePayerUid]: amount.toFixed(2).replace('.', ',') });
                    }
                  }}
                  className={`min-h-[34px] rounded-md px-2.5 font-medium transition-colors ${
                    multiPayer
                      ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                      : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  Múltiplos
                </button>
              </div>
            </div>

            {!multiPayer ? (
              <select
                value={singlePayerUid}
                onChange={(e) => setSinglePayerUid(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
              >
                {members.map((m) => (
                  <option key={m} value={m}>
                    {memberDisplayName(activeSpace, m, currentUid, currentDisplayName)}
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-2">
                {members.map((m) => (
                  <div key={m} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate text-xs text-[var(--foreground)]">
                      {memberDisplayName(activeSpace, m, currentUid, currentDisplayName)}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={payerAmounts[m] || ''}
                      onChange={(e) =>
                        setPayerAmounts((prev) => ({ ...prev, [m]: e.target.value }))
                      }
                      placeholder="0,00"
                      aria-label={`Valor pago por ${memberDisplayName(activeSpace, m, currentUid, currentDisplayName)}`}
                      className="font-mono-tabular min-h-[40px] w-28 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 text-right text-[16px] text-[var(--foreground)] tabular-nums sm:text-xs"
                    />
                  </div>
                ))}
                <div className="flex items-center justify-between border-t border-[var(--border)] pt-2 text-[11px] tabular-nums">
                  <span className="text-[var(--muted)]">Total pago: {brl(payerValidation.totalPaid)}</span>
                  <span
                    className={
                      payerValidation.isValid
                        ? 'font-medium text-[var(--status-ok)]'
                        : 'font-medium text-[var(--status-alert)]'
                    }
                  >
                    {payerValidation.isValid ? 'Fecha com o total' : payerValidation.errorMessage}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Participantes & Modo de divisão */}
          <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
                <Users className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                Participantes e rateio
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedUids(selectedUids.length === members.length ? [] : [...members])
                }
                className="text-[11px] font-medium text-[var(--accent)] hover:underline"
              >
                {selectedUids.length === members.length ? 'Limpar seleção' : 'Selecionar todos'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {SPLIT_MODES.map((mode) => {
                const active = splitMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleSplitModeChange(mode)}
                    className={`min-h-[40px] rounded-lg border px-2 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {SPLIT_MODE_LABELS[mode]}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              {members.map((m) => {
                const checked = selectedUids.includes(m);
                const computed = splitResult.participants.find((p) => p.uid === m);
                const label = memberDisplayName(activeSpace, m, currentUid, currentDisplayName);
                return (
                  <div
                    key={m}
                    className={`flex min-h-[44px] flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                      checked
                        ? 'border-[var(--accent)]/40 bg-[var(--background)]'
                        : 'border-[var(--border)] bg-[var(--surface-subtle)]/50 opacity-75'
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleParticipant(m)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <span className="truncate font-medium text-[var(--foreground)]">{label}</span>
                    </label>

                    <div className="flex items-center gap-2">
                      {checked && splitMode !== 'equal' && (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={splitInputs[m] || ''}
                          onChange={(e) =>
                            setSplitInputs((prev) => ({ ...prev, [m]: e.target.value }))
                          }
                          placeholder={splitMode === 'shares' ? '1' : '0'}
                          aria-label={`Parte de ${label}`}
                          className="font-mono-tabular min-h-[36px] w-20 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-right text-[16px] text-[var(--foreground)] tabular-nums sm:text-xs"
                        />
                      )}
                      <span className="font-mono-tabular min-w-[74px] text-right text-xs font-semibold text-[var(--foreground)] tabular-nums">
                        {checked ? brl(computed?.owedAmount || 0) : brl(0)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {amount > 0 && !splitResult.isValid && (
              <p role="alert" className="text-xs text-[var(--status-alert)]">
                {splitResult.errorMessage}
              </p>
            )}
          </div>

          {/* Observação */}
          <label className="block text-xs font-medium text-[var(--muted)]">
            Observação (opcional)
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Detalhes do rateio, comprovante ou local..."
              maxLength={500}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs"
            />
          </label>

          {/* Consolidar no resumo pessoal */}
          {!editingExpense && myShareAmount > 0 && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs">
              <input
                type="checkbox"
                checked={consolidatePersonal}
                onChange={(e) => setConsolidatePersonal(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span className="flex-1 text-[var(--foreground)]">
                Lançar também minha parte (
                <strong className="font-mono-tabular tabular-nums">{brl(myShareAmount)}</strong>) no
                meu extrato pessoal
              </span>
            </label>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-[var(--status-alert)]">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--border)] px-4 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {editingExpense ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              <span>
                {saving
                  ? 'Salvando...'
                  : editingExpense
                    ? 'Salvar alterações'
                    : 'Salvar despesa'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
