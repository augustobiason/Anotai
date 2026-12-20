import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowRightLeft, Layers } from 'lucide-react';
import { subscribeSharedSpaces } from '../../../services/sharedSpacesService';
import type { SharedSpace } from '../../../types/sharedSpaces';
import { useFinance } from '../context/FinanceContext';
import { subscribeSpaceExpenses } from '../services/splitwiseSync';
import { brl } from '../utils/format';
import { computeUserPersonalImpact, roundCents, type SpaceExpense } from '../utils/splitwise';

export const SplitwiseOverviewCard: React.FC = () => {
  const { user, isTestMode } = useFinance();
  const uid = user.uid;
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const [expensesBySpace, setExpensesBySpace] = useState<Record<string, SpaceExpense[]>>({});

  useEffect(() => {
    if (!uid) {
      setSpaces([]);
      return;
    }
    return subscribeSharedSpaces({
      uid,
      isTestMode,
      onSpaces: (next) => setSpaces(next.filter((s) => s.type !== 'couple')),
    });
  }, [uid, isTestMode]);

  useEffect(() => {
    if (!uid || spaces.length === 0) {
      setExpensesBySpace({});
      return;
    }
    const unsubs = spaces.map((space) =>
      subscribeSpaceExpenses({
        spaceId: space.id,
        uid,
        isTestMode,
        onExpenses: (list) => {
          setExpensesBySpace((prev) => ({ ...prev, [space.id]: list }));
        },
      })
    );
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [uid, isTestMode, spaces]);

  const summary = useMemo(() => {
    let totalNet = 0;
    let totalShare = 0;
    let totalExpenses = 0;
    for (const space of spaces) {
      const impact = computeUserPersonalImpact(expensesBySpace[space.id] || [], uid);
      totalNet = roundCents(totalNet + impact.myNetBalance);
      totalShare = roundCents(totalShare + impact.myTotalShare);
      totalExpenses += impact.activeExpenseCount;
    }
    return { totalNet, totalShare, totalExpenses };
  }, [spaces, expensesBySpace, uid]);

  if (spaces.length === 0) return null;

  const settled = Math.abs(summary.totalNet) < 0.01;

  return (
    <section
      aria-label="Resumo de Divisões e Grupos"
      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Layers size={15} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="!m-0 !bg-none !p-0 font-display text-base font-semibold text-[var(--foreground)]">
              Divisões &amp; Grupos
            </h3>
            <p className="truncate text-xs text-[var(--muted)] tabular-nums">
              {spaces.length} {spaces.length === 1 ? 'espaço ativo' : 'espaços ativos'} ·{' '}
              {summary.totalExpenses} despesa(s)
            </p>
          </div>
        </div>
        <Link
          to="/financeiro/divisoes"
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
        >
          <span>Abrir Splitwise</span>
          <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs">
          <ArrowRightLeft size={15} className="shrink-0 text-[var(--muted)]" aria-hidden="true" />
          <span className="text-[var(--muted)]">
            {settled
              ? 'Tudo quitado com amigos e grupos'
              : summary.totalNet > 0
                ? 'Você tem a receber'
                : 'Você deve no total'}
          </span>
        </div>
        <div className="text-right font-mono-tabular tabular-nums">
          <div
            className={`text-base font-bold ${
              settled
                ? 'text-[var(--status-ok)]'
                : summary.totalNet > 0
                  ? 'text-[var(--status-ok)]'
                  : 'text-[var(--status-alert)]'
            }`}
          >
            {settled ? brl(0) : brl(Math.abs(summary.totalNet))}
          </div>
          {summary.totalShare > 0 && (
            <div className="text-[11px] text-[var(--muted)]">
              Sua parte total: {brl(summary.totalShare)}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
