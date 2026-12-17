import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Database,
  Loader2,
  Sparkles,
  Table2,
  Wand2,
} from 'lucide-react';
import { useGeminiKeyStatus } from '../../../../hooks/useGeminiKeyStatus';
import { requestFinanceCategorizeAi } from '../../../../services/aiClient';
import type { BatchImportProgress } from '../../context/FinanceContext';
import { useFinance } from '../../context/FinanceContext';
import type { BankFormat, Transaction } from '../../types/finance';
import { PAL, bankAbbr } from '../../utils/financeRules';
import { brl, dmy, norm } from '../../utils/format';
import {
  COLUMN_ROLE_OPTIONS,
  analyzeMappedBanks,
  buildTransactionsFromTabular,
  getOfficialBankCatalog,
  suggestColumnMappings,
  type ColumnMappingRole,
  type TabularSource,
} from '../../utils/tabularImport';

interface TabularImportPanelProps {
  source: TabularSource;
  existingKeys: ReadonlySet<string>;
  onReset?: () => void;
  onImportingChange?: (importing: boolean) => void;
  onCompleted: (result: {
    importedCount: number;
    syncedToCloud: boolean;
    errorMessage?: string;
  }) => void;
}

export const TabularImportPanel: React.FC<TabularImportPanelProps> = ({
  source,
  existingKeys,
  onReset,
  onImportingChange,
  onCompleted,
}) => {
  const { user, coupleId, isTestMode, configs, updateConfig, addTransactionsBatch, showToast } =
    useFinance();
  const geminiKey = useGeminiKeyStatus(user.uid);
  const defaultCoupleId = coupleId || (isTestMode ? 'couple_sandbox_casal' : undefined);

  const [sheetIndex, setSheetIndex] = useState(source.activeSheetIndex || 0);
  const activeSheet = source.sheets[sheetIndex] || source.sheets[0];

  const [skipRows, setSkipRows] = useState<number>(1);
  const [mappings, setMappings] = useState<ColumnMappingRole[]>(() =>
    suggestColumnMappings(activeSheet?.rows || [], 1)
  );
  const [invertSign, setInvertSign] = useState(false);

  const bankCatalog = useMemo(
    () => getOfficialBankCatalog(configs.formatos.formats),
    [configs.formatos.formats]
  );

  const [fixedBankChoice, setFixedBankChoice] = useState<string>(() => {
    if (source.suggestedBank && bankCatalog.includes(source.suggestedBank)) {
      return source.suggestedBank;
    }
    return bankCatalog[0] || 'Nubank';
  });
  const [customFixedBank, setCustomFixedBank] = useState('');
  const [bankOverrides, setBankOverrides] = useState<Record<string, string>>({});
  const [aiCatOverrides, setAiCatOverrides] = useState<Record<number, string>>({});
  const [aiCategorizing, setAiCategorizing] = useState(false);

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<BatchImportProgress | null>(null);

  useEffect(() => {
    onImportingChange?.(importing);
  }, [importing, onImportingChange]);

  useEffect(() => {
    const firstSheet = source.sheets[source.activeSheetIndex || 0] || source.sheets[0];
    setSheetIndex(source.activeSheetIndex || 0);
    setSkipRows(1);
    setMappings(suggestColumnMappings(firstSheet?.rows || [], 1));
    setBankOverrides({});
    setAiCatOverrides({});
    setInvertSign(false);
    setProgress(null);
    if (source.suggestedBank && bankCatalog.includes(source.suggestedBank)) {
      setFixedBankChoice(source.suggestedBank);
    }
  }, [source, bankCatalog]);

  const handleSheetChange = (nextIdx: number) => {
    const target = source.sheets[nextIdx];
    if (!target) return;
    setSheetIndex(nextIdx);
    setMappings(suggestColumnMappings(target.rows, skipRows));
    setBankOverrides({});
    setAiCatOverrides({});
  };

  const handleSkipRowsChange = (rawVal: number) => {
    const clamped = Math.max(0, Math.min(Math.max(0, (activeSheet?.rows.length || 1) - 1), rawVal));
    setSkipRows(clamped);
  };

  const handleReDetectColumns = () => {
    if (!activeSheet) return;
    setMappings(suggestColumnMappings(activeSheet.rows, skipRows));
    showToast('Colunas sugeridas automaticamente com base no cabeçalho.');
  };

  const handleMappingChange = (colIdx: number, nextRole: ColumnMappingRole) => {
    setMappings((prev) => {
      const next = [...prev];
      const uniqueRoles: ColumnMappingRole[] = [
        'date',
        'desc',
        'amount',
        'income',
        'expense',
        'bank',
        'cat',
        'tags',
      ];
      if (nextRole !== 'ignore' && uniqueRoles.includes(nextRole)) {
        for (let i = 0; i < next.length; i++) {
          if (i !== colIdx && next[i] === nextRole) {
            next[i] = 'ignore';
          }
          if (nextRole === 'amount' && (next[i] === 'income' || next[i] === 'expense')) {
            next[i] = 'ignore';
          }
          if ((nextRole === 'income' || nextRole === 'expense') && next[i] === 'amount') {
            next[i] = 'ignore';
          }
        }
      }
      next[colIdx] = nextRole;
      return next;
    });
  };

  const effectiveFixedBank =
    fixedBankChoice === '__CUSTOM__'
      ? customFixedBank.trim() || 'Importado'
      : fixedBankChoice;

  const bankAnalysis = useMemo(() => {
    if (!activeSheet) {
      return { hasBankColumn: false, recognizedCount: 0, unknownEntries: [] };
    }
    return analyzeMappedBanks({
      rows: activeSheet.rows,
      skipRows,
      mappings,
      formats: configs.formatos.formats,
    });
  }, [activeSheet, skipRows, mappings, configs.formatos.formats]);

  const unresolvedUnknownBanks = useMemo(
    () =>
      bankAnalysis.unknownEntries.filter((entry) => !(bankOverrides[entry.rawKey] || '').trim()),
    [bankAnalysis.unknownEntries, bankOverrides]
  );

  const hasDateCol = mappings.includes('date');
  const hasValueCol =
    mappings.includes('amount') || mappings.includes('income') || mappings.includes('expense');
  const mappingReady = hasDateCol && hasValueCol;

  const buildResult = useMemo(() => {
    if (!activeSheet || !mappingReady) {
      return {
        items: [],
        newCount: 0,
        dupCount: 0,
        skippedCount: 0,
        autoCategorizedCount: 0,
        customBanksToRegister: [],
      };
    }
    return buildTransactionsFromTabular({
      rows: activeSheet.rows,
      skipRows,
      mappings,
      fixedBank: effectiveFixedBank,
      bankOverrides,
      invertSign,
      catCfg: configs.categorias,
      rules: configs.regras.rules,
      formats: configs.formatos.formats,
      existingKeys,
      defaultCoupleId,
    });
  }, [
    activeSheet,
    mappingReady,
    skipRows,
    mappings,
    effectiveFixedBank,
    bankOverrides,
    invertSign,
    configs.categorias,
    configs.regras.rules,
    configs.formatos.formats,
    existingKeys,
    defaultCoupleId,
  ]);

  const resolvedItems = useMemo(
    () =>
      buildResult.items.map((item, idx) =>
        aiCatOverrides[idx]
          ? { ...item, tx: { ...item.tx, cat: aiCatOverrides[idx] }, aiSuggested: true }
          : { ...item, aiSuggested: false }
      ),
    [buildResult.items, aiCatOverrides]
  );

  const pendingAiRows = useMemo(
    () =>
      resolvedItems
        .map((item, idx) => ({ item, idx }))
        .filter(({ item }) => !item.isDup && (!item.tx.cat || norm(item.tx.cat) === 'outros')),
    [resolvedItems]
  );

  const sampleRowsCount = Math.min(activeSheet?.rows.length || 0, Math.max(7, skipRows + 6));
  const sampleRows = useMemo(
    () => (activeSheet ? activeSheet.rows.slice(0, sampleRowsCount) : []),
    [activeSheet, sampleRowsCount]
  );

  const handleAcceptAllUnknownAsNew = () => {
    setBankOverrides((prev) => {
      const next = { ...prev };
      for (const entry of bankAnalysis.unknownEntries) {
        if (entry.rawKey !== '__EMPTY__' && !next[entry.rawKey]) {
          next[entry.rawKey] = '__CREATE__';
        }
      }
      return next;
    });
  };

  const handleCategorizePendingWithAi = async () => {
    if (aiCategorizing || pendingAiRows.length === 0) return;
    if (!geminiKey.configured) {
      showToast('Cadastre sua chave da API Gemini nas Configurações para usar a IA.');
      return;
    }

    setAiCategorizing(true);
    try {
      const sigMap = new Map<
        string,
        { sample: (typeof pendingAiRows)[number]['item']['tx']; indices: number[] }
      >();
      for (const entry of pendingAiRows) {
        const sig = `${norm(entry.item.tx.desc)}|${norm(entry.item.tx.bank)}|${
          entry.item.tx.val < 0 ? 'out' : 'in'
        }`;
        const existing = sigMap.get(sig);
        if (existing) existing.indices.push(entry.idx);
        else sigMap.set(sig, { sample: entry.item.tx, indices: [entry.idx] });
      }

      const entries = Array.from(sigMap.entries());
      const res = await requestFinanceCategorizeAi({
        items: entries.map(([sig, entry]) => ({
          id: sig,
          desc: entry.sample.desc,
          bank: entry.sample.bank,
          val: entry.sample.val,
          mod: entry.sample.mod,
        })),
        catsOut: configs.categorias.out,
        catsIn: configs.categorias.inn,
        catsNeutral: configs.categorias.neu,
      });

      const nextOverrides: Record<number, string> = { ...aiCatOverrides };
      let updatedCount = 0;
      for (const sug of res.suggestions) {
        const match = sigMap.get(sug.id);
        if (!match || !sug.cat) continue;
        for (const rowIdx of match.indices) {
          nextOverrides[rowIdx] = sug.cat;
          updatedCount++;
        }
      }
      setAiCatOverrides(nextOverrides);
      showToast(
        updatedCount > 0
          ? `${updatedCount} lançamento(s) categorizado(s) com IA.`
          : 'A IA não encontrou sugestões adicionais.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao categorizar planilha com IA.');
    } finally {
      setAiCategorizing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (importing || !mappingReady) return;
    if (bankAnalysis.hasBankColumn && unresolvedUnknownBanks.length > 0) {
      showToast('Associe todos os bancos desconhecidos antes de confirmar a importação.');
      return;
    }

    const toInsert: Omit<Transaction, 'id'>[] = resolvedItems
      .filter((it) => !it.isDup)
      .map((it) => it.tx);

    if (toInsert.length === 0) {
      showToast('Todos os lançamentos válidos desta planilha já existem na sua base.');
      return;
    }

    setImporting(true);
    try {
      // Register any newly created custom bank formats before batch import
      const banksToAdd = buildResult.customBanksToRegister.filter(
        (name) => !configs.formatos.formats.some((f) => norm(f.name) === norm(name))
      );
      if (fixedBankChoice === '__CUSTOM__' && customFixedBank.trim()) {
        const customName = customFixedBank.trim();
        if (
          !configs.formatos.formats.some((f) => norm(f.name) === norm(customName)) &&
          !banksToAdd.some((b) => norm(b) === norm(customName))
        ) {
          banksToAdd.push(customName);
        }
      }

      if (banksToAdd.length > 0) {
        let nextFmtId = configs.formatos.formats.reduce((mx, f) => Math.max(mx, f.id), 0);
        const createdFormats: BankFormat[] = banksToAdd.map((name, idx) => {
          nextFmtId += 1;
          return {
            id: nextFmtId,
            name,
            abbr: bankAbbr(name, configs.formatos.formats),
            mode: 'cols',
            cData: '',
            cDesc: '',
            cValor: '',
            cBank: '',
            cCat: '',
            inv: false,
            dec: 'auto',
            mod: '',
            color: PAL[(nextFmtId + idx) % PAL.length],
          };
        });
        updateConfig('formatos', {
          v: configs.formatos.v || 1,
          formats: [...configs.formatos.formats, ...createdFormats],
        });
      }

      const res = await addTransactionsBatch(toInsert, (p) => {
        setProgress(p);
      });

      onCompleted({
        importedCount: res.created.length,
        syncedToCloud: res.syncedToCloud,
        errorMessage: res.errorMessage,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Falha ao importar planilha em lote.');
    } finally {
      setImporting(false);
    }
  };

  if (!activeSheet) return null;

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.processed / progress.total) * 100))
      : progress?.phase === 'done'
        ? 100
        : 12;

  const canSubmit =
    !importing &&
    mappingReady &&
    buildResult.newCount > 0 &&
    (!bankAnalysis.hasBankColumn || unresolvedUnknownBanks.length === 0);

  return (
    <div className="space-y-3">
      {/* Source summary + controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <Table2 size={15} className="shrink-0 text-[var(--accent)]" />
          <div className="min-w-0">
            <div className="truncate font-semibold text-[var(--foreground)]">
              {source.sourceName}
            </div>
            <div className="text-[11px] text-[var(--muted)] tabular-nums">
              {source.fileKind} · {activeSheet.rows.length.toLocaleString('pt-BR')} linha(s) ·{' '}
              {activeSheet.colCount} coluna(s)
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importing}
            onClick={handleReDetectColumns}
            className="btn btn-secondary btn--xs"
            title="Detectar colunas automaticamente pelo cabeçalho"
          >
            <Wand2 size={12} />
            <span>Auto-detectar</span>
          </button>
          {onReset && (
            <button
              type="button"
              disabled={importing}
              onClick={onReset}
              className="btn btn-secondary btn--xs"
            >
              Trocar origem
            </button>
          )}
        </div>
      </div>

      {/* Top settings: Sheet picker, Skip X rows, Invert sign, and Bank Priority 2 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        {source.sheets.length > 1 && (
          <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
            Aba da planilha
            <select
              value={sheetIndex}
              disabled={importing}
              onChange={(e) => handleSheetChange(Number(e.target.value))}
              className="pf-select mt-1 w-full"
            >
              {source.sheets.map((s, idx) => (
                <option key={s.name} value={idx}>
                  {s.name} ({s.rows.length})
                </option>
              ))}
            </select>
          </label>
        )}

        <label
          className={`text-xs font-medium text-[var(--muted)] ${
            source.sheets.length > 1 ? 'sm:col-span-3' : 'sm:col-span-4'
          }`}
        >
          Pular primeiras X linhas
          <input
            type="number"
            min={0}
            max={Math.max(0, activeSheet.rows.length - 1)}
            value={skipRows}
            disabled={importing}
            onChange={(e) => handleSkipRowsChange(Number(e.target.value) || 0)}
            className="pf-input mt-1 w-full tabular-nums"
          />
        </label>

        {/* Priority 2: Single Bank selector when no Bank column is mapped */}
        {!bankAnalysis.hasBankColumn ? (
          <div
            className={`${
              source.sheets.length > 1 ? 'sm:col-span-4' : 'sm:col-span-5'
            } flex flex-col gap-1`}
          >
            <label className="text-xs font-medium text-[var(--muted)]">
              Aplicar este Banco a todos os itens
              <select
                value={fixedBankChoice}
                disabled={importing}
                onChange={(e) => setFixedBankChoice(e.target.value)}
                className="pf-select mt-1 w-full"
              >
                {bankCatalog.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
                <option value="__CUSTOM__">Outro banco (digitar nome)...</option>
              </select>
            </label>
            {fixedBankChoice === '__CUSTOM__' && (
              <input
                type="text"
                value={customFixedBank}
                disabled={importing}
                onChange={(e) => setCustomFixedBank(e.target.value)}
                placeholder="Nome do banco/cartão"
                className="pf-input w-full"
              />
            )}
          </div>
        ) : (
          <div
            className={`${
              source.sheets.length > 1 ? 'sm:col-span-4' : 'sm:col-span-5'
            } flex items-end pb-1`}
          >
            <div className="w-full rounded-[var(--radius-md)] border border-[var(--status-ok)]/35 bg-[var(--status-ok-soft)] px-2.5 py-2 text-[11px] text-[var(--foreground)]">
              <strong className="text-[var(--status-ok)]">Banco por coluna ativo:</strong>{' '}
              <span className="tabular-nums">{bankAnalysis.recognizedCount}</span> linha(s)
              vinculadas a bancos oficiais.
            </div>
          </div>
        )}

        <label
          className={`flex items-center gap-2 text-xs font-medium sm:pt-5 ${
            source.sheets.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'
          }`}
        >
          <input
            type="checkbox"
            checked={invertSign}
            disabled={importing}
            onChange={(e) => setInvertSign(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          <span>Inverter sinais (+/-)</span>
        </label>
      </div>

      {/* Priority 1: Unknown bank association panel */}
      {bankAnalysis.hasBankColumn && bankAnalysis.unknownEntries.length > 0 && (
        <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--status-warn)]/45 bg-[var(--status-warn-soft)] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--foreground)]">
              <AlertTriangle size={15} className="shrink-0 text-[var(--status-warn)]" />
              <span>
                {unresolvedUnknownBanks.length > 0
                  ? `${unresolvedUnknownBanks.length} nome(s) de banco desconhecido(s) aguardando associação`
                  : 'Todos os bancos desconhecidos foram associados'}
              </span>
            </div>
            {bankAnalysis.unknownEntries.some(
              (e) => e.rawKey !== '__EMPTY__' && !(bankOverrides[e.rawKey] || '').trim()
            ) && (
              <button
                type="button"
                disabled={importing}
                onClick={handleAcceptAllUnknownAsNew}
                className="btn btn-secondary btn--xs"
              >
                Criar todos como novos bancos
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {bankAnalysis.unknownEntries.map((entry) => {
              const selectedVal = bankOverrides[entry.rawKey] || '';
              return (
                <div
                  key={entry.rawKey}
                  className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--foreground)]">
                      {entry.label}
                    </div>
                    <div className="text-[11px] text-[var(--muted)] tabular-nums">
                      {entry.count} lançamento(s)
                    </div>
                  </div>
                  <select
                    value={selectedVal}
                    disabled={importing}
                    onChange={(e) =>
                      setBankOverrides((prev) => ({
                        ...prev,
                        [entry.rawKey]: e.target.value,
                      }))
                    }
                    className={`pf-select w-44 shrink-0 ${
                      !selectedVal ? 'border-[var(--status-warn)]' : ''
                    }`}
                  >
                    <option value="">-- Associar banco --</option>
                    {bankCatalog.map((b) => (
                      <option key={b} value={b}>
                        Vincular a {b}
                      </option>
                    ))}
                    {entry.rawKey !== '__EMPTY__' && (
                      <option value="__CREATE__">Criar novo: "{entry.label}"</option>
                    )}
                    <option value="Importado">Usar "Importado"</option>
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Visual Column Mapping Grid (first rows) */}
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--foreground)]">
            Mapeamento visual de colunas (primeiras {sampleRows.length} linhas)
          </span>
          <span className="text-[11px] text-[var(--muted)]">
            Escolha o papel de cada coluna no topo da grade
          </span>
        </div>

        <div className="max-h-64 overflow-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
          <table className="pf-table w-full min-w-[640px] border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--surface-subtle)]">
              <tr>
                <th className="w-16 text-center text-[11px] font-medium text-[var(--muted)]">
                  Linha
                </th>
                {Array.from({ length: activeSheet.colCount }).map((_, colIdx) => {
                  const role = mappings[colIdx] || 'ignore';
                  const isMapped = role !== 'ignore';
                  return (
                    <th
                      key={colIdx}
                      className={`min-w-[144px] p-1.5 align-top ${
                        isMapped ? 'bg-[var(--accent)]/10' : ''
                      }`}
                    >
                      <select
                        value={role}
                        disabled={importing}
                        aria-label={`Mapear coluna ${colIdx + 1}`}
                        onChange={(e) =>
                          handleMappingChange(colIdx, e.target.value as ColumnMappingRole)
                        }
                        className={`pf-select w-full ${
                          isMapped
                            ? 'border-[var(--accent)] font-semibold text-[var(--accent)]'
                            : 'text-[var(--muted)]'
                        }`}
                      >
                        {COLUMN_ROLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sampleRows.map((row, rowIdx) => {
                const isSkippedHeader = rowIdx < skipRows;
                return (
                  <tr
                    key={rowIdx}
                    className={
                      isSkippedHeader
                        ? 'bg-[var(--surface-subtle)]/70 text-[var(--muted)] opacity-60'
                        : ''
                    }
                  >
                    <td className="border-r border-[var(--border)] text-center text-[11px] font-mono-tabular tabular-nums">
                      {rowIdx + 1}
                      {isSkippedHeader ? ' · pulada' : ''}
                    </td>
                    {Array.from({ length: activeSheet.colCount }).map((_, colIdx) => {
                      const role = mappings[colIdx] || 'ignore';
                      const cell = row[colIdx] || '';
                      return (
                        <td
                          key={colIdx}
                          title={cell}
                          className={`max-w-[200px] truncate ${
                            role === 'ignore' ? 'text-[var(--muted)]' : 'font-medium'
                          }`}
                        >
                          {cell || <span className="opacity-35">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Required columns guidance or transformed preview */}
      {!mappingReady ? (
        <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-xs text-[var(--muted)]">
          Selecione pelo menos uma coluna como <strong>Data</strong> e uma como{' '}
          <strong>Valor</strong> (ou <strong>Entrada (+)</strong> / <strong>Saída (-)</strong>) para
          processar os lançamentos e aplicar as Regras Automáticas.
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Novos:{' '}
                <strong className="text-[var(--status-ok)] tabular-nums">
                  {buildResult.newCount.toLocaleString('pt-BR')}
                </strong>
              </span>
              <span className="text-[var(--muted)]">·</span>
              <span>
                Já existentes:{' '}
                <strong className="tabular-nums">
                  {buildResult.dupCount.toLocaleString('pt-BR')}
                </strong>
              </span>
              {buildResult.skippedCount > 0 && (
                <>
                  <span className="text-[var(--muted)]">·</span>
                  <span className="text-[var(--muted)]">
                    Linhas ignoradas:{' '}
                    <strong className="tabular-nums">
                      {buildResult.skippedCount.toLocaleString('pt-BR')}
                    </strong>
                  </span>
                </>
              )}
              {buildResult.autoCategorizedCount > 0 && (
                <>
                  <span className="text-[var(--muted)]">·</span>
                  <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                    <Sparkles size={12} />
                    <span className="tabular-nums">
                      {buildResult.autoCategorizedCount.toLocaleString('pt-BR')} via Regras
                    </span>
                  </span>
                </>
              )}
            </div>

            {pendingAiRows.length > 0 && (
              <button
                type="button"
                disabled={importing || aiCategorizing}
                onClick={() => void handleCategorizePendingWithAi()}
                className="btn btn-secondary btn--xs"
              >
                {aiCategorizing ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Sparkles size={12} className="text-[var(--accent)]" />
                )}
                <span>
                  {aiCategorizing
                    ? 'Categorizando com IA...'
                    : `Categorizar pendentes com IA (${pendingAiRows.length})`}
                </span>
              </button>
            )}
          </div>

          {/* Batch Progress Bar (IDB single-tx + Firestore <=400 writeBatch) */}
          {(importing || progress) && (
            <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--accent)]/30 bg-[var(--surface-subtle)] p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)]">
                  <Database size={13} className="text-[var(--accent)]" />
                  <span>{progress?.label || 'Iniciando importação em lote...'}</span>
                </span>
                <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                  {progressPct}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {progress && progress.totalBatches > 1 && (
                <div className="text-[11px] text-[var(--muted)] tabular-nums">
                  Blocos de até 400 docs no Firestore · Lote {progress.batchIndex} de{' '}
                  {progress.totalBatches}
                </div>
              )}
            </div>
          )}

          {/* Preview of transformed entries (capped at 60 rows for instant performance) */}
          {resolvedItems.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] text-[var(--muted)]">
                Prévia transformada (primeiros {Math.min(60, resolvedItems.length)} de{' '}
                {resolvedItems.length.toLocaleString('pt-BR')} lançamentos válidos)
              </div>
              <div className="max-h-52 overflow-auto rounded-[var(--radius-md)] border border-[var(--border)]">
                <table className="pf-table w-full min-w-[580px]">
                  <thead>
                    <tr>
                      <th style={{ width: 92 }}>Data</th>
                      <th style={{ width: 120 }}>Banco</th>
                      <th>Descrição</th>
                      <th style={{ width: 150 }}>Categoria</th>
                      <th style={{ width: 88 }}>Status</th>
                      <th className="r" style={{ width: 102 }}>
                        Valor
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {resolvedItems.slice(0, 60).map((m, idx) => (
                      <tr key={idx} className={m.isDup ? 'opacity-50' : ''}>
                        <td className="tabular-nums">{dmy(m.tx.date)}</td>
                        <td className="truncate font-medium">{m.tx.bank || '—'}</td>
                        <td className="max-w-[220px] truncate" title={m.tx.desc}>
                          {m.tx.desc}
                        </td>
                        <td className="max-w-[150px] truncate text-xs text-[var(--muted)]">
                          {m.tx.cat || 'Outros'}
                          {m.aiSuggested && (
                            <span className="ml-1 text-[10px] font-semibold text-[var(--accent)]">
                              (IA)
                            </span>
                          )}
                        </td>
                        <td>
                          <span className={`bdg ${m.isDup ? '' : 'on'}`}>
                            {m.isDup ? 'Já existe' : 'Novo'}
                          </span>
                        </td>
                        <td className={`r ${m.tx.val < 0 ? 'neg' : 'pos'}`}>
                          {brl(m.tx.val)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Final CTA Button after column definition & preview */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <span className="text-xs text-[var(--muted)]">
              {bankAnalysis.hasBankColumn && unresolvedUnknownBanks.length > 0
                ? 'Resolva os bancos desconhecidos acima para liberar a inclusão.'
                : buildResult.newCount === 0
                  ? 'Nenhum lançamento novo para incluir.'
                  : `${buildResult.newCount.toLocaleString('pt-BR')} lançamento(s) pronto(s) para inclusão.`}
            </span>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleConfirmImport()}
              className="btn btn-primary min-h-[44px]"
            >
              {importing ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Check size={14} />
              )}
              <span>
                {importing
                  ? 'Incluir lançamentos...'
                  : buildResult.newCount > 0
                    ? `Incluir lançamentos (${buildResult.newCount.toLocaleString('pt-BR')})`
                    : 'Incluir lançamentos'}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
