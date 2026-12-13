import type {
  FinanceQualitativeStatus,
  RadarItem,
} from '../types/anotai';
import { createId } from '../utils/format';
import { FinanceIdbStore } from '../modules/financeiro/storage/idbStore';
import type { ConfigStoreMap, Transaction } from '../modules/financeiro/types/finance';
import {
  isExcludedRow,
  latestDataYM,
  spendBy,
  subsData,
} from '../modules/financeiro/utils/analytics';
import { catMap, migrateRow } from '../modules/financeiro/utils/financeRules';
import { curYM, dim, pad, sum } from '../modules/financeiro/utils/format';

export interface FinanceBridgeSnapshot {
  transactions: Transaction[];
  configs: ConfigStoreMap;
}

export interface FinanceMonthBridgeSummary {
  monthKey: string;
  txCount: number;
  incomeTotal: number;
  expenseTotal: number;
  netTotal: number;
  savingsRatePct: number | null;
  reserveProgressPct: number | null;
  qualitativeStatus: FinanceQualitativeStatus;
  budgetsExceeded: Array<{ cat: string; spent: number; limit: number; overPct: number }>;
  budgetsNearLimit: Array<{ cat: string; spent: number; limit: number; pct: number }>;
  upcomingDues: Array<{
    label: string;
    day: number;
    daysUntil: number;
    kind: 'card' | 'sub';
    amount?: number;
  }>;
  subscriptionHikes: Array<{ name: string; from: number; to: number; pct: number }>;
}

function computeDaysUntilDay(targetDay: number, now: Date): number | null {
  if (!Number.isFinite(targetDay) || targetDay < 1 || targetDay > 31) return null;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const y = startOfToday.getFullYear();
  const m = startOfToday.getMonth();

  const daysInThisMonth = new Date(y, m + 1, 0).getDate();
  const clampedThis = Math.min(targetDay, daysInThisMonth);
  const candidateThis = new Date(y, m, clampedThis);
  const diffThis = Math.round((candidateThis.getTime() - startOfToday.getTime()) / 86_400_000);
  if (diffThis >= 0 && diffThis <= 5) return diffThis;

  // Handle month-end rollovers (e.g. Dec 29 looking ahead to Jan 2)
  const daysInNextMonth = new Date(y, m + 2, 0).getDate();
  const clampedNext = Math.min(targetDay, daysInNextMonth);
  const candidateNext = new Date(y, m + 1, clampedNext);
  const diffNext = Math.round((candidateNext.getTime() - startOfToday.getTime()) / 86_400_000);
  if (diffNext >= 0 && diffNext <= 5) return diffNext;

  return null;
}

export async function loadFinanceBridgeSnapshot(
  uid: string,
  isTestMode: boolean
): Promise<FinanceBridgeSnapshot | null> {
  if (!uid) return null;
  const store = new FinanceIdbStore(uid, isTestMode);
  try {
    await store.open();
    const { transactions, configs } = await store.loadAll();
    const ren = configs.categorias?.ren || {};
    const migrated = transactions.map((tx) => migrateRow(tx, ren));
    return { transactions: migrated, configs };
  } catch {
    return null;
  } finally {
    store.close();
  }
}

