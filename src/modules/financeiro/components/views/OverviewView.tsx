import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Inbox,
  PieChart,
  PiggyBank,
  Plus,
  Repeat,
  Sparkles,
  TrendingUp,
  User,
  Users,
  X,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import type {
  FinanceBill,
  FinanceInboxConfirmScope,
  FinanceInboxItem,
  Modality,
  PartnerLink,
} from '../../types/finance';
import type { FinanceOutletContext } from '../Shell';
import { CoupleSettlementCard } from '../CoupleSettlementCard';
import { SplitwiseOverviewCard } from '../SplitwiseOverviewCard';
import { PayableBillsSection } from '../PayableBillsSection';
import { OutrasModal } from '../modals/OutrasModal';
import {
  apMatch,
  apRefMonth,
  computePriorityTips,
  fmtApDate,
  invType,
  isExcludedRow,
  subsData,
} from '../../utils/analytics';
import { bankTheme, catMap, catMetaOf, MODS } from '../../utils/financeRules';
import { brl, curYM, dim, dmy, mname, pad, pct, sum } from '../../utils/format';
import { TemporalProximityBadge } from '../../../../components/TemporalProximityBadge';
import { getTemporalProximity } from '../../../../utils/temporalProximity';

interface PieSlice {
  label: string;
  value: number;
  color: string;
}

interface UpcomingBill {
  id: string;
  label: string;
  day: number;
  dueYmd: string;
  amount: number | null;
  kind: 'sub' | 'card' | 'bill';
  sortOrder: number;
  billObj?: FinanceBill;
  isShared?: boolean;
}

