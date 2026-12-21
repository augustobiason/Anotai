import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { TemporalProximityBadge } from '../../../components/TemporalProximityBadge';
import { useAuth } from '../../../context/AuthContext';
import type {
  FinanceBill,
  FinanceBillInput,
  Modality,
  PartnerLink,
} from '../types/finance';
import { MODS } from '../utils/financeRules';
import { brl, isoOffset } from '../utils/format';

interface PayableBillsSectionProps {
  bills: FinanceBill[];
  bankOptions: string[];
  categoryOptions: string[];
  coupleId: string | null;
  partnerLink: PartnerLink | null;
  onAddBill: (input: FinanceBillInput) => Promise<FinanceBill>;
  onMarkPaid: (bill: FinanceBill) => Promise<FinanceBill>;
  onReopen: (bill: FinanceBill) => Promise<FinanceBill>;
  onDelete: (bill: FinanceBill) => Promise<void>;
  onNotify?: (msg: string) => void;
}

function parseAmount(raw: string): number {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[R$\s]/g, '');
  if (!cleaned) return NaN;
  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : NaN;
}

export const PayableBillsSection: React.FC<PayableBillsSectionProps> = ({
  bills,
  bankOptions,
  categoryOptions,
  coupleId,
  partnerLink,
  onAddBill,
  onMarkPaid,
  onReopen,
  onDelete,
  onNotify,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [showPaid, setShowPaid] = useState(false);
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [dueDate, setDueDate] = useState(() => isoOffset(0));
  const [cat, setCat] = useState(() => categoryOptions[0] || 'Contas');
  const [bank, setBank] = useState('');
  const [mod, setMod] = useState<Modality>('');
  const [isShared, setIsShared] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyBillId, setBusyBillId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  const { coupleModeEnabled } = useAuth();
  const canShareWithCouple = coupleModeEnabled && Boolean(coupleId || partnerLink);

  const pendingBills = useMemo(
    () => bills.filter((b) => !b.deletedAt && b.status === 'pendente'),
    [bills]
  );

  const paidBills = useMemo(
    () => bills.filter((b) => !b.deletedAt && b.status === 'pago'),
    [bills]
  );

  const pendingTotal = useMemo(
    () => pendingBills.reduce((acc, b) => acc + b.amount, 0),
    [pendingBills]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const cleanDesc = description.trim();
    if (!cleanDesc) {
      setFormError('Informe a descrição da conta.');
      return;
    }
    const parsedAmount = parseAmount(amountStr);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Informe um valor maior que zero.');
      return;
    }
    setSaving(true);
    try {
      await onAddBill({
        description: cleanDesc,
        amount: parsedAmount,
        dueDate,
        isShared: canShareWithCouple && isShared,
        cat: cat || 'Contas',
        bank: bank.trim(),
        mod,
      });
      setDescription('');
      setAmountStr('');
      setDueDate(isoOffset(0));
      setIsShared(false);
      setFormOpen(false);
      onNotify?.('Conta a pagar salva e sincronizada.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Não foi possível salvar a conta.');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkPaid = async (bill: FinanceBill) => {
    setBusyBillId(bill.id);
    try {
      await onMarkPaid(bill);
      onNotify?.(`"${bill.description}" marcada como paga.`);
    } catch {
      onNotify?.('Não foi possível atualizar o status da conta.');
    } finally {
      setBusyBillId(null);
    }
  };

  const handleReopen = async (bill: FinanceBill) => {
    setBusyBillId(bill.id);
    try {
      await onReopen(bill);
      onNotify?.(`"${bill.description}" reaberta como pendente.`);
    } catch {
      onNotify?.('Não foi possível reabrir a conta.');
    } finally {
      setBusyBillId(null);
    }
  };

  const handleDelete = async (bill: FinanceBill) => {
    setBusyBillId(bill.id);
    try {
      await onDelete(bill);
      onNotify?.(`"${bill.description}" removida.`);
    } catch {
      onNotify?.('Não foi possível remover a conta.');
    } finally {
      setBusyBillId(null);
    }
  };

  const displayedList = showPaid ? paidBills : pendingBills;

  return (
    <section
      aria-label="Contas a Pagar"
      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <CalendarClock size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="!m-0 !bg-none !p-0 font-display text-base font-semibold text-[var(--foreground)]">
                Contas a Pagar
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                {pendingBills.length}{' '}
                {pendingBills.length === 1 ? 'pendente' : 'pendentes'}
                {pendingTotal > 0 ? ` · ${brl(pendingTotal)}` : ''}
              </span>
            </div>
            <p className="text-xs text-[var(--muted)]">
              {coupleModeEnabled
                ? 'Vencimentos pessoais e compartilhados do casal sincronizados em tempo real'
                : 'Vencimentos pessoais sincronizados em tempo real'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {paidBills.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPaid((prev) => !prev)}
              className="btn btn-secondary min-h-[44px] px-3 text-xs sm:min-h-[36px]"
            >
              {showPaid
                ? `Ver pendentes (${pendingBills.length})`
                : `Ver pagas (${paidBills.length})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setFormOpen((prev) => !prev)}
            className="btn btn-primary min-h-[44px] px-3 text-xs sm:min-h-[36px]"
          >
            {formOpen ? <X size={14} /> : <Plus size={14} />}
            <span>{formOpen ? 'Cancelar' : 'Nova conta a pagar'}</span>
          </button>
        </div>
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-4 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
              Descrição
              <input
                type="text"
                required
                maxLength={300}
                disabled={saving}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="Ex: Aluguel, Energia, Cartão Nubank..."
                className="pf-input mt-1 min-h-[44px] w-full text-base sm:text-xs"
              />
            </label>

            <label className="text-xs font-medium text-[var(--muted)]">
              Valor (R$)
              <input
                type="text"
                inputMode="decimal"
                required
                disabled={saving}
                value={amountStr}
                onChange={(e) => {
                  setAmountStr(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="Ex: 249,90"
                className="pf-input mt-1 min-h-[44px] w-full font-mono-tabular text-base tabular-nums sm:text-xs"
              />
            </label>

            <label className="text-xs font-medium text-[var(--muted)]">
              Vencimento
              <input
                type="date"
                required
                disabled={saving}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="pf-input mt-1 min-h-[44px] w-full font-mono-tabular text-base tabular-nums sm:text-xs"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs font-medium text-[var(--muted)]">
              Categoria
              <select
                value={cat}
                disabled={saving}
                onChange={(e) => setCat(e.target.value)}
                className="pf-select mt-1 min-h-[44px] w-full text-base sm:text-xs"
              >
                {categoryOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[var(--muted)]">
              Conta / Banco
              <select
                value={bank}
                disabled={saving}
                onChange={(e) => setBank(e.target.value)}
                className="pf-select mt-1 min-h-[44px] w-full text-base sm:text-xs"
              >
                <option value="">Não informado</option>
                {bankOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[var(--muted)]">
              Modalidade
              <select
                value={mod}
                disabled={saving}
                onChange={(e) => setMod(e.target.value as Modality)}
                className="pf-select mt-1 min-h-[44px] w-full text-base sm:text-xs"
              >
                <option value="">Não informada</option>
                {MODS.filter((m) => m !== '').map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {canShareWithCouple ? (
              <div
                role="group"
                aria-label="Escopo da conta"
                className="inline-flex overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)]"
              >
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setIsShared(false)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-medium transition-colors sm:min-h-[38px] ${
                    !isShared
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <User size={13} aria-hidden="true" />
                  <span>Pessoal</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setIsShared(true)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 border-l border-[var(--border)] px-3 text-xs font-medium transition-colors sm:min-h-[38px] ${
                    isShared
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <Users size={13} aria-hidden="true" />
                  <span>Compartilhada (Casal)</span>
                </button>
              </div>
            ) : (
              <span className="text-xs text-[var(--muted)]">
                {coupleModeEnabled
                  ? 'Conta pessoal (vincule o Casal para compartilhar)'
                  : 'Conta pessoal'}
              </span>
            )}

            <button
              type="submit"
              disabled={saving}
              className="btn btn-primary min-h-[44px] px-4 text-xs"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              <span>Salvar conta</span>
            </button>
          </div>

          {formError && (
            <p className="text-xs text-[var(--status-alert)]" role="alert">
              {formError}
            </p>
          )}
        </form>
      )}

      {displayedList.length === 0 ? (
        <p className="pt-4 text-xs text-[var(--muted)]">
          {showPaid
            ? 'Nenhuma conta marcada como paga.'
            : 'Nenhuma conta a pagar pendente. Contas adicionadas aqui que vençam nos próximos 3 dias também aparecem automaticamente em Início.'}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-[var(--border)]">
          {displayedList.map((bill) => {
            const isBusy = busyBillId === bill.id;
            const isPaid = bill.status === 'pago';
            return (
              <li
                key={bill.id}
                className="flex flex-col justify-between gap-2.5 py-3 first:pt-2.5 last:pb-0 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`truncate text-sm font-semibold ${
                        isPaid ? 'text-[var(--muted)] line-through' : 'text-[var(--foreground)]'
                      }`}
                    >
                      {bill.description}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                      {coupleModeEnabled && bill.isShared ? (
                        <>
                          <Users size={10} aria-hidden="true" />
                          <span>Casal</span>
                        </>
                      ) : (
                        <>
                          <User size={10} aria-hidden="true" />
                          <span>Pessoal</span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--muted)]">
                    <TemporalProximityBadge
                      targetYmd={bill.dueDate}
                      billMode
                      mutedOnly={isPaid}
                    />
                    {bill.cat && <span>· {bill.cat}</span>}
                    {bill.bank && <span>· {bill.bank}</span>}
                    {isPaid && (
                      <span className="font-medium text-[var(--status-ok)]">· Pago</span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                  <span
                    className={`font-mono-tabular text-sm font-semibold tabular-nums ${
                      isPaid ? 'text-[var(--muted)]' : 'text-[var(--foreground)]'
                    }`}
                  >
                    {brl(bill.amount)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {isPaid ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReopen(bill)}
                        className="btn btn-secondary min-h-[44px] px-3 text-xs sm:min-h-[34px]"
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        <span>Reabrir</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleMarkPaid(bill)}
                        className="btn btn-primary min-h-[44px] px-3 text-xs sm:min-h-[34px]"
                      >
                        {isBusy ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Check size={13} aria-hidden="true" />
                        )}
                        <span>Marcar como Pago</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(bill)}
                      aria-label={`Excluir "${bill.description}"`}
                      title="Excluir conta"
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:border-[var(--status-alert)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)] sm:min-h-[34px] sm:min-w-[34px]"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