export function getFinanceMonthSummaryFromData(
  snapshot: FinanceBridgeSnapshot | null,
  monthKey: string,
  now: Date = new Date()
): FinanceMonthBridgeSummary | null {
  if (!snapshot || !/^\d{4}-\d{2}$/.test(monthKey)) return null;
  const { transactions, configs } = snapshot;
  const ignoreNeutral = Boolean(configs.interface?.ignoreNeutral ?? true);
  const excFn = (r: Transaction) => isExcludedRow(r, configs.categorias, ignoreNeutral);

  const monthRows = transactions.filter((r) => r.date.startsWith(monthKey));
  const eligible = monthRows.filter((r) => !excFn(r));

  const incomeTotal = sum(eligible.filter((r) => r.val > 0).map((r) => r.val));
  const expenseTotal = -sum(eligible.filter((r) => r.val < 0).map((r) => r.val));
  const netTotal = incomeTotal - expenseTotal;

  const savingsRatePct =
    incomeTotal > 0
      ? Math.max(-100, Math.min(100, Math.round(((incomeTotal - expenseTotal) / incomeTotal) * 1000) / 10))
      : null;

  const invCat = catMap('Investimentos', configs.categorias?.ren || {});
  const invTarget = configs.metas?.tetos?.[invCat] ?? 0;
  const invAllocated = sum(
    monthRows.filter((r) => r.cat === invCat && !r.ign).map((r) => -r.val)
  );
  let reserveProgressPct: number | null = null;
  if (invTarget > 0 && monthRows.length > 0) {
    reserveProgressPct = Math.max(
      0,
      Math.min(100, Math.round((Math.max(0, invAllocated) / invTarget) * 1000) / 10)
    );
  } else if (incomeTotal > 0 && invAllocated > 0) {
    reserveProgressPct = Math.max(
      0,
      Math.min(100, Math.round((invAllocated / incomeTotal) * 1000) / 10)
    );
  }

  const byCat = spendBy(transactions, monthKey, excFn);
  const budgetsExceeded: FinanceMonthBridgeSummary['budgetsExceeded'] = [];
  const budgetsNearLimit: FinanceMonthBridgeSummary['budgetsNearLimit'] = [];

  Object.entries(configs.metas?.tetos || {}).forEach(([cat, limit]) => {
    if (!limit || limit <= 0) return;
    const spent = byCat[cat] || 0;
    const ratio = spent / limit;
    if (spent > limit) {
      budgetsExceeded.push({
        cat,
        spent,
        limit,
        overPct: Math.round((ratio - 1) * 100),
      });
    } else if (ratio >= 0.9) {
      budgetsNearLimit.push({
        cat,
        spent,
        limit,
        pct: Math.round(ratio * 100),
      });
    }
  });

  budgetsExceeded.sort((a, b) => b.overPct - a.overPct);
  budgetsNearLimit.sort((a, b) => b.pct - a.pct);

  const lastDay = dim(monthKey);
  const subs = subsData(
    transactions,
    { mode: 'month', ym: monthKey, d0: `${monthKey}-01`, d1: `${monthKey}-${pad(lastDay)}` },
    configs.categorias,
    configs.assinaturas,
    excFn
  );

  const subscriptionHikes = subs
    .filter((s) => s.change !== null && s.change.pct >= 3)
    .map((s) => ({
      name: s.name,
      from: s.change!.from,
      to: s.change!.to,
      pct: s.change!.pct,
    }))
    .sort((a, b) => b.pct - a.pct);

  const upcomingDues: FinanceMonthBridgeSummary['upcomingDues'] = [];
  if (monthKey === curYM()) {
    for (const fmt of configs.formatos?.formats || []) {
      if (!fmt.dueDay) continue;
      const daysUntil = computeDaysUntilDay(fmt.dueDay, now);
      if (daysUntil !== null) {
        upcomingDues.push({
          label: `Fatura ${fmt.name}`,
          day: fmt.dueDay,
          daysUntil,
          kind: 'card',
        });
      }
    }

    for (const sub of subs) {
      if (sub.paid) continue;
      const day = configs.assinaturas?.dueDays?.[sub.k] ?? sub.day;
      const daysUntil = computeDaysUntilDay(day, now);
      if (daysUntil !== null) {
        upcomingDues.push({
          label: sub.name,
          day,
          daysUntil,
          kind: 'sub',
          amount: sub.habit,
        });
      }
    }

    upcomingDues.sort((a, b) => a.daysUntil - b.daysUntil || a.label.localeCompare(b.label, 'pt-BR'));
  }

  let qualitativeStatus: FinanceQualitativeStatus = 'equilibrado';
  if (
    budgetsExceeded.length > 0 ||
    (incomeTotal > 0 && netTotal < 0) ||
    (incomeTotal === 0 && expenseTotal > 0)
  ) {
    qualitativeStatus = 'atencao';
  } else if (savingsRatePct !== null && savingsRatePct >= 15) {
    qualitativeStatus = 'folga';
  }

  return {
    monthKey,
    txCount: monthRows.length,
    incomeTotal,
    expenseTotal,
    netTotal,
    savingsRatePct,
    reserveProgressPct,
    qualitativeStatus,
    budgetsExceeded,
    budgetsNearLimit,
    upcomingDues,
    subscriptionHikes,
  };
}

