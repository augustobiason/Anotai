import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  EyeOff,
  Lightbulb,
  Radar,
  Repeat,
  RotateCcw,
  Sparkles,
  Target,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import type { EconomyProfileId } from '../../types/finance';
import type { FinanceOutletContext } from '../Shell';
import { CalendarBillingSyncModal } from '../modals/CalendarBillingSyncModal';
import {
  ECON_PROFILES,
  apMatch,
  computePriorityTips,
  econVarCats,
  fullMonths,
  isExcludedRow,
  recurring,
  spendBy,
  subsData,
} from '../../utils/analytics';
import { brl, dim, dmy, mname, pad, pct, sum } from '../../utils/format';
import { TemporalProximityBadge } from '../../../../components/TemporalProximityBadge';

export const InsightsView: React.FC = () => {
  const { allTransactions, configs, updateConfig, showToast } = useFinance();
  const { ap } = useOutletContext<FinanceOutletContext>();

  const [subTab, setSubTab] = useState<'gargalos' | 'economia' | 'radar'>('gargalos');
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [calendarSyncOpen, setCalendarSyncOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!profileDropdownOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileDropdownOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [profileDropdownOpen]);

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;
  const excFn = (r: (typeof allTransactions)[number]) =>
    isExcludedRow(r, configs.categorias, ignoreNeutral);

  const periodRows = useMemo(
    () => allTransactions.filter((r) => apMatch(r, ap) && !excFn(r)),
    [allTransactions, ap, configs.categorias, ignoreNeutral]
  );

  const tips = useMemo(
    () => computePriorityTips(periodRows, configs.categorias),
    [periodRows, configs.categorias]
  );

  const subs = useMemo(
    () =>
      subsData(
        allTransactions,
        ap,
        configs.categorias,
        configs.assinaturas,
        excFn
      ),
    [allTransactions, ap, configs.categorias, configs.assinaturas, ignoreNeutral]
  );

  const recItems = useMemo(() => recurring(periodRows), [periodRows]);
  const recIncomes = recItems.filter((x) => x.sign > 0);
  const recExpenses = recItems.filter((x) => x.sign < 0);

  const econ = configs.economia;
  const cutPct = econ.cuts[econ.profile] ?? 25;
  const varCats = useMemo(
    () => econVarCats(econ, configs.categorias),
    [econ, configs.categorias]
  );

  const econPlan = useMemo(() => {
    const fm = fullMonths(allTransactions);
    const refMonths = fm.length
      ? fm
      : [...new Set(periodRows.map((r) => r.date.slice(0, 7)))].sort();
    const catTotals: Record<string, number> = {};
    varCats.forEach((c) => {
      const monthlyVals = refMonths.map((m) => spendBy(allTransactions, m, excFn)[c] || 0);
      const avg = monthlyVals.length ? sum(monthlyVals) / monthlyVals.length : 0;
      if (avg > 0) catTotals[c] = avg;
    });

    const items = Object.entries(catTotals)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, avg]) => {
        const target = Math.round(avg * (1 - cutPct / 100));
        return { cat, avg, target, save: Math.max(0, avg - target) };
      });
    const totalSave = sum(items.map((i) => i.save));
    return { items, totalSave };
  }, [allTransactions, periodRows, varCats, cutPct, configs.categorias, ignoreNeutral]);

  const applyEconomyToBudgets = () => {
    const nextTetos = { ...configs.metas.tetos };
    econPlan.items.forEach((i) => {
      if (i.target > 0) nextTetos[i.cat] = i.target;
    });
    updateConfig('metas', { ...configs.metas, tetos: nextTetos });
    showToast(
      `Metas atualizadas com o perfil "${ECON_PROFILES.find((p) => p.id === econ.profile)?.name}".`
    );
  };

  const ignoreSub = (k: string) => {
    const next = {
      ...configs.assinaturas,
      marked: configs.assinaturas.marked.filter((x) => x !== k),
      ignored: [...new Set([...configs.assinaturas.ignored, k])],
    };
    updateConfig('assinaturas', next);
    showToast('Item ocultado do Radar de Assinaturas.');
  };

  const restoreIgnoredSubs = () => {
    updateConfig('assinaturas', { ...configs.assinaturas, ignored: [] });
    showToast('Itens ignorados do radar restaurados.');
  };

  const updateSubDueDay = (k: string, rawVal: string) => {
    const parsed = Number(rawVal);
    const nextDueDays = { ...(configs.assinaturas.dueDays ?? {}) };
    if (!rawVal.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      delete nextDueDays[k];
    } else {
      nextDueDays[k] = Math.max(1, Math.min(31, Math.round(parsed)));
    }
    updateConfig('assinaturas', { ...configs.assinaturas, dueDays: nextDueDays });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="seg flex-wrap w-full sm:w-auto">
          <button
            type="button"
            aria-pressed={subTab === 'gargalos'}
            onClick={() => setSubTab('gargalos')}
          >
            <Lightbulb size={14} />
            <span>Insights e gargalos ({tips.length})</span>
          </button>
          <button
            type="button"
            aria-pressed={subTab === 'economia'}
            onClick={() => setSubTab('economia')}
          >
            <Sparkles size={14} />
            <span>Dicas de economia</span>
          </button>
          <button
            type="button"
            aria-pressed={subTab === 'radar'}
            onClick={() => setSubTab('radar')}
          >
            <Radar size={14} />
            <span>Radar de assinaturas ({subs.length})</span>
          </button>
        </div>
      </div>

      {subTab === 'gargalos' && (
        <div className="space-y-4">
          {tips.length === 0 ? (
            <div className="card py-8 text-center text-sm text-[var(--muted)]">
              Nenhum gargalo relevante identificado para o período atual.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {tips.map((tp, idx) => (
                <div key={idx} className="card flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="!m-0 !text-base">{tp.t}</h3>
                      <span className="bdg on tabular-nums">{tp.m}</span>
                    </div>
                    <p className="mt-2 text-xs text-[var(--muted)]">{tp.ev}</p>
                  </div>
                  <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-medium">
                    {tp.x}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Recurring summary */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="card space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Repeat size={15} className="text-[var(--status-ok)]" />
                <span>Entradas Recorrentes ({recIncomes.length})</span>
              </div>
              {recIncomes.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  Necessário ao menos 2 meses de histórico.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {recIncomes.slice(0, 8).map((r) => (
                    <div
                      key={r.desc}
                      className="flex items-center justify-between rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-medium">{r.desc}</span>
                      <span className="font-mono-tabular font-semibold text-[var(--status-ok)] tabular-nums">
                        {brl(r.avg)}/mês
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Repeat size={15} className="text-[var(--status-alert)]" />
                <span>Saídas Recorrentes ({recExpenses.length})</span>
              </div>
              {recExpenses.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  Necessário ao menos 2 meses de histórico.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {recExpenses.slice(0, 8).map((r) => (
                    <div
                      key={r.desc}
                      className="flex items-center justify-between rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-medium">{r.desc}</span>
                      <span className="font-mono-tabular font-semibold text-[var(--status-alert)] tabular-nums">
                        {brl(r.avg)}/mês
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'economia' && (
        <div className="space-y-4">
          <div className="card !p-3 sm:!p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileDropdownOpen((o) => !o)}
                  aria-expanded={profileDropdownOpen}
                  aria-haspopup="listbox"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] sm:text-sm"
                >
                  <span className="text-[var(--muted)]">Perfil:</span>
                  <strong className="font-semibold text-[var(--foreground)]">
                    {ECON_PROFILES.find((p) => p.id === econ.profile)?.name || 'Equilibrado'}
                  </strong>
                  <span className="font-mono-tabular text-[11px] text-[var(--accent)] tabular-nums">
                    (-{cutPct}%)
                  </span>
                  <ChevronDown
                    size={14}
                    className={`text-[var(--muted)] transition-transform ${
                      profileDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {profileDropdownOpen && (
                  <div
                    role="listbox"
                    aria-label="Selecionar perfil de economia"
                    className="absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2.5rem)] space-y-1 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-popover)]"
                  >
                    {ECON_PROFILES.map((p) => {
                      const active = econ.profile === p.id;
                      return (
                        <div
                          key={p.id}
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            updateConfig('economia', { ...econ, profile: p.id });
                            setProfileDropdownOpen(false);
                          }}
                          className={`flex cursor-pointer flex-col gap-1 rounded-[var(--radius-sm)] px-2.5 py-2 text-xs transition-colors ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--surface-subtle)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-semibold">
                              {active && <Check size={13} className="text-[var(--accent)]" />}
                              <span>{p.name}</span>
                            </span>
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="text-[10px] text-[var(--muted)]">Corte %:</span>
                              <input
                                type="number"
                                min={0}
                                max={90}
                                value={econ.cuts[p.id]}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0,
                                    Math.min(90, Number(e.target.value) || 0)
                                  );
                                  updateConfig('economia', {
                                    ...econ,
                                    cuts: { ...econ.cuts, [p.id as EconomyProfileId]: val },
                                  });
                                }}
                                aria-label={`Porcentagem de corte para ${p.name}`}
                                className="pf-input w-16 !py-1 !px-2 lg:!py-0.5 lg:!px-1.5 lg:!text-xs font-mono-tabular tabular-nums"
                              />
                            </div>
                          </div>
                          <p className="m-0 text-[11px] leading-snug text-[var(--muted)]">
                            {p.desc}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="text-xs tabular-nums sm:text-sm">
                Economia potencial:{' '}
                <strong className="font-mono-tabular text-[var(--status-ok)]">
                  {brl(econPlan.totalSave)}/mês
                </strong>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
              <span className="text-[11px] text-[var(--muted)]">
                Corte aplicado sobre categorias variáveis para projetar tetos sugeridos.
              </span>
              <button
                type="button"
                disabled={econPlan.items.length === 0}
                onClick={applyEconomyToBudgets}
                className="btn btn-primary btn--sm"
              >
                <Target size={14} />
                <span>Aplicar tetos em Metas de Orçamento</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {econPlan.items.map((it) => (
              <div key={it.cat} className="card !p-3.5 space-y-1.5">
                <div className="font-semibold text-sm truncate">{it.cat}</div>
                <div className="flex items-center justify-between text-xs text-[var(--muted)] tabular-nums">
                  <span>Média atual: {brl(it.avg)}</span>
                  <span className="text-[var(--status-ok)] font-semibold">-{brl(it.save)}</span>
                </div>
                <div className="rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-mono-tabular tabular-nums">
                  Teto sugerido: <strong>{brl(it.target)}</strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'radar' && (
        <div className="space-y-3">
          <div className="card flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="!m-0 !text-base">Radar de Assinaturas e Contas Fixas</h3>
              <p className="text-xs text-[var(--muted)] tabular-nums">
                {subs.length} item(ns) · Total estimado:{' '}
                <strong>{brl(sum(subs.map((s) => s.habit)))}/mês</strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCalendarSyncOpen(true)}
                className="btn btn-primary btn--sm"
              >
                <Calendar size={13} />
                <span>Enviar vencimentos ao Calendar</span>
              </button>
              {configs.assinaturas.ignored.length > 0 && (
                <button
                  type="button"
                  onClick={restoreIgnoredSubs}
                  className="btn btn-secondary btn--sm"
                >
                  <RotateCcw size={13} />
                  <span>Restaurar ocultas ({configs.assinaturas.ignored.length})</span>
                </button>
              )}
            </div>
          </div>

          {subs.length === 0 ? (
            <div className="card py-8 text-center text-sm text-[var(--muted)]">
              Nenhuma assinatura detectada até o momento. Marque lançamentos na aba Lançamentos para
              fixá-los aqui.
            </div>
          ) : (
            <>
              <div className="wrap hidden md:block">
                <table className="pf-table w-full">
                  <thead>
                    <tr>
                      <th>Serviço / Conta</th>
                      <th style={{ width: 112 }}>Venc. (dia)</th>
                      <th style={{ width: 170 }}>
                        Status ({subs[0] ? mname(subs[0].ref) : ''})
                      </th>
                      <th style={{ width: 140 }}>Reajuste</th>
                      <th className="r" style={{ width: 120 }}>
                        Valor habitual
                      </th>
                      <th style={{ width: 70 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {subs.map((s) => {
                      const effectiveDay = configs.assinaturas.dueDays?.[s.k] ?? s.day;
                      const clampedDay = Math.min(Math.max(1, Math.round(effectiveDay)), dim(s.ref));
                      const dueYmd = `${s.ref}-${pad(clampedDay)}`;
                      return (
                      <tr key={s.k}>
                        <td className="font-medium">{s.name}</td>
                        <td className="font-mono-tabular tabular-nums">
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-[var(--muted)]">Dia</span>
                            <input
                              type="number"
                              min={1}
                              max={31}
                              value={effectiveDay}
                              onChange={(e) => updateSubDueDay(s.k, e.target.value)}
                              aria-label={`Dia de vencimento de ${s.name}`}
                              className="pf-input w-14 !py-0.5 !px-1.5 text-xs font-mono-tabular tabular-nums"
                            />
                          </div>
                        </td>
                        <td>
                          {s.paid ? (
                            <span className="bdg on tabular-nums">
                              <CheckCircle2 size={11} />
                              Pago {dmy(s.paidDay)}
                            </span>
                          ) : (
                            <TemporalProximityBadge targetYmd={dueYmd} billMode />
                          )}
                        </td>
                        <td className="tabular-nums">
                          {s.change ? (
                            <span className={`bdg ${s.change.pct > 0 ? 'off' : 'on'}`}>
                              {s.change.pct > 0 ? '+' : ''}
                              {pct(s.change.pct)}
                            </span>
                          ) : (
                            <span className="text-xs text-[var(--muted)]">Estável</span>
                          )}
                        </td>
                        <td className="r font-semibold">{brl(s.habit)}</td>
                        <td>
                          <button
                            type="button"
                            onClick={() => ignoreSub(s.k)}
                            className="icon-square-btn icon-square-btn--xs"
                            title="Ocultar do radar"
                            aria-label={`Ocultar ${s.name}`}
                          >
                            <EyeOff size={13} />
                          </button>
                        </td>
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2 md:hidden">
                {subs.map((s) => {
                  const effectiveDay = configs.assinaturas.dueDays?.[s.k] ?? s.day;
                  const clampedDay = Math.min(Math.max(1, Math.round(effectiveDay)), dim(s.ref));
                  const dueYmd = `${s.ref}-${pad(clampedDay)}`;
                  return (
                  <div key={s.k} className="card !p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-sm">{s.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                        {s.paid ? (
                          <>
                            <span className="text-[var(--muted)] tabular-nums">Dia {effectiveDay}</span>
                            <span className="bdg on">Pago {dmy(s.paidDay)}</span>
                          </>
                        ) : (
                          <TemporalProximityBadge targetYmd={dueYmd} billMode />
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-tabular font-bold tabular-nums">
                        {brl(s.habit)}
                      </span>
                      <button
                        type="button"
                        onClick={() => ignoreSub(s.k)}
                        className="icon-square-btn icon-square-btn--xs"
                        aria-label={`Ocultar ${s.name}`}
                      >
                        <EyeOff size={14} />
                      </button>
                    </div>
                  </div>
                );})}
              </div>
            </>
          )}
        </div>
      )}

      {calendarSyncOpen && (
        <CalendarBillingSyncModal
          initialYm={ap.mode === 'month' ? ap.ym : undefined}
          onClose={() => setCalendarSyncOpen(false)}
        />
      )}
    </div>
  );
};
