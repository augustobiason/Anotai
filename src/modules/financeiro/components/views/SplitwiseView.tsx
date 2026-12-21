import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Heart,
  Layers,
  Pencil,
  Plus,
  Repeat,
  Settings,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAnotai } from '../../../../context/AnotaiContext';
import { subscribeSharedSpaces } from '../../../../services/sharedSpacesService';
import type { SharedSpace } from '../../../../types/sharedSpaces';
import { useFinance } from '../../context/FinanceContext';
import {
  recordSpaceSettlement,
  softDeleteSpaceExpense,
  subscribeSpaceExpenses,
  upsertSpaceExpense,
} from '../../services/splitwiseSync';
import { brl, dmy } from '../../utils/format';
import {
  RECURRENCE_LABELS,
  SPLIT_MODE_SHORT_LABELS,
  computeSpaceBalances,
  computeUserPersonalImpact,
  simplifyDebts,
  type SimplifiedTransfer,
  type SpaceExpense,
} from '../../utils/splitwise';
import { SpaceExpenseModal } from '../modals/SpaceExpenseModal';
import { SpaceSettlementModal } from '../modals/SpaceSettlementModal';

function spaceTypeLabel(type: SharedSpace['type']): string {
  if (type === 'couple') return 'Casal';
  if (type === 'friend') return 'Amigo';
  return 'Grupo';
}

