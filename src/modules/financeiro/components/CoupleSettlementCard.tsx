import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowRightLeft, CheckCircle2, RefreshCw, Users } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { brl, dmy } from '../utils/format';

export const CoupleSettlementCard: React.FC = () => {
  const {
    user,
    coupleId,
    coupleResolved,
    coupleModeEnabled,
    partnerLink,
    isTestMode,
    sharedCoupleTransactions,
    coupleSettlement,
  } = useFinance();

  if (!coupleModeEnabled) {
    return null;
  }

  const hasCoupleLink = Boolean(coupleId || partnerLink || isTestMode);
  if (!hasCoupleLink && coupleSettlement.activeCount === 0) {
    return null;
  }

  const partnerName = partnerLink?.partnerName || 'Parceiro';
  const net = coupleSettlement.netBalance;
  const absNet = Math.abs(net);
  const settled = absNet < 0.01;
  const recentActive = sharedCoupleTransactions.slice(0, 3);

  return (
    <section
      aria-label="Acerto e saldo do casal"
      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Users size={15} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="!m-0 !bg-none !p-0 font-display text-base font-semibold text-[var(--foreground)]">
              Saldo do Casal
            </h3>
            <p className="truncate text-xs text-[var(--muted)] tabular-nums">
              {!coupleResolved
                ? 'Sincronizando vínculo em tempo real...'
                : coupleSettlement.activeCount === 0
                  ? `Espaço compartilhado com ${partnerName} ativo`
                  : `${coupleSettlement.activeCount} lançamento(s) compartilhado(s) ativo(s)`}
            </p>
          </div>
        </div>

        <Link
          to="/financeiro/lancamentos?scope=casal"
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
        >
          <span>Ver extrato do casal</span>
          <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>

      {!coupleResolved ? (
        <div className="mt-3 flex items-center gap-2 text-xs text-[var(--muted)]">
          <RefreshCw size={14} className="animate-spin text-[var(--accent)]" aria-hidden="true" />
          <span>Aguardando leitura em tempo real do casal...</span>
        </div>
      ) : coupleSettlement.activeCount === 0 ? (
        <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">
          Nenhum gasto compartilhado registrado ainda. Ao marcar um lançamento como Casal, a divisão
          e o acerto entre você e {partnerName} aparecem aqui em tempo real.
        </p>
      ) : (
        <div className="mt-3.5 space-y-3">
          {/* Settlement Headline */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {settled ? (
                <CheckCircle2
                  size={18}
                  className="shrink-0 text-[var(--status-ok)]"
                  aria-hidden="true"
                />
              ) : (
                <ArrowRightLeft
                  size={18}
                  className={`shrink-0 ${
                    net > 0 ? 'text-[var(--status-ok)]' : 'text-[var(--status-warn)]'
                  }`}
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <div className="text-xs text-[var(--muted)]">Acerto em tempo real</div>
                <div className="text-sm font-semibold text-[var(--foreground)]">
                  {settled
                    ? 'Tudo acertado entre vocês'
                    : net > 0
                      ? `${partnerName} deve para você`
                      : `Você deve para ${partnerName}`}
                </div>
              </div>
            </div>
            <div
              className={`font-mono-tabular text-lg font-bold tabular-nums ${
                settled
                  ? 'text-[var(--status-ok)]'
                  : net > 0
                    ? 'text-[var(--status-ok)]'
                    : 'text-[var(--status-alert)]'
              }`}
            >
              {settled ? brl(0) : brl(absNet)}
            </div>
          </div>

          {/* Totals Grid */}
          <div className="grid grid-cols-3 divide-x divide-[var(--border)] text-xs tabular-nums">
            <div className="min-w-0 pr-2">
              <div className="truncate text-[11px] text-[var(--muted)]">Despesas do casal</div>
              <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-[var(--foreground)]">
                {brl(coupleSettlement.totalSharedExpenses)}
              </div>
            </div>
            <div className="min-w-0 px-2">
              <div className="truncate text-[11px] text-[var(--muted)]">Pago por você</div>
              <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-[var(--foreground)]">
                {brl(coupleSettlement.myTotalPaid)}
              </div>
            </div>
            <div className="min-w-0 pl-2">
              <div className="truncate text-[11px] text-[var(--muted)]">
                Pago por {partnerName}
              </div>
              <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-[var(--foreground)]">
                {brl(coupleSettlement.partnerTotalPaid)}
              </div>
            </div>
          </div>

          {/* Recent Active Shared Items */}
          {recentActive.length > 0 && (
            <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-1">
              {recentActive.map((stx) => {
                const iPaid =
                  stx.paidBy === user.uid || (!stx.paidBy && stx.createdByUid === user.uid);
                const myPct = Math.round(
                  iPaid ? stx.splitPercentage : 100 - stx.splitPercentage
                );
                const otherPct = Math.round(100 - myPct);
                const myShareAmt = iPaid ? stx.myShare : stx.partnerShare;
                const payerLabel = iPaid ? 'Você' : stx.paidByName || partnerName;
                return (
                  <li
                    key={stx.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs first:pt-2 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--foreground)]">{stx.desc}</div>
                      <div className="truncate text-[11px] text-[var(--muted)] tabular-nums">
                        {dmy(stx.date)} · Pago por {payerLabel} · Divisão {myPct}/{otherPct}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono-tabular tabular-nums">
                      <div className="font-semibold text-[var(--foreground)]">
                        {brl(myShareAmt)}
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">de {brl(stx.amount)}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