const SvgPieCard: React.FC<{
  title: string;
  entries: PieSlice[];
  emptyText: string;
  onOpenOutras: (title: string, total: number, items: PieSlice[]) => void;
}> = ({ title, entries, emptyText, onOpenOutras }) => {
  const total = sum(entries.map((e) => e.value));
  const sorted = [...entries].sort((a, b) => b.value - a.value);
  const top5 = sorted.slice(0, 5);
  const rest = sorted.slice(5);
  const restSum = sum(rest.map((r) => r.value));
  const slices: Array<PieSlice & { isRest?: boolean }> =
    rest.length > 1
      ? [...top5, { label: `Outras (${rest.length})`, value: restSum, color: 'var(--muted-soft)', isRest: true }]
      : sorted;

  const r = 64;
  const cx = 80;
  const cy = 80;
  let angle = -Math.PI / 2;

  const paths = slices.map((sl) => {
    const frac = total > 0 ? sl.value / total : 0;
    const sweep = frac * Math.PI * 2;
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    angle += sweep;
    const x2 = cx + r * Math.cos(angle);
    const y2 = cy + r * Math.sin(angle);
    const largeArc = sweep > Math.PI ? 1 : 0;
    if (frac >= 0.9999) {
      return {
        ...sl,
        d: `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`,
      };
    }
    return {
      ...sl,
      d: `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`,
    };
  });

  return (
    <div className="card flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="!m-0 !bg-none !p-0 !text-base font-semibold">{title}</h3>
        <span className="font-mono-tabular text-xs font-semibold text-[var(--muted)] tabular-nums">
          {brl(total)}
        </span>
      </div>

      {total <= 0 ? (
        <div className="flex flex-1 items-center justify-center py-8 text-xs text-[var(--muted)]">
          {emptyText}
        </div>
      ) : (
        <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
          <div className="flex justify-center sm:col-span-4">
            <svg viewBox="0 0 160 160" className="h-32 w-32 sm:h-36 sm:w-36" role="img" aria-label={title}>
              {paths.map((p, idx) => (
                <path
                  key={idx}
                  d={p.d}
                  fill={p.color}
                  stroke="var(--surface)"
                  strokeWidth="1.5"
                >
                  <title>{`${p.label}: ${brl(p.value)} (${pct((p.value / total) * 100)})`}</title>
                </path>
              ))}
              <circle cx={cx} cy={cy} r={34} fill="var(--surface)" />
              <text
                x={cx}
                y={cy + 3}
                textAnchor="middle"
                className="fill-[var(--foreground)] font-mono-tabular text-[11px] font-semibold"
              >
                {slices.length} itens
              </text>
            </svg>
          </div>

          <div className="space-y-1.5 sm:col-span-8">
            {slices.map((sl) => {
              const share = (sl.value / total) * 100;
              const inner = (
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-start gap-2">
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-[2px]"
                      style={{ backgroundColor: sl.color }}
                    />
                    <span className="break-words font-medium leading-snug">{sl.label}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono-tabular tabular-nums">
                    <span className="text-[var(--muted)]">{pct(share)}</span>
                    <span className="font-semibold">{brl(sl.value)}</span>
                  </div>
                </div>
              );

              if (sl.isRest) {
                return (
                  <button
                    key={sl.label}
                    type="button"
                    onClick={() => onOpenOutras(`${title} — Outras`, total, rest)}
                    className="w-full rounded-[var(--radius-sm)] px-1.5 py-1 text-left transition-colors hover:bg-[var(--surface-subtle)]"
                  >
                    {inner}
                  </button>
                );
              }
              return (
                <div key={sl.label} className="px-1.5 py-0.5">
                  {inner}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

interface InboxItemDraft {
  bank: string;
  cat: string;
  mod: Modality;
  txDate: string;
  scope: FinanceInboxConfirmScope;
}

const FinanceInboxSection: React.FC<{
  items: FinanceInboxItem[];
  bankOptions: string[];
  categoryOptions: string[];
  partnerLink: PartnerLink | null;
  coupleModeEnabled: boolean;
  onConfirm: (
    itemId: string,
    options: {
      bank: string;
      cat: string;
      mod: Modality;
      txDate: string;
      scope: FinanceInboxConfirmScope;
    }
  ) => Promise<void>;
  onDiscard: (itemId: string) => Promise<void>;
}> = ({ items, bankOptions, categoryOptions, partnerLink, coupleModeEnabled, onConfirm, onDiscard }) => {
  const [expanded, setExpanded] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, InboxItemDraft>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const defaultBank = bankOptions[0] || 'Outro';
  const defaultCat = categoryOptions.includes('Outros')
    ? 'Outros'
    : categoryOptions[0] || 'Outros';

  const getDraft = (item: FinanceInboxItem): InboxItemDraft => {
    const existing = drafts[item.id];
    if (existing) return existing;
    return {
      bank: item.bank && bankOptions.includes(item.bank) ? item.bank : defaultBank,
      cat: item.cat && categoryOptions.includes(item.cat) ? item.cat : defaultCat,
      mod: '',
      txDate: item.txDate,
      scope:
        coupleModeEnabled && item.sharedChoice === 'compartilhado' && partnerLink
          ? 'compartilhado'
          : 'individual',
    };
  };

  const patchDraft = (item: FinanceInboxItem, patch: Partial<InboxItemDraft>) => {
    const current = getDraft(item);
    setDrafts((prev) => ({
      ...prev,
      [item.id]: { ...current, ...patch },
    }));
  };

  return (
    <section
      aria-label="Caixa de Entrada Financeira"
      className="card space-y-3 border-[var(--border-strong)]"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex min-h-[40px] w-full items-center justify-between gap-2 text-left"
        aria-expanded={expanded}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Inbox size={15} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">Caixa de Entrada Financeira</span>
              <span className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold tabular-nums">
                {items.length}
              </span>
            </div>
            <p className="truncate text-xs text-[var(--muted)]">
              Gastos rápidos privados aguardando conta, categoria e confirmação
            </p>
          </div>
        </div>
        <span className="shrink-0 text-[var(--muted)]">
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </span>
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
          {items.map((item) => {
            const draft = getDraft(item);
            const isBusy = busyId === item.id;

            return (
              <div
                key={item.id}
                className="space-y-2.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="break-words text-sm font-semibold leading-snug">
                      {item.description}
                    </div>
                    <div className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                      Capturado para {dmy(draft.txDate)}
                    </div>
                  </div>
                  <div className="font-mono-tabular text-base font-bold text-[var(--status-alert)] tabular-nums">
                    -{brl(item.amount)}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--muted)]">Conta / Cartão</span>
                    <select
                      value={draft.bank}
                      onChange={(e) => patchDraft(item, { bank: e.target.value })}
                      disabled={isBusy}
                      className="pf-input min-h-[40px] w-full text-base sm:text-xs"
                    >
                      {bankOptions.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--muted)]">Categoria</span>
                    <select
                      value={draft.cat}
                      onChange={(e) => patchDraft(item, { cat: e.target.value })}
                      disabled={isBusy}
                      className="pf-input min-h-[40px] w-full text-base sm:text-xs"
                    >
                      {categoryOptions.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--muted)]">Modalidade</span>
                    <select
                      value={draft.mod}
                      onChange={(e) => patchDraft(item, { mod: e.target.value as Modality })}
                      disabled={isBusy}
                      className="pf-input min-h-[40px] w-full text-base sm:text-xs"
                    >
                      {MODS.map((m) => (
                        <option key={m || 'none'} value={m}>
                          {m || 'Não informada'}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--muted)]">Data</span>
                    <input
                      type="date"
                      value={draft.txDate}
                      onChange={(e) => patchDraft(item, { txDate: e.target.value })}
                      disabled={isBusy}
                      className="pf-input min-h-[40px] w-full font-mono-tabular text-base tabular-nums sm:text-xs"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {coupleModeEnabled && (
                      <>
                        <div
                          role="group"
                          aria-label="Escopo do lançamento"
                          className="inline-flex overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)]"
                        >
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => patchDraft(item, { scope: 'individual' })}
                            className={`inline-flex min-h-[40px] items-center gap-1.5 px-3 text-xs font-medium transition-colors ${
                              draft.scope === 'individual'
                                ? 'bg-[var(--accent)] text-white'
                                : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            <User size={13} />
                            <span>Individual</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || !partnerLink}
                            onClick={() => patchDraft(item, { scope: 'compartilhado' })}
                            title={
                              partnerLink
                                ? `Dividir 50/50 com ${partnerLink.partnerName}`
                                : 'Vincule o Parceiro(a) em Perfil → Casal, Amigos & Grupos para dividir'
                            }
                            className={`inline-flex min-h-[40px] items-center gap-1.5 border-l border-[var(--border)] px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                              draft.scope === 'compartilhado'
                                ? 'bg-[var(--accent)] text-white'
                                : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            <Users size={13} />
                            <span>Compartilhado</span>
                          </button>
                        </div>
                        {draft.scope === 'compartilhado' && partnerLink && (
                          <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                            50/50 · sua parte {brl(item.amount / 2)}
                          </span>
                        )}
                        {!partnerLink && (
                          <span className="text-[11px] text-[var(--muted)]">
                            Parceiro(a) não vinculado em Perfil → Casal, Amigos &amp; Grupos
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setBusyId(item.id);
                        void onConfirm(item.id, draft).finally(() => setBusyId(null));
                      }}
                      className="btn btn-primary min-h-[40px] px-3 text-xs"
                    >
                      <Check size={14} />
                      <span>Confirmar</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setBusyId(item.id);
                        void onDiscard(item.id).finally(() => setBusyId(null));
                      }}
                      className="btn btn-secondary min-h-[40px] px-3 text-xs"
                    >
                      <X size={14} />
                      <span>Descartar</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const OverviewView: React.FC = () => {
  const {
    allTransactions,
    configs,
    coupleId,
    coupleModeEnabled,
    isTestMode,
    incomingShares,
    partnerLink,
    pendingFinanceInbox,
    bills: financeBills,
    pendingBills,
    addBill,
    markBillAsPaid,
    reopenBill,
    deleteBill,
    showToast,
    confirmFinanceInboxItem,
    discardFinanceInboxItem,
    validateIncomingShare,
  } = useFinance();
  const { ap, openEntryModal } = useOutletContext<FinanceOutletContext>();
  const [outrasModal, setOutrasModal] = useState<{
    title: string;
    total: number;
    items: PieSlice[];
  } | null>(null);
  const [editingShareId, setEditingShareId] = useState<string | null>(null);
  const [customPartnerValStr, setCustomPartnerValStr] = useState('');
  const [busyUpcomingBillId, setBusyUpcomingBillId] = useState<string | null>(null);

  const userToggledChartsRef = useRef(false);
  const [chartsExpanded, setChartsExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!userToggledChartsRef.current) {
        setChartsExpanded(e.matches);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;
  const pendingShares = useMemo(
    () => (coupleModeEnabled ? incomingShares.filter((s) => s.status === 'pending') : []),
    [coupleModeEnabled, incomingShares]
  );

  const inboxBankOptions = useMemo(() => {
    const names = configs.formatos.formats.map((f) => f.name).filter(Boolean);
    return Array.from(new Set([...names, 'Dinheiro', 'Outro']));
  }, [configs.formatos.formats]);

  const inboxCategoryOptions = useMemo(() => {
    const cats = configs.categorias.out.filter(Boolean);
    return cats.length > 0 ? cats : ['Outros'];
  }, [configs.categorias.out]);

  const periodLabel = useMemo(() => {
    if (ap.mode === 'month' && /^\d{4}-\d{2}$/.test(ap.ym || '')) {
      return mname(ap.ym);
    }
    if (ap.d0 && ap.d1) return `${fmtApDate(ap.d0)} a ${fmtApDate(ap.d1)}`;
    if (ap.d0) return `A partir de ${fmtApDate(ap.d0)}`;
    if (ap.d1) return `Até ${fmtApDate(ap.d1)}`;
    return 'Todo o histórico';
  }, [ap]);

  const {
    incTotal,
    outTotal,
    sobra,
    savingsRate,
    invAportes,
    inByCat,
    outByCat,
    outByBank,
    patTotal,
    patByType,
    patByBank,
    subsTotal,
    subsCount,
    priorityTips,
    upcomingBills,
  } = useMemo(() => {
    const excFn = (r: (typeof allTransactions)[number]) =>
      isExcludedRow(r, configs.categorias, ignoreNeutral);

    const periodRows = allTransactions.filter((r) => apMatch(r, ap) && !excFn(r));
    const incRows = periodRows.filter((r) => r.val > 0);
    const outRows = periodRows.filter((r) => r.val < 0);

    const incT = sum(incRows.map((r) => r.val));
    const outT = -sum(outRows.map((r) => r.val));
    const sb = incT - outT;
    const rate = incT > 0 ? (sb / incT) * 100 : 0;

    const invCat = catMap('Investimentos', configs.categorias.ren);
    const aportes = sum(
      allTransactions
        .filter((r) => apMatch(r, ap) && !r.ign && r.cat === invCat)
        .map((r) => -r.val)
    );

    const inMap: Record<string, number> = {};
    incRows.forEach((r) => {
      const c = r.cat || 'Sem categoria';
      inMap[c] = (inMap[c] || 0) + r.val;
    });

    const outCatMap: Record<string, number> = {};
    const outBankMap: Record<string, number> = {};
    outRows.forEach((r) => {
      const c = r.cat || 'Sem categoria';
      outCatMap[c] = (outCatMap[c] || 0) - r.val;
      const b = r.bank || 'Sem banco';
      outBankMap[b] = (outBankMap[b] || 0) - r.val;
    });

    const patRows = allTransactions.filter(
      (r) => !r.ign && r.cat === invCat && (!ap.d1 || r.date <= ap.d1)
    );
    const pTotal = sum(patRows.map((r) => -r.val));
    const pType: Record<string, number> = {};
    const pBank: Record<string, number> = {};
    patRows.forEach((r) => {
      const t = invType(r.desc);
      pType[t] = (pType[t] || 0) - r.val;
      const b = r.bank || 'Outro';
      pBank[b] = (pBank[b] || 0) - r.val;
    });

    const subs = subsData(
      allTransactions,
      ap,
      configs.categorias,
      configs.assinaturas,
      excFn
    );

    const upToPeriod = allTransactions.filter((r) => !excFn(r) && (!ap.d1 || r.date <= ap.d1));
    const tips = computePriorityTips(upToPeriod.length ? upToPeriod : periodRows, configs.categorias);

    const today = new Date();
    const curMonthYm = curYM();
    const refMonthYm = apRefMonth(ap, allTransactions, excFn);
    const isViewingCurMonth = refMonthYm === curMonthYm;
    const todayDay = today.getDate();

    const bills: UpcomingBill[] = [];
    subs.forEach((s) => {
      if (s.paid) return;
      const subYm = s.ref || refMonthYm;
      const monthLen = dim(subYm);
      const effectiveDay = Math.min(
        Math.max(1, Math.round(configs.assinaturas.dueDays?.[s.k] ?? s.day)),
        monthLen
      );
      const dueYmd = `${subYm}-${pad(effectiveDay)}`;
      const prox = getTemporalProximity(dueYmd);
      const sortOrder = prox ? prox.diffDays : effectiveDay;

      bills.push({
        id: `sub-${s.k}`,
        label: s.name,
        day: effectiveDay,
        dueYmd,
        amount: s.habit,
        kind: 'sub',
        sortOrder,
      });
    });

    configs.formatos.formats.forEach((fmt) => {
      if (!fmt.dueDay || !Number.isFinite(fmt.dueDay)) return;
      const rawDueDay = Math.max(1, Math.round(fmt.dueDay));
      let targetYm = refMonthYm;
      let clampedDue = Math.min(rawDueDay, dim(targetYm));

      if (isViewingCurMonth && clampedDue < todayDay) {
        const [y, m] = curMonthYm.split('-').map(Number);
        const nextDate = new Date(y, m, 1);
        targetYm = `${nextDate.getFullYear()}-${pad(nextDate.getMonth() + 1)}`;
        clampedDue = Math.min(rawDueDay, dim(targetYm));
      }

      const dueYmd = `${targetYm}-${pad(clampedDue)}`;
      const bankSpend = outBankMap[fmt.name] || 0;
      const prox = getTemporalProximity(dueYmd);
      const sortOrder = prox ? prox.diffDays : clampedDue;

      bills.push({
        id: `card-${fmt.id}`,
        label: `Fatura ${fmt.name}`,
        day: clampedDue,
        dueYmd,
        amount: bankSpend > 0 ? bankSpend : null,
        kind: 'card',
        sortOrder,
      });
    });

    pendingBills.forEach((b) => {
      const prox = getTemporalProximity(b.dueDate);
      const dayNum = Number(b.dueDate.slice(8, 10)) || 1;
      bills.push({
        id: `bill-${b.id}`,
        label: b.description,
        day: dayNum,
        dueYmd: b.dueDate,
        amount: b.amount,
        kind: 'bill',
        sortOrder: prox ? prox.diffDays : 999,
        billObj: b,
        isShared: b.isShared,
      });
    });

    bills.sort(
      (a, b) => a.sortOrder - b.sortOrder || a.day - b.day || a.label.localeCompare(b.label, 'pt-BR')
    );

    return {
      incTotal: incT,
      outTotal: outT,
      sobra: sb,
      savingsRate: rate,
      invAportes: aportes,
      inByCat: Object.entries(inMap).map(([label, value]) => ({
        label,
        value,
        color: catMetaOf(label, configs.categorias).color,
      })),
      outByCat: Object.entries(outCatMap).map(([label, value]) => ({
        label,
        value,
        color: catMetaOf(label, configs.categorias).color,
      })),
      outByBank: Object.entries(outBankMap).map(([label, value]) => ({
        label,
        value,
        color: bankTheme(label, configs.formatos.formats).bg,
      })),
      patTotal: pTotal,
      patByType: Object.entries(pType).sort((a, b) => b[1] - a[1]),
      patByBank: Object.entries(pBank).sort((a, b) => b[1] - a[1]),
      subsTotal: sum(subs.map((s) => s.habit)),
      subsCount: subs.length,
      priorityTips: tips,
      upcomingBills: bills,
    };
  }, [allTransactions, ap, configs, ignoreNeutral, pendingBills]);

  if (allTransactions.length === 0) {
    return (
      <div className="space-y-4">
        <FinanceInboxSection
          items={pendingFinanceInbox}
          bankOptions={inboxBankOptions}
          categoryOptions={inboxCategoryOptions}
          partnerLink={partnerLink}
          coupleModeEnabled={coupleModeEnabled}
          onConfirm={confirmFinanceInboxItem}
          onDiscard={discardFinanceInboxItem}
        />

        {pendingShares.length > 0 && (
          <div className="card space-y-2 border-[var(--accent)]">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Users size={16} className="text-[var(--accent)]" />
              <span className="tabular-nums">
                Gastos compartilhados pendentes ({pendingShares.length})
              </span>
            </div>
            {pendingShares.map((sh) => (
              <div
                key={sh.shareId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-xs"
              >
                <div>
                  <div className="font-semibold">
                    {sh.desc} · <span className="text-[var(--muted)] tabular-nums">{dmy(sh.date)}</span>
                  </div>
                  <div className="text-[var(--muted)] tabular-nums">
                    Enviado por {sh.senderName} · Total {brl(sh.totalVal)} · Sua parte:{' '}
                    <strong>{brl(sh.partnerVal)}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void validateIncomingShare(sh.shareId, 'accept')}
                    className="btn btn-primary btn--xs"
                  >
                    <Check size={12} />
                    <span>Validar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void validateIncomingShare(sh.shareId, 'reject')}
                    className="btn btn-secondary btn--xs"
                  >
                    <X size={12} />
                    <span>Recusar</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <CoupleSettlementCard />

        <SplitwiseOverviewCard />

        <PayableBillsSection
          bills={financeBills}
          bankOptions={inboxBankOptions}
          categoryOptions={inboxCategoryOptions}
          coupleId={coupleId}
          partnerLink={partnerLink}
          onAddBill={addBill}
          onMarkPaid={markBillAsPaid}
          onReopen={reopenBill}
          onDelete={deleteBill}
          onNotify={(msg) => showToast(msg)}
        />

        <div className="card flex flex-col items-center justify-center gap-3 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-[var(--radius-lg)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Plus size={24} />
          </div>
          <h2 className="!m-0 !bg-none !p-0 font-display text-xl font-semibold">
            {isTestMode ? 'Nenhum lançamento encontrado' : 'Seu painel financeiro está pronto'}
          </h2>
          <p className="max-w-md text-sm text-[var(--muted)]">
            {isTestMode
              ? 'Adicione novos lançamentos de teste para visualizar indicadores e gráficos.'
              : 'Esta conta iniciou com o banco local 100% zerado. Adicione um lançamento rápido com IA ou importe um extrato PDF/OFX/CSV.'}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => openEntryModal('manual')}
              className="btn btn-primary"
            >
              <Plus size={15} />
              <span>Lançamento Manual</span>
            </button>
            <button
              type="button"
              onClick={() => openEntryModal('ai')}
              className="btn btn-secondary"
            >
              <Sparkles size={15} />
              <span>Lançamento Rápido (IA)</span>
            </button>
            <button
              type="button"
              onClick={() => openEntryModal('file')}
              className="btn btn-secondary"
            >
              Importar Extrato
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <FinanceInboxSection
        items={pendingFinanceInbox}
        bankOptions={inboxBankOptions}
        categoryOptions={inboxCategoryOptions}
        partnerLink={partnerLink}
        coupleModeEnabled={coupleModeEnabled}
        onConfirm={confirmFinanceInboxItem}
        onDiscard={discardFinanceInboxItem}
      />

      {/* Pending Punctual Share Validation */}
      {pendingShares.length > 0 && (
        <div className="card space-y-2 border-[var(--accent)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Users size={16} className="text-[var(--accent)]" />
              <span className="tabular-nums">
                Validação de Gastos Compartilhados ({pendingShares.length})
              </span>
            </div>
            <span className="text-xs font-medium text-[var(--status-warn)]">
              Aguardando validação
            </span>
          </div>
          <div className="space-y-2">
            {pendingShares.map((sh) => {
              const isEditing = editingShareId === sh.shareId;
              return (
                <div
                  key={sh.shareId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {sh.desc} ·{' '}
                      <span className="font-mono-tabular text-[var(--muted)] tabular-nums">
                        {dmy(sh.date)}
                      </span>
                    </div>
                    <div className="text-[var(--muted)] tabular-nums">
                      De {sh.senderName} ({sh.bank || 'Extrato'}) · Total {brl(sh.totalVal)} · Sua
                      parte sugerida:{' '}
                      <strong className="text-[var(--foreground)]">{brl(sh.partnerVal)}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isEditing ? (
                      <>
                        <input
                          type="number"
                          step="0.01"
                          value={customPartnerValStr}
                          onChange={(e) => setCustomPartnerValStr(e.target.value)}
                          className="pf-input w-28 font-mono-tabular tabular-nums"
                          aria-label="Editar sua parte"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const val = Number(customPartnerValStr.replace(',', '.'));
                            if (Number.isFinite(val)) {
                              void validateIncomingShare(sh.shareId, 'accept', val);
                              setEditingShareId(null);
                            }
                          }}
                          className="btn btn-primary btn--xs"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingShareId(null)}
                          className="btn btn-secondary btn--xs"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void validateIncomingShare(sh.shareId, 'accept')}
                          className="btn btn-primary btn--xs"
                        >
                          <Check size={12} />
                          <span className="tabular-nums">Aceitar ({brl(sh.partnerVal)})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingShareId(sh.shareId);
                            setCustomPartnerValStr(String(sh.partnerVal));
                          }}
                          className="btn btn-secondary btn--xs"
                        >
                          Ajustar valor
                        </button>
                        <button
                          type="button"
                          onClick={() => void validateIncomingShare(sh.shareId, 'reject')}
                          className="btn btn-secondary btn--xs"
                        >
                          <X size={12} />
                          <span>Recusar</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Single Compact Monthly Summary Card (Anotaí Início pattern) */}
      <section
        aria-label="Resumo mensal"
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-2.5">
          <h2 className="!m-0 !bg-none !p-0 font-display text-base font-semibold text-[var(--foreground)]">
            Resumo mensal
          </h2>
          <span className="text-xs capitalize text-[var(--muted)] tabular-nums">
            {periodLabel}
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-3 divide-x divide-[var(--border)]">
          <div className="min-w-0 pr-2 sm:pr-4">
            <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
              <ArrowUpRight
                size={13}
                className="shrink-0 text-[var(--status-ok)]"
                aria-hidden="true"
              />
              <span className="truncate">Entradas</span>
            </div>
            <p className="mt-1 break-words text-[13px] font-semibold tracking-tight text-[var(--status-ok)] tabular-nums sm:text-xl">
              {brl(incTotal)}
            </p>
          </div>

          <div className="min-w-0 px-2 sm:px-4">
            <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
              <ArrowDownRight
                size={13}
                className="shrink-0 text-[var(--status-alert)]"
                aria-hidden="true"
              />
              <span className="truncate">Saídas</span>
            </div>
            <p className="mt-1 break-words text-[13px] font-semibold tracking-tight text-[var(--status-alert)] tabular-nums sm:text-xl">
              {brl(outTotal)}
            </p>
          </div>

          <div className="min-w-0 pl-2 sm:pl-4">
            <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
              <PiggyBank
                size={13}
                className="shrink-0 text-[var(--accent)]"
                aria-hidden="true"
              />
              <span className="truncate sm:hidden">Poupança</span>
              <span className="hidden truncate sm:inline">Taxa de Poupança</span>
            </div>
            <p
              className={`mt-1 text-[13px] font-semibold tracking-tight tabular-nums sm:text-xl ${
                sobra >= 0 ? 'text-[var(--status-ok)]' : 'text-[var(--status-alert)]'
              }`}
            >
              {pct(savingsRate)}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--muted)] tabular-nums">
          <span>
            Sobra:{' '}
            <strong
              className={`font-semibold ${
                sobra >= 0 ? 'text-[var(--foreground)]' : 'text-[var(--status-alert)]'
              }`}
            >
              {brl(sobra)}
            </strong>
          </span>
          <span>
            Aportes:{' '}
            <strong className="font-semibold text-[var(--foreground)]">{brl(invAportes)}</strong>
          </span>
        </div>
      </section>

      <CoupleSettlementCard />

      <SplitwiseOverviewCard />

      <PayableBillsSection
        bills={financeBills}
        bankOptions={inboxBankOptions}
        categoryOptions={inboxCategoryOptions}
        coupleId={coupleId}
        partnerLink={partnerLink}
        onAddBill={addBill}
        onMarkPaid={markBillAsPaid}
        onReopen={reopenBill}
        onDelete={deleteBill}
        onNotify={(msg) => showToast(msg)}
      />

      {/* Prioritized Insights Financeiros & Contas a Vencer */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section
          aria-label="Insights Financeiros"
          className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 lg:col-span-7"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <Sparkles
                  size={16}
                  className="shrink-0 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h3 className="!m-0 !bg-none !p-0 font-display text-base font-semibold text-[var(--foreground)]">
                  Insights Financeiros
                </h3>
              </div>
              <Link
                to="/financeiro/insights"
                className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Ver análise completa
              </Link>
            </div>

            {priorityTips.length === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">
                Adicione mais histórico mensal para receber recomendações de economia personalizadas.
              </p>
            ) : (
              <ul className="mt-1 divide-y divide-[var(--border)]">
                {priorityTips.slice(0, 3).map((tip, idx) => (
                  <li key={tip.t} className="space-y-1 py-3 first:pt-2.5 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--foreground)]">
                        {tip.t}
                      </span>
                      <span className="font-mono-tabular shrink-0 text-[11px] font-semibold text-[var(--muted)] tabular-nums">
                        #{idx + 1}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--muted)]">{tip.ev}</p>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pt-0.5 text-xs">
                      <span className="font-medium text-[var(--foreground)]">{tip.x}</span>
                      <span className="font-mono-tabular shrink-0 font-semibold text-[var(--status-ok)] tabular-nums">
                        {tip.m}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section
          aria-label="Contas a Vencer"
          className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 lg:col-span-5"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <CalendarClock
                  size={16}
                  className="shrink-0 text-[var(--accent)]"
                  aria-hidden="true"
                />
                <h3 className="!m-0 !bg-none !p-0 font-display text-base font-semibold text-[var(--foreground)]">
                  Contas a Vencer
                </h3>
              </div>
              <Link
                to="/financeiro/insights"
                className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Radar ({subsCount})
              </Link>
            </div>

            {upcomingBills.length === 0 ? (
              <div className="mt-3 space-y-2 text-xs text-[var(--muted)]">
                <p className="leading-relaxed">
                  Nenhuma conta fixa em aberto ou vencimento de cartão configurado para este período.
                </p>
                <p className="tabular-nums">
                  Fixas monitoradas: <strong className="text-[var(--foreground)]">{subsCount}</strong>{' '}
                  ({brl(subsTotal)}/mês)
                </p>
              </div>
            ) : (
              <ul className="mt-1 divide-y divide-[var(--border)]">
                {upcomingBills.slice(0, 5).map((bill) => (
                  <li
                    key={bill.id}
                    className="flex flex-wrap items-center justify-between gap-2.5 py-2.5 first:pt-2.5 last:pb-0"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--muted)]">
                        {bill.kind === 'card' ? (
                          <CreditCard size={14} aria-hidden="true" />
                        ) : bill.kind === 'bill' ? (
                          <CalendarClock size={14} aria-hidden="true" />
                        ) : (
                          <Repeat size={14} aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-xs font-semibold text-[var(--foreground)]">
                            {bill.label}
                          </p>
                          {coupleModeEnabled && bill.isShared && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                              <Users size={10} aria-hidden="true" />
                              Casal
                            </span>
                          )}
                        </div>
                        <TemporalProximityBadge
                          targetYmd={bill.dueYmd}
                          billMode
                          className="mt-0.5"
                        />
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 tabular-nums">
                      {bill.amount !== null ? (
                        <span className="font-mono-tabular text-xs font-semibold text-[var(--foreground)]">
                          {brl(bill.amount)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[var(--muted)]">Cartão</span>
                      )}
                      {bill.billObj && (
                        <button
                          type="button"
                          disabled={busyUpcomingBillId === bill.billObj.id}
                          onClick={() => {
                            const target = bill.billObj!;
                            setBusyUpcomingBillId(target.id);
                            void markBillAsPaid(target)
                              .then(() => showToast('Conta marcada como paga.'))
                              .catch((err) =>
                                showToast(
                                  err instanceof Error ? err.message : 'Erro ao pagar conta.'
                                )
                              )
                              .finally(() => setBusyUpcomingBillId(null));
                          }}
                          className="btn btn-secondary min-h-[36px] px-2.5 text-[11px]"
                        >
                          <Check size={12} aria-hidden="true" />
                          <span>Marcar como Pago</span>
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {upcomingBills.length > 5 && (
            <div className="mt-3 border-t border-[var(--border)] pt-2 text-right">
              <Link
                to="/financeiro/insights"
                className="text-xs font-medium text-[var(--accent)] tabular-nums hover:underline"
              >
                Ver mais {upcomingBills.length - 5} vencimentos no Radar
              </Link>
            </div>
          )}
        </section>
      </div>

      {/* Collapsible Detailed Charts Section (closed by default on mobile, open on desktop) */}
      <section aria-label="Gráficos detalhados" className="space-y-3">
        <button
          type="button"
          onClick={() => {
            userToggledChartsRef.current = true;
            setChartsExpanded((prev) => !prev);
          }}
          aria-expanded={chartsExpanded}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)]/50 sm:px-5"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <PieChart
              size={17}
              className="shrink-0 text-[var(--accent)]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <span className="font-display text-base font-semibold text-[var(--foreground)]">
                Ver gráficos detalhados
              </span>
              <p className="truncate text-xs text-[var(--muted)]">
                Receitas por categoria, saídas por categoria e por banco / cartão
              </p>
            </div>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
            <span className="hidden sm:inline">{chartsExpanded ? 'Recolher' : 'Expandir'}</span>
            {chartsExpanded ? (
              <ChevronUp size={16} aria-hidden="true" />
            ) : (
              <ChevronDown size={16} aria-hidden="true" />
            )}
          </span>
        </button>

        {chartsExpanded && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <SvgPieCard
              title="Receitas por categoria"
              entries={inByCat}
              emptyText="Sem receitas no período"
              onOpenOutras={(title, total, items) => setOutrasModal({ title, total, items })}
            />
            <SvgPieCard
              title="Saídas por categoria"
              entries={outByCat}
              emptyText="Sem saídas no período"
              onOpenOutras={(title, total, items) => setOutrasModal({ title, total, items })}
            />
            <SvgPieCard
              title="Saídas por banco / cartão"
              entries={outByBank}
              emptyText="Sem saídas no período"
              onOpenOutras={(title, total, items) => setOutrasModal({ title, total, items })}
            />
          </div>
        )}
      </section>

      {/* Patrimônio Alocado */}
      <div className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp size={18} className="text-[var(--accent)]" aria-hidden="true" />
            <h3 className="!m-0 !bg-none !p-0 !text-base font-semibold">
              Patrimônio Alocado (Investimentos)
            </h3>
          </div>
          <span className="font-mono-tabular text-lg font-bold text-[var(--foreground)] tabular-nums">
            {brl(patTotal)}
          </span>
        </div>

        {patTotal === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            Nenhum aporte ou resgate registrado na categoria Investimentos até o fim do período.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Por modalidade
              </div>
              <div className="space-y-1.5">
                {patByType.map(([type, val]) => (
                  <div
                    key={type}
                    className="flex items-center justify-between rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs"
                  >
                    <span className="font-medium">{type}</span>
                    <span className="font-mono-tabular font-semibold tabular-nums">{brl(val)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                Por instituição
              </div>
              <div className="space-y-1.5">
                {patByBank.map(([bank, val]) => (
                  <div
                    key={bank}
                    className="flex items-center justify-between rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs"
                  >
                    <span className="font-medium">{bank}</span>
                    <span className="font-mono-tabular font-semibold tabular-nums">{brl(val)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {outrasModal && (
        <OutrasModal
          title={outrasModal.title}
          total={outrasModal.total}
          items={outrasModal.items}
          onClose={() => setOutrasModal(null)}
        />
      )}
    </div>
  );
};