export const SplitwiseView: React.FC = () => {
  const { openProfile } = useAnotai();
  const { user, isTestMode, coupleModeEnabled, addTransactions, showToast } = useFinance();
  const uid = user.uid;
  const displayName = user.displayName || (isTestMode ? 'Você (Sandbox)' : 'Você');

  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState('');
  const [expenses, setExpenses] = useState<SpaceExpense[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(true);
  const [loadingExpenses, setLoadingExpenses] = useState(false);

  // Modals
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<SpaceExpense | null>(null);
  const [settlementModalOpen, setSettlementModalOpen] = useState(false);
  const [settlementPreset, setSettlementPreset] = useState<{
    fromUid?: string;
    toUid?: string;
    amount?: number;
  }>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [consolidating, setConsolidating] = useState(false);

  // Live subscription to shared_spaces
  useEffect(() => {
    if (!uid) {
      setSpaces([]);
      setLoadingSpaces(false);
      return;
    }
    setLoadingSpaces(true);
    const unsub = subscribeSharedSpaces({
      uid,
      isTestMode,
      onSpaces: (next) => {
        const filtered = coupleModeEnabled ? next : next.filter((s) => s.type !== 'couple');
        setSpaces(filtered);
        setLoadingSpaces(false);
        setSelectedSpaceId((prev) => {
          if (prev && filtered.some((s) => s.id === prev)) return prev;
          return filtered[0]?.id || '';
        });
      },
      onError: () => setLoadingSpaces(false),
    });
    return () => unsub();
  }, [uid, isTestMode, coupleModeEnabled]);

  // Live subscription to selected space expenses
  useEffect(() => {
    if (!uid || !selectedSpaceId) {
      setExpenses([]);
      return;
    }
    setLoadingExpenses(true);
    const unsub = subscribeSpaceExpenses({
      spaceId: selectedSpaceId,
      uid,
      isTestMode,
      onExpenses: (next) => {
        setExpenses(next);
        setLoadingExpenses(false);
      },
      onError: () => setLoadingExpenses(false),
    });
    return () => unsub();
  }, [uid, selectedSpaceId, isTestMode]);

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === selectedSpaceId) || null,
    [spaces, selectedSpaceId]
  );

  const memberNames = useMemo(() => {
    if (!activeSpace) return {};
    return {
      ...activeSpace.memberNames,
      [uid]: activeSpace.memberNames[uid] || displayName,
    };
  }, [activeSpace, uid, displayName]);

  const balances = useMemo(() => {
    if (!activeSpace) return [];
    return computeSpaceBalances(expenses, activeSpace.memberIds, memberNames, uid);
  }, [activeSpace, expenses, memberNames, uid]);

  const simplifiedTransfers = useMemo(() => simplifyDebts(balances), [balances]);
  const personalImpact = useMemo(() => computeUserPersonalImpact(expenses, uid), [expenses, uid]);

  const resolveName = (memberUid: string) =>
    memberUid === uid ? 'Você' : memberNames[memberUid] || `Contato (${memberUid.slice(0, 6)})`;

  const handleSaveExpense = async (payload: Parameters<React.ComponentProps<typeof SpaceExpenseModal>['onSave']>[0]) => {
    await upsertSpaceExpense({
      spaceId: payload.spaceId,
      uid,
      isTestMode,
      expense: payload.expense,
    });

    if (payload.consolidatePersonalShare && payload.myShareAmount > 0) {
      const targetSpaceName = spaces.find((s) => s.id === payload.spaceId)?.name || 'Divisão';
      await addTransactions([
        {
          date: payload.expense.date,
          bank: 'Divisão',
          desc: `${payload.expense.title} (${targetSpaceName})`,
          cat: payload.expense.category || 'Geral',
          val: -Math.abs(payload.myShareAmount),
          mod: '',
          kind: '',
          ign: false,
          orig: `splitwise:${payload.spaceId}`,
        },
      ]);
      showToast('Despesa salva e sua parte foi lançada no extrato pessoal.');
    } else {
      showToast(payload.expense.id ? 'Despesa atualizada em tempo real.' : 'Despesa adicionada ao espaço.');
    }
    setEditingExpense(null);
  };

  const handleOpenSettlementPreset = (transfer?: SimplifiedTransfer) => {
    setSettlementPreset(
      transfer
        ? {
            fromUid: transfer.fromUid,
            toUid: transfer.toUid,
            amount: transfer.amount,
          }
        : {}
    );
    setSettlementModalOpen(true);
  };

  const handleConfirmSettlement = async (
    payload: Parameters<React.ComponentProps<typeof SpaceSettlementModal>['onConfirm']>[0]
  ) => {
    if (!activeSpace) return;
    await recordSpaceSettlement({
      spaceId: activeSpace.id,
      uid,
      isTestMode,
      fromUid: payload.fromUid,
      fromName: payload.fromName,
      toUid: payload.toUid,
      toName: payload.toName,
      amount: payload.amount,
      date: payload.date,
      note: payload.note,
    });
    showToast(`Acerto de ${brl(payload.amount)} registrado.`);
  };

  const handleSoftDelete = async (expenseId: string) => {
    if (!activeSpace) return;
    try {
      await softDeleteSpaceExpense({
        spaceId: activeSpace.id,
        uid,
        expenseId,
        isTestMode,
      });
      setConfirmDeleteId(null);
      showToast('Lançamento removido.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao remover lançamento.');
    }
  };

  const handleConsolidatePersonalImpact = async () => {
    if (!activeSpace || personalImpact.myTotalShare <= 0 || consolidating) return;
    setConsolidating(true);
    try {
      await addTransactions([
        {
          date: new Date().toISOString().slice(0, 10),
          bank: 'Divisão',
          desc: `Parte em ${activeSpace.name}`,
          cat: 'Geral',
          val: -Math.abs(personalImpact.myTotalShare),
          mod: '',
          kind: '',
          ign: false,
          orig: `splitwise:${activeSpace.id}:consolidated`,
        },
      ]);
      showToast(`Sua parte (${brl(personalImpact.myTotalShare)}) foi lançada no seu extrato pessoal.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao consolidar no extrato.');
    } finally {
      setConsolidating(false);
    }
  };

  if (loadingSpaces) {
    return (
      <div className="flex min-h-[240px] items-center justify-center text-xs text-[var(--muted)]">
        Carregando amigos e grupos...
      </div>
    );
  }

  if (spaces.length === 0) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Users className="h-6 w-6" strokeWidth={1.75} />
          </div>
          <h1 className="mt-4 font-display text-xl font-semibold text-[var(--foreground)]">
            Divisões &amp; Grupos (Splitwise)
          </h1>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[var(--muted)]">
            Adicione amigos ou crie grupos personalizados (como <strong>Viagem</strong>,{' '}
            <strong>Churrasco</strong> ou <strong>Casa</strong>) na sua Página de Perfil para
            dividir despesas e simplificar acertos em tempo real.
          </p>
          <button
            type="button"
            onClick={() => openProfile('grupos')}
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[var(--accent)] px-5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <Settings className="h-4 w-4" strokeWidth={1.75} />
            <span>Ir para Pessoas &amp; Grupos</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho & Seletor de Espaço */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--foreground)]">
            Divisões &amp; Grupos
          </h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Rateio flexível e acerto simplificado sincronizado em tempo real.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleOpenSettlementPreset()}
            disabled={!activeSpace || activeSpace.memberIds.length < 2}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
          >
            <ArrowRightLeft className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
            <span>Registrar Acerto</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingExpense(null);
              setExpenseModalOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            <span>Nova despesa</span>
          </button>
        </div>
      </header>

      {/* Seletor de Amigos e Grupos */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Espaços compartilhados">
        {spaces.map((space) => {
          const active = space.id === selectedSpaceId;
          const Icon = space.type === 'couple' ? Heart : space.type === 'group' ? Layers : Users;
          return (
            <button
              key={space.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedSpaceId(space.id)}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{space.name}</span>
              <span className="font-mono-tabular text-[11px] opacity-75 tabular-nums">
                {spaceTypeLabel(space.type)} · {space.memberIds.length}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => openProfile('grupos')}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-dashed border-[var(--border)] px-3 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Gerenciar</span>
        </button>
      </div>

      {/* Card de Saldo & Acerto de Contas (Simplificação de Dívidas) */}
      {activeSpace && (
        <section
          aria-label="Saldo e Acerto de Contas"
          className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-semibold text-[var(--foreground)]">
                  Saldo &amp; Acerto de Contas
                </h2>
                <button
                  type="button"
                  onClick={() =>
                    openProfile('grupos', activeSpace.type === 'group' ? activeSpace.id : null)
                  }
                  title={
                    activeSpace.type === 'group'
                      ? `Gerenciar grupo ${activeSpace.name}`
                      : 'Gerenciar pessoas e grupos no Perfil'
                  }
                  aria-label={
                    activeSpace.type === 'group'
                      ? `Gerenciar grupo ${activeSpace.name}`
                      : 'Gerenciar pessoas e grupos no Perfil'
                  }
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--background)] text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
              <p className="text-xs text-[var(--muted)] tabular-nums">
                {activeSpace.name} · {personalImpact.activeExpenseCount} despesa(s) e{' '}
                {personalImpact.activeSettlementCount} acerto(s)
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] uppercase tracking-wide text-[var(--muted)]">Seu saldo</p>
              <p
                className={`font-mono-tabular text-xl font-bold tabular-nums ${
                  Math.abs(personalImpact.myNetBalance) < 0.01
                    ? 'text-[var(--status-ok)]'
                    : personalImpact.myNetBalance > 0
                      ? 'text-[var(--status-ok)]'
                      : 'text-[var(--status-alert)]'
                }`}
              >
                {Math.abs(personalImpact.myNetBalance) < 0.01
                  ? brl(0)
                  : `${personalImpact.myNetBalance > 0 ? '+' : '-'}${brl(Math.abs(personalImpact.myNetBalance))}`}
              </p>
            </div>
          </div>

          {/* Transferências Simplificadas */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
              Quem deve a quem (simplificado)
            </h3>
            {simplifiedTransfers.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3 text-xs text-[var(--foreground)]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-ok)]" strokeWidth={1.75} />
                <span>Tudo acertado neste espaço. Nenhuma transferência pendente.</span>
              </div>
            ) : (
              <ul className="space-y-2">
                {simplifiedTransfers.map((tr) => (
                  <li
                    key={`${tr.fromUid}_${tr.toUid}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2 text-xs">
                      <span className="truncate font-semibold text-[var(--foreground)]">
                        {tr.fromUid === uid ? 'Você' : tr.fromName}
                      </span>
                      <span className="text-[var(--muted)]">deve</span>
                      <span className="font-mono-tabular font-bold text-[var(--accent)] tabular-nums">
                        {brl(tr.amount)}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                      <span className="truncate font-semibold text-[var(--foreground)]">
                        {tr.toUid === uid ? 'você' : tr.toName}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenSettlementPreset(tr)}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-soft)] px-3 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Registrar Acerto</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Saldos líquidos por membro */}
          <div className="grid grid-cols-1 gap-2 border-t border-[var(--border)] pt-3 sm:grid-cols-2 lg:grid-cols-3">
            {balances.map((m) => (
              <div
                key={m.uid}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--foreground)]">
                    {m.uid === uid ? 'Você' : m.displayName}
                  </p>
                  <p className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                    Pagou {brl(m.totalPaid)} · Parte {brl(m.totalOwed)}
                  </p>
                </div>
                <span
                  className={`font-mono-tabular shrink-0 font-semibold tabular-nums ${
                    Math.abs(m.netBalance) < 0.01
                      ? 'text-[var(--muted)]'
                      : m.netBalance > 0
                        ? 'text-[var(--status-ok)]'
                        : 'text-[var(--status-alert)]'
                  }`}
                >
                  {Math.abs(m.netBalance) < 0.01
                    ? brl(0)
                    : `${m.netBalance > 0 ? '+' : '-'}${brl(Math.abs(m.netBalance))}`}
                </span>
              </div>
            ))}
          </div>

          {/* Consolidar impacto no extrato pessoal */}
          {personalImpact.myTotalShare > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--border)] px-3.5 py-3 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Wallet className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span className="text-[var(--muted)]">
                  Sua parte acumulada neste espaço:{' '}
                  <strong className="font-mono-tabular text-[var(--foreground)] tabular-nums">
                    {brl(personalImpact.myTotalShare)}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                disabled={consolidating}
                onClick={() => void handleConsolidatePersonalImpact()}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                <Wallet className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{consolidating ? 'Lançando...' : 'Lançar no meu extrato'}</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Lista de Despesas & Acertos */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-[var(--foreground)]">
            Movimentações
          </h2>
          <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
            {expenses.length} registro(s)
          </span>
        </div>

        {loadingExpenses ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-8 text-center text-xs text-[var(--muted)]">
            Sincronizando despesas...
          </div>
        ) : expenses.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-10 text-center text-xs text-[var(--muted)]">
            Nenhuma despesa lançada neste espaço ainda. Toque em <strong>Nova despesa</strong> para
            começar a dividir.
          </div>
        ) : (
          <ul className="space-y-2">
            {expenses.map((exp) => {
              const isSettlement = exp.kind === 'settlement';
              const payerSummary =
                exp.payers.length === 1
                  ? resolveName(exp.payers[0].uid)
                  : `${exp.payers.length} pagadores`;
              const myOwed =
                exp.participants.find((p) => p.uid === uid)?.owedAmount || 0;
              const confirmingDelete = confirmDeleteId === exp.id;

              return (
                <li
                  key={exp.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                    isSettlement
                      ? 'border-[var(--status-ok)]/30 bg-[var(--surface-subtle)]'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {isSettlement && (
                        <ArrowRightLeft
                          className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]"
                          strokeWidth={1.75}
                        />
                      )}
                      <span className="truncate text-sm font-semibold text-[var(--foreground)]">
                        {exp.title}
                      </span>
                      <span className="rounded-md border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                        {isSettlement ? 'Acerto' : SPLIT_MODE_SHORT_LABELS[exp.splitMode]}
                      </span>
                      {exp.recurrence !== 'none' && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                          <Repeat className="h-2.5 w-2.5" strokeWidth={2} />
                          {RECURRENCE_LABELS[exp.recurrence]}
                        </span>
                      )}
                    </div>
                    <p className="font-mono-tabular mt-0.5 truncate text-xs text-[var(--muted)] tabular-nums">
                      {dmy(exp.date)} · {exp.category} · Pago por {payerSummary}
                      {!isSettlement && myOwed > 0 && ` · Sua parte ${brl(myOwed)}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-sm font-bold text-[var(--foreground)] tabular-nums">
                      {brl(exp.amount)}
                    </span>

                    {!isSettlement && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingExpense(exp);
                          setExpenseModalOpen(true);
                        }}
                        aria-label={`Editar ${exp.title}`}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
                      >
                        <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    )}

                    {confirmingDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleSoftDelete(exp.id)}
                          className="inline-flex min-h-[40px] items-center rounded-lg bg-[var(--status-alert)] px-2.5 text-xs font-medium text-white"
                        >
                          Remover
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          aria-label="Cancelar"
                          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--foreground)]"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(exp.id)}
                        aria-label={`Remover ${exp.title}`}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:border-[var(--status-alert)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <SpaceExpenseModal
        open={expenseModalOpen}
        spaces={spaces}
        initialSpaceId={selectedSpaceId}
        currentUid={uid}
        currentDisplayName={displayName}
        editingExpense={editingExpense}
        onClose={() => {
          setExpenseModalOpen(false);
          setEditingExpense(null);
        }}
        onSave={handleSaveExpense}
      />

      <SpaceSettlementModal
        open={settlementModalOpen}
        space={activeSpace}
        currentUid={uid}
        currentDisplayName={displayName}
        initialFromUid={settlementPreset.fromUid}
        initialToUid={settlementPreset.toUid}
        initialAmount={settlementPreset.amount}
        onClose={() => setSettlementModalOpen(false)}
        onConfirm={handleConfirmSettlement}
      />
    </div>
  );
};
