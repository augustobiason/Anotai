import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpDown,
  BookmarkCheck,
  Check,
  CheckSquare,
  ChevronDown,
  Download,
  Edit3,
  EyeOff,
  Filter,
  ListChecks,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { useGeminiKeyStatus } from '../../../../hooks/useGeminiKeyStatus';
import { useAnotai } from '../../../../context/AnotaiContext';
import { requestFinanceCategorizeAi } from '../../../../services/aiClient';
import { useFinance } from '../../context/FinanceContext';
import type { Modality, Transaction, TxKind } from '../../types/finance';
import type { FinanceOutletContext } from '../Shell';
import { CategoryIcon } from '../CategoryIcon';
import { CoupleSplitModal } from '../modals/CoupleSplitModal';
import { TxEditModal } from '../modals/TxEditModal';
import { computeIrrData, isExcludedRow } from '../../utils/analytics';
import { restorePrivateAmount } from '../../utils/coupleSplit';
import { copyTsv, exportCsv, exportXlsx } from '../../utils/exporters';
import { MES, brl, keyNorm, norm, sum, tagsOf } from '../../utils/format';
import { allCatsOf, bankTheme, catMetaOf, MODS, normRule } from '../../utils/financeRules';
import {
  detectBatchRuleSuggestion,
  detectRecurrentRuleSuggestion,
  findMatchingTransactionsForRule,
  type RecurrentRuleSuggestion,
} from '../../utils/ruleSuggestion';
import { resolveCoupleSpaceForShopping } from '../../services/shoppingSync';

type SortCol = 'date' | 'bank' | 'desc' | 'cat' | 'val' | 'mod' | 'kind';

function stackedDate(iso: string): { mmm: string; dd: string; year: string } {
  const year = iso.slice(0, 4);
  const monthIdx = Number(iso.slice(5, 7)) - 1;
  const mmm = (MES[monthIdx] || iso.slice(5, 7)).toUpperCase();
  const dd = iso.slice(8, 10);
  return { mmm, dd, year };
}