export function resolveCurrentFinanceMonthKey(snapshot: FinanceBridgeSnapshot | null): string {
  const current = curYM();
  if (!snapshot || snapshot.transactions.length === 0) return current;
  if (snapshot.transactions.some((r) => r.date.startsWith(current))) return current;
  return latestDataYM(snapshot.transactions) || current;
}

export function buildFinanceRadarCandidates(params: {
  snapshot: FinanceBridgeSnapshot | null;
  existingRadarItems: RadarItem[];
  now?: Date;
}): RadarItem[] {
  const { snapshot, existingRadarItems } = params;
  if (!snapshot || snapshot.transactions.length === 0) return [];

  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const currentMonth = curYM();
  const hasCur = snapshot.transactions.some((r) => r.date.startsWith(currentMonth));
  const targetMonth = hasCur
    ? currentMonth
    : latestDataYM(snapshot.transactions) || currentMonth;

  const summary = getFinanceMonthSummaryFromData(snapshot, targetMonth, now);
  if (!summary) return [];

  const existingTitles = new Set(
    existingRadarItems
      .filter((item) => item.status !== 'ignorada')
      .map((item) => item.title.trim().toLowerCase())
  );

  const generated: RadarItem[] = [];
  const pushIfNew = (item: Omit<RadarItem, 'id' | 'createdAt' | 'updatedAt'>) => {
    const key = item.title.trim().toLowerCase();
    if (existingTitles.has(key)) return;
    existingTitles.add(key);
    generated.push({
      ...item,
      id: createId('rad'),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  for (const bud of summary.budgetsExceeded.slice(0, 2)) {
    pushIfNew({
      title: `Orçamento excedido em ${bud.cat} (${targetMonth})`,
      summary: `Os gastos desta categoria ultrapassaram o teto mensal definido em ${bud.overPct}%.`,
      justification:
        'Sinal local cruzado do módulo Financeiro comparando o total do mês ao limite configurado.',
      category: 'manutencao',
      priority: 'alta',
      epistemicType: 'fato',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: [],
      areaIds: [],
      projectId: null,
      suggestedRecordType: 'acao',
      convertedRecordId: null,
    });
  }

  for (const near of summary.budgetsNearLimit.slice(0, 2)) {
    pushIfNew({
      title: `Teto próximo do limite em ${near.cat} (${near.pct}%)`,
      summary: `Você já utilizou ${near.pct}% do limite mensal previsto para ${near.cat} em ${targetMonth}.`,
      justification:
        'Sinal preventivo local do módulo Financeiro ao atingir 90% ou mais do orçamento da categoria.',
      category: 'manutencao',
      priority: 'media',
      epistemicType: 'fato',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: [],
      areaIds: [],
      projectId: null,
      suggestedRecordType: 'acao',
      convertedRecordId: null,
    });
  }

  for (const hike of summary.subscriptionHikes.slice(0, 2)) {
    pushIfNew({
      title: `Reajuste detectado em ${hike.name} (+${Math.round(hike.pct)}%)`,
      summary: `A cobrança recorrente de "${hike.name}" subiu ${Math.round(hike.pct)}% frente ao valor anterior.`,
      justification:
        'Sinal local do Radar de Assinaturas comparando o último lançamento ao histórico do serviço.',
      category: 'manutencao',
      priority: 'media',
      epistemicType: 'fato',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: [],
      areaIds: [],
      projectId: null,
      suggestedRecordType: 'decisao',
      convertedRecordId: null,
    });
  }

  for (const due of summary.upcomingDues.slice(0, 3)) {
    const whenText =
      due.daysUntil === 0
        ? 'vence hoje'
        : due.daysUntil === 1
          ? 'vence amanhã'
          : `vence em ${due.daysUntil} dias`;
    pushIfNew({
      title: `Vencimento próximo (${targetMonth}): ${due.label} (dia ${due.day})`,
      summary: `${due.label} ${whenText} (dia ${due.day}) e ainda não consta como quitado neste mês.`,
      justification:
        due.kind === 'card'
          ? 'Sinal local pela data de vencimento configurada no cartão.'
          : 'Sinal local pela previsão de cobrança no Radar de Assinaturas.',
      category: 'manutencao',
      priority: due.daysUntil <= 1 ? 'alta' : 'media',
      epistemicType: 'fato',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: [],
      areaIds: [],
      projectId: null,
      suggestedRecordType: 'acao',
      convertedRecordId: null,
    });
  }

  return generated;
}
