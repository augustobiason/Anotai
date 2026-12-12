import React, { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { SlidersHorizontal } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import type { FinanceOutletContext } from '../Shell';
import { apMatch, isExcludedRow, monthsOf } from '../../utils/analytics';
import { bankTheme, catMetaOf } from '../../utils/financeRules';
import { brl, mlab, pct, sum } from '../../utils/format';

type ChartMode = 'grouped' | 'stacked' | 'area';

export const ComparisonView: React.FC = () => {
  const { allTransactions, configs } = useFinance();
  const { ap } = useOutletContext<FinanceOutletContext>();

  const [groupBy, setGroupBy] = useState<'cat' | 'bank'>('cat');
  const [chartType, setChartType] = useState<ChartMode>('grouped');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [selectedSeries, setSelectedSeries] = useState<string[]>([]);

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;

  const { months, keys, matrix } = useMemo(() => {
    const excFn = (r: (typeof allTransactions)[number]) =>
      isExcludedRow(r, configs.categorias, ignoreNeutral);

    const rows = allTransactions.filter((r) => r.val < 0 && !excFn(r) && apMatch(r, ap));
    const ms = monthsOf(rows);
    const totals: Record<string, number> = {};
    const mData: Record<string, Record<string, number>> = {};

    rows.forEach((r) => {
      const k = (groupBy === 'cat' ? r.cat : r.bank) || 'Outros';
      const ym = r.date.slice(0, 7);
      totals[k] = (totals[k] || 0) - r.val;
      if (!mData[k]) mData[k] = {};
      mData[k][ym] = (mData[k][ym] || 0) - r.val;
    });

    const sortedKeys = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
    return { months: ms, keys: sortedKeys, matrix: mData };
  }, [allTransactions, configs, ignoreNeutral, ap, groupBy]);

  useEffect(() => {
    setSelectedSeries(keys.slice(0, 6));
  }, [keys.join('|')]);

  const activeKeys = selectedSeries.filter((k) => keys.includes(k));

  const colorOf = (k: string) =>
    groupBy === 'cat'
      ? catMetaOf(k, configs.categorias).color
      : bankTheme(k, configs.formatos.formats).bg;

  const monthlyTotals = useMemo(
    () =>
      months.map((m) =>
        sum(activeKeys.map((k) => (matrix[k] && matrix[k][m]) || 0))
      ),
    [months, activeKeys, matrix]
  );

  const maxSeriesSingle = useMemo(() => {
    let mx = 1;
    months.forEach((m) => {
      activeKeys.forEach((k) => {
        const v = (matrix[k] && matrix[k][m]) || 0;
        if (v > mx) mx = v;
      });
    });
    return mx;
  }, [months, activeKeys, matrix]);

  const maxVal = chartType === 'grouped' ? maxSeriesSingle : Math.max(1, ...monthlyTotals);

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="seg">
            <button type="button" aria-pressed={groupBy === 'cat'} onClick={() => setGroupBy('cat')}>
              Por Categoria
            </button>
            <button type="button" aria-pressed={groupBy === 'bank'} onClick={() => setGroupBy('bank')}>
              Por Banco
            </button>
          </div>
          <div className="seg">
            <button
              type="button"
              aria-pressed={chartType === 'grouped'}
              onClick={() => setChartType('grouped')}
            >
              Barras lado a lado
            </button>
            <button
              type="button"
              aria-pressed={chartType === 'stacked'}
              onClick={() => setChartType('stacked')}
            >
              Barras agrupadas
            </button>
            <button
              type="button"
              aria-pressed={chartType === 'area'}
              onClick={() => setChartType('area')}
            >
              Área / Linhas
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOptionsOpen((o) => !o)}
          aria-pressed={optionsOpen}
          className="btn btn-secondary btn--sm"
        >
          <SlidersHorizontal size={14} />
          <span>Séries ({activeKeys.length}/{keys.length})</span>
        </button>
      </div>

      {optionsOpen && (
        <div className="card space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold uppercase tracking-wider text-[var(--muted)]">
              Selecionar séries no gráfico
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedSeries([])}
                className="text-[var(--status-alert)] hover:underline"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={() => setSelectedSeries(keys)}
                className="text-[var(--accent)] hover:underline"
              >
                Todas
              </button>
              <button
                type="button"
                onClick={() => setSelectedSeries(keys.slice(0, 6))}
                className="text-[var(--accent)] hover:underline"
              >
                Top 6
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {keys.map((k) => {
              const checked = activeKeys.includes(k);
              return (
                <label
                  key={k}
                  className="flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedSeries((prev) =>
                        prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
                      )
                    }
                    className="accent-[var(--accent)]"
                  />
                  <span
                    className="h-2.5 w-2.5 rounded-[2px]"
                    style={{ backgroundColor: colorOf(k) }}
                  />
                  <span>{k}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Chart */}
      <div className="card chart space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="!m-0 !text-base">Evolução mensal comparada</h3>
          <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
            {months.length} mês(es)
          </span>
        </div>

        {months.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--muted)]">
            Sem dados de saídas no período selecionado.
          </div>
        ) : activeKeys.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--muted)]">
            Nenhuma série selecionada. Marque uma ou mais séries acima para visualizar o comparativo.
          </div>
        ) : (
          <svg viewBox="0 0 680 245" className="w-full" role="img" aria-label="Comparativo mensal">
            {[0.25, 0.5, 0.75, 1].map((f) => {
              const y = 200 - f * 170;
              return (
                <g key={f}>
                  <line x1={56} y1={y} x2={660} y2={y} className="gl" strokeDasharray="3 3" />
                  <text x={50} y={y + 4} textAnchor="end" className="font-mono-tabular">
                    {Math.round((maxVal * f) / 100) * 100}
                  </text>
                </g>
              );
            })}

            {chartType === 'grouped' &&
              months.map((m, mi) => {
                const slotW = (600 - 16) / Math.max(1, months.length);
                const innerW = slotW * 0.78;
                const slotX = 64 + mi * slotW + (slotW - innerW) / 2;
                const nBars = Math.max(1, activeKeys.length);
                const gap = Math.min(3, innerW * 0.08);
                const barW = Math.max(3, (innerW - gap * (nBars - 1)) / nBars);

                return (
                  <g key={m}>
                    {activeKeys.map((k, ki) => {
                      const v = (matrix[k] && matrix[k][m]) || 0;
                      const h = (v / maxVal) * 170;
                      const x = slotX + ki * (barW + gap);
                      const y = 200 - h;
                      return (
                        <rect
                          key={k}
                          x={x}
                          y={y}
                          width={barW}
                          height={Math.max(0, h)}
                          rx={2}
                          fill={colorOf(k)}
                        >
                          <title>{`${mlab(m)} · ${k}: ${brl(v)}`}</title>
                        </rect>
                      );
                    })}
                    <text
                      x={slotX + innerW / 2}
                      y={220}
                      textAnchor="middle"
                      className="font-mono-tabular"
                    >
                      {mlab(m)}
                    </text>
                  </g>
                );
              })}

            {chartType === 'stacked' &&
              months.map((m, mi) => {
                const slotW = (600 - 16) / Math.max(1, months.length);
                const barW = Math.min(44, slotW * 0.62);
                const x = 64 + mi * slotW + (slotW - barW) / 2;
                let yCursor = 200;
                return (
                  <g key={m}>
                    {activeKeys.map((k) => {
                      const v = (matrix[k] && matrix[k][m]) || 0;
                      const h = (v / maxVal) * 170;
                      yCursor -= h;
                      return (
                        <rect
                          key={k}
                          x={x}
                          y={yCursor}
                          width={barW}
                          height={Math.max(0, h)}
                          fill={colorOf(k)}
                        >
                          <title>{`${mlab(m)} · ${k}: ${brl(v)}`}</title>
                        </rect>
                      );
                    })}
                    <text x={x + barW / 2} y={220} textAnchor="middle" className="font-mono-tabular">
                      {mlab(m)}
                    </text>
                  </g>
                );
              })}

            {chartType === 'area' &&
              (() => {
                const stepX = months.length > 1 ? 580 / (months.length - 1) : 0;
                const pts = monthlyTotals.map((tot, mi) => {
                  const x = months.length > 1 ? 72 + mi * stepX : 360;
                  const y = 200 - (tot / maxVal) * 170;
                  return { x, y, m: months[mi], tot };
                });
                const linePath = pts
                  .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                  .join(' ');
                const areaPath =
                  pts.length > 1
                    ? `${linePath} L ${pts[pts.length - 1].x} 200 L ${pts[0].x} 200 Z`
                    : '';
                return (
                  <g>
                    {areaPath && <path d={areaPath} fill="var(--accent)" fillOpacity="0.16" />}
                    {pts.length > 1 && (
                      <path d={linePath} fill="none" stroke="var(--accent)" strokeWidth="2.5" />
                    )}
                    {pts.map((p) => (
                      <g key={p.m}>
                        <circle cx={p.x} cy={p.y} r="4.5" fill="var(--accent)">
                          <title>{`${mlab(p.m)}: ${brl(p.tot)}`}</title>
                        </circle>
                        <text x={p.x} y={220} textAnchor="middle" className="font-mono-tabular">
                          {mlab(p.m)}
                        </text>
                      </g>
                    ))}
                  </g>
                );
              })()}
          </svg>
        )}

        {/* Active Series Legend */}
        {activeKeys.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1 text-xs">
            {activeKeys.map((k) => (
              <div key={k} className="flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: colorOf(k) }}
                />
                <span>{k}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Variation Table (Desktop) + Mobile Cards */}
      {months.length > 0 && activeKeys.length > 0 && (
        <>
          <div className="wrap hidden md:block">
            <table className="pf-table w-full">
              <thead>
                <tr>
                  <th style={{ width: 240 }}>{groupBy === 'cat' ? 'Categoria' : 'Banco'}</th>
                  {months.map((m) => (
                    <th key={m} className="r">
                      {mlab(m)}
                    </th>
                  ))}
                  {months.length >= 2 && <th className="r">Var. último mês</th>}
                </tr>
              </thead>
              <tbody>
                {activeKeys.map((k) => {
                  const last = (matrix[k] && matrix[k][months[months.length - 1]]) || 0;
                  const prev =
                    months.length >= 2
                      ? (matrix[k] && matrix[k][months[months.length - 2]]) || 0
                      : 0;
                  const diffPct = prev > 0 ? ((last - prev) / prev) * 100 : null;
                  return (
                    <tr key={k}>
                      <td>
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                            style={{ backgroundColor: colorOf(k) }}
                          />
                          <span className="font-medium">{k}</span>
                        </div>
                      </td>
                      {months.map((m) => (
                        <td key={m} className="r">
                          {brl((matrix[k] && matrix[k][m]) || 0)}
                        </td>
                      ))}
                      {months.length >= 2 && (
                        <td
                          className={`r font-semibold ${
                            diffPct === null ? '' : diffPct > 0 ? 'neg' : 'pos'
                          }`}
                        >
                          {diffPct === null
                            ? '—'
                            : `${diffPct > 0 ? '+' : ''}${pct(diffPct)}`}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total selecionado</td>
                  {monthlyTotals.map((t, i) => (
                    <td key={months[i]} className="r">
                      {brl(t)}
                    </td>
                  ))}
                  {months.length >= 2 && <td className="r">—</td>}
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="space-y-2 md:hidden">
            {activeKeys.map((k) => (
              <div key={k} className="card !p-3 space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <span
                    className="h-2.5 w-2.5 rounded-[2px]"
                    style={{ backgroundColor: colorOf(k) }}
                  />
                  <span>{k}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  {months.map((m) => (
                    <div
                      key={m}
                      className="flex items-center justify-between rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-2 py-1"
                    >
                      <span className="text-[var(--muted)]">{mlab(m)}</span>
                      <span className="font-mono-tabular font-semibold tabular-nums">
                        {brl((matrix[k] && matrix[k][m]) || 0)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