export const TransactionsView: React.FC = () => {
  const {
    allTransactions,
    configs,
    user,
    partnerLink,
    coupleId,
    coupleResolved,
    coupleModeEnabled,
    coupleSettlement,
    isTestMode,
    updateTransaction,
    deleteTransaction,
    replaceTransactions,
    bulkUpdateTransactions,
    shareTransactionsWithCouple,
    makeTransactionsPrivate,
    updateConfig,
    showToast,
  } = useFinance();
  const { openAiActivationModal } = useAnotai();
  const { ap } = useOutletContext<FinanceOutletContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Filters
  const [searchText, setSearchText] = useState('');
  const [selectedBanks, setSelectedBanks] = useState<string[]>([]);
  const [bankDropdownOpen, setBankDropdownOpen] = useState(false);
  const [catFilter, setCatFilter] = useState('');
  const [d0, setD0] = useState('');
  const [d1, setD1] = useState('');
  const [modFilter, setModFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [ignFilter, setIgnFilter] = useState<'all' | 'active' | 'ignored'>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [valOp, setValOp] = useState<'all' | 'in' | 'out'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'casal'>('all');
  const [advOpen, setAdvOpen] = useState(false);
  const [reviewIrr, setReviewIrr] = useState(false);
  const [bulkSplitModalOpen, setBulkSplitModalOpen] = useState(false);
  const [bulkSharingBusy, setBulkSharingBusy] = useState(false);

  // Sorting & Selection & Editing
  const [sortCol, setSortCol] = useState<SortCol>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [expandedMobileId, setExpandedMobileId] = useState<number | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Desktop inline description double-click editing
  const [inlineEditId, setInlineEditId] = useState<number | null>(null);
  const [inlineDesc, setInlineDesc] = useState('');

  // Mobile long-press & bulk drawer
  const [mobileBulkDrawerOpen, setMobileBulkDrawerOpen] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);

  // Bulk bar state
  const [bulkCat, setBulkCat] = useState('');
  const [bulkBank, setBulkBank] = useState('');
  const [bulkMod, setBulkMod] = useState<'' | Modality>('');
  const [bulkKind, setBulkKind] = useState<'' | TxKind>('');
  const [bulkTag, setBulkTag] = useState('');

  // AI categorization & recurrent rule suggestion state
  const geminiKey = useGeminiKeyStatus(user.uid);
  const [aiCategorizing, setAiCategorizing] = useState(false);
  const [aiReviewItems, setAiReviewItems] = useState<
    Array<{
      txId: number;
      date: string;
      desc: string;
      bank: string;
      val: number;
      suggestedCat: string;
      included: boolean;
    }>
  >([]);
  const [ruleSuggestion, setRuleSuggestion] = useState<RecurrentRuleSuggestion | null>(null);
  const [dismissedRuleKeys, setDismissedRuleKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const qParam = searchParams.get('q');
    const focusParam = searchParams.get('focus');
    const scopeParam = searchParams.get('scope');
    if (qParam !== null) {
      setSearchText(qParam);
    }
    if (scopeParam === 'casal') {
      setScopeFilter('casal');
    }
    if (focusParam === 'search') {
      searchInputRef.current?.focus();
    }
    if (qParam !== null || focusParam !== null || scopeParam !== null) {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (selectedIds.size === 0) {
      setMobileBulkDrawerOpen(false);
    }
  }, [selectedIds.size]);

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;
  const allCats = useMemo(() => allCatsOf(configs.categorias), [configs.categorias]);
  const allBanks = useMemo(
    () =>
      [...new Set(allTransactions.map((r) => r.bank).filter(Boolean).concat(configs.formatos.formats.map((f) => f.name)))].sort((a, b) =>
        a.localeCompare(b, 'pt-BR')
      ),
    [allTransactions, configs.formatos.formats]
  );
  const allTags = useMemo(() => {
    const s = new Set<string>();
    allTransactions.forEach((r) => tagsOf(r.desc).forEach((t) => s.add(t)));
    return [...s].sort();
  }, [allTransactions]);

  const effectiveD0 = d0 || ap.d0;
  const effectiveD1 = d1 || ap.d1;

  const rowMatchesFilters = useMemo(() => {
    return (r: Transaction) => {
      if (effectiveD0 && r.date < effectiveD0) return false;
      if (effectiveD1 && r.date > effectiveD1) return false;
      if (selectedBanks.length && !selectedBanks.includes(r.bank)) return false;
      if (catFilter === '__none__' && r.cat) return false;
      if (catFilter && catFilter !== '__none__' && r.cat !== catFilter) return false;
      if (modFilter && r.mod !== modFilter) return false;
      if (kindFilter && r.kind !== kindFilter) return false;
      if (ignFilter === 'active' && r.ign) return false;
      if (ignFilter === 'ignored' && !r.ign) return false;
      if (tagFilter && !tagsOf(r.desc).includes(tagFilter)) return false;
      if (valOp === 'in' && r.val <= 0) return false;
      if (valOp === 'out' && r.val >= 0) return false;
      if (
        coupleModeEnabled &&
        scopeFilter === 'casal' &&
        !(r.coupleId || r.sharedTxId || r.sharedWith || r.shareRefId)
      ) {
        return false;
      }
      if (searchText.trim()) {
        const q = norm(searchText);
        const hay = norm(`${r.desc} ${r.bank} ${r.cat} ${r.orig} ${r.paidByName || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    };
  }, [
    effectiveD0,
    effectiveD1,
    selectedBanks,
    catFilter,
    modFilter,
    kindFilter,
    ignFilter,
    tagFilter,
    valOp,
    scopeFilter,
    coupleModeEnabled,
    searchText,
  ]);

  const irrData = useMemo(
    () =>
      computeIrrData(
        allTransactions,
        configs.auditoria,
        (r) => isExcludedRow(r, configs.categorias, ignoreNeutral),
        rowMatchesFilters
      ),
    [allTransactions, configs.auditoria, configs.categorias, ignoreNeutral, rowMatchesFilters]
  );

  const filteredRows = useMemo(() => {
    let list = allTransactions.filter(rowMatchesFilters);
    if (reviewIrr) {
      list = list.filter((r) => Boolean(irrData.ids[r.id]?.length));
    }
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortCol === 'val') cmp = a.val - b.val;
      else if (sortCol === 'date') cmp = a.date.localeCompare(b.date);
      else cmp = String(a[sortCol] || '').localeCompare(String(b[sortCol] || ''), 'pt-BR');
      return cmp !== 0 ? cmp * mult : (a.id - b.id) * mult;
    });
  }, [allTransactions, rowMatchesFilters, reviewIrr, irrData.ids, sortCol, sortDir]);

  const summary = useMemo(() => {
    const active = filteredRows.filter((r) => !isExcludedRow(r, configs.categorias, ignoreNeutral));
    const inc = sum(active.filter((r) => r.val > 0).map((r) => r.val));
    const out = -sum(active.filter((r) => r.val < 0).map((r) => r.val));
    return { inc, out, net: inc - out, count: filteredRows.length };
  }, [filteredRows, configs.categorias, ignoreNeutral]);

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortCol(col);
      setSortDir(col === 'date' || col === 'val' ? 'desc' : 'asc');
    }
  };

  const toggleMultiSelectMode = () => {
    setMultiSelectMode((prev) => {
      const next = !prev;
      if (!next) setSelectedIds(new Set());
      return next;
    });
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredRows.length && filteredRows.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredRows.map((r) => r.id)));
    }
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setMobileBulkDrawerOpen(false);
  };

  const clearAllFilters = () => {
    setSearchText('');
    setSelectedBanks([]);
    setCatFilter('');
    setD0('');
    setD1('');
    setModFilter('');
    setKindFilter('');
    setIgnFilter('all');
    setTagFilter('');
    setValOp('all');
    setScopeFilter('all');
    setReviewIrr(false);
  };

  const hasCustomFilters =
    Boolean(searchText || selectedBanks.length || catFilter || d0 || d1 || modFilter || kindFilter || tagFilter || reviewIrr) ||
    ignFilter !== 'all' ||
    valOp !== 'all' ||
    scopeFilter !== 'all';

  const commitInlineEdit = (r: Transaction) => {
    const trimmed = inlineDesc.trim();
    if (trimmed && trimmed !== r.desc) {
      updateTransaction(r.id, { desc: trimmed });
      showToast('Descrição atualizada.');
    }
    setInlineEditId(null);
  };

  const handleBulkApply = () => {
    if (!selectedIds.size) return;
    if (!bulkCat && !bulkBank && !bulkMod && !bulkKind && !bulkTag.trim()) {
      showToast('Selecione ao menos um campo para aplicar em lote.');
      return;
    }
    bulkUpdateTransactions(selectedIds, (tx) => {
      const next = { ...tx };
      if (bulkCat) next.cat = bulkCat;
      if (bulkBank) next.bank = bulkBank;
      if (bulkMod) next.mod = bulkMod;
      if (bulkKind) next.kind = bulkKind;
      if (bulkTag.trim()) {
        const cleanTag = bulkTag.trim().replace(/^#+/, '');
        if (cleanTag && !tagsOf(next.desc).includes(cleanTag.toLowerCase())) {
          next.desc = `${next.desc} #${cleanTag}`.trim();
        }
      }
      return next;
    });
    showToast(`${selectedIds.size} lançamento(s) atualizado(s) em lote.`);
    setSelectedIds(new Set());
    setBulkCat('');
    setBulkBank('');
    setBulkMod('');
    setBulkKind('');
    setBulkTag('');
    setMobileBulkDrawerOpen(false);
  };

  const handleMobileImmediateCategory = (catValue: string) => {
    if (!catValue || !selectedIds.size) return;
    const count = selectedIds.size;
    bulkUpdateTransactions(selectedIds, (tx) => ({
      ...tx,
      cat: catValue === '__clear__' ? '' : catValue,
    }));
    showToast(`Categoria atualizada em ${count} lançamento(s).`);
    setBulkCat('');
    setSelectedIds(new Set());
    setMobileBulkDrawerOpen(false);
  };

  const handleBulkDelete = () => {
    if (!selectedIds.size) return;
    const count = selectedIds.size;
    const snapshot = allTransactions;
    const remaining = allTransactions.filter((r) => !selectedIds.has(r.id));
    replaceTransactions(remaining);
    setSelectedIds(new Set());
    setMobileBulkDrawerOpen(false);
    showToast(`${count} lançamento(s) excluído(s).`, () => replaceTransactions(snapshot));
  };

  const handleBulkMarkRadar = () => {
    const keys = [...selectedIds]
      .map((id) => allTransactions.find((r) => r.id === id))
      .filter((r): r is Transaction => Boolean(r))
      .map((r) => keyNorm(r.desc))
      .filter(Boolean);
    if (!keys.length) return;
    const merged = [...new Set([...configs.assinaturas.marked, ...keys])];
    updateConfig('assinaturas', { ...configs.assinaturas, marked: merged });
    showToast(`${keys.length} item(ns) marcado(s) no Radar de Assinaturas.`);
    setSelectedIds(new Set());
    setMobileBulkDrawerOpen(false);
  };

  const selectedTransactions = useMemo(
    () => allTransactions.filter((tx) => selectedIds.has(tx.id)),
    [allTransactions, selectedIds]
  );

  const pendingAiTargetRows = useMemo(() => {
    const pool = selectedIds.size > 0 ? selectedTransactions : filteredRows;
    return pool.filter((r) => !r.cat || norm(r.cat) === 'outros');
  }, [selectedIds.size, selectedTransactions, filteredRows]);

  const offerRuleSuggestion = (candidate: RecurrentRuleSuggestion | null) => {
    if (!candidate) return;
    const key = `${norm(candidate.kw)}|${norm(candidate.bank)}|${norm(candidate.cat)}`;
    if (dismissedRuleKeys.has(key)) return;
    setRuleSuggestion(candidate);
  };

  const handleCategoryChanged = (
    updatedTx: Transaction,
    newCat: string,
    alreadyPersisted = false
  ) => {
    if (!alreadyPersisted) {
      updateTransaction(updatedTx.id, { cat: newCat });
    }
    const nextRows = allTransactions.map((r) =>
      r.id === updatedTx.id ? { ...updatedTx, cat: newCat } : r
    );
    const cand = detectRecurrentRuleSuggestion({
      editedTx: { ...updatedTx, cat: newCat },
      newCat,
      allTransactions: nextRows,
      existingRules: configs.regras.rules,
    });
    offerRuleSuggestion(cand);
  };

  const handleRunAiCategorization = async () => {
    if (aiCategorizing) return;
    if (!pendingAiTargetRows.length) {
      showToast('Todos os lançamentos visíveis já possuem categoria definida.');
      return;
    }
    if (!geminiKey.configured) {
      openAiActivationModal();
      return;
    }

    setAiCategorizing(true);
    try {
      const sigMap = new Map<string, { sample: Transaction; rows: Transaction[] }>();
      for (const row of pendingAiTargetRows) {
        const sig = `${norm(row.desc)}|${norm(row.bank)}|${row.val < 0 ? 'out' : 'in'}`;
        const existing = sigMap.get(sig);
        if (existing) existing.rows.push(row);
        else sigMap.set(sig, { sample: row, rows: [row] });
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

      const reviewList: Array<{
        txId: number;
        date: string;
        desc: string;
        bank: string;
        val: number;
        suggestedCat: string;
        included: boolean;
      }> = [];

      for (const sug of res.suggestions) {
        if (!sug.cat || norm(sug.cat) === 'outros') continue;
        const match = sigMap.get(sug.id);
        if (!match) continue;
        for (const r of match.rows) {
          reviewList.push({
            txId: r.id,
            date: r.date,
            desc: r.desc,
            bank: r.bank,
            val: r.val,
            suggestedCat: sug.cat,
            included: true,
          });
        }
      }

      if (reviewList.length === 0) {
        showToast('A IA não identificou categorias mais específicas para estes lançamentos.');
        return;
      }

      reviewList.sort((a, b) => b.date.localeCompare(a.date));
      setAiReviewItems(reviewList);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao categorizar lançamentos com IA.');
    } finally {
      setAiCategorizing(false);
    }
  };

  const handleApplyAiSuggestions = () => {
    const approved = aiReviewItems.filter((item) => item.included && item.suggestedCat.trim());
    if (!approved.length) {
      setAiReviewItems([]);
      return;
    }

    const catById = new Map(approved.map((item) => [item.txId, item.suggestedCat]));
    const snapshot = allTransactions;
    const updatedRows = allTransactions.map((tx) => {
      const nextCat = catById.get(tx.id);
      return nextCat ? { ...tx, cat: nextCat } : tx;
    });

    replaceTransactions(updatedRows, Array.from(catById.keys()));
    showToast(`${approved.length} categoria(s) aplicada(s) com IA.`, () =>
      replaceTransactions(snapshot)
    );
    setAiReviewItems([]);

    const batchItems = approved
      .map((item) => {
        const tx = updatedRows.find((r) => r.id === item.txId);
        return tx ? { tx, newCat: item.suggestedCat } : null;
      })
      .filter((x): x is { tx: Transaction; newCat: string } => Boolean(x));

    const cand = detectBatchRuleSuggestion(batchItems, updatedRows, configs.regras.rules);
    offerRuleSuggestion(cand);
  };

  const handleAcceptSuggestedRule = (applyToExisting: boolean) => {
    if (!ruleSuggestion) return;
    const createdRule = normRule(
      {
        id: Date.now(),
        kw: ruleSuggestion.kw,
        bank: ruleSuggestion.bank,
        flow: ruleSuggestion.flow,
        cat: ruleSuggestion.cat,
      },
      configs.categorias.ren
    );

    updateConfig('regras', {
      ...configs.regras,
      rules: [...configs.regras.rules, createdRule],
    });

    if (applyToExisting) {
      const matches = findMatchingTransactionsForRule(
        {
          kw: ruleSuggestion.kw,
          bank: ruleSuggestion.bank,
          flow: ruleSuggestion.flow,
          cat: ruleSuggestion.cat,
        },
        allTransactions
      );
      if (matches.length > 0) {
        const matchIds = new Set(matches.map((m) => m.id));
        const snapshot = allTransactions;
        const nextRows = allTransactions.map((tx) =>
          matchIds.has(tx.id) ? { ...tx, cat: ruleSuggestion.cat } : tx
        );
        replaceTransactions(nextRows, Array.from(matchIds));
        showToast(
          `Regra criada e aplicada em ${matches.length} lançamento(s) existente(s).`,
          () => replaceTransactions(snapshot)
        );
        setRuleSuggestion(null);
        return;
      }
    }

    showToast(`Regra automática criada para "${ruleSuggestion.displayCondition}".`);
    setRuleSuggestion(null);
  };

  const handleDismissRuleSuggestion = () => {
    if (!ruleSuggestion) return;
    const key = `${norm(ruleSuggestion.kw)}|${norm(ruleSuggestion.bank)}|${norm(ruleSuggestion.cat)}`;
    setDismissedRuleKeys((prev) => new Set(prev).add(key));
    setRuleSuggestion(null);
  };

  const allSelectedShared = useMemo(
    () =>
      selectedTransactions.length > 0 &&
      selectedTransactions.every((tx) => Boolean(tx.coupleId || tx.sharedTxId || tx.sharedWith)),
    [selectedTransactions]
  );

  const selectedFullSignedTotal = useMemo(
    () => selectedTransactions.reduce((acc, tx) => acc + restorePrivateAmount(tx), 0),
    [selectedTransactions]
  );

  const handleBulkToggleCoupleShare = async () => {
    if (!selectedIds.size || bulkSharingBusy) return;

    if (allSelectedShared) {
      setBulkSharingBusy(true);
      try {
        await makeTransactionsPrivate(Array.from(selectedIds));
        setSelectedIds(new Set());
        setMobileBulkDrawerOpen(false);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao tornar lançamentos privados.');
      } finally {
        setBulkSharingBusy(false);
      }
      return;
    }

    let resolvedCid = coupleId || (isTestMode ? 'couple_sandbox_casal' : null);
    if (!resolvedCid && user?.uid && !isTestMode) {
      try {
        resolvedCid = await resolveCoupleSpaceForShopping(user.uid, partnerLink, false);
      } catch {
        resolvedCid = null;
      }
    }

    if (!resolvedCid && !partnerLink && !isTestMode) {
      showToast('Vincule primeiro o Casal em Configurações para compartilhar com o casal.');
      return;
    }

    setBulkSplitModalOpen(true);
  };

  const handleConfirmBulkSplit = async (splitPercentage: number) => {
    if (!selectedIds.size || bulkSharingBusy) return;
    setBulkSharingBusy(true);
    try {
      await shareTransactionsWithCouple(Array.from(selectedIds), splitPercentage);
      setBulkSplitModalOpen(false);
      setSelectedIds(new Set());
      setMobileBulkDrawerOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao compartilhar com o casal.');
    } finally {
      setBulkSharingBusy(false);
    }
  };

  const handleBulkInvertSign = () => {
    if (!selectedIds.size) return;
    const count = selectedIds.size;
    bulkUpdateTransactions(selectedIds, (tx) => ({
      ...tx,
      val: Math.round(-tx.val * 100) / 100,
    }));
    showToast(`Sinal invertido em ${count} lançamento(s).`);
    setSelectedIds(new Set());
    setMobileBulkDrawerOpen(false);
  };

  const dismissAuditFlag = (key: string) => {
    if (configs.auditoria.dismissed.includes(key)) return;
    updateConfig('auditoria', { dismissed: [...configs.auditoria.dismissed, key] });
  };

  const restoreAuditFlags = () => {
    updateConfig('auditoria', { dismissed: [] });
    showToast('Avisos de auditoria restaurados.');
  };

  // Mobile card long-press handlers
  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const startLongPress = (id: number, e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    cancelLongPress();
    longPressTriggeredRef.current = false;
    longPressStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setExpandedMobileId(null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(25);
        } catch {
          // ignore
        }
      }
    }, 450);
  };

  const handlePointerMoveLongPress = (e: React.PointerEvent) => {
    if (!longPressStartRef.current) return;
    const dx = Math.abs(e.clientX - longPressStartRef.current.x);
    const dy = Math.abs(e.clientY - longPressStartRef.current.y);
    if (dx > 8 || dy > 8) {
      cancelLongPress();
    }
  };

  const desktopColCount = multiSelectMode ? 8 : 7;

  return (
    <div className="space-y-4">
      {/* Search & Primary Filter Toolbar */}
      <div className="card space-y-3 !p-3 sm:!p-3.5">
        <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 lg:flex-wrap">
          <div className="relative min-w-0 flex-1 lg:min-w-[200px]">
            <Search
              size={15}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Buscar lançamento..."
              className="pf-input w-full !pl-8"
            />
          </div>

          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="pf-select hidden lg:block max-w-[200px]"
            aria-label="Filtrar por categoria"
          >
            <option value="">Todas categorias</option>
            <option value="__none__">Sem categoria</option>
            {allCats.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <div className="relative hidden lg:block">
            <button
              type="button"
              onClick={() => setBankDropdownOpen((o) => !o)}
              className="btn btn-secondary btn--sm"
              aria-expanded={bankDropdownOpen}
            >
              <span>
                {selectedBanks.length ? `Bancos (${selectedBanks.length})` : 'Todos bancos'}
              </span>
              <ChevronDown size={13} />
            </button>
            {bankDropdownOpen && (
              <div className="absolute right-0 z-40 mt-1 w-52 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-popover)]">
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {allBanks.map((b) => (
                    <label
                      key={b}
                      className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-xs hover:bg-[var(--surface-subtle)]"
                    >
                      <input
                        type="checkbox"
                        checked={selectedBanks.includes(b)}
                        onChange={() =>
                          setSelectedBanks((prev) =>
                            prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]
                          )
                        }
                        className="accent-[var(--accent)]"
                      />
                      <span>{b}</span>
                    </label>
                  ))}
                </div>
                {selectedBanks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedBanks([])}
                    className="mt-2 w-full text-center text-xs text-[var(--accent)] hover:underline"
                  >
                    Limpar bancos
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setAdvOpen((o) => !o)}
            aria-pressed={advOpen}
            aria-label="Filtros"
            title="Filtros"
            className="btn btn-secondary btn--sm shrink-0 !px-2 lg:!px-3"
          >
            <Filter size={15} />
            <span className="hidden lg:inline">Filtros</span>
          </button>

          <button
            type="button"
            disabled={aiCategorizing || pendingAiTargetRows.length === 0}
            onClick={() => void handleRunAiCategorization()}
            aria-label="Categorizar com IA"
            title={
              pendingAiTargetRows.length > 0
                ? `Categorizar ${pendingAiTargetRows.length} lançamento(s) sem categoria ou "Outros" com IA`
                : 'Todos os lançamentos visíveis já estão categorizados'
            }
            className="btn btn-secondary btn--sm inline-flex shrink-0 !px-2 lg:!px-3 disabled:opacity-45"
          >
            {aiCategorizing ? (
              <Loader2 size={15} className="animate-spin text-[var(--accent)]" />
            ) : (
              <Sparkles size={15} className="text-[var(--accent)]" />
            )}
            <span className="hidden lg:inline">
              {aiCategorizing ? 'Analisando...' : 'Categorizar com IA'}
            </span>
            {pendingAiTargetRows.length > 0 && (
              <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                {pendingAiTargetRows.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={toggleMultiSelectMode}
            aria-pressed={multiSelectMode}
            aria-label="Seleção Múltipla"
            title="Seleção Múltipla"
            className="btn btn-secondary btn--sm inline-flex shrink-0 !px-2 lg:!px-3"
          >
            <ListChecks size={15} />
            <span className="hidden lg:inline">Seleção Múltipla</span>
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setExportOpen((o) => !o)}
              aria-label="Exportar"
              title="Exportar"
              className="btn btn-secondary btn--sm shrink-0 !px-2 lg:!px-3"
            >
              <Download size={15} />
              <span className="hidden lg:inline">Exportar</span>
            </button>
            {exportOpen && (
              <div className="absolute right-0 z-40 mt-1 w-48 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-popover)]">
                <button
                  type="button"
                  onClick={() => {
                    showToast(exportCsv(filteredRows));
                    setExportOpen(false);
                  }}
                  className="nav-btn text-xs"
                >
                  Baixar CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    showToast(exportXlsx(filteredRows));
                    setExportOpen(false);
                  }}
                  className="nav-btn text-xs"
                >
                  Baixar Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    showToast(await copyTsv(filteredRows));
                    setExportOpen(false);
                  }}
                  className="nav-btn text-xs"
                >
                  Copiar p/ Planilhas
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Advanced Filters Drawer */}
        {advOpen && (
          <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--border)] pt-3 sm:grid-cols-3 lg:grid-cols-6">
            <label className="text-xs text-[var(--muted)] lg:hidden">
              Categoria
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="pf-select mt-1 w-full"
              >
                <option value="">Todas</option>
                <option value="__none__">Sem categoria</option>
                {allCats.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--muted)] lg:hidden">
              Banco
              <select
                value={selectedBanks[0] || ''}
                onChange={(e) => setSelectedBanks(e.target.value ? [e.target.value] : [])}
                className="pf-select mt-1 w-full"
              >
                <option value="">Todos bancos</option>
                {allBanks.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--muted)]">
              De (data)
              <input
                type="date"
                value={d0}
                onChange={(e) => setD0(e.target.value)}
                className="pf-input mt-1 w-full tabular-nums"
              />
            </label>
            <label className="text-xs text-[var(--muted)]">
              Até (data)
              <input
                type="date"
                value={d1}
                onChange={(e) => setD1(e.target.value)}
                className="pf-input mt-1 w-full tabular-nums"
              />
            </label>
            <label className="text-xs text-[var(--muted)]">
              Modalidade
              <select
                value={modFilter}
                onChange={(e) => setModFilter(e.target.value)}
                className="pf-select mt-1 w-full"
              >
                <option value="">Todas</option>
                {MODS.filter(Boolean).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--muted)]">
              Fluxo
              <select
                value={valOp}
                onChange={(e) => setValOp(e.target.value as 'all' | 'in' | 'out')}
                className="pf-select mt-1 w-full"
              >
                <option value="all">Entradas e saídas</option>
                <option value="out">Somente saídas</option>
                <option value="in">Somente entradas</option>
              </select>
            </label>
            <label className="text-xs text-[var(--muted)]">
              Visibilidade
              <select
                value={ignFilter}
                onChange={(e) => setIgnFilter(e.target.value as 'all' | 'active' | 'ignored')}
                className="pf-select mt-1 w-full"
              >
                <option value="all">Todos</option>
                <option value="active">Somente ativos</option>
                <option value="ignored">Somente ignorados</option>
              </select>
            </label>
            <label className="text-xs text-[var(--muted)]">
              Tag (#)
              <select
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="pf-select mt-1 w-full"
              >
                <option value="">Todas</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {/* Active Filter Summary + Ignore Neutral */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>
              <strong className="text-[var(--foreground)]">{summary.count}</strong> lançamento(s)
            </span>
            <span>
              Entradas: <strong className="text-[var(--status-ok)]">{brl(summary.inc)}</strong>
            </span>
            <span>
              Saídas: <strong className="text-[var(--status-alert)]">{brl(summary.out)}</strong>
            </span>
            <span>
              Líquido: <strong className="text-[var(--foreground)]">{brl(summary.net)}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {coupleModeEnabled &&
              (Boolean(coupleId || partnerLink || isTestMode) || coupleSettlement.activeCount > 0) && (
              <button
                type="button"
                onClick={() => setScopeFilter((prev) => (prev === 'casal' ? 'all' : 'casal'))}
                aria-pressed={scopeFilter === 'casal'}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                  scopeFilter === 'casal'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                }`}
              >
                <Users size={12} />
                <span>
                  {coupleResolved
                    ? `Casal (${coupleSettlement.activeCount})`
                    : 'Casal (...)'}
                </span>
              </button>
            )}
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={ignoreNeutral}
                onChange={(e) =>
                  updateConfig('interface', { ...configs.interface, ignoreNeutral: e.target.checked })
                }
                className="accent-[var(--accent)]"
              />
              <span>Ignorar movimentações neutras</span>
            </label>
            {hasCustomFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="font-medium text-[var(--accent)] hover:underline"
              >
                Limpar filtros
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Recurrent Rule Suggestion Banner */}
      {ruleSuggestion && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-md)] border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 px-3.5 py-2.5 text-xs text-[var(--foreground)]">
          <div className="flex items-center gap-2 min-w-0">
            <Wand2 size={15} className="shrink-0 text-[var(--accent)]" />
            <span className="leading-snug">
              Criar regra automática para sempre classificar{' '}
              <strong className="font-semibold text-[var(--foreground)]">
                &ldquo;{ruleSuggestion.displayCondition}&rdquo;
              </strong>{' '}
              como{' '}
              <strong className="font-semibold text-[var(--accent)]">
                &ldquo;{ruleSuggestion.cat}&rdquo;
              </strong>
              ?
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {ruleSuggestion.matchCount > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => handleAcceptSuggestedRule(true)}
                  className="btn btn-primary btn--sm"
                >
                  <Check size={13} />
                  <span className="tabular-nums">
                    Criar regra e aplicar ({ruleSuggestion.matchCount})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAcceptSuggestedRule(false)}
                  className="btn btn-secondary btn--sm"
                >
                  Só criar regra
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => handleAcceptSuggestedRule(false)}
                className="btn btn-primary btn--sm"
              >
                <Check size={13} />
                <span>Criar regra</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDismissRuleSuggestion}
              className="icon-square-btn icon-square-btn--xs"
              aria-label="Ignorar sugestão de regra"
              title="Ignorar"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* AI Categorization Review Panel */}
      {aiReviewItems.length > 0 && (
        <div className="card space-y-3 border-[var(--accent)]/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
              <Sparkles size={15} className="text-[var(--accent)]" />
              <span className="tabular-nums">
                Sugestões da IA ({aiReviewItems.filter((x) => x.included).length} de{' '}
                {aiReviewItems.length} selecionadas)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAiReviewItems([])}
                className="btn btn-secondary btn--sm"
              >
                Descartar
              </button>
              <button
                type="button"
                disabled={aiReviewItems.filter((x) => x.included && x.suggestedCat).length === 0}
                onClick={handleApplyAiSuggestions}
                className="btn btn-primary btn--sm"
              >
                <Check size={13} />
                <span className="tabular-nums">
                  Aplicar sugestões ({aiReviewItems.filter((x) => x.included && x.suggestedCat).length})
                </span>
              </button>
            </div>
          </div>

          <div className="max-h-64 overflow-auto rounded-[var(--radius-md)] border border-[var(--border)]">
            <table className="pf-table w-full min-w-[560px]">
              <thead>
                <tr>
                  <th style={{ width: 34 }} />
                  <th>Descrição</th>
                  <th style={{ width: 110 }}>Banco</th>
                  <th style={{ width: 200 }}>Categoria sugerida</th>
                  <th className="r" style={{ width: 100 }}>
                    Valor
                  </th>
                </tr>
              </thead>
              <tbody>
                {aiReviewItems.map((item) => (
                  <tr key={item.txId} className={item.included ? '' : 'opacity-50'}>
                    <td>
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) =>
                          setAiReviewItems((prev) =>
                            prev.map((x) =>
                              x.txId === item.txId ? { ...x, included: e.target.checked } : x
                            )
                          )
                        }
                        className="accent-[var(--accent)]"
                        aria-label={`Aprovar sugestão para ${item.desc}`}
                      />
                    </td>
                    <td className="max-w-[240px] truncate font-medium" title={item.desc}>
                      {item.desc}
                    </td>
                    <td className="truncate text-xs text-[var(--muted)]">{item.bank || '—'}</td>
                    <td>
                      <select
                        value={item.suggestedCat}
                        onChange={(e) =>
                          setAiReviewItems((prev) =>
                            prev.map((x) =>
                              x.txId === item.txId ? { ...x, suggestedCat: e.target.value } : x
                            )
                          )
                        }
                        className="pf-select w-full !py-1 lg:!text-xs"
                      >
                        <option value="">Sem categoria</option>
                        {allCats.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={`r tabular-nums ${item.val < 0 ? 'neg' : 'pos'}`}>
                      {brl(item.val)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Irregularity Audit Banner */}
      {(irrData.n > 0 || irrData.dismissed > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--status-warn-soft)] px-3.5 py-2 text-xs text-[var(--foreground)]">
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0 text-[var(--status-warn)]" />
            <span className="tabular-nums">
              {irrData.n > 0 ? (
                <>
                  Auditoria encontrou <strong>{irrData.n}</strong> possível(is) irregularidade(s)
                  (duplicados ou valores atípicos).
                </>
              ) : (
                <>Nenhum aviso ativo ({irrData.dismissed} ignorado(s)).</>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {irrData.n > 0 && (
              <button
                type="button"
                onClick={() => setReviewIrr((r) => !r)}
                aria-pressed={reviewIrr}
                className="btn btn-secondary btn--sm"
              >
                {reviewIrr ? 'Mostrar todos' : 'Revisar'}
              </button>
            )}
            {irrData.dismissed > 0 && (
              <button
                type="button"
                onClick={restoreAuditFlags}
                className="btn btn-secondary btn--sm"
              >
                <RotateCcw size={12} />
                <span>Restaurar avisos</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Desktop Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="sticky top-14 z-20 hidden flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent-soft)] p-2.5 shadow-[var(--shadow-popover)] md:flex">
          <span className="text-xs font-semibold text-[var(--accent)] tabular-nums">
            {selectedIds.size} selecionado(s)
          </span>
          <select
            value={bulkCat}
            onChange={(e) => setBulkCat(e.target.value)}
            className="pf-select !py-1 lg:!text-xs"
            aria-label="Definir categoria em lote"
          >
            <option value="">Categoria...</option>
            {allCats.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={bulkBank}
            onChange={(e) => setBulkBank(e.target.value)}
            className="pf-select !py-1 lg:!text-xs"
            aria-label="Definir banco em lote"
          >
            <option value="">Banco...</option>
            {allBanks.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select
            value={bulkMod}
            onChange={(e) => setBulkMod(e.target.value as '' | Modality)}
            className="pf-select !py-1 lg:!text-xs"
            aria-label="Definir modalidade em lote"
          >
            <option value="">Modalidade...</option>
            {MODS.filter(Boolean).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={bulkTag}
            onChange={(e) => setBulkTag(e.target.value)}
            placeholder="+ #tag"
            className="pf-input w-24 !py-1 lg:!text-xs"
          />
          <button type="button" onClick={handleBulkApply} className="btn btn-primary btn--sm">
            Aplicar
          </button>
          {coupleModeEnabled && (
            <button
              type="button"
              disabled={bulkSharingBusy}
              onClick={() => void handleBulkToggleCoupleShare()}
              className="btn btn-secondary btn--sm"
              title={
                allSelectedShared
                  ? 'Tornar os lançamentos selecionados privados'
                  : 'Compartilhar lançamentos selecionados com o casal'
              }
            >
              {allSelectedShared ? <Lock size={13} /> : <Users size={13} />}
              <span>{allSelectedShared ? 'Tornar privado' : 'Compartilhar com casal'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleBulkInvertSign}
            className="btn btn-secondary btn--sm"
            title="Inverter sinal (+/-) dos lançamentos selecionados"
          >
            <ArrowUpDown size={13} />
            <span>Inverter sinal (+/-)</span>
          </button>
          <button type="button" onClick={handleBulkMarkRadar} className="btn btn-secondary btn--sm">
            <BookmarkCheck size={13} />
            <span>Radar</span>
          </button>
          <button type="button" onClick={handleBulkDelete} className="btn btn-danger btn--sm">
            <Trash2 size={13} />
            <span>Excluir</span>
          </button>
          <button
            type="button"
            onClick={clearSelection}
            className="ml-auto icon-square-btn icon-square-btn--sm"
            aria-label="Limpar seleção"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Mobile Compact Sticky Bulk Bar */}
      {selectedIds.size > 0 && (
        <div className="sticky top-[calc(var(--header-mobile-h)+4px)] z-20 flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent-soft)] p-2 shadow-[var(--shadow-popover)] md:hidden">
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-xs font-semibold text-[var(--accent)] tabular-nums">
              {selectedIds.size} selecionado(s)
            </span>
            <select
              value={bulkCat}
              onChange={(e) => handleMobileImmediateCategory(e.target.value)}
              className="pf-select min-w-0 flex-1 !py-1"
              aria-label="Definir categoria em lote"
            >
              <option value="">Categoria...</option>
              <option value="__clear__">Sem categoria</option>
              {allCats.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setMobileBulkDrawerOpen((o) => !o)}
              aria-expanded={mobileBulkDrawerOpen}
              aria-label="Mais ações em lote"
              className="icon-square-btn icon-square-btn--sm border border-[var(--border)] bg-[var(--surface)]"
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="icon-square-btn icon-square-btn--sm"
              aria-label="Fechar seleção"
            >
              <X size={15} />
            </button>
          </div>

          {mobileBulkDrawerOpen && (
            <div className="grid grid-cols-2 gap-2 border-t border-[var(--border)] pt-2">
              <select
                value={bulkBank}
                onChange={(e) => setBulkBank(e.target.value)}
                className="pf-select !py-1"
                aria-label="Definir banco em lote"
              >
                <option value="">Banco...</option>
                {allBanks.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <select
                value={bulkMod}
                onChange={(e) => setBulkMod(e.target.value as '' | Modality)}
                className="pf-select !py-1"
                aria-label="Definir modalidade em lote"
              >
                <option value="">Modalidade...</option>
                {MODS.filter(Boolean).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={bulkKind}
                onChange={(e) => setBulkKind(e.target.value as '' | TxKind)}
                className="pf-select !py-1"
                aria-label="Definir tipo em lote"
              >
                <option value="">Tipo...</option>
                <option value="fixa">Fixa</option>
                <option value="variavel">Variável</option>
              </select>
              <input
                type="text"
                value={bulkTag}
                onChange={(e) => setBulkTag(e.target.value)}
                placeholder="+ #tag"
                className="pf-input !py-1"
              />
              <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {coupleModeEnabled && (
                    <button
                      type="button"
                      disabled={bulkSharingBusy}
                      onClick={() => void handleBulkToggleCoupleShare()}
                      className="btn btn-secondary btn--sm"
                      title={
                        allSelectedShared
                          ? 'Tornar os lançamentos selecionados privados'
                          : 'Compartilhar lançamentos selecionados com o casal'
                      }
                    >
                      {allSelectedShared ? <Lock size={13} /> : <Users size={13} />}
                      <span>{allSelectedShared ? 'Tornar privado' : 'Compartilhar com casal'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleBulkInvertSign}
                    className="btn btn-secondary btn--sm"
                    title="Inverter sinal (+/-) dos lançamentos selecionados"
                  >
                    <ArrowUpDown size={13} />
                    <span>Inverter sinal (+/-)</span>
                  </button>
                  <button type="button" onClick={handleBulkMarkRadar} className="btn btn-secondary btn--sm">
                    <BookmarkCheck size={13} />
                    <span>Radar</span>
                  </button>
                  <button type="button" onClick={handleBulkDelete} className="btn btn-danger btn--sm">
                    <Trash2 size={13} />
                    <span>Excluir</span>
                  </button>
                </div>
                <button type="button" onClick={handleBulkApply} className="btn btn-primary btn--sm">
                  Aplicar
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Desktop Table */}
      <div className="wrap hidden md:block">
        <table className="pf-table w-full">
          <thead>
            <tr>
              {multiSelectMode && (
                <th style={{ width: 38 }} onClick={toggleSelectAll} title="Selecionar todos">
                  {selectedIds.size > 0 && selectedIds.size === filteredRows.length ? (
                    <CheckSquare size={15} className="text-[var(--accent)]" />
                  ) : (
                    <Square size={15} />
                  )}
                </th>
              )}
              <th style={{ width: 64 }} onClick={() => toggleSort('date')}>
                Data {sortCol === 'date' && <ArrowUpDown size={11} className="inline" />}
              </th>
              <th style={{ width: 108 }} onClick={() => toggleSort('bank')}>
                Banco
              </th>
              <th onClick={() => toggleSort('desc')}>
                Descrição{' '}
                <span className="text-[10px] font-normal normal-case tracking-normal text-[var(--muted-soft)]">
                  (duplo clique p/ editar)
                </span>
              </th>
              <th style={{ width: 195 }} onClick={() => toggleSort('cat')}>
                Categoria
              </th>
              <th style={{ width: 98 }} onClick={() => toggleSort('mod')}>
                Mod.
              </th>
              <th className="r" style={{ width: 120 }} onClick={() => toggleSort('val')}>
                Valor
              </th>
              <th style={{ width: 76 }} />
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={desktopColCount} className="py-10 text-center text-sm text-[var(--muted)]">
                  Nenhum lançamento encontrado para os filtros selecionados.
                </td>
              </tr>
            ) : (
              filteredRows.map((r, idx) => {
                const prevYear = idx > 0 ? filteredRows[idx - 1].date.slice(0, 4) : r.date.slice(0, 4);
                const sd = stackedDate(r.date);
                const showYearSep = idx > 0 && sd.year !== prevYear;
                const bt = bankTheme(r.bank, configs.formatos.formats);
                const cm = catMetaOf(r.cat, configs.categorias);
                const flags = irrData.ids[r.id] || [];
                const isSelected = selectedIds.has(r.id);
                const isInlineEditing = inlineEditId === r.id;

                return (
                  <React.Fragment key={r.id}>
                    {showYearSep && (
                      <tr>
                        <td colSpan={desktopColCount} className="!p-0 !border-b-0">
                          <div className="flex items-center gap-3 border-y border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-1.5">
                            <div className="h-px flex-1 bg-[var(--border-strong)]" />
                            <span className="font-mono-tabular text-[11px] font-bold tracking-widest text-[var(--muted)] tabular-nums">
                              {sd.year}
                            </span>
                            <div className="h-px flex-1 bg-[var(--border-strong)]" />
                          </div>
                        </td>
                      </tr>
                    )}
                    <tr className={`${r.ign ? 'opacity-50' : ''} ${isSelected ? 'bg-[var(--accent-soft)]/40' : ''}`}>
                      {multiSelectMode && (
                        <td>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(r.id)}
                            className="accent-[var(--accent)]"
                            aria-label={`Selecionar ${r.desc}`}
                          />
                        </td>
                      )}
                      <td className="!py-1.5">
                        <div className="flex flex-col items-center justify-center leading-none tabular-nums">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                            {sd.mmm}
                          </span>
                          <span className="mt-0.5 font-mono-tabular text-sm font-bold text-[var(--foreground)]">
                            {sd.dd}
                          </span>
                        </div>
                      </td>
                      <td>
                        {r.bank ? (
                          <span
                            className="inline-block rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold"
                            style={{ backgroundColor: bt.bg, color: bt.fg }}
                          >
                            {r.bank}
                          </span>
                        ) : (
                          <span className="text-[var(--muted)]">—</span>
                        )}
                      </td>
                      <td title={r.orig || r.desc}>
                        {isInlineEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={inlineDesc}
                            onChange={(e) => setInlineDesc(e.target.value)}
                            onBlur={() => commitInlineEdit(r)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitInlineEdit(r);
                              else if (e.key === 'Escape') setInlineEditId(null);
                            }}
                            className="pf-input w-full !py-0.5 lg:!text-xs"
                            aria-label="Editar descrição inline"
                          />
                        ) : (
                          <div
                            className="flex items-center gap-1.5 min-w-0 cursor-text"
                            onDoubleClick={() => {
                              setInlineEditId(r.id);
                              setInlineDesc(r.desc);
                            }}
                            title="Duplo clique para editar descrição"
                          >
                            <span className="truncate font-medium">{r.desc}</span>
                            {coupleModeEnabled && (r.sharedWith || r.shareRefId || Boolean(r.coupleId) || Boolean(r.sharedTxId)) && (
                              <span
                                className="bdg info shrink-0 !text-[10px] tabular-nums"
                                title={
                                  r.isRemoteCoupleShare
                                    ? `Pago por ${r.paidByName || partnerLink?.partnerName || 'Parceiro'} · Sua parte (${Math.round(r.splitPercentage ?? 50)}%) de ${brl(Math.abs(r.totalVal ?? r.val))}`
                                    : r.coupleId || r.sharedTxId
                                      ? `Compartilhado com o Casal (${Math.round(r.splitPercentage ?? 50)}/${Math.round(100 - (r.splitPercentage ?? 50))})`
                                      : r.sharedWith
                                        ? `Compartilhado pontualmente como Casal com ${r.sharedWith.partnerName} (${r.sharedWith.status})`
                                        : 'Recebido por compartilhamento pontual (Casal)'
                                }
                              >
                                <Users size={10} />
                                <span>
                                  {typeof r.splitPercentage === 'number'
                                    ? `Casal · ${Math.round(r.splitPercentage)}/${Math.round(100 - r.splitPercentage)}`
                                    : 'Casal'}
                                  {r.isRemoteCoupleShare && r.paidByName
                                    ? ` · ${r.paidByName.split(' ')[0]}`
                                    : ''}
                                </span>
                              </span>
                            )}
                            {flags.map((fl) => (
                              <button
                                key={fl.key}
                                type="button"
                                onClick={() => dismissAuditFlag(fl.key)}
                                title={
                                  (fl.why || 'Possível duplicado') + ' — clique para ignorar aviso'
                                }
                                className="bdg warn shrink-0 !text-[10px]"
                              >
                                <AlertTriangle size={10} />
                                {fl.t === 'dup' ? 'Dup' : 'Atípico'}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-white"
                            style={{ backgroundColor: cm.color }}
                          >
                            <CategoryIcon name={cm.icon} size={11} />
                          </span>
                          <select
                            value={r.cat}
                            onChange={(e) => handleCategoryChanged(r, e.target.value, false)}
                            className="w-full truncate bg-transparent text-xs font-medium outline-none"
                            aria-label={`Categoria de ${r.desc}`}
                          >
                            <option value="">Sem categoria</option>
                            {allCats.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td>
                        <select
                          value={r.mod}
                          onChange={(e) =>
                            updateTransaction(r.id, { mod: e.target.value as Modality })
                          }
                          className="w-full bg-transparent text-xs text-[var(--muted)] outline-none"
                          aria-label={`Modalidade de ${r.desc}`}
                        >
                          {MODS.map((m) => (
                            <option key={m || 'none'} value={m}>
                              {m || '—'}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={`r font-semibold ${r.val < 0 ? 'neg' : 'pos'}`}>
                        {brl(r.val)}
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingTx(r)}
                            className="icon-square-btn icon-square-btn--xs"
                            title="Editar lançamento"
                            aria-label={`Editar ${r.desc}`}
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteTransaction(r.id)}
                            className="icon-square-btn icon-square-btn--xs hover:text-[var(--status-alert)]"
                            title="Excluir lançamento"
                            aria-label={`Excluir ${r.desc}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Touch Cards */}
      <div className="space-y-2 md:hidden">
        {filteredRows.length === 0 ? (
          <div className="card py-8 text-center text-sm text-[var(--muted)]">
            Nenhum lançamento encontrado.
          </div>
        ) : (
          filteredRows.map((r, idx) => {
            const prevYear = idx > 0 ? filteredRows[idx - 1].date.slice(0, 4) : r.date.slice(0, 4);
            const sd = stackedDate(r.date);
            const showYearSep = idx > 0 && sd.year !== prevYear;
            const bt = bankTheme(r.bank, configs.formatos.formats);
            const cm = catMetaOf(r.cat, configs.categorias);
            const expanded = expandedMobileId === r.id;
            const isSelected = selectedIds.has(r.id);

            return (
              <React.Fragment key={r.id}>
                {showYearSep && (
                  <div className="flex items-center gap-3 py-1.5">
                    <div className="h-px flex-1 bg-[var(--border-strong)]" />
                    <span className="font-mono-tabular text-[11px] font-bold tracking-widest text-[var(--muted)] tabular-nums">
                      {sd.year}
                    </span>
                    <div className="h-px flex-1 bg-[var(--border-strong)]" />
                  </div>
                )}

                <div
                  className={`card !p-3.5 select-none transition-colors ${r.ign ? 'opacity-60' : ''} ${
                    isSelected ? 'border-[var(--accent)] bg-[var(--accent-soft)]/35' : ''
                  }`}
                  onPointerDown={(e) => startLongPress(r.id, e)}
                  onPointerMove={handlePointerMoveLongPress}
                  onPointerUp={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                  onContextMenu={(e) => {
                    if (selectedIds.size > 0 || longPressTriggeredRef.current) {
                      e.preventDefault();
                    }
                  }}
                >
                  <div
                    className="flex items-center justify-between gap-2.5"
                    onClick={() => {
                      if (longPressTriggeredRef.current) {
                        longPressTriggeredRef.current = false;
                        return;
                      }
                      if (multiSelectMode || selectedIds.size > 0) {
                        toggleSelect(r.id);
                        return;
                      }
                      setExpandedMobileId(expanded ? null : r.id);
                    }}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div className="flex w-9 shrink-0 flex-col items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] py-1 leading-none tabular-nums">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--muted)]">
                          {sd.mmm}
                        </span>
                        <span className="mt-0.5 font-mono-tabular text-sm font-bold text-[var(--foreground)]">
                          {sd.dd}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-sm">{r.desc}</div>
                        <div className="mt-1 flex flex-nowrap items-center gap-1.5 overflow-hidden text-[11px] text-[var(--muted)]">
                          {r.bank && (
                            <span
                              className="shrink-0 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{ backgroundColor: bt.bg, color: bt.fg }}
                            >
                              {r.bank}
                            </span>
                          )}
                          <span className="inline-flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                            <CategoryIcon name={cm.icon} size={11} className="shrink-0" style={{ color: cm.color }} />
                            <span className="truncate">{r.cat || 'Sem categoria'}</span>
                          </span>
                          {coupleModeEnabled && (r.sharedWith || r.shareRefId || Boolean(r.coupleId) || Boolean(r.sharedTxId)) && (
                            <span
                              className="bdg info shrink-0 !px-1 !py-0 !text-[10px] tabular-nums"
                              title={
                                r.coupleId || r.sharedTxId ? 'Compartilhado com o Casal' : undefined
                              }
                            >
                              <Users size={10} />
                              <span>
                                {typeof r.splitPercentage === 'number'
                                  ? `Casal ${Math.round(r.splitPercentage)}/${Math.round(100 - r.splitPercentage)}`
                                  : 'Casal'}
                              </span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className={`shrink-0 font-mono-tabular text-sm font-bold tabular-nums ${
                        r.val < 0 ? 'text-[var(--status-alert)]' : 'text-[var(--status-ok)]'
                      }`}
                    >
                      {brl(r.val)}
                    </div>
                  </div>

                  {expanded && selectedIds.size === 0 && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
                      <button
                        type="button"
                        onClick={() => updateTransaction(r.id, { ign: !r.ign })}
                        className="btn btn-secondary btn--sm"
                      >
                        <EyeOff size={13} />
                        <span>{r.ign ? 'Reativar' : 'Ignorar'}</span>
                      </button>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingTx(r)}
                          className="btn btn-secondary btn--sm"
                        >
                          <Edit3 size={13} />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTransaction(r.id)}
                          className="btn btn-danger btn--sm"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      {editingTx && (
        <TxEditModal
          tx={editingTx}
          onCategoryChanged={(updatedTx, _prevCat, nextCat) =>
            handleCategoryChanged(updatedTx, nextCat, true)
          }
          onClose={() => setEditingTx(null)}
        />
      )}

      {bulkSplitModalOpen && (
        <CoupleSplitModal
          partnerName={partnerLink?.partnerName || 'Parceiro'}
          initialPercentage={50}
          itemCount={selectedIds.size}
          totalSignedAmount={selectedFullSignedTotal}
          busy={bulkSharingBusy}
          onConfirm={(pct) => void handleConfirmBulkSplit(pct)}
          onCancel={() => {
            if (!bulkSharingBusy) setBulkSplitModalOpen(false);
          }}
        />
      )}
    </div>
  );
};
